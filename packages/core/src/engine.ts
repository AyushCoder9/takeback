import { canonical, digest, nameOf, refKey, without } from "./json";
import { type Entry, undoItem, writesOf } from "./merge";
import { ASK_EXPIRES, decide, defaultSettings, findCause, type Tally } from "./policy";
import {
  type Action,
  type Connector,
  type Decision,
  type Effect,
  type Fields,
  type ItemReceipt,
  type Json,
  type LedgerEvent,
  type Outcome,
  type Preview,
  type Private,
  type Ref,
  Rejected,
  type RunResult,
  type Settings,
  type Snapshot,
  type State,
  type Status,
  type Store,
  type Target,
  type UndoStep,
  type UntrustedText,
} from "./types";

export interface Ports {
  store: Store;
  /** Connected apps, looked up by tool name and by app. */
  connectors: () => readonly Connector[];
  now: () => number;
  id: () => string;
  /** Ask to be woken. The engine decides what is due. */
  wake?: (at: number | null) => void;
  changed?: (action: Action) => void;
}

export interface Proposal {
  tool: string;
  args: unknown;
  agent: string;
  run: string;
  /** What the person actually typed, when we know it. */
  said?: string;
}

export interface PlanItem extends ItemReceipt {
  before: State;
  after: State;
}

export interface UndoPlan {
  actions: string[];
  items: PlanItem[];
  /** Later actions that build on these and are not part of the plan. */
  dependents: { id: string; summary: string; why: string }[];
  cautions: string[];
  hash: string;
}

export class Refused extends Error {
  constructor(
    readonly code: "not_found" | "changed" | "not_allowed" | "invalid" | "wrong_state",
    message: string,
  ) {
    super(message);
  }
}

const OPEN: readonly Status[] = ["held", "asking"];
const GOOD: readonly Outcome[] = ["restored", "copy", "compensated", "already"];
export const UNDO_TOOL = "takeback_ask_undo";
const CHECK_AGAIN = [2_000, 10_000, 60_000];
const privateOf = (args: Fields, preview: Preview): Private => ({ args, ...(preview.outbound && { to: preview.outbound.to }), ...(preview.places && { places: preview.places }) });
const day = (at: number) => new Date(at).toISOString().slice(0, 10);

/** One account's ledger. All state lives in the store, so it can stop at any moment and carry on. */
export class Engine {
  private queue: Promise<unknown> = Promise.resolve();
  /** Actions this process is working on now. Anything else marked as running was interrupted. */
  private busy = new Set<string>();

  constructor(private readonly ports: Ports) {}

  // ---- settings -------------------------------------------------------------------------------

  settings(): Settings {
    return { ...defaultSettings(), ...(this.ports.store.getKv<Json>("settings") as Partial<Settings> | null) };
  }

  /** Takes effect at once: it does not wait for work already in progress. */
  configure(change: Partial<Settings>): Settings {
    const next = { ...this.settings(), ...change };
    this.ports.store.setKv("settings", next as unknown as Json);
    this.log(null, change.frozen === undefined ? "settings" : change.frozen ? "frozen" : "unfrozen", {});
    return next;
  }

  // ---- the ledger -----------------------------------------------------------------------------

  private log(action: Action | null, type: string, patch: Json): number {
    const { store, now } = this.ports;
    const last = store.lastEvent();
    const body = { seq: (last?.seq ?? 0) + 1, at: now(), action: action?.id ?? null, type, patch, prev: last?.hash ?? "" };
    const event: LedgerEvent = { ...body, hash: digest(body) };
    store.append(event);
    return event.seq;
  }

  private save(action: Action, type: string, patch: Partial<Action>): Action {
    const next = { ...action, ...patch };
    this.log(action, type, JSON.parse(JSON.stringify(patch)) as Json);
    this.ports.store.put(next);
    this.ports.changed?.(next);
    this.schedule();
    return next;
  }

