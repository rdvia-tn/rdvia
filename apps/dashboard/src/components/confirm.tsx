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
  const dialog = asking && (
    <ConfirmDialog
      {...asking}
      onDone={(ok) => {
        asking.resolve(ok);
        setAsking(null);
      }}
    />
  );
  return { confirm, dialog };
}

function ConfirmDialog({
  title,
  message,
  confirmLabel,
  danger = false,
  onDone,
}: ConfirmOptions & { onDone: (ok: boolean) => void }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const okRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const messageId = useId();

  // Modal: the page behind is inert and Escape cancels (native <dialog>). Focus starts on the safe answer (Cancel
  // when the action destroys or blocks something) and goes back to what opened the popup.
  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (dialog && !dialog.open) dialog.showModal();
    (danger ? cancelRef : okRef).current?.focus();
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
      onClose={() => {
        onDone(false);
      }}
      onClick={(e) => {
        // A click on the backdrop (the dialog element itself, outside its content) cancels.
        if (e.target === e.currentTarget) onDone(false);
      }}
      className={cx(
        "m-auto w-[min(26rem,calc(100%-2rem))] rounded-2xl bg-white p-0 text-ink-900 shadow-pop",
        "backdrop:bg-ink-950/50 backdrop:backdrop-blur-[2px]",
        "motion-safe:animate-pop motion-safe:backdrop:animate-fade-in",
      )}
    >
      <div className="flex flex-col gap-4 p-6">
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
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            ref={cancelRef}
            onClick={() => {
              onDone(false);
            }}
          >
            {t("common.cancel")}
          </Button>
          <Button
            ref={okRef}
            variant={danger ? "dangerSolid" : "primary"}
            onClick={() => {
              onDone(true);
            }}
          >
            {confirmLabel ?? title}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
