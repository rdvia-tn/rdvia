import { COLLECTIONS, MAX_TEXT_LENGTH } from "@rdvia/shared";
import { formatLocale } from "@rdvia/i18n";
import { collection, doc, limit, limitToLast, orderBy, query, where } from "firebase/firestore";
import { useEffect, useMemo, useRef, useState, type SyntheticEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import { useLoadedBusiness } from "../business/BusinessProvider";
import {
  AlertTriangleIcon,
  ChatIcon,
  ChevronLeftIcon,
  HeadsetIcon,
  PhoneIcon,
  SendIcon,
  SparklesIcon,
} from "../components/icons";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  cx,
  EmptyState,
  inputClass,
  PageHeader,
  Segmented,
  Spinner,
} from "../components/ui";
import { currentLanguage } from "../i18n";
import { describeError, run, type ShownError } from "../lib/api";
import { services as firebaseServices } from "../lib/firebase";
import { useLiveDoc, useLiveQuery } from "../lib/live";
import { conversationTitle, formatDuration, replyState, type Call, type Conversation, type Message } from "./logic";
import type { CallRecord, ConversationRecord, MessageRecord } from "@rdvia/shared";
import type { Timestamp } from "firebase/firestore";

const LIST_SIZE = 50;
const THREAD_SIZE = 100;
const CALLS_SIZE = 10;

function formatStamp(ms: number, zone: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone: zone,
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(ms);
}

