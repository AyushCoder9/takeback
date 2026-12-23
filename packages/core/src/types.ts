export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export type Fields = Record<string, Json>;
/** What an item looks like at one moment. `null` means it does not exist. */
export type State = Fields | null;

export interface Ref {
  app: string;
  kind: string;
  id: string;
}

/** How hard an action is to take back. R0 changes nothing, R4 can never be reversed. */
export type Level = "R0" | "R1" | "R2" | "R3" | "R4";
export type Audience = "you" | "team" | "outside";
export type Recovery = "exact" | "copy" | "compensate" | "none";

export interface Money {
  /** Minor units: paise, cents. */
  amount: number;
  currency: string;
  /** Already counted towards budgets when it was held. */
  counted?: boolean;
}

/** Which fields need more than "replace the value" when merging. */
export interface KindSpec {
  sets?: readonly string[];
  text?: readonly string[];
  /** Fields the app changes by itself. Never compared. */
  ignore?: readonly string[];
}

export interface Target {
  ref: Ref;
  /** Values the action insists on, even when they already hold. Sets use `{ $add, $remove }`. */
  asserts?: Fields;
}

/** What a call would do, worked out before it runs. */
export interface Preview {
  summary: string;
  level: Level;
  audience: Audience;
  recovery: Recovery;
  /** Why recovery is limited, in plain words. */
  caution?: string;
  targets: Target[];
  /** Anything that reveals information or moves money leaves through here. */
  outbound?: { to: string[]; content?: string };
  money?: Money;
  /** Paths or names a "protect" rule can match. */
  places?: string[];
}

export interface UntrustedText {
  source: string;
  text: string;
}

export interface RunResult {
  /** Items created or touched that were not known beforehand. */
  refs?: Ref[];
  output: Json;
  /** Text written by other people that the agent has now read. */
  untrusted?: UntrustedText[];
}

export type Change =
  | { ref: Ref; to: null }
  | { ref: Ref; to: Fields; from: State };

export interface ToolSpec {
  name: string;
  title: string;
  description: string;
  readOnly: boolean;
  /** JSON Schema for the arguments. */
  input: Json;
  /** Checks the arguments. Throws with a readable message. */
  parse(args: unknown): Fields;
}

export type Read = (ref: Ref) => Promise<State>;

/** What an app can do and what each call means. Shared by the real app and its twin. */
export interface AppSpec {
  app: string;
  label: string;
  kinds: Record<string, KindSpec>;
  tools: readonly ToolSpec[];
  describe(tool: string, args: Fields, read: Read): Promise<Preview>;
  /** The provider's terms forbid learning from its data. */
  noLearning?: boolean;
}

/** The app itself: the real service, or a twin in memory. */
export interface Backend {
  snapshot(ref: Ref): Promise<State>;
  apply(tool: string, args: Fields, key: string): Promise<RunResult>;
  /** After a lost reply: did it happen? */
  verify(tool: string, args: Fields, key: string, before: Snapshot[]): Promise<Verdict>;
  /** Puts one item into the given state. Returns the new ref when the app makes a copy. */
  revert(change: Change, key: string): Promise<{ ref: Ref; how: Recovery }>;
}

export type Connector = AppSpec & Backend;

export type Verdict = { happened: "yes"; result: RunResult } | { happened: "no" | "unsure" };

export interface Snapshot {
  ref: Ref;
  state: State;
}

/** The app answered and said no. Nothing changed. */
export class Rejected extends Error {}

export interface Write {
  /** Field name, `field/element` for sets, or `$` for the item's existence. */
  path: string;
  before: Json;
  after: Json;
}

export interface Effect {
  ref: Ref;
  before: State;
  after: State;
  writes: Write[];
}

export type Status =
  | "held"
  | "asking"
  | "blocked"
  | "stopped"
  | "executing"
  | "unknown"
  | "done"
  | "failed"
  | "undoing"
  | "undone"
  | "partly";

