import { Timestamp } from "firebase-admin/firestore";
import { DateTime } from "luxon";
import {
  REASON_CATEGORIES,
  type AppointmentRecord,
  type ClientRecord,
  type ExceptionRecord,
  type Language,
  type LocalizedText,
  type ServiceRecord,
  type StaffRecord,
} from "@rdvia/shared";
import type { BusinessSnapshot, TurnSnapshot } from "@rdvia/agent";
import { localDate } from "@rdvia/scheduling";
import type { BusinessDoc } from "../domain/schedule.js";
import { isActive } from "../domain/schedule.js";
import type { TenantPaths } from "../paths.js";
import type { ConversationDoc } from "./conversations.js";

/** Local time as the agent reads it, e.g. `2026-12-07 09:12 (Monday)`. */
export const localLabel = (ms: number, zone: string): string =>
  DateTime.fromMillis(ms, { zone }).setLocale("en").toFormat("yyyy-MM-dd HH:mm (cccc)");

/** ISO-8601 with the business's UTC offset, e.g. `2026-12-14T10:00:00+01:00`: what tools return and accept. */
export const localIso = (ms: number, zone: string): string =>
  DateTime.fromMillis(ms, { zone }).toISO({ suppressMilliseconds: true }) ?? new Date(ms).toISOString();

export const nameIn = (n: LocalizedText, lang: Language): string => n[lang] ?? n.fr ?? n.ar ?? n.en ?? "";

export interface BusinessView {
  snapshot: BusinessSnapshot;
  services: Map<string, ServiceRecord<Timestamp>>;
  staffNames: Map<string, string>;
}

/** What the agent knows about the business: active services and staff, current and future exceptions. */
export async function businessView(p: TenantPaths, business: BusinessDoc, now: number): Promise<BusinessView> {
  const today = localDate(now, business.timezone);
  const [services, staff, exceptions] = await Promise.all([
    p.services.where("active", "==", true).get(),
    p.staff.where("active", "==", true).get(),
    p.exceptions.where("to", ">=", today).get(),
  ]);
  const serviceMap = new Map(services.docs.map((d) => [d.id, d.data() as ServiceRecord<Timestamp>]));
  const staffList = staff.docs.map((d) => ({ id: d.id, ...(d.data() as StaffRecord<Timestamp>) }));
  const snapshot: BusinessSnapshot = {
    name: business.name,
    type: business.type,
    timezone: business.timezone,
    defaultLanguage: business.defaultLanguage,
    phone: business.phone,
    openingHours: business.openingHours,
    exceptions: exceptions.docs
      .map((d) => d.data() as ExceptionRecord<Timestamp>)
      .sort((a, b) => a.from.localeCompare(b.from))
      .map((e) => ({ label: e.label, from: e.from, to: e.to, closed: e.closed, intervals: e.intervals })),
    services: [...serviceMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([id, s]) => ({
        id,
        name: s.name,
        durationMin: s.durationMin,
        priceMillimes: s.priceMillimes,
        deposit: s.deposit,
      })),
    staff: staffList
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((s) => ({ id: s.id, name: s.name, serviceIds: s.serviceIds.filter((id) => serviceMap.has(id)) })),
    reasonCategories: REASON_CATEGORIES[business.type],
    minNoticeMin: business.settings.minNoticeMin,
    maxDaysAhead: business.settings.maxDaysAhead,
  };
  return { snapshot, services: serviceMap, staffNames: new Map(staffList.map((s) => [s.id, s.name])) };
}

/** Per-turn context: local time, what is known about the client and their upcoming appointments. */
export async function turnView(
  p: TenantPaths,
  business: BusinessDoc,
  view: BusinessView,
  conv: ConversationDoc,
  client: ClientRecord<Timestamp> | null,
  now: number,
): Promise<TurnSnapshot> {
  const upcoming = conv.clientId
    ? await p.appointments
        .where("clientId", "==", conv.clientId)
        .where("startAt", ">=", Timestamp.fromMillis(now))
        .orderBy("startAt")
        .limit(10)
        .get()
    : null;
  const lang = client?.preferredLanguage ?? business.defaultLanguage;
  return {
    localNow: localLabel(now, business.timezone),
    client: {
      profileName: conv.profileName,
      knownName: client?.name ?? null,
      phoneKnown: conv.clientPhone !== null,
      preferredLanguage: client?.preferredLanguage ?? null,
    },
    upcoming: (upcoming?.docs ?? [])
      .map((d) => ({ id: d.id, a: d.data() as AppointmentRecord<Timestamp> }))
      .filter(({ a }) => isActive(a.status))
      .slice(0, 5)
      .map(({ id, a }) => {
        const service = view.services.get(a.serviceId);
        return {
          appointmentId: id,
          service: service ? nameIn(service.name, lang) : a.serviceId,
          staff: view.staffNames.get(a.staffId) ?? a.staffId,
          localStart: localLabel(a.startAt.toMillis(), business.timezone),
          status: a.status,
        };
      }),
  };
}

const LOCALES: Record<Language, string> = { fr: "fr-TN", ar: "ar-TN", en: "en-GB" };

/** Day and time of an appointment for messages to the client, e.g. `lundi 14 décembre` and `10:30`. */
export function localDayTime(ms: number, zone: string, lang: Language): { date: string; time: string } {
  const dt = DateTime.fromMillis(ms, { zone }).setLocale(LOCALES[lang]).reconfigure({ numberingSystem: "latn" });
  return { date: dt.toFormat("cccc d LLLL"), time: dt.toFormat("HH:mm") };
}
