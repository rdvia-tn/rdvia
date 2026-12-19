import { HttpsError } from "firebase-functions/https";
import { Timestamp } from "firebase-admin/firestore";
import type { AccountRequestRecord, AccountRequestStatus, Command, CommandResults } from "@rdvia/shared";
import { notifyOperatorsIn } from "../audit.js";
import type { Ctx } from "../deps.js";
import { globalPaths } from "../paths.js";

type Cmd<T extends Command["type"]> = Extract<Command, { type: T }>;

/** Pending requests one list returns: far more than a day of sign-ups at pilot scale. */
export const MAX_LISTED_REQUESTS = 100;

/**
 * A new account asks Rdvia to approve it (ADR-0019). Idempotent: an existing request keeps its status, so a rejected
 * account cannot reset itself to pending.
 */
export async function requestAccess(ctx: Ctx): Promise<CommandResults["account.requestAccess"]> {
  const ref = globalPaths(ctx.db).accountRequests.doc(ctx.caller.uid);
  const { status, created } = await ctx.db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists) return { status: (snap.data() as AccountRequestRecord<Timestamp>).status, created: false };
    const request: AccountRequestRecord<Timestamp> = {
      status: "pending",
      requestedAt: Timestamp.fromMillis(ctx.now()),
      decidedAt: null,
      decidedBy: null,
    };
    tx.create(ref, request);
    // Super admins are told there is someone to approve (ADR-0024).
    notifyOperatorsIn(ctx, tx, {
      action: "account.request",
      actor: { type: "user", uid: ctx.caller.uid },
      target: { type: "account", id: ctx.caller.uid },
    });
    return { status: "pending" as AccountRequestStatus, created: true };
  });
  if (created) ctx.log.info("account request created");
  return { status };
}

/** Operators: the pending requests, oldest first, with each account's email and sign-in methods from Firebase Auth. */
export async function listAccountRequests(ctx: Ctx): Promise<CommandResults["accountRequest.list"]> {
  const snap = await globalPaths(ctx.db)
    .accountRequests.where("status", "==", "pending")
    .limit(MAX_LISTED_REQUESTS)
    .get();
  const pending = snap.docs
    .map((d) => ({ uid: d.id, requestedAt: (d.data() as AccountRequestRecord<Timestamp>).requestedAt.toMillis() }))
    .sort((a, b) => a.requestedAt - b.requestedAt);
  if (pending.length === 0) return { requests: [] };

  // getUsers takes at most 100 identifiers; accounts deleted since their request are left out.
  const { users } = await ctx.auth.getUsers(pending.map(({ uid }) => ({ uid })));
  const byUid = new Map(users.map((u) => [u.uid, u]));
  return {
    requests: pending.flatMap(({ uid, requestedAt }) => {
      const user = byUid.get(uid);
      if (!user) return [];
      return [
        {
          uid,
          email: user.email ?? null,
          providers: user.providerData.map((p) => p.providerId),
          requestedAt: new Date(requestedAt).toISOString(),
        },
      ];
    }),
  };
}

/**
 * Operators: approve or reject an account. A decision can be changed later (for a mistake); approving again an
 * approved account changes nothing.
 */
export async function decideAccountRequest(
  ctx: Ctx,
  cmd: Cmd<"accountRequest.decide">,
): Promise<CommandResults["accountRequest.decide"]> {
  const status: AccountRequestStatus = cmd.decision === "approve" ? "approved" : "rejected";
  const ref = globalPaths(ctx.db).accountRequests.doc(cmd.uid);
  const changed = await ctx.db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError("not-found", "No request for this account");
    if ((snap.data() as AccountRequestRecord<Timestamp>).status === status) return false;
    tx.update(ref, { status, decidedAt: Timestamp.fromMillis(ctx.now()), decidedBy: ctx.caller.uid });
    notifyOperatorsIn(ctx, tx, {
      action: status === "approved" ? "account.approved" : "account.rejected",
      actor: { type: "operator", uid: ctx.caller.uid },
      target: { type: "account", id: cmd.uid },
    });
    return true;
  });
  if (changed) ctx.log.info("account request decided", { account: cmd.uid, status });
  return { ok: true, status };
}
