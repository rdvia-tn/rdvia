import { Timestamp } from "firebase-admin/firestore";
import { normalizePhone, type DepositRule } from "@rdvia/shared";
import { formatDinars, type AgentToolHandlers, type ToolResult } from "@rdvia/agent";
import type { DomainCtx } from "../deps.js";
import { availableSlots, book, changeStatus, loadAppointment, reschedule } from "../domain/booking.js";
import type { BusinessDoc } from "../domain/schedule.js";
import { DomainError } from "../errors.js";
import { paths } from "../paths.js";
import { localIso, type BusinessView } from "./context.js";
import { handoff, type ConversationDoc } from "./conversations.js";

/** Slots returned per availability call: enough for one day, small enough for the context window. */
const MAX_SLOTS = 48;

export interface ToolScope {
  businessId: string;
  conversationId: string;
  business: BusinessDoc;
  view: BusinessView;
  /** Mutable: `clientId` is set by create_booking so later tools in the same turn see the new client. */
  conversation: ConversationDoc;
}

export function depositAmount(rule: DepositRule, priceMillimes: number): number {
  if (rule.type === "none") return 0;
  if (rule.type === "fixed") return rule.amountMillimes;
  return Math.round((priceMillimes * rule.percent) / 100);
}

/**
 * Server side of the agent's tools. The business and the client come from the conversation, never from tool
 * input: the model can only see and change this client's own appointments. Business-rule failures are returned
 * to the model as error codes it can explain; anything else is logged and reported as `internal_error`.
 */
export function agentTools(ctx: DomainCtx, scope: ToolScope): AgentToolHandlers {
  const { businessId, business, view } = scope;
  const zone = business.timezone;
  const conv = scope.conversation;

  const guard =
    <I>(name: string, fn: (input: I) => Promise<ToolResult>) =>
    async (input: I): Promise<ToolResult> => {
      try {
        return await fn(input);
      } catch (err) {
        if (err instanceof DomainError) return { ok: false, error: err.code };
        ctx.log.error("agent tool failed", { tool: name, error: err instanceof Error ? err.message : String(err) });
        return { ok: false, error: "internal_error" };
      }
    };

  return {
    get_business_info: guard("get_business_info", () => Promise.resolve({ ok: true, data: view.snapshot })),

    check_availability: guard("check_availability", async (i) => {
      const slots = await availableSlots(ctx, businessId, {
        serviceId: i.service_id,
        date: i.date,
        staffId: i.staff_id,
        applyClientLimits: true,
      });
      return {
        ok: true,
        data: {
          date: i.date,
          slots: slots.slice(0, MAX_SLOTS).map((s) => ({ staff_id: s.staffId, start_at: localIso(s.start, zone) })),
          ...(slots.length > MAX_SLOTS ? { more: slots.length - MAX_SLOTS } : {}),
        },
      };
    }),

    create_booking: guard("create_booking", async (i) => {
      const phone = conv.clientPhone ?? (i.client_phone ? normalizePhone(i.client_phone) : null);
      if (!phone) return { ok: false, error: "phone_required", message: "Ask the client for a valid phone number." };
      const booked = await book(ctx, businessId, {
        serviceId: i.service_id,
        staffId: i.staff_id,
        start: Date.parse(i.start_at),
        reasonCategory: i.reason_category,
        // The client wrote to the business on WhatsApp: replies and booking messages on that channel.
        client: { name: i.client_name, phone, preferredLanguage: i.client_language, consentWhatsapp: true },
        channel: "whatsapp",
        createdBy: { type: "ai" },
        applyClientLimits: true,
      });
      if (conv.clientId !== booked.clientId) {
        await paths(ctx.db, businessId)
          .conversations.doc(scope.conversationId)
          .update({
            clientId: booked.clientId,
            updatedAt: Timestamp.fromMillis(ctx.now()),
          });
        conv.clientId = booked.clientId;
      }
      const service = view.services.get(i.service_id);
      const deposit = service ? depositAmount(service.deposit, service.priceMillimes) : 0;
      return {
        ok: true,
        data: {
          appointment_id: booked.appointmentId,
          status: "confirmed",
          start_at: localIso(booked.start, zone),
          deposit_required: deposit > 0,
        },
      };
    }),

    reschedule_booking: guard("reschedule_booking", async (i) => {
      if (!conv.clientId) return { ok: false, error: "not_found" };
      const moved = await reschedule(ctx, businessId, {
        appointmentId: i.appointment_id,
        start: Date.parse(i.new_start_at),
        staffId: i.staff_id,
        applyClientLimits: true,
        ownerClientId: conv.clientId,
      });
      return {
        ok: true,
        data: { status: "confirmed", start_at: localIso(moved.start, zone), staff_id: moved.staffId },
      };
    }),

    cancel_booking: guard("cancel_booking", async (i) => {
      if (!conv.clientId) return { ok: false, error: "not_found" };
      await changeStatus(ctx, businessId, i.appointment_id, "cancelled", conv.clientId);
      return { ok: true, data: { status: "cancelled" } };
    }),

    request_deposit: guard("request_deposit", async (i) => {
      if (!conv.clientId) return { ok: false, error: "not_found" };
      const appt = await loadAppointment(paths(ctx.db, businessId), i.appointment_id, conv.clientId);
      const service = view.services.get(appt.serviceId);
      const amount = service ? depositAmount(service.deposit, service.priceMillimes) : 0;
      if (amount === 0) return { ok: true, data: { required: false } };
      return {
        ok: true,
        data: {
          required: true,
          amount: formatDinars(amount),
          payment_link: null,
          note: "Online payment is not available yet; the team will send payment details.",
        },
      };
    }),

    handoff_to_human: guard("handoff_to_human", async (i) => {
      await handoff(ctx, businessId, scope.conversationId, i.reason);
      conv.mode = "human";
      return { ok: true, data: { handed_off: true } };
    }),
  };
}
