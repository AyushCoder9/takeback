import type { Action, ActionQuery, Json, LedgerEvent, Private, Store } from "./types";

/** Keeps everything in memory. Used by the demo and the tests. */
export class MemoryStore implements Store {
  private log: LedgerEvent[] = [];
  private actions = new Map<string, string>();
  private privates = new Map<string, { value: string; expires: number }>();
  private touched = new Map<string, string[]>();
  private kv = new Map<string, string>();

  append(event: LedgerEvent) {
    this.log.push(JSON.parse(JSON.stringify(event)) as LedgerEvent);
  }
  events(afterSeq = 0) {
    return this.log.filter((event) => event.seq > afterSeq);
  }
  lastEvent() {
    return this.log.at(-1) ?? null;
  }
  put(action: Action) {
    this.actions.set(action.id, JSON.stringify(action));
  }
  get(id: string) {
    const text = this.actions.get(id);
    return text ? (JSON.parse(text) as Action) : null;
  }
  list({ status, run, app, since, until, before, limit = 500 }: ActionQuery = {}) {
    return [...this.actions.values()]
      .map((text) => JSON.parse(text) as Action)
      .filter((a) => (!status || status.includes(a.status)) && (!run || a.run === run) && (!app || a.app === app) && (!since || a.at >= since) && (!until || a.at < until) && (!before || a.seq < before))
      .sort((a, b) => b.seq - a.seq)
      .slice(0, limit);
  }
  putPrivate(id: string, value: Private, expires: number) {
    this.privates.set(id, { value: JSON.stringify(value), expires });
  }
  getPrivate(id: string) {
    const row = this.privates.get(id);
    return row ? (JSON.parse(row.value) as Private) : null;
  }
  expire(now: number) {
    const old = [...this.privates].filter(([, row]) => row.expires <= now).map(([id]) => id);
    for (const id of old) this.privates.delete(id);
    return old;
  }
  touch(ref: string, actionId: string) {
    const ids = this.touched.get(ref) ?? [];
    if (!ids.includes(actionId)) this.touched.set(ref, [...ids, actionId]);
  }
  touching(ref: string) {
    return this.touched.get(ref) ?? [];
  }
  getKv<T extends Json>(key: string) {
    const text = this.kv.get(key);
    return text === undefined ? null : (JSON.parse(text) as T);
  }
  keys(prefix: string) {
    return [...this.kv.keys()].filter((key) => key.startsWith(prefix));
  }
  eventsOf(action: string) {
    return this.log.filter((event) => event.action === action);
  }
  count() {
    return this.actions.size;
  }
  setKv(key: string, value: Json | null) {
    if (value === null) this.kv.delete(key);
    else this.kv.set(key, JSON.stringify(value));
  }
}
