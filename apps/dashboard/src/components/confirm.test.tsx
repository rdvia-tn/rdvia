import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { ConfirmDialog, useConfirm } from "./confirm";

// The page's own confirmation popup, in place of the browser's confirm(): it says what will happen, starts on the safe
// answer, and every way out of it other than the confirm button means no.
function Asker({ danger = false }: { danger?: boolean }) {
  const { confirm, dialog } = useConfirm();
  const [answer, setAnswer] = useState("none");
  return (
    <>
      <button
        type="button"
        onClick={() => {
          void confirm({ title: "Block", message: "Block lina@example.test?", danger }).then((ok) => {
            setAnswer(String(ok));
          });
        }}
      >
        ask
      </button>
      <output>{answer}</output>
      {dialog}
    </>
  );
}

const ask = () => userEvent.click(screen.getByRole("button", { name: "ask" }));
const answer = () => screen.getByRole("status").textContent;

describe("useConfirm", () => {
  it("names the action, says what happens, and answers yes with its button", async () => {
    render(<Asker />);
    await ask();
    const dialog = screen.getByRole("alertdialog", { name: "Block" });
    expect(dialog).toHaveAccessibleDescription("Block lina@example.test?");
    // Nothing destroyed: the focus starts on the action.
    expect(within(dialog).getByRole("button", { name: "Block" })).toHaveFocus();
    await userEvent.click(within(dialog).getByRole("button", { name: "Block" }));
    expect(answer()).toBe("true");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("starts on Cancel when the action destroys or blocks something", async () => {
    render(<Asker danger />);
    await ask();
    expect(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancel" })).toHaveFocus();
  });

  it("answers no with Cancel, and gives the focus back to what opened it", async () => {
    render(<Asker />);
    await ask();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(answer()).toBe("false");
    expect(screen.getByRole("button", { name: "ask" })).toHaveFocus();
  });

  it("answers no when closed with Escape", async () => {
    render(<Asker />);
    await ask();
    // The browser closes a modal <dialog> on Escape.
    await act(async () => {
      screen.getByRole<HTMLDialogElement>("alertdialog").close();
      await Promise.resolve();
    });
    expect(answer()).toBe("false");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("answers no on a click beside it, on the backdrop", async () => {
    render(<Asker />);
    await ask();
    await act(async () => {
      fireEvent.click(screen.getByRole("alertdialog"));
      await Promise.resolve();
    });
    expect(answer()).toBe("false");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("stays open when closed while its action runs", () => {
    const onCancel = vi.fn();
    render(<ConfirmDialog title="Delete" message="Delete the account?" busy onCancel={onCancel} onConfirm={vi.fn()} />);
    const dialog = screen.getByRole<HTMLDialogElement>("alertdialog", { hidden: true });
    act(() => {
      dialog.close(); // a second Escape skips "cancel" and closes the dialog
    });
    expect(dialog).toHaveAttribute("open");
    expect(onCancel).not.toHaveBeenCalled();
  });
});
