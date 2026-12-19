import {
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type Ref,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { useTranslation } from "react-i18next";
import { AlertCircleIcon, AlertTriangleIcon, CheckCircleIcon, CloseIcon, EyeIcon, EyeOffIcon, InfoIcon } from "./icons";

const cx = (...classes: (string | false | null | undefined)[]): string => classes.filter(Boolean).join(" ");

/** Focus ring of every control: the brand colour, offset from the control. */
const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";

/* ------------------------------------------------------------------ Buttons */

/** "danger": a red outline, next to other actions. "dangerSolid": the one confirming button of a destructive step. */
type Variant = "primary" | "secondary" | "ghost" | "danger" | "dangerSolid";
type Size = "sm" | "md" | "lg";

/** A button that is not disabled rises by a pixel under the pointer and sinks back when pressed. */
const LIFT =
  "motion-safe:not-disabled:hover:-translate-y-px not-disabled:active:translate-y-0 not-disabled:active:scale-[0.97]";

const VARIANTS: Record<Variant, string> = {
  primary: cx(
    // A soft light from the top over the brand colour: one hue, a little depth.
    "bg-brand bg-linear-to-b from-white/14 to-transparent text-on-brand",
    "shadow-[inset_0_1px_0_rgb(255_255_255/0.2),0_1px_2px_rgb(10_15_28/0.16)]",
    "not-disabled:hover:bg-brand-dark not-disabled:hover:shadow-glow",
    "disabled:bg-ink-100 disabled:bg-none disabled:text-ink-400 disabled:shadow-none",
    LIFT,
  ),
  secondary: cx(
    "border border-ink-200 bg-surface text-ink-900 shadow-card",
    "not-disabled:hover:border-brand-200 not-disabled:hover:text-brand-700 not-disabled:hover:shadow-lift",
    "disabled:text-ink-300 disabled:shadow-none",
    LIFT,
  ),
  ghost: "text-ink-500 hover:bg-ink-100 hover:text-ink-900 disabled:text-ink-300 not-disabled:active:scale-[0.97]",
  danger: cx(
    "border border-red-200 bg-surface text-red-700",
    "not-disabled:hover:border-red-300 not-disabled:hover:bg-red-50",
    "disabled:border-ink-200 disabled:text-ink-300",
    LIFT,
  ),
  dangerSolid: cx(
    "bg-red-600 text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.14)]",
    "not-disabled:hover:bg-red-700 not-disabled:hover:shadow-[0_8px_20px_-8px_rgb(220_38_38/0.55)]",
    // Dark mode: a lighter red with dark text (white on red-500 is 3.8:1; ink-950 on it is 5.5:1, 7.3:1 on red-400).
    "dark:bg-red-500 dark:text-ink-950 dark:not-disabled:hover:bg-red-400",
    "disabled:bg-ink-100 disabled:text-ink-400 disabled:shadow-none",
    LIFT,
  ),
};

const SIZES: Record<Size, string> = {
  sm: "min-h-8 gap-1.5 rounded-lg px-3 py-1 text-sm",
  md: "min-h-10 gap-2 rounded-xl px-4 py-2 text-sm",
  lg: "min-h-12 gap-2 rounded-xl px-5 py-2.5 text-base",
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  ref?: Ref<HTMLButtonElement>;
  variant?: Variant;
  size?: Size;
  /** Decorative icon before the label. */
  icon?: ReactNode;
}

/** Classes of a button, for a link that must look like one. */
export const buttonClass = (variant: Variant = "secondary", size: Size = "md"): string =>
  cx(
    "inline-flex items-center justify-center font-medium select-none",
    "transition-[background-color,border-color,color,box-shadow,transform] duration-200 ease-out-soft",
    "disabled:cursor-not-allowed aria-disabled:pointer-events-none aria-disabled:opacity-80",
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
        "grid size-9 shrink-0 place-items-center rounded-lg transition-[background-color,color,transform] duration-150",
        "not-disabled:active:scale-90",
        "disabled:cursor-not-allowed disabled:opacity-40",
        tone === "dark"
          ? "text-ink-200 hover:bg-white/10 hover:text-white"
          : "text-ink-400 hover:bg-ink-100 hover:text-ink-900",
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
            "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium",
            "transition-[background-color,color,box-shadow] duration-200",
            FOCUS,
            value === option.value
              ? // Dark mode: an edge, since a shadow cannot be seen on navy (WCAG 1.4.11).
                "bg-surface text-brand-700 shadow-[0_1px_3px_rgb(20_26_40/0.12)] dark:ring-1 dark:ring-ink-400"
              : "text-ink-500 hover:text-ink-900",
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
    "min-h-11 w-full rounded-xl border bg-surface px-3.5 py-2.5 text-sm text-ink-900",
    "shadow-[inset_0_1px_2px_rgb(20_26_40/0.04)]",
    "transition-[border-color,box-shadow] duration-150",
    "placeholder:text-ink-400 hover:border-ink-300 focus:ring-4 focus:outline-none",
    "disabled:cursor-not-allowed disabled:bg-ink-50 disabled:text-ink-400",
    error
      ? "border-red-400 focus:border-red-500 focus:ring-red-500/15"
      : "border-ink-200 focus:border-brand focus:ring-brand/15",
  );

const describedBy = (id: string, { hint, error }: FieldProps): string | undefined =>
  error ? `${id}-error` : hint ? `${id}-hint` : undefined;

/** A text input with its label. A password input gets an eye button that shows or hides what was typed. */
export function TextField({
  label,
  hint,
  error,
  type,
  dir,
  ...props
}: FieldProps & Omit<InputHTMLAttributes<HTMLInputElement>, "id">) {
  const { t } = useTranslation();
  const id = useId();
  const [shown, setShown] = useState(false);
  const input = (shownType: typeof type, extra?: string) => (
    <input
      id={id}
      type={shownType}
      dir={dir}
      className={cx(inputClass(error), extra)}
      aria-invalid={error ? true : undefined}
      aria-describedby={describedBy(id, { label, hint, error })}
      {...props}
    />
  );
  if (type !== "password")
    return (
      <FieldShell id={id} label={label} hint={hint} error={error}>
        {input(type)}
      </FieldShell>
    );
  return (
    <FieldShell id={id} label={label} hint={hint} error={error}>
      {/* The wrapper takes the input's direction, so the eye sits at the end of the text in both languages. */}
      <div className="relative" dir={dir}>
        {input(shown ? "text" : "password", "pe-11")}
        <button
          type="button"
          aria-label={t("common.showPassword")}
          aria-pressed={shown}
          aria-controls={id}
          disabled={props.disabled}
          onClick={() => {
            setShown((s) => !s);
          }}
          className={cx(
            "absolute inset-y-0 end-0 grid w-11 place-items-center rounded-e-xl text-ink-400",
            "transition-[color,transform] duration-150 hover:text-brand-700 not-disabled:active:scale-90",
            "disabled:cursor-not-allowed disabled:opacity-40",
            "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand",
          )}
        >
          <span key={shown ? "off" : "on"} className="motion-safe:animate-pop">
            {shown ? <EyeOffIcon className="size-[1.125rem]" /> : <EyeIcon className="size-[1.125rem]" />}
          </span>
        </button>
      </div>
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
          "before:absolute before:start-0.5 before:top-0.5 before:size-4.5 before:rounded-full before:bg-surface",
          "before:shadow-sm before:transition-transform before:duration-200",
          // Dark mode: a light knob, and an edge on the track when off, so "off" still reads as a switch.
          "dark:before:bg-ink-800 dark:not-checked:ring-1 dark:not-checked:ring-ink-300",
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
  "rounded-lg border border-ink-200 bg-surface px-1.5 py-1.5 font-mono text-sm text-ink-900 tabular-nums sm:px-2.5 " +
  "transition-[border-color,box-shadow] duration-150 hover:border-ink-300 focus:border-brand focus:ring-3 " +
  "focus:ring-brand/15 focus:outline-none";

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
        "rounded-2xl border bg-surface p-5 shadow-card sm:p-6",
        tone === "danger" ? "border-red-200" : "border-ink-200/80",
        className,
      )}
    >
      {children}
    </section>
  );
}

