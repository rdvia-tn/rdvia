import { Timestamp, type DocumentReference, type QueryDocumentSnapshot } from "firebase-admin/firestore";
import type { ClientRecord, Command, CommandResults } from "@rdvia/shared";
import { audit } from "../audit.js";
import { toJson } from "../convert.js";
import type { Ctx } from "../deps.js";
import { DomainError } from "../errors.js";
import type { ConversationDoc } from "../messaging/conversations.js";
import { globalPaths, paths, sha256, type TenantPaths } from "../paths.js";

type Cmd<T extends Command["type"]> = Extract<Command, { type: T }>;

/** Firestore batches hold at most 500 writes; keep room for the client delete and audit entries. */
const BATCH_SIZE = 400;

const withId = (d: QueryDocumentSnapshot) => ({ id: d.id, ...(toJson(d.data()) as Record<string, unknown>) });

/** The client's conversations: linked to the client record, or from the same phone number. */
async function clientConversations(p: TenantPaths, clientId: string, phone: string) {
  const [linked, byPhone] = await Promise.all([
    p.conversations.where("clientId", "==", clientId).get(),
    p.conversations.where("clientPhone", "==", phone).get(),
  ]);
  const all = new Map<string, QueryDocumentSnapshot>();
  for (const d of [...linked.docs, ...byPhone.docs]) all.set(d.id, d);
  return [...all.values()];
}

/** Calls of the given conversations (a call belongs to one conversation). */
async function conversationCalls(p: TenantPaths, conversationIds: string[]) {
  const snaps = await Promise.all(conversationIds.map((id) => p.calls.where("conversationId", "==", id).get()));
  return snaps.flatMap((s) => s.docs);
}

async function loadClientRecord(p: TenantPaths, clientId: string) {
  const snap = await p.clients.doc(clientId).get();
  const client = snap.data() as ClientRecord<Timestamp> | undefined;
  if (!client) throw new DomainError("not_found", "Client not found");
  return { snap, client };
}

/** Right of access: everything stored about one client, as JSON. */
export async function exportClient(ctx: Ctx, cmd: Cmd<"client.export">): Promise<CommandResults["client.export"]> {
  const p = paths(ctx.db, cmd.businessId);
  const { snap, client } = await loadClientRecord(p, cmd.clientId);
  const [appointments, conversations, payments] = await Promise.all([
    p.appointments.where("clientId", "==", cmd.clientId).get(),
    clientConversations(p, cmd.clientId, client.phone),
    p.payments.where("clientId", "==", cmd.clientId).get(),
  ]);
  const [withMessages, calls] = await Promise.all([
    Promise.all(
      conversations.map(async (c) => {
        const messages = await p.messages(c.id).orderBy("createdAt").get();
        return { ...withId(c), messages: messages.docs.map(withId) };
      }),
    ),
    conversationCalls(
      p,
      conversations.map((c) => c.id),
    ),
  ]);

  const batch = ctx.db.batch();
  audit(ctx, p, batch, "client.export", { type: "client", id: cmd.clientId });
  await batch.commit();

  return {
    client: { id: snap.id, ...(toJson(client) as Record<string, unknown>) },
    appointments: appointments.docs.map(withId),
    conversations: withMessages,
    payments: payments.docs.map(withId),
    calls: calls.map(withId),
  };
}

async function deleteInBatches(ctx: Ctx, refs: DocumentReference[]) {
  for (let i = 0; i < refs.length; i += BATCH_SIZE) {
    const batch = ctx.db.batch();
    for (const ref of refs.slice(i, i + BATCH_SIZE)) batch.delete(ref);
    await batch.commit();
  }
}

/**
 * Right to erasure: delete the client document, their conversations with every message (and the stored webhook
 * events of those messages), delete the reminders of their appointments, and unlink their appointments and
 * payments (name removed, client id replaced). Appointments and payments stay as anonymous history for the
 * business's statistics and accounts.
 */
export async function deleteClient(ctx: Ctx, cmd: Cmd<"client.delete">): Promise<CommandResults["client.delete"]> {
  const p = paths(ctx.db, cmd.businessId);
  const g = globalPaths(ctx.db);
  const { snap, client } = await loadClientRecord(p, cmd.clientId);

  const [appointments, conversations, payments] = await Promise.all([
    p.appointments.where("clientId", "==", cmd.clientId).get(),
    clientConversations(p, cmd.clientId, client.phone),
    p.payments.where("clientId", "==", cmd.clientId).get(),
  ]);
  const reminders = await Promise.all(
    appointments.docs.map((a) => p.reminders.where("appointmentId", "==", a.id).get()),
  );
  await deleteInBatches(
    ctx,
    reminders.flatMap((r) => r.docs.map((d) => d.ref)),
  );

  // Calls and their recordings (ADR-0011): metadata, the server-only index, and the audio itself.
  const calls = await conversationCalls(
    p,
    conversations.map((c) => c.id),
  );
  const store = ctx.recordings();
  for (const call of calls) {
    const path = call.get("recordingPath") as string | null | undefined;
    if (path) {
      if (!store) throw new DomainError("recording_unavailable", "Recording storage is not configured");
      await store.delete(path);
    }
  }
  await deleteInBatches(ctx, [...calls.map((c) => c.ref), ...calls.map((c) => g.voiceCalls.doc(c.id))]);

  for (const c of conversations) {
    const conv = c.data() as ConversationDoc;
    const messages = await p.messages(c.id).get();
    await deleteInBatches(ctx, [
      ...messages.docs.map((m) => m.ref),
      // Inbound messages use the webhook event id as document id.
      ...messages.docs.filter((m) => m.get("direction") === "in").map((m) => g.webhookEvents.doc(m.id)),
      ...(conv.clientPhone ? [p.conversationKeys.doc(sha256(`phone:${conv.clientPhone}`))] : []),
      ...(conv.clientUserId ? [p.conversationKeys.doc(sha256(`wauser:${conv.clientUserId}`))] : []),
      c.ref,
    ]);
  }

  const now = Timestamp.fromMillis(ctx.now());
  const docs = [...appointments.docs, ...payments.docs];
  for (let i = 0; i < docs.length; i += BATCH_SIZE) {
    const batch = ctx.db.batch();
    for (const d of docs.slice(i, i + BATCH_SIZE)) {
      const isPayment = d.ref.parent.id === "payments";
      batch.update(d.ref, { clientId: "deleted", ...(isPayment ? {} : { clientName: null }), updatedAt: now });
    }
    await batch.commit();
  }
  const final = ctx.db.batch();
  final.delete(snap.ref);
  audit(ctx, p, final, "client.delete", { type: "client", id: cmd.clientId });
  await final.commit();

  ctx.log.info("client deleted", {
    clientId: cmd.clientId,
    appointments: appointments.size,
    conversations: conversations.length,
    calls: calls.length,
  });
  return { ok: true, appointmentsAnonymised: appointments.size, conversationsDeleted: conversations.length };
}
