import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { ThemeSwitch, ThemeToggle } from "../components/ThemeToggle";
import { currentTheme, initTheme, setTheme } from "./theme";

afterEach(() => {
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
    expect(localStorage.getItem("rdvia.theme")).toBe("light");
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
    expect(localStorage.getItem("rdvia.theme")).toBe("light");
  });
});
