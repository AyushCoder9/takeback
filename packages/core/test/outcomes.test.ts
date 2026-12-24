import { describe, expect, it } from "vitest";
import { type Entry, patchText, undoItem, writesOf } from "../src/merge";
import type { Fields, KindSpec, State } from "../src/types";

// The random-history test checks that undo lands on the right state. These pin down what it says
// about it, and the small helpers it is built on, case by case.

const step = (actionId: string, seq: number, before: State, after: State, asserts: Fields = {}, kind: KindSpec = {}): Entry => ({ actionId, seq, before, after, writes: writesOf(before, after, asserts, kind) });

describe("writesOf", () => {
  it("records creation, removal, changed fields and values the action insisted on", () => {
    expect(writesOf(null, { a: 1 })).toEqual([
      { path: "$", before: false, after: true },
      { path: "a", before: null, after: 1 },
    ]);
    expect(writesOf({ a: 1 }, null)).toEqual([
      { path: "$", before: true, after: false },
      { path: "a", before: 1, after: null },
    ]);
    expect(writesOf({ a: 1, b: 2 }, { a: 1, b: 3 })).toEqual([{ path: "b", before: 2, after: 3 }]);
    expect(writesOf({ a: 1 }, { a: 1 }, { a: 1 })).toEqual([{ path: "a", before: 1, after: 1 }]);
    expect(writesOf({ a: 1, seen: 1 }, { a: 2, seen: 2 }, {}, { ignore: ["seen"] })).toEqual([{ path: "a", before: 1, after: 2 }]);
  });

  it("treats sets as items added and removed, including ones the action insisted on", () => {
    const kind = { sets: ["tags"] };
    expect(writesOf({ tags: ["a", "b"] }, { tags: ["b", "c"] }, {}, kind)).toEqual([
      { path: 'tags/"a"', before: true, after: false },
      { path: 'tags/"c"', before: false, after: true },
    ]);
    expect(writesOf({ tags: ["a"] }, { tags: ["a"] }, { tags: { $add: ["a"] } }, kind)).toEqual([{ path: 'tags/"a"', before: true, after: true }]);
    expect(writesOf({ tags: ["a"] }, { tags: ["a"] }, { tags: { $remove: ["z"] } }, kind)).toEqual([{ path: 'tags/"z"', before: false, after: false }]);
    expect(writesOf({ tags: ["a"] }, { tags: ["a"] }, { tags: ["a"] }, kind)).toEqual([{ path: 'tags/"a"', before: true, after: true }]);
    expect(writesOf({ tags: "oops" }, { tags: ["a"] }, {}, kind)).toEqual([{ path: 'tags/"a"', before: false, after: true }]);
  });
});

describe("patchText", () => {
  it("takes one change out of text that was edited since", () => {
    expect(patchText("one\nTWO\nthree\nfour\n", "one\ntwo\nthree\nfour\n", "one\nTWO\nthree\nfour\n")).toBe("one\nTWO\nthree\nfour\n");
    expect(patchText("one\nTWO\nthree\nFOUR\n", "one\ntwo\nthree\nfour\n", "one\nTWO\nthree\nfour\n")).toBe("one\nTWO\nthree\nFOUR\n");
    expect(patchText("same", "a", "a")).toBe("same");
    expect(patchText("b", "a", "b")).toBe("b");
    expect(patchText("x", "a", "b")).toBeNull();
  });
});

