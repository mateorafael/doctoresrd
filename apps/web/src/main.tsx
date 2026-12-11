/**
 * Browser entry: hydrates the prerendered HTML or renders the app.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter/index.css";
import App from "./App";
import "./index.css";
import "./emr.css";
import "./seo/seo.css";
import "./theme.css";
import { installClientErrorReporter } from "./utils/clientErrors";

// Browser errors → POST /client-errors → /admin → Registro (no personal data).
installClientErrorReporter();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
