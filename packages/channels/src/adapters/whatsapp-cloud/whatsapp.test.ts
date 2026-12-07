import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { WhatsAppCloudClient, WINDOW_CLOSED_ERROR_CODE } from "./client.js";
import { signPayload, verifySignature, verifySubscription } from "./signature.js";
import { parseWebhook, toE164 } from "./webhook.js";

const fixture = (name: string) => readFileSync(new URL(`fixtures/${name}`, import.meta.url));
const SECRET = "test-app-secret";

describe("verifySignature", () => {
  const raw = fixture("text-message.json");

  it("accepts the HMAC-SHA256 of the exact bytes", () => {
    expect(verifySignature(raw, signPayload(raw, SECRET), SECRET)).toBe(true);
    expect(verifySignature(raw, signPayload(raw, SECRET).toUpperCase().replace("SHA256=", "sha256="), SECRET)).toBe(
      true,
    );
  });
  it("rejects a re-serialised body (whitespace changes the signature)", () => {
    const reserialised = Buffer.from(JSON.stringify(JSON.parse(raw.toString("utf8"))));
    expect(verifySignature(reserialised, signPayload(raw, SECRET), SECRET)).toBe(false);
  });
  it("rejects wrong secret, missing, malformed or truncated headers, and an empty secret", () => {
    expect(verifySignature(raw, signPayload(raw, "other"), SECRET)).toBe(false);
    expect(verifySignature(raw, undefined, SECRET)).toBe(false);
    expect(verifySignature(raw, "sha1=abc", SECRET)).toBe(false);
    expect(verifySignature(raw, signPayload(raw, SECRET).slice(0, -2), SECRET)).toBe(false);
    expect(verifySignature(raw, signPayload(raw, ""), "")).toBe(false);
  });
});

describe("verifySubscription", () => {
  const q = { "hub.mode": "subscribe", "hub.verify_token": "tok", "hub.challenge": "1158201444" };
  it("echoes the challenge when the token matches", () => {
    expect(verifySubscription(q, "tok")).toEqual({ status: 200, body: "1158201444" });
  });
  it("refuses a wrong token, another mode, a missing challenge or an unset token", () => {
    expect(verifySubscription({ ...q, "hub.verify_token": "nope" }, "tok").status).toBe(403);
    expect(verifySubscription({ ...q, "hub.mode": "unsubscribe" }, "tok").status).toBe(403);
    expect(verifySubscription({ ...q, "hub.challenge": undefined }, "tok").status).toBe(403);
    expect(verifySubscription(q, "").status).toBe(403);
  });
});

