import { ArrowClockwise, Check, FastForward, WifiSlash } from "@phosphor-icons/react";
import type { WorldData } from "@takeback/twins";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ClientProvider, useWork } from "../client/context";
import { DemoClient } from "../client/demo";
import { Apps } from "../features/Apps";
import { Developer } from "../features/Developer";
import { History } from "../features/History";
import { Limits } from "../features/Limits";
import { Now, WaitingCard } from "../features/Now";
import { type Page, Shell } from "../features/Shell";
import { Button, cx } from "../ui/kit";
import { Pretend, type Tab } from "./Pretend";

interface Scene {
  id: string;
  title: string;
  tab: Tab;
  job: string;
  try: string;
  before?: (client: DemoClient) => Promise<void> | void;
  phone?: boolean;
}
const SCENES: Scene[] = [
  { id: "calendar", title: "Clean up my calendar", tab: "calendar", job: "Clean up my calendar", try: "34 events go, and 6 with guests wait for you. Approve those, open History, search for Priya, and take back only hers." },
  { id: "edited", title: "You edited it since", tab: "calendar", job: "Move my gym session", try: "Click the Swim event and rename it yourself. Then undo what your AI did. The time goes back, and your new name stays." },
  { id: "sneaky", title: "The sneaky email", tab: "mail", job: "Tidy my inbox", try: "One email hides an order for your AI. Read the sentence that caused it, then say no." },
  { id: "dinner", title: "Dinner needs a second yes", tab: "food", job: "Order dinner", phone: true, try: "You asked Mum to approve anything that costs money. Answer on her phone.", before: (client) => client.settings({ rules: [{ id: "mum", kind: "second_person", about: "money", who: "mum", name: "Mum" }] }) },
  {
    id: "pay",
    title: "One zero too many",
    tab: "pay",
    job: "Pay the logo invoice",
    try: "Your AI read 12,000 as 120,000. Your budget stopped it. Change the budget in Limits, then try again.",
    before: (client) => client.settings({ rules: [{ id: "budget", kind: "budget", amount: 2_000_000, currency: "INR", per: "day" }] }),
  },
  { id: "lost", title: "The lost reply", tab: "files", job: "Write a shopping list", try: "The connection drops right after the change. Takeback looks at the file before doing anything, so milk is never added twice.", before: (client) => client.break("lost") },
  { id: "build", title: "The broken build", tab: "github", job: "Fix the checkout bug", try: "Tax became 1,800%. Undo the change to price.ts and keep the other two files.", before: (client) => client.settings({ rules: [{ id: "fast", kind: "wait", app: "github", seconds: 0 }] }) },
];
const FEATURES: { id: string; label: string }[] = [
  { id: "job", label: "Give the AI a job" },
  { id: "decide", label: "Approve or stop something" },
  { id: "undo", label: "Undo one thing" },
  { id: "limit", label: "Set a limit" },
  { id: "ask", label: "Ask about the past" },
  { id: "wait", label: "Skip a wait" },
  { id: "freeze", label: "Stop everything" },
  { id: "replay", label: "Replay a session" },
];
const PAGES: Page[] = ["now", "history", "limits", "apps", "developer"];

