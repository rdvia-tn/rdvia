import type { OutboundContent } from "@rdvia/shared";
import type { ChannelProvider, SendRequest, SendResult } from "../../provider.js";

/**
 * Graph API version. Meta's WhatsApp examples use v27.0 while the Graph API changelog
 * (https://developers.facebook.com/docs/graph-api/changelog/versions) lists v26.0 as the newest on 2026-12-06:
 * pinned to v26.0, overridable with WHATSAPP_GRAPH_VERSION. Check the changelog before changing it.
 */
export const DEFAULT_GRAPH_VERSION = "v26.0";
export const DEFAULT_GRAPH_BASE_URL = "https://graph.facebook.com";

/** "More than 24 hours have passed since the recipient last replied" (WhatsApp error codes page). */
export const WINDOW_CLOSED_ERROR_CODE = 131047;

export interface WhatsAppCloudConfig {
  /** System user or business token (Secret Manager: WHATSAPP_ACCESS_TOKEN). */
  accessToken: string;
  apiVersion?: string;
  /** Override for tests and the local mock server. */
  baseUrl?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

type Body = Record<string, unknown>;

function messageBody(to: string, content: OutboundContent): Body {
  const base = { messaging_product: "whatsapp", recipient_type: "individual", to };
  if (content.kind === "text") {
    return { ...base, type: "text", text: { body: content.text, preview_url: false } };
  }
  return {
    ...base,
    type: "template",
    template: {
      name: content.name,
      language: { code: content.language },
      components:
        content.params.length > 0
          ? [{ type: "body", parameters: content.params.map((text) => ({ type: "text", text })) }]
          : [],
    },
  };
}

/** Reads `{ error: { code, message } }` from a Graph API error response, without trusting its shape. */
function graphError(json: unknown): { code: string; title: string; numeric: number | null } {
  const err = (json as { error?: { code?: unknown; message?: unknown } } | null)?.error;
  const numeric = typeof err?.code === "number" ? err.code : null;
  return {
    code: numeric !== null ? String(numeric) : "unknown",
    title: typeof err?.message === "string" ? err.message.slice(0, 200) : "",
    numeric,
  };
}

/**
 * WhatsApp Cloud API transport: `POST /{version}/{phone-number-id}/messages` with a bearer token
 * (https://developers.facebook.com/docs/whatsapp/cloud-api/guides/send-messages). A 200 means accepted, not
 * delivered: delivery arrives later as status webhooks.
 */
export class WhatsAppCloudClient implements ChannelProvider {
  readonly channel = "whatsapp" as const;
  private readonly baseUrl: string;
  private readonly version: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(private readonly config: WhatsAppCloudConfig) {
    this.baseUrl = (config.baseUrl ?? DEFAULT_GRAPH_BASE_URL).replace(/\/$/, "");
    this.version = config.apiVersion ?? DEFAULT_GRAPH_VERSION;
    this.timeoutMs = config.timeoutMs ?? 10_000;
    this.fetchFn = config.fetch ?? fetch;
  }

  private async post(
    phoneNumberId: string,
    body: Body,
    edge: "messages" | "calls" = "messages",
  ): Promise<{ status: number; json: unknown }> {
    const url = `${this.baseUrl}/${this.version}/${encodeURIComponent(phoneNumberId)}/${edge}`;
    const res = await this.fetchFn(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.config.accessToken}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, json };
  }

  async send(request: SendRequest): Promise<SendResult> {
    let response: { status: number; json: unknown };
    try {
      response = await this.post(request.from, messageBody(request.to, request.content));
    } catch (e) {
      const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
      return { ok: false, retryable: true, windowClosed: false, code: timeout ? "timeout" : "network", title: "" };
    }
    if (response.status >= 200 && response.status < 300) {
      const id = (response.json as { messages?: { id?: unknown }[] } | null)?.messages?.[0]?.id;
      if (typeof id === "string" && id) return { ok: true, providerMessageId: id };
      return { ok: false, retryable: false, windowClosed: false, code: "no_message_id", title: "" };
    }
    const err = graphError(response.json);
    return {
      ok: false,
      retryable: response.status === 429 || response.status >= 500,
      windowClosed: err.numeric === WINDOW_CLOSED_ERROR_CODE,
      code: err.code,
      title: err.title,
    };
  }

  /** https://developers.facebook.com/docs/whatsapp/cloud-api/guides/mark-message-as-read */
  async markRead(from: string, providerMessageId: string): Promise<boolean> {
    try {
      const res = await this.post(from, {
        messaging_product: "whatsapp",
        status: "read",
        message_id: providerMessageId,
      });
      return res.status >= 200 && res.status < 300;
    } catch {
      return false;
    }
  }

  /**
   * Reject a ringing call or end an ongoing one (Calls API, `action: "reject"` / `"terminate"`):
   * https://developers.facebook.com/docs/whatsapp/cloud-api/calling/user-initiated-calls
   */
  async callAction(from: string, providerCallId: string, action: "reject" | "terminate"): Promise<boolean> {
    try {
      const res = await this.post(from, { messaging_product: "whatsapp", call_id: providerCallId, action }, "calls");
      return res.status >= 200 && res.status < 300 && (res.json as { success?: unknown } | null)?.success === true;
    } catch {
      return false;
    }
  }
}
