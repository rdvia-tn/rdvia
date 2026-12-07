import { getStorage } from "firebase-admin/storage";
import { OfflineProvider, type LlmProvider } from "@rdvia/agent";
import { ClaudeProvider } from "@rdvia/agent/anthropic";
import { ExpoPushClient, WhatsAppCloudClient, type ChannelProvider, type PushProvider } from "@rdvia/channels";
import { FlouciClient, type PaymentProvider } from "@rdvia/payments";
import type { RecordingStore } from "./deps.js";

export interface ProviderConfig {
  whatsappAccessToken: string;
  graphVersion: string;
  graphBaseUrl: string;
  llmProvider: string;
  anthropicApiKey: string;
  llmModel: string;
  llmEffort: string;
  flouciPublicKey: string;
  flouciPrivateKey: string;
  flouciBaseUrl: string;
}

const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
type Effort = (typeof EFFORTS)[number];
const isEffort = (v: string): v is Effort => (EFFORTS as readonly string[]).includes(v);

export function createChannel(
  c: Pick<ProviderConfig, "whatsappAccessToken" | "graphVersion" | "graphBaseUrl">,
): ChannelProvider {
  return new WhatsAppCloudClient({
    accessToken: c.whatsappAccessToken,
    ...(c.graphVersion ? { apiVersion: c.graphVersion } : {}),
    ...(c.graphBaseUrl ? { baseUrl: c.graphBaseUrl } : {}),
  });
}

/**
 * `LLM_PROVIDER=claude` (default) needs ANTHROPIC_API_KEY; without a key, or with `offline`, every conversation
 * is handed to the team so the pipeline can run locally without calling a model.
 */
export function createLlm(
  c: Pick<ProviderConfig, "llmProvider" | "anthropicApiKey" | "llmModel" | "llmEffort">,
): LlmProvider {
  if (c.llmProvider === "offline" || !c.anthropicApiKey || c.anthropicApiKey.startsWith("dev-")) {
    return new OfflineProvider();
  }
  return new ClaudeProvider({
    apiKey: c.anthropicApiKey,
    ...(c.llmModel ? { model: c.llmModel } : {}),
    ...(isEffort(c.llmEffort) ? { effort: c.llmEffort } : {}),
  });
}

/** Flouci with the app's keys (TEST APP keys in development; the same host serves both). */
export function createPayments(
  c: Pick<ProviderConfig, "flouciPublicKey" | "flouciPrivateKey" | "flouciBaseUrl">,
): PaymentProvider {
  return new FlouciClient({
    publicKey: c.flouciPublicKey,
    privateKey: c.flouciPrivateKey,
    ...(c.flouciBaseUrl ? { baseUrl: c.flouciBaseUrl } : {}),
  });
}

/**
 * Expo Push Service. The access token is sent only when set to a real value: it is required once "enhanced push
 * security" is on in the Expo project (ADR-0012); the local placeholder (`dev-…`) means none.
 */
export function createPush(c: { expoAccessToken: string; expoPushBaseUrl: string }): PushProvider {
  const token = c.expoAccessToken && !c.expoAccessToken.startsWith("dev-") ? c.expoAccessToken : undefined;
  return new ExpoPushClient({
    ...(token ? { accessToken: token } : {}),
    ...(c.expoPushBaseUrl ? { baseUrl: c.expoPushBaseUrl } : {}),
  });
}

/**
 * Call recordings in a Cloud Storage bucket. Signed URLs (V4) are signed with the runtime service account, which
 * needs `iam.serviceAccounts.signBlob` on itself (infra/README.md → Voice).
 */
export function createRecordings(bucketName: string): RecordingStore | null {
  if (!bucketName) return null;
  const bucket = () => getStorage().bucket(bucketName);
  return {
    async signedUrl(path, ttlMs) {
      const file = bucket().file(path);
      const [exists] = await file.exists();
      if (!exists) return null;
      const [url] = await file.getSignedUrl({ version: "v4", action: "read", expires: Date.now() + ttlMs });
      return url;
    },
    async delete(path) {
      await bucket().file(path).delete({ ignoreNotFound: true });
    },
  };
}
