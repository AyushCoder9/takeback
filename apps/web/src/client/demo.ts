import { type AccountView, type Action, answer, defaultSettings, detailsOf, Engine, type Fields, firstBreak, type Json, MemoryStore, replay, savedChat, savedTests, toTest, toTrace, viewOf } from "@takeback/core";
import { type Fault, findTask, sampleWorld, twins, World, type WorldData } from "@takeback/twins";
import type { Client } from "./types";

/** The real engine over pretend apps, entirely in this tab. Nothing is sent anywhere. */
export class DemoClient implements Client {
  readonly mode: "demo" | "preview" = "demo";
  private store = new MemoryStore();
  private data!: WorldData;
  private world!: World;
  private engine!: Engine;
  private off: string[] = [];
  private snapshot: AccountView | null = null;
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private n = 0;
  /** Added to the clock, so a visitor can jump ahead. */
  private ahead = 0;
  /** Pause between the assistant's steps, so its work can be followed. */
  pace = 90;

  constructor(private readonly start = Date.now()) {
    this.reset();
  }

  now = () => Date.now() + this.ahead;

  reset() {
    clearTimeout(this.timer);
    this.store = new MemoryStore();
    this.off = [];
    this.ahead = 0;
    this.data = sampleWorld(this.start);
    this.world = new World(this.data, () => this.changed());
    this.engine = new Engine({ store: this.store, connectors: () => this.connectors(), now: this.now, id: () => `demo-${++this.n}`, wake: (at) => this.wakeAt(at), changed: () => this.changed() });
    this.changed();
  }

  private connectors = () => twins(this.world).filter((connector) => !this.off.includes(connector.app));
  private wakeAt(at: number | null) {
    clearTimeout(this.timer);
    if (at !== null) this.timer = setTimeout(() => void this.engine.tick(), Math.min(Math.max(0, at - this.now()), 2 ** 30));
  }
  private changed() {
    this.snapshot = null;
    for (const listener of this.listeners) listener();
  }

  view() {
    this.snapshot ??= viewOf({
      engine: this.engine,
      store: this.store,
      apps: twins(this.world).map((connector) => ({ connector, mode: "practice" as const })),
      off: this.off,
      assistant: { ready: false, ownKey: false },
      intact: true,
      now: this.now(),
    });
    return this.snapshot;
  }
  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  list: Client["list"] = async (query) => this.store.list(query);
  details: Client["details"] = (id) => detailsOf(id, this.store, twins(this.world));
  decide(action: Action, approve: boolean, args?: Fields, by = "you") {
    return this.engine.resolve(action.id, { approve, hash: action.hash, by, ...(args && { args }) }).then((result) => result.action);
  }
  plan: Client["plan"] = (ids, dependents) => this.engine.plan(ids, dependents);
  undo: Client["undo"] = async (ids, { hash }, dependents) => (await this.engine.undo(ids, { hash, by: "you", includeDependents: dependents })).actions;
  settings: Client["settings"] = async (change) => {
    this.engine.configure(change);
    this.changed();
  };
  freeze: Client["freeze"] = async (frozen) => {
    this.engine.configure({ frozen });
    this.changed();
    if (!frozen) void this.engine.tick();
  };
  forget: Client["forget"] = async (tool, audience) => {
    this.store.setKv(`learn:${tool}:${audience}`, null);
    this.changed();
  };
  ask: Client["ask"] = async (question) => answer(question, this.store.list({ limit: 2_000 }), this.now(), -new Date().getTimezoneOffset());

  private say(from: "you" | "assistant", text: string) {
    this.store.setKv("chat", [...savedChat(this.store).slice(-39), { from, text, at: this.now() }] as unknown as Json);
    this.changed();
  }
  assist: Client["assist"] = async (request) => {
    this.say("you", request);
    const task = findTask(
      request,
      this.connectors().map((connector) => connector.app),
    );
    if (!task) return this.say("assistant", "In the demo I know the listed jobs. Pick one of them.");
    const run = `demo:${this.now()}`;
    const reply = await task.run(async (tool, args) => {
      if (this.pace) await new Promise((resolve) => setTimeout(resolve, this.pace));
      return this.engine.propose({ tool, args, agent: "Demo assistant", run, said: request });
    });
    this.say("assistant", reply);
  };

  switchApp: Client["switchApp"] = async (app, on) => {
    this.off = on ? this.off.filter((entry) => entry !== app) : [...this.off, app];
    this.changed();
  };
  practice: Client["practice"] = async () => structuredClone(this.data.items);
  editPractice: Client["editPractice"] = async (ref, change) => this.world.edit(ref, change);
  resetPractice: Client["resetPractice"] = async () => this.reset();

  saveTest: Client["saveTest"] = async (id, expect) => {
    const test = toTest(this.store.get(id)!, this.store.getPrivate(id), expect, id);
    this.store.setKv("tests", [...savedTests(this.store).filter((entry) => entry.id !== id), test] as unknown as Json);
    this.changed();
  };
  removeTest: Client["removeTest"] = async (id) => {
    this.store.setKv("tests", savedTests(this.store).filter((entry) => entry.id !== id) as unknown as Json);
    this.changed();
  };
  replay: Client["replay"] = async (run, rules) =>
    replay(
      this.store.list({ run }).map((action) => ({ action, saved: this.store.getPrivate(action.id) })),
      { ...defaultSettings(), learn: false, rules },
    ).map(({ action, was, now, changed }) => ({ id: action.id, summary: action.summary, was: was.verdict, now: now.verdict, reason: now.reason, changed }));
  trace: Client["trace"] = async (id) => toTrace(this.store.get(id)!, this.store.eventsOf(id));

  // ---- only in the demo ---------------------------------------------------------------------------

  jump(ms: number) {
    this.ahead += ms;
    return this.engine.tick().then(() => this.changed());
  }
  break(fault: Fault) {
    this.world.fault = fault;
  }
  logIsWhole = () => firstBreak(this.store.events()) === null;
}
