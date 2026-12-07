import { Tabs } from "expo-router/tabs";
import { useTranslation } from "react-i18next";
import { colors } from "../../components/ui";

/** Today, Inbox, Settings. Labels only: no icon font in the bundle. */
export default function TabsLayout() {
  const { t } = useTranslation();
  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: colors.brand,
        tabBarInactiveTintColor: colors.muted,
        tabBarIconStyle: { display: "none" },
        tabBarLabelStyle: { fontSize: 15, fontWeight: "600" },
        headerTitleStyle: { color: colors.text },
        sceneStyle: { backgroundColor: colors.background },
      }}
    >
      <Tabs.Screen name="index" options={{ title: t("mobile.tabs.today") }} />
      <Tabs.Screen name="inbox" options={{ title: t("mobile.tabs.inbox") }} />
      <Tabs.Screen name="settings" options={{ title: t("mobile.tabs.settings") }} />
    </Tabs>
  );
}
