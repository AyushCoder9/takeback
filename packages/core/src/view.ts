import type { Engine } from "./engine";
import { Refused } from "./engine";
import { type Details, runTest, type SavedTest } from "./insight";
import { hasLearned, type Tally } from "./policy";
import type { Action, Connector, Json, Rule, Store } from "./types";

export interface AppView {
  app: string;
  label: string;
  /** `practice` apps are pretend and live inside the account. */
  mode: "practice" | "real";
  on: boolean;
  who?: string;
  tools: { name: string; title: string; readOnly: boolean }[];
}

/** What a signed-in screen shows. The browser demo produces exactly the same shape. */
export interface AccountView {
  frozen: boolean;
  settings: { rules: Rule[]; learn: boolean; keepDays: number };
  apps: AppView[];
  waiting: Action[];
  recent: Action[];
  total: number;
  learned: { tool: string; audience: string; yes: number }[];
  tests: (SavedTest & { pass: boolean; got: string })[];
  assistant: { ready: boolean; ownKey: boolean };
  /** The chat with the built-in assistant, newest last. */
  chat: { from: "you" | "assistant"; text: string; at: number }[];
  /** Whether the event log is unbroken. */
  intact: boolean;
}

interface ViewSource {
  engine: Engine;
  store: Store;
  apps: { connector: Connector; mode: "practice" | "real"; who?: string }[];
  off: string[];
  assistant: AccountView["assistant"];
  intact: boolean;
  now: number;
}

export const savedTests = (store: Store) => (store.getKv<Json>("tests") ?? []) as unknown as SavedTest[];
export const savedChat = (store: Store) => (store.getKv<Json>("chat") ?? []) as unknown as AccountView["chat"];

export function viewOf({ engine, store, apps, off, assistant, intact, now }: ViewSource): AccountView {
  const { frozen, ...settings } = engine.settings();
  return {
    frozen,
    settings,
    assistant,
    intact,
    apps: apps.map(({ connector, mode, who }) => ({
      app: connector.app,
      label: connector.label,
      mode,
      on: !off.includes(connector.app),
      ...(who && { who }),
      tools: connector.tools.map(({ name, title, readOnly }) => ({ name, title, readOnly })),
    })),
    waiting: store.list({ status: ["held", "asking"], limit: 200 }),
    recent: store.list({ limit: 150 }).filter((action) => action.level !== "R0"),
    total: store.count(),
    learned: store.keys("learn:").flatMap((key) => {
      const [, tool, audience] = key.split(":");
      const tally = store.getKv<Json>(key) as unknown as Tally;
      return hasLearned(tally) ? [{ tool: tool!, audience: audience!, yes: tally.yes }] : [];
    }),
    tests: savedTests(store).map((test) => {
      const { pass, decision } = runTest(test, engine.settings(), now);
      return { ...test, pass, got: decision.verdict };
    }),
    chat: savedChat(store),
  };
}

/** One action with its contents, and how each item looks at this moment. */
export async function detailsOf(id: string, store: Store, connectors: readonly Connector[]): Promise<Details> {
  const action = store.get(id);
  if (!action) throw new Refused("not_found", "There is no such action.");
  const saved = store.getPrivate(id);
  const connector = connectors.find((candidate) => candidate.app === action.app);
  const effects = await Promise.all((saved?.effects ?? []).slice(0, 50).map(async ({ ref, before, after }) => ({ name: ref.id, kind: ref.kind, before, after, now: connector ? await connector.snapshot(ref).catch(() => null) : null })));
  return { action, args: saved?.args ?? null, output: saved?.output ?? null, effects, events: store.eventsOf(id) };
}
