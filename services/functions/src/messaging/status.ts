import { Timestamp } from "firebase-admin/firestore";
import { shouldAdvanceStatus, type OutboundStatus, type ProviderMessageRecord } from "@rdvia/shared";
import type { StatusEvent } from "@rdvia/channels";
import type { Deps } from "../deps.js";
import type { Logger } from "../log.js";
import { globalPaths, paths, sha256 } from "../paths.js";
import type { MessageDoc } from "./conversations.js";

/**
 * Apply delivery status webhooks to stored outbound messages. Statuses can arrive out of order and more than
 * once: a status only moves forward (sent → delivered → read; failed is final). A failure flags the
 * conversation for the team.
 */
export async function applyStatuses(deps: Deps, statuses: StatusEvent[], log: Logger): Promise<number> {
  let applied = 0;
  for (const s of statuses) {
    const index = await globalPaths(deps.db).providerMessages.doc(sha256(s.providerMessageId)).get();
    const target = index.data() as ProviderMessageRecord<Timestamp> | undefined;
    if (!target) continue; // Sent by another system, or older than the retention period.
    const p = paths(deps.db, target.businessId);
    const ref = p.messages(target.conversationId).doc(target.messageId);
    const changed = await deps.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const msg = snap.data() as MessageDoc | undefined;
      if (!msg || msg.status === "received") return false;
      if (!shouldAdvanceStatus(msg.status, s.status)) return false;
      const now = Timestamp.fromMillis(deps.now());
      tx.update(ref, {
        status: s.status satisfies OutboundStatus,
        ...(s.error ? { error: s.error } : {}),
        updatedAt: now,
      });
      if (s.status === "failed") {
        tx.update(p.conversations.doc(target.conversationId), {
          needsAttention: true,
          handoffReason: "error",
          updatedAt: now,
        });
      }
      return true;
    });
    if (changed) {
      applied++;
      if (s.status === "failed") {
        log.warn("message delivery failed", {
          businessId: target.businessId,
          conversationId: target.conversationId,
          providerCode: s.error?.code ?? null,
        });
      }
    }
  }
  return applied;
}
