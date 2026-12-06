import { Timestamp } from "firebase-admin/firestore";
import type { Command, CommandResults } from "@rdvia/shared";
import { audit } from "../audit.js";
import { toJson } from "../convert.js";
import type { Ctx } from "../deps.js";
import { DomainError } from "../errors.js";
import { paths } from "../paths.js";

type Cmd<T extends Command["type"]> = Extract<Command, { type: T }>;

/** Firestore batches hold at most 500 writes; keep room for the client delete and audit entries. */
const BATCH_SIZE = 400;

/** Right of access: everything stored about one client, as JSON. */
export async function exportClient(ctx: Ctx, cmd: Cmd<"client.export">): Promise<CommandResults["client.export"]> {
  const p = paths(ctx.db, cmd.businessId);
  const client = await p.clients.doc(cmd.clientId).get();
  if (!client.exists) throw new DomainError("not_found", "Client not found");
  const appointments = await p.appointments.where("clientId", "==", cmd.clientId).get();

  const batch = ctx.db.batch();
  audit(ctx, p, batch, "client.export", { type: "client", id: cmd.clientId });
  await batch.commit();

  return {
    client: { id: client.id, ...(toJson(client.data()) as Record<string, unknown>) },
    appointments: appointments.docs.map((d) => ({ id: d.id, ...(toJson(d.data()) as Record<string, unknown>) })),
  };
}

/**
 * Right to erasure: delete the client document and unlink their appointments (name removed, client id
 * replaced). Appointments stay as anonymous calendar history for the business's statistics.
 */
export async function deleteClient(ctx: Ctx, cmd: Cmd<"client.delete">): Promise<CommandResults["client.delete"]> {
  const p = paths(ctx.db, cmd.businessId);
  const clientRef = p.clients.doc(cmd.clientId);
  if (!(await clientRef.get()).exists) throw new DomainError("not_found", "Client not found");

  const appointments = await p.appointments.where("clientId", "==", cmd.clientId).get();
  const now = Timestamp.fromMillis(ctx.now());
  const docs = appointments.docs;
  for (let i = 0; i < docs.length; i += BATCH_SIZE) {
    const batch = ctx.db.batch();
    for (const d of docs.slice(i, i + BATCH_SIZE)) {
      batch.update(d.ref, { clientId: "deleted", clientName: null, updatedAt: now });
    }
    await batch.commit();
  }
  const final = ctx.db.batch();
  final.delete(clientRef);
  audit(ctx, p, final, "client.delete", { type: "client", id: cmd.clientId });
  await final.commit();

  ctx.log.info("client deleted", { clientId: cmd.clientId, appointments: docs.length });
  return { ok: true, appointmentsAnonymised: docs.length };
}
