#!/usr/bin/env node
// Local stand-in for the WhatsApp Cloud API (Graph) send endpoint, for `pnpm dev`: the emulated functions send
// replies here (WHATSAPP_GRAPH_BASE_URL=http://127.0.0.1:9988 in .env.local) instead of to Meta. Prints each
// outgoing message so you can read the agent's replies. Calls API actions (`/calls`: pre_accept, accept, reject,
// terminate, from the functions and the voice worker) are answered with success and printed without the SDP.
// Dev only: real traffic is never logged like this.
//
//   pnpm --filter @rdvia/functions mock:graph            # port 9988, or MOCK_GRAPH_PORT
//   MOCK_GRAPH_FAIL=131047 pnpm … mock:graph              # answer every send with that error code
import { createServer } from "node:http";

const port = Number(process.env.MOCK_GRAPH_PORT ?? 9988);
const failCode = process.env.MOCK_GRAPH_FAIL ? Number(process.env.MOCK_GRAPH_FAIL) : null;
let n = 0;

const mask = (digits) => (digits ? `${String(digits).slice(0, 3)}…${String(digits).slice(-2)}` : "?");

createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    res.setHeader("Content-Type", "application/json");
    const call = /^\/(v[0-9.]+)\/([^/]+)\/calls$/.exec(req.url ?? "");
    if (req.method === "POST" && call) {
      const body = JSON.parse(raw || "{}");
      console.log(`[mock-graph] ${call[2]} call ${String(body.action)}`);
      res.end(JSON.stringify({ success: true }));
      return;
    }
    const match = /^\/(v[0-9.]+)\/([^/]+)\/messages$/.exec(req.url ?? "");
    if (req.method !== "POST" || !match) {
      res.writeHead(404).end(JSON.stringify({ error: { message: "mock: unknown route", code: 100 } }));
      return;
    }
    const body = JSON.parse(raw || "{}");
    if (body.status === "read") {
      res.end(JSON.stringify({ success: true }));
      return;
    }
    if (failCode) {
      console.log(`[mock-graph] ${match[2]} → ${mask(body.to)} rejected with ${failCode}`);
      res
        .writeHead(400)
        .end(JSON.stringify({ error: { message: "mock failure", code: failCode, type: "OAuthException" } }));
      return;
    }
    const id = `wamid.MOCK-${String(++n)}`;
    const text = body.type === "text" ? body.text?.body : `[template ${body.template?.name}]`;
    console.log(`[mock-graph] ${match[2]} → ${mask(body.to)} (${id}):\n${text}\n`);
    res.end(
      JSON.stringify({
        messaging_product: "whatsapp",
        contacts: [{ input: body.to, wa_id: body.to }],
        messages: [{ id }],
      }),
    );
  });
}).listen(port, "127.0.0.1", () => console.log(`[mock-graph] listening on http://127.0.0.1:${String(port)}`));
