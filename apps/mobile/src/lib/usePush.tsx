import { isLanguage } from "@rdvia/i18n";
import * as Notifications from "expo-notifications";
import { useRouter } from "expo-router";
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "./auth";
import { useBusiness } from "./business";
import { pushTarget } from "./logic";
import { phonePushEnv, registerPush, type PushStatus } from "./push";

interface PushContextValue {
  /** Null while registering (or signed out); "failed" when the server could not be reached. */
  status: PushStatus | "failed" | null;
  retry: () => void;
}

const PushContext = createContext<PushContextValue>({ status: null, retry: () => undefined });

/**
 * Registers this phone for the signed-in member, again when the UI language changes (pushes are worded in the
 * device's language) and when the OS rotates the push token.
 */
export function PushProvider({ children }: { children: ReactNode }) {
  const { state } = useAuth();
  const { t, i18n } = useTranslation();
  const uid = state.status === "signedIn" ? state.user.uid : null;
  const language = isLanguage(i18n.language) ? i18n.language : "fr";
  const [attempt, setAttempt] = useState(0);
  const key = uid ? `${uid}|${language}|${String(attempt)}` : null;
  const [result, setResult] = useState<{ key: string; status: PushStatus | "failed" } | null>(null);
  const channelName = t("mobile.settings.notifications");

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    registerPush(phonePushEnv(channelName), language)
      .then((status) => {
        if (!cancelled) setResult({ key, status });
      })
      .catch(() => {
        if (!cancelled) setResult({ key, status: "failed" });
      });
    return () => {
      cancelled = true;
    };
  }, [key, language, channelName]);

  useEffect(() => {
    if (!uid) return;
    const sub = Notifications.addPushTokenListener(() => {
      setAttempt((a) => a + 1);
    });
    return () => {
      sub.remove();
    };
  }, [uid]);

  const retry = useCallback(() => {
    setAttempt((a) => a + 1);
  }, []);
  const status = result?.key === key ? result.status : null;
  const value = useMemo(() => ({ status, retry }), [status, retry]);
  return <PushContext value={value}>{children}</PushContext>;
}

export function usePushStatus(): PushContextValue {
  return use(PushContext);
}

/** Opens the conversation or appointment of a tapped push, switching business first if needed. */
export function PushNavigation() {
  const response = Notifications.useLastNotificationResponse();
  const router = useRouter();
  const { businessIds, businessId, selectBusiness } = useBusiness();
  const handled = useRef<string | null>(null);

  useEffect(() => {
    if (response?.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    const id = response.notification.request.identifier;
    if (handled.current === id) return;
    handled.current = id;
    const target = pushTarget(response.notification.request.content.data);
    if (!target || !businessIds.includes(target.businessId)) return;
    if (target.businessId !== businessId) selectBusiness(target.businessId);
    router.push(target.path);
  }, [response, router, businessIds, businessId, selectBusiness]);

  return null;
}
