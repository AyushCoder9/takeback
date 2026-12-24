import { Engine, type Fields, MemoryStore } from "@takeback/core";
import { describe, expect, it } from "vitest";
import { type Fetch, gcalLive, gdriveLive, gmailLive } from "../src/live";

/** Google's MCP servers, in memory: one JSON-RPC `tools/call` per request. */
function fakeGoogle() {
  const events = new Map<string, Fields>([["e1", { id: "e1", summary: "Dentist", start: { dateTime: "2026-12-28T10:00:00+05:30" }, end: { dateTime: "2026-12-28T11:00:00+05:30" }, description: "Bring forms", location: "", attendees: [] }]]);
  const threads = new Map<string, Set<string>>([["t1", new Set(["INBOX", "UNREAD", "Label_9"])]]);
  const files = new Map<string, Fields>([["f1", { id: "f1", title: "Budget", parentId: "root", starred: false, trashed: false, visibility: "PRIVATE" }]]);
  const state = { lose: false, calls: [] as string[], n: 0 };
  const tools: Record<string, (args: Fields) => Fields> = {
    get_event: (args) => {
      const event = events.get(String(args.eventId));
      if (!event) throw new Error("Event not found");
      return event;
    },
    list_events: () => ({ events: [...events.values()] }),
    create_event: (args) => {
      const id = `e${++state.n + 1}`;
      events.set(id, { id, summary: args.summary!, start: { dateTime: args.startTime! }, end: { dateTime: args.endTime! }, attendees: [] });
      return events.get(id)!;
    },
    update_event: (args) => {
      const event = events.get(String(args.eventId))!;
      if (args.summary) event.summary = args.summary;
      if (args.startTime) event.start = { dateTime: args.startTime };
      if (args.description !== undefined) event.description = args.description;
      return event;
    },
    list_labels: () => ({
      labels: [
        { labelId: "INBOX", name: "INBOX" },
        { labelId: "UNREAD", name: "UNREAD" },
        { labelId: "TRASH", name: "TRASH" },
        { labelId: "SPAM", name: "SPAM" },
        { labelId: "Label_9", name: "Receipts" },
        { labelId: "Label_7", name: "Later" },
      ],
    }),
    get_thread: (args) => {
      const labels = threads.get(String(args.threadId));
      if (!labels) throw new Error("Requested entity was not found.");
      return { id: args.threadId!, messages: [{ subject: "Your order", labelIds: [...labels], plaintextBody: "Thanks" }] };
    },
    label_thread: (args) => {
      for (const label of args.labelIds as string[]) threads.get(String(args.threadId))!.add(label);
      return {};
    },
    unlabel_thread: (args) => {
      for (const label of args.labelIds as string[]) threads.get(String(args.threadId))!.delete(label);
      return {};
    },
    trash_thread: (args) => {
      threads.get(String(args.threadId))!.add("TRASH");
      return {};
    },
    untrash_thread: (args) => {
      threads.get(String(args.threadId))!.delete("TRASH");
      return {};
    },
    get_file_metadata: (args) => {
      const file = files.get(String(args.fileId));
      if (!file) throw new Error("File not found");
      return file;
    },
    update_file: (args) => {
      const file = files.get(String(args.fileId))!;
      for (const [from, to] of [
        ["title", "title"],
        ["parentId", "parentId"],
        ["starred", "starred"],
      ] as const)
        if (args[from] !== undefined) file[to] = args[from]!;
      return file;
    },
    trash_file: (args) => {
      files.get(String(args.fileId))!.trashed = true;
      return {};
    },
  };
  const fetcher: Fetch = async (_url, init) => {
    const { params } = JSON.parse(String(init!.body)) as { params: { name: string; arguments: Fields } };
    state.calls.push(params.name);
    let reply: Fields;
    try {
      reply = { result: { structuredContent: tools[params.name]!(params.arguments), content: [] } };
    } catch (error) {
      reply = { result: { isError: true, content: [{ type: "text", text: (error as Error).message }] } };
    }
    if (state.lose && !params.name.startsWith("get_") && !params.name.startsWith("list_")) {
      state.lose = false;
      throw new TypeError("network connection lost");
    }
    // Google answers with a short event stream.
    return new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: 1, ...reply })}\n\n`, { headers: { "content-type": "text/event-stream" } });
  };
  return { fetcher, state, events, threads, files };
}

function run(connector: ReturnType<typeof gcalLive>) {
  const store = new MemoryStore();
  const clock = { now: Date.UTC(2026, 11, 24) };
  let n = 0;
  const engine = new Engine({ store, connectors: () => [connector], now: () => clock.now, id: () => `k${++n}` });
  const later = async () => {
    clock.now += 5_000;
    await engine.tick();
  };
  const act = async (tool: string, args: Fields) => {
    let { action } = await engine.propose({ tool, args, agent: "Test", run: "r" });
    if (action.status === "held" || action.status === "asking") ({ action } = await engine.resolve(action.id, { approve: true, hash: action.hash, by: "me" }));
    return action;
  };
  const undo = async (id: string) => {
    const plan = await engine.plan([id]);
    return { plan, result: (await engine.undo([id], { hash: plan.hash, by: "me" })).actions[0]! };
  };
  return { act, undo, engine, later, store };
}
const token = async () => "token";

describe("Google Calendar through Google's MCP server", () => {
  it("moves an event, keeps the notes you changed since, and puts the time back", async () => {
    const google = fakeGoogle();
    const { act, undo } = run(gcalLive(token, google.fetcher));
    const moved = await act("gcal_update_event", { id: "e1", start: "2026-12-29T10:00:00+05:30" });
    expect(moved.status).toBe("done");
    google.events.get("e1")!.description = "Bring forms and card";
    const { result } = await undo(moved.id);
    expect(result.status).toBe("undone");
    expect(google.events.get("e1")).toMatchObject({ start: { dateTime: "2026-12-28T10:00:00+05:30" }, description: "Bring forms and card" });
  });

  it("says plainly that a created event can't be removed by Google's tools", async () => {
    const google = fakeGoogle();
    const { act, undo } = run(gcalLive(token, google.fetcher));
    const made = await act("gcal_create_event", { title: "Lunch", start: "2026-12-30T13:00:00+05:30", end: "2026-12-30T14:00:00+05:30" });
    expect(made.decision.reason).toBeTruthy();
    const { plan } = await undo(made.id);
    expect(JSON.stringify(plan)).toMatch(/can't delete events/);
  });

  it("checks after a lost reply instead of changing the event twice", async () => {
    const google = fakeGoogle();
    const { act, later, store } = run(gcalLive(token, google.fetcher));
    google.state.lose = true;
    const renamed = await act("gcal_update_event", { id: "e1", title: "Dentist (moved)" });
    expect(renamed.status).toBe("unknown");
    await later();
    expect(store.get(renamed.id)!.status).toBe("done");
    expect(google.state.calls.filter((name) => name === "update_event")).toHaveLength(1);
  });
});

describe("Gmail through Google's MCP server", () => {
  it("archives a thread and brings it back to the inbox, keeping a label you added since", async () => {
    const google = fakeGoogle();
    const { act, undo } = run(gmailLive(token, google.fetcher));
    const archived = await act("gmail_archive", { id: "t1" });
    expect(google.threads.get("t1")!.has("INBOX")).toBe(false);
    google.threads.get("t1")!.add("Label_7");
    google.threads.get("t1")!.delete("UNREAD");
    await undo(archived.id);
    expect([...google.threads.get("t1")!].sort()).toEqual(["INBOX", "Label_7", "Label_9"]);
  });

  it("leaves out binning and spam, which need Google's own confirmation", () => {
    const names = gmailLive(token, fakeGoogle().fetcher).tools.map((tool) => tool.name);
    expect(names).not.toContain("gmail_trash");
    expect(names).toContain("gmail_archive");
  });

  it("labels by name and refuses a label that doesn't exist", async () => {
    const google = fakeGoogle();
    const { act } = run(gmailLive(token, google.fetcher));
    expect((await act("gmail_label", { id: "t1", add: ["Later"] })).status).toBe("done");
    expect(google.threads.get("t1")!.has("Label_7")).toBe(true);
    const wrong = await act("gmail_label", { id: "t1", add: ["Nope"] });
    expect(wrong.status).toBe("failed");
    expect(wrong.error).toMatch(/no label called "Nope"/);
  });
});

describe("Google Drive through Google's MCP server", () => {
  it("renames and stars a file, then puts both back", async () => {
    const google = fakeGoogle();
    const { act, undo } = run(gdriveLive(token, google.fetcher));
    const changed = await act("gdrive_update_file", { id: "f1", title: "Budget 2027", starred: true });
    await undo(changed.id);
    expect(google.files.get("f1")).toMatchObject({ title: "Budget", starred: false });
  });

  it("doesn't offer binning, because Google wants the person to confirm it there", async () => {
    const { tools } = gdriveLive(token, fakeGoogle().fetcher);
    expect(tools.map((tool) => tool.name)).not.toContain("gdrive_trash");
  });
});
