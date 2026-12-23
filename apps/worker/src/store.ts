import type { Action, ActionQuery, Json, LedgerEvent, Private, Store } from "@takeback/core";
import { open, seal } from "./seal";

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, action TEXT, type TEXT NOT NULL, patch TEXT NOT NULL, prev TEXT NOT NULL, hash TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS events_action ON events (action)",
  "CREATE TABLE IF NOT EXISTS actions (id TEXT PRIMARY KEY, seq INTEGER NOT NULL, at INTEGER NOT NULL, run TEXT NOT NULL, app TEXT NOT NULL, status TEXT NOT NULL, json TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS actions_seq ON actions (seq)",
  "CREATE INDEX IF NOT EXISTS actions_status ON actions (status, seq)",
  "CREATE TABLE IF NOT EXISTS privates (id TEXT PRIMARY KEY, expires INTEGER NOT NULL, sealed BLOB NOT NULL)",
  "CREATE INDEX IF NOT EXISTS privates_expires ON privates (expires)",
  "CREATE TABLE IF NOT EXISTS touches (ref TEXT NOT NULL, action TEXT NOT NULL, PRIMARY KEY (ref, action))",
  "CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, at INTEGER NOT NULL, sealed BLOB NOT NULL)",
];

/** The ledger's tables inside one Durable Object. Contents and settings are encrypted with the account's key. */
export class SqlStore implements Store {
  constructor(
    private readonly sql: SqlStorage,
    private readonly key: Uint8Array,
  ) {
    for (const statement of SCHEMA) sql.exec(statement);
  }

  append(event: LedgerEvent) {
    this.sql.exec("INSERT INTO events VALUES (?, ?, ?, ?, ?, ?, ?)", event.seq, event.at, event.action, event.type, JSON.stringify(event.patch), event.prev, event.hash);
  }
  private event = (row: Record<string, SqlStorageValue>) => ({ ...row, patch: JSON.parse(row.patch as string) as Json }) as unknown as LedgerEvent;
  events(afterSeq = 0) {
    return this.sql.exec("SELECT * FROM events WHERE seq > ? ORDER BY seq", afterSeq).toArray().map(this.event);
  }
  eventsOf(action: string) {
    return this.sql.exec("SELECT * FROM events WHERE action = ? ORDER BY seq", action).toArray().map(this.event);
  }
  lastEvent() {
    const [row] = this.sql.exec("SELECT * FROM events ORDER BY seq DESC LIMIT 1").toArray();
    return row ? this.event(row) : null;
  }

  put(action: Action) {
    this.sql.exec("INSERT OR REPLACE INTO actions VALUES (?, ?, ?, ?, ?, ?, ?)", action.id, action.seq, action.at, action.run, action.app, action.status, JSON.stringify(action));
  }
  get(id: string) {
    const [row] = this.sql.exec<{ json: string }>("SELECT json FROM actions WHERE id = ?", id).toArray();
    return row ? (JSON.parse(row.json) as Action) : null;
  }
  list({ status, run, app, since, until, before, limit = 500 }: ActionQuery = {}) {
    const where: string[] = [];
    const values: SqlStorageValue[] = [];
    const add = (text: string, ...more: SqlStorageValue[]) => {
      where.push(text);
      values.push(...more);
    };
    if (status) add(`status IN (${status.map(() => "?").join(",")})`, ...status);
    if (run) add("run = ?", run);
    if (app) add("app = ?", app);
    if (since) add("at >= ?", since);
    if (until) add("at < ?", until);
    if (before) add("seq < ?", before);
    return this.sql
      .exec<{ json: string }>(`SELECT json FROM actions ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY seq DESC LIMIT ?`, ...values, limit)
      .toArray()
      .map((row) => JSON.parse(row.json) as Action);
  }
  /** Everything after a moment in time, for exports and rebuilding. */
  count() {
    return this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM actions").one().n;
  }

  putPrivate(id: string, value: Private, expires: number) {
    this.sql.exec("INSERT OR REPLACE INTO privates VALUES (?, ?, ?)", id, expires, seal(this.key, JSON.stringify(value)));
  }
  getPrivate(id: string) {
    const [row] = this.sql.exec<{ sealed: ArrayBuffer }>("SELECT sealed FROM privates WHERE id = ?", id).toArray();
    return row ? (JSON.parse(open(this.key, new Uint8Array(row.sealed))) as Private) : null;
  }
  expire(now: number) {
    const ids = this.sql
      .exec<{ id: string }>("DELETE FROM privates WHERE expires <= ? RETURNING id", now)
      .toArray()
      .map((row) => row.id);
    // What an agent read or was told is only needed while its session is fresh.
    this.sql.exec("DELETE FROM kv WHERE at < ? AND (key LIKE 'read:%' OR key LIKE 'said:%')", now - 7 * 86_400_000);
    return ids;
  }
  nextExpiry() {
    return this.sql.exec<{ at: number | null }>("SELECT MIN(expires) AS at FROM privates").one().at;
  }

  touch(ref: string, actionId: string) {
    this.sql.exec("INSERT OR IGNORE INTO touches VALUES (?, ?)", ref, actionId);
  }
  touching(ref: string) {
    return this.sql
      .exec<{ action: string }>("SELECT action FROM touches JOIN actions ON actions.id = touches.action WHERE ref = ? ORDER BY actions.seq", ref)
      .toArray()
      .map((row) => row.action);
  }

  getKv<T extends Json>(key: string) {
    const [row] = this.sql.exec<{ sealed: ArrayBuffer }>("SELECT sealed FROM kv WHERE key = ?", key).toArray();
    return row ? (JSON.parse(open(this.key, new Uint8Array(row.sealed))) as T) : null;
  }
  setKv(key: string, value: Json | null) {
    if (value === null) this.sql.exec("DELETE FROM kv WHERE key = ?", key);
    else this.sql.exec("INSERT OR REPLACE INTO kv VALUES (?, ?, ?)", key, Date.now(), seal(this.key, JSON.stringify(value)));
  }
  keys(prefix: string) {
    return this.sql
      .exec<{ key: string }>("SELECT key FROM kv WHERE key >= ? AND key < ?", prefix, `${prefix}\uffff`)
      .toArray()
      .map((row) => row.key);
  }
}
