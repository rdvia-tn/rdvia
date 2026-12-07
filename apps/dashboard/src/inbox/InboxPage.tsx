import { COLLECTIONS, MAX_TEXT_LENGTH } from "@rdvia/shared";
import { formatLocale } from "@rdvia/i18n";
import { collection, doc, limit, limitToLast, orderBy, query, where } from "firebase/firestore";
import { useEffect, useMemo, useRef, useState, type SyntheticEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import { useLoadedBusiness } from "../business/BusinessProvider";
import { Alert, Button, Card, cx, Spinner } from "../components/ui";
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
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">{t("inbox.title")}</h1>
      {!business.whatsapp && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {t("inbox.notLinked")}
        </p>
      )}
      <div className="grid gap-4 md:grid-cols-[20rem_1fr]">
        <section
          aria-label={t("inbox.list")}
          className={cx("flex flex-col gap-2", conversationId ? "hidden md:flex" : "flex")}
        >
          <div className="flex gap-1" role="group" aria-label={t("inbox.list")}>
            <Button
              variant={onlyAttention ? "ghost" : "secondary"}
              aria-pressed={!onlyAttention}
              onClick={() => {
                setOnlyAttention(false);
              }}
            >
              {t("inbox.filterAll")}
            </Button>
            <Button
              variant={onlyAttention ? "secondary" : "ghost"}
              aria-pressed={onlyAttention}
              onClick={() => {
                setOnlyAttention(true);
              }}
            >
              {t("inbox.filterAttention")}
            </Button>
          </div>
          {list.error && <Alert>{t("errors.generic")}</Alert>}
          {list.data === undefined ? (
            <Spinner />
          ) : list.data.length === 0 ? (
            <p className="text-sm text-slate-600">{t("inbox.empty")}</p>
          ) : (
            <ConversationList items={list.data} selected={conversationId ?? null} timezone={business.timezone} />
          )}
        </section>
        <section className={cx(conversationId ? "block" : "hidden md:block")}>
          {conversationId ? (
            <Thread key={conversationId} conversationId={conversationId} />
          ) : (
            <Card>
              <p className="text-sm text-slate-600">{t("inbox.select")}</p>
            </Card>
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
    <ul className="flex flex-col divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
      {items.map((c) => (
        <li key={c.id}>
          <Link
            to={`/inbox/${c.id}`}
            aria-current={c.id === selected ? "page" : undefined}
            className={cx("flex flex-col gap-1 px-3 py-2.5 hover:bg-slate-50", c.id === selected && "bg-brand-soft")}
          >
            <span className="flex items-center justify-between gap-2">
              <span className={cx("truncate text-sm", c.unreadCount > 0 ? "font-bold" : "font-medium")}>
                {conversationTitle(c) ?? t("inbox.unknownClient")}
              </span>
              <span className="shrink-0 text-xs text-slate-500">
                {formatStamp(c.lastMessageAt.toMillis(), timezone, locale)}
              </span>
            </span>
            <span className="truncate text-xs text-slate-600" dir="auto">
              {c.lastMessagePreview}
            </span>
            <span className="flex flex-wrap gap-1">
              {c.needsAttention && (
                <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900">
                  {t("inbox.needsAttention")}
                </span>
              )}
              {c.unreadCount > 0 && (
                <span className="rounded bg-brand px-1.5 py-0.5 text-xs font-medium text-white">
                  {t("inbox.unread", { count: c.unreadCount })}
                </span>
              )}
            </span>
          </Link>
        </li>
      ))}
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
    <Card className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <Button
            variant="ghost"
            className="self-start md:hidden"
            onClick={() => {
              void navigate("/inbox");
            }}
          >
            {t("inbox.back")}
          </Button>
          <h2 className="text-lg font-semibold">{conversationTitle(c) ?? t("inbox.unknownClient")}</h2>
          {c.clientPhone && (
            <span className="text-sm text-slate-600" dir="ltr">
              {c.clientPhone}
            </span>
          )}
          <span className="text-xs text-slate-600">{t(c.mode === "ai" ? "inbox.modeAi" : "inbox.modeHuman")}</span>
        </div>
        <div className="flex flex-wrap gap-2">
          {c.mode === "ai" ? (
            <Button disabled={busy} onClick={() => void setMode("human")}>
              {t("inbox.takeOver")}
            </Button>
          ) : (
            <Button disabled={busy} onClick={() => void setMode("ai")}>
              {t("inbox.handBack")}
            </Button>
          )}
        </div>
      </div>
      {c.needsAttention && (
        <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {t("inbox.needsAttention")}
          {c.handoffReason ? ` · ${t(`inbox.reasons.${c.handoffReason}`)}` : ""}
        </p>
      )}
      {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}
      {calls.data && calls.data.length > 0 && <CallList calls={calls.data} timezone={business.timezone} />}
      <ol className="flex max-h-[60vh] flex-col gap-2 overflow-y-auto rounded-lg bg-slate-50 p-3" aria-live="polite">
        {messages.data === undefined && <Spinner />}
        {messages.data?.length === 0 && <li className="text-sm text-slate-600">{t("inbox.noMessages")}</li>}
        {messages.data?.map((m) => (
          <MessageBubble key={m.id} message={m} timezone={business.timezone} locale={locale} />
        ))}
        <div ref={endRef} />
      </ol>
      <ReplyBox conversation={c} />
    </Card>
  );
}

function CallList({ calls, timezone }: { calls: Call[]; timezone: string }) {
  const { t } = useTranslation();
  const locale = formatLocale(currentLanguage());
  return (
    <section aria-label={t("inbox.calls.title")} className="flex flex-col gap-1">
      <h3 className="text-sm font-semibold">{t("inbox.calls.title")}</h3>
      <ul className="flex flex-col divide-y divide-slate-200 rounded-lg border border-slate-200">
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
          <span className="text-slate-600"> · {details.join(" · ")}</span>
        </span>
        {role === "owner" && call.recordingPath && url === null && (
          <Button variant="ghost" disabled={busy} onClick={() => void play()}>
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
    <li className={cx("flex", inbound ? "justify-start" : "justify-end")}>
      <div
        className={cx(
          "max-w-[85%] rounded-xl px-3 py-2 text-sm shadow-xs",
          inbound ? "bg-white" : m.sender.type === "ai" ? "bg-brand-soft" : "bg-emerald-50",
          m.status === "failed" && "border border-red-300",
        )}
      >
        <p className="text-xs font-medium text-slate-600">
          {t(`inbox.senders.${m.sender.type}`)}
          {m.kind === "voice" && ` · ${t("inbox.voiceMessage")}`}
        </p>
        <p className={cx("break-words whitespace-pre-wrap", m.kind === "unsupported" && "italic")} dir="auto">
          {text}
        </p>
        <p className="mt-1 text-end text-xs text-slate-500">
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

  if (state.kind === "noRecipient") return <p className="text-sm text-slate-600">{t("errors.domain.no_recipient")}</p>;
  if (state.kind === "closed") return <p className="text-sm text-slate-600">{t("inbox.windowClosed")}</p>;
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
        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-brand focus:outline-2 focus:outline-brand/30"
      />
      {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-slate-600">
          {t("inbox.windowOpen", { time: formatStamp(state.closesAt, business.timezone, locale) })}
        </span>
        <Button type="submit" variant="primary" disabled={busy || !text.trim()}>
          {busy ? t("inbox.sending") : t("inbox.send")}
        </Button>
      </div>
    </form>
  );
}
