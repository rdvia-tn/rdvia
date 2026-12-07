import { formatLocale } from "@rdvia/i18n";
import { COLLECTIONS, MAX_TEXT_LENGTH, type ConversationRecord, type MessageRecord } from "@rdvia/shared";
import { Stack, useLocalSearchParams } from "expo-router";
import { collection, doc, limitToLast, orderBy, query, type Timestamp } from "firebase/firestore";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FlatList, KeyboardAvoidingView, Platform, Text, TextInput, View } from "react-native";
import { Banner, Button, Loading, Muted, colors, styles } from "../../components/ui";
import { withBusiness } from "../../components/withBusiness";
import { describeError, run, type ShownError } from "../../lib/api";
import type { LoadedBusiness } from "../../lib/business";
import { services as firebaseServices } from "../../lib/firebase";
import { currentLanguage } from "../../lib/i18n";
import { useLiveDoc, useLiveQuery, type Doc } from "../../lib/live";
import { conversationTitle, replyState } from "../../lib/logic";
import { formatStamp, formatTime } from "../../lib/time";

const THREAD_SIZE = 100;

type Conversation = Doc<ConversationRecord<Timestamp>>;
type Message = Doc<MessageRecord<Timestamp>>;

/** One WhatsApp conversation: take over from the assistant, reply in the 24-hour window, hand back. */
export default withBusiness(ConversationScreen);

