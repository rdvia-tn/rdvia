import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { useAuth } from "../auth/AuthProvider";
import { rememberBusiness } from "../business/BusinessProvider";
import { TeamIcon } from "../components/icons";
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
    <div className="mx-auto flex max-w-lg flex-col p-4 sm:p-8">
      <Card className="flex flex-col items-center gap-4 text-center motion-safe:animate-fade-up">
        <span aria-hidden className="relative grid size-16 place-items-center rounded-full bg-brand-50 text-brand">
          <span className="absolute inset-0 rounded-full ring-2 ring-brand/30 motion-safe:animate-ring" />
          <TeamIcon className="size-7" />
        </span>
        <h1 className="text-2xl font-semibold text-ink-900">{t("join.title")}</h1>
        {invite ? (
          <>
            <p className="max-w-sm text-sm text-ink-600">{t("join.intro")}</p>
            {error && (
              <div className="w-full text-start">
                <Alert reference={error.ref}>{t(error.key)}</Alert>
              </div>
            )}
            <Button variant="primary" size="lg" className="w-full" disabled={busy} onClick={() => void accept()}>
              {busy ? t("join.accepting") : t("join.accept")}
            </Button>
          </>
        ) : (
          <div className="w-full text-start">
            <Alert>{t("join.invalidLink")}</Alert>
          </div>
        )}
      </Card>
    </div>
  );
}