  /** Runs one thing at a time, so two agents can never race on the same account. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work, work);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private connector(app: string): Connector {
    const found = this.ports.connectors().find((candidate) => candidate.app === app);
    if (!found) throw new Refused("not_found", "That app is no longer connected.");
    return found;
  }

  private connectorFor(tool: string): Connector {
    const found = this.ports.connectors().find((candidate) => candidate.tools.some((spec) => spec.name === tool));
    if (!found) throw new Refused("not_found", `No connected app has a tool called ${tool}.`);
    return found;
  }

  private require(id: string): Action {
    const action = this.ports.store.get(id);
    if (!action) throw new Refused("not_found", "There is no such action.");
    return action;
  }

  // ---- proposing ------------------------------------------------------------------------------

  propose(proposal: Proposal): Promise<{ action: Action; output?: Json }> {
    return this.inTurn(async () => {
      const { store, now, id } = this.ports;
      if (proposal.said) this.remember(`said:${proposal.run}`, proposal.said);
      const own = proposal.tool === UNDO_TOOL;
      const connector = own ? null : this.connectorFor(proposal.tool);
      const args = connector ? connector.tools.find((spec) => spec.name === proposal.tool)!.parse(proposal.args) : (proposal.args as Fields);
      const preview = connector ? await connector.describe(proposal.tool, args, (ref) => connector.snapshot(ref)) : await this.describeUndo(args);
      const app = connector?.app ?? "takeback";
      const decision: Decision = connector ? this.judge(app, proposal.tool, proposal.run, args, preview, connector.noLearning) : { verdict: "ask", rule: "undo", reason: "Your AI asked to take something back." };

      const status: Status = { allow: "executing", hold: "held", ask: "asking", block: "blocked" }[decision.verdict] as Status;
      const at = now();
      const last = store.lastEvent();
      const actionId = id();
      const action: Action = {
        id: actionId,
        seq: (last?.seq ?? 0) + 1,
        at,
        run: proposal.run,
        agent: proposal.agent,
        app,
        tool: proposal.tool,
        summary: preview.summary,
        level: preview.level,
        audience: preview.audience,
        recovery: preview.recovery,
        status,
        decision,
        hash: digest({ id: actionId, tool: proposal.tool, args }),
        links: [],
        ...(preview.caution && { caution: preview.caution }),
        ...(preview.money && { money: preview.money }),
        ...(decision.verdict === "hold" && { due: at + decision.wait! }),
        ...(decision.verdict === "ask" && { due: at + ASK_EXPIRES }),
        ...(decision.verdict === "block" && { endedAt: at }),
        ...(decision.verdict === "allow" && { startedAt: at }),
      };
      this.keep(action, privateOf(args, preview));
      this.save(action, "proposed", action);
      if (decision.verdict !== "allow") return { action };
      return this.execute(action, args, preview);
    });
  }

  private judge(app: string, tool: string, run: string, args: Fields, preview: Preview, noLearning = false): Decision {
    const { store, now } = this.ports;
    const settings = this.settings();
    const trusted = [store.getKv<string>(`said:${run}`) ?? "", ...settings.rules.map((rule) => ("who" in rule ? rule.who : ""))].join(" ");
    // Changing a file means repeating parts of it. Only text from somewhere else is suspicious.
    const read = ((store.getKv<Json>(`read:${run}`) ?? []) as unknown as UntrustedText[]).filter(({ source }) => !preview.places?.some((place) => source === `the file ${place}`));
    return decide(preview, {
      app,
      tool,
      settings,
      now: now(),
      spent: (per, currency) => store.getKv<number>(`spent:${currency}:${per === "day" ? day(now()) : day(now()).slice(0, 7)}`) ?? 0,
      tally: noLearning ? null : (store.getKv<Json>(`learn:${tool}:${preview.audience}`) as unknown as Tally | null),
      cause: preview.level === "R0" && !preview.outbound ? null : findCause(args, read, trusted),
    });
  }

  private remember(key: string, text: string) {
    const { store } = this.ports;
    const old = store.getKv<string>(key) ?? "";
    if (!old.includes(text)) store.setKv(key, `${old}\n${text}`.slice(-20_000));
  }

  private keep(action: Action, value: Private) {
    this.ports.store.putPrivate(action.id, value, action.at + this.settings().keepDays * 86_400_000);
  }

  // ---- deciding -------------------------------------------------------------------------------

  /** A person approves or stops one waiting action. `hash` proves what they were shown. */
  resolve(id: string, choice: { approve: boolean; hash: string; by: string; args?: unknown }): Promise<{ action: Action; output?: Json }> {
    return this.inTurn(async () => {
      const { store, now } = this.ports;
      let action = this.require(id);
      if (!OPEN.includes(action.status)) throw new Refused("wrong_state", "This was already decided.");
      if (action.hash !== choice.hash) throw new Refused("changed", "This changed since you saw it. Look again before deciding.");
      if (action.decision.needs && action.decision.needs !== choice.by && choice.approve) throw new Refused("not_allowed", action.decision.reason);
      const connector = action.app === "takeback" ? null : this.connector(action.app);
      this.learn(action, choice.approve, connector?.noLearning);
      if (!choice.approve) return { action: this.save(action, "stopped", { status: "stopped", decidedBy: choice.by, endedAt: now(), due: undefined }) };
      if (this.settings().frozen) throw new Refused("not_allowed", "Everything is stopped. Start again before approving.");

      let args = store.getPrivate(id)?.args;
      if (!args) throw new Refused("wrong_state", "The details of this action have expired.");
      if (choice.args !== undefined && connector) {
        args = connector.tools.find((spec) => spec.name === action.tool)!.parse(choice.args);
        const preview = await connector.describe(action.tool, args, (ref) => connector.snapshot(ref));
        this.keep(action, privateOf(args, preview));
        action = this.save(action, "edited", {
          summary: preview.summary,
          level: preview.level,
          audience: preview.audience,
          recovery: preview.recovery,
          caution: preview.caution,
          money: preview.money,
          hash: digest({ id, tool: action.tool, args }),
        });
      }
      return this.start(action, choice.by, choice.args !== undefined);
    });
  }

