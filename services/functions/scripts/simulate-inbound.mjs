#!/usr/bin/env node
// Send a signed WhatsApp webhook (one text message) to the emulated `whatsappWebhook` function, as Meta would.
//
//   pnpm --filter @rdvia/functions simulate -- --number <phoneNumberId> [--from +21620123456] "Bonjour, un rdv lundi ?"
//
// Signs with WHATSAPP_APP_SECRET (default: the dev placeholder in .secret.local.example). Target URL:
// WEBHOOK_URL, default http://127.0.0.1:5001/demo-rdvia/europe-west1/whatsappWebhook.
import { createHmac, randomUUID } from "node:crypto";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({
  // `pnpm --filter … <script> -- --flag` hands the "--" over as written (pnpm 10), and parseArgs would then read
  // every flag after it as a positional argument.
  args: process.argv.slice(2).filter((arg) => arg !== "--"),
  allowPositionals: true,
  options: {
    number: { type: "string" },
    from: { type: "string", default: "+21620123456" },
    name: { type: "string", default: "Sami" },
  },
});
const text = positionals.join(" ");
if (!values.number || !text) {
  console.error('usage: simulate-inbound.mjs --number <phoneNumberId> [--from +216…] [--name Sami] "message"');
  process.exit(2);
}
const url = process.env.WEBHOOK_URL ?? "http://127.0.0.1:5001/demo-rdvia/europe-west1/whatsappWebhook";
const secret = process.env.WHATSAPP_APP_SECRET ?? "dev-app-secret";
const waId = values.from.replace(/^\+/, "");

const payload = {
  object: "whatsapp_business_account",
  entry: [
    {
      id: "dev-waba",
      changes: [
        {
          field: "messages",
          value: {
            messaging_product: "whatsapp",
            metadata: { display_phone_number: "21670000000", phone_number_id: values.number },
            contacts: [{ profile: { name: values.name }, wa_id: waId }],
            messages: [
              {
                from: waId,
                id: `wamid.SIM-${randomUUID()}`,
                timestamp: String(Math.floor(Date.now() / 1000)),
                type: "text",
                text: { body: text },
              },
            ],
          },
        },
      ],
    },
  ],
};
const raw = JSON.stringify(payload);
const signature = `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;
const res = await fetch(url, {
  method: "POST",
  headers: { "Content-Type": "application/json", "X-Hub-Signature-256": signature },
  body: raw,
});
console.log(`${String(res.status)} ${await res.text()}`);
process.exitCode = res.ok ? 0 : 1;