describe("parseWebhook", () => {
  it("normalises an inbound text message", () => {
    const r = parseWebhook(JSON.parse(fixture("text-message.json").toString("utf8")));
    expect(r).toEqual({
      ok: true,
      numbers: [
        {
          phoneNumberId: "106540352242922",
          statuses: [],
          calls: [],
          messages: [
            {
              providerMessageId: "wamid.TEST-INBOUND-1",
              fromPhone: "+21620123456",
              fromUserId: "TN.13491208655302741918",
              profileName: "Sami",
              sentAt: 1796551200000,
              type: "text",
              text: "3aslema, n7eb na3mel rendez-vous ghodwa",
            },
          ],
        },
      ],
    });
  });

  it("keeps known delivery statuses with their error, skips others", () => {
    const r = parseWebhook(JSON.parse(fixture("statuses.json").toString("utf8")));
    if (!r.ok) throw new Error(r.reason);
    expect(r.numbers[0]?.statuses).toEqual([
      { providerMessageId: "wamid.TEST-OUT-1", status: "delivered", at: 1796551260000, error: null },
      {
        providerMessageId: "wamid.TEST-OUT-3",
        status: "failed",
        at: 1796551262000,
        error: { code: "131049", title: "This message was not delivered to maintain healthy ecosystem engagement." },
      },
    ]);
  });

  it("handles a username user without a phone number, and non-text messages", () => {
    const body = {
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            {
              field: "messages",
              value: {
                messaging_product: "whatsapp",
                metadata: { phone_number_id: "P1" },
                contacts: [{ user_id: "TN.1", profile: { name: "x".repeat(100) } }],
                messages: [{ from_user_id: "TN.1", id: "wamid.2", timestamp: "1", type: "image", image: { id: "m" } }],
              },
            },
          ],
        },
      ],
    };
    const r = parseWebhook(body);
    if (!r.ok) throw new Error(r.reason);
    expect(r.numbers[0]?.messages[0]).toMatchObject({
      fromPhone: null,
      fromUserId: "TN.1",
      type: "image",
      text: null,
    });
    expect(r.numbers[0]?.messages[0]?.profileName).toHaveLength(80);
  });

  it("ignores other fields and malformed changes, rejects non-WhatsApp payloads", () => {
    const body = {
      object: "whatsapp_business_account",
      entry: [
        {
          changes: [
            { field: "message_template_status_update", value: {} },
            { field: "messages", value: { messaging_product: "whatsapp" } },
          ],
        },
      ],
    };
    expect(parseWebhook(body)).toEqual({ ok: true, numbers: [] });
    expect(parseWebhook({ object: "page", entry: [] }).ok).toBe(false);
    expect(parseWebhook("nope").ok).toBe(false);
  });

  it("toE164 adds the plus and validates", () => {
    expect(toE164("21620123456")).toBe("+21620123456");
    expect(toE164("+21620123456")).toBe("+21620123456");
    expect(toE164("12")).toBeNull();
    expect(toE164(undefined)).toBeNull();
  });
});

const sentBody = (f: ReturnType<typeof fakeFetch>, i = 0): unknown => JSON.parse(f.mock.calls[i]?.[1]?.body as string);

function fakeFetch(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() =>
    Promise.resolve(new Response(typeof body === "string" ? body : JSON.stringify(body), { status })),
  );
}

