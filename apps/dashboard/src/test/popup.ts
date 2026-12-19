import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

/**
 * The confirmation popup that is open (`useConfirm`, `useSecureAction`): its title, its text, its two answers (the
 * last two buttons, after the password field's eye) and, for a protected action, its password field.
 */
export async function popup() {
  const dialog = await screen.findByRole("alertdialog");
  const buttons = within(dialog).getAllByRole("button");
  const [cancel, ok] = buttons.slice(-2);
  if (!cancel || !ok) throw new Error("The popup has no Cancel and confirm buttons");
  return {
    dialog,
    title: within(dialog).getByRole("heading").textContent,
    text: dialog.textContent,
    confirmLabel: ok.textContent,
    confirm: () => userEvent.click(ok),
    cancel: () => userEvent.click(cancel),
    /** Types the password asked again, then confirms. */
    async confirmWith(password: string) {
      await userEvent.type(within(dialog).getByLabelText("Your password"), password);
      await userEvent.click(ok);
    },
  };
}

/** Confirms the popup that is open. */
export async function confirmPopup(): Promise<void> {
  await (await popup()).confirm();
}
