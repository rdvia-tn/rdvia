import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setLanguage } from "../i18n";
import type * as AuthProviderModule from "./AuthProvider";
import { popupCompleted } from "./AuthProvider";
import { googleErrorKey, LoginPage, validateLogin } from "./LoginPage";

const auth = vi.hoisted(() => ({ signIn: vi.fn(), signUp: vi.fn(), signInWithGoogle: vi.fn() }));
vi.mock("./AuthProvider", async (original) => ({
  ...(await original<typeof AuthProviderModule>()),
  useAuth: () => auth,
}));

/** An error as Firebase Auth throws them: an Error with a `code`. */
const authError = (code: string) => Object.assign(new Error(code), { code });

/** A promise settled by the test, to look at the page while a sign-in is still running. */
function pending<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const email = () => screen.getByLabelText("Email");
const password = () => screen.getByLabelText("Password");
const submit = () => screen.getByRole("button", { name: "Sign in" });
const google = () => screen.getByRole("button", { name: "Continue with Google" });

beforeEach(() => {
  auth.signIn.mockReset().mockResolvedValue(undefined);
  auth.signUp.mockReset().mockResolvedValue(undefined);
  auth.signInWithGoogle.mockReset().mockResolvedValue(true);
});

describe("form validation", () => {
  it.each([
    ["signIn", "", "", { email: "auth.errors.emailRequired", password: "auth.errors.passwordRequired" }],
    ["signIn", "   ", "x", { email: "auth.errors.emailRequired" }],
    ["signIn", "amina@", "x", { email: "auth.errors.invalidEmail" }],
    ["signIn", "amina example.tn", "x", { email: "auth.errors.invalidEmail" }],
    ["signIn", " amina@example.tn ", "x", {}],
    ["signUp", "amina@example.tn", "1234567", { password: "auth.errors.weakPassword" }],
    ["signUp", "amina@example.tn", "12345678", {}],
    ["signIn", "amina@example.tn", "1234567", {}], // an old short password still signs in
  ] as const)("%s %j %j", (mode, address, secret, expected) => {
    expect(validateLogin(mode, address, secret)).toEqual(expected);
  });

  it("names the empty fields, focuses the first one and sends nothing", async () => {
    render(<LoginPage />);
    await userEvent.click(submit());
    expect(email()).toHaveAccessibleDescription("Enter your email address.");
    expect(password()).toHaveAccessibleDescription("Enter your password.");
    expect(email()).toBeInvalid();
    expect(email()).toHaveFocus();
    expect(auth.signIn).not.toHaveBeenCalled();
  });

  it("drops a field's message as soon as the field is edited", async () => {
    render(<LoginPage />);
    await userEvent.type(email(), "amina@");
    await userEvent.click(submit());
    expect(email()).toHaveAccessibleDescription("Enter a valid email address.");
    expect(email()).toHaveFocus();
    await userEvent.type(email(), "example.tn");
    expect(email()).toBeValid();
    expect(password()).toHaveAccessibleDescription("Enter your password.");
  });

  it("asks for 8 characters when creating an account", async () => {
    render(<LoginPage />);
    await userEvent.click(screen.getByRole("button", { name: "No account yet? Create one" }));
    await userEvent.type(email(), "amina@example.tn");
    await userEvent.type(password(), "1234567");
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(password()).toHaveAccessibleDescription("Use at least 8 characters.");
    expect(password()).toHaveFocus();
    expect(auth.signUp).not.toHaveBeenCalled();
    await userEvent.type(password(), "8");
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(auth.signUp).toHaveBeenCalledWith("amina@example.tn", "12345678");
  });
});

