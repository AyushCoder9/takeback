import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { canonical } from "../src/json";
import { type Entry, patchText, undoItem, writesOf } from "../src/merge";
import type { Fields, KindSpec, State } from "../src/types";

const kind: KindSpec = { sets: ["labels"], text: ["body"] };

type Op = { by: "agent" | "human"; do: "create" } | { by: "agent" | "human"; do: "set"; field: "a" | "b"; value: number } | { by: "agent" | "human"; do: "label"; name: string; on: boolean } | { by: "agent" | "human"; do: "delete" };

/** The pretend app. Operations on something that does not exist do nothing. */
function step(state: State, op: Op, human: number): State {
  if (op.do === "create") return state ?? { a: 0, b: 0, labels: ["old"] };
  if (!state) return null;
  if (op.do === "delete") return null;
  // A person never happens to type exactly what the agent wrote. See "known limit" below.
  if (op.do === "set") return { ...state, [op.field]: op.by === "human" ? 1000 + human : op.value };
  const name = op.by === "human" && op.on ? `mine-${human}` : op.name;
  const rest = (state.labels as string[]).filter((label) => label !== name);
  return { ...state, labels: op.on ? [...rest, name] : rest };
}

const normal = (state: State) => canonical(state && { ...state, labels: [...(state.labels as string[])].sort() });
const asserted = (op: Op): Fields => (op.do === "set" ? { [op.field]: op.value } : op.do === "label" ? { labels: op.on ? { $add: [op.name] } : { $remove: [op.name] } } : {});

const who = fc.constantFrom("agent" as const, "agent" as const, "human" as const);
const op: fc.Arbitrary<Op> = fc.oneof(
  { weight: 1, arbitrary: fc.record({ by: who, do: fc.constant("create" as const) }) },
  { weight: 6, arbitrary: fc.record({ by: who, do: fc.constant("set" as const), field: fc.constantFrom("a" as const, "b" as const), value: fc.integer({ min: 0, max: 2 }) }) },
  { weight: 5, arbitrary: fc.record({ by: who, do: fc.constant("label" as const), name: fc.constantFrom("old", "x", "y"), on: fc.boolean() }) },
  { weight: 1, arbitrary: fc.record({ by: who, do: fc.constant("delete" as const) }) },
);

const undo = fc.record({ do: fc.constant("undo" as const), picks: fc.array(fc.nat(50), { minLength: 1, maxLength: 3 }) });
const runs = Number(process.env.HISTORIES ?? 20_000);

describe("undo", () => {
  it("matches replaying the same history without the undone actions", async () => {
    await fc.assert(
      fc.property(fc.boolean(), fc.array(fc.oneof({ weight: 3, arbitrary: op }, { weight: 1, arbitrary: undo }), { maxLength: 18 }), (exists, ops) => {
        const start: State = exists ? { a: 0, b: 0, labels: ["old"] } : null;
        const history: Entry[] = [];
        // Calls the app refused at the time never happened, so they are not replayed. IDs are never reused.
        const acted = new Map<number, Op>();
        let everExisted = exists;
        let state = start;
        ops.forEach((next, at) => {
          if (next.do === "undo") {
            const open = history.filter((entry) => !entry.undo);
            const chosen = new Set(next.picks.map((pick) => open[pick % open.length]).filter((entry) => entry !== undefined));
            // One undo can take back several actions: newest first.
            for (const entry of [...chosen].sort((x, y) => y.seq - x.seq)) {
              const made = entry.writes.some((write) => write.path === "$" && write.after === true);
              // The stated exception: something others have built on is not deleted.
              if (made && [...acted.keys()].some((other) => other > entry.seq)) continue;
              const plan = undoItem(history, entry.actionId, state, kind);
              entry.undo = { seq: at + entry.seq / -1000 + 0.5, before: state, after: plan.to };
              state = plan.to;
              acted.delete(entry.seq);
            }
            return;
          }
          if (next.do === "create" ? everExisted : !state) return;
          const after = step(state, next, at);
          // A person's edit that changes nothing leaves no trace in the app, so it cannot count.
          if (next.by === "human" && normal(after) === normal(state)) return;
          acted.set(at, next);
          everExisted = true;
          if (next.by === "agent") history.push({ seq: at, actionId: String(at), before: state, after, writes: writesOf(state, after, asserted(next), kind) });
          state = after;
        });
        let expected = start;
        for (const [at, next] of acted) expected = step(expected, next, at);
        expect(normal(state)).toBe(normal(expected));
      }),
      { numRuns: runs },
    );
  }, 600_000);

  const entry = (id: string, before: State, after: State): Entry => ({ actionId: id, before, after, writes: writesOf(before, after, {}, kind), seq: Number(id) });

  it("keeps an edit made afterwards", () => {
    const history = [entry("1", { a: 1, b: 1 }, { a: 2, b: 2 })];
    expect(undoItem(history, "1", { a: 9, b: 2 }, kind)).toMatchObject({ to: { a: 9, b: 1 }, outcome: "restored" });
  });

  it("does not delete something the person has since edited", () => {
    expect(undoItem([entry("1", null, { a: 1 })], "1", { a: 5 }, kind)).toMatchObject({ to: { a: 5 }, outcome: "kept_yours" });
  });

  it("known limit: a person retyping the agent's exact value looks untouched", () => {
    expect(undoItem([entry("1", { a: 1 }, { a: 2 })], "1", { a: 2 }, kind).to).toEqual({ a: 1 });
  });

  it("takes back text edits in any order when they touch different lines", async () => {
    // Lines far enough apart never overlap, so the right answer is always known.
    const edit = fc.record({ by: fc.constantFrom("agent", "agent", "human"), line: fc.integer({ min: 0, max: 5 }) });
    await fc.assert(
      fc.property(fc.uniqueArray(edit, { selector: (e) => e.line, maxLength: 6 }), fc.array(fc.boolean(), { minLength: 6, maxLength: 6 }), (edits, coin) => {
        const page = (on: number[]) => Array.from({ length: 30 }, (_, i) => (i % 5 === 2 && on.includes((i - 2) / 5) ? `edited ${i}` : `line ${i}`)).join("\n");
        const live = edits.map((e) => e.line);
        const history: Entry[] = edits
          .map((e, i) => {
            const before = { body: page(live.slice(0, i)) };
            const after = { body: page(live.slice(0, i + 1)) };
            return { seq: i, actionId: e.by === "agent" ? String(i) : "", before, after, writes: writesOf(before, after, {}, kind) };
          })
          .filter((past) => past.actionId !== "");
        let state: State = { body: page(live) };
        const removed = new Set<number>();
        let seq = 100;
        for (const [i, past] of history.entries()) {
          if (!coin[i]) continue;
          const plan = undoItem(history, past.actionId, state, kind);
          past.undo = { seq: seq++, before: state, after: plan.to };
          state = plan.to;
          removed.add(edits[past.seq]!.line);
        }
        expect(state).toEqual({ body: page(live.filter((line) => !removed.has(line))) });
      }),
      { numRuns: runs / 10 },
    );
  });

  it("takes one text edit out from between others", () => {
    const text = ["one", "two", "three", "four", "five"];
    const edited = text.with(1, "TWO").join("\n");
    const now = text.with(1, "TWO").with(4, "FIVE").join("\n");
    expect(patchText(now, edited, text.join("\n"))).toBe(text.with(4, "FIVE").join("\n"));
    expect(patchText(text.with(1, "mine").join("\n"), edited, text.join("\n"))).toBeNull();
  });
});
