import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import type { Fields, Json, Ref, State } from "./types";

/** Stable text for a value: keys sorted, empty fields dropped. Equal values give equal text. */
export function canonical(value: Json | undefined): string {
  if (value === undefined || value === null) return "null";
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object") {
    const parts = Object.keys(value)
      .filter((key) => value[key] !== null && value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`);
    return `{${parts.join(",")}}`;
  }
  return JSON.stringify(value);
}

export const same = (a: Json | undefined, b: Json | undefined) => canonical(a) === canonical(b);
export const digest = (value: Json) => bytesToHex(sha256(utf8ToBytes(canonical(value))));
export const refKey = (ref: Ref) => `${ref.app}/${ref.kind}/${ref.id}`;

export function without(state: State, names: readonly string[] = []): State {
  if (!state) return null;
  return Object.fromEntries(Object.entries(state).filter(([key]) => !names.includes(key)));
}

/** The words a person would use for an item. */
export function nameOf(state: State, fallback: string): string {
  const fields: Fields = state ?? {};
  for (const key of ["title", "subject", "name", "path", "text"]) {
    const value = fields[key];
    if (typeof value === "string" && value) return value.length > 80 ? `${value.slice(0, 77)}...` : value;
  }
  return fallback;
}