/** Conversations from WhatsApp (left, or full width on phones) and the selected thread. */
export function InboxPage() {
  const { t } = useTranslation();
  const { conversationId } = useParams();
  const { businessId, business } = useLoadedBusiness();
  const { db } = firebaseServices();
  const [onlyAttention, setOnlyAttention] = useState(false);

  const listQuery = useMemo(() => {
    const base = collection(db, COLLECTIONS.businesses, businessId, COLLECTIONS.conversations);
    return onlyAttention
      ? query(base, where("needsAttention", "==", true), orderBy("lastMessageAt", "desc"), limit(LIST_SIZE))
      : query(base, orderBy("lastMessageAt", "desc"), limit(LIST_SIZE));
  }, [db, businessId, onlyAttention]);
  const list = useLiveQuery<ConversationRecord<Timestamp>>(listQuery);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader icon={<ChatIcon className="size-5" />} title={t("inbox.title")} description={t("inbox.intro")} />
      {!business.whatsapp && <Alert tone="warning">{t("inbox.notLinked")}</Alert>}
      <div className="grid items-start gap-4 md:grid-cols-[21rem_1fr]">
        <section
          aria-label={t("inbox.list")}
          className={cx(
            "flex-col overflow-hidden rounded-2xl border border-ink-100 bg-white shadow-card",
            conversationId ? "hidden md:flex" : "flex",
          )}
        >
          <div className="border-b border-ink-100 p-2.5">
            <Segmented
              label={t("inbox.filter")}
              value={onlyAttention ? "attention" : "all"}
              onChange={(value) => {
                setOnlyAttention(value === "attention");
              }}
              options={[
                { value: "all", label: t("inbox.filterAll") },
                { value: "attention", label: t("inbox.filterAttention") },
              ]}
            />
          </div>
          {list.error && (
            <div className="p-3">
              <Alert>{t("errors.generic")}</Alert>
            </div>
          )}
          {list.data === undefined ? (
            <Spinner />
          ) : list.data.length === 0 ? (
            <EmptyState
              compact
              icon={<ChatIcon className="size-6" />}
              title={t(onlyAttention ? "inbox.emptyAttentionTitle" : "inbox.emptyTitle")}
            >
              {t(onlyAttention ? "inbox.emptyAttention" : "inbox.empty")}
            </EmptyState>
          ) : (
            <ConversationList items={list.data} selected={conversationId ?? null} timezone={business.timezone} />
          )}
        </section>
        <section className={cx(conversationId ? "block" : "hidden md:block")}>
          {conversationId ? (
            <Thread key={conversationId} conversationId={conversationId} />
          ) : (
            <div className="rounded-2xl border border-dashed border-ink-200 bg-white/60">
              <EmptyState icon={<ChatIcon className="size-6" />} title={t("inbox.selectTitle")}>
                {t("inbox.select")}
              </EmptyState>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function ConversationList({
  items,
  selected,
  timezone,
}: {
  items: Conversation[];
  selected: string | null;
  timezone: string;
}) {
  const { t } = useTranslation();
  const locale = formatLocale(currentLanguage());
  return (
    <ul className="flex max-h-[70vh] flex-col divide-y divide-ink-100 overflow-y-auto">
      {items.map((c) => {
        const title = conversationTitle(c) ?? t("inbox.unknownClient");
        return (
          <li key={c.id}>
            <Link
              to={`/inbox/${c.id}`}
              aria-current={c.id === selected ? "page" : undefined}
              className={cx(
                "relative flex gap-3 px-3.5 py-3 transition duration-150 hover:bg-ink-50",
                "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand",
                c.id === selected && "bg-brand-50 hover:bg-brand-50",
              )}
            >
              {c.id === selected && (
                <span aria-hidden className="absolute inset-y-2 start-0 w-1 rounded-e-full bg-brand" />
              )}
              <Avatar name={title} />
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex items-center justify-between gap-2">
                  <span
                    className={cx("truncate text-sm text-ink-900", c.unreadCount > 0 ? "font-bold" : "font-medium")}
                  >
                    {title}
                  </span>
                  <span className="shrink-0 text-[11px] text-ink-400">
                    {formatStamp(c.lastMessageAt.toMillis(), timezone, locale)}
                  </span>
                </span>
                <span className="truncate text-xs text-ink-500" dir="auto">
                  {c.lastMessagePreview}
                </span>
                {(c.needsAttention || c.unreadCount > 0) && (
                  <span className="flex flex-wrap gap-1">
                    {c.needsAttention && (
                      <Badge tone="warning" dot>
                        {t("inbox.needsAttention")}
                      </Badge>
                    )}
                    {c.unreadCount > 0 && <Badge tone="brand">{t("inbox.unread", { count: c.unreadCount })}</Badge>}
                  </span>
                )}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function Thread({ conversationId }: { conversationId: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { businessId, business } = useLoadedBusiness();
  const { db } = firebaseServices();
  const locale = formatLocale(currentLanguage());
  const refs = useMemo(() => {
    const conv = doc(db, COLLECTIONS.businesses, businessId, COLLECTIONS.conversations, conversationId);
    return {
      conv,
      messages: query(collection(conv, COLLECTIONS.messages), orderBy("createdAt"), limitToLast(THREAD_SIZE)),
      calls: query(
        collection(db, COLLECTIONS.businesses, businessId, COLLECTIONS.calls),
        where("conversationId", "==", conversationId),
        orderBy("startedAt", "desc"),
        limit(CALLS_SIZE),
      ),
    };
  }, [db, businessId, conversationId]);
  const conv = useLiveDoc<ConversationRecord<Timestamp>>(refs.conv);
  const messages = useLiveQuery<MessageRecord<Timestamp>>(refs.messages);
  const calls = useLiveQuery<CallRecord<Timestamp>>(refs.calls);
  const [error, setError] = useState<ShownError | null>(null);
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  const unread = conv.data?.unreadCount ?? 0;
  useEffect(() => {
    if (unread > 0) void run({ type: "conversation.markRead", businessId, conversationId }).catch(() => undefined);
  }, [unread, businessId, conversationId]);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages.data?.length]);

  if (conv.data === undefined) return <Spinner />;
  if (conv.data === null) return <Alert>{t("errors.domain.not_found")}</Alert>;
  const c = conv.data;
  const title = conversationTitle(c) ?? t("inbox.unknownClient");

  async function setMode(mode: "ai" | "human") {
    setBusy(true);
    setError(null);
    try {
      await run({ type: "conversation.setMode", businessId, conversationId, mode });
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col overflow-hidden rounded-2xl border border-ink-100 bg-white shadow-card">
      <div className="flex flex-col gap-3 border-b border-ink-100 p-4">
        <Button
          variant="ghost"
          size="sm"
          className="-ms-2 self-start md:hidden"
          icon={<ChevronLeftIcon className="size-4 rtl:-scale-x-100" />}
          onClick={() => {
            void navigate("/inbox");
          }}
        >
          {t("inbox.back")}
        </Button>
        <div className="flex flex-wrap items-center gap-3">
          <Avatar name={title} size="lg" />
          <div className="me-auto flex min-w-0 flex-col gap-1">
            <h2 className="truncate text-lg font-semibold text-ink-900">{title}</h2>
            {c.clientPhone && (
              <span className="text-sm text-ink-500" dir="ltr">
                {c.clientPhone}
              </span>
            )}
            <span
              className={cx(
                "inline-flex items-center gap-1.5 self-start rounded-full px-2 py-0.5 text-xs font-medium ring-1",
                "ring-inset",
                c.mode === "ai"
                  ? "bg-brand-50 text-brand-700 ring-brand-200"
                  : "bg-indigo-50 text-indigo-800 ring-indigo-200",
              )}
            >
              {c.mode === "ai" ? <SparklesIcon className="size-3.5" /> : <HeadsetIcon className="size-3.5" />}
              {t(c.mode === "ai" ? "inbox.modeAi" : "inbox.modeHuman")}
            </span>
          </div>
          {c.mode === "ai" ? (
            <Button disabled={busy} icon={<HeadsetIcon className="size-4" />} onClick={() => void setMode("human")}>
              {t("inbox.takeOver")}
            </Button>
          ) : (
            <Button disabled={busy} icon={<SparklesIcon className="size-4" />} onClick={() => void setMode("ai")}>
              {t("inbox.handBack")}
            </Button>
          )}
        </div>
        {c.needsAttention && (
          <p
            role="status"
            className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"
          >
            <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" />
            <span className="font-medium">
              {t("inbox.needsAttention")}
              {c.handoffReason ? ` · ${t(`inbox.reasons.${c.handoffReason}`)}` : ""}
            </span>
          </p>
        )}
        {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}
        {calls.data && calls.data.length > 0 && <CallList calls={calls.data} timezone={business.timezone} />}
      </div>
      <ol
        className="texture-chat flex max-h-[56vh] min-h-48 flex-col gap-2.5 overflow-y-auto bg-ink-50 p-4"
        aria-live="polite"
      >
        {messages.data === undefined && <Spinner />}
        {messages.data?.length === 0 && <li className="m-auto text-sm text-ink-500">{t("inbox.noMessages")}</li>}
        {messages.data?.map((m) => (
          <MessageBubble key={m.id} message={m} timezone={business.timezone} locale={locale} />
        ))}
        <div ref={endRef} />
      </ol>
      <div className="border-t border-ink-100 p-3">
        <ReplyBox conversation={c} />
      </div>
    </div>
  );
}

function CallList({ calls, timezone }: { calls: Call[]; timezone: string }) {
  const { t } = useTranslation();
  const locale = formatLocale(currentLanguage());
  return (
    <section aria-label={t("inbox.calls.title")} className="flex flex-col gap-1.5">
      <h3 className="flex items-center gap-1.5 text-sm font-semibold text-ink-700">
        <PhoneIcon className="size-4 text-ink-400" />
        {t("inbox.calls.title")}
      </h3>
      <ul className="flex flex-col divide-y divide-ink-100 rounded-xl border border-ink-100 bg-ink-50/60">
        {calls.map((call) => (
          <CallRow key={call.id} call={call} timezone={timezone} locale={locale} />
        ))}
      </ul>
    </section>
  );
}

function CallRow({ call, timezone, locale }: { call: Call; timezone: string; locale: string }) {
  const { t } = useTranslation();
  const { businessId, role } = useLoadedBusiness();
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ShownError | null>(null);

  async function play() {
    setBusy(true);
    setError(null);
    try {
      const res = await run({ type: "call.recordingUrl", businessId, callId: call.id });
      setUrl(res.url);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  const details = [
    t(`inbox.calls.status.${call.status}`) +
      (call.status === "rejected" && call.rejectReason
        ? ` (${t(`inbox.calls.rejectReasons.${call.rejectReason}`)})`
        : ""),
    call.durationSec !== null ? t("inbox.calls.duration", { value: formatDuration(call.durationSec) }) : null,
    call.turns > 0 ? t("inbox.calls.turns", { count: call.turns }) : null,
  ].filter((d): d is string => d !== null);

  return (
    <li className="flex flex-col gap-2 px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          <span className="font-medium">
            {t("inbox.calls.at", { time: formatStamp(call.startedAt.toMillis(), timezone, locale) })}
          </span>
          <span className="text-ink-500"> · {details.join(" · ")}</span>
        </span>
        {role === "owner" && call.recordingPath && url === null && (
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => void play()}>
            {busy ? t("inbox.calls.loading") : t("inbox.calls.play")}
          </Button>
        )}
      </div>
      {url && <audio controls autoPlay src={url} className="w-full" aria-label={t("inbox.calls.play")} />}
      {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}
    </li>
  );
}

function MessageBubble({ message: m, timezone, locale }: { message: Message; timezone: string; locale: string }) {
  const { t } = useTranslation();
  const inbound = m.direction === "in";
  const text =
    m.kind === "unsupported"
      ? t("inbox.unsupported", { type: m.providerType ?? "?" })
      : m.kind === "template"
        ? `[${m.template?.name ?? ""}]`
        : (m.text ?? "");
  return (
    <li className={cx("flex motion-safe:animate-fade-in", inbound ? "justify-start" : "justify-end")}>
      <div
        className={cx(
          "max-w-[85%] rounded-2xl px-3.5 py-2 text-sm shadow-xs",
          inbound
            ? "rounded-ss-md bg-white text-ink-900 ring-1 ring-ink-100"
            : m.sender.type === "ai"
              ? "rounded-se-md bg-brand-100 text-brand-900"
              : "rounded-se-md bg-indigo-100 text-indigo-950",
          m.status === "failed" && "ring-2 ring-red-400",
        )}
      >
        <p className="flex items-center gap-1 text-[11px] font-semibold tracking-wide uppercase opacity-70">
          {m.sender.type === "ai" && <SparklesIcon className="size-3" />}
          {t(`inbox.senders.${m.sender.type}`)}
          {m.kind === "voice" && ` · ${t("inbox.voiceMessage")}`}
        </p>
        <p className={cx("break-words whitespace-pre-wrap", m.kind === "unsupported" && "italic")} dir="auto">
          {text}
        </p>
        <p
          className={cx(
            "mt-1 text-end text-[11px]",
            m.status === "failed" ? "font-semibold text-red-700" : "opacity-70",
          )}
        >
          {formatStamp(m.createdAt.toMillis(), timezone, locale)}
          {!inbound && ` · ${t(`inbox.messageStatus.${m.status}`)}`}
        </p>
      </div>
    </li>
  );
}

function ReplyBox({ conversation }: { conversation: Conversation }) {
  const { t } = useTranslation();
  const { businessId, business } = useLoadedBusiness();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ShownError | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => {
      setNow(Date.now());
    }, 60_000);
    return () => {
      clearInterval(id);
    };
  }, []);
  const state = replyState(conversation, now);
  const locale = formatLocale(currentLanguage());

  async function send(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await run({ type: "conversation.reply", businessId, conversationId: conversation.id, text: text.trim() });
      setText("");
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  if (state.kind === "noRecipient") return <Alert tone="info">{t("errors.domain.no_recipient")}</Alert>;
  if (state.kind === "closed") return <Alert tone="info">{t("inbox.windowClosed")}</Alert>;
  return (
    <form className="flex flex-col gap-2" onSubmit={(e) => void send(e)}>
      <label htmlFor="reply" className="sr-only">
        {t("inbox.reply")}
      </label>
      <textarea
        id="reply"
        dir="auto"
        rows={3}
        maxLength={MAX_TEXT_LENGTH}
        placeholder={t("inbox.replyPlaceholder")}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
        }}
        className={cx(inputClass(), "resize-y")}
      />
      {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-ink-500">
          {t("inbox.windowOpen", { time: formatStamp(state.closesAt, business.timezone, locale) })}
        </span>
        <Button
          type="submit"
          variant="primary"
          disabled={busy || !text.trim()}
          icon={<SendIcon className="size-4 rtl:-scale-x-100" />}
        >
          {busy ? t("inbox.sending") : t("inbox.send")}
        </Button>
      </div>
    </form>
  );
}
