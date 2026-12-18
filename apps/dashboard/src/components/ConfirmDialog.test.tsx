import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { ConfirmDialog } from "./ConfirmDialog";

describe("ConfirmDialog", () => {
  beforeAll(() => {
    // jsdom has no modal <dialog>: mark it open, which is what the browser does.
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
  });

  function setup() {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmDialog
        title="Delete my account"
        message="Delete your account? This cannot be undone."
        confirmLabel="Delete my account now"
        danger
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );
    return { onConfirm, onCancel };
  }

  it("shows the title and the message, and reads the message out with the title", () => {
    setup();
    const dialog = screen.getByRole("dialog", { name: "Delete my account" });
    expect(dialog).toBeVisible();
    expect(screen.getByText("Delete your account? This cannot be undone.")).toBeVisible();
    expect(dialog).toHaveAccessibleDescription("Delete your account? This cannot be undone.");
  });

  it("confirms only when the confirm button is pressed", async () => {
    const { onConfirm, onCancel } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Delete my account now" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("cancels from the Cancel button", async () => {
    const { onConfirm, onCancel } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("cancels from the close button", async () => {
    const { onConfirm, onCancel } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("gives focus back to the button that opened it, whichever way it closes", async () => {
    function Page() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button
            type="button"
            onClick={() => {
              setOpen(true);
            }}
          >
            Remove
          </button>
          {open && (
            <ConfirmDialog
              title="Remove member"
              message="Remove this member?"
              confirmLabel="Remove now"
              onConfirm={() => {
                setOpen(false);
              }}
              onCancel={() => {
                setOpen(false);
              }}
            />
          )}
        </>
      );
    }
    render(<Page />);
    const opener = screen.getByRole("button", { name: "Remove" });

    for (const closeWith of ["Cancel", "Remove now", "Close"]) {
      await userEvent.click(opener);
      await userEvent.click(screen.getByRole("button", { name: closeWith }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(opener).toHaveFocus();
    }
  });
});
