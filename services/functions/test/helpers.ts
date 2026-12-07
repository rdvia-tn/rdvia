// Shared setup for the integration tests (Firestore + Auth emulators).
import { randomUUID } from "node:crypto";
import { getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import type { HttpsError } from "firebase-functions/https";
import { DateTime } from "luxon";
import { expect } from "vitest";
import { OfflineProvider, type LlmProvider } from "@rdvia/agent";
import type { ChannelProvider, SendRequest, SendResult } from "@rdvia/channels";
import type { Caller, Deps, InboundTask } from "../src/deps.js";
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
}

export interface TestDeps extends Deps {
  fake: FakeChannel;
  tasks: InboundTask[];
  setLlm: (provider: LlmProvider) => void;
  setNow: (ms: number) => void;
}

/** Deps with a fixed clock, a fake channel, a recorded task queue and a swappable LLM provider. */
export function makeDeps(): TestDeps {
  const fake = new FakeChannel();
  const tasks: InboundTask[] = [];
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
    fake,
    tasks,
    setLlm: (p) => {
      llm = p;
    },
    setNow: (ms) => {
      now = ms;
    },
  };
}

export const deps = makeDeps();

export async function newUser(): Promise<Caller> {
  const user = await auth.createUser({ email: `${randomUUID()}@example.test`, password: "secret123" });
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
