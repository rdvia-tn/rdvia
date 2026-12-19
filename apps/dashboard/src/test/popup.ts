import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

/** The confirmation popup that is open (`useConfirm`): its title, its text and its two answers. */
export async function popup() {
  const dialog = await screen.findByRole("alertdialog");
  const [cancel, ok] = within(dialog).getAllByRole("button");
  if (!cancel || !ok) throw new Error("The popup has no Cancel and confirm buttons");
  return {
    dialog,
    title: within(dialog).getByRole("heading").textContent,
    text: dialog.textContent,
    confirmLabel: ok.textContent,
    confirm: () => userEvent.click(ok),
    cancel: () => userEvent.click(cancel),
  };
}

/** Confirms the popup that is open. */
export async function confirmPopup(): Promise<void> {
  await (await popup()).confirm();
}
