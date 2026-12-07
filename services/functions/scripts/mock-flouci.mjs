#!/usr/bin/env node
// Local stand-in for the Flouci payment API (v2), for `pnpm dev`: the emulated functions create payments here
// (FLOUCI_BASE_URL=http://127.0.0.1:9989 in .env.local) instead of at Flouci. Opening a payment link shows a page
// with "Pay" and "Fail" buttons; each sends a signed v2 webhook to the URL given with the payment, like Flouci does,
// and Verify Payment then answers with the new status. Dev only: no money, no real keys.
//
//   pnpm --filter @rdvia/functions mock:flouci          # port 9989, or MOCK_FLOUCI_PORT
//
// The signing key must match FLOUCI_PRIVATE_KEY in services/functions/.secret.local(.example): dev-flouci-private.
import { createHmac, randomUUID } from "node:crypto";
import { createServer } from "node:http";

const port = Number(process.env.MOCK_FLOUCI_PORT ?? 9989);
const privateKey = process.env.MOCK_FLOUCI_PRIVATE_KEY ?? "dev-flouci-private";
const payments = new Map();

const json = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
};

async function notify(payment, event) {
  const body = JSON.stringify({
    event,
    event_id: `evt_${randomUUID()}`,
    payment_id: payment.id,
    amount: payment.amount,
    currency: "TND",
    payment_method: "card",
  });
  const t = String(Math.floor(Date.now() / 1000));
  const v1 = createHmac("sha256", privateKey).update(`${t}.${body}`).digest("hex");
  try {
    const res = await fetch(payment.webhook, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Flouci-Signature": `t=${t},v1=${v1}` },
      body,
    });
    console.log(`[mock-flouci] ${event} ${payment.id} → webhook ${String(res.status)}`);
  } catch (err) {
    console.log(`[mock-flouci] webhook failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

const page = (p) => `<!doctype html><meta charset="utf-8"><title>Mock Flouci</title>
<body style="font-family:sans-serif;max-width:28rem;margin:3rem auto">
<h1>Mock Flouci checkout</h1><p>Amount: ${(p.amount / 1000).toFixed(3)} TND · status: <b>${p.status}</b></p>
<form method="post" action="/pay/${p.id}/succeed"><button>Pay</button></form><br>
<form method="post" action="/pay/${p.id}/fail"><button>Fail</button></form></body>`;

createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${String(port)}`);
    const auth = req.headers.authorization ?? "";

    if (req.method === "POST" && url.pathname === "/api/v2/generate_payment") {
      if (!/^Bearer [^:]+:.+$/.test(auth)) return json(res, 401, { result: { success: false } });
      const body = JSON.parse(raw || "{}");
      const id = `mock_${randomUUID().slice(0, 8)}`;
      const timeout = Number(body.session_timeout_secs ?? 1200);
      payments.set(id, {
        id,
        amount: Number(body.amount),
        webhook: body.webhook,
        successLink: body.success_link,
        failLink: body.fail_link,
        status: "PENDING",
        expiresAt: Date.now() + timeout * 1000,
      });
      const link = `http://127.0.0.1:${String(port)}/pay/${id}`;
      console.log(`[mock-flouci] payment ${id}: ${String(body.amount)} millimes, open ${String(timeout)} s → ${link}`);
      return json(res, 200, { result: { success: true, payment_id: id, link } });
    }

    const verify = /^\/api\/v2\/verify_payment\/([^/]+)$/.exec(url.pathname);
    if (req.method === "GET" && verify) {
      if (!/^Bearer [^:]+:.+$/.test(auth)) return json(res, 401, { success: false });
      const p = payments.get(decodeURIComponent(verify[1]));
      if (!p) return json(res, 404, { success: false });
      if (p.status === "PENDING" && Date.now() > p.expiresAt) p.status = "EXPIRED";
      return json(res, 200, { success: true, result: { type: "card", amount: p.amount, status: p.status } });
    }

    const pay = /^\/pay\/([^/]+)(?:\/(succeed|fail))?$/.exec(url.pathname);
    const p = pay ? payments.get(pay[1]) : undefined;
    if (pay && p && req.method === "GET" && !pay[2]) {
      return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page(p));
    }
    if (pay && p && req.method === "POST" && pay[2]) {
      const ok = pay[2] === "succeed";
      p.status = ok ? "SUCCESS" : "FAILURE";
      void notify(p, ok ? "payment.succeeded" : "payment.failed");
      return res.writeHead(303, { Location: ok ? p.successLink : p.failLink }).end();
    }
    json(res, 404, { message: "mock: unknown route" });
  });
}).listen(port, "127.0.0.1", () => console.log(`[mock-flouci] listening on http://127.0.0.1:${String(port)}`));
