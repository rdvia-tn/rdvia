import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { useAuth } from "../auth/AuthProvider";
import { rememberBusiness } from "../business/BusinessProvider";
import { Alert, Button, Card } from "../components/ui";
import { describeError, run, type ShownError } from "../lib/api";
import { parseInviteFragment } from "./invite";

/** Accept a staff invitation from a link (`/join#b=…&i=…&t=…`), signed in with any account. */
export function JoinPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { refreshRoles } = useAuth();
  const [invite] = useState(() => parseInviteFragment(window.location.hash));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ShownError | null>(null);

  async function accept() {
    if (!invite) return;
    setBusy(true);
    setError(null);
    try {
      const { businessId } = await run({
        type: "invitation.accept",
        invitation: { businessId: invite.businessId, invitationId: invite.invitationId },
        token: invite.token,
      });
      rememberBusiness(businessId);
      window.history.replaceState(null, "", window.location.pathname); // drop the token from the address bar
      await refreshRoles();
      void navigate("/agenda", { replace: true });
    } catch (err) {
      setError(describeError(err));
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex max-w-lg flex-col gap-4 p-4 sm:p-8">
      <h1 className="text-2xl font-semibold">{t("join.title")}</h1>
      <Card className="flex flex-col gap-4">
        {invite ? (
          <>
            <p className="text-sm text-slate-700">{t("join.intro")}</p>
            {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}
            <Button variant="primary" disabled={busy} onClick={() => void accept()}>
              {busy ? t("join.accepting") : t("join.accept")}
            </Button>
          </>
        ) : (
          <Alert>{t("join.invalidLink")}</Alert>
        )}
      </Card>
    </div>
  );
}
