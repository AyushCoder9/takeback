import { useNavigate, useRouterState } from "@tanstack/react-router";
import { type ReactNode, useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { ClientProvider, useLoaded, useView, useWork } from "../client/context";
import { type ApiError, answerLocally, api, LiveClient } from "../client/live";
import { PreviewClient } from "../client/preview";
import type { Client } from "../client/types";
import { Assistants, InviteButton, KeepAccount, loadPeople, type Me, People, Settings, SharedWaiting, Welcome } from "../features/Account";
import { Apps } from "../features/Apps";
import { Developer } from "../features/Developer";
import { History } from "../features/History";
import { Limits } from "../features/Limits";
import { Now, WaitingCard } from "../features/Now";
import { PAGES, type Page, Shell } from "../features/Shell";
import { Button, Section, Trouble } from "../ui/kit";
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
  return <Screens client={client} me={me} refresh={refresh} page={page} />;
}

/** Every screen of the app, for a real account or the preview. */
function Screens({ client, me, refresh, page, notice, now }: { client: Client; me: Me; refresh: () => void; page: Page; notice?: ReactNode; now?: () => number }) {
  const go = useNavigate();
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
        {...(now && { now })}
        notice={notice}
        render={(openers) => {
          switch (page) {
            case "history":
              return <History {...openers} />;
            case "limits":
              return <LiveLimits me={me} refresh={refresh} />;
            case "apps":
              return <Apps guest={me.user!.guest} installs={me.installs ?? []} keep={<KeepAccount me={me} refresh={refresh} why="Keep this account first, so nobody else can reach your real apps." />} />;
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
                  {client instanceof PreviewClient ? <OtherPhone client={client} /> : !me.user!.guest && <SharedWaiting />}
                  <Now {...openers} />
                </>
              );
          }
        }}
      />
    </ClientProvider>
  );
}
const VISITOR: Me = { user: { id: "preview", name: "You", guest: false }, providers: [], pushKey: null, mcp: "" };

/** In the preview nobody else is there to answer, so the visitor plays both people. */
function OtherPhone({ client }: { client: PreviewClient }) {
  const asked = useView().waiting.filter((action) => action.decision.needs === "mum");
  if (!asked.length) return null;
  return (
    <div className="mb-10">
      <Section title="On Mum's phone" hint="In the preview, you answer for her too.">
        {asked.map((action) => (
          <WaitingCard key={action.id} action={action} now={client.now} canDecide decide={(approve) => client.decide(action, approve, undefined, "mum")} />
        ))}
      </Section>
    </div>
  );
}

function Preview({ page }: { page: Page }) {
  const [client] = useState(() => new PreviewClient());
  const [ready, setReady] = useState(false);
  useEffect(() => {
    answerLocally(client.answer);
    void client.fill().then(() => setReady(true));
    return () => answerLocally(null);
  }, [client]);
  if (!ready)
    return (
      <Frame>
        <p role="status">Opening the preview...</p>
      </Frame>
    );
  return (
    <Screens
      client={client}
      me={VISITOR}
      refresh={() => undefined}
      page={page}
      now={client.now}
      notice={
        <p role="note" className="mb-6 rounded-xl bg-sunk px-4 py-3">
          <strong>This is a preview.</strong> Accounts aren't open yet, so you're using sample data in this browser. Reloading starts it again.
        </p>
      }
    />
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
  const [preview, setPreview] = useState(false);
  const path = useRouterState({ select: (state) => state.location.pathname });
  const [, , first = "now", second = ""] = path.split("/");
  const refresh = useCallback(
    () =>
      void api<Me>("GET", "/me").then(
        (next) => {
          setMe(next);
          setProblem(null);
        },
        (error: ApiError) =>
          // Only when there is no server at all. During an outage, sample data could be mistaken for someone's account.
          error.status === 404 && error.code === "unavailable" ? setPreview(true) : setProblem(error.status === 0 ? error.message : "The signed-in app isn't reachable right now. The demo still works, because it runs in your browser."),
      ),
    [],
  );
  useEffect(refresh, [refresh]);
  if (preview && first !== "connect" && first !== "join") return <Preview page={first in PAGES ? (first as Page) : "now"} />;
  if (problem || preview)
    return (
      <Frame>
        <div className="grid w-full max-w-lg gap-4 rounded-3xl bg-sheet p-6 text-ink md:p-8">
          <h1 className="text-3xl font-extrabold">Can't reach Takeback</h1>
          <p className="text-lg">{problem ?? "Accounts aren't open yet, so this link can't be used."}</p>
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
