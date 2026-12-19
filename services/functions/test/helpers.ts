// Shared setup for the integration tests (Firestore + Auth emulators).
import { randomUUID } from "node:crypto";
import { getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import type { HttpsError } from "firebase-functions/https";
import { DateTime } from "luxon";
import { expect } from "vitest";
import { OfflineProvider, type LlmProvider } from "@rdvia/agent";
import type { CalendarEvent, CalendarProvider, CalendarResult } from "@rdvia/calendar";
import type {
  ChannelProvider,
  PushMessage,
  PushProvider,
  PushReceipt,
  PushReceiptsResult,
  PushSendResult,
  SendRequest,
  SendResult,
} from "@rdvia/channels";
import type {
  CreatePaymentRequest,
  CreatePaymentResult,
  PaymentProvider,
  VerifiedPayment,
  VerifyPaymentResult,
} from "@rdvia/payments";
import type {
  Caller,
  Deps,
  InboundTask,
  PaymentTask,
  PushTask,
  RecordingStore,
  ReminderTask,
  RuntimeConfig,
} from "../src/deps.js";
import type { ConnectOutcome, VoiceWorker, WorkerCall } from "../src/voice/worker.js";
import { RATE_LIMITS } from "@rdvia/shared";
import { dispatch } from "../src/dispatch.js";
import type { Logger } from "../src/log.js";

if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  throw new Error("Run inside `firebase emulators:exec --only firestore,auth` (see package.json test script)");
}

export const app = getApps()[0] ?? initializeApp({ projectId: "demo-rdvia" });
export const db = getFirestore(app);
export const auth = getAuth(app);

export const TZ = "Africa/Tunis";
export const at = (iso: string) => DateTime.fromISO(iso, { zone: TZ }).toMillis();
export const isoAt = (local: string) => new Date(at(local)).toISOString();
// Sunday 2026-12-06 08:00 Tunis; Monday 2026-12-07 is a working day in the default hours.
export const NOW = at("2026-12-06T08:00");

export const noop = (): void => undefined;
export const silent: Logger = { debug: noop, info: noop, warn: noop, error: noop, with: () => silent };

export interface LogEntry {
  level: "debug" | "info" | "warn" | "error";
  message: string;
  fields: Record<string, unknown>;
}

/** Logger that keeps every entry (with the context added by `with`), for asserting on log contracts. */
export function recordingLogger(
  entries: LogEntry[] = [],
  context: Record<string, unknown> = {},
): Logger & {
  entries: LogEntry[];
} {
  const add = (level: LogEntry["level"]) => (message: string, fields?: Record<string, unknown>) => {
    entries.push({ level, message, fields: { ...context, ...fields } });
  };
  return {
    entries,
    debug: add("debug"),
    info: add("info"),
    warn: add("warn"),
    error: add("error"),
    with: (extra) => recordingLogger(entries, { ...context, ...extra }),
  };
}
/** Channel double: records sends and answers from a queue (default: success with a fresh provider id). */
export class FakeChannel implements ChannelProvider {
  readonly channel = "whatsapp" as const;
  readonly sent: SendRequest[] = [];
  readonly read: string[] = [];
  readonly next: SendResult[] = [];
  send(request: SendRequest): Promise<SendResult> {
    this.sent.push(request);
    return Promise.resolve(this.next.shift() ?? { ok: true, providerMessageId: `wamid.out.${randomUUID()}` });
  }
  markRead(_from: string, providerMessageId: string): Promise<boolean> {
    this.read.push(providerMessageId);
    return Promise.resolve(true);
  }
  readonly callActions: { from: string; providerCallId: string; action: "reject" | "terminate" }[] = [];
  callAction(from: string, providerCallId: string, action: "reject" | "terminate"): Promise<boolean> {
    this.callActions.push({ from, providerCallId, action });
    return Promise.resolve(true);
  }
}

