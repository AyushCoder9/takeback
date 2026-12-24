import { DurableObject } from "cloudflare:workers";
import { gcalLive, gdriveLive, githubLive, githubWho, gmailLive, googleWho, paypalSandbox, paypalWho, slackLive, slackWho } from "@takeback/apps/live";
import { type AccountView, type Action, type ActionQuery, answer, type Connector, type Details, defaultSettings, detailsOf, Engine, type Fields, firstBreak, type Json, Refused, Rejected, type Rule, replay, type SavedTest, type Settings, savedChat, savedTests, toTest, toTrace, UNDO_TOOL, viewOf } from "@takeback/core";
import { findTask, sampleWorld, twins, World, type WorldData } from "@takeback/twins";
import { converse, ownKey, PROVIDERS, workersAi } from "./assistant";
import { count, type Env } from "./env";
import { installationAccount, installationToken, type Outside } from "./github";
import { sendPush } from "./push";
import { masterKey, newKey, open, seal } from "./seal";
import { SqlStore } from "./store";

export type Answer<T> = { ok: true; value: T } | { ok: false; code: string; message: string };
type Secret = { token: string } | { id: string; secret: string } | { installation: number } | { google: string };
interface Connection {
  secret: Secret;
  who: string;
}

const REAL = ["github", "slack", "paypal", "gcal", "gmail", "gdrive"] as const;
export const GOOGLE_APPS = ["gcal", "gmail", "gdrive"] as const;
/** A practice app steps aside once the real one is connected. */
const STANDS_IN: Record<string, string> = { github: "github", slack: "chat", paypal: "pay", gcal: "calendar", gmail: "mail", gdrive: "files" };
const PER_MINUTE = 120;
const PER_DAY = 3_000;
const MODEL_CALLS_A_DAY = 100;
const MODEL_RUNS_EACH = 5;
const RUN_GAP = 30 * 60_000;

