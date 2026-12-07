import { Timestamp } from "firebase-admin/firestore";
import type { Command, CommandResults, PaymentRecord } from "@rdvia/shared";
import { audit } from "../audit.js";
import type { Ctx } from "../deps.js";
import { DomainError } from "../errors.js";
import { paths } from "../paths.js";

type Cmd<T extends Command["type"]> = Extract<Command, { type: T }>;

/**
 * The team refunded a deposit paid after its hold expired (`paid_late`). Refunds happen in the gateway's own
 * dashboard: Rdvia only records that it was done.
 */
export async function markPaymentRefunded(
  ctx: Ctx,
  cmd: Cmd<"payment.markRefunded">,
): Promise<CommandResults["payment.markRefunded"]> {
  const p = paths(ctx.db, cmd.businessId);
  const ref = p.payments.doc(cmd.paymentId);
  await ctx.db.runTransaction(async (tx) => {
    const payment = (await tx.get(ref)).data() as PaymentRecord<Timestamp> | undefined;
    if (!payment) throw new DomainError("not_found", "Payment not found");
    if (payment.status !== "paid_late") throw new DomainError("invalid_transition", "Only late payments are refunded");
    tx.update(ref, { status: "refunded", updatedAt: Timestamp.fromMillis(ctx.now()) });
    audit(ctx, p, tx, "payment.refunded", { type: "payment", id: cmd.paymentId });
  });
  return { ok: true };
}
