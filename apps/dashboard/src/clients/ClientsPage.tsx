import { COLLECTIONS, type AppointmentRecord, type ClientRecord } from "@rdvia/shared";
import { collection, limit, orderBy, query, Timestamp, where } from "firebase/firestore";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { useLoadedBusiness } from "../business/BusinessProvider";
import { ClientsIcon } from "../components/icons";
import { Alert, Button, Card, EmptyState, Modal, PageHeader, Spinner, TextField } from "../components/ui";
import { describeError, run, type ShownError } from "../lib/api";
import { services as firebaseServices } from "../lib/firebase";
import { useLiveQuery, type Doc } from "../lib/live";
import { exportFileName, exportJson, hasActiveAppointment, matchesSearch } from "./logic";

type Client = Doc<ClientRecord<Timestamp>>;

type Notice = { kind: "exported" } | { kind: "deleted"; appointments: number; conversations: number };

/** Clients listed at first, and added by each "Show more": the page never listens to the whole collection. */
const PAGE_SIZE = 50;

/** Save text as a file through a temporary link (no server round trip: the export is already in memory). */
function download(fileName: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}

/**
 * Owner page: answer a client's data request without a developer. Export everything stored about a client
 * (`client.export`, saved as JSON) or delete them (`client.delete`, after a confirmation). The route is owner-only and
 * the server refuses staff too. The list is live but bounded (50 clients, "Show more" adds 50) and the search filters
 * the clients shown.
 */
