import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangleIcon, InfoIcon } from "./icons";
import { Button, cx } from "./ui";

export interface ConfirmOptions {
  /** Short name of the action, also the confirm button's label unless `confirmLabel` is given. */
  title: string;
  /** What happens, in a sentence or two. */
  message: ReactNode;
  confirmLabel?: string;
  /** Deleting, blocking, taking away: red button, and the focus starts on Cancel. */
  danger?: boolean;
}

interface Asking extends ConfirmOptions {
  resolve: (ok: boolean) => void;
}

interface DialogProps extends ConfirmOptions {
  /** More content under the message: the password field of a protected action. */
  children?: ReactNode;
  /** The action runs: the answers are disabled and the popup cannot be closed. */
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Asks before an action, in the page's own design and language direction instead of the browser's `confirm()`.
 * `confirm(options)` resolves to true when the person confirms; render `dialog` once in the component.
 */
export function useConfirm(): { confirm: (options: ConfirmOptions) => Promise<boolean>; dialog: ReactNode } {
  const [asking, setAsking] = useState<Asking | null>(null);
  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        setAsking({ ...options, resolve });
      }),
    [],
  );
  const answer = (ok: boolean) => {
    asking?.resolve(ok);
    setAsking(null);
  };
  const dialog = asking && (
    <ConfirmDialog
      title={asking.title}
      message={asking.message}
      {...(asking.confirmLabel !== undefined && { confirmLabel: asking.confirmLabel })}
      {...(asking.danger !== undefined && { danger: asking.danger })}
      onCancel={() => {
        answer(false);
      }}
      onConfirm={() => {
        answer(true);
      }}
    />
  );
  return { confirm, dialog };
}

/**
 * The popup itself: an icon, the question, what happens, optional content (a password field) and two answers. Enter
 * confirms, Escape or a click beside it cancels, except while the action runs.
 */
export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  danger = false,
  busy = false,
  children,
  onCancel,
  onConfirm,
}: DialogProps) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const okRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const messageId = useId();

  // Modal: the page behind is inert and Escape cancels (native <dialog>). Focus starts on the field to fill in if
  // there is one, else on the safe answer (Cancel when the action destroys or blocks something), and goes back to
  // what opened the popup.
  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (dialog && !dialog.open) dialog.showModal();
    const field = dialog?.querySelector<HTMLElement>("[data-autofocus]");
    (field ?? (danger ? cancelRef : okRef).current)?.focus();
    return () => {
      if (opener?.isConnected) opener.focus();
    };
  }, [danger]);

  return (
    <dialog
      ref={ref}
      role="alertdialog"
      aria-labelledby={titleId}
      aria-describedby={messageId}
      onCancel={(e) => {
        if (busy) e.preventDefault(); // Escape waits for the action to finish
      }}
      onClose={() => {
        // A second Escape can close a modal dialog even when its cancel event is prevented: open it again, so the
        // action's result still has somewhere to show.
        if (busy) ref.current?.showModal();
        else onCancel();
      }}
      onClick={(e) => {
        // A click on the backdrop (the dialog element itself, outside its content) cancels.
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
      className={cx(
        "m-auto w-[min(26rem,calc(100%-2rem))] rounded-2xl bg-surface p-0 text-ink-900 shadow-pop",
        "backdrop:bg-ink-950/50 backdrop:backdrop-blur-[2px]",
        "motion-safe:animate-pop motion-safe:backdrop:animate-fade-in",
      )}
    >
      <form
        className="flex flex-col gap-4 p-6"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          e.stopPropagation(); // not to a form the popup may be rendered in
          if (!busy) onConfirm();
        }}
      >
        <div className="flex items-start gap-4">
          <span
            className={cx(
              "grid size-11 shrink-0 place-items-center rounded-full",
              danger
                ? "bg-red-50 text-red-600 ring-8 ring-red-50/50"
                : "bg-brand-50 text-brand-700 ring-8 ring-brand-50/50",
            )}
          >
            {danger ? <AlertTriangleIcon className="size-5" /> : <InfoIcon className="size-5" />}
          </span>
          <div className="flex min-w-0 flex-col gap-1.5 pt-1">
            <h2 id={titleId} className="text-base font-semibold text-ink-900">
              {title}
            </h2>
            <p id={messageId} className="text-sm text-ink-600">
              {message}
            </p>
          </div>
        </div>
        {children}
        <div className="flex flex-wrap justify-end gap-2">
          {/* aria-disabled, not disabled, while the action runs: the focus stays on the button that was pressed. */}
          <Button
            ref={cancelRef}
            aria-disabled={busy || undefined}
            onClick={() => {
              if (!busy) onCancel();
            }}
          >
            {t("common.cancel")}
          </Button>
          <Button
            ref={okRef}
            type="submit"
            variant={danger ? "dangerSolid" : "primary"}
            aria-disabled={busy || undefined}
            aria-busy={busy || undefined}
          >
            {busy && (
              <span
                aria-hidden
                className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent opacity-80"
              />
            )}
            {confirmLabel ?? title}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