function ConversationScreen({ b }: { b: LoadedBusiness }) {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useTranslation();
  const { businessId, business } = b;
  const { db } = firebaseServices();
  const refs = useMemo(() => {
    const conv = doc(db, COLLECTIONS.businesses, businessId, COLLECTIONS.conversations, id);
    return {
      conv,
      messages: query(collection(conv, COLLECTIONS.messages), orderBy("createdAt"), limitToLast(THREAD_SIZE)),
    };
  }, [db, businessId, id]);
  const conv = useLiveDoc<ConversationRecord<Timestamp>>(refs.conv);
  const messages = useLiveQuery<MessageRecord<Timestamp>>(refs.messages);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ShownError | null>(null);
  const list = useRef<FlatList<Message>>(null);

  const unread = conv.data?.unreadCount ?? 0;
  useEffect(() => {
    if (unread > 0) void run({ type: "conversation.markRead", businessId, conversationId: id }).catch(() => undefined);
  }, [unread, businessId, id]);

  if (conv.data === undefined) return <Loading />;
  if (conv.data === null) {
    return (
      <View style={{ padding: 16 }}>
        <Banner tone="error">{t("errors.domain.not_found")}</Banner>
      </View>
    );
  }
  const c = conv.data;

  async function setMode(mode: "ai" | "human") {
    setBusy(true);
    setError(null);
    try {
      await run({ type: "conversation.setMode", businessId, conversationId: id, mode });
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={Platform.OS === "ios" ? 100 : 0}
    >
      <Stack.Screen options={{ title: conversationTitle(c) ?? t("inbox.unknownClient") }} />
      <View style={{ padding: 12, gap: 8, borderBottomWidth: 1, borderColor: colors.border }}>
        <View style={[styles.row, { justifyContent: "space-between" }]}>
          <Muted>{t(c.mode === "ai" ? "inbox.modeAi" : "inbox.modeHuman")}</Muted>
          <Button
            label={t(c.mode === "ai" ? "inbox.takeOver" : "inbox.handBack")}
            variant={c.mode === "ai" ? "primary" : "secondary"}
            disabled={busy}
            onPress={() => void setMode(c.mode === "ai" ? "human" : "ai")}
          />
        </View>
        {c.needsAttention && (
          <Banner>
            {t("inbox.needsAttention")}
            {c.handoffReason ? ` · ${t(`inbox.reasons.${c.handoffReason}`)}` : ""}
          </Banner>
        )}
        {error && (
          <Banner tone="error">
            {t(error.key)}
            {error.ref ? `\n${t("errors.reference", { ref: error.ref })}` : ""}
          </Banner>
        )}
      </View>
      {messages.data === undefined ? (
        <Loading />
      ) : (
        <FlatList
          ref={list}
          data={messages.data}
          keyExtractor={(m) => m.id}
          contentContainerStyle={{ padding: 12, gap: 8 }}
          ListEmptyComponent={<Muted>{t("inbox.noMessages")}</Muted>}
          onContentSizeChange={() => {
            list.current?.scrollToEnd({ animated: false });
          }}
          renderItem={({ item }) => <Bubble message={item} zone={business.timezone} />}
        />
      )}
      <ReplyBox conversation={c} businessId={businessId} zone={business.timezone} />
    </KeyboardAvoidingView>
  );
}

function Bubble({ message: m, zone }: { message: Message; zone: string }) {
  const { t } = useTranslation();
  const locale = formatLocale(currentLanguage());
  const inbound = m.direction === "in";
  const text =
    m.kind === "unsupported"
      ? t("inbox.unsupported", { type: m.providerType ?? "?" })
      : m.kind === "template"
        ? `[${m.template?.name ?? ""}]`
        : (m.text ?? "");
  return (
    <View
      style={{
        alignSelf: inbound ? "flex-start" : "flex-end",
        maxWidth: "85%",
        borderRadius: 12,
        padding: 10,
        gap: 2,
        backgroundColor: inbound ? colors.surface : m.sender.type === "ai" ? colors.brandSoft : "#ecfdf5",
        borderWidth: 1,
        borderColor: m.status === "failed" ? "#fca5a5" : colors.border,
      }}
    >
      <Text style={[styles.muted, { fontSize: 12, fontWeight: "600" }]}>
        {t(`inbox.senders.${m.sender.type}`)}
        {m.kind === "voice" ? ` · ${t("inbox.voiceMessage")}` : ""}
      </Text>
      {/* Client text can be in any language: the platform picks its direction from the first strong character. */}
      <Text style={[styles.body, m.kind === "unsupported" && { fontStyle: "italic" }]}>{text}</Text>
      <Text style={[styles.muted, { fontSize: 11, textAlign: "right" }]}>
        {formatStamp(m.createdAt.toMillis(), zone, locale)}
        {inbound ? "" : ` · ${t(`inbox.messageStatus.${m.status}`)}`}
      </Text>
    </View>
  );
}

function ReplyBox({
  conversation,
  businessId,
  zone,
}: {
  conversation: Conversation;
  businessId: string;
  zone: string;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ShownError | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 60_000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  const state = replyState(conversation, now);
  const locale = formatLocale(currentLanguage());

  async function send() {
    const body = text.trim();
    if (!body) return;
    setBusy(true);
    setError(null);
    try {
      await run({ type: "conversation.reply", businessId, conversationId: conversation.id, text: body });
      setText("");
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View
      style={{ padding: 12, gap: 8, borderTopWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}
    >
      {state.kind === "noRecipient" && <Muted>{t("errors.domain.no_recipient")}</Muted>}
      {state.kind === "closed" && <Muted>{t("inbox.windowClosed")}</Muted>}
      {state.kind === "open" && (
        <>
          <Muted>{t("inbox.windowOpen", { time: formatTime(state.closesAt, zone, locale) })}</Muted>
          {error && <Banner tone="error">{t(error.key)}</Banner>}
          <View style={styles.row}>
            <TextInput
              accessibilityLabel={t("inbox.reply")}
              placeholder={t("inbox.replyPlaceholder")}
              placeholderTextColor={colors.muted}
              style={[styles.input, { flex: 1, maxHeight: 120 }]}
              value={text}
              onChangeText={setText}
              multiline
              maxLength={MAX_TEXT_LENGTH}
            />
            <Button
              label={busy ? t("inbox.sending") : t("inbox.send")}
              disabled={busy || !text.trim()}
              onPress={() => void send()}
            />
          </View>
        </>
      )}
    </View>
  );
}
