import { decide, type Tally } from "./policy";
import type { Action, Decision, Fields, Json, LedgerEvent, Preview, Private, Settings, State } from "./types";

/** Everything one screen needs to explain a single action. */
export interface Details {
  action: Action;
  args: Fields | null;
  output: Json;
  effects: { name: string; kind: string; before: State; after: State; now: State }[];
  events: LedgerEvent[];
}

const DAY = 86_400_000;
const VERBS: Record<string, RegExp> = {
  delete: /delet|bin|remov/i,
  email: /email|forward/i,
  send: /email|post|forward|comment/i,
  pay: /hold|take|refund|release|order/i,
  change: /change|edit|rewrite|label|move/i,
  create: /creat|add|open|write/i,
  move: /move/i,
};
const STATES: Record<string, Action["status"][]> = {
  undone: ["undone", "partly"],
  undo: ["undone", "partly"],
  blocked: ["blocked"],
  stopped: ["stopped", "blocked"],
  waiting: ["held", "asking"],
  held: ["held"],
  failed: ["failed", "unknown"],
};
const FILLER = new Set("what did my the ai do you and why was were is are a an to of in on for with it me show all any have has how many when who which that this from i assistant agent happen happened today yesterday week month hour last past about".split(" "));

/** Start of the person's day. `offset` is minutes ahead of UTC. */
const startOfDay = (now: number, offset: number) => Math.floor((now + offset * 60_000) / DAY) * DAY - offset * 60_000;

