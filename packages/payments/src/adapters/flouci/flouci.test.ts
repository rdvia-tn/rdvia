import { describe, expect, it, vi } from "vitest";
import { FlouciClient } from "./client.js";
import { parseFlouciEvent, signFlouciPayload, verifyFlouciSignature } from "./webhook.js";

const KEY = "test-private-key";
interface Call {
  url: string;
  init: RequestInit;
}

function fakeFetch(status: number, body: unknown) {
  const calls: Call[] = [];
  const fn = vi.fn((url: string, init?: RequestInit) => {
    calls.push({ url, init: init ?? {} });
    return Promise.resolve(
      new Response(typeof body === "string" ? body : JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      }),
    );
  });
  return { fn: fn as unknown as typeof fetch, calls };
}

const client = (f: typeof fetch) => new FlouciClient({ publicKey: "pub", privateKey: KEY, fetch: f });
const request = {
  amountMillimes: 30_000,
  trackingId: "pay_1",
  successUrl: "https://app.example/paid",
  failUrl: "https://app.example/payment-failed",
  webhookUrl: "https://hooks.example/flouci",
  timeoutSeconds: 1800,
};

describe("FlouciClient.createPayment", () => {
  it("posts generate_payment with millimes as a string, v2 webhooks and the bearer public:private key", async () => {
    const f = fakeFetch(200, {
      result: {
        success: true,
        payment_id: "P1",
        link: "https://checkout.flouci.com/x/P1",
        developer_tracking_id: "pay_1",
      },
      name: "developers",
      code: 0,
      version: "v2",
    });
    expect(await client(f.fn).createPayment(request)).toEqual({
      ok: true,
      providerPaymentId: "P1",
      link: "https://checkout.flouci.com/x/P1",
    });
    const call = f.calls[0];
    expect(call?.url).toBe("https://developers.flouci.com/api/v2/generate_payment");
    expect(call?.init.method).toBe("POST");
    expect((call?.init.headers as Record<string, string>).Authorization).toBe(`Bearer pub:${KEY}`);
    expect(JSON.parse(call?.init.body as string)).toEqual({
      amount: "30000",
      success_link: request.successUrl,
      fail_link: request.failUrl,
      webhook: request.webhookUrl,
      webhook_version: 2,
      developer_tracking_id: "pay_1",
      session_timeout_secs: 1800,
      accept_card: true,
    });
  });

  it("maps errors: 400 is final, 5xx/429/network are retryable, a 200 without a link is a gateway error", async () => {
    expect(
      await client(fakeFetch(400, { result: { status: 400, message: "Bad Request" } }).fn).createPayment(request),
    ).toEqual({ ok: false, retryable: false, code: "http_400" });
    expect((await client(fakeFetch(503, "oops").fn).createPayment(request)).ok).toBe(false);
    expect(await client(fakeFetch(429, {}).fn).createPayment(request)).toMatchObject({ retryable: true });
    expect(await client(fakeFetch(200, { result: { success: false } }).fn).createPayment(request)).toEqual({
      ok: false,
      retryable: true,
      code: "http_200",
    });
    const offline = vi.fn(() => Promise.reject(new Error("ECONNRESET"))) as unknown as typeof fetch;
    expect(await client(offline).createPayment(request)).toEqual({ ok: false, retryable: true, code: "network" });
  });
});

