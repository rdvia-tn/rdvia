import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeAll } from "vitest";
import { initI18n } from "../i18n";

beforeAll(async () => {
  // jsdom does not implement scrolling.
  Element.prototype.scrollIntoView = () => undefined;
  await initI18n("en");
});

afterEach(() => {
  cleanup();
});
