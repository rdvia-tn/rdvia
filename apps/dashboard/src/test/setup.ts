import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeAll } from "vitest";
import { initI18n } from "../i18n";

beforeAll(async () => {
  // jsdom does not implement scrolling.
  Element.prototype.scrollIntoView = () => undefined;
  // jsdom has <dialog> but not its modal behaviour: opening and closing only set the attribute here.
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
  await initI18n("en");
});

afterEach(() => {
  cleanup();
});