/** The whole product with pretend apps, running in this tab. */
export function Demo({ tall }: { tall?: boolean }) {
  const [client] = useState(() => new DemoClient());
  const [scene, setScene] = useState(SCENES[0]!);
  const [page, setPage] = useState<Page>("now");
  const [tab, setTab] = useState<Tab>("calendar");
  const [side, setSide] = useState<"apps" | "takeback">("takeback");
  const [items, setItems] = useState<WorldData["items"]>({});
  const [used, setUsed] = useState<Set<string>>(new Set());
  const [busy, work] = useWork();
  const [round, setRound] = useState(0);
  const view = useSyncExternalStore(
    (listener) => client.subscribe(listener),
    () => client.view(),
  );

  useEffect(() => {
    let queued = false;
    const load = () => {
      queued = false;
      void client.practice().then(setItems);
    };
    load();
    return client.subscribe(() => {
      if (queued) return;
      queued = true;
      setTimeout(load, 60);
    });
  }, [client]);
  // Watching the client is enough to know which features were tried.
  const tracked = useMemo(() => {
    const mark = (name: string) => setUsed((old) => (old.has(name) ? old : new Set([...old, name])));
    const wrap = <K extends "assist" | "decide" | "undo" | "settings" | "ask" | "freeze" | "replay" | "jump">(key: K, name: string) => ({
      [key]: (...args: unknown[]) => {
        mark(name);
        return (client[key] as (...rest: unknown[]) => unknown).apply(client, args);
      },
    });
    return Object.assign(
      Object.create(client) as DemoClient,
      { view: () => client.view(), subscribe: (listener: () => void) => client.subscribe(listener) },
      wrap("assist", "job"),
      wrap("decide", "decide"),
      wrap("undo", "undo"),
      wrap("settings", "limit"),
      wrap("ask", "ask"),
      wrap("freeze", "freeze"),
      wrap("replay", "replay"),
      wrap("jump", "wait"),
    );
  }, [client]);

  const play = (next: Scene) =>
    work(async () => {
      client.reset();
      setRound((n) => n + 1);
      setScene(next);
      setTab(next.tab);
      setPage("now");
      await next.before?.(client);
      await tracked.assist(next.job);
    });
  const soonest = Math.min(...view.waiting.flatMap((action) => (action.status === "held" && action.due ? [action.due] : [])), ...view.recent.flatMap((action) => (action.status === "unknown" && action.due ? [action.due] : [])));
  const phone = view.waiting.find((action) => action.decision.needs === "mum");

  return (
    <ClientProvider value={tracked}>
      <div className="grid gap-4">
        <div role="group" aria-label="Scenes" className="flex gap-2 overflow-x-auto pb-1">
          {SCENES.map((entry) => (
            <button
              key={entry.id}
              type="button"
              aria-disabled={busy}
              aria-pressed={scene.id === entry.id && round > 0}
              onClick={() => !busy && play(entry)}
              className={cx("press min-h-11 shrink-0 rounded-xl border-2 px-4 font-semibold", scene.id === entry.id && round > 0 ? "border-frost bg-frost text-spruce" : "border-[#4f827a] text-white hover:border-frost")}
            >
              {entry.title}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-white">
          <p className="min-w-0 flex-1 basis-80 text-lg" aria-live="polite">
            {round ? scene.try : "Pick a scene. Your AI gets to work on pretend apps, and you decide what sticks."}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button small disabled={!Number.isFinite(soonest)} onClick={() => work(() => tracked.jump(soonest - client.now() + 500))} className="text-ink">
              <FastForward size={18} weight="fill" />
              Skip the wait
            </Button>
            <Button small onClick={() => client.break("lost")} className="text-ink" title="The next change happens, but its reply is lost">
              <WifiSlash size={18} />
              Drop the next reply
            </Button>
            <Button
              small
              onClick={() => {
                client.reset();
                setRound(0);
                setPage("now");
              }}
              className="text-ink"
            >
              <ArrowClockwise size={18} />
              Start over
            </Button>
          </div>
        </div>
        <div className="flex gap-1 rounded-xl bg-spruce-deep p-1 lg:hidden">
          {(["takeback", "apps"] as const).map((id) => (
            <button key={id} type="button" aria-pressed={side === id} onClick={() => setSide(id)} className={cx("press min-h-11 flex-1 rounded-lg font-semibold", side === id ? "bg-frost text-spruce" : "text-white")}>
              {id === "apps" ? "The pretend apps" : "Takeback"}
            </button>
          ))}
        </div>
        <div className={cx("grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]", tall ? "lg:h-[calc(100dvh-13rem)] lg:min-h-[36rem]" : "lg:h-[46rem]")}>
          <div className={cx("min-h-0 overflow-y-auto overscroll-contain rounded-3xl bg-ground p-4 text-ink max-lg:max-h-[80dvh]", side !== "apps" && "max-lg:hidden")}>
            {scene.phone && round > 0 && (
              <div className="mx-auto mb-6 max-w-sm rounded-[2rem] border-8 border-ink bg-ground p-3">
                <p className="mb-3 text-center font-bold">Mum's phone</p>
                {phone ? (
                  <WaitingCard
                    action={phone}
                    now={client.now}
                    canDecide
                    decide={(approve) => {
                      setUsed((old) => new Set([...old, "decide"]));
                      return client.decide(phone, approve, undefined, "mum");
                    }}
                  />
                ) : (
                  <p className="py-8 text-center text-soft">Nothing to approve.</p>
                )}
              </div>
            )}
            <Pretend items={items} edit={(ref, change) => void client.editPractice(ref, change)} tab={tab} onTab={setTab} />
          </div>
          <div className={cx("flex min-h-0 flex-col overflow-hidden rounded-3xl max-lg:max-h-[85dvh]", side !== "takeback" && "max-lg:hidden")}>
            <Shell
              framed
              page={page}
              go={setPage}
              pages={PAGES}
              now={client.now}
              render={(openers) => (page === "history" ? <History {...openers} /> : page === "limits" ? <Limits approvers={[{ id: "mum", name: "Mum" }]} /> : page === "apps" ? <Apps /> : page === "developer" ? <Developer open={openers.open} /> : <Now {...openers} />)}
            />
          </div>
        </div>
        <ul className="flex flex-wrap gap-x-5 gap-y-1 text-[#cfe0dc]" aria-label="What you have tried">
          {FEATURES.map(({ id, label }) => (
            <li key={id} className={cx("flex items-center gap-2", used.has(id) && "font-semibold text-white")}>
              <span className={cx("grid size-5 place-items-center rounded-full border-2", used.has(id) ? "border-rose bg-rose" : "border-[#4f827a]")}>{used.has(id) && <Check size={12} weight="bold" />}</span>
              {label}
              <span className="sr-only">{used.has(id) ? "(tried)" : "(not tried yet)"}</span>
            </li>
          ))}
        </ul>
        <p className="text-[#cfe0dc]">Sample people, sample data. Everything runs in this tab, and nothing is sent anywhere.</p>
      </div>
    </ClientProvider>
  );
}