/** Push double: records each batch and answers from a queue (default: one ok ticket per message). */
export class FakePush implements PushProvider {
  maxBatch = 100;
  readonly batches: PushMessage[][] = [];
  readonly next: PushSendResult[] = [];
  /** Receipt per ticket id; ids not listed have no receipt yet. */
  readonly receiptMap = new Map<string, PushReceipt>();
  readonly receiptCalls: string[][] = [];
  private seq = 0;
  send(messages: PushMessage[]): Promise<PushSendResult> {
    this.batches.push(messages);
    const queued = this.next.shift();
    if (queued) return Promise.resolve(queued);
    return Promise.resolve({
      ok: true,
      tickets: messages.map(() => ({ ok: true as const, ticketId: `tk-${String(++this.seq)}` })),
    });
  }
  receipts(ticketIds: string[]): Promise<PushReceiptsResult> {
    this.receiptCalls.push(ticketIds);
    const receipts = new Map<string, PushReceipt>();
    for (const id of ticketIds) {
      const r = this.receiptMap.get(id);
      if (r) receipts.set(id, r);
    }
    return Promise.resolve({ ok: true, receipts });
  }
}

/** Voice worker double: records connects and terminates; `outcome` answers the next connects. */
export class FakeVoiceWorker implements VoiceWorker {
  readonly connects: (WorkerCall & { sdpOffer: string })[] = [];
  readonly terminates: WorkerCall[] = [];
  outcome: ConnectOutcome = "accepted";
  connect(call: WorkerCall & { sdpOffer: string }): Promise<ConnectOutcome> {
    this.connects.push(call);
    return Promise.resolve(this.outcome);
  }
  terminate(call: WorkerCall): Promise<void> {
    this.terminates.push(call);
    return Promise.resolve();
  }
}

/** Recording bucket double: `objects` holds the uploaded paths. */
export class FakeRecordings implements RecordingStore {
  readonly objects = new Set<string>();
  readonly deleted: string[] = [];
  signedUrl(path: string, ttlMs: number): Promise<string | null> {
    return Promise.resolve(this.objects.has(path) ? `https://storage.test/${path}?ttl=${String(ttlMs)}` : null);
  }
  delete(path: string): Promise<void> {
    this.deleted.push(path);
    this.objects.delete(path);
    return Promise.resolve();
  }
}

/** Gateway double: records created payments; `verified` answers Verify Payment by gateway id. */
export class FakePayments implements PaymentProvider {
  readonly name = "flouci" as const;
  readonly created: CreatePaymentRequest[] = [];
  readonly nextCreate: CreatePaymentResult[] = [];
  readonly verified = new Map<string, VerifyPaymentResult>();
  private seq = 0;
  createPayment(request: CreatePaymentRequest): Promise<CreatePaymentResult> {
    this.created.push(request);
    const id = `FP${String(++this.seq)}`;
    return Promise.resolve(
      this.nextCreate.shift() ?? { ok: true, providerPaymentId: id, link: `https://checkout.test/${id}` },
    );
  }
  verifyPayment(providerPaymentId: string): Promise<VerifyPaymentResult> {
    return Promise.resolve(this.verified.get(providerPaymentId) ?? { ok: false, retryable: false, code: "http_404" });
  }
  /** Make the gateway report a payment with this status (amount defaults to what was requested). */
  settle(providerPaymentId: string, status: VerifiedPayment["status"], amountMillimes?: number) {
    const index = Number(providerPaymentId.slice(2)) - 1;
    const amount = amountMillimes ?? this.created[index]?.amountMillimes ?? 0;
    this.verified.set(providerPaymentId, {
      ok: true,
      payment: { providerPaymentId, status, amountMillimes: amount, method: "card" },
    });
  }
}

export const TEST_CONFIG: RuntimeConfig = {
  paymentWebhookUrl: "https://hooks.test/flouciWebhook",
  paymentSuccessUrl: "https://app.test/paid",
  paymentFailUrl: "https://app.test/payment-failed",
  reminderTemplate: "appointment_reminder",
};

