import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { setupTheme } from "./tg";
import "./styles.css";
import "./theme.css";

setupTheme();
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
