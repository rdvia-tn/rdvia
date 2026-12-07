import { formatLocale } from "@rdvia/i18n";
import { COLLECTIONS, type AppointmentRecord } from "@rdvia/shared";
import { useLocalSearchParams } from "expo-router";
import { doc, type Timestamp } from "firebase/firestore";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, ScrollView, Text, View } from "react-native";
import { Banner, Button, Loading, Muted, styles } from "../../components/ui";
import { describeError, run, type ShownError } from "../../lib/api";
import type { LoadedBusiness } from "../../lib/business";
import { withBusiness } from "../../components/withBusiness";
import { services as firebaseServices } from "../../lib/firebase";
import { currentLanguage } from "../../lib/i18n";
import { useLiveDoc } from "../../lib/live";
import { localized, nextStatuses, type ChosenStatus } from "../../lib/logic";
import { formatLongDate, formatTime, dateOf } from "../../lib/time";

/** One appointment and the status changes allowed from its status. Cancelling asks for confirmation. */
export default withBusiness(AppointmentScreen);

function AppointmentScreen({ b }: { b: LoadedBusiness }) {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useTranslation();
  const { businessId, business, services, staff } = b;
  const { db } = firebaseServices();
  const ref = useMemo(
    () => doc(db, COLLECTIONS.businesses, businessId, COLLECTIONS.appointments, id),
    [db, businessId, id],
  );
  const appointment = useLiveDoc<AppointmentRecord<Timestamp>>(ref);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ShownError | null>(null);

  if (appointment.data === undefined) return <Loading />;
  if (appointment.data === null) {
    return (
      <View style={{ padding: 16 }}>
        <Banner tone="error">{t("errors.domain.not_found")}</Banner>
      </View>
    );
  }
  const a = appointment.data;
  const lang = currentLanguage();
  const locale = formatLocale(lang);
  const zone = business.timezone;
  const service = services.find((s) => s.id === a.serviceId);
  const member = staff.find((s) => s.id === a.staffId);

  async function setStatus(status: ChosenStatus) {
    setBusy(true);
    setError(null);
    try {
      await run({ type: "appointment.setStatus", businessId, appointmentId: a.id, status });
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  function choose(status: ChosenStatus) {
    if (status !== "cancelled") {
      void setStatus(status);
      return;
    }
    Alert.alert(t("mobile.today.cancelTitle"), t("mobile.today.cancelBody"), [
      { text: t("mobile.today.keep"), style: "cancel" },
      { text: t("appointment.actions.cancelled"), style: "destructive", onPress: () => void setStatus(status) },
    ]);
  }

  const rows: [string, string][] = [
    [t("appointment.date"), formatLongDate(dateOf(a.startAt.toMillis(), zone), locale)],
    [
      t("appointment.time"),
      `${formatTime(a.startAt.toMillis(), zone, locale)}–${formatTime(a.endAt.toMillis(), zone, locale)}`,
    ],
    [t("appointment.client"), a.clientName ?? t("appointment.deletedClient")],
    [t("appointment.service"), service ? localized(service.name, lang) : "—"],
    [t("appointment.staff"), member?.name ?? "—"],
    [t("appointment.reason"), t(`reasons.${a.reasonCategory}`)],
    [t("appointment.channel"), t(`channels.${a.channel}`)],
    [t("appointment.status"), t(`status.${a.status}`)],
  ];

  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
      <View style={styles.card}>
        {rows.map(([label, value]) => (
          <View key={label} style={{ gap: 2, paddingVertical: 4 }}>
            <Muted>{label}</Muted>
            <Text style={styles.body}>{value}</Text>
          </View>
        ))}
        {a.createdBy.type === "ai" && <Muted>{t("mobile.today.byAssistant")}</Muted>}
      </View>
      {error && (
        <Banner tone="error">
          {t(error.key)}
          {error.ref ? `\n${t("errors.reference", { ref: error.ref })}` : ""}
        </Banner>
      )}
      {nextStatuses(a.status).map((status) => (
        <Button
          key={status}
          label={t(`appointment.actions.${status}`)}
          variant={status === "cancelled" || status === "no_show" ? "danger" : "primary"}
          disabled={busy}
          onPress={() => {
            choose(status);
          }}
        />
      ))}
    </ScrollView>
  );
}
