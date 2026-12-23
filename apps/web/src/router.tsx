import { createRootRoute, createRoute, createRouter, Outlet, type RouterHistory } from "@tanstack/react-router";
import { MotionConfig } from "motion/react";
import { Toaster } from "sonner";
import { Home } from "./pages/Home";

const root = createRootRoute({
  component: () => (
    <MotionConfig reducedMotion="user">
      <Outlet />
      <Toaster position="top-center" toastOptions={{ style: { fontFamily: "inherit", fontSize: "1rem", borderRadius: "1rem" } }} />
    </MotionConfig>
  ),
  notFoundComponent: () => (
    <main className="grid min-h-dvh place-content-center gap-4 p-6">
      <h1 className="text-4xl font-extrabold">This page has come undone</h1>
      <p className="text-soft">The link is wrong, or the page has moved.</p>
      <a href="/" className="font-semibold underline">
        Go to the home page
      </a>
    </main>
  ),
});
const page = <T extends string>(path: T, load: () => Promise<{ default: () => React.ReactNode }>) =>
  createRoute({ getParentRoute: () => root, path }).lazy(async () => {
    const { createLazyRoute } = await import("@tanstack/react-router");
    return createLazyRoute(path as never)({ component: (await load()).default });
  });
const routes = [
  createRoute({ getParentRoute: () => root, path: "/", component: Home }),
  page("/demo", () => import("./pages/DemoPage")),
  page("/app/$", () => import("./pages/Account")),
  ...(["/help", "/quality", "/status", "/changes", "/privacy", "/terms"] as const).map((path) => page(path, () => import("./pages/Words"))),
];
function Broken() {
  return (
    <main className="grid min-h-dvh place-content-center gap-4 p-6">
      <h1 className="text-4xl font-extrabold">Something broke on this page</h1>
      <p className="text-soft">Nothing in your apps was changed by this.</p>
      <button type="button" className="justify-self-start font-semibold underline" onClick={() => location.reload()}>
        Load it again
      </button>
    </main>
  );
}
export const makeRouter = (history?: RouterHistory) => createRouter({ routeTree: root.addChildren(routes), ...(history && { history }), scrollRestoration: true, defaultPreload: "intent", defaultErrorComponent: Broken });

export const router = makeRouter();

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