export interface TestDeps extends Deps {
  fake: FakeChannel;
  worker: FakeVoiceWorker;
  recs: FakeRecordings;
  /** Unset the worker or the bucket (null), or put them back. */
  setVoice: (v: { worker?: boolean; recordings?: boolean }) => void;
  pay: FakePayments;
  tasks: InboundTask[];
  reminderTasks: { task: ReminderTask; at: number; id: string }[];
  paymentTasks: PaymentTask[];
  pushFake: FakePush;
  pushTasks: PushTask[];
  setConfig: (config: Partial<RuntimeConfig>) => void;
  setLlm: (provider: LlmProvider) => void;
  setNow: (ms: number) => void;
}

/** Deps with a fixed clock, a fake channel, a recorded task queue and a swappable LLM provider. */
/**
 * Calendar double: keeps events by calendar and id like a real calendar (writing an id again replaces the event,
 * deleting a missing one succeeds), records every call, and answers from a queue (default: success).
 */
export class FakeCalendar implements CalendarProvider {
  readonly events = new Map<string, CalendarEvent>();
  readonly calls: { type: "upsert" | "delete"; calendarId: string; eventId: string }[] = [];
  readonly next: CalendarResult[] = [];
  upsertEvent(request: { calendarId: string; eventId: string; event: CalendarEvent }): Promise<CalendarResult> {
    this.calls.push({ type: "upsert", calendarId: request.calendarId, eventId: request.eventId });
    const failure = this.next.shift();
    if (failure && !failure.ok) return Promise.resolve(failure);
    this.events.set(`${request.calendarId}/${request.eventId}`, request.event);
    return Promise.resolve({ ok: true });
  }
  deleteEvent(request: { calendarId: string; eventId: string }): Promise<CalendarResult> {
    this.calls.push({ type: "delete", calendarId: request.calendarId, eventId: request.eventId });
    const failure = this.next.shift();
    if (failure && !failure.ok) return Promise.resolve(failure);
    this.events.delete(`${request.calendarId}/${request.eventId}`);
    return Promise.resolve({ ok: true });
  }
}

export function makeDeps(): TestDeps {
  const fake = new FakeChannel();
  const pay = new FakePayments();
  const worker = new FakeVoiceWorker();
  const recs = new FakeRecordings();
  let voice = { worker: true, recordings: true };
  const tasks: InboundTask[] = [];
  const reminderTasks: TestDeps["reminderTasks"] = [];
  const paymentTasks: PaymentTask[] = [];
  const pushFake = new FakePush();
  const pushTasks: PushTask[] = [];
  let config: RuntimeConfig = { ...TEST_CONFIG };
  let llm: LlmProvider = new OfflineProvider();
  let now = NOW;
  return {
    db,
    auth,
    now: () => now,
    newId: () => db.collection("_").doc().id,
    channel: () => fake,
    llm: () => llm,
    enqueueInbound: (task) => {
      tasks.push(task);
      return Promise.resolve();
    },
    payments: () => pay,
    enqueueReminder: (task, at, id) => {
      if (!reminderTasks.some((t) => t.id === id)) reminderTasks.push({ task, at, id });
      return Promise.resolve();
    },
    enqueuePayment: (task) => {
      paymentTasks.push(task);
      return Promise.resolve();
    },
    config: () => config,
    voiceWorker: () => (voice.worker ? worker : null),
    recordings: () => (voice.recordings ? recs : null),
    push: () => pushFake,
    enqueuePush: (task) => {
      if (!pushTasks.some((t) => t.pushId === task.pushId)) pushTasks.push(task);
      return Promise.resolve();
    },
    rateLimits: RATE_LIMITS,
    pushFake,
    pushTasks,
    worker,
    recs,
    setVoice: (v) => {
      voice = { ...voice, ...v };
    },
    setConfig: (c) => {
      config = { ...config, ...c };
    },
    fake,
    pay,
    tasks,
    reminderTasks,
    paymentTasks,
    setLlm: (p) => {
      llm = p;
    },
    setNow: (ms) => {
      now = ms;
    },
  };
}

