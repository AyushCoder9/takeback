import { mergeDiff3 } from "node-diff3";
import { canonical, same } from "./json";
import type { Fields, Json, KindSpec, Outcome, State, Write } from "./types";

type SetChange = { $add?: Json[]; $remove?: Json[] };

const elements = (value: Json | undefined): Json[] => (Array.isArray(value) ? value : []);
const isSetChange = (value: Json | undefined): value is SetChange & Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value) && ("$add" in value || "$remove" in value);

/** Everything an action wrote to one item, including values it set that already held. */
export function writesOf(before: State, after: State, asserts: Fields = {}, kind: KindSpec = {}): Write[] {
  const writes: Write[] = [];
  if (!before !== !after) writes.push({ path: "$", before: !!before, after: !!after });
  const names = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {}), ...Object.keys(asserts)]);
  for (const name of names) {
    if (kind.ignore?.includes(name)) continue;
    const was = before?.[name] ?? null;
    const is = after?.[name] ?? null;
    const asserted = asserts[name];
    if (kind.sets?.includes(name)) {
      const old = new Set(elements(was).map(canonical));
      const now = new Set(elements(is).map(canonical));
      const insisted = isSetChange(asserted)
        ? [...(asserted.$add ?? []), ...(asserted.$remove ?? [])].map(canonical)
        : elements(asserted).map(canonical);
      for (const element of new Set([...old, ...now, ...insisted])) {
        if (old.has(element) === now.has(element) && !insisted.includes(element)) continue;
        writes.push({ path: `${name}/${element}`, before: old.has(element), after: now.has(element) });
      }
    } else if (name in asserts || !same(was, is)) {
      writes.push({ path: name, before: was, after: is });
    }
  }
  return writes;
}

/** One past action on one item. A history is every agent action on that item, oldest first. */
export interface Entry {
  actionId: string;
  /** Position in the ledger. */
  seq: number;
  before: State;
  after: State;
  writes: Write[];
  /** Where and how it was taken back, if it was. */
  undo?: { seq: number; before: State; after: State };
}

export interface ItemUndo {
  /** The state the item should end in. */
  to: State;
  outcome: Outcome;
  note: string;
}

const splitPath = (path: string): [string, string | null] => {
  const cut = path.indexOf("/");
  return cut < 0 ? [path, null] : [path.slice(0, cut), path.slice(cut + 1)];
};

function readPath(state: Fields, path: string): Json {
  const [name, element] = splitPath(path);
  if (element === null) return state[name] ?? null;
  return elements(state[name]).some((entry) => canonical(entry) === element);
}

function writePath(state: Fields, path: string, value: Json): Fields {
  const [name, element] = splitPath(path);
  const next = { ...state };
  if (element === null) {
    if (value === null) delete next[name];
    else next[name] = value;
    return next;
  }
  const rest = elements(state[name]).filter((entry) => canonical(entry) !== element);
  next[name] = value ? [...rest, JSON.parse(element) as Json] : rest;
  return next;
}

const lines = (text: string) => text.split("\n");

/** Applies the edit `from` to `to` onto a text that may differ. `null` when the same lines changed. */
export function patchText(onto: string, from: string, to: string): string | null {
  if (onto === from || from === to) return from === to ? onto : to;
  if (onto === to) return onto;
  const merged = mergeDiff3(lines(onto), lines(from), lines(to));
  return merged.conflict ? null : merged.result.join("\n");
}

/** The value in force at one moment, and who set it. */
interface Source {
  by: "start" | "person" | string;
  value: Json;
}

/**
 * Walks everything that happened to one field, in order, and returns every value it was given.
 * A person's edits are not reported to us: they show up as gaps between one write and the next.
 */
function timeline(history: Entry[], current: State, path: string): Source[] {
  const at = (state: State): Json => (path === "$" ? !!state : readPath(state ?? {}, path));
  const seen = (state: State) => path === "$" || !!state;
  const steps = history
    .flatMap((entry) => [
      { seq: entry.seq, by: entry.actionId, before: entry.before, after: entry.after, wrote: entry.writes.some((w) => w.path === path) },
      ...(entry.undo ? [{ ...entry.undo, by: null, wrote: false }] : []),
    ])
    .sort((a, b) => a.seq - b.seq);

  const first = steps.find((step) => seen(step.before));
  let value: Json = first ? at(first.before) : null;
  const sources: Source[] = [{ by: "start", value }];
  const notice = (state: State) => {
    if (!seen(state) || same(at(state), value)) return;
    value = at(state);
    sources.push({ by: "person", value });
  };
  let started = false;
  for (const step of steps) {
    // Fields before the item existed say nothing about the person.
    if (started || seen(step.before)) notice(step.before);
    started = true;
    if (!seen(step.after)) continue;
    value = at(step.after);
    if (step.by !== null && step.wrote) sources.push({ by: step.by, value });
  }
  notice(current);
  return sources;
}

