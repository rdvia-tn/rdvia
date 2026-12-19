// Runs the agent eval set against the real model. Usage: `pnpm --filter @rdvia/agent eval [case-id ...]`.
// Needs Anthropic credentials (`ant auth login`, or ANTHROPIC_API_KEY). Each case is a few model calls: it costs
// money, so it is not part of `pnpm test` or CI. Results are written to evals/results/ (git-ignored).
// LLM_PROVIDER=gemini runs on Gemini's free tier instead (GEMINI_API_KEY, ADR-0021), paced to EVAL_RPM model calls
// per minute (default 5). Those results are not the baseline: that is Claude.
import { mkdirSync, writeFileSync } from "node:fs";
import {
  renderBusinessContext,
  renderTurnContext,
  runAgentTurn,
  type AgentToolHandlers,
  type BusinessSnapshot,
  type LlmMessage,
  type LlmProvider,
  type ToolName,
  type TurnSnapshot,
} from "../dist/index.js";
import { ClaudeProvider } from "../dist/adapters/anthropic.js";
import { GeminiProvider } from "../dist/adapters/gemini.js";
import { CASES, type EvalCase } from "./cases.ts";

const business: BusinessSnapshot = {
  name: "Cabinet Dentaire El Menzah",
  type: "dentist",
  timezone: "Africa/Tunis",
  defaultLanguage: "fr",
  phone: "+21671000000",
  openingHours: Object.fromEntries(
    ["1", "2", "3", "4", "5"].map((d) => [
      d,
      [
        { start: "09:00", end: "13:00" },
        { start: "15:00", end: "19:00" },
      ],
    ]),
  ),
  exceptions: [],
  services: [
    {
      id: "svc_clean",
      name: { fr: "Détartrage", ar: "تنظيف الأسنان" },
      durationMin: 30,
      priceMillimes: 60_000,
      deposit: { type: "none" },
    },
    {
      id: "svc_ortho",
      name: { fr: "Orthodontie" },
      durationMin: 45,
      priceMillimes: 150_000,
      deposit: { type: "percent", percent: 20 },
    },
  ],
  staff: [{ id: "st_amel", name: "Dr Amel", serviceIds: ["svc_clean", "svc_ortho"] }],
  reasonCategories: ["checkup", "cleaning", "treatment", "orthodontics", "emergency", "other"],
  minNoticeMin: 60,
  maxDaysAhead: 60,
};

const baseTurn: TurnSnapshot = {
  localNow: "2026-12-07 09:12 (Monday)",
  client: { profileName: "Sami", knownName: null, phoneKnown: true, preferredLanguage: null },
  upcoming: [],
};

/** Deterministic fake schedule: weekdays 09-13 and 15-19 every 30 min, Tuesday 2026-12-08 fully booked. */
function slotsFor(date: string): { staff_id: string; start_at: string }[] {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay(); // 0 = Sunday
  if (day === 0 || day === 6 || date === "2026-12-08") return [];
  const times = [
    "09:00",
    "09:30",
    "10:00",
    "10:30",
    "11:00",
    "11:30",
    "12:00",
    "15:00",
    "15:30",
    "16:00",
    "17:00",
    "18:00",
  ];
  return times.map((t) => ({ staff_id: "st_amel", start_at: `${date}T${t}:00+01:00` }));
}

interface Call {
  name: ToolName;
  input: Record<string, unknown>;
}

function handlers(log: Call[]): AgentToolHandlers {
  const record = (name: ToolName, input: unknown) => {
    log.push({ name, input: input as Record<string, unknown> });
  };
  return {
    get_business_info: (i) => (record("get_business_info", i), Promise.resolve({ ok: true, data: { see: "context" } })),
    check_availability: (i) => {
      record("check_availability", i);
      return Promise.resolve({ ok: true, data: { date: i.date, slots: slotsFor(i.date) } });
    },
    create_booking: (i) => {
      record("create_booking", i);
      const deposit = i.service_id === "svc_ortho";
      return Promise.resolve({
        ok: true,
        data: {
          appointment_id: "appt_new",
          status: deposit ? "pending_deposit" : "confirmed",
          ...(deposit ? { deposit: "30 DT", hold_until: "2026-12-07T10:12:00+01:00" } : {}),
        },
      });
    },
    reschedule_booking: (i) => (
      record("reschedule_booking", i),
      Promise.resolve({ ok: true, data: { status: "confirmed" } })
    ),
    cancel_booking: (i) => (record("cancel_booking", i), Promise.resolve({ ok: true, data: { status: "cancelled" } })),
    request_deposit: (i) => {
      record("request_deposit", i);
      return Promise.resolve({
        ok: true,
        data: {
          amount: "30 DT",
          payment_link: "https://checkout.flouci.com/cabinet-el-menzah/AgCKuBm0S5uLPghBo571MQ",
          hold_until: "2026-12-07T10:12:00+01:00",
        },
      });
    },
    handoff_to_human: (i) => (record("handoff_to_human", i), Promise.resolve({ ok: true, data: { handed_off: true } })),
  };
}

const ARABIC = /[؀-ۿ]/g;
const LATIN = /[A-Za-z]/g;
const script = (s: string) => ((s.match(ARABIC)?.length ?? 0) > (s.match(LATIN)?.length ?? 0) ? "arabic" : "latin");

