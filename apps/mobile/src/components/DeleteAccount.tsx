import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Text, TextInput, View } from "react-native";
import { describeError } from "../lib/api";
import { authErrorKey, useAuth } from "../lib/auth";
import { Banner, Button, Muted, styles } from "./ui";

/** Self-service account deletion (App Store guideline 5.1.1(v); ADR-0014). Owners transfer or delete their business first. */
export function DeleteAccount() {
  const { t } = useTranslation();
  const { deleteAccount } = useAuth();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await deleteAccount(password);
    } catch (err) {
      const auth = authErrorKey(err);
      setError(auth === "errors.generic" ? t(describeError(err).key) : t(auth));
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: 8, alignSelf: "stretch" }}>
      <Muted>{t("mobile.settings.deleteAccountIntro")}</Muted>
      {open ? (
        <View style={{ gap: 8 }}>
          <Text style={styles.body} nativeID="delete-password-label">
            {t("mobile.settings.deleteAccountConfirm")}
          </Text>
          <TextInput
            accessibilityLabelledBy="delete-password-label"
            accessibilityLabel={t("mobile.settings.password")}
            placeholder={t("mobile.settings.password")}
            style={[styles.input, { writingDirection: "ltr" }]}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="current-password"
            textContentType="password"
          />
          {error && <Banner tone="error">{error}</Banner>}
          <Button
            label={t("mobile.settings.confirmDelete")}
            variant="danger"
            disabled={busy || !password}
            onPress={() => {
              Alert.alert(t("mobile.settings.deleteAccount"), t("account.deleteAccountConfirm"), [
                { text: t("mobile.settings.cancel"), style: "cancel" },
                { text: t("mobile.settings.confirmDelete"), style: "destructive", onPress: () => void confirm() },
              ]);
            }}
          />
          <Button
            label={t("mobile.settings.cancel")}
            variant="secondary"
            onPress={() => {
              setOpen(false);
              setPassword("");
              setError(null);
            }}
          />
        </View>
      ) : (
        <Button
          label={t("mobile.settings.deleteAccount")}
          variant="danger"
          onPress={() => {
            setOpen(true);
          }}
        />
      )}
    </View>
  );
}
