import { formatLocale } from "@rdvia/i18n";
import { COLLECTIONS, type AppointmentRecord } from "@rdvia/shared";
import { useRouter } from "expo-router";
import { collection, orderBy, query, Timestamp, where } from "firebase/firestore";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { FlatList, Text, View } from "react-native";
import { AppointmentRow } from "../../components/AppointmentRow";
import { Banner, Button, Loading, Muted, styles } from "../../components/ui";
import type { LoadedBusiness } from "../../lib/business";
import { withBusiness } from "../../components/withBusiness";
import { services as firebaseServices } from "../../lib/firebase";
import { currentLanguage } from "../../lib/i18n";
import { useLiveQuery } from "../../lib/live";
import { addDays, dayRange, formatLongDate, todayIn } from "../../lib/time";

/** One day of appointments for every staff member, live. Opens on today in the business time zone. */
export default withBusiness(TodayScreen);

function TodayScreen({ b }: { b: LoadedBusiness }) {
  const { t } = useTranslation();
  const router = useRouter();
  const { businessId, business, services, staff } = b;
  const { db } = firebaseServices();
  const zone = business.timezone;
  const today = todayIn(zone);
  const [date, setDate] = useState(today);
  const locale = formatLocale(currentLanguage());

  const q = useMemo(() => {
    const { start, end } = dayRange(date, zone);
    return query(
      collection(db, COLLECTIONS.businesses, businessId, COLLECTIONS.appointments),
      where("startAt", ">=", Timestamp.fromMillis(start)),
      where("startAt", "<", Timestamp.fromMillis(end)),
      orderBy("startAt"),
    );
  }, [db, businessId, date, zone]);
  const appointments = useLiveQuery<AppointmentRecord<Timestamp>>(q);

  return (
    <View style={[styles.screen, { padding: 16, gap: 12 }]}>
      <View style={styles.row}>
        <Button
          label={t("agenda.previous")}
          variant="secondary"
          onPress={() => {
            setDate(addDays(date, -1));
          }}
        />
        <Button
          label={t("agenda.today")}
          variant={date === today ? "primary" : "secondary"}
          style={{ flex: 1 }}
          onPress={() => {
            setDate(today);
          }}
        />
        <Button
          label={t("agenda.next")}
          variant="secondary"
          onPress={() => {
            setDate(addDays(date, 1));
          }}
        />
      </View>
      <Text accessibilityRole="header" style={styles.title}>
        {formatLongDate(date, locale)}
      </Text>
      {appointments.error && <Banner tone="error">{t("errors.generic")}</Banner>}
      {appointments.data === undefined ? (
        <Loading />
      ) : (
        <FlatList
          data={appointments.data}
          keyExtractor={(a) => a.id}
          contentContainerStyle={{ gap: 8, paddingBottom: 24 }}
          ListEmptyComponent={<Muted>{t("mobile.today.empty")}</Muted>}
          renderItem={({ item }) => (
            <AppointmentRow
              appointment={item}
              services={services}
              staff={staff}
              zone={zone}
              onPress={() => {
                router.push(`/appointment/${item.id}`);
              }}
            />
          )}
        />
      )}
    </View>
  );
}
