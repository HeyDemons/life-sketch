import React from "react";
import { createRoot } from "react-dom/client";
// theme.css first: shared tokens/utilities must have the lowest cascade priority.
import "./theme.css";
import { App } from "./App";
import { initReveal } from "./motion";
import "./style.css";
import "./drafts.css";

document.body.classList.add("ls-grain");
initReveal();

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
