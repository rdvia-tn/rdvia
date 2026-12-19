import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeSwitch, ThemeToggle } from "../components/ThemeToggle";
import { currentTheme, initTheme, setTheme } from "./theme";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  document.documentElement.classList.remove("dark");
});

describe("theme", () => {
  it("starts light without a saved choice when the system has no preference", () => {
    initTheme();
    expect(currentTheme()).toBe("light");
    expect(document.documentElement).not.toHaveClass("dark");
  });

  it("applies and remembers dark mode", () => {
    setTheme("dark");
    expect(document.documentElement).toHaveClass("dark");
    expect(localStorage.getItem("rdvia.theme")).toBe("dark");
    document.documentElement.classList.remove("dark");
    initTheme(); // next visit
    expect(document.documentElement).toHaveClass("dark");
  });

  it("is a toggle button, pressed in dark mode", async () => {
    render(<ThemeToggle />);
    const toggle = screen.getByRole("button", { name: "Dark mode" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(document.documentElement).toHaveClass("dark");
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    // Light is the system's own theme here: back to following the system.
    expect(localStorage.getItem("rdvia.theme")).toBeNull();
  });

  it("follows a dark system, and its changes while nothing is chosen", () => {
    const system = darkSystem(true);
    initTheme();
    render(<ThemeToggle />);
    const toggle = screen.getByRole("button", { name: "Dark mode" });
    expect(toggle).toHaveAttribute("aria-pressed", "true");

    act(() => {
      system.set(false);
    });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
  });

  it("keeps a choice that differs from the system, until the system's own is chosen again", () => {
    const system = darkSystem(true);
    setTheme("light");
    expect(localStorage.getItem("rdvia.theme")).toBe("light");
    render(<ThemeToggle />);
    act(() => {
      system.set(true); // a change of the system does not override the choice
    });
    expect(screen.getByRole("button", { name: "Dark mode" })).toHaveAttribute("aria-pressed", "false");
    setTheme("dark");
    expect(localStorage.getItem("rdvia.theme")).toBeNull();
  });

  it("still applies the theme when storage is blocked", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(() => {
      setTheme("dark");
    }).not.toThrow();
    expect(document.documentElement).toHaveClass("dark");
  });

  it("is also a labelled switch, checked in dark mode", async () => {
    render(<ThemeSwitch />);
    const toggle = screen.getByRole("checkbox", { name: "Dark mode" });
    expect(toggle).not.toBeChecked();
    await userEvent.click(toggle);
    expect(toggle).toBeChecked();
    expect(document.documentElement).toHaveClass("dark");
    await userEvent.click(screen.getByText("Dark mode")); // the whole row is the label
    expect(toggle).not.toBeChecked();
    expect(currentTheme()).toBe("light");
  });
});

/** A stand-in for the system setting (jsdom has no matchMedia): `set` changes it and tells the listeners. */
function darkSystem(initial: boolean) {
  const listeners = new Set<() => void>();
  const query = {
    matches: initial,
    addEventListener: (_: string, l: () => void) => listeners.add(l),
    removeEventListener: (_: string, l: () => void) => listeners.delete(l),
  };
  vi.stubGlobal("matchMedia", () => query);
  return {
    set(dark: boolean) {
      query.matches = dark;
      for (const l of listeners) l();
    },
  };
}
