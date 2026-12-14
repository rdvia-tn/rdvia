import { COLLECTIONS, type ClientRecord } from "@rdvia/shared";
import { collection, orderBy, query, type Timestamp } from "firebase/firestore";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLoadedBusiness } from "../business/BusinessProvider";
import { Alert, Button, Card, Modal, Spinner, TextField } from "../components/ui";
import { describeError, run, type ShownError } from "../lib/api";
import { services as firebaseServices } from "../lib/firebase";
import { useLiveQuery, type Doc } from "../lib/live";
import { exportFileName, exportJson, matchesSearch } from "./logic";

type Client = Doc<ClientRecord<Timestamp>>;

type Notice = { kind: "exported" } | { kind: "deleted"; appointments: number; conversations: number };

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
 * the server refuses staff too.
 */
export function ClientsPage() {
  const { t } = useTranslation();
  const { businessId } = useLoadedBusiness();
  const { db } = firebaseServices();
  const clientsQuery = useMemo(
    () => query(collection(db, COLLECTIONS.businesses, businessId, COLLECTIONS.clients), orderBy("name")),
    [db, businessId],
  );
  const clients = useLiveQuery<ClientRecord<Timestamp>>(clientsQuery);
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<ShownError | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [toDelete, setToDelete] = useState<Client | null>(null);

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

  const shown = (clients.data ?? []).filter((c) => matchesSearch(c, search));

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <h1 className="text-2xl font-semibold">{t("clients.title")}</h1>
      <p className="text-sm text-slate-600">{t("clients.intro")}</p>
      {clients.error && <Alert>{t("errors.permission")}</Alert>}
      {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}
      {notice && (
        <p
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900"
        >
          {notice.kind === "exported"
            ? t("clients.exportDone")
            : t("clients.deleted", { appointments: notice.appointments, conversations: notice.conversations })}
        </p>
      )}
      <Card>
        {clients.data === undefined ? (
          <Spinner />
        ) : clients.data.length === 0 ? (
          <p className="text-sm text-slate-600">{t("clients.empty")}</p>
        ) : (
          <div className="flex flex-col gap-4">
            <TextField
              label={t("clients.searchLabel")}
              type="search"
              autoComplete="off"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
              }}
            />
            {shown.length === 0 ? (
              <p className="text-sm text-slate-600">{t("clients.noResults")}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-slate-200">
                {shown.map((client) => (
                  <li key={client.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{client.name || t("clients.noName")}</p>
                      <p className="text-sm text-slate-600">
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ShownError | null>(null);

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
    <Modal title={t("clients.deleteTitle")} onClose={onClose}>
      <div className="flex flex-col gap-3">
        {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}
        <p className="text-sm">{t("clients.deleteIntro", { name: client.name || t("clients.noName") })}</p>
        <p className="text-xs text-slate-600">{t("clients.deleteBackupNote")}</p>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button variant="danger" onClick={() => void confirmDelete()} disabled={busy}>
            {busy ? t("clients.deleting") : t("clients.deleteConfirm")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
