import type { AccountView, Action, ActionQuery, Details, Fields, Json, Rule, SavedTest, UndoPlan } from "@takeback/core";
import type { WorldData } from "@takeback/twins";

export interface ReplayRow {
  id: string;
  summary: string;
  was: string;
  now: string;
  reason: string;
  changed: boolean;
}
export interface PracticeRef {
  app: string;
  kind: string;
  id: string;
}

/**
 * Everything a screen can do. The demo runs the real engine in the browser; the product talks to
 * the server. Screens can't tell which one they have.
 */
export interface Client {
  mode: "live" | "demo" | "preview";
  view(): AccountView | null;
  subscribe(listener: () => void): () => void;
  list(query: ActionQuery): Promise<Action[]>;
  details(id: string): Promise<Details>;
  decide(action: Action, approve: boolean, args?: Fields): Promise<Action>;
  plan(ids: string[], dependents: boolean): Promise<UndoPlan>;
  undo(ids: string[], plan: UndoPlan, dependents: boolean): Promise<Action[]>;
  settings(change: { rules?: Rule[]; learn?: boolean; keepDays?: number }): Promise<void>;
  freeze(frozen: boolean): Promise<void>;
  forget(tool: string, audience: string): Promise<void>;
  ask(question: string): Promise<{ text: string; actions: Action[] }>;
  assist(request: string): Promise<void>;
  switchApp(app: string, on: boolean): Promise<void>;
  practice(): Promise<WorldData["items"]>;
  editPractice(ref: PracticeRef, change: Fields): Promise<void>;
  resetPractice(): Promise<void>;
  saveTest(id: string, expect: SavedTest["expect"]): Promise<void>;
  removeTest(id: string): Promise<void>;
  replay(run: string, rules: Rule[]): Promise<ReplayRow[]>;
  trace(id: string): Promise<Json>;
}
