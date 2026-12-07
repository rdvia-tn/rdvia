import type {
  CreatePaymentRequest,
  CreatePaymentResult,
  GatewayFailure,
  PaymentProvider,
  VerifiedStatus,
  VerifyPaymentResult,
} from "../../provider.js";

/**
 * Flouci API v2 (https://docs.flouci.com). Same host for test and production: only the keys change (TEST APP keys
 * in development). Authentication: `Authorization: Bearer <public key>:<private key>`.
 */
export const FLOUCI_BASE_URL = "https://developers.flouci.com";

export interface FlouciConfig {
  publicKey: string;
  /** Also the key Flouci signs webhooks with (Secret Manager: FLOUCI_PRIVATE_KEY). */
  privateKey: string;
  /** Override for tests and the local mock gateway. */
  baseUrl?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

/**
 * `result.status` of Verify Payment (https://docs.flouci.com/api-reference/verify-transaction). PREAUTH_SUCCESS
 * belongs to the pre-authorisation flow Rdvia does not use: treated as not paid yet.
 */
const STATUSES: Readonly<Record<string, VerifiedStatus>> = {
  SUCCESS: "succeeded",
  PENDING: "pending",
  PREAUTH_SUCCESS: "pending",
  EXPIRED: "expired",
  FAILURE: "failed",
  SYSTEM_FAILURE: "failed",
};

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Json) : null;
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);

/** HTTP status → failure. 429 and 5xx are worth retrying; other 4xx are not (bad request, keys, unknown payment). */
function failure(status: number, code: string): GatewayFailure {
  return { ok: false, retryable: status === 429 || status >= 500, code };
}

export class FlouciClient implements PaymentProvider {
  readonly name = "flouci" as const;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(private readonly config: FlouciConfig) {
    this.baseUrl = (config.baseUrl ?? FLOUCI_BASE_URL).replace(/\/$/, "");
    this.timeoutMs = config.timeoutMs ?? 10_000;
    this.fetchFn = config.fetch ?? fetch;
  }

  private async call(path: string, init: { method: "GET" | "POST"; body?: Json }) {
    try {
      const res = await this.fetchFn(`${this.baseUrl}${path}`, {
        method: init.method,
        headers: {
          Authorization: `Bearer ${this.config.publicKey}:${this.config.privateKey}`,
          ...(init.body ? { "Content-Type": "application/json" } : {}),
        },
        ...(init.body ? { body: JSON.stringify(init.body) } : {}),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      const json: unknown = await res.json().catch(() => null);
      return { status: res.status, json: obj(json) };
    } catch {
      return { status: 0, json: null };
    }
  }

  /** Generate Payment (https://docs.flouci.com/api-reference/generate-transaction), signed v2 webhooks. */
  async createPayment(r: CreatePaymentRequest): Promise<CreatePaymentResult> {
    const { status, json } = await this.call("/api/v2/generate_payment", {
      method: "POST",
      body: {
        amount: String(r.amountMillimes),
        success_link: r.successUrl,
        fail_link: r.failUrl,
        webhook: r.webhookUrl,
        webhook_version: 2,
        developer_tracking_id: r.trackingId,
        session_timeout_secs: r.timeoutSeconds,
        accept_card: true,
      },
    });
    if (status === 0) return { ok: false, retryable: true, code: "network" };
    const result = obj(json?.result);
    const paymentId = str(result?.payment_id);
    const link = str(result?.link);
    if (status >= 200 && status < 300 && result?.success === true && paymentId && link) {
      return { ok: true, providerPaymentId: paymentId, link };
    }
    return failure(status >= 200 && status < 300 ? 502 : status, `http_${String(status)}`);
  }

  /** Verify Payment: the status to trust (the webhook only announces it). */
  async verifyPayment(providerPaymentId: string): Promise<VerifyPaymentResult> {
    const { status, json } = await this.call(`/api/v2/verify_payment/${encodeURIComponent(providerPaymentId)}`, {
      method: "GET",
    });
    if (status === 0) return { ok: false, retryable: true, code: "network" };
    const result = obj(json?.result);
    // "it is crucial to ensure that the "success" field is true before attempting to parse the API's content."
    if (status < 200 || status >= 300 || json?.success !== true || !result) {
      return failure(status >= 200 && status < 300 ? 502 : status, `http_${String(status)}`);
    }
    const mapped = typeof result.status === "string" ? STATUSES[result.status] : undefined;
    const amount = result.amount;
    if (!mapped || typeof amount !== "number" || !Number.isInteger(amount)) {
      return { ok: false, retryable: false, code: "unexpected_response" };
    }
    return {
      ok: true,
      payment: { providerPaymentId, status: mapped, amountMillimes: amount, method: str(result.type) },
    };
  }
}
