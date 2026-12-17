import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router";
import { useAuth } from "../auth/AuthProvider";
import { useBusiness, useLoadedBusiness, type Service, type Staff } from "../business/BusinessProvider";
import { CheckIcon, ClockIcon, StaffIcon, StoreIcon, TagIcon } from "../components/icons";
import { OutsideHeader } from "../components/OutsideHeader";
import { Alert, Button, Card, cx } from "../components/ui";
import { describeError, run, type ShownError } from "../lib/api";
import { HoursForm } from "../settings/HoursForm";
import { ServicesEditor } from "../settings/ServicesEditor";
import { StaffEditor } from "../settings/StaffEditor";
import { ProfileForm } from "./ProfileForm";

const STEPS = ["profile", "services", "staff", "hours"] as const;
type Step = (typeof STEPS)[number];
const STEP_ICONS = { profile: StoreIcon, services: TagIcon, staff: StaffIcon, hours: ClockIcon } as const;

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

  const StepIcon = STEP_ICONS[step];
  return (
    <div className="mx-auto flex min-h-dvh max-w-3xl flex-col gap-7 px-4 py-6 sm:py-8">
      <OutsideHeader
        links={[
          ...(operator ? [{ to: "/operator", label: t("nav.operator") }] : []),
          { to: "/profile", label: t("nav.profile") },
          { to: "/account", label: t("nav.account") },
        ]}
      />
      <div>
        <p className="text-sm font-semibold text-brand">
          {t("onboarding.stepOf", { current: index + 1, total: STEPS.length })}
        </p>
        <h1 className="mt-1 text-2xl font-semibold text-ink-900 sm:text-3xl">{t("onboarding.title")}</h1>
      </div>
      {/* Steps: a numbered point each, joined by a line that fills as the set-up moves on. */}
      <ol className="grid grid-cols-4" aria-label={t("onboarding.title")}>
        {STEPS.map((s, i) => (
          <li
            key={s}
            aria-current={s === step ? "step" : undefined}
            className="relative flex flex-col items-center gap-2 text-center"
          >
            {i > 0 && (
              <span aria-hidden className="absolute end-1/2 top-4 h-0.5 w-full -translate-y-1/2 bg-ink-100">
                <span
                  className={cx(
                    "block h-full origin-left bg-brand transition-transform duration-500 ease-out rtl:origin-right",
                    i <= index ? "scale-x-100" : "scale-x-0",
                  )}
                />
              </span>
            )}
            <span
              aria-hidden
              className={cx(
                "relative z-10 grid size-8 place-items-center rounded-full text-sm font-semibold transition duration-300",
                i < index && "bg-brand text-white",
                i === index && "bg-brand text-white shadow-brand ring-4 ring-brand/20",
                i > index && "bg-white text-ink-400 ring-1 ring-ink-200",
              )}
            >
              {i < index ? <CheckIcon className="size-4" /> : i + 1}
            </span>
            <span className={cx("px-1 text-xs font-medium sm:text-sm", i <= index ? "text-ink-900" : "text-ink-400")}>
              {t(`onboarding.steps.${s}`)}
            </span>
          </li>
        ))}
      </ol>
      <Card key={step} className="motion-safe:animate-fade-up">
        <div className="mb-5 flex items-start gap-3.5">
          <span
            aria-hidden
            className="grid size-11 shrink-0 place-items-center rounded-2xl bg-brand-50 text-brand ring-1 ring-brand/15"
          >
            <StepIcon />
          </span>
          <div>
            <h2 className="text-lg font-semibold text-ink-900">{t(`onboarding.steps.${step}`)}</h2>
            <p className="mt-0.5 text-sm text-ink-500">{t(`onboarding.${step}Intro`)}</p>
          </div>
        </div>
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
      <div className="flex justify-between gap-3 border-t border-ink-100 pt-5">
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