describe("WhatsAppCloudClient", () => {
  const request = { from: "106540352242922", to: "+21620123456", content: { kind: "text", text: "Bonjour" } } as const;

  it("posts a text message to the phone number's messages endpoint with a bearer token", async () => {
    const f = fakeFetch(200, { messaging_product: "whatsapp", messages: [{ id: "wamid.OUT" }] });
    const client = new WhatsAppCloudClient({ accessToken: "T", fetch: f, baseUrl: "http://mock/" });
    await expect(client.send(request)).resolves.toEqual({ ok: true, providerMessageId: "wamid.OUT" });
    const [url, init] = f.mock.calls[0] ?? [];
    expect(url).toBe("http://mock/v26.0/106540352242922/messages");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer T");
    expect(sentBody(f)).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "+21620123456",
      type: "text",
      text: { body: "Bonjour", preview_url: false },
    });
  });

  it("builds template messages with positional body parameters", async () => {
    const f = fakeFetch(200, { messages: [{ id: "wamid.T" }] });
    const client = new WhatsAppCloudClient({ accessToken: "T", fetch: f, apiVersion: "v99.0" });
    await client.send({
      ...request,
      content: { kind: "template", name: "reminder", language: "fr", params: ["10:00"] },
    });
    const [url] = f.mock.calls[0] ?? [];
    expect(url).toBe("https://graph.facebook.com/v99.0/106540352242922/messages");
    expect(sentBody(f)).toMatchObject({
      type: "template",
      template: {
        name: "reminder",
        language: { code: "fr" },
        components: [{ type: "body", parameters: [{ type: "text", text: "10:00" }] }],
      },
    });
    await client.send({ ...request, content: { kind: "template", name: "hello", language: "ar", params: [] } });
    expect(sentBody(f, 1)).toMatchObject({ template: { components: [] } });
  });

  it("maps the 24-hour window error, rate limits, server errors and garbage bodies", async () => {
    const closed = new WhatsAppCloudClient({
      accessToken: "T",
      fetch: fakeFetch(400, { error: { code: WINDOW_CLOSED_ERROR_CODE, message: "Re-engagement message" } }),
    });
    await expect(closed.send(request)).resolves.toEqual({
      ok: false,
      retryable: false,
      windowClosed: true,
      code: "131047",
      title: "Re-engagement message",
    });
    const limited = new WhatsAppCloudClient({ accessToken: "T", fetch: fakeFetch(429, { error: { code: 4 } }) });
    await expect(limited.send(request)).resolves.toMatchObject({ ok: false, retryable: true, code: "4" });
    const down = new WhatsAppCloudClient({ accessToken: "T", fetch: fakeFetch(502, "<html>") });
    await expect(down.send(request)).resolves.toMatchObject({ ok: false, retryable: true, code: "unknown" });
    const noId = new WhatsAppCloudClient({ accessToken: "T", fetch: fakeFetch(200, "") });
    await expect(noId.send(request)).resolves.toMatchObject({ ok: false, retryable: false, code: "no_message_id" });
  });

  it("treats network failures and timeouts as retryable", async () => {
    const boom = new WhatsAppCloudClient({ accessToken: "T", fetch: vi.fn(() => Promise.reject(new TypeError("x"))) });
    await expect(boom.send(request)).resolves.toMatchObject({ ok: false, retryable: true, code: "network" });
    const slow = new WhatsAppCloudClient({
      accessToken: "T",
      timeoutMs: 5,
      fetch: vi.fn((_u: string | URL | Request, init?: RequestInit) => {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(init.signal?.reason as Error);
          });
        });
      }),
    });
    await expect(slow.send(request)).resolves.toMatchObject({ ok: false, retryable: true, code: "timeout" });
  });

  it("marks messages as read", async () => {
    const f = fakeFetch(200, { success: true });
    const client = new WhatsAppCloudClient({ accessToken: "T", fetch: f });
    await expect(client.markRead("P1", "wamid.IN")).resolves.toBe(true);
    expect(sentBody(f)).toEqual({
      messaging_product: "whatsapp",
      status: "read",
      message_id: "wamid.IN",
    });
    const failing = new WhatsAppCloudClient({ accessToken: "T", fetch: vi.fn(() => Promise.reject(new Error("x"))) });
    await expect(failing.markRead("P1", "wamid.IN")).resolves.toBe(false);
    const rejected = new WhatsAppCloudClient({ accessToken: "T", fetch: fakeFetch(400, {}) });
    await expect(rejected.markRead("P1", "wamid.IN")).resolves.toBe(false);
  });
});