/** One account: its ledger, its connected apps and its timers. Everything about it happens here, in order. */
export class Ledger extends DurableObject<Env> {
  private store!: SqlStore;
  private engine!: Engine;
  private world: World | null = null;
  private live: Connector[] | null = null;
  private alarmAt: number | null = null;
  private recentCalls: number[] = [];
  private intact: { seq: number; ok: boolean } | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void ctx.blockConcurrencyWhile(async () => {
      this.alarmAt = await ctx.storage.getAlarm();
      this.open();
    });
  }

  private open() {
    const { sql } = this.ctx.storage;
    sql.exec("CREATE TABLE IF NOT EXISTS account (one INTEGER PRIMARY KEY CHECK (one = 1), key BLOB NOT NULL, owner TEXT)");
    const master = masterKey(this.env.MASTER_KEY);
    let row = sql.exec<{ key: ArrayBuffer }>("SELECT key FROM account").toArray()[0];
    if (!row) {
      // Each account has its own key, itself locked with the master key. Deleting it makes the contents unreadable.
      sql.exec("INSERT INTO account (one, key) VALUES (1, ?)", seal(master, JSON.stringify([...newKey()])));
      row = sql.exec<{ key: ArrayBuffer }>("SELECT key FROM account").one();
    }
    this.store = new SqlStore(sql, Uint8Array.from(JSON.parse(open(master, new Uint8Array(row.key))) as number[]));
    this.engine = new Engine({
      store: this.store,
      connectors: () => this.connectors(),
      now: () => Date.now(),
      id: () => crypto.randomUUID(),
      wake: (at) => this.wakeAt(at),
      changed: (action) => this.announce(action),
    });
  }

  // ---- timers and live updates ------------------------------------------------------------------

  private wakeAt(at: number | null) {
    const next = Math.min(at ?? Infinity, this.store.nextExpiry() ?? Infinity);
    if (next === Infinity || this.alarmAt === next) return;
    this.alarmAt = next;
    void this.ctx.storage.setAlarm(next);
  }

  override async alarm() {
    this.alarmAt = null;
    await this.engine.tick();
  }

  private send(message: unknown) {
    const text = JSON.stringify(message);
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(text);
      } catch {
        // The socket is closing. The browser reconnects by itself.
      }
    }
  }

  private announce(action: Action) {
    if (action.level === "R0") return;
    this.send({ type: "action", action });
    const asks = (action.status === "asking" || action.status === "held") && !action.decidedBy;
    if (asks) this.ctx.waitUntil(this.notify(action));
  }

  private async notify(action: Action) {
    const owner = this.owner();
    if (!owner) return;
    if (action.decision.needs) this.ctx.waitUntil(sendPush(this.env, action.decision.needs));
    // Someone looking at the page already sees it.
    if (!this.ctx.getWebSockets().length) await sendPush(this.env, owner);
  }

  private owner() {
    return this.ctx.storage.sql.exec<{ owner: string | null }>("SELECT owner FROM account").one().owner;
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("upgrade") !== "websocket") return new Response("Expected a WebSocket.", { status: 426 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    return new Response(null, { status: 101, webSocket: client });
  }
  override webSocketMessage() {}
  override webSocketClose(socket: WebSocket, code: number) {
    // 1005 and 1006 describe a missing code and may not be sent back.
    socket.close(code === 1005 || code === 1006 ? 1000 : code);
  }

  /** Turns expected refusals into answers, so they cross the network with their meaning intact. */
  private async answer<T>(work: () => Promise<T> | T): Promise<Answer<T>> {
    try {
      return { ok: true, value: await work() };
    } catch (error) {
      if (error instanceof Refused) return { ok: false, code: error.code, message: error.message };
      if (error instanceof Rejected) return { ok: false, code: "invalid", message: error.message };
      console.error("ledger", error instanceof Error ? error.message : error);
      return { ok: false, code: "app_error", message: "The app didn't answer properly. Try again in a moment." };
    }
  }

  // ---- apps -------------------------------------------------------------------------------------

  private practice(): World {
    if (!this.world) {
      const saved = this.store.getKv<Json>("world") as unknown as WorldData | null;
      const data = saved ?? sampleWorld(Date.now());
      this.world = new World(data, () => this.store.setKv("world", data as unknown as Json));
      if (!saved) this.store.setKv("world", data as unknown as Json);
    }
    return this.world;
  }

  private connection = (app: string) => this.store.getKv<Json>(`connection:${app}`) as unknown as Connection | null;

  private allApps(): { connector: Connector; mode: "practice" | "real"; who?: string }[] {
    this.live ??= REAL.flatMap((app) => {
      const connection = this.connection(app);
      return connection ? [this.build(app, connection.secret)] : [];
    });
    const replaced = new Set(this.live.map((connector) => STANDS_IN[connector.app]));
    return [
      ...this.live.map((connector) => ({ connector, mode: "real" as const, who: this.connection(connector.app)?.who ?? "" })),
      ...twins(this.practice())
        .filter((connector) => !replaced.has(connector.app))
        .map((connector) => ({ connector, mode: "practice" as const })),
    ];
  }

  private connectors(): Connector[] {
    const off = this.off();
    return this.allApps()
      .map((entry) => entry.connector)
      .filter((connector) => !off.includes(connector.app));
  }
  private off = () => (this.store.getKv<Json>("off") as string[] | null) ?? [];

  private passes = new Map<number, { token: string; expires: number }>();
  /** GitHub App tokens last an hour. One is kept until five minutes before it runs out. */
  private async pass(installation: number): Promise<string> {
    const kept = this.passes.get(installation);
    if (kept && kept.expires - Date.now() > 300_000) return kept.token;
    const fresh = await installationToken(this.env, installation);
    this.passes.set(installation, fresh);
    return fresh.token;
  }

  private access = new Map<string, { token: string; expires: number }>();
  /** Google access tokens last an hour. The refresh token stays encrypted in this account's store. */
  private async googleAccess(refresh: string): Promise<string> {
    const kept = this.access.get(refresh);
    if (kept && kept.expires - Date.now() > 120_000) return kept.token;
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refresh, client_id: this.env.GOOGLE_AGENT_ID ?? "", client_secret: this.env.GOOGLE_AGENT_SECRET ?? "" }),
    });
    const reply = (await response.json()) as { access_token?: string; expires_in?: number; error?: string };
    if (reply.error === "invalid_grant") throw new Rejected("Google no longer accepts this connection. Connect Google again in Takeback.");
    if (!reply.access_token) throw new Error(`Google sign-in refresh failed: ${response.status}`);
    this.access.set(refresh, { token: reply.access_token, expires: Date.now() + (reply.expires_in ?? 3_600) * 1000 });
    return reply.access_token;
  }

  private build(app: string, secret: Secret): Connector {
    if ("google" in secret) {
      const token = () => this.googleAccess(secret.google);
      return app === "gcal" ? gcalLive(token) : app === "gmail" ? gmailLive(token) : gdriveLive(token);
    }
    if ("installation" in secret) return githubLive(() => this.pass(secret.installation));
    if ("id" in secret) return paypalSandbox(secret.id, secret.secret);
    return app === "github" ? githubLive(secret.token) : slackLive(secret.token);
  }

  addConnection(app: string, secret: Secret): Promise<Answer<string>> {
    return this.answer(async () => {
      if (!REAL.includes(app as (typeof REAL)[number])) throw new Refused("invalid", "That app can't be connected.");
      const who =
        "google" in secret ? await googleWho(await this.googleAccess(secret.google)) : "installation" in secret ? await installationAccount(this.env, secret.installation) : "id" in secret ? await paypalWho(secret.id, secret.secret) : app === "github" ? await githubWho(secret.token) : await slackWho(secret.token);
      this.store.setKv(`connection:${app}`, { secret, who } as unknown as Json);
      this.live = null;
      this.send({ type: "view" });
      return who;
    });
  }

  /** Changes made in an app directly, not through Takeback. Shown so nothing is a surprise at undo time. */
  noteOutside(note: Outside): Promise<Answer<null>> {
    return this.answer(() => {
      this.store.setKv("outside", [note, ...this.outside()].slice(0, 30) as unknown as Json);
      this.send({ type: "view" });
      return null;
    });
  }
  outside = () => (this.store.getKv<Json>("outside") as unknown as Outside[] | null) ?? [];
  outsideChanges(): Promise<Answer<Outside[]>> {
    return this.answer(() => this.outside());
  }
  connectedTo(app: string): Promise<Answer<Secret | null>> {
    return this.answer(() => this.connection(app)?.secret ?? null);
  }

  removeConnection(app: string): Promise<Answer<null>> {
    return this.answer(async () => {
      const gone = this.connection(app)?.secret;
      this.store.setKv(`connection:${app}`, null);
      // The last Google app to go also ends Google's permission, so nothing is left behind.
      if (gone && "google" in gone && !GOOGLE_APPS.some((other) => this.connection(other))) await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(gone.google)}`, { method: "POST" }).catch(() => undefined);
      this.live = null;
      this.send({ type: "view" });
      return null;
    });
  }

  switchApp(app: string, on: boolean): Promise<Answer<null>> {
    return this.answer(() => {
      const off = new Set(this.off());
      if (on) off.delete(app);
      else off.add(app);
      this.store.setKv("off", [...off]);
      this.send({ type: "view" });
      return null;
    });
  }

  resetPractice(): Promise<Answer<null>> {
    return this.answer(() => {
      this.world = null;
      this.store.setKv("world", sampleWorld(Date.now()) as unknown as Json);
      this.send({ type: "view" });
      return null;
    });
  }

  /** What the pretend apps contain, for the practice screen. */
  practiceItems(): Promise<Answer<WorldData["items"]>> {
    return this.answer(() => this.practice().data.items);
  }
  editPractice(ref: { app: string; kind: string; id: string }, change: Fields): Promise<Answer<null>> {
    return this.answer(() => {
      this.practice().edit(ref, change);
      return null;
    });
  }

  // ---- reading ----------------------------------------------------------------------------------

  async start(owner: string): Promise<void> {
    this.ctx.storage.sql.exec("UPDATE account SET owner = ?", owner);
  }

  private checkLog(): boolean {
    const last = this.store.lastEvent()?.seq ?? 0;
    // ponytail: checks the whole log when it grew by 200 or on first load. Check from a saved point if logs pass 100k events.
    if (!this.intact?.ok || last - this.intact.seq > 200) this.intact = { seq: last, ok: firstBreak(this.store.events()) === null };
    return this.intact.ok;
  }

  view(): Promise<Answer<AccountView>> {
    return this.answer(() => {
      const own = this.store.getKv<Json>("model");
      return viewOf({ engine: this.engine, store: this.store, apps: this.allApps(), off: this.off(), assistant: { ready: !!own || !!this.env.AI, ownKey: !!own }, intact: this.checkLog(), now: Date.now() });
    });
  }

  list(query: ActionQuery): Promise<Answer<Action[]>> {
    return this.answer(() => this.store.list({ ...query, limit: Math.min(query.limit ?? 100, 200) }));
  }

  details(id: string): Promise<Answer<Details>> {
    return this.answer(() =>
      detailsOf(
        id,
        this.store,
        this.allApps().map((entry) => entry.connector),
      ),
    );
  }

  ask(question: string, offset: number): Promise<Answer<ReturnType<typeof answer>>> {
    return this.answer(() => {
      const found = answer(question, this.store.list({ limit: 2_000 }), Date.now(), offset);
      return { ...found, actions: found.actions.slice(0, 100) };
    });
  }

  // ---- acting -----------------------------------------------------------------------------------

  /** Keeps one busy agent from using up everyone's free allowance. */
  private pace() {
    // A token can outlive its account by an hour. It must not bring the account back.
    if (!this.owner()) throw new Refused("not_found", "This account no longer exists.");
    const now = Date.now();
    this.recentCalls = this.recentCalls.filter((at) => at > now - 60_000);
    const key = `calls:${new Date(now).toISOString().slice(0, 10)}`;
    const today = (this.store.getKv<number>(key) ?? 0) + 1;
    if (this.recentCalls.length >= PER_MINUTE) throw new Refused("not_allowed", "Too many actions at once. Wait a minute.");
    if (today > PER_DAY) throw new Refused("not_allowed", "This account has reached today's limit.");
    this.recentCalls.push(now);
    this.store.setKv(key, today);
  }

  /** The tools an outside assistant can see. */
  tools(): Promise<Answer<{ name: string; title: string; description: string; readOnly: boolean; input: Json }[]>> {
    return this.answer(() => this.connectors().flatMap((connector) => connector.tools.map(({ name, title, description, readOnly, input }) => ({ name, title, description, readOnly, input }))));
  }

  propose(agent: string, tool: string, args: Fields): Promise<Answer<{ action: Action; output?: Json }>> {
    return this.answer(async () => {
      this.pace();
      const last = this.store.getKv<Json>(`run:${agent}`) as unknown as { id: string; at: number } | null;
      const now = Date.now();
      const run = last && now - last.at < RUN_GAP ? last.id : `${agent}:${now}`;
      if (run !== last?.id || now - last.at > 60_000) this.store.setKv(`run:${agent}`, { id: run, at: now });
      return this.engine.propose({ tool, args, agent, run });
    });
  }

  askUndo(agent: string, actions: string[], dependents: boolean) {
    return this.propose(agent, UNDO_TOOL, { actions, include_dependents: dependents });
  }

  decide(id: string, choice: { approve: boolean; hash: string; by: string; args?: Fields }): Promise<Answer<Action>> {
    return this.answer(async () => (await this.engine.resolve(id, choice)).action);
  }

  plan(ids: string[], dependents: boolean) {
    return this.answer(() => this.engine.plan(ids, dependents));
  }
  undo(ids: string[], hash: string, by: string, dependents: boolean) {
    return this.answer(() => this.engine.undo(ids, { hash, by, includeDependents: dependents }));
  }

  configure(change: { rules?: Rule[]; learn?: boolean; keepDays?: number }): Promise<Answer<Settings>> {
    return this.answer(() => {
      const settings = this.engine.configure(change);
      this.send({ type: "view" });
      return settings;
    });
  }
  freeze(frozen: boolean): Promise<Answer<Settings>> {
    return this.answer(async () => {
      const settings = this.engine.configure({ frozen });
      this.send({ type: "view" });
      if (!frozen) this.ctx.waitUntil(this.engine.tick());
      return settings;
    });
  }
  forget(tool: string, audience: string): Promise<Answer<null>> {
    return this.answer(() => {
      this.store.setKv(`learn:${tool}:${audience}`, null);
      this.send({ type: "view" });
      return null;
    });
  }

  // ---- the built-in assistant ---------------------------------------------------------------------

  setModel(model: { provider: string; key: string } | null): Promise<Answer<null>> {
    return this.answer(() => {
      if (model && !PROVIDERS[model.provider]) throw new Refused("invalid", "Choose one of the listed providers.");
      this.store.setKv("model", model);
      this.send({ type: "view" });
      return null;
    });
  }

  private say(from: "you" | "assistant", text: string) {
    const chat = savedChat(this.store).slice(-39);
    chat.push({ from, text, at: Date.now() });
    this.store.setKv("chat", chat as unknown as Json);
    this.send({ type: "chat", chat });
  }

  assist(request: string): Promise<Answer<string>> {
    return this.answer(async () => {
      this.say("you", request);
      const run = `assistant:${Date.now()}`;
      const call = (tool: string, args: Fields) => {
        this.pace();
        return this.engine.propose({ tool, args, agent: "Takeback assistant", run, said: request });
      };
      const reply = await this.work(request, call);
      this.say("assistant", reply);
      return reply;
    });
  }

  private async work(request: string, call: Parameters<typeof converse>[3]): Promise<string> {
    const connectors = this.connectors();
    const task = findTask(
      request,
      this.allApps()
        .filter((entry) => entry.mode === "practice")
        .map((entry) => entry.connector.app)
        .filter((app) => connectors.some((connector) => connector.app === app)),
    );
    const own = this.store.getKv<Json>("model") as unknown as { provider: string; key: string } | null;
    if (!own && task) return task.run(call);
    const canned = "I can only do the listed jobs right now. Pick one, or add your own model key in Settings.";
    if (!own) {
      if (!this.env.AI) return canned;
      const key = `assists:${new Date().toISOString().slice(0, 10)}`;
      const used = this.store.getKv<number>(key) ?? 0;
      if (used >= MODEL_RUNS_EACH) return "You have used today's free assistant time. Add your own model key in Settings, or pick one of the listed jobs.";
      if ((await count(this.env.DB, "model_calls")) > MODEL_CALLS_A_DAY) return `Today's shared assistant time is used up. ${canned}`;
      this.store.setKv(key, used + 1);
    }
    const brain = own ? ownKey(own.provider, own.key) : workersAi(this.env.AI!);
    try {
      return await converse(
        brain,
        request,
        connectors.flatMap((connector) => [...connector.tools]),
        call,
      );
    } catch (error) {
      console.error("assistant", error instanceof Error ? error.message : error);
      return error instanceof Error && error.message.includes("key") ? error.message : `The assistant isn't available right now. ${task ? "" : canned}`.trim();
    }
  }

  // ---- for developers -----------------------------------------------------------------------------

  saveTest(id: string, expect: SavedTest["expect"]): Promise<Answer<null>> {
    return this.answer(() => {
      const action = this.store.get(id);
      if (!action) throw new Refused("not_found", "There is no such action.");
      const connector = this.allApps().find((entry) => entry.connector.app === action.app)?.connector;
      if (connector?.noLearning) throw new Refused("not_allowed", "This app's terms don't allow keeping its data for tests.");
      const tests = savedTests(this.store).filter((test) => test.id !== id);
      this.store.setKv("tests", [...tests, toTest(action, this.store.getPrivate(id), expect, id)].slice(-100) as unknown as Json);
      this.send({ type: "view" });
      return null;
    });
  }
  removeTest(id: string): Promise<Answer<null>> {
    return this.answer(() => {
      this.store.setKv("tests", savedTests(this.store).filter((test) => test.id !== id) as unknown as Json);
      this.send({ type: "view" });
      return null;
    });
  }
  replay(run: string, rules: Rule[]): Promise<Answer<{ id: string; summary: string; was: string; now: string; reason: string; changed: boolean }[]>> {
    return this.answer(() =>
      replay(
        this.store.list({ run, limit: 500 }).map((action) => ({ action, saved: this.store.getPrivate(action.id) })),
        { ...defaultSettings(), learn: false, rules },
      ).map(({ action, was, now, changed }) => ({
        id: action.id,
        summary: action.summary,
        was: was.verdict,
        now: now.verdict,
        reason: now.reason,
        changed,
      })),
    );
  }
  traceOf(id: string): Promise<Answer<Json>> {
    return this.answer(() => {
      const action = this.store.get(id);
      if (!action) throw new Refused("not_found", "There is no such action.");
      return toTrace(action, this.store.eventsOf(id));
    });
  }

  // ---- the person's data --------------------------------------------------------------------------

  exportAll(): Promise<Answer<Json>> {
    return this.answer(() => {
      const actions = this.store.list({ limit: 100_000 });
      return JSON.parse(
        JSON.stringify({
          exported: new Date().toISOString(),
          settings: this.engine.settings(),
          actions: actions.map((action) => ({ ...action, details: this.store.getPrivate(action.id) })),
          events: this.store.events(),
          chat: this.store.getKv<Json>("chat") ?? [],
        }),
      ) as Json;
    });
  }

  async destroy(): Promise<void> {
    for (const socket of this.ctx.getWebSockets()) socket.close(1000, "Account deleted");
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    this.ctx.abort("Account deleted");
  }
}
