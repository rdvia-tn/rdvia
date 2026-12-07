import { describe, expect, it, vi } from "vitest";
import type { PushMessage } from "../../push.js";
import { ExpoPushClient } from "./client.js";

function fakeFetch(status: number, body: unknown) {
  return vi.fn<typeof fetch>(() =>
    Promise.resolve(new Response(typeof body === "string" ? body : JSON.stringify(body), { status })),
  );
}

const msg = (i: number): PushMessage => ({
  token: `ExponentPushToken[t${String(i)}]`,
  title: "T",
  body: "B",
  data: { kind: "attention", businessId: "b1", conversationId: `c${String(i)}` },
  channelId: "default",
});

describe("ExpoPushClient.send", () => {
  it("posts the batch and maps tickets in order", async () => {
    const f = fakeFetch(200, {
      data: [
        { status: "ok", id: "tk-1" },
        { status: "error", message: "gone", details: { error: "DeviceNotRegistered" } },
        { status: "error", message: "x" },
      ],
    });
    const client = new ExpoPushClient({ baseUrl: "http://mock/push/", accessToken: "secret", fetch: f });
    const r = await client.send([msg(1), msg(2), msg(3), msg(4)]);
    expect(r).toEqual({
      ok: true,
      tickets: [
        { ok: true, ticketId: "tk-1" },
        { ok: false, deviceGone: true, code: "DeviceNotRegistered" },
        { ok: false, deviceGone: false, code: "unknown" },
        { ok: false, deviceGone: false, code: "unknown" },
      ],
    });
    const [url, init] = f.mock.calls[0] ?? [];
    expect(url).toBe("http://mock/push/send");
    const headers = new Headers(init?.headers);
    expect(headers.get("authorization")).toBe("Bearer secret");
    expect(JSON.parse(init?.body as string)).toEqual([
      expect.objectContaining({ to: "ExponentPushToken[t1]", title: "T", body: "B", channelId: "default" }),
      expect.anything(),
      expect.anything(),
      expect.anything(),
    ]);
  });

  it("sends no auth header without a token, skips empty batches and refuses oversized ones", async () => {
    const f = fakeFetch(200, { data: [{ status: "ok", id: "a" }] });
    const client = new ExpoPushClient({ fetch: f });
    await expect(client.send([])).resolves.toEqual({ ok: true, tickets: [] });
    expect(f).not.toHaveBeenCalled();
    await client.send([msg(1)]);
    expect(f.mock.calls[0]?.[0]).toBe("https://exp.host/--/api/v2/push/send");
    expect(new Headers(f.mock.calls[0]?.[1]?.headers).get("authorization")).toBeNull();
    await expect(client.send(Array.from({ length: 101 }, (_, i) => msg(i)))).rejects.toThrow(RangeError);
  });

  it("classifies request failures as retryable or not", async () => {
    const cases: [number, unknown, { retryable: boolean; code: string }][] = [
      [
        429,
        { errors: [{ code: "TOO_MANY_REQUESTS", message: "slow down" }] },
        { retryable: true, code: "TOO_MANY_REQUESTS" },
      ],
      [503, "oops", { retryable: true, code: "http_503" }],
      [
        400,
        { errors: [{ code: "PUSH_TOO_MANY_EXPERIENCE_IDS" }] },
        { retryable: false, code: "PUSH_TOO_MANY_EXPERIENCE_IDS" },
      ],
      [401, { errors: [{ code: "UNAUTHORIZED" }] }, { retryable: false, code: "UNAUTHORIZED" }],
      [200, { data: "not an array" }, { retryable: false, code: "http_200" }],
    ];
    for (const [status, body, expected] of cases) {
      const client = new ExpoPushClient({ fetch: fakeFetch(status, body) });
      await expect(client.send([msg(1)])).resolves.toEqual({ ok: false, ...expected });
    }
    const down = new ExpoPushClient({ fetch: vi.fn<typeof fetch>().mockRejectedValue(new TypeError("fetch failed")) });
    await expect(down.send([msg(1)])).resolves.toEqual({ ok: false, retryable: true, code: "network" });
  });
});

describe("ExpoPushClient.receipts", () => {
  it("maps receipts and leaves ids without a receipt out", async () => {
    const f = fakeFetch(200, {
      data: {
        a: { status: "ok" },
        b: { status: "error", message: "gone", details: { error: "DeviceNotRegistered" } },
        c: { status: "error", details: { error: "MessageRateExceeded" } },
        other: { status: "ok" },
      },
    });
    const client = new ExpoPushClient({ baseUrl: "http://mock/push", fetch: f });
    const r = await client.receipts(["a", "b", "c", "d"]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect([...r.receipts.entries()]).toEqual([
      ["a", { ok: true }],
      ["b", { ok: false, deviceGone: true, code: "DeviceNotRegistered" }],
      ["c", { ok: false, deviceGone: false, code: "MessageRateExceeded" }],
    ]);
    expect(f.mock.calls[0]?.[0]).toBe("http://mock/push/getReceipts");
    expect(JSON.parse(f.mock.calls[0]?.[1]?.body as string)).toEqual({ ids: ["a", "b", "c", "d"] });
  });

  it("handles empty, oversized and failed requests", async () => {
    const f = fakeFetch(200, { data: {} });
    const client = new ExpoPushClient({ fetch: f });
    await expect(client.receipts([])).resolves.toEqual({ ok: true, receipts: new Map() });
    expect(f).not.toHaveBeenCalled();
    await expect(client.receipts(Array.from({ length: 1001 }, (_, i) => String(i)))).rejects.toThrow(RangeError);
    await expect(new ExpoPushClient({ fetch: fakeFetch(500, {}) }).receipts(["a"])).resolves.toEqual({
      ok: false,
      retryable: true,
      code: "http_500",
    });
    await expect(new ExpoPushClient({ fetch: fakeFetch(200, { data: null }) }).receipts(["a"])).resolves.toEqual({
      ok: false,
      retryable: false,
      code: "http_200",
    });
    const down = new ExpoPushClient({ fetch: vi.fn<typeof fetch>().mockRejectedValue(new TypeError("x")) });
    await expect(down.receipts(["a"])).resolves.toEqual({ ok: false, retryable: true, code: "network" });
  });
});