export function ClientsPage() {
  const { t } = useTranslation();
  const { businessId } = useLoadedBusiness();
  const { db } = firebaseServices();
  const [pageCount, setPageCount] = useState(1);
  const wanted = pageCount * PAGE_SIZE;
  // One more than shown tells whether there is more to show.
  const clientsQuery = useMemo(
    () =>
      query(
        collection(db, COLLECTIONS.businesses, businessId, COLLECTIONS.clients),
        orderBy("name"),
        limit(wanted + 1),
      ),
    [db, businessId, wanted],
  );
  const clients = useLiveQuery<ClientRecord<Timestamp>>(clientsQuery);
  // A bigger query restarts the listener and its data is `undefined` for a moment: keep showing the clients we have
  // (and the search field with its focus) while the next page arrives. The kept data remembers the page size it was
  // asked with, so it keeps showing the same rows and the "Show more" button.
  const [kept, setKept] = useState<{ data: Client[]; wanted: number } | undefined>(undefined);
  if (clients.data && clients.data !== kept?.data) setKept({ data: clients.data, wanted }); // adjusting state while rendering, as React advises
  const current = kept; // up to date as soon as the snapshot arrives (the line above re-renders at once)
  const loadingMore = clients.data === undefined && kept !== undefined;
  const hasMore = current ? current.data.length > current.wanted : false;
  const rows = useMemo(() => current?.data.slice(0, current.wanted), [current]);

  const [search, setSearch] = useState("");
  const shown = useMemo(() => (rows ?? []).filter((c) => matchesSearch(c, search)), [rows, search]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<ShownError | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [toDelete, setToDelete] = useState<Client | null>(null);

  // After a deletion the row (and its button, where focus was) is gone: the confirmation takes the focus, so it is
  // read out and the keyboard stays on the page.
  const noticeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (notice?.kind === "deleted") noticeRef.current?.focus();
  }, [notice]);

  async function exportClient(client: Client) {
    setBusyId(client.id);
    setError(null);
    setNotice(null);
    try {
      const data = await run({ type: "client.export", businessId, clientId: client.id });
      download(exportFileName(client.id, new Date()), exportJson(data));
      setNotice({ kind: "exported" });
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <PageHeader title={t("clients.title")} description={t("clients.intro")} />
      {clients.error && <Alert>{t("clients.loadError")}</Alert>}
      {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}
      {notice && (
        <div ref={noticeRef} tabIndex={-1} className="outline-none">
          <Alert tone="success">
            {notice.kind === "exported"
              ? t("clients.exportDone")
              : t("clients.deleted", { appointments: notice.appointments, conversations: notice.conversations })}
          </Alert>
        </div>
      )}
      <Card>
        {rows === undefined ? (
          clients.error ? null : (
            <Spinner />
          )
        ) : rows.length === 0 ? (
          <EmptyState compact icon={<ClientsIcon className="size-6" />} title={t("clients.emptyTitle")}>
            {t("clients.empty")}
          </EmptyState>
        ) : (
          <div className="flex flex-col gap-4">
            <TextField
              label={t("clients.searchLabel")}
              type="search"
              autoComplete="off"
              hint={search.trim() && hasMore ? t("clients.partialSearch", { count: rows.length }) : undefined}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
              }}
            />
            {shown.length === 0 ? (
              <p className="text-sm text-ink-500">{t("clients.noResults")}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-ink-100">
                {shown.map((client) => (
                  <li key={client.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-ink-900">{client.name || t("clients.noName")}</p>
                      <p className="text-sm text-ink-500">
                        <span>{t("clients.phone")}: </span>
                        <bdi dir="ltr">{client.phone}</bdi>
                        <span> · {t(`languages.${client.preferredLanguage}`)}</span>
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        onClick={() => void exportClient(client)}
                        disabled={busyId !== null}
                        aria-label={`${t("clients.export")}: ${client.name || t("clients.noName")}`}
                      >
                        {busyId === client.id ? t("clients.exporting") : t("clients.export")}
                      </Button>
                      <Button
                        variant="danger"
                        onClick={() => {
                          setError(null);
                          setNotice(null);
                          setToDelete(client);
                        }}
                        disabled={busyId !== null}
                        aria-label={`${t("clients.delete")}: ${client.name || t("clients.noName")}`}
                      >
                        {t("clients.delete")}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {hasMore && (
              <div>
                <Button
                  onClick={() => {
                    setPageCount((n) => n + 1);
                  }}
                  disabled={loadingMore}
                >
                  {loadingMore ? t("clients.loadingMore") : t("clients.showMore")}
                </Button>
              </div>
            )}
          </div>
        )}
      </Card>
      {toDelete && (
        <DeleteClientDialog
          businessId={businessId}
          client={toDelete}
          onClose={() => {
            setToDelete(null);
          }}
          onDeleted={(appointments, conversations) => {
            setToDelete(null);
            setNotice({ kind: "deleted", appointments, conversations });
          }}
        />
      )}
    </div>
  );
}

function DeleteClientDialog({
  businessId,
  client,
  onClose,
  onDeleted,
}: {
  businessId: string;
  client: Client;
  onClose: () => void;
  onDeleted: (appointments: number, conversations: number) => void;
}) {
  const { t } = useTranslation();
  const { db } = firebaseServices();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ShownError | null>(null);
  const introId = useId();

  // The appointments still to come: deleting the client leaves them in the agenda without a name, so the owner is told
  // first. The answer is awaited before the delete button works, so the warning cannot be missed.
  const upcomingQuery = useMemo(
    () =>
      query(
        collection(db, COLLECTIONS.businesses, businessId, COLLECTIONS.appointments),
        where("clientId", "==", client.id),
        where("startAt", ">=", Timestamp.now()),
        orderBy("startAt"),
        limit(50),
      ),
    [db, businessId, client.id],
  );
  const upcoming = useLiveQuery<AppointmentRecord<Timestamp>>(upcomingQuery);
  const checking = upcoming.data === undefined;

  async function confirmDelete() {
    setBusy(true);
    setError(null);
    try {
      const result = await run({ type: "client.delete", businessId, clientId: client.id });
      onDeleted(result.appointmentsAnonymised, result.conversationsDeleted);
    } catch (err) {
      setError(describeError(err));
      setBusy(false);
    }
  }

  return (
    <Modal title={t("clients.deleteTitle")} onClose={onClose} describedBy={introId} locked={busy}>
      <div className="flex flex-col gap-3">
        {error && (
          <Alert reference={error.ref}>
            {error.key === "errors.domain.recording_unavailable" ? t("clients.recordingUnavailable") : t(error.key)}
          </Alert>
        )}
        {upcoming.data && hasActiveAppointment(upcoming.data) && (
          <Alert tone="warning">{t("clients.deleteUpcoming")}</Alert>
        )}
        <p id={introId} className="text-sm">
          {/* The name and the phone keep their own direction: inside Arabic text a "+216 …" number would be scrambled. */}
          <Trans
            i18nKey="clients.deleteIntro"
            values={{ name: client.name || t("clients.noName"), phone: client.phone }}
            components={{ name: <bdi />, phone: <bdi dir="ltr" /> }}
          />
        </p>
        <p className="text-xs text-ink-500">{t("clients.deleteBackupNote")}</p>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button variant="danger" onClick={() => void confirmDelete()} disabled={busy || checking}>
            {busy ? t("clients.deleting") : t("clients.deleteConfirm")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