/** Title of a page: the heading, one line of help and the page's main actions. */
export function PageHeader({
  title,
  description,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
      <div className="min-w-0">
        <h1 className="text-[2rem] leading-tight tracking-tight text-ink-900 rtl:tracking-normal">{title}</h1>
        {description && <p className="mt-1 max-w-prose text-sm text-ink-500">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** An add/edit form opened inside a list: a tinted panel that stands out from the rows around it. */
export const FORM_PANEL = "rounded-2xl border border-brand-100 bg-brand-50/40 p-4 motion-safe:animate-fade-up sm:p-5";

/** One row of a list (service, staff member, user…): a surface step under the pointer. */
export const LIST_ROW =
  "flex items-center gap-3 rounded-xl border border-ink-200/80 bg-surface px-4 py-3 " +
  "transition-[border-color,box-shadow] duration-200 hover:border-brand-200 hover:shadow-lift";

/** Small neutral tile for the icon at the start of a row. */
export const ROW_ICON =
  "grid size-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600 ring-1 ring-brand-100";

/** Heading of a card: a small muted icon, the title, one line of help and the card's own actions. */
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
          <span aria-hidden className="mt-0.5 shrink-0 text-ink-400">
            {icon}
          </span>
        )}
        <div className="min-w-0">
          <h2 className="text-base text-ink-900">{title}</h2>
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
      <h2 className="text-base text-ink-900">{children}</h2>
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
  info: { box: "border-ink-200 bg-surface text-ink-700", icon: <InfoIcon className="size-4.5" /> },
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
      className={cx("flex gap-2.5 rounded-xl border px-3.5 py-3 text-sm motion-safe:animate-fade-in", look.box)}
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
  return <span aria-hidden className={cx("skeleton block rounded-md", className)} />;
}