describe("email and password", () => {
  it("signs in with the trimmed email and says it is working", async () => {
    const call = pending<undefined>();
    auth.signIn.mockReturnValue(call.promise);
    render(<LoginPage />);
    await userEvent.type(email(), " amina@example.tn ");
    await userEvent.type(password(), "correct horse");
    await userEvent.click(submit());
    expect(auth.signIn).toHaveBeenCalledWith("amina@example.tn", "correct horse");
    expect(screen.getByRole("button", { name: "Signing in…" })).toBeDisabled();
    expect(google()).toBeDisabled();
    call.resolve(undefined);
  });

  it("explains wrong credentials, points Google users to their button, and lets the user retry", async () => {
    auth.signIn.mockRejectedValue(authError("auth/invalid-credential"));
    render(<LoginPage />);
    await userEvent.type(email(), "amina@example.tn");
    await userEvent.type(password(), "wrong");
    await userEvent.click(submit());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      'Wrong email or password. If you signed up with Google, use "Continue with Google".',
    );
    expect(submit()).toBeEnabled();
    await userEvent.type(password(), "!");
    await userEvent.click(submit());
    expect(auth.signIn).toHaveBeenCalledTimes(2);
  });

  it("shows a server-side field error on its field", async () => {
    auth.signIn.mockRejectedValue(authError("auth/invalid-email"));
    render(<LoginPage />);
    await userEvent.type(email(), "amina@example.tn");
    await userEvent.type(password(), "x");
    await userEvent.click(submit());
    await waitFor(() => {
      expect(email()).toHaveAccessibleDescription("Enter a valid email address.");
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says when the account is disabled", async () => {
    auth.signIn.mockRejectedValue(authError("auth/user-disabled"));
    render(<LoginPage />);
    await userEvent.type(email(), "amina@example.tn");
    await userEvent.type(password(), "x");
    await userEvent.click(submit());
    expect(await screen.findByRole("alert")).toHaveTextContent("This account is disabled. Contact Rdvia support.");
  });
});

describe("Google sign-in", () => {
  it.each([
    ["auth/popup-blocked", "auth.errors.popupBlocked"],
    ["auth/account-exists-with-different-credential", "auth.errors.emailInUse"],
    ["auth/user-disabled", "auth.errors.accountDisabled"],
    ["auth/too-many-requests", "auth.errors.tooManyRequests"],
    ["auth/network-request-failed", "errors.network"],
    ["auth/unauthorized-domain", "auth.errors.googleUnavailable"],
    ["auth/operation-not-allowed", "auth.errors.googleUnavailable"],
    ["auth/internal-error", "auth.errors.googleUnavailable"],
  ])("%s", (code, key) => {
    expect(googleErrorKey({ code })).toBe(key);
  });

  it("treats a closed Google window as a change of mind, not an error", async () => {
    await expect(popupCompleted(() => Promise.resolve("user"))).resolves.toBe(true);
    for (const code of ["auth/popup-closed-by-user", "auth/cancelled-popup-request", "auth/user-cancelled"]) {
      await expect(popupCompleted(() => Promise.reject(authError(code)))).resolves.toBe(false);
    }
    const blocked = authError("auth/popup-blocked");
    await expect(popupCompleted(() => Promise.reject(blocked))).rejects.toBe(blocked);
  });

  it("tells the user to finish in the Google window, and says nothing when they close it", async () => {
    const call = pending<boolean>();
    auth.signInWithGoogle.mockReturnValue(call.promise);
    render(<LoginPage />);
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    await userEvent.click(google());
    expect(screen.getByRole("status")).toHaveTextContent("Finish signing in in the Google window.");
    expect(submit()).toBeEnabled(); // the form stays usable while the window is open
    call.resolve(false);
    await waitFor(() => {
      expect(screen.getByRole("status")).toBeEmptyDOMElement();
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("explains a blocked pop-up", async () => {
    auth.signInWithGoogle.mockRejectedValue(authError("auth/popup-blocked"));
    render(<LoginPage />);
    await userEvent.click(google());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Your browser blocked the Google window. Allow pop-ups for this site, then try again.",
    );
    expect(screen.getByRole("alert")).not.toHaveTextContent("Reference");
  });

  it("falls back to the email form when Google is not available, with the code as reference", async () => {
    auth.signInWithGoogle.mockRejectedValue(authError("auth/unauthorized-domain"));
    render(<LoginPage />);
    await userEvent.click(google());
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Google sign-in isn't available right now. Sign in with your email and password, or try again later.",
    );
    expect(alert).toHaveTextContent("Reference: auth/unauthorized-domain");
    expect(google()).toBeEnabled();
  });

  it("keeps waiting for the last window when the button is clicked again", async () => {
    const first = pending<boolean>();
    const second = pending<boolean>();
    auth.signInWithGoogle.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    render(<LoginPage />);
    await userEvent.click(google());
    await userEvent.click(google());
    await act(async () => {
      first.resolve(false); // the SDK closes the first window when the second opens
      await first.promise;
    });
    expect(screen.getByRole("status")).toHaveTextContent("Finish signing in in the Google window.");
    second.reject(authError("auth/popup-blocked"));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });
});

describe("languages", () => {
  afterAll(async () => {
    await setLanguage("en");
  });

  it.each([
    ["fr", "Continuer avec Google", "ou", "Se connecter", "Saisissez votre adresse e-mail."],
    ["ar", "المتابعة باستخدام Google", "أو", "تسجيل الدخول", "أدخل بريدك الإلكتروني."],
  ] as const)("%s", async (language, button, divider, signIn, required) => {
    await setLanguage(language);
    render(<LoginPage />);
    expect(screen.getByRole("button", { name: button })).toBeInTheDocument();
    expect(screen.getByText(divider)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: signIn }));
    expect(screen.getByText(required)).toBeInTheDocument();
  });
});
