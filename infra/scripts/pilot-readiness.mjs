#!/usr/bin/env node
// Is a business ready for the pilot? Read-only checks (ADR-0014, docs/runbooks/pilot-onboarding.md):
// - Firestore and Auth: onboarding done, services and staff bookable, hours, owner role, WhatsApp number linked;
// - functions parameters (services/functions/.env.<project>): reminder template name;
// - with --waba and WHATSAPP_ACCESS_TOKEN: the number is connected, verified and named, and the reminder template is
//   approved in every language.
//
//   GOOGLE_APPLICATION_CREDENTIALS=… node scripts/pilot-readiness.mjs --project <id> --business <businessId> [--waba <id>]
//   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 node scripts/pilot-readiness.mjs --project demo-rdvia --business <id>
//
// Exit code 1 when a blocking check fails. Writes nothing; prints ids and statuses only (no phone numbers or names).
import { existsSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { applicationDefault, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { businessChecks, parseDotenv, reminderTemplate } from "./readiness-checks.mjs";
import {
  check,
  getPhoneNumber,
  graphClient,
  listTemplates,
  phoneChecks,
  templateStatus,
} from "./whatsapp-lib.mjs";

process.on("uncaughtException", (e) => {
  console.error(`error: ${e.message}`);
  process.exit(2);
});

const { values } = parseArgs({
  // `pnpm --filter … <script> -- --flag` hands the "--" over as written (pnpm 10), and parseArgs would then read
  // every flag after it as a positional argument.
  args: process.argv.slice(2).filter((arg) => arg !== "--"),
  options: {
    project: { type: "string" },
    business: { type: "string" },
    waba: { type: "string" },
  },
});
if (!/^[a-z][a-z0-9-]{4,29}$/.test(values.project ?? "") || !/^[A-Za-z0-9_-]{1,128}$/.test(values.business ?? "")) {
  console.error("usage: pilot-readiness.mjs --project <projectId> --business <businessId> [--waba <WhatsApp Business Account id>]");
  process.exit(2);
}

const envFile = new URL(`../../services/functions/.env.${values.project}`, import.meta.url);
const params = existsSync(envFile) ? parseDotenv(readFileSync(envFile, "utf8")) : {};
const defs = JSON.parse(readFileSync(new URL("../whatsapp/templates.json", import.meta.url), "utf8"));

const useEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
initializeApp({ ...(useEmulator ? {} : { credential: applicationDefault() }), projectId: values.project });
const db = getFirestore();
const ref = db.doc(`businesses/${values.business}`);
const business = (await ref.get()).data() ?? null;
const [services, staff, route, owner] = await Promise.all([
  ref.collection("services").get(),
  ref.collection("staff").get(),
  business?.whatsapp?.phoneNumberId ? db.doc(`whatsappNumbers/${business.whatsapp.phoneNumberId}`).get() : null,
  business?.ownerUid ? getAuth().getUser(business.ownerUid).catch(() => null) : null,
]);

const results = [
  check("functions parameters file", existsSync(envFile), `services/functions/.env.${values.project} (defaults apply without it)`, "warn"),
  ...businessChecks({
    businessId: values.business,
    business,
    route: route?.data() ?? null,
    ownerClaims: owner ? (owner.customClaims ?? {}) : null,
    services: services.docs.map((d) => ({ id: d.id, ...d.data() })),
    staff: staff.docs.map((d) => ({ id: d.id, ...d.data() })),
    params,
    templateNames: defs.templates.map((t) => t.name),
  }),
];

if (values.waba) {
  const client = graphClient({
    token: process.env.WHATSAPP_ACCESS_TOKEN,
    version: params.WHATSAPP_GRAPH_VERSION ?? "v26.0",
    baseUrl: params.WHATSAPP_GRAPH_BASE_URL || undefined,
  });
  if (business?.whatsapp?.phoneNumberId) results.push(...phoneChecks(await getPhoneNumber(client, business.whatsapp.phoneNumberId)));
  const rows = templateStatus(
    { templates: defs.templates.filter((t) => t.name === reminderTemplate(params)) },
    await listTemplates(client, values.waba),
  );
  for (const r of rows) results.push(check(`template ${r.name}/${r.language} approved`, r.status === "APPROVED", r.status));
} else {
  results.push(check("WhatsApp number and templates checked", false, "skipped: pass --waba and WHATSAPP_ACCESS_TOKEN", "warn"));
}

for (const r of results) console.log(`${r.ok ? "ok  " : r.level === "warn" ? "warn" : "FAIL"} ${r.name} (${r.detail})`);
const blocking = results.filter((r) => !r.ok && r.level === "fail").length;
console.log(blocking ? `${blocking} blocking check(s) failed: not ready` : "ready for the pilot");
process.exit(blocking ? 1 : 0);
