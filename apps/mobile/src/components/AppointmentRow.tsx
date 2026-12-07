import { formatLocale } from "@rdvia/i18n";
import type { AppointmentRecord, AppointmentStatus } from "@rdvia/shared";
import type { Timestamp } from "firebase/firestore";
import { useTranslation } from "react-i18next";
import { Pressable, Text, View } from "react-native";
import type { Service, Staff } from "../lib/business";
import { currentLanguage } from "../lib/i18n";
import type { Doc } from "../lib/live";
import { localized } from "../lib/logic";
import { formatTime } from "../lib/time";
import { colors, styles } from "./ui";

const STATUS_COLORS: Record<AppointmentStatus, { bg: string; fg: string }> = {
  pending_deposit: { bg: colors.warnBg, fg: colors.warnText },
  confirmed: { bg: colors.brandSoft, fg: colors.brandDark },
  cancelled: { bg: "#f1f5f9", fg: colors.muted },
  completed: { bg: "#ecfdf5", fg: "#065f46" },
  no_show: { bg: colors.errorBg, fg: colors.errorText },
};

export function AppointmentRow({
  appointment: a,
  services,
  staff,
  zone,
  onPress,
}: {
  appointment: Doc<AppointmentRecord<Timestamp>>;
  services: readonly Service[];
  staff: readonly Staff[];
  zone: string;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const lang = currentLanguage();
  const locale = formatLocale(lang);
  const service = services.find((s) => s.id === a.serviceId);
  const member = staff.find((s) => s.id === a.staffId);
  const tone = STATUS_COLORS[a.status];
  const time = `${formatTime(a.startAt.toMillis(), zone, locale)}–${formatTime(a.endAt.toMillis(), zone, locale)}`;

  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.card, a.status === "cancelled" && { opacity: 0.6 }, pressed && { opacity: 0.7 }]}
    >
      <View style={[styles.row, { justifyContent: "space-between" }]}>
        <Text style={[styles.label, { writingDirection: "ltr" }]}>{time}</Text>
        <View style={[styles.badge, { backgroundColor: tone.bg }]}>
          <Text style={{ color: tone.fg, fontSize: 12, fontWeight: "600" }}>{t(`status.${a.status}`)}</Text>
        </View>
      </View>
      <Text style={styles.body}>{a.clientName ?? t("appointment.deletedClient")}</Text>
      <Text style={styles.muted}>
        {[service ? localized(service.name, lang) : null, member?.name].filter(Boolean).join(" · ")}
      </Text>
      {a.createdBy.type === "ai" && (
        <Text style={[styles.muted, { fontSize: 12 }]}>{t("mobile.today.byAssistant")}</Text>
      )}
    </Pressable>
  );
}