export interface Decision {
  verdict: "allow" | "hold" | "ask" | "block";
  /** How long to hold, in milliseconds. */
  wait?: number;
  /** Machine name of the check that decided. */
  rule: string;
  /** One plain sentence. */
  reason: string;
  /** The text that caused an attack warning. */
  cause?: { source: string; sentence: string; matched: string };
  /** Member who must decide, when it is not the owner. */
  needs?: string;
}

export type Outcome =
  | "restored"
  | "copy"
  | "compensated"
  | "kept_yours"
  | "kept_later"
  | "already"
  | "impossible"
  | "unverified";

export interface ItemReceipt {
  actionId: string;
  ref: Ref;
  name: string;
  outcome: Outcome;
  note: string;
}

export interface Action {
  id: string;
  seq: number;
  at: number;
  run: string;
  agent: string;
  app: string;
  tool: string;
  summary: string;
  level: Level;
  audience: Audience;
  recovery: Recovery;
  caution?: string;
  money?: Money;
  status: Status;
  decision: Decision;
  /** Hash of the exact call. Approvals must quote it. */
  hash: string;
  /** When a hold ends or a question expires. */
  due?: number;
  decidedBy?: string;
  startedAt?: number;
  endedAt?: number;
  error?: string;
  /** Times we looked for a lost reply. */
  checks?: number;
  /** Earlier actions this one builds on. */
  links: { to: string; why: string }[];
  receipt?: ItemReceipt[];
  undoneAt?: number;
  /** Set once private details have passed their keep-by date. */
  expired?: boolean;
}

/** Contents. Encrypted at rest and deleted on schedule. */
export interface Private {
  args: Fields;
  to?: string[];
  places?: string[];
  effects?: Effect[];
  /** State read just before running, kept so a lost reply can be checked. */
  before?: Snapshot[];
  targets?: Target[];
  /** One entry per item, written before the item is touched so an undo can resume. */
  undo?: UndoStep[];
  output?: Json;
  error?: string;
}

export interface UndoStep {
  ref: Ref;
  seq: number;
  before: State;
  after: State;
  outcome: Outcome;
  note: string;
  /** False until the result was read back. */
  done: boolean;
}

export interface LedgerEvent {
  seq: number;
  at: number;
  action: string | null;
  type: string;
  patch: Json;
  prev: string;
  hash: string;
}

export type Rule =
  | { id: string; kind: "never"; app: string; tool?: string }
  | { id: string; kind: "ask"; app: string; tool?: string }
  | { id: string; kind: "ask_over"; amount: number; currency: string }
  | { id: string; kind: "budget"; amount: number; currency: string; per: "day" | "month" }
  | { id: string; kind: "protect"; place: string }
  | { id: string; kind: "people"; who: string; then: "ask" | "never" }
  | { id: string; kind: "trust"; who: string }
  | { id: string; kind: "wait"; app: string; seconds: number }
  | { id: string; kind: "quiet"; from: number; to: number; offset: number }
  | { id: string; kind: "second_person"; about: "money" | "outside" | "everything"; who: string; name: string };

export interface Settings {
  rules: Rule[];
  learn: boolean;
  keepDays: number;
  frozen: boolean;
}

export interface Store {
  append(event: LedgerEvent): void;
  events(afterSeq?: number): LedgerEvent[];
  lastEvent(): LedgerEvent | null;
  put(action: Action): void;
  get(id: string): Action | null;
  list(query?: ActionQuery): Action[];
  putPrivate(id: string, value: Private, expires: number): void;
  getPrivate(id: string): Private | null;
  /** Deletes private details past their date. Returns the affected action ids. */
  expire(now: number): string[];
  touch(ref: string, actionId: string): void;
  touching(ref: string): string[];
  getKv<T extends Json>(key: string): T | null;
  setKv(key: string, value: Json | null): void;
  keys(prefix: string): string[];
  eventsOf(action: string): LedgerEvent[];
  count(): number;
}

export interface ActionQuery {
  status?: readonly Status[];
  run?: string;
  app?: string;
  since?: number;
  until?: number;
  before?: number;
  limit?: number;
}
