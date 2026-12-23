import { useNavigate, useRouterState } from "@tanstack/react-router";
import { type ReactNode, useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { ClientProvider, useLoaded, useWork } from "../client/context";
import { type ApiError, api, LiveClient } from "../client/live";
import { Assistants, InviteButton, KeepAccount, loadPeople, type Me, People, Settings, SharedWaiting, Welcome } from "../features/Account";
import { Apps } from "../features/Apps";
import { Developer } from "../features/Developer";
import { History } from "../features/History";
import { Limits } from "../features/Limits";
import { Now } from "../features/Now";
import { PAGES, type Page, Shell } from "../features/Shell";
import { Button, Trouble } from "../ui/kit";
import { Logo, TopBar } from "./Home";

const Frame = ({ children }: { children: ReactNode }) => (
  <div className="flex min-h-dvh flex-col bg-spruce text-white">
    <TopBar />
    <main className="grid flex-1 place-items-center px-4 pb-20">{children}</main>
  </div>
);

function Join({ code, me, refresh }: { code: string; me: Me; refresh: () => void }) {
  const [name, setName] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, work] = useWork();
  const go = useNavigate();
  useEffect(
    () =>
      void api<{ name: string }>("GET", `/people/invite/${encodeURIComponent(code)}`).then(
        (found) => setName(found.name),
        (error: Error) => setProblem(error.message),
      ),
    [code],
  );
  return (
    <Frame>
      <div className="grid w-full max-w-lg gap-5 rounded-3xl bg-sheet p-6 text-ink md:p-8">
        <h1 className="text-3xl font-extrabold">{name ? `${name} wants you as a second pair of eyes` : "An invitation"}</h1>
        {problem ? <Trouble message={problem} /> : <p className="text-lg text-soft">You'll be asked to approve certain things before their AI can do them. You see only those, nothing else of theirs.</p>}
        {!problem &&
          (me.user!.guest ? (
            <KeepAccount me={me} refresh={refresh} why="Keep an account first, so your approvals stay yours." />
          ) : (
            <Button
              kind="main"
              disabled={busy || !name}
              onClick={() =>
                work(() => api("POST", "/people/join", { code })).then((ok) => {
                  if (ok) void go({ to: "/app/$", params: { _splat: "" } });
                })
              }
            >
              Accept
            </Button>
          ))}
      </div>
    </Frame>
  );
}

/** Reached from an assistant's sign-in window. Hands this session over with a one-time code. */
function Connect() {
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    const query = new URLSearchParams(location.search);
    const back = query.get("back") ?? "";
    void (async () => {
      const { mcp } = await api<Me>("GET", "/me");
      // Only ever return to our own backend.
      if (!URL.canParse(back) || new URL(back).origin !== new URL(mcp).origin) throw new Error("This link isn't from Takeback.");
      const { code } = await api<{ code: string }>("POST", "/handoff", { state: query.get("state") });
      location.replace(`${back}?${new URLSearchParams({ code, next: query.get("next") ?? "" })}`);
    })().catch((error: Error) => setProblem(error.message));
  }, []);
  return (
    <Frame>
      <div className="w-full max-w-lg rounded-3xl bg-sheet p-6 text-ink">
        {problem ? (
          <Trouble message={problem} />
        ) : (
          <p role="status" className="text-lg">
            Taking you back to your assistant...
          </p>
        )}
      </div>
    </Frame>
  );
}

function SignedIn({ me, refresh, page }: { me: Me; refresh: () => void; page: Page }) {
  const [client] = useState(() => new LiveClient());
  const go = useNavigate();
  useEffect(() => {
    client.open();
    return () => client.close();
  }, [client]);
  const view = useSyncExternalStore((listener) => client.subscribe(listener), client.view);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 8_000);
    return () => clearTimeout(timer);
  }, []);
  if (!view) return <Frame>{slow ? <Trouble message="This is taking longer than it should." retry={() => void client.refresh().catch(() => undefined)} /> : <p role="status">Opening your account...</p>}</Frame>;
  return (
    <ClientProvider value={client}>
      <Shell
        page={page}
        go={(next) => void go({ to: next === "now" ? "/app" : `/app/${next}` } as never)}
        pages={Object.keys(PAGES) as Page[]}
        brand={
          <a href="/" className="mr-2 rounded-lg p-1 md:mb-6 md:px-2">
            <span className="max-md:[&_span]:text-[0]">
              <Logo />
            </span>
          </a>
        }
        render={(openers) => {
          switch (page) {
            case "history":
              return <History {...openers} />;
            case "limits":
              return <LiveLimits me={me} refresh={refresh} />;
            case "apps":
              return <Apps guest={me.user!.guest} keep={<KeepAccount me={me} refresh={refresh} why="Keep this account first, so nobody else can reach your real apps." />} />;
            case "assistants":
              return <Assistants me={me} />;
            case "people":
              return <People me={me} refresh={refresh} />;
            case "developer":
              return <Developer open={openers.open} />;
            case "settings":
              return <Settings me={me} refresh={refresh} />;
            default:
              return (
                <>
                  {!me.user!.guest && <SharedWaiting />}
                  <Now {...openers} />
                </>
              );
          }
        }}
      />
    </ClientProvider>
  );
}
function LiveLimits({ me, refresh }: { me: Me; refresh: () => void }) {
  const { data } = useLoaded(loadPeople, []);
  return (
    <Limits
      approvers={data?.approvers ?? []}
      invite={
        me.user!.guest ? (
          <KeepAccount me={me} refresh={refresh} why="Keep this account first, then invite someone." />
        ) : (
          <>
            <p>Nobody has accepted an invitation yet.</p>
            <InviteButton />
          </>
        )
      }
    />
  );
}

export default function Account() {
  const [me, setMe] = useState<Me | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const path = useRouterState({ select: (state) => state.location.pathname });
  const [, , first = "now", second = ""] = path.split("/");
  const refresh = useCallback(
    () =>
      void api<Me>("GET", "/me").then(
        (next) => {
          setMe(next);
          setProblem(null);
        },
        (error: ApiError) => setProblem(error.status === 0 ? error.message : "The signed-in app isn't reachable right now. The demo still works, because it runs in your browser."),
      ),
    [],
  );
  useEffect(refresh, [refresh]);
  if (problem)
    return (
      <Frame>
        <div className="grid w-full max-w-lg gap-4 rounded-3xl bg-sheet p-6 text-ink md:p-8">
          <h1 className="text-3xl font-extrabold">Can't reach Takeback</h1>
          <p className="text-lg">{problem}</p>
          <div className="flex gap-2">
            <Button kind="main" onClick={refresh}>
              Try again
            </Button>
            <a href="/demo" className="press inline-flex min-h-11 items-center rounded-xl border-[1.5px] border-line px-4 font-semibold">
              Open the demo
            </a>
          </div>
        </div>
      </Frame>
    );
  if (!me)
    return (
      <Frame>
        <p role="status">Loading...</p>
      </Frame>
    );
  if (!me.user)
    return (
      <Frame>
        <Welcome me={me} refresh={refresh} message={location.search.includes("problem=signin") ? "That sign-in didn't finish. Try again." : null} />
      </Frame>
    );
  if (first === "connect") return <Connect />;
  if (first === "join") return <Join code={second} me={me} refresh={refresh} />;
  return <SignedIn key={me.user.id} me={me} refresh={refresh} page={first in PAGES ? (first as Page) : "now"} />;
}
