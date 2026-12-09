import {
  COLLECTIONS,
  effectivePrefs,
  type BusinessRecord,
  type MemberRecord,
  type NotificationPrefs,
} from "@rdvia/shared";
import Constants from "expo-constants";
import { doc, type Timestamp } from "firebase/firestore";
import { useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, ScrollView, Switch, Text, View } from "react-native";
import { DeleteAccount } from "../../components/DeleteAccount";
import { LanguagePicker } from "../../components/LanguagePicker";
import { Banner, Button, Muted, colors, styles } from "../../components/ui";
import { withBusiness } from "../../components/withBusiness";
import { describeError, run, type ShownError } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import type { LoadedBusiness } from "../../lib/business";
import { services as firebaseServices } from "../../lib/firebase";
import { useLiveDoc } from "../../lib/live";
import { usePushStatus } from "../../lib/usePush";

/** Business switch, language, push preferences for this business, sign-out. */
export default withBusiness(SettingsScreen);

function SettingsScreen({ b }: { b: LoadedBusiness }) {
  const { t } = useTranslation();
  const { state, signOut } = useAuth();
  const { businessId, business, businessIds, selectBusiness } = b;
  const { db } = firebaseServices();
  const uid = state.status === "signedIn" ? state.user.uid : null;
  const email = state.status === "signedIn" ? (state.user.email ?? "") : "";
  const memberRef = useMemo(
    () => (uid ? doc(db, COLLECTIONS.businesses, businessId, COLLECTIONS.members, uid) : null),
    [db, businessId, uid],
  );
  const member = useLiveDoc<MemberRecord<Timestamp>>(memberRef);
  const push = usePushStatus();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ShownError | null>(null);
  const prefs = effectivePrefs(member.data?.notifications);

  async function save(next: NotificationPrefs) {
    setBusy(true);
    setError(null);
    try {
      await run({ type: "member.setNotifications", businessId, notifications: next });
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 20 }}>
      <Section title={t("mobile.settings.business")}>
        {businessIds.length > 1 ? (
          businessIds.map((id) => (
            <Pressable
              key={id}
              accessibilityRole="radio"
              accessibilityState={{ checked: id === businessId }}
              onPress={() => {
                selectBusiness(id);
              }}
              style={[styles.card, id === businessId && { borderColor: colors.brand }]}
            >
              <BusinessName id={id} />
            </Pressable>
          ))
        ) : (
          <Text style={styles.body}>{business.name}</Text>
        )}
      </Section>

      <Section title={t("mobile.settings.language")}>
        <LanguagePicker />
      </Section>

      <Section title={t("mobile.settings.notifications")}>
        {push.status === "denied" && <Banner>{t("mobile.settings.pushDenied")}</Banner>}
        {push.status === "unavailable" && <Banner>{t("mobile.settings.pushUnavailable")}</Banner>}
        {push.status === "failed" && (
          <>
            <Banner tone="error">{t("errors.network")}</Banner>
            <Button label={t("mobile.retry")} variant="secondary" onPress={push.retry} />
          </>
        )}
        <Toggle
          label={t("mobile.settings.attention")}
          hint={t("mobile.settings.attentionHint")}
          value={prefs.attention}
          disabled={busy || member.data === undefined}
          onChange={(attention) => void save({ ...prefs, attention })}
        />
        <Toggle
          label={t("mobile.settings.bookings")}
          value={prefs.bookings}
          disabled={busy || member.data === undefined}
          onChange={(bookings) => void save({ ...prefs, bookings })}
        />
        {error && <Banner tone="error">{t(error.key)}</Banner>}
      </Section>

      <Section>
        <Muted>{t("mobile.settings.signedInAs", { email })}</Muted>
        <Button label={t("mobile.settings.signOut")} variant="secondary" onPress={() => void signOut()} />
        <Muted>{`Rdvia ${Constants.expoConfig?.version ?? ""}`}</Muted>
      </Section>

      <Section title={t("mobile.settings.deleteAccount")}>
        <DeleteAccount />
      </Section>
    </ScrollView>
  );
}

function Section({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <View style={{ gap: 8 }}>
      {title ? (
        <Text accessibilityRole="header" style={styles.label}>
          {title}
        </Text>
      ) : null}
      {children}
    </View>
  );
}

function Toggle({
  label,
  hint,
  value,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  value: boolean;
  disabled: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <View style={[styles.card, styles.row, { justifyContent: "space-between" }]}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.body}>{label}</Text>
        {hint ? <Muted>{hint}</Muted> : null}
      </View>
      <Switch
        accessibilityLabel={label}
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        trackColor={{ true: colors.brand, false: colors.border }}
      />
    </View>
  );
}

/** Name of another business of the member (they can read every business they belong to). */
function BusinessName({ id }: { id: string }) {
  const { db } = firebaseServices();
  const ref = useMemo(() => doc(db, COLLECTIONS.businesses, id), [db, id]);
  const business = useLiveDoc<BusinessRecord<Timestamp>>(ref);
  return <Text style={styles.body}>{business.data?.name ?? "…"}</Text>;
}
