import { signVoiceRequest, VOICE_SIGNATURE_HEADER } from "./auth.js";

/** A call handed to the voice worker. `callId` is our call document id; the provider ids stay server-to-server. */
export interface WorkerCall {
  callId: string;
  providerCallId: string;
  phoneNumberId: string;
}

export type ConnectOutcome = "accepted" | "busy" | "failed";

/** The voice worker as the functions see it (`services/voice`, HTTP API `/v1/calls/*`). */
export interface VoiceWorker {
  /** Ask the worker to answer: it pre-accepts and accepts the call with Meta, then runs the conversation. */
  connect(call: WorkerCall & { sdpOffer: string }): Promise<ConnectOutcome>;
  /** Meta ended the call: the worker tears down its connection. Best effort. */
  terminate(call: WorkerCall): Promise<void>;
}

export interface HttpVoiceWorkerConfig {
  baseUrl: string;
  secret: string;
  now: () => number;
  fetch?: typeof fetch;
  /** Meta gives the business 30 to 60 seconds to answer; the worker replies before negotiating. */
  timeoutMs?: number;
}

export function httpVoiceWorker(config: HttpVoiceWorkerConfig): VoiceWorker {
  const base = config.baseUrl.replace(/\/$/, "");
  const fetchFn = config.fetch ?? fetch;
  const post = async (path: string, payload: unknown): Promise<number> => {
    const body = JSON.stringify(payload);
    const res = await fetchFn(`${base}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [VOICE_SIGNATURE_HEADER]: signVoiceRequest(config.secret, path, body, config.now()),
      },
      body,
      signal: AbortSignal.timeout(config.timeoutMs ?? 8000),
    });
    await res.body?.cancel();
    return res.status;
  };
  return {
    async connect(call) {
      try {
        const status = await post("/v1/calls/connect", call);
        if (status === 202 || status === 200) return "accepted";
        return status === 503 ? "busy" : "failed";
      } catch {
        return "failed";
      }
    },
    async terminate(call) {
      try {
        await post("/v1/calls/terminate", call);
      } catch {
        // The worker also ends calls when the WebRTC connection closes.
      }
    },
  };
}
