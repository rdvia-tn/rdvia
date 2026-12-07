import { HANDOFF_REASONS, LANGUAGES } from "@rdvia/shared";
import { z } from "zod";
import type { ToolSpec } from "./llm.js";

/**
 * The receptionist's tools. This package defines the contracts (name, description, input schema); the server
 * implements them (`AgentToolHandlers`) with domain functions. The model never chooses the business or the
 * client: both come from the server context of the conversation, never from tool input.
 */

const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "invalid id");
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD");
const instant = z.iso.datetime({ offset: true });

export const toolInputSchemas = {
  get_business_info: z.object({}).strict(),
  check_availability: z
    .object({
      service_id: id.describe("Service id from get_business_info."),
      date: date.describe("Local date in the business timezone, YYYY-MM-DD."),
      staff_id: id.nullable().describe("A specific staff member, or null for anyone who performs the service."),
    })
    .strict(),
  create_booking: z
    .object({
      service_id: id,
      staff_id: id.describe("Staff id of the chosen slot (from check_availability)."),
      start_at: instant.describe("Slot start exactly as returned by check_availability (ISO-8601 with offset)."),
      reason_category: z.string().min(1).max(40).describe("One of the business's reason categories."),
      client_name: z.string().trim().min(1).max(80).describe("Name the client gave for the booking."),
      client_language: z.enum(LANGUAGES).describe("Language for messages to this client: ar, fr or en."),
      client_phone: z
        .string()
        .max(20)
        .nullable()
        .describe("Only when the context says the client's phone number is unknown: the number they gave. Else null."),
      reminders_opt_in: z
        .boolean()
        .describe(
          "The client's answer when asked whether the business may send them appointment reminders and booking updates on WhatsApp. False unless they clearly said yes.",
        ),
    })
    .strict(),
  reschedule_booking: z
    .object({
      appointment_id: id.describe("One of the client's upcoming appointments listed in the context."),
      new_start_at: instant.describe("New slot start from check_availability."),
      staff_id: id.nullable().describe("Staff id of the new slot, or null to keep the same staff member."),
    })
    .strict(),
  cancel_booking: z.object({ appointment_id: id }).strict(),
  request_deposit: z.object({ appointment_id: id }).strict(),
  handoff_to_human: z
    .object({
      reason: z
        .enum(
          HANDOFF_REASONS.filter((r) => ["client_request", "agent_unsure", "complaint", "out_of_scope"].includes(r)),
        )
        .describe("Why a person from the team must take over."),
    })
    .strict(),
} as const;

export type ToolName = keyof typeof toolInputSchemas;
export type ToolInput<N extends ToolName> = z.infer<(typeof toolInputSchemas)[N]>;

const DESCRIPTIONS: Record<ToolName, string> = {
  get_business_info:
    "Get the business profile: services (ids, durations, prices in TND, deposit rules), staff, opening hours, exceptions and reason categories. Call it before answering questions about services, prices or hours if they are not already in the context.",
  check_availability:
    "List free slots for a service on one local date. Returns slots with staff_id and start_at. Use it before proposing times; never invent a time.",
  create_booking:
    "Book a slot for the client in this conversation. Only call it after the client explicitly confirmed the service, date, time and their name, and answered whether they want WhatsApp reminders. Returns the appointment id and its status: confirmed, or pending_deposit when the service needs a deposit (the slot is then held until hold_until). Or an error code such as slot_unavailable.",
  reschedule_booking:
    "Move one of the client's upcoming appointments to a new free slot. Only after the client confirmed the new time.",
  cancel_booking: "Cancel one of the client's upcoming appointments, after the client confirmed which one.",
  request_deposit:
    "Get the deposit payment link for one of the client's appointments that is pending_deposit. Returns the amount, the payment link and the local time the slot is held until; send the link exactly as returned. Errors: deposit_not_required, already_paid, deposit_expired (the hold was released: offer to book again), payment_unavailable (hand off to the team).",
  handoff_to_human:
    "Hand the conversation to a person from the team. Use it when the client asks for a person, complains, asks something you cannot answer from the business information, or when you are unsure. After calling it, tell the client someone from the team will reply.",
};

/**
 * JSON Schema for the model, generated from the zod schema without `$schema`, `pattern` and `format`: regexes
 * cost tokens and add nothing the descriptions don't say. Inputs are validated with the full zod schema anyway.
 */
function forModel(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(forModel);
  if (node === null || typeof node !== "object") return node;
  return Object.fromEntries(
    Object.entries(node)
      .filter(([k]) => k !== "$schema" && k !== "pattern" && k !== "format")
      .map(([k, v]) => [k, forModel(v)]),
  );
}

/** Tool specs for the LLM: descriptions plus JSON Schema generated from the zod schemas. */
export const toolSpecs: ToolSpec[] = (Object.keys(toolInputSchemas) as ToolName[]).map((name) => ({
  name,
  description: DESCRIPTIONS[name],
  inputSchema: forModel(z.toJSONSchema(toolInputSchemas[name], { io: "input" })) as Record<string, unknown>,
}));

/** A tool outcome the model can act on. `error` codes are stable strings (domain error codes). */
export type ToolResult = { ok: true; data: unknown } | { ok: false; error: string; message?: string };

/** Server-side implementations. Each receives validated input; tenant and client come from the server context. */
export type AgentToolHandlers = { [N in ToolName]: (input: ToolInput<N>) => Promise<ToolResult> };
