import "@fontsource-variable/inter";
import "@fontsource-variable/cairo";
import "./app.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { initI18n } from "./i18n";

const root = document.getElementById("root");
if (!root) throw new Error("#root missing");

await initI18n();
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
