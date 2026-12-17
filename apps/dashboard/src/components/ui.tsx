import {
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { useTranslation } from "react-i18next";
import { AlertCircleIcon, AlertTriangleIcon, CheckCircleIcon, CloseIcon, InfoIcon } from "./icons";

const cx = (...classes: (string | false | null | undefined)[]): string => classes.filter(Boolean).join(" ");

/** Focus ring of every control: the brand colour, offset from the control. */
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";

/* ------------------------------------------------------------------ Buttons */

type Variant = "primary" | "secondary" | "ghost" | "danger";
type Size = "sm" | "md" | "lg";

const VARIANTS: Record<Variant, string> = {
  primary:
    "bg-brand text-white shadow-brand hover:bg-brand-dark enabled:hover:-translate-y-px " +
    "disabled:bg-ink-200 disabled:text-ink-400 disabled:shadow-none",
  secondary:
    "border border-ink-200 bg-white text-ink-800 shadow-xs hover:border-ink-300 hover:bg-ink-50 " +
    "disabled:text-ink-300 disabled:shadow-none",
  ghost: "text-ink-600 hover:bg-ink-100 hover:text-ink-900 disabled:text-ink-300",
  danger:
    "border border-red-200 bg-white text-red-700 shadow-xs hover:border-red-300 hover:bg-red-50 " +
    "disabled:border-ink-200 disabled:text-ink-300 disabled:shadow-none",
};

const SIZES: Record<Size, string> = {
  sm: "gap-1.5 rounded-lg px-3 py-1.5 text-[13px]",
  md: "gap-2 rounded-xl px-4 py-2 text-sm",
  lg: "gap-2 rounded-xl px-5 py-3 text-[15px]",
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  /** Decorative icon before the label. */
  icon?: ReactNode;
}

/** Classes of a button, for a link that must look like one. */
export const buttonClass = (variant: Variant = "secondary", size: Size = "md"): string =>
  cx(
    "inline-flex items-center justify-center font-semibold transition duration-200 ease-out",
    "enabled:active:scale-[0.97] disabled:cursor-not-allowed",
    FOCUS,
    SIZES[size],
    VARIANTS[variant],
  );

export function Button({
  variant = "secondary",
  size = "md",
  icon,
  className,
  type = "button",
  children,
  ...props
}: ButtonProps) {
  return (
    <button type={type} className={cx(buttonClass(variant, size), className)} {...props}>
      {icon}
      {children}
    </button>
  );
}

/** Square button that shows only an icon. `aria-label` names it. */
export function IconButton({
  className,
  type = "button",
  tone = "light",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { "aria-label": string; tone?: "light" | "dark" }) {
  return (
    <button
      type={type}
      className={cx(
        "grid size-9 shrink-0 place-items-center rounded-xl transition duration-200 enabled:active:scale-95",
        "disabled:cursor-not-allowed disabled:opacity-40",
        tone === "dark"
          ? "text-ink-200 hover:bg-white/10 hover:text-white"
          : "text-ink-500 hover:bg-ink-100 hover:text-ink-900",
        FOCUS,
        className,
      )}
      {...props}
    />
  );
}

/** Two or three choices side by side, one of them pressed (Day / Week, Messages / Calls). */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: ReactNode }[];
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-xl bg-ink-100 p-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => {
            onChange(option.value);
          }}
          className={cx(
            "inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-semibold transition duration-200",
            FOCUS,
            value === option.value ? "bg-white text-ink-900 shadow-xs" : "text-ink-500 hover:text-ink-900",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------- Fields */

interface FieldProps {
  label: ReactNode;
  hint?: ReactNode;
  error?: string | null | undefined;
}

function FieldShell({ id, label, hint, error, children }: FieldProps & { id: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-ink-700">
        {label}
      </label>
      {children}
      {hint && !error && (
        <p id={`${id}-hint`} className="text-xs text-ink-400">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="flex items-center gap-1 text-xs font-medium text-red-700">
          <AlertCircleIcon className="size-3.5 shrink-0" />
          {error}
        </p>
      )}
    </div>
  );
}

/** Look of every text input, select and text area. */
export const inputClass = (error?: unknown): string =>
  cx(
    "w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-ink-900 shadow-xs transition duration-150",
    "placeholder:text-ink-300 hover:border-ink-300 focus:outline-none focus:ring-4",
    "disabled:cursor-not-allowed disabled:bg-ink-50 disabled:text-ink-400",
    error
      ? "border-red-400 focus:border-red-500 focus:ring-red-500/15"
      : "border-ink-200 focus:border-brand focus:ring-brand/15",
  );

const describedBy = (id: string, { hint, error }: FieldProps): string | undefined =>
  error ? `${id}-error` : hint ? `${id}-hint` : undefined;

export function TextField({
  label,
  hint,
  error,
  ...props
}: FieldProps & Omit<InputHTMLAttributes<HTMLInputElement>, "id">) {
  const id = useId();
  return (
    <FieldShell id={id} label={label} hint={hint} error={error}>
      <input
        id={id}
        className={inputClass(error)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, { label, hint, error })}
        {...props}
      />
    </FieldShell>
  );
}

export function SelectField({
  label,
  hint,
  error,
  children,
  ...props
}: FieldProps & Omit<SelectHTMLAttributes<HTMLSelectElement>, "id">) {
  const id = useId();
  return (
    <FieldShell id={id} label={label} hint={hint} error={error}>
      <select
        id={id}
        className={inputClass(error)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, { label, hint, error })}
        {...props}
      >
        {children}
      </select>
    </FieldShell>
  );
}