describe("parseWebhook: calls", () => {
  const parse = (name: string) => parseWebhook(JSON.parse(fixture(name).toString("utf8")));
  interface CallsBody {
    entry: { changes: { value: { calls: Record<string, unknown>[] } }[] }[];
  }
  /** The fixture and its first call, to edit before parsing. */
  const load = (name: string): { body: CallsBody; call: Record<string, unknown> } => {
    const body = JSON.parse(fixture(name).toString("utf8")) as CallsBody;
    const call = body.entry[0]?.changes[0]?.value.calls[0];
    if (!call) throw new Error("fixture has no call");
    return { body, call };
  };

  it("normalises a user-initiated call connect with its SDP offer", () => {
    const r = parse("call-connect.json");
    expect(r).toEqual({
      ok: true,
      numbers: [
        {
          phoneNumberId: "200000000000001",
          messages: [],
          statuses: [],
          calls: [
            {
              event: "connect",
              providerCallId: "wacid.TEST_CALL_1",
              at: 1796630400000,
              fromPhone: "+21650000001",
              fromUserId: "TN.bsuid1",
              profileName: "Test Caller",
              sdpOffer: "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\n",
            },
          ],
        },
      ],
    });
  });

  it("normalises a terminate with status and duration", () => {
    const r = parse("call-terminate.json");
    expect(r.ok && r.numbers[0]?.calls).toEqual([
      {
        event: "terminate",
        providerCallId: "wacid.TEST_CALL_1",
        at: 1796630520000,
        status: "COMPLETED",
        durationSec: 118,
      },
    ]);
  });

  it("accepts status as an array and tolerates a missing duration", () => {
    const { body, call } = load("call-terminate.json");
    call.status = ["Failed"];
    delete call.duration;
    const r = parseWebhook(body);
    expect(r.ok && r.numbers[0]?.calls[0]).toMatchObject({ status: "FAILED", durationSec: null });
  });

  it("skips business-initiated calls and connects without an offer", () => {
    const terminate = load("call-terminate.json");
    terminate.call.direction = "BUSINESS_INITIATED";
    const t = parseWebhook(terminate.body);
    expect(t.ok && t.numbers[0]?.calls).toEqual([]);

    const connect = load("call-connect.json");
    delete connect.call.session;
    const c = parseWebhook(connect.body);
    expect(c.ok && c.numbers[0]?.calls).toEqual([]);
  });

  it("finds the caller by user id only, or leaves the caller unknown", () => {
    const byUserId = load("call-connect.json");
    delete byUserId.call.from;
    expect(parseWebhook(byUserId.body)).toMatchObject({
      ok: true,
      numbers: [{ calls: [{ fromPhone: "+21650000001", fromUserId: "TN.bsuid1", profileName: "Test Caller" }] }],
    });

    const unknown = load("call-connect.json");
    delete unknown.call.from;
    delete unknown.call.from_user_id;
    const value = unknown.body.entry[0]?.changes[0]?.value as Record<string, unknown>;
    delete value.contacts;
    expect(parseWebhook(unknown.body)).toMatchObject({
      ok: true,
      numbers: [{ calls: [{ fromPhone: null, fromUserId: null, profileName: null }] }],
    });
  });

  it("ignores unknown call events and invalid calls payloads, and nulls a missing status or bad duration", () => {
    const other = load("call-terminate.json");
    other.call.event = "ringing";
    const o = parseWebhook(other.body);
    expect(o.ok && o.numbers[0]?.calls).toEqual([]);

    const noStatus = load("call-terminate.json");
    delete noStatus.call.status;
    noStatus.call.duration = "-5";
    const n = parseWebhook(noStatus.body);
    expect(n.ok && n.numbers[0]?.calls[0]).toMatchObject({ status: null, durationSec: null });

    const invalid = load("call-connect.json");
    (invalid.body.entry[0]?.changes[0] as { value: unknown }).value = { calls: "nope" };
    expect(parseWebhook(invalid.body)).toEqual({ ok: true, numbers: [] });
  });
});

describe("WhatsAppCloudClient.callAction", () => {
  it("posts reject and terminate to the calls endpoint", async () => {
    const f = fakeFetch(200, { success: true });
    const client = new WhatsAppCloudClient({ accessToken: "T", fetch: f, baseUrl: "http://mock" });
    await expect(client.callAction("200000000000001", "wacid.X", "reject")).resolves.toBe(true);
    const [url] = f.mock.calls[0] ?? [];
    expect(url).toBe("http://mock/v26.0/200000000000001/calls");
    expect(sentBody(f)).toEqual({ messaging_product: "whatsapp", call_id: "wacid.X", action: "reject" });
  });

  it("returns false on an error response or a network failure", async () => {
    const bad = new WhatsAppCloudClient({ accessToken: "T", fetch: fakeFetch(400, { error: { code: 100 } }) });
    await expect(bad.callAction("1", "wacid.X", "terminate")).resolves.toBe(false);
    const down = new WhatsAppCloudClient({
      accessToken: "T",
      fetch: vi.fn<typeof fetch>().mockRejectedValue(new TypeError("fetch failed")),
    });
    await expect(down.callAction("1", "wacid.X", "terminate")).resolves.toBe(false);
  });
});
