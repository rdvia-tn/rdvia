import { Timestamp } from "firebase-admin/firestore";
import type { Command, CommandResults, PushDeviceRecord } from "@rdvia/shared";
import { audit } from "../audit.js";
import type { Ctx } from "../deps.js";
import { DomainError } from "../errors.js";
import { globalPaths, paths, sha256 } from "../paths.js";

type Cmd<T extends Command["type"]> = Extract<Command, { type: T }>;

/** Device id: the hashed token, so the token itself never appears in ids or logs. */
export const deviceId = (token: string): string => sha256(`expo:${token}`);

/**
 * The app registers its push token after sign-in and whenever the token changes (ADR-0012). The device then belongs
 * to the caller: a phone shared by two members only notifies the one signed in last.
 */
export async function registerDevice(
  ctx: Ctx,
  cmd: Cmd<"device.register">,
): Promise<CommandResults["device.register"]> {
  const ref = globalPaths(ctx.db).pushDevices.doc(deviceId(cmd.token));
  const now = Timestamp.fromMillis(ctx.now());
  await ctx.db.runTransaction(async (tx) => {
    const existing = (await tx.get(ref)).data() as PushDeviceRecord<Timestamp> | undefined;
    const record: PushDeviceRecord<Timestamp> = {
      uid: ctx.caller.uid,
      token: cmd.token,
      platform: cmd.platform,
      language: cmd.language,
      createdAt: existing?.uid === ctx.caller.uid ? existing.createdAt : now,
      updatedAt: now,
    };
    tx.set(ref, record);
  });
  ctx.log.info("push device registered", { platform: cmd.platform });
  return { ok: true };
}

/** Sign-out: forget the device, unless another user has registered it since. */
export async function unregisterDevice(
  ctx: Ctx,
  cmd: Cmd<"device.unregister">,
): Promise<CommandResults["device.unregister"]> {
  const ref = globalPaths(ctx.db).pushDevices.doc(deviceId(cmd.token));
  await ctx.db.runTransaction(async (tx) => {
    const existing = (await tx.get(ref)).data() as PushDeviceRecord<Timestamp> | undefined;
    if (existing?.uid === ctx.caller.uid) tx.delete(ref);
  });
  ctx.log.info("push device unregistered");
  return { ok: true };
}

/** The caller's own push preferences in one business (the role check already proved membership). */
export async function setNotifications(
  ctx: Ctx,
  cmd: Cmd<"member.setNotifications">,
): Promise<CommandResults["member.setNotifications"]> {
  const p = paths(ctx.db, cmd.businessId);
  const ref = p.member(ctx.caller.uid);
  await ctx.db.runTransaction(async (tx) => {
    if (!(await tx.get(ref)).exists) throw new DomainError("not_found", "Member not found");
    tx.update(ref, { notifications: cmd.notifications });
    audit(ctx, p, tx, "member.setNotifications", { type: "member", id: ctx.caller.uid });
  });
  return { ok: true };
}