export function TextAreaField({
  label,
  hint,
  error,
  ...props
}: FieldProps & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "id">) {
  const id = useId();
  return (
    <FieldShell id={id} label={label} hint={hint} error={error}>
      <textarea
        id={id}
        className={inputClass(error)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, { label, hint, error })}
        {...props}
      />
    </FieldShell>
  );
}

export function Checkbox({
  label,
  ...props
}: { label: ReactNode } & Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  return (
    <label className="inline-flex cursor-pointer items-start gap-2.5 text-sm text-ink-700">
      <input type="checkbox" className="mt-0.5 size-4 shrink-0 rounded accent-brand" {...props} />
      <span>{label}</span>
    </label>
  );
}

/** One choice of a radio group. */
export function Radio({ label, ...props }: { label: ReactNode } & Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2.5 text-sm text-ink-700">
      <input type="radio" className="size-4 shrink-0 accent-brand" {...props} />
      <span>{label}</span>
    </label>
  );
}

/**
 * On/off switch: a native checkbox drawn as a switch, so it keeps the checkbox role, keyboard and label behaviour.
 * The knob slides to the end side when on (to the left in Arabic).
 */
export function Switch({
  label,
  className,
  ...props
}: { label: ReactNode } & Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  return (
    <label className={cx("inline-flex cursor-pointer items-center gap-2.5 text-sm text-ink-700", className)}>
      <input
        type="checkbox"
        className={cx(
          "relative h-5.5 w-10 shrink-0 cursor-pointer appearance-none rounded-full bg-ink-200 transition-colors",
          "duration-200 checked:bg-brand disabled:cursor-not-allowed disabled:opacity-50",
          "before:absolute before:start-0.5 before:top-0.5 before:size-4.5 before:rounded-full before:bg-white",
          "before:shadow-sm before:transition-transform before:duration-200",
          "checked:before:translate-x-[1.125rem] rtl:checked:before:-translate-x-[1.125rem]",
          FOCUS,
        )}
        {...props}
      />
      <span>{label}</span>
    </label>
  );
}

/** Look of the small time inputs of the hours editors. */
export const TIME_INPUT =
  "rounded-lg border border-ink-200 bg-white px-1.5 py-1.5 text-sm tabular-nums text-ink-900 shadow-xs transition sm:px-2.5 " +
  "hover:border-ink-300 focus:border-brand focus:ring-4 focus:ring-brand/15 focus:outline-none";

/* ----------------------------------------------------------------- Surfaces */

export function Card({
  children,
  className,
  tone = "default",
}: {
  children: ReactNode;
  className?: string;
  /** "danger" gives the card a red edge (actions that delete something). */
  tone?: "default" | "danger";
}) {
  return (
    <section
      className={cx(
        "rounded-2xl border bg-white p-5 shadow-card sm:p-6",
        tone === "danger" ? "border-red-200" : "border-ink-100",
        className,
      )}
    >
      {children}
    </section>
  );
}

