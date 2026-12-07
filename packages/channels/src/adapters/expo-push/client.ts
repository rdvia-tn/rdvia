import { PUSH_RECEIPT_BATCH, PUSH_SEND_BATCH } from "@rdvia/shared";
import type {
  PushMessage,
  PushProvider,
  PushReceipt,
  PushReceiptsResult,
  PushSendResult,
  PushTicket,
} from "../../push.js";

export const DEFAULT_EXPO_PUSH_BASE_URL = "https://exp.host/--/api/v2/push";

export interface ExpoPushConfig {
  /** Only when "enhanced push security" is on in the Expo project (Secret Manager: EXPO_ACCESS_TOKEN). */
  accessToken?: string;
  /** Override for tests and the local mock server. */
  baseUrl?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

/** The receipt or ticket error Expo uses for a token that no longer reaches a device. */
const DEVICE_GONE = "DeviceNotRegistered";

function str(value: unknown, max = 100): string | null {
  return typeof value === "string" && value.length > 0 ? value.slice(0, max) : null;
}

/** `{ errors: [{ code }] }` of a failed request, without trusting its shape. */
function requestErrorCode(json: unknown): string | null {
  const errors = (json as { errors?: unknown } | null)?.errors;
  if (!Array.isArray(errors)) return null;
  return str((errors[0] as { code?: unknown } | undefined)?.code);
}

function detailsError(item: { details?: unknown }): string | null {
  return str((item.details as { error?: unknown } | undefined)?.error);
}

function toTicket(raw: unknown): PushTicket {
  const t = (raw ?? {}) as { status?: unknown; id?: unknown; details?: unknown };
  const id = str(t.id, 200);
  if (t.status === "ok" && id) return { ok: true, ticketId: id };
  const code = detailsError(t) ?? "unknown";
  return { ok: false, deviceGone: code === DEVICE_GONE, code };
}

function toReceipt(raw: unknown): PushReceipt {
  const r = (raw ?? {}) as { status?: unknown; details?: unknown };
  if (r.status === "ok") return { ok: true };
  const code = detailsError(r) ?? "unknown";
  return { ok: false, deviceGone: code === DEVICE_GONE, code };
}

/**
 * Expo Push Service (https://docs.expo.dev/push-notifications/sending-notifications/):
 * `POST /send` with up to 100 messages, answered with one ticket per message in order; `POST /getReceipts` with up
 * to 1,000 ticket ids. 429 and 5xx are worth retrying with backoff; other 4xx are not.
 */
export class ExpoPushClient implements PushProvider {
  readonly maxBatch = PUSH_SEND_BATCH;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(private readonly config: ExpoPushConfig = {}) {
    this.baseUrl = (config.baseUrl ?? DEFAULT_EXPO_PUSH_BASE_URL).replace(/\/$/, "");
    this.timeoutMs = config.timeoutMs ?? 10_000;
    this.fetchFn = config.fetch ?? fetch;
  }

  private async post(path: "send" | "getReceipts", body: unknown): Promise<{ status: number; json: unknown }> {
    const headers: Record<string, string> = { accept: "application/json", "content-type": "application/json" };
    if (this.config.accessToken) headers.authorization = `Bearer ${this.config.accessToken}`;
    const res = await this.fetchFn(`${this.baseUrl}/${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const json: unknown = await res.json().catch(() => null);
    return { status: res.status, json };
  }

  private failure(status: number | null, json: unknown): { ok: false; retryable: boolean; code: string } {
    const code = requestErrorCode(json) ?? (status === null ? "network" : `http_${String(status)}`);
    return { ok: false, retryable: status === null || status === 429 || status >= 500, code };
  }

  async send(messages: PushMessage[]): Promise<PushSendResult> {
    if (messages.length === 0) return { ok: true, tickets: [] };
    if (messages.length > this.maxBatch) throw new RangeError(`at most ${String(this.maxBatch)} messages per send`);
    const body = messages.map((m) => ({
      to: m.token,
      title: m.title,
      body: m.body,
      data: m.data,
      channelId: m.channelId,
      priority: "high",
      sound: "default",
    }));
    let res: { status: number; json: unknown };
    try {
      res = await this.post("send", body);
    } catch {
      return this.failure(null, null);
    }
    const data = (res.json as { data?: unknown } | null)?.data;
    if (res.status !== 200 || !Array.isArray(data)) return this.failure(res.status, res.json);
    // One ticket per message, in order. A missing ticket is treated as a failed send for that message.
    const tickets = messages.map((_, i): PushTicket => (i < data.length ? toTicket(data[i]) : toTicket(null)));
    return { ok: true, tickets };
  }

  async receipts(ticketIds: string[]): Promise<PushReceiptsResult> {
    if (ticketIds.length === 0) return { ok: true, receipts: new Map() };
    if (ticketIds.length > PUSH_RECEIPT_BATCH) {
      throw new RangeError(`at most ${String(PUSH_RECEIPT_BATCH)} ids per receipts request`);
    }
    let res: { status: number; json: unknown };
    try {
      res = await this.post("getReceipts", { ids: ticketIds });
    } catch {
      return this.failure(null, null);
    }
    const data = (res.json as { data?: unknown } | null)?.data;
    if (res.status !== 200 || typeof data !== "object" || data === null) return this.failure(res.status, res.json);
    const receipts = new Map<string, PushReceipt>();
    for (const id of ticketIds) {
      if (Object.hasOwn(data, id)) receipts.set(id, toReceipt((data as Record<string, unknown>)[id]));
    }
    return { ok: true, receipts };
  }
}