/** How our own last change, or last undo, left the item. */
function lastSeen(history: Entry[]): State {
  const states = history.flatMap((entry) => [{ seq: entry.seq, state: entry.after }, ...(entry.undo ? [{ seq: entry.undo.seq, state: entry.undo.after }] : [])]);
  return states.sort((a, b) => a.seq - b.seq).at(-1)?.state ?? null;
}

/** The text as it would be had the undone edits never been made. `null` when edits overlap. */
function replayText(sources: Source[], gone: (by: string) => boolean): string | null {
  let actual = String(sources[0]?.value ?? "");
  let text: string | null = actual;
  for (const source of sources.slice(1)) {
    const next = String(source.value ?? "");
    if (!gone(source.by)) text = patchText(text, actual, next);
    if (text === null) return null;
    actual = next;
  }
  return text;
}

/**
 * Works out how to take one action back from one item, so that the item ends as it would have been
 * had the action never run. A person's later changes always win.
 */
export function undoItem(history: Entry[], actionId: string, current: State, kind: KindSpec = {}): ItemUndo {
  const index = history.findIndex((entry) => entry.actionId === actionId);
  const entry = history[index];
  if (!entry) return { to: current, outcome: "impossible", note: "The saved details for this item have expired." };
  const later = history.slice(index + 1).filter((candidate) => !candidate.undo);
  const gone = (by: string) => by === actionId || history.some((past) => past.actionId === by && past.undo);
  const settled = (path: string) => timeline(history, current, path).findLast((source) => !gone(source.by))!;
  const valueOf = (path: string, fallback: Json): Json =>
    kind.text?.includes(path) ? (replayText(timeline(history, current, path), gone) ?? fallback) : settled(path).value;

  if (!entry.before && entry.after) {
    if (!current) return { to: null, outcome: "already", note: "It was already removed." };
    if (later.length) return { to: current, outcome: "kept_later", note: "A later action still uses it, so it stays." };
    const paths = Object.keys(current).filter((name) => !kind.ignore?.includes(name) && !kind.sets?.includes(name));
    const edited =
      paths.some((path) => settled(path).by === "person") ||
      writesOf(lastSeen(history), current, {}, kind).length > 0;
    return edited
      ? { to: current, outcome: "kept_yours", note: "You changed it since, so it stays." }
      : { to: null, outcome: "restored", note: "Removed." };
  }

  if (entry.before && !entry.after) {
    if (current) return { to: current, outcome: "already", note: "It is already back." };
    // Earlier actions may have been undone while the item was gone, so every field is replayed.
    let to: Fields = { ...entry.before };
    const paths = new Set(history.flatMap((past) => past.writes.map((write) => write.path)));
    paths.delete("$");
    for (const path of paths) to = writePath(to, path, valueOf(path, to[path] ?? null));
    return { to, outcome: "restored", note: "Brought back." };
  }

  if (!current) return { to: null, outcome: "already", note: "The item no longer exists." };

  let to: Fields = current;
  let returned = 0;
  let yours = 0;
  let superseded = 0;
  for (const { path } of entry.writes) {
    const now = readPath(current, path);
    const target = valueOf(path, now);
    if (!same(now, target)) {
      to = writePath(to, path, target);
      returned++;
      continue;
    }
    const by = settled(path).by;
    if (by === "person") yours++;
    else if (later.some((past) => past.actionId === by)) superseded++;
  }
  if (returned && yours) return { to, outcome: "restored", note: "Put back. The parts you changed since were kept." };
  if (returned) return { to, outcome: "restored", note: "Put back as it was." };
  if (yours) return { to, outcome: "kept_yours", note: "You changed it since, so your version stays." };
  if (superseded) return { to, outcome: "kept_later", note: "A later action set this too, so that one stands." };
  return { to, outcome: "already", note: "It already matches how it was." };
}
