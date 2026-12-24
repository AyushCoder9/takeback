import { type Connector, type Fields, type Json, type Ref, Rejected, type RunResult, type State, type Verdict } from "@takeback/core";
import { list, text } from "../spec";
import { ANSWERS, gcal, gdrive, gmail } from "../specs/google";
import type { Fetch } from "./http";

/** Hands out a fresh access token. Google's last about an hour. */
export type Token = () => Promise<string>;
type Server = "calendarmcp" | "gmailmcp" | "drivemcp";

const NOT_FOUND = /not.?found|404|does not exist|no longer exists/i;

/** One JSON-RPC call to Google's MCP server. The self endpoint leaves out tools that need Google's own approval prompt. */
export function googleCaller(server: Server, token: Token, fetcher: Fetch = (input, init) => fetch(input, init)) {
  return async (tool: string, args: Fields): Promise<Fields> => {
    const response = await fetcher(`https://${server}.googleapis.com/mcp/v1self`, {
      method: "POST",
      headers: { authorization: `Bearer ${await token()}`, "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args } }),
      signal: AbortSignal.timeout(25_000),
    });
    if (response.status === 401) throw new Rejected("Google no longer accepts this connection. Connect Google again in Takeback.");
    if (response.status === 403) throw new Rejected("Google refused this. The connection may be missing a permission.");
    if (!response.ok) throw new Error(`Google answered ${response.status}`);
    const raw = await response.text();
    // Replies come as plain JSON or as a short event stream. The last data line holds the answer.
    const body = raw.trimStart().startsWith("{")
      ? raw
      : (raw
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .pop()
          ?.slice(5) ?? "");
    let json: Fields;
    try {
      json = JSON.parse(body) as Fields;
    } catch {
      throw new Error("Google's reply couldn't be read");
    }
    if (json.error) throw new Rejected(`Google refused: ${text((json.error as Fields).message)}`);
    const result = (json.result ?? {}) as Fields;
    const words = ((result.content as Fields[] | undefined) ?? []).map((part) => text(part.text)).join("\n");
    if (result.isError) throw new Rejected(`Google refused: ${words.slice(0, 300)}`);
    if (result.structuredContent) return result.structuredContent as Fields;
    try {
      return JSON.parse(words) as Fields;
    } catch {
      return { text: words };
    }
  };
}
type Call = ReturnType<typeof googleCaller>;

/** A missing item reads as `null`. Any other refusal still throws. */
async function orNull<T>(work: () => Promise<T>): Promise<T | null> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof Rejected && NOT_FOUND.test(error.message)) return null;
    throw error;
  }
}
const sameTime = (a: Json | undefined, b: Json | undefined) => Date.parse(text(a)) === Date.parse(text(b)) || text(a) === text(b);
const done = (refs: Ref[], output: Json = { ok: true }): Verdict => ({ happened: "yes", result: { refs, output } });

// ---- Calendar -----------------------------------------------------------------------------------------

