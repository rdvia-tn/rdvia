import type { Language } from "./constants.js";

/**
 * Voice: clients call the business on WhatsApp (user-initiated calls, ADR-0011). A self-hosted worker carries the
 * audio and speech; every turn of the conversation is answered by the same agent as chat, in `services/functions`.
 * Pure definitions shared by functions, dashboard and tests.
 */

/**
 * Call lifecycle as Rdvia sees it:
 * - `ringing`: Meta sent `connect`, forwarded to the worker;
 * - `answered`: the worker accepted and asked for the session;
 * - `completed`: Meta sent `terminate` after an answered call;
 * - `missed`: ended before the worker answered (the caller hung up, or Meta timed out);
 * - `rejected`: Rdvia declined it (voice off, no worker, worker full or down).
 */
export const CALL_STATUSES = ["ringing", "answered", "completed", "missed", "rejected"] as const;
export type CallStatus = (typeof CALL_STATUSES)[number];

/** Why Rdvia rejected a call. Categories only. */
/** `ai_paused`: subscription suspended; `plan_excludes_voice`: the plan has no voice calls (ADR-0015). */
export const CALL_REJECT_REASONS = [
  "voice_disabled",
  "no_worker",
  "worker_unavailable",
  "not_linked",
  "ai_paused",
  "plan_excludes_voice",
] as const;
export type CallRejectReason = (typeof CALL_REJECT_REASONS)[number];

/** How a call that was answered ended on our side (Meta's terminate webhook gives the final status). */
export const CALL_END_REASONS = ["caller_hung_up", "handoff", "max_duration", "idle", "error"] as const;
export type CallEndReason = (typeof CALL_END_REASONS)[number];

/** A call longer than this is ended by the worker (cost and abuse guard). */
export const MAX_CALL_SECONDS = 15 * 60;

/** Turns per call accepted by `voiceAgent` (each runs the model once). */
export const MAX_CALL_TURNS = 60;

/** Longest caller utterance passed to the agent, in characters (STT output of about a minute of speech). */
export const MAX_UTTERANCE_LENGTH = 1500;

/** Signed URLs for recordings stay valid this long. */
export const RECORDING_URL_TTL_MS = 5 * 60 * 1000;

/**
 * Speech settings per conversation language: Google Speech-to-Text V2 language code, and the Google TTS voice.
 * `ar-TN` (Tunisian Arabic) is listed for `chirp_3` in location `eu`
 * (https://docs.cloud.google.com/speech-to-text/v2/docs/speech-to-text-supported-languages). The Arabic voices
 * (`ar-XA`) speak Modern Standard Arabic: no Derja TTS voice is available (ADR-0011).
 * Voices: https://docs.cloud.google.com/text-to-speech/docs/list-voices-and-types
 */
export const VOICE_LANGUAGES: Readonly<Record<Language, { stt: string; tts: string; voice: string }>> = {
  ar: { stt: "ar-TN", tts: "ar-XA", voice: "ar-XA-Chirp3-HD-Aoede" },
  fr: { stt: "fr-FR", tts: "fr-FR", voice: "fr-FR-Chirp3-HD-Aoede" },
  en: { stt: "en-US", tts: "en-US", voice: "en-US-Chirp3-HD-Aoede" },
};

/** First words of the bot. `{business}` is replaced by the business name. */
export const VOICE_GREETING: Readonly<Record<Language, string>> = {
  ar: "أهلا وسهلا، معاك المساعد الآلي متاع {business}. كيفاش نجم نعاونك؟",
  fr: "Bonjour, vous êtes en ligne avec l'assistant automatique de {business}. Comment puis-je vous aider ?",
  en: "Hello, you're speaking with the automated assistant of {business}. How can I help you?",
};

/** Said right after the greeting when the business records calls (notice before any personal data is given). */
export const VOICE_RECORDING_NOTICE: Readonly<Record<Language, string>> = {
  ar: "المكالمة هذي مسجلة باش نحسنو الخدمة.",
  fr: "Cet appel est enregistré pour améliorer le service.",
  en: "This call is recorded to improve our service.",
};

/** Said before hanging up when the call goes to the team (handoff, error, too many turns). */
export const VOICE_HANDOFF_LINE: Readonly<Record<Language, string>> = {
  ar: "باش واحد من الفريق يتصل بيك أو يبعثلك ميساج على الواتساب في أقرب وقت. يعطيك الصحة.",
  fr: "Une personne de l'équipe vous recontactera très bientôt sur WhatsApp. Merci et bonne journée.",
  en: "Someone from the team will get back to you on WhatsApp very soon. Thank you, goodbye.",
};

export function voiceGreeting(lang: Language, businessName: string, recorded: boolean): string {
  const greeting = VOICE_GREETING[lang].replace("{business}", businessName);
  return recorded ? `${greeting} ${VOICE_RECORDING_NOTICE[lang]}` : greeting;
}

/** Storage object of a call recording. The path is chosen by the server, never by the worker. */
export function recordingPath(businessId: string, callDocId: string): string {
  return `recordings/${businessId}/${callDocId}.wav`;
}

/** Status after Meta's terminate webhook, from what we knew before. */
export function finalCallStatus(current: CallStatus): CallStatus {
  if (current === "answered" || current === "completed") return "completed";
  if (current === "rejected") return "rejected";
  return "missed";
}