/** Answers questions about history from the ledger itself. No language model, so nothing is made up. */
export function answer(question: string, actions: Action[], now: number, offset = 0): { text: string; actions: Action[] } {
  const asked = question.toLowerCase();
  const today = startOfDay(now, offset);
  let [from, to, when] = [0, Infinity, ""];
  if (/yesterday/.test(asked)) [from, to, when] = [today - DAY, today, "yesterday"];
  else if (/today/.test(asked)) [from, when] = [today, "today"];
  else if (/(last|past) hour/.test(asked)) [from, when] = [now - 3_600_000, "in the last hour"];
  else if (/week/.test(asked)) [from, when] = [now - 7 * DAY, "in the last 7 days"];
  else if (/month/.test(asked)) [from, when] = [now - 30 * DAY, "in the last 30 days"];

  const words = asked.match(/[\p{L}\p{N}#@._/-]+/gu) ?? [];
  const known = new Set(actions.map((action) => action.app));
  let found = actions.filter((action) => action.level !== "R0" && action.at >= from && action.at < to);
  for (const word of words) {
    const stem = word.replace(/(ed|es|s|ing)$/, "");
    const verb = VERBS[word] ?? VERBS[stem] ?? VERBS[`${stem}e`] ?? (word === "sent" ? VERBS.send : word === "paid" ? VERBS.pay : undefined);
    const state = STATES[word];
    if (state) found = found.filter((action) => state.includes(action.status));
    else if (verb) found = found.filter((action) => verb.test(action.summary));
    else if (known.has(word) || known.has(stem)) found = found.filter((action) => action.app === word || action.app === stem);
    else if (!FILLER.has(word) && word.length > 2) {
      const narrowed = found.filter((action) => action.summary.toLowerCase().includes(stem));
      if (narrowed.length) found = narrowed;
    }
  }
  if (!found.length) return { text: `I found nothing like that${when ? ` ${when}` : ""}.`, actions: [] };
  const count = (...states: Action["status"][]) => found.filter((action) => states.includes(action.status)).length;
  const parts = [
    [count("done"), "went through"],
    [count("undone", "partly"), "taken back"],
    [count("held", "asking"), "waiting for you"],
    [count("blocked", "stopped"), "stopped"],
    [count("failed", "unknown"), "didn't finish"],
  ]
    .filter(([n]) => n)
    .map(([n, label]) => `${n} ${label}`);
  const only = found.length === 1 ? found[0]! : null;
  const why = only && /why/.test(asked) ? ` ${only.decision.reason}` : "";
  return { text: only ? `One action${when ? ` ${when}` : ""}: ${only.summary}.${why}` : `${found.length} actions${when ? ` ${when}` : ""}: ${parts.join(", ")}.`, actions: found };
}

/** A real decision kept as a permanent check on the rules. Holds no contents. */
export interface SavedTest {
  id: string;
  name: string;
  expect: Decision["verdict"];
  app: string;
  tool: string;
  preview: Preview;
  cause: Decision["cause"] | null;
}

const previewOf = (action: Action, saved: Private | null): Preview => ({
  summary: action.summary,
  level: action.level,
  audience: action.audience,
  recovery: action.recovery,
  targets: [],
  ...(action.money && { money: action.money }),
  ...(saved?.to && { outbound: { to: saved.to } }),
  ...(saved?.places && { places: saved.places }),
});

export const toTest = (action: Action, saved: Private | null, expect: Decision["verdict"], id: string): SavedTest => ({
  id,
  name: action.summary,
  expect,
  app: action.app,
  tool: action.tool,
  preview: previewOf(action, saved),
  cause: action.decision.cause ?? null,
});

const judge = (test: Omit<SavedTest, "id" | "name" | "expect">, settings: Settings, now: number, spent = 0, tally: Tally | null = null) => decide(test.preview, { app: test.app, tool: test.tool, settings, now, spent: () => spent, tally, cause: test.cause });

export const runTest = (test: SavedTest, settings: Settings, now: number) => {
  const decision = judge(test, { ...settings, frozen: false }, now);
  return { decision, pass: decision.verdict === test.expect };
};

/** What would different rules have done with the same session? */
export function replay(actions: { action: Action; saved: Private | null }[], settings: Settings) {
  let spent = 0;
  return [...actions]
    .sort((a, b) => a.action.seq - b.action.seq)
    .map(({ action, saved }) => {
      const decision = judge({ app: action.app, tool: action.tool, preview: previewOf(action, saved), cause: action.decision.cause ?? null }, { ...settings, frozen: false }, action.at, spent);
      if (decision.verdict !== "block" && action.money && !action.money.counted) spent += action.money.amount;
      return { action, was: action.decision, now: decision, changed: decision.verdict !== action.decision.verdict };
    });
}

/** One action as OpenTelemetry spans (OTLP JSON), with contents left out. */
export function toTrace(action: Action, events: LedgerEvent[]): Json {
  const nano = (ms: number) => `${ms}000000`;
  const traceId = action.hash.slice(0, 32);
  const root = action.hash.slice(32, 48);
  const end = Math.max(action.at, ...events.map((event) => event.at));
  const attribute = (key: string, value: string) => ({ key, value: { stringValue: value } });
  return {
    resourceSpans: [
      {
        resource: { attributes: [attribute("service.name", "takeback")] },
        scopeSpans: [
          {
            scope: { name: "takeback.ledger" },
            spans: [
              {
                traceId,
                spanId: root,
                name: `execute_tool ${action.tool}`,
                kind: 1,
                startTimeUnixNano: nano(action.at),
                endTimeUnixNano: nano(end),
                attributes: [attribute("gen_ai.operation.name", "execute_tool"), attribute("gen_ai.tool.name", action.tool), attribute("gen_ai.agent.name", action.agent), attribute("takeback.status", action.status), attribute("takeback.level", action.level), attribute("takeback.rule", action.decision.rule)],
              },
              ...events.map((event, i) => ({ traceId, spanId: event.hash.slice(0, 16), parentSpanId: root, name: event.type, kind: 1, startTimeUnixNano: nano(event.at), endTimeUnixNano: nano(events[i + 1]?.at ?? event.at), attributes: [] })),
            ],
          },
        ],
      },
    ],
  };
}
