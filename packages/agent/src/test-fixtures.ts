// Shared test fixtures (not exported from the package).
import type { BusinessSnapshot, TurnSnapshot } from "./prompt.js";
import type { AgentToolHandlers } from "./tools.js";

export const business: BusinessSnapshot = {
  name: "Cabinet Dentaire El Menzah",
  type: "dentist",
  timezone: "Africa/Tunis",
  defaultLanguage: "fr",
  phone: "+21671000000",
  openingHours: {
    "1": [
      { start: "09:00", end: "13:00" },
      { start: "15:00", end: "19:00" },
    ],
    "6": [{ start: "09:00", end: "13:00" }],
  },
  exceptions: [{ label: "Aïd", from: "2027-03-20", to: "2027-03-21", closed: true, intervals: [] }],
  services: [
    {
      id: "svc_clean",
      name: { fr: "Détartrage", ar: "تنظيف" },
      durationMin: 30,
      priceMillimes: 60_000,
      deposit: { type: "none" },
    },
    {
      id: "svc_ortho",
      name: { fr: "Orthodontie" },
      durationMin: 45,
      priceMillimes: 150_500,
      deposit: { type: "percent", percent: 20 },
    },
  ],
  staff: [{ id: "st_amel", name: "Dr Amel", serviceIds: ["svc_clean", "svc_ortho"] }],
  reasonCategories: ["checkup", "cleaning", "treatment", "orthodontics", "emergency", "other"],
  minNoticeMin: 60,
  maxDaysAhead: 60,
};

export const turn: TurnSnapshot = {
  localNow: "2026-12-07 09:12 (Monday)",
  client: { profileName: "Sami", knownName: null, phoneKnown: true, preferredLanguage: null },
  upcoming: [],
};

export function stubHandlers(overrides: Partial<AgentToolHandlers> = {}): AgentToolHandlers {
  const ok = () => Promise.resolve({ ok: true as const, data: { ok: true } });
  return {
    get_business_info: ok,
    check_availability: ok,
    create_booking: ok,
    reschedule_booking: ok,
    cancel_booking: ok,
    request_deposit: ok,
    handoff_to_human: ok,
    ...overrides,
  };
}
