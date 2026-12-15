#!/usr/bin/env node
// Check, and on request submit, the WhatsApp message templates of infra/whatsapp/templates.json (ADR-0014).
//
//   WHATSAPP_ACCESS_TOKEN=… node scripts/whatsapp-templates.mjs --waba <WABA id> [--graph-version v26.0]
//   WHATSAPP_ACCESS_TOKEN=… node scripts/whatsapp-templates.mjs --waba <WABA id> --submit --yes
//
// Without --submit it only reads. --submit creates the templates that are MISSING (never edits or deletes one);
// Meta then reviews each language. The token is a system user access token of the business (whatsapp_business_management).
// Exit code 1 while any template is not APPROVED.
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  graphClient,
  listTemplates,
  templatePayload,
  templateStatus,
  validateTemplates,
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
    waba: { type: "string" },
    "graph-version": { type: "string", default: process.env.WHATSAPP_GRAPH_VERSION ?? "v26.0" },
    submit: { type: "boolean", default: false },
    yes: { type: "boolean", default: false },
  },
});
if (!/^\d{5,32}$/.test(values.waba ?? "")) {
  console.error("usage: whatsapp-templates.mjs --waba <WhatsApp Business Account id> [--graph-version v26.0] [--submit --yes]");
  process.exit(2);
}
if (values.submit && !values.yes) {
  console.error("--submit sends templates to Meta for review: add --yes to confirm.");
  process.exit(2);
}

const defs = JSON.parse(readFileSync(new URL("../whatsapp/templates.json", import.meta.url), "utf8"));
const problems = validateTemplates(defs);
if (problems.length) {
  for (const p of problems) console.error(`templates.json: ${p}`);
  process.exit(2);
}

const client = graphClient({ token: process.env.WHATSAPP_ACCESS_TOKEN, version: values["graph-version"] });
let rows = templateStatus(defs, await listTemplates(client, values.waba));

if (values.submit) {
  for (const row of rows.filter((r) => r.status === "MISSING")) {
    const t = defs.templates.find((d) => d.name === row.name);
    const created = await client.post(`${values.waba}/message_templates`, templatePayload(t, row.language));
    console.log(`submitted ${row.name}/${row.language}: ${created.status ?? "?"} (id ${created.id ?? "?"})`);
  }
  rows = templateStatus(defs, await listTemplates(client, values.waba));
}

for (const r of rows) {
  const extra = [r.category && `category ${r.category}`, r.reason && `rejected: ${r.reason}`, r.quality && `quality ${r.quality}`]
    .filter(Boolean)
    .join(", ");
  console.log(`${r.status === "APPROVED" ? "ok  " : "WAIT"} ${r.name}/${r.language}: ${r.status}${extra ? ` (${extra})` : ""}`);
}
const recategorised = rows.filter((r) => r.category && r.category !== "UTILITY");
if (recategorised.length) {
  console.log("Meta changed the category of some templates: review them in WhatsApp Manager (docs/runbooks/pilot-onboarding.md).");
}
process.exit(rows.every((r) => r.status === "APPROVED") ? 0 : 1);
