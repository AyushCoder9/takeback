import type { AccountView, Action } from "@takeback/core";
import type { Client } from "./types";

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

type Answer = (method: string, path: string, body?: unknown) => Promise<unknown>;
let answers: Answer | null = null;
/** Lets the preview answer requests in the browser, while there is no server. */
export const answerLocally = (answer: Answer | null) => {
  answers = answer;
};

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  if (answers) return (await answers(method, path, body)) as T;
  let response: Response;
  try {
    response = await fetch(`/api${path}`, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "content-type": "application/json" } }) });
  } catch {
    throw new ApiError("offline", "You seem to be offline. Nothing was changed.", 0);
  }
  const json = (await response.json().catch(() => null)) as (T & { code?: string; message?: string }) | null;
  if (!response.ok || json === null) throw new ApiError(json?.code ?? "unavailable", json?.message ?? "Takeback isn't reachable right now. Try again in a minute.", response.status);
  return json;
}

/** The product, talking to the server. Live updates arrive over a socket, with polling as a fallback. */
export class LiveClient implements Client {
  readonly mode = "live";
  private current: AccountView | null = null;
  private listeners = new Set<() => void>();
  private socket: WebSocket | null = null;
  private retry = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private poll: ReturnType<typeof setInterval> | undefined;
  private closed = false;

  view = () => this.current;
  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }
  private set(view: AccountView) {
    this.current = view;
    for (const listener of this.listeners) listener();
  }

  open() {
    this.closed = false;
    void this.refresh().catch(() => undefined);
    void this.connect();
    document.addEventListener("visibilitychange", this.wake);
    window.addEventListener("online", this.wake);
  }
  close() {
    this.closed = true;
    clearTimeout(this.timer);
    clearInterval(this.poll);
    this.poll = undefined;
    this.socket?.close();
    document.removeEventListener("visibilitychange", this.wake);
    window.removeEventListener("online", this.wake);
  }
  private wake = () => {
    if (document.visibilityState !== "visible") return;
    void this.refresh().catch(() => undefined);
    if (this.socket?.readyState !== WebSocket.OPEN) void this.connect();
  };

  private async connect() {
    if (this.closed || this.socket) return;
    try {
      const { url } = await api<{ url: string }>("GET", "/live");
      const socket = new WebSocket(url);
      this.socket = socket;
      socket.onopen = () => {
        this.retry = 0;
        clearInterval(this.poll);
        this.poll = undefined;
      };
      socket.onmessage = ({ data }) => {
        if (data === "pong") return;
        const message = JSON.parse(data as string) as { type: string; action?: Action; chat?: AccountView["chat"] };
        if (message.type === "action") this.merge(message.action!);
        else if (message.type === "chat" && this.current) this.set({ ...this.current, chat: message.chat! });
        else void this.refresh().catch(() => undefined);
      };
      socket.onclose = () => {
        this.socket = null;
        this.later();
      };
    } catch {
      this.socket = null;
      this.later();
    }
  }
  private later() {
    if (this.closed) return;
    this.poll ??= setInterval(() => document.visibilityState === "visible" && void this.refresh().catch(() => undefined), 15_000);
    this.timer = setTimeout(() => void this.connect(), Math.min(60_000, 1_000 * 2 ** this.retry++));
  }

  private merge(action: Action) {
    const view = this.current;
    if (!view) return;
    const put = (list: Action[], keep: boolean) => (keep ? [action, ...list.filter((entry) => entry.id !== action.id)].sort((a, b) => b.seq - a.seq) : list.filter((entry) => entry.id !== action.id));
    const isNew = !view.recent.some((entry) => entry.id === action.id);
    this.set({ ...view, total: view.total + (isNew ? 1 : 0), waiting: put(view.waiting, action.status === "held" || action.status === "asking"), recent: put(view.recent, true).slice(0, 200) });
  }

  refresh = async () => this.set(await api<AccountView>("GET", "/view"));
  private async then<T>(work: Promise<T>): Promise<T> {
    const result = await work;
    await this.refresh();
    return result;
  }

  list: Client["list"] = (query) => api("GET", `/actions?${new URLSearchParams(Object.entries(query).flatMap(([key, value]) => (value === undefined ? [] : [[key, String(value)]])))}`);
  details: Client["details"] = (id) => api("GET", `/actions/${encodeURIComponent(id)}`);
  decide: Client["decide"] = (action, approve, args) => this.then(api("POST", `/actions/${action.id}/decision`, { approve, hash: action.hash, ...(args && { args }) }));
  plan: Client["plan"] = (actions, dependents) => api("POST", "/undo/plan", { actions, dependents });
  undo: Client["undo"] = async (actions, { hash }, dependents) => (await this.then(api<{ actions: Action[] }>("POST", "/undo", { actions, dependents, hash }))).actions;
  settings: Client["settings"] = async (change) => void (await this.then(api("PUT", "/settings", change)));
  freeze: Client["freeze"] = async (frozen) => void (await this.then(api("POST", "/freeze", { frozen })));
  forget: Client["forget"] = async (tool, audience) => void (await this.then(api("POST", "/forget", { tool, audience })));
  ask: Client["ask"] = (question) => api("POST", "/ask", { question, offset: -new Date().getTimezoneOffset() });
  assist: Client["assist"] = async (request) => void (await this.then(api("POST", "/assistant", { request })));
  switchApp: Client["switchApp"] = async (app, on) => void (await this.then(api("PUT", `/apps/${app}`, { on })));
  practice: Client["practice"] = () => api("GET", "/practice");
  editPractice: Client["editPractice"] = async (ref, change) => void (await api("POST", "/practice/edit", { ref, change }));
  resetPractice: Client["resetPractice"] = async () => void (await this.then(api("POST", "/practice/reset", {})));
  saveTest: Client["saveTest"] = async (id, expect) => void (await this.then(api("PUT", `/tests/${id}`, { expect })));
  removeTest: Client["removeTest"] = async (id) => void (await this.then(api("DELETE", `/tests/${id}`)));
  replay: Client["replay"] = (run, rules) => api("POST", "/replay", { run, rules });
  trace: Client["trace"] = (id) => api("GET", `/actions/${id}/trace`);
}
