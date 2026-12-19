import { HttpsError } from "firebase-functions/https";
import {
  commandSchema,
  PLATFORM_ADMIN_COMMANDS,
  type Command,
  type CommandResults,
  type CommandType,
} from "@rdvia/shared";
import { requireAccess, requirePlatformAdmin } from "./authz.js";
import type { Caller, Ctx, Deps } from "./deps.js";
import { invalidArgument, toHttpsError } from "./errors.js";
import { createAppointment, getAvailability, setAppointmentStatus } from "./handlers/appointments.js";
import {
  completeOnboarding,
  createBusiness,
  setOpeningHours,
  setSettings,
  updateProfile,
} from "./handlers/business.js";
import { deleteClient, exportClient } from "./handlers/clients.js";
import { deleteAccount, deleteBusiness, transferOwnership } from "./handlers/account.js";
import { decideAccountRequest, listAccountRequests, requestAccess } from "./handlers/accountRequests.js";
import {
  extendTrialCommand,
  getBilling,
  payOnlineCommand,
  recordPaymentCommand,
  selectPlanCommand,
  voidInvoiceCommand,
} from "./handlers/billing.js";
import { callRecordingUrl } from "./handlers/calls.js";
import { registerDevice, setNotifications, unregisterDevice } from "./handlers/devices.js";
import { markPaymentRefunded } from "./handlers/payments.js";
import { markConversationRead, replyToConversation, setConversationMode } from "./handlers/conversations.js";
import { closeSupport, listBusinesses, listUsers, openSupport } from "./handlers/operator.js";
import {
  deleteAccountAsOperator,
  sendPasswordResetAsOperator,
  setAccountDisabled,
  setPasswordAsOperator,
  setPlatformAdmin,
} from "./handlers/operatorAccounts.js";
import { acceptInvitation, createInvitation, removeMember, revokeInvitation } from "./handlers/team.js";
import { deleteException, upsertException, upsertService, upsertStaff } from "./handlers/config.js";
import { createLogger, type Logger } from "./log.js";
import { enforceRateLimit } from "./rateLimit.js";

type Handlers = { [K in CommandType]: (ctx: Ctx, cmd: Extract<Command, { type: K }>) => Promise<CommandResults[K]> };

const handlers: Handlers = {
  "business.create": createBusiness,
  "business.update": updateProfile,
  "business.setSettings": setSettings,
  "business.setOpeningHours": setOpeningHours,
  "business.completeOnboarding": completeOnboarding,
  "service.upsert": upsertService,
  "staff.upsert": upsertStaff,
  "exception.upsert": upsertException,
  "exception.delete": deleteException,
  "availability.get": getAvailability,
  "appointment.create": createAppointment,
  "appointment.setStatus": setAppointmentStatus,
  "client.export": exportClient,
  "client.delete": deleteClient,
  "conversation.reply": replyToConversation,
  "conversation.setMode": setConversationMode,
  "conversation.markRead": markConversationRead,
  "invitation.create": createInvitation,
  "invitation.revoke": revokeInvitation,
  "invitation.accept": acceptInvitation,
  "member.remove": removeMember,
  "business.transferOwnership": transferOwnership,
  "business.delete": deleteBusiness,
  "account.delete": deleteAccount,
  "payment.markRefunded": markPaymentRefunded,
  "call.recordingUrl": callRecordingUrl,
  "device.register": registerDevice,
  "device.unregister": unregisterDevice,
  "member.setNotifications": setNotifications,
  "billing.selectPlan": selectPlanCommand,
  "billing.payOnline": payOnlineCommand,
  "billing.get": getBilling,
  "billing.recordPayment": recordPaymentCommand,
  "billing.voidInvoice": voidInvoiceCommand,
  "billing.extendTrial": extendTrialCommand,
  "account.requestAccess": requestAccess,
  "accountRequest.list": listAccountRequests,
  "accountRequest.decide": decideAccountRequest,
  "operator.listBusinesses": listBusinesses,
  "operator.listUsers": listUsers,
  "support.open": openSupport,
  "support.close": closeSupport,
  "operator.deleteAccount": deleteAccountAsOperator,
  "operator.setAccountDisabled": setAccountDisabled,
  "operator.setPlatformAdmin": setPlatformAdmin,
  "operator.updateBusiness": updateProfile,
  "operator.setPassword": setPasswordAsOperator,
  "operator.sendPasswordReset": sendPasswordResetAsOperator,
};

/**
 * Entry point of the command API: authenticate, validate, rate-limit, authorise, run, log. Every outcome is logged once
 * with the correlation id, command type, business id and duration (no personal data).
 */
export async function dispatch(
  deps: Deps,
  caller: Caller | null,
  data: unknown,
  correlationId: string,
  baseLogger: Logger = createLogger({ correlationId }),
): Promise<unknown> {
  const started = Date.now();
  let log = baseLogger;
  try {
    if (!caller) throw new HttpsError("unauthenticated", "Sign in required");
    log = log.with({ uid: caller.uid });

    const parsed = commandSchema.safeParse(data);
    if (!parsed.success) throw invalidArgument(parsed.error);
    const cmd = parsed.data;
    log = log.with({ command: cmd.type, ...("businessId" in cmd ? { businessId: cmd.businessId } : {}) });
    await enforceRateLimit(deps, log, caller.uid, cmd.type);

    // Operator commands (ADR-0015) are authorised by the platform-admin list instead of a role in the business.
    const operator = PLATFORM_ADMIN_COMMANDS.has(cmd.type);
    const ctx: Ctx = {
      ...deps,
      caller,
      actor: { type: operator ? "operator" : "member", uid: caller.uid },
      correlationId,
      log,
    };
    if (operator) await requirePlatformAdmin(ctx);
    else if ("businessId" in cmd && (await requireAccess(ctx, cmd.businessId, cmd.type)) === "operator") {
      // An operator working in a business they opened (ADR-0022): audit entries and logs say so.
      log = log.with({ support: true });
      ctx.actor = { type: "operator", uid: caller.uid };
      ctx.log = log;
    }

    const run = handlers[cmd.type] as (ctx: Ctx, cmd: Command) => Promise<unknown>;
    const result = await run(ctx, cmd);
    log.info("command ok", { durationMs: Date.now() - started });
    return result;
  } catch (err) {
    const httpsError = toHttpsError(err, correlationId);
    const fields = { durationMs: Date.now() - started, errorCode: httpsError.code };
    if (httpsError.code === "internal") {
      log.error("command failed", {
        ...fields,
        error: err instanceof Error ? (err.stack ?? err.message) : String(err),
      });
    } else {
      log.warn("command rejected", { ...fields, reason: httpsError.message });
    }
    throw httpsError;
  }
}
