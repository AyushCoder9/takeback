import { type Connector, Engine, type Fields, type Json, MemoryStore } from "@takeback/core";
import { describe, expect, it } from "vitest";
import { type Fetch, githubLive, paypalSandbox, slackLive } from "../src/live";

type Reply = { status?: number; json?: Json };
/** Serves an app's API from memory, in the format its documentation describes. */
const server = (handle: (method: string, path: string, body: Fields, headers: Headers) => Reply) => {
  const state = { lose: false, calls: [] as string[] };
  const fetcher: Fetch = async (url, init) => {
    const { pathname, search } = new URL(url);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" && init.body.startsWith("{") ? (JSON.parse(init.body) as Fields) : {};
    state.calls.push(`${method} ${pathname}`);
    const { status = 200, json = null } = handle(method, decodeURIComponent(pathname + search), body, new Headers(init?.headers));
    if (state.lose && method !== "GET") {
      state.lose = false;
      throw new TypeError("network connection lost");
    }
    return new Response(status === 204 ? null : JSON.stringify(json), { status });
  };
  return { fetcher, state };
};
function ledger(connector: Connector) {
  const store = new MemoryStore();
  const clock = { now: Date.UTC(2026, 11, 23) };
  let n = 0;
  const engine = new Engine({ store, connectors: () => [connector], now: () => clock.now, id: () => `key-${++n}` });
  const act = async (tool: string, args: Fields) => {
    let { action, output } = await engine.propose({ tool, args, agent: "Test", run: "r" });
    if (action.status === "held" || action.status === "asking") ({ action, output } = await engine.resolve(action.id, { approve: true, hash: action.hash, by: "me" }));
    return { action, output };
  };
  const undo = async (id: string) => {
    const plan = await engine.plan([id]);
    return (await engine.undo([id], { hash: plan.hash, by: "me" })).actions[0]!;
  };
  const later = async () => {
    clock.now += 5_000;
    await engine.tick();
  };
  return { act, undo, later, store };
}

function fakeGitHub() {
  const files = new Map<string, { sha: string; content: string }>([["main:src/a.ts", { sha: "s1", content: "one\ntwo\nthree\nfour\nfive\n" }]]);
  const issues = new Map<number, Fields>([[1, { number: 1, title: "Bug", body: "It breaks", state: "open", labels: [{ name: "bug" }] }]]);
  const branches = new Map([
    ["main", "c1"],
    ["old", "c0"],
  ]);
  const comments = new Map<number, Fields>();
  let n = 1;
  const api = server((method, path, body, headers): Reply => {
    if (headers.get("authorization") !== "Bearer good") return { status: 401, json: { message: "Bad credentials" } };
    if (path === "/repos/me/app") return { json: { private: true, default_branch: "main" } };
    let match = /^\/repos\/me\/app\/contents\/([^?]+)(?:\?ref=(.+))?$/.exec(path);
    if (match) {
      const key = `${match[2] ?? String(body.branch)}:${match[1]}`;
      const file = files.get(key);
      if (method === "GET")
        return file
          ? {
              json: {
                type: "file",
                encoding: "base64",
                sha: file.sha,
                content: Buffer.from(file.content)
                  .toString("base64")
                  .replace(/(.{60})/g, "$1\n"),
              },
            }
          : { status: 404, json: { message: "Not Found" } };
      if (file && body.sha !== file.sha) return { status: 409, json: { message: "sha does not match" } };
      if (method === "DELETE") files.delete(key);
      else files.set(key, { sha: `s${++n}`, content: Buffer.from(String(body.content), "base64").toString() });
      return { json: { commit: {} } };
    }
    match = /^\/repos\/me\/app\/issues\/(\d+)$/.exec(path);
    if (match) {
      const issue = issues.get(Number(match[1]));
      if (!issue) return { status: 404, json: {} };
      if (method === "PATCH") Object.assign(issue, body, body.labels ? { labels: (body.labels as string[]).map((name) => ({ name })) } : {});
      return { json: issue };
    }
    if (path.startsWith("/repos/me/app/issues?")) return { json: [...issues.values()].reverse() };
    if (path === "/repos/me/app/issues") {
      const issue = { number: issues.size + 1, state: "open", html_url: "u", ...body, labels: [] };
      issues.set(issue.number, issue);
      return { status: 201, json: issue };
    }
    match = /^\/repos\/me\/app\/issues\/comments\/(\d+)$/.exec(path);
    if (match) {
      const comment = comments.get(Number(match[1]));
      if (method === "DELETE") {
        comments.delete(Number(match[1]));
        return { status: 204 };
      }
      return comment ? { json: comment } : { status: 404, json: {} };
    }
    if (/\/issues\/1\/comments/.test(path)) {
      if (method === "GET") return { json: [...comments.values()] };
      const comment = { id: ++n, html_url: "u", ...body };
      comments.set(comment.id, comment);
      return { status: 201, json: comment };
    }
    match = /^\/repos\/me\/app\/git\/refs?\/heads\/(.+)$/.exec(path);
    if (match) {
      const sha = branches.get(match[1]!);
      if (method === "DELETE") {
        branches.delete(match[1]!);
        return { status: 204 };
      }
      return sha ? { json: { object: { sha } } } : { status: 404, json: {} };
    }
    if (path === "/repos/me/app/git/refs") {
      branches.set(String(body.ref).replace("refs/heads/", ""), String(body.sha));
      return { status: 201, json: {} };
    }
    return { status: 500, json: { message: `not faked: ${method} ${path}` } };
  });
  return { ...api, files, issues, branches, comments };
}
const at = { repo: "me/app", branch: "main" };

describe("GitHub", () => {
  it("undoes a commit and keeps later work in the same file", async () => {
    const hub = fakeGitHub();
    const { act, undo } = ledger(githubLive("good", hub.fetcher));
    const { action } = await act("github_edit_file", { ...at, path: "src/a.ts", find: "one", replace: "ONE £", message: "m" });
    expect(hub.files.get("main:src/a.ts")!.content).toBe("ONE £\ntwo\nthree\nfour\nfive\n");
    hub.files.set("main:src/a.ts", { sha: "mine", content: "ONE £\ntwo\nthree\nfour\nFIVE\n" });
    expect((await undo(action.id)).status).toBe("undone");
    expect(hub.files.get("main:src/a.ts")!.content).toBe("one\ntwo\nthree\nfour\nFIVE\n");
  });

  it("restores issues, branches and new files, and closes issues it can't delete", async () => {
    const hub = fakeGitHub();
    const { act, undo } = ledger(githubLive("good", hub.fetcher));
    const change = await act("github_update_issue", { repo: at.repo, number: 1, state: "closed", labels: ["done"] });
    expect((await undo(change.action.id)).receipt![0]!.outcome).toBe("restored");
    expect(hub.issues.get(1)).toMatchObject({ state: "open", labels: [{ name: "bug" }], title: "Bug" });
    const gone = await act("github_delete_branch", { repo: at.repo, branch: "old" });
    await undo(gone.action.id);
    expect(hub.branches.get("old")).toBe("c0");
    const file = await act("github_write_file", { ...at, path: "new.md", content: "x", message: "m" });
    await undo(file.action.id);
    expect(hub.files.has("main:new.md")).toBe(false);
    const issue = await act("github_create_issue", { repo: at.repo, title: "New" });
    expect((await undo(issue.action.id)).receipt![0]!.outcome).toBe("compensated");
    expect(hub.issues.get(2)!.state).toBe("closed");
    const comment = await act("github_comment", { repo: at.repo, number: 1, text: "hi" });
    expect(hub.comments.size).toBe(1);
    await undo(comment.action.id);
    expect(hub.comments.size).toBe(0);
  });

  it("finds its own issue after a lost reply instead of opening a second", async () => {
    const hub = fakeGitHub();
    const { act, later, store } = ledger(githubLive("good", hub.fetcher));
    hub.state.lose = true;
    const { action } = await act("github_create_issue", { repo: at.repo, title: "Once" });
    expect(action.status).toBe("unknown");
    await later();
    expect(store.get(action.id)!.status).toBe("done");
    expect(hub.issues.size).toBe(2);
  });

  it("says plainly when the key stops working", async () => {
    const { act } = ledger(githubLive("bad", fakeGitHub().fetcher));
    await expect(act("github_create_issue", { repo: at.repo, title: "x" })).rejects.toThrow("Connect it again");
  });
});

describe("Slack", () => {
  const fake = () => {
    const messages = new Map<string, Fields>([["1.0", { ts: "1.0", text: "old", bot_id: "B" }]]);
    let n = 1;
    const api = server((_, path, body): Reply => {
      const method = path.split("/").at(-1)!;
      const found = messages.get(String(body.ts));
      if (method === "conversations.list") return { json: { ok: true, channels: [{ id: "C1234567", name: "team" }] } };
      if (method === "conversations.history") return { json: { ok: true, messages: [...messages.values()].filter((message) => !body.oldest || message.ts === body.oldest).reverse() } };
      if (method === "chat.postMessage") {
        const ts = `${++n}.0`;
        messages.set(ts, { ts, text: body.text!, metadata: body.metadata! });
        return { json: { ok: true, ts } };
      }
      if (!found) return { json: { ok: false, error: "message_not_found" } };
      if (method === "chat.delete") messages.delete(String(body.ts));
      else found.text = body.text!;
      return { json: { ok: true } };
    });
    return { ...api, messages };
  };
  it("posts once after a lost reply, edits back, and restores a deletion as a copy", async () => {
    const slack = fake();
    const { act, undo, later, store } = ledger(slackLive("xoxb", slack.fetcher));
    slack.state.lose = true;
    // The first call that isn't a read is the channel lookup, which is safe to fail.
    await act("slack_post", { channel: "#team", text: "hello" });
    await later();
    expect([...slack.messages.values()].filter((message) => message.text === "hello")).toHaveLength(1);
    const edit = await act("slack_edit", { id: "C1234567:1.0", text: "new" });
    await undo(edit.action.id);
    expect(slack.messages.get("1.0")!.text).toBe("old");
    const gone = await act("slack_delete", { id: "C1234567:1.0" });
    expect((await undo(gone.action.id)).receipt![0]!.outcome).toBe("copy");
    expect([...slack.messages.values()].some((message) => message.text === "old")).toBe(true);
    expect(store.list({ status: ["unknown"] })).toEqual([]);
  });
});

describe("PayPal sandbox", () => {
  const fake = () => {
    const seen = new Map<string, Json>();
    const order = { id: "O1", status: "COMPLETED", purchase_units: [{ description: "", amount: {}, payments: {} as Record<string, Fields[]> }] };
    const api = server((method, path, body, headers): Reply => {
      if (path === "/v1/oauth2/token") return { json: { access_token: "t", expires_in: 3600 } };
      const key = headers.get("paypal-request-id") ?? "";
      if (method === "POST" && seen.has(key)) return { json: seen.get(key)! };
      const unit = order.purchase_units[0]!;
      if (path === "/v2/checkout/orders") Object.assign(unit, (body.purchase_units as Fields[])[0], { payments: { authorizations: [{ id: "A1", status: "CREATED" }] } });
      if (path.endsWith("/capture")) unit.payments.captures = [{ id: "C1", status: "COMPLETED" }];
      if (path.endsWith("/void")) unit.payments.authorizations![0]!.status = "VOIDED";
      if (path.endsWith("/refund")) unit.payments.refunds = [{ id: "R1", status: "COMPLETED" }];
      if (method === "POST") seen.set(key, order as unknown as Json);
      return { json: order as unknown as Json };
    });
    return { ...api, unit: order.purchase_units[0]! };
  };
  it("holds, takes and refunds, and never leaves the sandbox", async () => {
    const paypal = fake();
    const { act, undo } = ledger(paypalSandbox("id", "secret", paypal.fetcher));
    const hold = await act("paypal_hold", { to: "Shop", amount: 1999, currency: "USD" });
    expect(paypal.unit.amount).toEqual({ currency_code: "USD", value: "19.99" });
    const take = await act("paypal_capture", { id: "O1" });
    expect((await undo(take.action.id)).receipt![0]!.outcome).toBe("compensated");
    expect(paypal.unit.payments.refunds).toHaveLength(1);
    expect((await undo(hold.action.id)).status).toBe("undone");
    expect(paypal.state.calls.filter((call) => call.endsWith("/refund"))).toHaveLength(1);
  });
  it("holds once when the reply is lost", async () => {
    const paypal = fake();
    const { act, later, store } = ledger(paypalSandbox("id", "secret", paypal.fetcher));
    // Signs in first, so the lost reply is the payment and not the sign-in.
    await act("paypal_hold", { to: "Shop", amount: 100, currency: "USD" });
    paypal.state.lose = true;
    const { action } = await act("paypal_hold", { to: "Shop", amount: 500, currency: "USD" });
    await later();
    expect(action.status).toBe("unknown");
    expect(store.get(action.id)!.status).toBe("done");
    expect(paypal.unit.amount).toEqual({ currency_code: "USD", value: "5.00" });
  });
});
