import { formatLocale } from "@rdvia/i18n";
import { COLLECTIONS, type ConversationRecord } from "@rdvia/shared";
import { useRouter } from "expo-router";
import { collection, limit, orderBy, query, where, type Timestamp } from "firebase/firestore";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, SectionList, Text, View } from "react-native";
import { Banner, Loading, Muted, colors, styles } from "../../components/ui";
import { withBusiness } from "../../components/withBusiness";
import type { LoadedBusiness } from "../../lib/business";
import { services as firebaseServices } from "../../lib/firebase";
import { currentLanguage } from "../../lib/i18n";
import { useLiveQuery, type Doc } from "../../lib/live";
import { conversationTitle } from "../../lib/logic";
import { formatStamp } from "../../lib/time";

const ATTENTION_SIZE = 50;
const RECENT_SIZE = 30;

type Conversation = Doc<ConversationRecord<Timestamp>>;

/** Conversations that need the team first (handoffs, missed calls, failed sends), then the latest ones. */
export default withBusiness(InboxScreen);

function InboxScreen({ b }: { b: LoadedBusiness }) {
  const { t } = useTranslation();
  const router = useRouter();
  const { db } = firebaseServices();
  const { businessId, business } = b;

  const queries = useMemo(() => {
    const base = collection(db, COLLECTIONS.businesses, businessId, COLLECTIONS.conversations);
    return {
      attention: query(
        base,
        where("needsAttention", "==", true),
        orderBy("lastMessageAt", "desc"),
        limit(ATTENTION_SIZE),
      ),
      recent: query(base, orderBy("lastMessageAt", "desc"), limit(RECENT_SIZE)),
    };
  }, [db, businessId]);
  const attention = useLiveQuery<ConversationRecord<Timestamp>>(queries.attention);
  const recent = useLiveQuery<ConversationRecord<Timestamp>>(queries.recent);

  if (attention.data === undefined || recent.data === undefined) return <Loading />;
  const attentionIds = new Set(attention.data.map((c) => c.id));
  const sections = [
    { key: "attention", title: t("mobile.inbox.attention"), data: attention.data },
    { key: "recent", title: t("mobile.inbox.recent"), data: recent.data.filter((c) => !attentionIds.has(c.id)) },
  ];

  return (
    <View style={styles.screen}>
      {(attention.error ?? recent.error) && (
        <View style={{ padding: 16 }}>
          <Banner tone="error">{t("errors.generic")}</Banner>
        </View>
      )}
      <SectionList
        sections={sections}
        keyExtractor={(c) => c.id}
        contentContainerStyle={{ padding: 16, gap: 8 }}
        stickySectionHeadersEnabled={false}
        renderSectionHeader={({ section }) => (
          <View style={{ paddingTop: section.key === "recent" ? 16 : 0, gap: 6 }}>
            <Text accessibilityRole="header" style={styles.label}>
              {section.title}
            </Text>
            {section.data.length === 0 && (
              <Muted>{section.key === "attention" ? t("mobile.inbox.allClear") : t("mobile.inbox.empty")}</Muted>
            )}
          </View>
        )}
        renderItem={({ item }) => (
          <ConversationRow
            conversation={item}
            zone={business.timezone}
            onPress={() => {
              router.push(`/conversation/${item.id}`);
            }}
          />
        )}
      />
    </View>
  );
}

function ConversationRow({
  conversation: c,
  zone,
  onPress,
}: {
  conversation: Conversation;
  zone: string;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const locale = formatLocale(currentLanguage());
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && { opacity: 0.7 }]}
    >
      <View style={[styles.row, { justifyContent: "space-between" }]}>
        <Text style={[styles.body, { flexShrink: 1, fontWeight: c.unreadCount > 0 ? "700" : "500" }]} numberOfLines={1}>
          {conversationTitle(c) ?? t("inbox.unknownClient")}
        </Text>
        <Text style={[styles.muted, { fontSize: 12 }]}>{formatStamp(c.lastMessageAt.toMillis(), zone, locale)}</Text>
      </View>
      <Text style={styles.muted} numberOfLines={1}>
        {c.lastMessagePreview}
      </Text>
      <View style={styles.row}>
        {c.needsAttention && (
          <View style={[styles.badge, { backgroundColor: colors.warnBg }]}>
            <Text style={{ color: colors.warnText, fontSize: 12, fontWeight: "600" }}>
              {c.handoffReason ? t(`inbox.reasons.${c.handoffReason}`) : t("inbox.needsAttention")}
            </Text>
          </View>
        )}
        {c.unreadCount > 0 && (
          <View style={[styles.badge, { backgroundColor: colors.brand }]}>
            <Text style={{ color: "#ffffff", fontSize: 12, fontWeight: "600" }}>
              {t("inbox.unread", { count: c.unreadCount })}
            </Text>
          </View>
        )}
      </View>
    </Pressable>
  );
}