type BadgeTone = "neutral" | "brand" | "success" | "warning" | "danger" | "info";

const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: "bg-ink-50 text-ink-500 ring-ink-200",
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

/** Soft colours for initials: the same name always gets the same one. */
const AVATAR_TONES = [
  "bg-brand-50 text-brand-700 ring-brand-100",
  "bg-bloom-50 text-bloom-600 ring-bloom-100",
  "bg-emerald-50 text-emerald-700 ring-emerald-100",
  "bg-amber-50 text-amber-800 ring-amber-100",
  "bg-violet-50 text-violet-700 ring-violet-100",
  "bg-cyan-50 text-cyan-800 ring-cyan-100",
] as const;

/** Index of a name's colour among `count`: a stable hash of the characters (FNV-1a). */
export function toneIndex(name: string, count: number): number {
  let hash = 2166136261;
  for (const ch of name) {
    hash ^= ch.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash % count;
}

/** Round badge with the initials of a person or a business, on a soft disc whose colour comes from the name. */
export function Avatar({
  name,
  size = "md",
  className,
}: {
  name: string;
  size?: "sm" | "md" | "lg" | "xl";
  className?: string;
}) {
  const sizes = { sm: "size-8 text-xs", md: "size-10 text-sm", lg: "size-14 text-lg", xl: "size-20 text-2xl" };
  return (
    <span
      aria-hidden
      className={cx(
        "grid shrink-0 place-items-center rounded-full font-medium ring-1",
        AVATAR_TONES[toneIndex(name, AVATAR_TONES.length)],
        sizes[size],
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
        // An arch, like the doors of Sidi Bou Said: the one shape only this app uses.
        <span
          aria-hidden
          className="grid h-14 w-12 place-items-center rounded-t-full rounded-b-lg bg-brand-50 pt-1 text-brand-600 ring-1 ring-brand-100"
        >
          {icon}
        </span>
      )}
      <div className="max-w-sm">
        <p className="text-base font-medium text-ink-900">{title}</p>
        {children && <p className="mt-1 text-sm text-ink-500">{children}</p>}
      </div>
      {action}
    </div>
  );
}

/* -------------------------------------------------------------------- Brand */

/** The Rdvia word mark: "Rdv" in ink (white on dark surfaces), "ia" in the brand blue, IBM Plex Sans. */
export function Logo({ tone = "light", className }: { tone?: "light" | "dark"; className?: string }) {
  return (
    <span
      dir="ltr"
      className={cx(
        "font-['IBM_Plex_Sans',system-ui,sans-serif] text-xl font-semibold tracking-tight [unicode-bidi:isolate]",
        className,
      )}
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
        "m-auto w-[min(36rem,calc(100%-2rem))] rounded-2xl bg-surface p-0 text-ink-900 shadow-pop",
        "backdrop:bg-ink-950/50 backdrop:backdrop-blur-[2px]",
        "motion-safe:animate-pop motion-safe:backdrop:animate-fade-in",
      )}
    >
      <div className="flex items-center justify-between gap-4 border-b border-ink-200/80 px-5 py-3">
        <h2 id={titleId} className="text-base">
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
