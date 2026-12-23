import "@fontsource-variable/hanken-grotesk";
import "@fontsource-variable/schibsted-grotesk";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { type Theme, applyTheme } from "./ui/theme";
import { router } from "./router";
import "./styles.css";

applyTheme((localStorage.getItem("theme") as Theme) ?? "");
if (import.meta.env.PROD && "serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js");

createRoot(document.getElementById("root")!).render(<StrictMode><RouterProvider router={router} /></StrictMode>);