/** Title of a page: an icon tile, the heading, one line of help and the page's main actions. */
export function PageHeader({
  icon,
  title,
  description,
  actions,
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <div className="flex min-w-0 items-start gap-3 sm:gap-4">
        {icon && (
          <span
            aria-hidden
            className="grid size-11 shrink-0 place-items-center rounded-2xl bg-white text-brand shadow-card ring-1 ring-brand/15"
          >
            {icon}
          </span>
        )}
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-ink-900">{title}</h1>
          {description && <p className="mt-0.5 max-w-prose text-sm text-ink-500">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** An add/edit form opened inside a list: a tinted panel that stands out from the rows around it. */
export const FORM_PANEL =
  "rounded-2xl border border-brand/25 bg-brand-50/50 p-4 shadow-xs motion-safe:animate-fade-up sm:p-5";

/** One row of a list (service, staff member, user…): lifts a little under the pointer. */
export const LIST_ROW =
  "flex items-center gap-3 rounded-xl border border-ink-100 bg-white px-3.5 py-3 transition duration-200 " +
  "hover:border-brand/30 hover:shadow-card";

/** Small tinted tile for the icon at the start of a row. */
export const ROW_ICON = "grid size-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand";

/** Heading of a card: a small icon tile, the title, one line of help and the card's own actions. */
export function CardHeader({
  icon,
  title,
  hint,
  actions,
}: {
  icon?: ReactNode;
  title: ReactNode;
  hint?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      {/* The icon stays beside the text on narrow screens; only the actions go to the next line. */}
      <div className="flex min-w-0 items-start gap-3">
        {icon && (
          <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand">
            {icon}
          </span>
        )}
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-ink-900">{title}</h2>
          {hint && <p className="mt-0.5 text-sm text-ink-500">{hint}</p>}
        </div>
      </div>
      {actions}
    </div>
  );
}

/** Heading of a card or of a group inside a page. */
export function SectionTitle({ children, hint }: { children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="mb-4">
      <h2 className="text-base font-semibold text-ink-900">{children}</h2>
      {hint && <p className="mt-0.5 text-sm text-ink-500">{hint}</p>}
    </div>
  );
}

/* ------------------------------------------------------------------ Feedback */

type Tone = "error" | "warning" | "success" | "info";

const ALERT_TONES: Record<Tone, { box: string; icon: ReactNode }> = {
  error: { box: "border-red-200 bg-red-50 text-red-800", icon: <AlertCircleIcon className="size-4.5" /> },
  warning: { box: "border-amber-200 bg-amber-50 text-amber-900", icon: <AlertTriangleIcon className="size-4.5" /> },
  success: { box: "border-emerald-200 bg-emerald-50 text-emerald-900", icon: <CheckCircleIcon className="size-4.5" /> },
  info: { box: "border-ink-200 bg-ink-50 text-ink-700", icon: <InfoIcon className="size-4.5" /> },
};

/**
 * Message box. The default tone is an error, with the server reference (correlation id) when there is one; errors
 * are announced at once (role="alert"), the other tones politely (role="status").
 */
export function Alert({
  children,
  reference,
  tone = "error",
}: {
  children: ReactNode;
  reference?: string | null | undefined;
  tone?: Tone;
}) {
  const { t } = useTranslation();
  const look = ALERT_TONES[tone];
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cx("flex gap-2.5 rounded-xl border px-3.5 py-2.5 text-sm motion-safe:animate-fade-in", look.box)}
    >
      <span className="mt-px shrink-0">{look.icon}</span>
      <div className="min-w-0">
        <p>{children}</p>
        {reference && <p className="mt-1 text-xs opacity-80">{t("errors.reference", { ref: reference })}</p>}
      </div>
    </div>
  );
}

/** "Saved" next to a save button, announced politely. */
export function SavedNote({ children }: { children: ReactNode }) {
  return (
    <span
      role="status"
      className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-700 motion-safe:animate-fade-in"
    >
      <CheckCircleIcon className="size-4.5" />
      {children}
    </span>
  );
}

export function Spinner({ label }: { label?: string }) {
  const { t } = useTranslation();
  return (
    <div role="status" className="flex items-center justify-center gap-3 p-8 text-sm text-ink-500">
      <span className="size-5 animate-spin rounded-full border-[2.5px] border-brand-100 border-t-brand" aria-hidden />
      <span>{label ?? t("app.loading")}</span>
    </div>
  );
}

/** Grey block shown while content loads. Give it a size with `className` (h-4 w-32…). */
export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden className={cx("skeleton block rounded-lg motion-safe:animate-shimmer", className)} />;
}

type BadgeTone = "neutral" | "brand" | "success" | "warning" | "danger" | "info";

const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: "bg-ink-100 text-ink-600 ring-ink-200",
  brand: "bg-brand-50 text-brand-700 ring-brand-200",
  success: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  warning: "bg-amber-50 text-amber-900 ring-amber-200",
  danger: "bg-red-50 text-red-800 ring-red-200",
  info: "bg-sky-50 text-sky-800 ring-sky-200",
};

const BADGE_DOTS: Record<BadgeTone, string> = {
  neutral: "bg-ink-400",
  brand: "bg-brand",
  success: "bg-emerald-500",
  warning: "bg-amber-500",
  danger: "bg-red-500",
  info: "bg-sky-500",
};

