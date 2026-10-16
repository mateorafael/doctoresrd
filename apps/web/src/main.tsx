import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/fraunces/wght.css";
import "@fontsource-variable/space-grotesk/index.css";
import "@fontsource/space-mono/400.css";
import "@fontsource/space-mono/700.css";
import App from "./App";
import "./index.css";
import "./emr.css";
import "./seo/seo.css";
import "./theme.css";
import { installClientErrorReporter } from "./utils/clientErrors";
import { installRetroFx } from "./utils/retroFx";

// Browser errors → POST /client-errors → /admin → Registro (no personal data).
installClientErrorReporter();
installRetroFx();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