describe("undoItem says what happened", () => {
  it("can't undo without saved details", () => {
    expect(undoItem([], "gone", { a: 1 })).toEqual({ to: { a: 1 }, outcome: "impossible", note: "The saved details for this item have expired." });
  });

  it("puts a field back, and keeps the parts you changed", () => {
    const history = [step("A", 1, { title: "a", time: 1 }, { title: "b", time: 2 })];
    expect(undoItem(history, "A", { title: "b", time: 2 })).toEqual({ to: { title: "a", time: 1 }, outcome: "restored", note: "Put back as it was." });
    expect(undoItem(history, "A", { title: "yours", time: 2 })).toEqual({ to: { title: "yours", time: 1 }, outcome: "restored", note: "Put back. The parts you changed since were kept." });
    expect(undoItem(history, "A", { title: "yours", time: 9 })).toEqual({ to: { title: "yours", time: 9 }, outcome: "kept_yours", note: "You changed it since, so your version stays." });
    // You put it back by hand: that is your change, and it stays.
    expect(undoItem(history, "A", { title: "a", time: 1 })).toEqual({ to: { title: "a", time: 1 }, outcome: "kept_yours", note: "You changed it since, so your version stays." });
    const undone = [{ ...history[0]!, undo: { seq: 2, before: { title: "b", time: 2 }, after: { title: "a", time: 1 } } }];
    expect(undoItem(undone, "A", { title: "a", time: 1 })).toEqual({ to: { title: "a", time: 1 }, outcome: "already", note: "It already matches how it was." });
  });

  it("lets a later action's value stand", () => {
    const history = [step("A", 1, { t: "a" }, { t: "b" }), step("B", 2, { t: "b" }, { t: "c" })];
    expect(undoItem(history, "A", { t: "c" })).toEqual({ to: { t: "c" }, outcome: "kept_later", note: "A later action set this too, so that one stands." });
    expect(undoItem(history, "B", { t: "c" }).to).toEqual({ t: "b" });
  });

  it("removes what it created, unless you or a later action used it", () => {
    const made = [step("A", 1, null, { t: "new" })];
    expect(undoItem(made, "A", { t: "new" })).toEqual({ to: null, outcome: "restored", note: "Removed." });
    expect(undoItem(made, "A", null)).toEqual({ to: null, outcome: "already", note: "It was already removed." });
    expect(undoItem(made, "A", { t: "edited" })).toEqual({ to: { t: "edited" }, outcome: "kept_yours", note: "You changed it since, so it stays." });
    expect(undoItem(made, "A", { t: "new", extra: 1 }).outcome).toBe("kept_yours");
    const used = [...made, step("B", 2, { t: "new" }, { t: "newer" })];
    expect(undoItem(used, "A", { t: "newer" })).toEqual({ to: { t: "newer" }, outcome: "kept_later", note: "A later action still uses it, so it stays." });
    expect(undoItem(made, "A", { t: "new", seen: 2 }, { ignore: ["seen"] }).outcome).toBe("restored");
  });

  it("brings back what it deleted, with earlier undos already applied", () => {
    const history = [step("A", 1, { t: "a", n: 1 }, { t: "b", n: 1 }), step("B", 2, { t: "b", n: 1 }, null)];
    history[0]!.undo = { seq: 3, before: null, after: null };
    expect(undoItem(history, "B", null)).toEqual({ to: { t: "a", n: 1 }, outcome: "restored", note: "Brought back." });
    expect(undoItem(history, "B", { t: "b", n: 1 })).toEqual({ to: { t: "b", n: 1 }, outcome: "already", note: "It is already back." });
  });

  it("says when the item is gone", () => {
    expect(undoItem([step("A", 1, { t: "a" }, { t: "b" })], "A", null)).toEqual({ to: null, outcome: "already", note: "The item no longer exists." });
  });

  it("puts set items back without touching ones you added", () => {
    const kind = { sets: ["tags"] };
    const history = [step("A", 1, { tags: ["inbox"] }, { tags: [] }, {}, kind)];
    expect(undoItem(history, "A", { tags: ["mine"] }, kind)).toEqual({ to: { tags: ["mine", "inbox"] }, outcome: "restored", note: "Put back as it was." });
  });

  it("merges text by line, keeping your later lines", () => {
    const kind = { text: ["body"] };
    const history = [step("A", 1, { body: "one\ntwo\nthree\n" }, { body: "one\nTWO\nthree\n" }, {}, kind)];
    expect(undoItem(history, "A", { body: "one\nTWO\nthree\nfour\n" }, kind).to).toEqual({ body: "one\ntwo\nthree\nfour\n" });
  });
});