export function gcalLive(token: Token, fetcher?: Fetch): Connector {
  const call: Call = googleCaller("calendarmcp", token, fetcher);
  const at = (id: Json | undefined): Ref => ({ app: "gcal", kind: "event", id: text(id) });
  const moment = (value: Json | undefined) => text((value as Fields | undefined)?.dateTime ?? (value as Fields | undefined)?.date);
  const stateOf = (event: Fields): State => {
    if (text(event.status) === "cancelled") return null;
    const people = ((event.attendees as Fields[] | undefined) ?? []).filter((person) => !person.resource);
    return {
      title: text(event.summary),
      start: moment(event.start),
      end: moment(event.end),
      place: text(event.location),
      notes: text(event.description),
      guests: people
        .filter((person) => !person.self)
        .map((person) => text(person.email))
        .sort(),
      response: text(people.find((person) => person.self)?.responseStatus),
    };
  };
  const snapshot = async (ref: Ref): Promise<State> => {
    const event = await orNull(() => call("get_event", { eventId: ref.id }));
    return event ? stateOf(event) : null;
  };
  const matches = (state: State, args: Fields) => !!state && (["title", "place", "notes"] as const).every((name) => args[name] === undefined || state[name] === args[name]) && (["start", "end"] as const).every((name) => args[name] === undefined || sameTime(state[name], args[name]));

  return {
    ...gcal,
    snapshot,
    async apply(tool, args): Promise<RunResult> {
      switch (tool) {
        case "gcal_list_events": {
          const { events = [] } = (await call("list_events", { ...(args.from && { startTime: args.from }), ...(args.to && { endTime: args.to }), ...(args.query && { fullText: args.query }), pageSize: 50 })) as { events?: Fields[] };
          const shown = events.flatMap((event) => {
            const state = stateOf(event);
            return state ? [{ id: text(event.id), ...state } as Fields] : [];
          });
          const notes = shown.filter((event) => event.notes).map((event) => `${text(event.title)}: ${text(event.notes)}`);
          return { output: shown, ...(notes.length && { untrusted: [{ source: "event notes in your Google Calendar", text: notes.join("\n") }] }) };
        }
        case "gcal_create_event": {
          const created = await call("create_event", { summary: args.title!, startTime: args.start!, endTime: args.end!, ...(args.place && { location: args.place }), ...(args.notes && { description: args.notes }), ...(list(args.guests).length && { attendees: list(args.guests).map((email) => ({ email })) }) });
          return { refs: [at(created.id)], output: { ok: true, id: text(created.id) } };
        }
        case "gcal_update_event":
          await call("update_event", {
            eventId: args.id!,
            ...(args.title && { summary: args.title }),
            ...(args.start && { startTime: args.start }),
            ...(args.end && { endTime: args.end }),
            ...(args.place !== undefined && { location: args.place }),
            ...(args.notes !== undefined && { description: args.notes }),
            ...(list(args.add_guests).length && { addedAttendees: list(args.add_guests).map((email) => ({ email })) }),
            ...(list(args.remove_guests).length && { removedAttendeeEmails: list(args.remove_guests) }),
          });
          return { refs: [at(args.id)], output: { ok: true } };
        case "gcal_respond":
          await call("respond_to_event", { eventId: args.id!, responseStatus: ANSWERS[text(args.answer)]! });
          return { refs: [at(args.id)], output: { ok: true } };
        default:
          throw new Rejected("Google Calendar can't do that here.");
      }
    },
    async verify(tool, args, _key, before): Promise<Verdict> {
      if (tool === "gcal_create_event") {
        const { events = [] } = (await call("list_events", { startTime: args.start!, endTime: args.end!, fullText: args.title!, pageSize: 20 })) as { events?: Fields[] };
        const found = events.find((event) => text(event.summary) === text(args.title) && sameTime(moment(event.start), args.start));
        return found ? done([at(found.id)], { ok: true, id: text(found.id) }) : { happened: "no" };
      }
      const now = await snapshot(before[0]!.ref);
      if (tool === "gcal_respond") return now?.response === ANSWERS[text(args.answer)] ? done([before[0]!.ref]) : { happened: "no" };
      const guestsOk = !now || (list(args.add_guests).every((email) => list(now.guests).includes(email)) && list(args.remove_guests).every((email) => !list(now.guests).includes(email)));
      return matches(now, args) && guestsOk ? done([before[0]!.ref]) : { happened: "unsure" };
    },
    async revert({ ref, to }) {
      if (to === null) throw new Rejected("Google's tools for assistants can't delete events. Remove it in Google Calendar.");
      const now = await snapshot(ref);
      if (!now) throw new Rejected("The event is gone, and Google's tools can't bring a deleted event back.");
      const had = list(now.guests);
      const wanted = list(to.guests);
      const change: Fields = { eventId: ref.id };
      if (to.title !== now.title) change.summary = to.title!;
      if (!sameTime(to.start, now.start)) change.startTime = to.start!;
      if (!sameTime(to.end, now.end)) change.endTime = to.end!;
      if (to.place !== now.place) change.location = to.place!;
      if (to.notes !== now.notes) change.description = to.notes!;
      const add = wanted.filter((email) => !had.includes(email));
      const remove = had.filter((email) => !wanted.includes(email));
      if (add.length) change.addedAttendees = add.map((email) => ({ email }));
      if (remove.length) change.removedAttendeeEmails = remove;
      if (Object.keys(change).length > 1) await call("update_event", change);
      if (to.response && to.response !== now.response && to.response !== "needsAction") await call("respond_to_event", { eventId: ref.id, responseStatus: to.response });
      return { ref, how: "exact" };
    },
  };
}

