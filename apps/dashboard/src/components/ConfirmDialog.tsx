import { useId, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button, Modal } from "./ui";

/**
 * Confirmation in the app's own dialog (styled, right-to-left aware, testable) instead of the browser's
 * `window.confirm`. Escape and the close button cancel. The question is tied to the dialog (aria-describedby), so a
 * screen reader reads what is about to happen together with the title.
 */
export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  danger = false,
  onConfirm,
  onCancel,
}: {
  title: ReactNode;
  message: ReactNode;
  confirmLabel: ReactNode;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const messageId = useId();
  return (
    <Modal title={title} onClose={onCancel} describedBy={messageId}>
      <div className="flex flex-col gap-4">
        <p id={messageId} className="text-sm">
          {message}
        </p>
        <div className="flex justify-end gap-2">
          <Button onClick={onCancel}>{t("common.cancel")}</Button>
          <Button variant={danger ? "danger" : "primary"} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