  /** Checks that the action still means what was shown, then runs it. */
  private async start(action: Action, by: string, fresh = false): Promise<{ action: Action; output?: Json }> {
    const args = this.ports.store.getPrivate(action.id)?.args;
    if (!args) return { action: this.save(action, "stopped", { status: "stopped", endedAt: this.ports.now(), error: "The details expired." }) };
    const connector = action.app === "takeback" ? null : this.connector(action.app);
    const preview = connector ? await connector.describe(action.tool, args, (ref) => connector.snapshot(ref)) : await this.describeUndo(args);
    const differs = preview.summary !== action.summary || preview.level !== action.level || preview.audience !== action.audience;
    if (differs && !fresh) {
      return {
        action: this.save(action, "asked_again", {
          status: "asking",
          summary: preview.summary,
          level: preview.level,
          audience: preview.audience,
          recovery: preview.recovery,
          caution: preview.caution,
          due: this.ports.now() + ASK_EXPIRES,
          hash: digest({ id: action.id, tool: action.tool, args, again: this.ports.now() }),
          decision: { ...action.decision, verdict: "ask", rule: "changed", reason: "Things changed while this was waiting." },
        }),
      };
    }
    const running = this.save(action, "started", { status: "executing", startedAt: this.ports.now(), decidedBy: by, due: undefined });
    return this.execute(running, args, preview);
  }

  private learn(action: Action, approved: boolean, noLearning = false) {
    if (noLearning || action.app === "takeback") return;
    const key = `learn:${action.tool}:${action.audience}`;
    const tally = (this.ports.store.getKv<Json>(key) as unknown as Tally | null) ?? { yes: 0, no: 0 };
    this.ports.store.setKv(key, approved ? { yes: tally.yes + 1, no: tally.no } : { yes: 0, no: tally.no + 1 });
  }

  // ---- running --------------------------------------------------------------------------------