// ---- Gmail ----------------------------------------------------------------------------------------------

export function gmailLive(token: Token, fetcher?: Fetch): Connector {
  const call: Call = googleCaller("gmailmcp", token, fetcher);
  const at = (id: Json | undefined): Ref => ({ app: "gmail", kind: "thread", id: text(id) });
  let labels: { byName: Map<string, string>; byId: Map<string, string> } | null = null;
  async function labelMaps() {
    if (labels) return labels;
    const { labels: found = [] } = (await call("list_labels", {})) as { labels?: Fields[] };
    labels = { byName: new Map(found.map((label) => [text(label.name), text(label.labelId)])), byId: new Map(found.map((label) => [text(label.labelId), text(label.name)])) };
    return labels;
  }
  async function idsOf(names: string[]): Promise<string[]> {
    const { byName } = await labelMaps();
    return names.map((name) => {
      const found = byName.get(name) ?? [...byName].find(([known]) => known.toLowerCase() === name.toLowerCase())?.[1];
      if (!found) throw new Rejected(`There's no label called "${name}" in Gmail.`);
      return found;
    });
  }
  const read = async (id: string) => (await orNull(() => call("get_thread", { threadId: id }))) as { messages?: Fields[] } | null;
  async function stateOf(thread: { messages?: Fields[] }): Promise<State> {
    const { byId } = await labelMaps();
    const messages = thread.messages ?? [];
    if (!messages.length) return null;
    const names = new Set(messages.flatMap((message) => list(message.labelIds)).map((label) => byId.get(label) ?? label));
    return { subject: text(messages[0]!.subject), labels: [...names].filter((name) => !name.startsWith("CATEGORY_")).sort() };
  }
  const snapshot = async (ref: Ref): Promise<State> => {
    const thread = await read(ref.id);
    return thread ? stateOf(thread) : null;
  };
  const SPECIAL = ["TRASH", "SPAM"];

  return {
    ...gmail,
    snapshot,
    async apply(tool, args): Promise<RunResult> {
      const id = text(args.id);
      switch (tool) {
        case "gmail_search": {
          const { threads = [] } = (await call("search_threads", { ...(args.query && { query: args.query }), pageSize: 20 })) as { threads?: Fields[] };
          const shown = await Promise.all(
            threads.map(async (thread) => {
              const first = ((thread.messages as Fields[] | undefined) ?? [])[0] ?? {};
              return { id: text(thread.id), subject: text(first.subject), from: text(first.sender), snippet: text(first.snippet), labels: list(((await stateOf(thread as { messages?: Fields[] })) ?? { labels: [] }).labels) };
            }),
          );
          return { output: shown, untrusted: [{ source: "your Gmail search results", text: shown.map((thread) => `${thread.subject}: ${thread.snippet}`).join("\n") }] };
        }
        case "gmail_read_thread": {
          const thread = await read(id);
          if (!thread) throw new Rejected("There is no email thread with that ID.");
          const messages = (thread.messages ?? []).map((message) => ({ from: text(message.sender), to: list(message.toRecipients), date: text(message.date), subject: text(message.subject), text: text(message.plaintextBody || message.snippet).slice(0, 8_000) }));
          return { output: messages, untrusted: [{ source: `the email "${messages[0]?.subject ?? ""}"`, text: messages.map((message) => message.text).join("\n\n") }] };
        }
        case "gmail_label":
          if (list(args.add).length) await call("label_thread", { threadId: id, labelIds: await idsOf(list(args.add)) });
          if (list(args.remove).length) await call("unlabel_thread", { threadId: id, labelIds: await idsOf(list(args.remove)) });
          return { refs: [at(id)], output: { ok: true } };
        case "gmail_archive":
          await call("unlabel_thread", { threadId: id, labelIds: ["INBOX"] });
          return { refs: [at(id)], output: { ok: true } };
        case "gmail_trash":
          await call("trash_thread", { threadId: id });
          return { refs: [at(id)], output: { ok: true } };
        case "gmail_spam":
          await call("mark_thread_spam", { threadId: id });
          return { refs: [at(id)], output: { ok: true } };
        case "gmail_draft": {
          const draft = await call("create_draft", { to: list(args.to), ...(list(args.cc).length && { cc: list(args.cc) }), subject: args.subject!, body: args.body! });
          return { output: { ok: true, draft: text(draft.id), note: "Saved as a draft. Nothing was sent." } };
        }
        default:
          throw new Rejected("Gmail can't do that here.");
      }
    },
    async verify(tool, args, _key, before): Promise<Verdict> {
      if (tool === "gmail_draft") {
        const { drafts = [] } = (await call("list_drafts", { query: `subject:"${text(args.subject).replace(/"/g, "")}"`, pageSize: 10 })) as { drafts?: Fields[] };
        return drafts.length ? done([], { ok: true }) : { happened: "no" };
      }
      const now = await snapshot(before[0]!.ref);
      const has = (name: string) => list(now?.labels).includes(name);
      const wanted: Record<string, boolean> = tool === "gmail_archive" ? { INBOX: false } : tool === "gmail_trash" ? { TRASH: true } : tool === "gmail_spam" ? { SPAM: true } : Object.fromEntries([...list(args.add).map((name) => [name, true]), ...list(args.remove).map((name) => [name, false])]);
      return Object.entries(wanted).every(([name, on]) => has(name) === on) ? done([before[0]!.ref]) : { happened: "no" };
    },
    async revert({ ref, to }) {
      if (to === null) throw new Rejected("Gmail threads can't be removed for good from here.");
      const now = await snapshot(ref);
      if (!now) throw new Rejected("The thread is gone from Gmail.");
      const had = list(now.labels);
      const wanted = list(to.labels);
      if (had.includes("TRASH") && !wanted.includes("TRASH")) await call("untrash_thread", { threadId: ref.id });
      if (!had.includes("TRASH") && wanted.includes("TRASH")) await call("trash_thread", { threadId: ref.id });
      if (had.includes("SPAM") && !wanted.includes("SPAM")) await call("unmark_thread_spam", { threadId: ref.id });
      if (!had.includes("SPAM") && wanted.includes("SPAM")) await call("mark_thread_spam", { threadId: ref.id });
      const after = (await snapshot(ref)) ?? now;
      const current = list(after.labels);
      const add = wanted.filter((name) => !SPECIAL.includes(name) && !current.includes(name));
      const remove = current.filter((name) => !SPECIAL.includes(name) && !wanted.includes(name));
      if (add.length) await call("label_thread", { threadId: ref.id, labelIds: await idsOf(add) });
      if (remove.length) await call("unlabel_thread", { threadId: ref.id, labelIds: await idsOf(remove) });
      return { ref, how: "exact" };
    },
  };
}

