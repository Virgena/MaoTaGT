import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "maotaui/styles.css";
import "maotaui";

import { App } from "./App.tsx";
import "./styles/index.css";

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
