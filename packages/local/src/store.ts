import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Action, ActionQuery, Json, LedgerEvent, Private, Store } from "@takeback/core";

const SCHEMA = `
  PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY, action TEXT, json TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS actions (id TEXT PRIMARY KEY, seq INTEGER NOT NULL, status TEXT NOT NULL, json TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS actions_status ON actions (status, seq);
  CREATE TABLE IF NOT EXISTS privates (id TEXT PRIMARY KEY, expires INTEGER NOT NULL, json TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS touches (ref TEXT NOT NULL, action TEXT NOT NULL, PRIMARY KEY (ref, action));
  CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, json TEXT NOT NULL);`;

/** The ledger on this computer, readable only by the person who owns it. */
export class FileStore implements Store {
  private readonly db: DatabaseSync;
  constructor(file: string) {
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(file);
    this.db.exec(SCHEMA);
  }
  private rows<T>(sql: string, ...values: (string | number)[]): T[] {
    return this.db
      .prepare(sql)
      .all(...values)
      .map((row) => JSON.parse((row as { json: string }).json) as T);
  }
  private run = (sql: string, ...values: (string | number | null)[]) => void this.db.prepare(sql).run(...values);

  append = (event: LedgerEvent) => this.run("INSERT INTO events VALUES (?, ?, ?)", event.seq, event.action, JSON.stringify(event));
  events = (afterSeq = 0) => this.rows<LedgerEvent>("SELECT json FROM events WHERE seq > ? ORDER BY seq", afterSeq);
  eventsOf = (action: string) => this.rows<LedgerEvent>("SELECT json FROM events WHERE action = ? ORDER BY seq", action);
  lastEvent = () => this.rows<LedgerEvent>("SELECT json FROM events ORDER BY seq DESC LIMIT 1")[0] ?? null;
  put = (action: Action) => this.run("INSERT OR REPLACE INTO actions VALUES (?, ?, ?, ?)", action.id, action.seq, action.status, JSON.stringify(action));
  get = (id: string) => this.rows<Action>("SELECT json FROM actions WHERE id = ?", id)[0] ?? null;
  list({ status, run, app, since, until, before, limit = 500 }: ActionQuery = {}) {
    // ponytail: filters in memory. One person's folder never has enough actions to matter.
    return this.rows<Action>("SELECT json FROM actions ORDER BY seq DESC")
      .filter((a) => (!status || status.includes(a.status)) && (!run || a.run === run) && (!app || a.app === app) && (!since || a.at >= since) && (!until || a.at < until) && (!before || a.seq < before))
      .slice(0, limit);
  }
  count = () => (this.db.prepare("SELECT COUNT(*) AS n FROM actions").get() as { n: number }).n;
  putPrivate = (id: string, value: Private, expires: number) => this.run("INSERT OR REPLACE INTO privates VALUES (?, ?, ?)", id, expires, JSON.stringify(value));
  getPrivate = (id: string) => this.rows<Private>("SELECT json FROM privates WHERE id = ?", id)[0] ?? null;
  expire = (now: number) =>
    this.db
      .prepare("DELETE FROM privates WHERE expires <= ? RETURNING id")
      .all(now)
      .map((row) => (row as { id: string }).id);
  touch = (ref: string, action: string) => this.run("INSERT OR IGNORE INTO touches VALUES (?, ?)", ref, action);
  touching = (ref: string) =>
    this.db
      .prepare("SELECT action FROM touches JOIN actions ON actions.id = action WHERE ref = ? ORDER BY seq")
      .all(ref)
      .map((row) => (row as { action: string }).action);
  getKv = <T extends Json>(key: string) => this.rows<T>("SELECT json FROM kv WHERE key = ?", key)[0] ?? null;
  setKv = (key: string, value: Json | null) => (value === null ? this.run("DELETE FROM kv WHERE key = ?", key) : this.run("INSERT OR REPLACE INTO kv VALUES (?, ?)", key, JSON.stringify(value)));
  keys = (prefix: string) =>
    this.db
      .prepare("SELECT key FROM kv WHERE substr(key, 1, ?) = ?")
      .all(prefix.length, prefix)
      .map((row) => (row as { key: string }).key);
}
