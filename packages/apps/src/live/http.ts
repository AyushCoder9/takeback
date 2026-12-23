import { type Fields, type Json, Rejected, type Snapshot, type Verdict, canonical } from "@takeback/core";

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * Calls a JSON API. A refusal (4xx) throws `Rejected`: nothing happened. Anything else that goes
 * wrong throws a plain error: the outcome is unknown and must be checked before trying again.
 */
export async function call(fetcher: Fetch, url: string, init: { method?: string; headers: Record<string, string>; body?: Json; allow?: number[] }): Promise<{ status: number; json: Json }> {
  const { body, allow = [], ...rest } = init;
  const response = await fetcher(url, {
    ...rest,
    signal: AbortSignal.timeout(20_000),
    ...(body !== undefined && { body: JSON.stringify(body), headers: { "content-type": "application/json", ...init.headers } }),
  });
  const raw = await response.text();
  let json: Json = null;
  try {
    json = raw ? (JSON.parse(raw) as Json) : null;
  } catch {
    json = raw.slice(0, 500);
  }
  if (response.ok || allow.includes(response.status)) return { status: response.status, json };
  const said = json && typeof json === "object" && !Array.isArray(json) ? (json.message ?? json.error_description ?? json.error) : null;
  const message = typeof said === "string" ? said : `The app answered with error ${response.status}.`;
  if (response.status === 401) throw new Rejected("The app no longer accepts this connection. Connect it again.");
  if (response.status === 429) throw new Rejected("The app is busy. Try again in a minute.");
  if (response.status < 500) throw new Rejected(message);
  throw new Error(message);
}

/** Compares items with how they were: did the call take effect? */
export function compare(before: Snapshot[], now: Snapshot[], wanted: Fields | null | undefined): Verdict {
  const changed = before.some((old, i) => canonical(old.state) !== canonical(now[i]?.state ?? null));
  if (!changed) return { happened: "no" };
  const state = now[0]?.state ?? null;
  const holds = wanted === undefined || (wanted === null ? state === null : !!state && Object.entries(wanted).every(([key, value]) => canonical(state[key]) === canonical(value)));
  return holds ? { happened: "yes", result: { refs: before.map((old) => old.ref), output: { ok: true } } } : { happened: "unsure" };
}
