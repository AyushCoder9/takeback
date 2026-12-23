import type { SavedTest } from "./insight";
import type { Action, Rule } from "./types";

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
