import { useState } from "react";
import { useTranslation } from "react-i18next";
import { KeyboardAvoidingView, Platform, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { LanguagePicker } from "../components/LanguagePicker";
import { Banner, Button, colors, styles } from "../components/ui";
import { authErrorKey, useAuth } from "../lib/auth";

/** Email and password, as on the dashboard. New accounts start from the dashboard or an invitation link. */
export default function SignInScreen() {
  const { t } = useTranslation();
  const { signIn } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<ReturnType<typeof authErrorKey> | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setError(null);
    setBusy(true);
    try {
      await signIn(email.trim(), password);
    } catch (err) {
      setError(authErrorKey(err));
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={{ flex: 1, justifyContent: "center", padding: 24, gap: 16 }}
      >
        <Text style={{ fontSize: 28, fontWeight: "800", color: colors.brand, textAlign: "auto" }}>{t("app.name")}</Text>
        <Text style={styles.title}>{t("auth.signInTitle")}</Text>
        <View style={{ gap: 6 }}>
          <Text style={styles.label} nativeID="email-label">
            {t("auth.email")}
          </Text>
          <TextInput
            accessibilityLabelledBy="email-label"
            accessibilityLabel={t("auth.email")}
            style={[styles.input, { writingDirection: "ltr" }]}
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            textContentType="username"
          />
        </View>
        <View style={{ gap: 6 }}>
          <Text style={styles.label} nativeID="password-label">
            {t("auth.password")}
          </Text>
          <TextInput
            accessibilityLabelledBy="password-label"
            accessibilityLabel={t("auth.password")}
            style={[styles.input, { writingDirection: "ltr" }]}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="current-password"
            textContentType="password"
            onSubmitEditing={() => void submit()}
          />
        </View>
        {error && <Banner tone="error">{t(error)}</Banner>}
        <Button label={t("auth.signIn")} disabled={busy || !email.trim() || !password} onPress={() => void submit()} />
        <LanguagePicker />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