  private resolveRef(ref: Ref): Ref {
    const id = this.ports.store.getKv<string>(`alias:${refKey(ref)}`);
    return id ? this.resolveRef({ ...ref, id }) : ref;
  }

  private async execute(action: Action, args: Fields, preview: Preview): Promise<{ action: Action; output?: Json }> {
    const { store } = this.ports;
    this.busy.add(action.id);
    try {
      if (action.app === "takeback") {
        const plan = await this.planNow(args.actions as string[], args.include_dependents === true);
        await this.undoNow(plan, action.decidedBy ?? action.agent);
        return { action: this.save(action, "done", { status: "done", endedAt: this.ports.now() }), output: plan.items.map(({ name, note }) => ({ name, note })) };
      }
      const connector = this.connector(action.app);
      if (action.level === "R0" && !preview.outbound) {
        const result = await connector.apply(action.tool, args, action.id);
        this.read(action.run, result.untrusted);
        return { action: this.save(action, "done", { status: "done", endedAt: this.ports.now() }), output: result.output };
      }
      const before: Snapshot[] = [];
      for (const target of preview.targets) before.push({ ref: target.ref, state: await connector.snapshot(target.ref) });
      this.keep(action, { ...store.getPrivate(action.id)!, before, targets: preview.targets });
      if (action.money) this.spend(action, 1);
      let result: RunResult;
      try {
        result = await connector.apply(action.tool, args, action.id);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!(error instanceof Rejected)) return { action: this.save(action, "unknown", { status: "unknown", checks: 0, due: this.ports.now() + CHECK_AGAIN[0]!, error: message }) };
        if (action.money) this.spend(action, -1);
        return { action: this.save(action, "failed", { status: "failed", endedAt: this.ports.now(), error: message }) };
      }
      return await this.finish(action, connector, preview.targets, before, result);
    } catch (error) {
      // Nothing was sent yet, or reading back failed. Look again later instead of guessing.
      const current = store.get(action.id) ?? action;
      if (error instanceof Rejected || error instanceof Refused) return { action: this.save(current, "failed", { status: "failed", endedAt: this.ports.now(), error: error.message }) };
      return { action: this.save(current, "unknown", { status: "unknown", checks: 0, due: this.ports.now() + CHECK_AGAIN[0]!, error: String(error) }) };
    } finally {
      this.busy.delete(action.id);
    }
  }

  private read(run: string, texts: UntrustedText[] = []) {
    if (!texts.length) return;
    const { store } = this.ports;
    const old = (store.getKv<Json>(`read:${run}`) ?? []) as unknown as UntrustedText[];
    store.setKv(`read:${run}`, [...old, ...texts.map((entry) => ({ ...entry, text: entry.text.slice(0, 8_000) }))].slice(-60) as unknown as Json);
  }

  private spend(action: Action, sign: 1 | -1) {
    if (action.money!.counted) return;
    const { amount, currency } = action.money!;
    for (const period of [day(action.at), day(action.at).slice(0, 7)]) {
      const key = `spent:${currency}:${period}`;
      this.ports.store.setKv(key, Math.max(0, (this.ports.store.getKv<number>(key) ?? 0) + sign * amount));
    }
  }

  /** Reads everything back and records what really changed. */
  private async finish(action: Action, connector: Connector, targets: Target[], before: Snapshot[], result: RunResult): Promise<{ action: Action; output?: Json }> {
    const { store } = this.ports;
    const known = new Map(before.map((snapshot) => [refKey(snapshot.ref), snapshot.state]));
    const refs = [...before.map((snapshot) => snapshot.ref), ...(result.refs ?? []).filter((ref) => !known.has(refKey(ref)))];
    const effects: Effect[] = [];
    for (const ref of refs) {
      const was = known.get(refKey(ref)) ?? null;
      const is = await connector.snapshot(ref);
      const asserts = targets.find((target) => refKey(target.ref) === refKey(ref))?.asserts;
      const writes = writesOf(was, is, asserts, connector.kinds[ref.kind]);
      if (writes.length) effects.push({ ref, before: was, after: is, writes });
    }
    this.read(action.run, result.untrusted);
    const old = store.getPrivate(action.id)!;
    const links = this.link(action, effects, old.args);
    const { before: _, targets: __, ...rest } = old;
    this.keep(action, { ...rest, effects, output: result.output });
    for (const effect of effects) store.touch(refKey(effect.ref), action.id);
    return { action: this.save(action, "done", { status: "done", endedAt: this.ports.now(), links, error: undefined, due: undefined }), output: result.output };
  }

  private link(action: Action, effects: Effect[], args: Fields): Action["links"] {
    const { store } = this.ports;
    const links = new Map<string, string>();
    for (const { ref, before } of effects) {
      for (const id of store.touching(refKey(ref))) {
        if (id === action.id || links.has(id)) continue;
        const made = store.getPrivate(id)?.effects?.some((effect) => refKey(effect.ref) === refKey(ref) && !effect.before);
        links.set(id, `${made ? "uses" : "changed"} ${nameOf(before, ref.id)}`);
      }
    }
    // An earlier result used as input, such as an event link pasted into an email.
    const text = canonical(args);
    for (const earlier of store.list({ run: action.run, before: action.seq, limit: 50 })) {
      if (links.has(earlier.id) || earlier.status !== "done") continue;
      const effect = store.getPrivate(earlier.id)?.effects?.find(({ ref, before, after }) => {
        const name = nameOf(after ?? before, "");
        return text.includes(JSON.stringify(ref.id).slice(1, -1)) || (name.length > 5 && text.includes(JSON.stringify(name).slice(1, -1)));
      });
      if (effect) links.set(earlier.id, `mentions ${nameOf(effect.after ?? effect.before, effect.ref.id)}`);
    }
    return [...links].map(([to, why]) => ({ to, why }));
  }

  // ---- waking up ------------------------------------------------------------------------------

  /** Does whatever has come due. Safe to call at any time, any number of times. */
  tick(): Promise<void> {
    return this.inTurn(async () => {
      const { store, now } = this.ports;
      for (const action of store.list({ status: ["executing", "undoing"] })) {
        if (this.busy.has(action.id)) continue;
        if (action.status === "undoing") await this.resume(action);
        else this.save(action, "interrupted", { status: "unknown", checks: 0, due: now(), error: "Interrupted before the reply arrived." });
      }
      for (const action of store.list({ status: ["unknown"] })) if (action.due !== undefined && action.due <= now()) await this.check(action);
      for (const action of store.list({ status: ["asking"] })) if (action.due !== undefined && action.due <= now()) this.save(action, "expired", { status: "stopped", endedAt: now(), due: undefined, error: "Nobody answered in time." });
      if (!this.settings().frozen)
        for (const action of store.list({ status: ["held"] })) if (action.due !== undefined && action.due <= now()) await this.start(action, "time").catch((error) => this.save(action, "failed", { status: "failed", endedAt: now(), due: undefined, error: String(error instanceof Error ? error.message : error) }));
      for (const id of store.expire(now())) {
        const action = store.get(id);
        if (action) this.save(action, "details_deleted", { expired: true });
      }
      this.schedule();
    });
  }

  /** The reply was lost. Look at the app before doing anything else. */
  private async check(action: Action): Promise<void> {
    const { store, now } = this.ports;
    const saved = store.getPrivate(action.id);
    const attempt = action.checks ?? 0;
    const later = () => {
      const pause = CHECK_AGAIN[attempt + 1];
      this.save(action, "checked", {
        checks: attempt + 1,
        due: pause === undefined ? undefined : now() + pause,
        ...(pause === undefined && { error: "The app never confirmed this. Check it yourself." }),
      });
    };
    if (action.app === "takeback") {
      const ids = (saved?.args.actions ?? []) as string[];
      const left = ids.some((id) => store.get(id)?.status === "done");
      return void this.save(action, "checked", { status: left ? "failed" : "done", endedAt: now(), due: undefined, error: left ? "Interrupted part way. Ask again to finish." : undefined });
    }
    if (!saved) return later();
    try {
      const connector = this.connector(action.app);
      const verdict = saved.before ? await connector.verify(action.tool, saved.args, action.id, saved.before) : { happened: "no" as const };
      if (verdict.happened === "yes") await this.finish(action, connector, saved.targets ?? [], saved.before ?? [], verdict.result);
      else if (verdict.happened === "no" && !this.settings().frozen) {
        if (action.money && saved.before) this.spend(action, -1);
        if (attempt >= CHECK_AGAIN.length - 1) this.save(action, "failed", { status: "failed", endedAt: now(), due: undefined, error: "It did not happen." });
        else {
          // It didn't happen, so the item is still there to describe.
          const preview = await connector.describe(action.tool, saved.args, (ref) => connector.snapshot(ref));
          const again = this.save(action, "retried", { status: "executing", startedAt: now(), due: undefined });
          const after = await this.execute(again, saved.args, preview);
          if (after.action.status === "unknown") this.save(after.action, "checked", { checks: attempt + 1, due: now() + CHECK_AGAIN[Math.min(attempt + 1, 2)]! });
        }
      } else later();
    } catch {
      later();
    }
  }

  private schedule() {
    const { store, wake } = this.ports;
    if (!wake) return;
    const waiting = store.list({ status: ["held", "asking", "unknown", "executing", "undoing"] });
    const frozen = this.settings().frozen;
    const times = waiting.flatMap((action) => (action.status === "executing" || action.status === "undoing" ? [this.ports.now() + 60_000] : action.due === undefined || (frozen && action.status === "held") ? [] : [action.due]));
    wake(times.length ? Math.min(...times) : null);
  }

  // ---- undoing --------------------------------------------------------------------------------

  private describeUndo = async (args: Fields): Promise<Preview> => {
    const plan = await this.planNow(args.actions as string[], args.include_dependents === true);
    const names = plan.actions.map((id) => this.require(id).summary);
    return {
      summary: names.length === 1 ? `Undo: ${names[0]}` : `Undo ${names.length} actions, starting with: ${names[0]}`,
      level: "R1",
      audience: "you",
      recovery: "exact",
      targets: [],
      ...(plan.cautions[0] && { caution: plan.cautions[0] }),
    };
  };

  private history(ref: Ref): Entry[] {
    const { store } = this.ports;
    const key = refKey(ref);
    return store.touching(key).flatMap((id) => {
      const saved = store.getPrivate(id);
      const effect = saved?.effects?.find((candidate) => refKey(this.resolveRef(candidate.ref)) === key);
      if (!effect) return [];
      const step = saved?.undo?.find((candidate) => refKey(this.resolveRef(candidate.ref)) === key && candidate.done);
      return [{ ...effect, actionId: id, seq: this.require(id).seq, ...(step && { undo: { seq: step.seq, before: step.before, after: step.after } }) }];
    });
  }

  plan(ids: string[], includeDependents = false): Promise<UndoPlan> {
    return this.inTurn(() => this.planNow(ids, includeDependents));
  }

  private dependentsOf(ids: Set<string>): { id: string; summary: string; why: string }[] {
    const first = Math.min(...[...ids].map((id) => this.require(id).seq));
    return this.ports.store
      .list({ status: ["done", "partly"], since: this.ports.now() - 90 * 86_400_000, limit: 2_000 })
      .filter((action) => action.seq > first && !ids.has(action.id))
      .flatMap((action) => {
        const link = action.links.find((candidate) => ids.has(candidate.to));
        return link ? [{ id: action.id, summary: action.summary, why: link.why }] : [];
      });
  }

  /** Works out exactly what an undo would do, against the apps as they are right now. */
  private async planNow(ids: string[], includeDependents: boolean): Promise<UndoPlan> {
    const chosen = new Set(ids);
    if (!chosen.size) throw new Refused("invalid", "Choose something to undo.");
    for (const id of chosen) {
      const { status } = this.require(id);
      if (status !== "done" && status !== "partly") throw new Refused("wrong_state", status === "undone" ? "This was already undone." : "Only finished actions can be undone.");
    }
    if (includeDependents) for (let found = this.dependentsOf(chosen); found.length; found = this.dependentsOf(chosen)) for (const { id } of found) chosen.add(id);

    const actions = [...chosen].map((id) => this.require(id)).sort((a, b) => b.seq - a.seq);
    const states = new Map<string, State>();
    const pretend = new Map<string, Entry[]>();
    const items: PlanItem[] = [];
    for (const action of actions) {
      const effects = this.ports.store.getPrivate(action.id)?.effects;
      if (!effects) {
        const ref = { app: action.app, kind: "action", id: action.id };
        items.push({ actionId: action.id, ref, name: action.summary, outcome: "impossible", note: action.expired ? "The saved details have been deleted." : "Nothing was saved for this.", before: null, after: null });
        continue;
      }
      const connector = this.connector(action.app);
      for (const effect of [...effects].reverse()) {
        const ref = this.resolveRef(effect.ref);
        const key = refKey(ref);
        if (!states.has(key)) states.set(key, await connector.snapshot(ref));
        const current = states.get(key)!;
        const name = nameOf(effect.before ?? effect.after, ref.id);
        if (action.recovery === "none") {
          items.push({ actionId: action.id, ref, name, outcome: "impossible", note: action.caution ?? "This can't be undone.", before: current, after: current });
          continue;
        }
        const history = pretend.get(key) ?? this.history(ref);
        const result = undoItem(history, action.id, current, connector.kinds[ref.kind]);
        const changes = canonical(result.to) !== canonical(current);
        let { outcome, note } = result;
        if (changes && action.recovery === "copy" && !current) [outcome, note] = ["copy", action.caution ?? "It comes back as a new copy."];
        if (changes && action.recovery === "compensate") [outcome, note] = ["compensated", action.caution ?? "It is made good another way."];
        items.push({ actionId: action.id, ref, name, outcome, note, before: current, after: result.to });
        states.set(key, result.to);
        pretend.set(
          key,
          history.map((entry) => (entry.actionId === action.id ? { ...entry, undo: { seq: 1e12 - action.seq, before: current, after: result.to } } : entry)),
        );
      }
    }
    const order = actions.map((action) => action.id);
    return {
      actions: order,
      items,
      dependents: this.dependentsOf(chosen),
      cautions: [...new Set(actions.flatMap((action) => (action.caution ? [action.caution] : [])))],
      hash: digest({ order, items: items.map(({ ref, outcome, after, before }) => ({ ref: refKey(ref), outcome, after, before })) }),
    };
  }

  /** Runs a plan the person has seen. If anything moved since, it refuses and asks them to look again. */
  undo(ids: string[], options: { hash: string; by: string; includeDependents?: boolean }): Promise<{ plan: UndoPlan; actions: Action[] }> {
    return this.inTurn(async () => {
      const plan = await this.planNow(ids, options.includeDependents ?? false);
      if (plan.hash !== options.hash) throw new Refused("changed", "Something changed since you looked. Check the plan again.");
      return { plan, actions: await this.undoNow(plan, options.by) };
    });
  }

  private async undoNow(plan: UndoPlan, by: string): Promise<Action[]> {
    const done: Action[] = [];
    const madeGood = new Set<string>();
    for (const id of plan.actions) {
      const items = plan.items.filter((item) => item.actionId === id);
      const saved = this.ports.store.getPrivate(id);
      const seq = (this.ports.store.lastEvent()?.seq ?? 0) + 1;
      // Every intention is written down first, so a crash half way can be picked up.
      const undo: UndoStep[] = items.map((item) => ({ ref: item.ref, seq, before: item.before, after: item.after, outcome: item.outcome, note: item.note, done: false }));
      for (const step of undo) if (madeGood.has(refKey(step.ref))) Object.assign(step, { after: step.before, outcome: "already", note: "Already made good by the step before.", done: true });
      const action = this.save(this.require(id), "undoing", { status: "undoing", decidedBy: by });
      if (saved) this.keep(action, { ...saved, undo });
      this.busy.add(id);
      try {
        done.push(await this.carryOut(action, undo));
        for (const step of undo) if (step.outcome === "compensated") madeGood.add(refKey(step.ref));
      } finally {
        this.busy.delete(id);
      }
    }
    return done;
  }

  private async resume(action: Action): Promise<void> {
    const undo = this.ports.store.getPrivate(action.id)?.undo;
    if (undo) await this.carryOut(action, undo);
    else this.save(action, "undo_stopped", { status: "done" });
  }

  private async carryOut(action: Action, steps: UndoStep[]): Promise<Action> {
    const { store, now } = this.ports;
    const receipt: ItemReceipt[] = [];
    for (const [index, step] of steps.entries()) {
      if (!step.done) {
        const settled = await this.putBack(action, step);
        steps[index] = settled;
        this.keep(action, { ...store.getPrivate(action.id)!, undo: steps });
      }
      const { ref, outcome, note, before, after } = steps[index]!;
      receipt.push({ actionId: action.id, ref, name: nameOf(after ?? before, ref.kind === "action" ? action.summary : ref.id), outcome, note });
    }
    const all = receipt.every((item) => GOOD.includes(item.outcome));
    if (all && action.money) this.spend(action, -1);
    return this.save(action, "undone", { status: all ? "undone" : "partly", receipt, undoneAt: now() });
  }

  /** Changes one item, then reads it again. Only what was read back counts. */
  private async putBack(action: Action, step: UndoStep): Promise<UndoStep> {
    if (canonical(step.before) === canonical(step.after)) return { ...step, done: true };
    const connector = this.connector(action.app);
    const ignore = connector.kinds[step.ref.kind]?.ignore;
    const matches = (state: State) => canonical(without(state, ignore)) === canonical(without(step.after, ignore));
    try {
      const now = await connector.snapshot(step.ref);
      if (matches(now)) return { ...step, done: true };
      if (canonical(without(now, ignore)) !== canonical(without(step.before, ignore))) return { ...step, after: now, outcome: "kept_yours", note: "You changed it while this ran, so your version stays.", done: true };
      const change = step.after === null ? { ref: step.ref, to: null } : { ref: step.ref, to: step.after, from: now };
      const { ref, how } = await connector.revert(change, `${action.id}-undo-${step.seq}`);
      if (refKey(ref) !== refKey(step.ref)) {
        this.ports.store.setKv(`alias:${refKey(step.ref)}`, ref.id);
        for (const id of this.ports.store.touching(refKey(step.ref))) this.ports.store.touch(refKey(ref), id);
      }
      if (how === "compensate") return { ...step, ref, after: await connector.snapshot(ref), outcome: "compensated", done: true };
      const read = await connector.snapshot(ref);
      return matches(read) ? { ...step, ref, done: true } : { ...step, ref, outcome: "unverified", note: "The app shows something different from what we asked for.", done: true };
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      return { ...step, after: step.before, outcome: error instanceof Rejected ? "impossible" : "unverified", note: error instanceof Rejected ? why : `We couldn't confirm it: ${why}`, done: true };
    }
  }
}

/** Rebuilds every action from the event log alone. */
export function rebuild(events: Iterable<LedgerEvent>): Map<string, Action> {
  const actions = new Map<string, Action>();
  for (const { action, patch, type } of events) {
    if (!action) continue;
    const base = actions.get(action);
    if (base || type === "proposed") actions.set(action, { ...base, ...(patch as object) } as Action);
  }
  return actions;
}

/** The first event whose hash does not follow from the one before, or `null` when the log is whole. */
export function firstBreak(events: Iterable<LedgerEvent>): number | null {
  let prev: string | null = null;
  for (const { hash, ...body } of events) {
    if ((prev !== null && body.prev !== prev) || digest(body as unknown as Json) !== hash) return body.seq;
    prev = hash;
  }
  return null;
}
