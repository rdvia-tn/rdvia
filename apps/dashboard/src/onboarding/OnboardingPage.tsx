import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router";
import { useAuth } from "../auth/AuthProvider";
import { useBusiness, useLoadedBusiness, type Service, type Staff } from "../business/BusinessProvider";
import { OutsideHeader } from "../components/OutsideHeader";
import { Alert, Button, Card } from "../components/ui";
import { describeError, run, type ShownError } from "../lib/api";
import { HoursForm } from "../settings/HoursForm";
import { ServicesEditor } from "../settings/ServicesEditor";
import { StaffEditor } from "../settings/StaffEditor";
import { ProfileForm } from "./ProfileForm";

const STEPS = ["profile", "services", "staff", "hours"] as const;
type Step = (typeof STEPS)[number];

/** True when an active staff member offers an active service: the minimum to take a booking. */
export function canBook(services: readonly Service[], staff: readonly Staff[]): boolean {
  const activeServices = new Set(services.filter((s) => s.active).map((s) => s.id));
  return staff.some((m) => m.active && m.serviceIds.some((id) => activeServices.has(id)));
}

/** First step still to do, used when the URL has no step (first visit, reload). */
export function firstOpenStep(hasBusiness: boolean, services: readonly Service[], staff: readonly Staff[]): Step {
  if (!hasBusiness) return "profile";
  if (!services.some((s) => s.active)) return "services";
  if (!canBook(services, staff)) return "staff";
  return "hours";
}

export function OnboardingPage() {
  const { t } = useTranslation();
  const { state } = useAuth();
  const { businessId, services, staff } = useBusiness();
  const operator = state.status === "signedIn" && state.platformAdmin;
  const [params, setParams] = useSearchParams();
  const requested = params.get("step");
  // Without a step in the URL (first visit, reload) the page opens on the first step still to do and stays there:
  // saving the first service or staff member must not move the page on by itself. Next and Back do.
  const [opened] = useState<Step>(() => firstOpenStep(Boolean(businessId), services ?? [], staff ?? []));
  const step: Step = businessId ? (STEPS.find((s) => s === requested) ?? opened) : "profile";
  const index = STEPS.indexOf(step);
  const go = (next: Step) => {
    setParams({ step: next });
  };

  return (
    <div className="mx-auto flex min-h-dvh max-w-3xl flex-col gap-6 px-4 py-8">
      <OutsideHeader
        links={[
          ...(operator ? [{ to: "/operator", label: t("nav.operator") }] : []),
          { to: "/account", label: t("nav.account") },
        ]}
      />
      <div>
        <p className="text-sm text-slate-600">{t("onboarding.stepOf", { current: index + 1, total: STEPS.length })}</p>
        <h1 className="text-2xl font-semibold">{t("onboarding.title")}</h1>
      </div>
      <ol className="grid grid-cols-4 gap-2" aria-label={t("onboarding.title")}>
        {STEPS.map((s, i) => (
          <li
            key={s}
            aria-current={s === step ? "step" : undefined}
            className={`border-t-4 pt-2 text-xs font-medium sm:text-sm ${i <= index ? "border-brand text-slate-900" : "border-slate-200 text-slate-500"}`}
          >
            {t(`onboarding.steps.${s}`)}
          </li>
        ))}
      </ol>
      <Card>
        <h2 className="mb-1 text-lg font-semibold">{t(`onboarding.steps.${step}`)}</h2>
        <p className="mb-5 text-sm text-slate-600">{t(`onboarding.${step}Intro`)}</p>
        {step === "profile" && (
          <ProfileForm
            onSaved={() => {
              go("services");
            }}
          />
        )}
        {step === "services" && <StepWithNav step="services" go={go} />}
        {step === "staff" && <StepWithNav step="staff" go={go} />}
        {step === "hours" && <FinishStep go={go} />}
      </Card>
    </div>
  );
}

function StepWithNav({ step, go }: { step: "services" | "staff"; go: (s: Step) => void }) {
  const { t } = useTranslation();
  const { services, staff } = useLoadedBusiness();
  const ready = step === "services" ? services.some((s) => s.active) : canBook(services, staff);
  return (
    <div className="flex flex-col gap-6">
      {step === "services" ? <ServicesEditor /> : <StaffEditor />}
      <div className="flex justify-between gap-3 border-t border-slate-200 pt-4">
        <Button
          onClick={() => {
            go(step === "services" ? "profile" : "services");
          }}
        >
          {t("common.back")}
        </Button>
        <Button
          variant="primary"
          disabled={!ready}
          onClick={() => {
            go(step === "services" ? "staff" : "hours");
          }}
        >
          {t("common.next")}
        </Button>
      </div>
    </div>
  );
}

function FinishStep({ go }: { go: (s: Step) => void }) {
  const { t } = useTranslation();
  const { businessId, services, staff } = useLoadedBusiness();
  const [error, setError] = useState<ShownError | null>(null);
  const ready = canBook(services, staff);

  return (
    <div className="flex flex-col gap-4">
      {!ready && <Alert>{t("onboarding.needServiceAndStaff")}</Alert>}
      {error && <Alert reference={error.ref}>{t(error.key)}</Alert>}
      <HoursForm
        submitLabel={t("onboarding.finish")}
        disabled={!ready}
        onSaved={async () => {
          setError(null);
          try {
            // The business snapshot then has onboarded = true and the router moves on to the agenda.
            await run({ type: "business.completeOnboarding", businessId });
          } catch (err) {
            setError(describeError(err));
          }
        }}
        extra={
          <Button
            onClick={() => {
              go("staff");
            }}
          >
            {t("common.back")}
          </Button>
        }
      />
    </div>
  );
}
