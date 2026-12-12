import { textDirection } from "@rdvia/i18n";
import { LocaleProvider, Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { DeleteAccount } from "../components/DeleteAccount";
import { Banner, Button, Centered, Loading, colors, styles } from "../components/ui";
import { AuthProvider, useAuth } from "../lib/auth";
import { BusinessProvider, useBusiness } from "../lib/business";
import { firebase } from "../lib/firebase";
import { currentLanguage, initI18n, initialLanguage } from "../lib/i18n";
import { showPushesInForeground } from "../lib/push";
import { PushNavigation, PushProvider } from "../lib/usePush";

showPushesInForeground();

export default function RootLayout() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void initialLanguage()
      .then(initI18n)
      .finally(() => {
        setReady(true);
      });
  }, []);
  if (!ready) return <Loading />;
  return (
    <SafeAreaProvider>
      <Localized />
    </SafeAreaProvider>
  );
}

/**
 * Arabic lays the whole app out right to left through the `direction` style and the router's LocaleProvider, so a
 * language change applies at once without the app restart that I18nManager.forceRTL needs.
 */
function Localized() {
  const { t } = useTranslation();
  const direction = textDirection(currentLanguage());
  return (
    <LocaleProvider direction={direction}>
      <View style={[styles.screen, { direction }]}>
        <StatusBar style="dark" />
        {firebase ? (
          <AuthProvider>
            <BusinessProvider>
              <PushProvider>
                <Gate />
              </PushProvider>
            </BusinessProvider>
          </AuthProvider>
        ) : (
          <Centered>
            <Text style={styles.body}>{t("mobile.configMissing")}</Text>
          </Centered>
        )}
      </View>
    </LocaleProvider>
  );
}

/** Signed out → sign-in only. Signed in → the tabs, once the member belongs to a business. */
function Gate() {
  const { t } = useTranslation();
  const { state, signOut, refreshRoles } = useAuth();
  const { businessId, error } = useBusiness();
  const signedIn = state.status === "signedIn";

  if (state.status === "loading") return <Loading />;
  if (signedIn && !businessId) {
    return (
      <Centered>
        <Text style={styles.body}>{t("mobile.noBusiness")}</Text>
        <Button label={t("mobile.retry")} onPress={() => void refreshRoles()} />
        <Button label={t("mobile.settings.signOut")} variant="secondary" onPress={() => void signOut()} />
        <DeleteAccount />
      </Centered>
    );
  }
  if (signedIn && error) {
    return (
      <Centered>
        <Banner tone="error">{t("errors.generic")}</Banner>
        <Button label={t("mobile.settings.signOut")} variant="secondary" onPress={() => void signOut()} />
      </Centered>
    );
  }
  return (
    <>
      <Stack
        screenOptions={{
          headerTintColor: colors.brand,
          headerTitleStyle: { color: colors.text },
          contentStyle: { backgroundColor: colors.background },
          headerBackButtonDisplayMode: "minimal",
        }}
      >
        <Stack.Protected guard={signedIn}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="conversation/[id]" options={{ title: t("inbox.title") }} />
          <Stack.Screen name="appointment/[id]" options={{ title: t("appointment.detailsTitle") }} />
        </Stack.Protected>
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="sign-in" options={{ headerShown: false }} />
        </Stack.Protected>
      </Stack>
      {signedIn && <PushNavigation />}
    </>
  );
}
