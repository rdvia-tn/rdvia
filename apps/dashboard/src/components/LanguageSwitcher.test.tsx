import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, describe, expect, it } from "vitest";
import { setLanguage } from "../i18n";
import { LanguageSwitcher } from "./LanguageSwitcher";

describe("LanguageSwitcher", () => {
  afterAll(async () => {
    await setLanguage("en");
  });

  it("switches the document to Arabic right-to-left and back", async () => {
    render(<LanguageSwitcher />);
    expect(document.documentElement).toHaveAttribute("dir", "ltr");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Language" }), "ar");
    expect(document.documentElement).toHaveAttribute("lang", "ar");
    expect(document.documentElement).toHaveAttribute("dir", "rtl");
    expect(localStorage.getItem("rdvia.lang")).toBe("ar");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "اللغة" }), "fr");
    expect(document.documentElement).toHaveAttribute("dir", "ltr");
    expect(screen.getByRole("combobox", { name: "Langue" })).toHaveValue("fr");
  });
});
