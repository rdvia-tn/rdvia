import type { Timestamp } from "firebase-admin/firestore";
import { RECORDING_URL_TTL_MS, type CallRecord, type Command, type CommandResults } from "@rdvia/shared";
import { audit } from "../audit.js";
import type { Ctx } from "../deps.js";
import { DomainError } from "../errors.js";
import { paths } from "../paths.js";

type Cmd<T extends Command["type"]> = Extract<Command, { type: T }>;

/**
 * Short-lived signed URL to play a call recording (owners only, checked by the dispatcher). Each access is written
 * to the audit log: recordings are personal data (ADR-0011).
 */
export async function callRecordingUrl(
  ctx: Ctx,
  cmd: Cmd<"call.recordingUrl">,
): Promise<CommandResults["call.recordingUrl"]> {
  const p = paths(ctx.db, cmd.businessId);
  const call = (await p.calls.doc(cmd.callId).get()).data() as CallRecord<Timestamp> | undefined;
  if (!call) throw new DomainError("not_found", "Call not found");
  const store = ctx.recordings();
  if (!call.recordingPath || !store) throw new DomainError("recording_unavailable", "No recording for this call");
  const url = await store.signedUrl(call.recordingPath, RECORDING_URL_TTL_MS);
  if (!url) throw new DomainError("recording_unavailable", "Recording not found in storage");

  const batch = ctx.db.batch();
  audit(ctx, p, batch, "call.recordingUrl", { type: "call", id: cmd.callId });
  await batch.commit();
  return { url, expiresAt: new Date(ctx.now() + RECORDING_URL_TTL_MS).toISOString() };
}
