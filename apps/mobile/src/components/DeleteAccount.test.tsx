import { fireEvent, render, screen } from "@testing-library/react-native";
import i18next from "i18next";
import { Alert } from "react-native";
import { initI18n } from "../lib/i18n";
import { DeleteAccount } from "./DeleteAccount";

const mockDeleteAccount = jest.fn<Promise<void>, [string]>();
jest.mock("../lib/auth", () => ({
  ...jest.requireActual<object>("../lib/auth"),
  useAuth: () => ({ deleteAccount: mockDeleteAccount }),
}));

beforeEach(async () => {
  mockDeleteAccount.mockReset();
  await initI18n("en");
});

describe("DeleteAccount", () => {
  it("asks for the password and a confirmation before deleting", async () => {
    mockDeleteAccount.mockResolvedValue(undefined);
    const alert = jest.spyOn(Alert, "alert").mockImplementation((_title, _message, buttons) => {
      buttons?.find((b) => b.style === "destructive")?.onPress?.();
    });
    await render(<DeleteAccount />);
    await fireEvent.press(screen.getByRole("button", { name: "Delete my account" }));
    await fireEvent.changeText(screen.getByPlaceholderText("Password"), "secret123");
    await fireEvent.press(screen.getByRole("button", { name: "Delete" }));
    expect(alert).toHaveBeenCalledTimes(1);
    expect(mockDeleteAccount).toHaveBeenCalledWith("secret123");
  });

  it("shows a wrong password", async () => {
    mockDeleteAccount.mockRejectedValue({ code: "auth/wrong-password" });
    jest.spyOn(Alert, "alert").mockImplementation((_title, _message, buttons) => {
      buttons?.find((b) => b.style === "destructive")?.onPress?.();
    });
    await render(<DeleteAccount />);
    await fireEvent.press(screen.getByRole("button", { name: "Delete my account" }));
    await fireEvent.changeText(screen.getByPlaceholderText("Password"), "nope");
    await fireEvent.press(screen.getByRole("button", { name: "Delete" }));
    expect(await screen.findByText(i18next.t("auth.errors.invalidCredentials"))).toBeOnTheScreen();
    expect(mockDeleteAccount).toHaveBeenCalledWith("nope");
  });
});