/** Small label for a status or a count. `dot` adds a coloured point before the text. */
export function Badge({
  children,
  tone = "neutral",
  dot = false,
  className,
}: {
  children: ReactNode;
  tone?: BadgeTone;
  dot?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset",
        BADGE_TONES[tone],
        className,
      )}
    >
      {dot && <span aria-hidden className={cx("size-1.5 rounded-full", BADGE_DOTS[tone])} />}
      {children}
    </span>
  );
}

const AVATAR_COLOURS = [
  "from-brand-500 to-brand-700",
  "from-indigo-500 to-indigo-700",
  "from-sky-500 to-sky-700",
  "from-amber-500 to-orange-600",
  "from-rose-500 to-rose-700",
  "from-violet-500 to-violet-700",
] as const;

/** Initials of a name, or of the part of an email before the @: one letter for one word, else the first and last. */
export function initials(name: string): string {
  const base = (name.includes("@") ? (name.split("@")[0] ?? "") : name).trim();
  const words = base.split(/[\s._-]+/u).filter(Boolean);
  const letters = words.length > 1 ? [words[0], words[words.length - 1]] : [words[0]];
  return letters
    .map((w) => Array.from(w ?? "")[0] ?? "")
    .join("")
    .toLocaleUpperCase();
}

/** Round badge with the initials of a person or a business; the colour is picked from the name, always the same. */
export function Avatar({
  name,
  size = "md",
  className,
}: {
  name: string;
  size?: "sm" | "md" | "lg" | "xl";
  className?: string;
}) {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) % 997;
  const sizes = { sm: "size-8 text-xs", md: "size-10 text-sm", lg: "size-14 text-lg", xl: "size-20 text-2xl" };
  return (
    <span
      aria-hidden
      className={cx(
        "grid shrink-0 place-items-center rounded-full bg-linear-to-br font-display font-semibold text-white",
        "shadow-sm ring-2 ring-white",
        sizes[size],
        AVATAR_COLOURS[hash % AVATAR_COLOURS.length],
        className,
      )}
    >
      {initials(name) || "?"}
    </span>
  );
}

/** What a page or a list shows when it has nothing yet: what goes here and how to start. */
export function EmptyState({
  icon,
  title,
  children,
  action,
  compact = false,
}: {
  icon?: ReactNode;
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div
      className={cx(
        "flex flex-col items-center gap-3 text-center motion-safe:animate-fade-up",
        compact ? "px-4 py-6" : "px-6 py-10",
      )}
    >
      {icon && (
        <span aria-hidden className="relative grid size-14 place-items-center rounded-2xl bg-brand-50 text-brand">
          <span className="absolute inset-0 rounded-2xl ring-1 ring-brand/15" />
          <span className="absolute -inset-2 rounded-3xl ring-1 ring-brand/8" />
          {icon}
        </span>
      )}
      <div className="max-w-sm">
        <p className="font-display text-base font-semibold text-ink-900">{title}</p>
        {children && <p className="mt-1 text-sm text-ink-500">{children}</p>}
      </div>
      {action}
    </div>
  );
}

/* -------------------------------------------------------------------- Brand */

/** The Rdvia word mark, as on the landing page: "Rdv" in ink (white on dark surfaces), "ia" in teal. */
export function Logo({ tone = "light", className }: { tone?: "light" | "dark"; className?: string }) {
  return (
    <span
      dir="ltr"
      className={cx("font-display text-xl font-semibold tracking-tight [unicode-bidi:isolate]", className)}
    >
      <span className={tone === "dark" ? "text-white" : "text-ink-900"}>Rdv</span>
      <span className={tone === "dark" ? "text-brand-300" : "text-brand"}>ia</span>
    </span>
  );
}

/* -------------------------------------------------------------------- Modal */

/** Modal dialog on the native <dialog> element (focus trap, Escape and backdrop handled by the browser). */
export function Modal({ title, onClose, children }: { title: ReactNode; onClose: () => void; children: ReactNode }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      className={cx(
        "m-auto w-[min(36rem,calc(100%-2rem))] rounded-2xl bg-white p-0 text-ink-900 shadow-pop",
        "backdrop:bg-ink-950/55 backdrop:backdrop-blur-[2px]",
        "motion-safe:animate-pop motion-safe:backdrop:animate-fade-in",
      )}
    >
      <div className="flex items-center justify-between gap-4 border-b border-ink-100 px-5 py-3.5">
        <h2 id={titleId} className="text-base font-semibold">
          {title}
        </h2>
        <IconButton onClick={onClose} aria-label={t("common.close")} className="-me-1.5">
          <CloseIcon className="size-4.5" />
        </IconButton>
      </div>
      <div className="max-h-[75vh] overflow-y-auto px-5 py-5">{children}</div>
    </dialog>
  );
}

export { cx };