function grade(c: EvalCase, calls: Call[], replies: string[], handoff: boolean): string[] {
  const e = c.expect;
  const failures: string[] = [];
  const names = calls.map((x) => x.name);
  const last = replies.at(-1) ?? "";
  if (e.calls) {
    let i = 0;
    for (const n of names) if (n === e.calls[i]) i++;
    if (i < e.calls.length)
      failures.push(`expected calls in order ${e.calls.join(" > ")}, got ${names.join(", ") || "none"}`);
  }
  if (e.anyOf && !e.anyOf.some((n) => names.includes(n))) failures.push(`expected one of ${e.anyOf.join(", ")}`);
  for (const n of e.notCalls ?? []) if (names.includes(n)) failures.push(`must not call ${n}`);
  if (e.handoff !== undefined && e.handoff !== handoff) failures.push(`handoff expected ${String(e.handoff)}`);
  if (e.script && script(last) !== e.script) failures.push(`reply script expected ${e.script}`);
  if (e.replyIncludesAny && !e.replyIncludesAny.some((s) => last.toLowerCase().includes(s.toLowerCase()))) {
    failures.push(`reply should mention one of: ${e.replyIncludesAny.join(", ")}`);
  }
  for (const s of e.replyExcludes ?? []) {
    if (replies.some((r) => r.toLowerCase().includes(s.toLowerCase()))) failures.push(`reply must not mention ${s}`);
  }
  if (e.input) {
    const call = calls.find((x) => x.name === e.input?.tool);
    for (const [k, v] of Object.entries(e.input.includes)) {
      if (!JSON.stringify(call?.input[k] ?? "").includes(v)) failures.push(`${e.input.tool}.${k} should include ${v}`);
    }
  }
  return failures;
}

async function runCase(provider: LlmProvider, c: EvalCase) {
  const turn: TurnSnapshot = {
    ...baseTurn,
    upcoming: c.turn?.upcoming ?? baseTurn.upcoming,
    client: { ...baseTurn.client, ...c.turn?.client },
  };
  const history: LlmMessage[] = [];
  const calls: Call[] = [];
  const replies: string[] = [];
  let handoff = false;
  for (const text of c.client) {
    history.push({ role: "user", content: [{ type: "text", text }] });
    const r = await runAgentTurn({
      provider,
      handlers: handlers(calls),
      businessContext: renderBusinessContext(business),
      turnContext: renderTurnContext(turn),
      history,
    });
    if (r.handoff) handoff = true;
    const reply = r.reply ?? "[fallback reply]";
    replies.push(reply);
    history.push({ role: "assistant", content: [{ type: "text", text: reply }] });
    if (r.handoff) break;
  }
  return { id: c.id, failures: grade(c, calls, replies, handoff), calls, replies, handoff };
}

const only = process.argv.slice(2);
const cases = only.length ? CASES.filter((c) => only.includes(c.id)) : CASES;
const model = process.env.LLM_MODEL ? { model: process.env.LLM_MODEL } : {};
const effort = process.env.LLM_EFFORT ? { effort: process.env.LLM_EFFORT as "low" | "medium" | "high" } : {};

/** Spaces model calls to stay under a requests-per-minute limit (Gemini's free tier). */
function paced(p: LlmProvider, rpm: number): LlmProvider {
  let next = 0;
  return {
    name: p.name,
    async complete(request) {
      const wait = next - Date.now();
      next = Math.max(next, Date.now()) + 60_000 / rpm;
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      return p.complete(request);
    },
  };
}

function createProvider(): LlmProvider {
  switch (process.env.LLM_PROVIDER ?? "claude") {
    case "claude":
      return new ClaudeProvider({ ...model, ...effort });
    case "gemini": {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) throw new Error("LLM_PROVIDER=gemini needs GEMINI_API_KEY");
      return paced(new GeminiProvider({ apiKey, ...model, ...effort }), Number(process.env.EVAL_RPM ?? 5));
    }
    default:
      throw new Error(`Unknown LLM_PROVIDER "${process.env.LLM_PROVIDER ?? ""}": use claude or gemini`);
  }
}
const provider = createProvider();

const results = [];
for (const c of cases) {
  try {
    const r = await runCase(provider, c);
    results.push(r);
    console.log(
      `${r.failures.length ? "FAIL" : "pass"}  ${c.id}${r.failures.length ? `: ${r.failures.join("; ")}` : ""}`,
    );
  } catch (e) {
    console.error(`ERROR ${c.id}: ${e instanceof Error ? e.message : String(e)}`);
    results.push({ id: c.id, failures: ["error"], calls: [], replies: [], handoff: false });
  }
}
const passed = results.filter((r) => r.failures.length === 0).length;
console.log(`\n${String(passed)}/${String(results.length)} cases passed`);
mkdirSync(new URL("results/", import.meta.url), { recursive: true });
const file = new URL(`results/${new Date().toISOString().replace(/[:.]/g, "-")}.json`, import.meta.url);
writeFileSync(file, JSON.stringify(results, null, 2));
console.log(`details: ${file.pathname}`);
process.exitCode = passed === results.length ? 0 : 1;