describe("FlouciClient.verifyPayment", () => {
  const ok = (status: string, extra: Record<string, unknown> = {}) => ({
    success: true,
    result: { type: "card", amount: 30_000, status, details: {}, developer_tracking_id: "pay_1", ...extra },
    status_code: 200,
  });

  it("gets verify_payment and maps the statuses", async () => {
    const f = fakeFetch(200, ok("SUCCESS"));
    expect(await client(f.fn).verifyPayment("P/1")).toEqual({
      ok: true,
      payment: { providerPaymentId: "P/1", status: "succeeded", amountMillimes: 30_000, method: "card" },
    });
    expect(f.calls[0]?.url).toBe("https://developers.flouci.com/api/v2/verify_payment/P%2F1");
    expect(f.calls[0]?.init.method).toBe("GET");
    for (const [raw, mapped] of [
      ["PENDING", "pending"],
      ["PREAUTH_SUCCESS", "pending"],
      ["EXPIRED", "expired"],
      ["FAILURE", "failed"],
      ["SYSTEM_FAILURE", "failed"],
    ] as const) {
      const r = await client(fakeFetch(200, ok(raw)).fn).verifyPayment("P1");
      expect(r.ok && r.payment.status).toBe(mapped);
    }
  });

  it("requires success: true and a known status with an integer amount", async () => {
    expect(
      await client(fakeFetch(404, { result: { status: 404, message: "Payment not found" } }).fn).verifyPayment("P"),
    ).toEqual({ ok: false, retryable: false, code: "http_404" });
    expect(await client(fakeFetch(200, { success: false, result: {} }).fn).verifyPayment("P")).toMatchObject({
      ok: false,
      retryable: true,
    });
    expect(await client(fakeFetch(200, ok("WHATEVER")).fn).verifyPayment("P")).toEqual({
      ok: false,
      retryable: false,
      code: "unexpected_response",
    });
    expect(await client(fakeFetch(200, ok("SUCCESS", { amount: "30000" })).fn).verifyPayment("P")).toMatchObject({
      ok: false,
    });
    expect((await client(fakeFetch(200, ok("SUCCESS", { type: null })).fn).verifyPayment("P")).ok).toBe(true);
  });

  it("honours a custom base URL", async () => {
    const f = fakeFetch(200, ok("SUCCESS"));
    await new FlouciClient({
      publicKey: "a",
      privateKey: "b",
      fetch: f.fn,
      baseUrl: "http://127.0.0.1:9989/",
    }).verifyPayment("P1");
    expect(f.calls[0]?.url).toBe("http://127.0.0.1:9989/api/v2/verify_payment/P1");
  });
});

describe("Flouci webhook signature", () => {
  const body = JSON.stringify({
    amount: 40300,
    created: "2026-10-04T10:00:00.120000+00:00",
    currency: "TND",
    developer_tracking_id: "order-1042",
    event: "payment.succeeded",
    event_id: "3b8e9c1d-5f2a-5c7e-8d4b-2a1f0e9c7b6a",
    payment_id: "AgCKuBm0S5uLPghBo571MQ",
    payment_method: "card",
  });
  const now = 1_791_014_400;
  const raw = Buffer.from(body);

  it("accepts HMAC-SHA256(private key, t + '.' + raw body) within the tolerance", () => {
    const header = signFlouciPayload(body, KEY, now);
    expect(header).toMatch(/^t=1791014400,v1=[0-9a-f]{64}$/);
    expect(verifyFlouciSignature(raw, header, KEY, now)).toBe(true);
    expect(verifyFlouciSignature(raw, header, KEY, now + 300)).toBe(true);
    expect(verifyFlouciSignature(raw, header.replace("t=", " t= "), KEY, now)).toBe(true);
  });

  it("rejects a tampered body, another key, a stale or future timestamp, and malformed headers", () => {
    const header = signFlouciPayload(body, KEY, now);
    expect(verifyFlouciSignature(Buffer.from(body.replace("40300", "1")), header, KEY, now)).toBe(false);
    expect(verifyFlouciSignature(raw, header, "other", now)).toBe(false);
    expect(verifyFlouciSignature(raw, header, KEY, now + 301)).toBe(false);
    expect(verifyFlouciSignature(raw, header, KEY, now - 301)).toBe(false);
    for (const bad of [
      undefined,
      "",
      "v1=abc",
      `t=${String(now)}`,
      `t=x,v1=${"a".repeat(64)}`,
      `t=${String(now)},v1=zz`,
    ]) {
      expect(verifyFlouciSignature(raw, bad, KEY, now)).toBe(false);
    }
    expect(verifyFlouciSignature(raw, header, "", now)).toBe(false);
  });

  it("parses succeeded and failed events and ignores anything else", () => {
    expect(parseFlouciEvent(JSON.parse(body))).toEqual({
      eventId: "3b8e9c1d-5f2a-5c7e-8d4b-2a1f0e9c7b6a",
      providerPaymentId: "AgCKuBm0S5uLPghBo571MQ",
      outcome: "succeeded",
    });
    expect(parseFlouciEvent({ event: "payment.failed", event_id: "e", payment_id: "p" })?.outcome).toBe("failed");
    expect(parseFlouciEvent({ event: "payout.sent", event_id: "e", payment_id: "p" })).toBeNull();
    expect(parseFlouciEvent({ event: "payment.failed", event_id: "", payment_id: "p" })).toBeNull();
    expect(parseFlouciEvent({ event: "payment.failed", payment_id: "p" })).toBeNull();
    expect(parseFlouciEvent(null)).toBeNull();
    expect(parseFlouciEvent("x")).toBeNull();
  });
});
