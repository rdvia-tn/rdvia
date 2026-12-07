import { OfflineProvider, type LlmProvider } from "@rdvia/agent";
import { ClaudeProvider } from "@rdvia/agent/anthropic";
import { WhatsAppCloudClient, type ChannelProvider } from "@rdvia/channels";
import { FlouciClient, type PaymentProvider } from "@rdvia/payments";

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