// ---- Drive ----------------------------------------------------------------------------------------------

export function gdriveLive(token: Token, fetcher?: Fetch): Connector {
  const call: Call = googleCaller("drivemcp", token, fetcher);
  const at = (id: Json | undefined): Ref => ({ app: "gdrive", kind: "file", id: text(id) });
  const stateOf = (file: Fields): State => ({ title: text(file.title), folder: text(file.parentId), starred: file.starred === true, trashed: file.trashed === true, shared: !!file.visibility && !/private|only|owner/i.test(text(file.visibility)) });
  const snapshot = async (ref: Ref): Promise<State> => {
    const file = await orNull(() => call("get_file_metadata", { fileId: ref.id, excludeContentSnippets: true }));
    return file ? stateOf(file) : null;
  };
  const named = async (title: string) => {
    const { files = [] } = (await call("search_files", { query: title, pageSize: 20, excludeContentSnippets: true })) as { files?: Fields[] };
    return files.filter((file) => text(file.title) === title && file.trashed !== true);
  };

  return {
    ...gdrive,
    snapshot,
    async apply(tool, args): Promise<RunResult> {
      switch (tool) {
        case "gdrive_search": {
          const { files = [] } = (await call("search_files", { ...(args.query && { query: args.query }), pageSize: 20 })) as { files?: Fields[] };
          const shown = files.map((file) => ({ id: text(file.id), title: text(file.title), type: text(file.mimeType), modified: text(file.modifiedTime), snippet: text(file.contentSnippet) }));
          return { output: shown, untrusted: [{ source: "your Google Drive search results", text: shown.map((file) => `${file.title}: ${file.snippet}`).join("\n") }] };
        }
        case "gdrive_read": {
          const [meta, content] = await Promise.all([call("get_file_metadata", { fileId: args.id!, excludeContentSnippets: true }), call("read_file_content", { fileId: args.id! })]);
          const body = text(content.content ?? content.textContent ?? content.text).slice(0, 20_000);
          return { output: { title: text(meta.title), text: body }, untrusted: [{ source: `the file "${text(meta.title)}"`, text: body }] };
        }
        case "gdrive_create_file": {
          const file = await call("create_file", { title: args.title!, textContent: args.text!, contentMimeType: "text/plain", ...(args.folder && { parentId: args.folder }) });
          return { refs: [at(file.id)], output: { ok: true, id: text(file.id) } };
        }
        case "gdrive_update_file":
          await call("update_file", { fileId: args.id!, ...(args.title && { title: args.title }), ...(args.folder && { parentId: args.folder }), ...(args.starred !== undefined && { starred: args.starred }) });
          return { refs: [at(args.id)], output: { ok: true } };
        case "gdrive_copy_file": {
          const copy = await call("copy_file", { fileId: args.id!, ...(args.title && { title: args.title }), ...(args.folder && { parentId: args.folder }) });
          return { refs: [at(copy.id)], output: { ok: true, id: text(copy.id) } };
        }
        case "gdrive_trash":
          await call("trash_file", { fileId: args.id! });
          return { refs: [at(args.id)], output: { ok: true } };
        default:
          throw new Rejected("Google Drive can't do that here.");
      }
    },
    async verify(tool, args, _key, before): Promise<Verdict> {
      if (tool === "gdrive_create_file") {
        const found = await named(text(args.title));
        return found.length === 1 ? done([at(found[0]!.id)], { ok: true, id: text(found[0]!.id) }) : found.length ? { happened: "unsure" } : { happened: "no" };
      }
      if (tool === "gdrive_copy_file") return { happened: "unsure" };
      const now = await snapshot(before[0]!.ref);
      if (tool === "gdrive_trash") return now?.trashed ? done([before[0]!.ref]) : { happened: "no" };
      const ok = !!now && (args.title === undefined || now.title === args.title) && (args.folder === undefined || now.folder === args.folder) && (args.starred === undefined || now.starred === args.starred);
      return ok ? done([before[0]!.ref]) : { happened: "no" };
    },
    async revert({ ref, to }) {
      if (to === null) {
        await call("trash_file", { fileId: ref.id });
        return { ref, how: "compensate" };
      }
      const now = await snapshot(ref);
      if (!now) throw new Rejected("The file is gone from Google Drive.");
      if (now.trashed && !to.trashed) throw new Rejected("Google's tools for assistants can't take files out of the bin. Restore it from the bin in Google Drive.");
      const change: Fields = { fileId: ref.id };
      if (to.title !== now.title) change.title = to.title!;
      if (to.folder && to.folder !== now.folder) change.parentId = to.folder;
      if (to.starred !== now.starred) change.starred = to.starred!;
      if (Object.keys(change).length > 1) await call("update_file", change);
      return { ref, how: "exact" };
    },
  };
}

/** The Google account's email address, shown beside the connection. */
export async function googleWho(accessToken: string, fetcher: Fetch = (input, init) => fetch(input, init)): Promise<string> {
  const response = await fetcher("https://openidconnect.googleapis.com/v1/userinfo", { headers: { authorization: `Bearer ${accessToken}` } });
  if (!response.ok) throw new Rejected("Google didn't accept the sign-in.");
  return text(((await response.json()) as Fields).email);
}