export const deps = makeDeps();

/**
 * A signed-up user. Approved by a Rdvia operator unless `approved` is false (ADR-0019), so tests that are not about
 * approval can create businesses.
 */
export async function newUser({ approved = true }: { approved?: boolean } = {}): Promise<Caller> {
  const user = await auth.createUser({ email: `${randomUUID()}@example.test`, password: "secret123" });
  if (approved) {
    await db.doc(`accountRequests/${user.uid}`).set({
      status: "approved",
      requestedAt: Timestamp.now(),
      decidedAt: Timestamp.now(),
      decidedBy: "test-operator",
    });
  }
  return { uid: user.uid, email: user.email ?? null };
}

export const call = <T = Record<string, unknown>>(caller: Caller | null, data: unknown, d: Deps = deps) =>
  dispatch(d, caller, data, randomUUID(), silent) as Promise<T>;

export async function expectError(p: Promise<unknown>, code: string, domainCode?: string) {
  try {
    await p;
  } catch (e) {
    const err = e as HttpsError;
    expect(err.code).toBe(code);
    if (domainCode) expect((err.details as { code?: string }).code).toBe(domainCode);
    return err;
  }
  throw new Error(`expected ${code}`);
}

export const client = {
  name: "Sami",
  phone: "+21620123456",
  preferredLanguage: "ar",
  consent: { whatsapp: true },
} as const;

/** A business with one 30-min cleaning (+10 min buffer) and one staff member. */
export async function setupBusiness() {
  const owner = await newUser();
  const { businessId } = await call<{ businessId: string }>(owner, {
    type: "business.create",
    profile: { name: "Cabinet El Menzah", type: "dentist", defaultLanguage: "fr" },
  });
  const { serviceId } = await call<{ serviceId: string }>(owner, {
    type: "service.upsert",
    businessId,
    service: {
      name: { fr: "Détartrage" },
      durationMin: 30,
      bufferMin: 10,
      priceMillimes: 60_000,
      deposit: { type: "none" },
      active: true,
    },
  });
  const { staffId } = await call<{ staffId: string }>(owner, {
    type: "staff.upsert",
    businessId,
    staff: { name: "Dr Amel", serviceIds: [serviceId], hours: null, active: true },
  });
  return { owner, businessId, serviceId, staffId };
}

export const book = (
  caller: Caller,
  b: Awaited<ReturnType<typeof setupBusiness>>,
  local: string,
  phone: string = client.phone,
) =>
  call<{ appointmentId: string; clientId: string }>(caller, {
    type: "appointment.create",
    businessId: b.businessId,
    serviceId: b.serviceId,
    staffId: b.staffId,
    startAt: isoAt(local),
    reasonCategory: "cleaning",
    client: { ...client, phone },
  });

export async function addStaffMember(businessId: string) {
  const staff = await newUser();
  await db.doc(`businesses/${businessId}/members/${staff.uid}`).set({
    role: "staff",
    email: staff.email,
    createdAt: Timestamp.now(),
  });
  return staff;
}

/** Connect a WhatsApp number to a business, as `infra/scripts/link-whatsapp-number.mjs` does. */
export async function linkWhatsApp(businessId: string, phoneNumberId = `pn${randomUUID().slice(0, 8)}`) {
  await db.doc(`businesses/${businessId}`).update({ whatsapp: { phoneNumberId, displayPhone: "+21670000000" } });
  await db
    .doc(`whatsappNumbers/${phoneNumberId}`)
    .set({ businessId, displayPhone: "+21670000000", createdAt: Timestamp.now() });
  return phoneNumberId;
}
