import "@fontsource-variable/hanken-grotesk";
import "@fontsource-variable/schibsted-grotesk";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { router } from "./router";
import { applyTheme, type Theme } from "./ui/theme";
import "./styles.css";

applyTheme((localStorage.getItem("theme") as Theme) ?? "");
if (import.meta.env.PROD && "serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js");

const root = document.getElementById("root")!;
// The home page arrives already drawn. Swap in the live version only once it is ready.
void router.load().then(() =>
  createRoot(root).render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>,
  ),
);
