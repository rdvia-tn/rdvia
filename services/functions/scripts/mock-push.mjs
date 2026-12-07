#!/usr/bin/env node
// Local stand-in for the Expo Push Service, for `pnpm dev`: the emulated functions send pushes here
// (EXPO_PUSH_BASE_URL=http://127.0.0.1:9990/--/api/v2/push in .env.local) instead of to Expo. It answers like the
// documented API (https://docs.expo.dev/push-notifications/sending-notifications/): one ticket per message on /send,
// receipts on /getReceipts. Tokens containing "gone" get DeviceNotRegistered, to try the cleanup path. Dev only.
//
//   pnpm --filter @rdvia/functions mock:push          # port 9990, or MOCK_PUSH_PORT
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";

const port = Number(process.env.MOCK_PUSH_PORT ?? 9990);
const receipts = new Map();

const json = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
};

async function readJson(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "null");
}

const gone = { status: "error", message: "not registered", details: { error: "DeviceNotRegistered" } };

createServer(async (req, res) => {
  try {
    if (req.method === "POST" && req.url === "/--/api/v2/push/send") {
      const body = await readJson(req);
      const messages = Array.isArray(body) ? body : [body];
      if (messages.length > 100) return json(res, 400, { errors: [{ code: "PUSH_TOO_MANY_NOTIFICATIONS" }] });
      const data = messages.map((m) => {
        const id = randomUUID();
        receipts.set(id, String(m.to).includes("gone") ? gone : { status: "ok" });
        // Print what a person would see: title and body, never the token.
        console.log(`[mock-push] ${m.title} — ${m.body} ${JSON.stringify(m.data)}`);
        return { status: "ok", id };
      });
      return json(res, 200, { data });
    }
    if (req.method === "POST" && req.url === "/--/api/v2/push/getReceipts") {
      const { ids } = await readJson(req);
      const data = {};
      for (const id of ids ?? []) if (receipts.has(id)) data[id] = receipts.get(id);
      return json(res, 200, { data });
    }
    json(res, 404, { errors: [{ code: "NOT_FOUND" }] });
  } catch (err) {
    json(res, 400, { errors: [{ code: "BAD_REQUEST", message: err instanceof Error ? err.message : String(err) }] });
  }
}).listen(port, "127.0.0.1", () => console.log(`[mock-push] listening on http://127.0.0.1:${String(port)}`));
