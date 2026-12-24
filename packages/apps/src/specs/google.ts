import type { AppSpec, Fields, Preview } from "@takeback/core";
import { list, looks, missing, pick, ref, short, text, tools, z } from "../spec";

// Google Calendar, Gmail and Drive, reached through Google's own MCP servers. Google's terms rule out
// learning from this data, so approvals are never learned and mistakes are never saved as tests.

const when = z.string().describe("ISO 8601 with an offset, for example 2026-12-24T10:00:00+05:30");
const id = z.string().min(1).max(400);
const emails = z.array(z.email()).max(100);
const NO_DELETE = "Google's tools for assistants can't delete events.";

export const gcal: AppSpec = {
  app: "gcal",
  label: "Google Calendar",
  noLearning: true,
  kinds: { event: { sets: ["guests"], text: ["notes"] } },
  tools: tools("gcal", {
    list_events: { title: "List events", description: "Lists events on your main calendar, optionally between two times or matching some words.", readOnly: true, schema: z.object({ from: when.optional(), to: when.optional(), query: z.string().max(200).optional() }) },
    create_event: {
      title: "Create an event",
      description: "Creates an event on your main calendar. Guests are invited by Google.",
      schema: z.object({ title: z.string().min(1).max(300), start: when, end: when, place: z.string().max(300).optional(), notes: z.string().max(5_000).optional(), guests: emails.optional() }),
    },
    update_event: {
      title: "Change an event",
      description: "Changes the given fields of one event. Guests can be added or removed.",
      schema: z.object({ id, title: z.string().min(1).max(300).optional(), start: when.optional(), end: when.optional(), place: z.string().max(300).optional(), notes: z.string().max(5_000).optional(), add_guests: emails.optional(), remove_guests: emails.optional() }),
    },
    respond: { title: "Answer an invitation", description: "Says yes, no or maybe to an event you were invited to.", schema: z.object({ id, answer: z.enum(["yes", "no", "maybe"]) }) },
  }),
  async describe(tool, args, read) {
    if (tool === "gcal_list_events") return looks("Look at your Google Calendar");
    if (tool === "gcal_create_event") {
      const guests = list(args.guests);
      return guests.length
        ? { summary: `Create "${short(text(args.title))}" and invite ${guests.length}`, level: "R3", audience: "outside", recovery: "none", targets: [], caution: `Google emails the invitations. ${NO_DELETE}`, outbound: { to: guests, content: text(args.title) } }
        : { summary: `Create "${short(text(args.title))}"`, level: "R2", audience: "you", recovery: "none", targets: [], caution: `${NO_DELETE} Remove it in Google Calendar if you need to.` };
    }
    const target = ref("gcal", "event", args.id);
    const event = await read(target);
    if (!event) throw missing("event with that ID");
    const added = list(args.add_guests);
    const guests = [...new Set([...list(event.guests), ...added])];
    const shared = guests.length > 0;
    if (tool === "gcal_respond") {
      const response = ANSWERS[text(args.answer)]!;
      return { summary: `Answer "${text(args.answer)}" to "${short(text(event.title))}"`, level: "R2", audience: "outside", recovery: "exact", targets: [{ ref: target, asserts: { response } }], caution: "The organiser is told, and told again if it is undone." };
    }
    const asserts: Fields = pick(args, ["title", "start", "end", "place", "notes"]);
    if (added.length || list(args.remove_guests).length) asserts.guests = { $add: added, $remove: list(args.remove_guests) };
    return {
      summary: `Change "${short(text(event.title))}"`,
      level: shared ? "R3" : "R1",
      audience: shared ? "outside" : "you",
      recovery: "exact",
      targets: [{ ref: target, asserts }],
      places: [text(event.title)],
      ...(shared && { caution: "Guests may be emailed about the change, and again when it is undone." }),
      ...(added.length && { outbound: { to: added, content: text(event.title) } }),
    };
  },
};
export const ANSWERS: Record<string, string> = { yes: "accepted", no: "declined", maybe: "tentative" };

export const gmail: AppSpec = {
  app: "gmail",
  label: "Gmail",
  noLearning: true,
  kinds: { thread: { sets: ["labels"], ignore: ["subject"] } },
  tools: tools("gmail", {
    search: { title: "Search email", description: "Searches your email with Gmail's search words, for example from:sam is:unread.", readOnly: true, schema: z.object({ query: z.string().max(500).optional() }) },
    read_thread: { title: "Read an email thread", description: "Reads every message in one thread.", readOnly: true, schema: z.object({ id }) },
    label: { title: "Label a thread", description: "Adds or removes labels by name. Use names that already exist in Gmail.", schema: z.object({ id, add: z.array(z.string().min(1)).max(20).optional(), remove: z.array(z.string().min(1)).max(20).optional() }) },
    archive: { title: "Archive a thread", description: "Takes a thread out of the inbox.", schema: z.object({ id }) },
    trash: { title: "Move a thread to the bin", description: "Moves a thread to the bin. It can be brought back.", schema: z.object({ id }) },
    spam: { title: "Mark a thread as spam", description: "Moves a thread to spam.", schema: z.object({ id }) },
    draft: { title: "Write a draft", description: "Saves a draft for the person to check and send. Nothing is sent.", schema: z.object({ to: emails.min(1), cc: emails.optional(), subject: z.string().max(500), body: z.string().max(50_000) }) },
  }),
  async describe(tool, args, read) {
    if (tool === "gmail_search") return looks("Search your Gmail");
    if (tool === "gmail_read_thread") return looks("Read an email");
    if (tool === "gmail_draft") return { summary: `Draft to ${list(args.to).join(", ")}: "${short(text(args.subject))}"`, level: "R2", audience: "you", recovery: "none", targets: [], caution: "Nothing is sent. Google's tools can't delete drafts, so delete it in Gmail if you don't want it." };
    const target = ref("gmail", "thread", args.id);
    const thread = await read(target);
    if (!thread) throw missing("email thread with that ID");
    const subject = `"${short(text(thread.subject) || "(no subject)")}"`;
    const preview = (summary: string, labels: { $add?: string[]; $remove?: string[] }, level: Preview["level"] = "R1"): Preview => ({ summary, level, audience: "you", recovery: "exact", targets: [{ ref: target, asserts: { labels } }] });
    if (tool === "gmail_archive") return preview(`Archive ${subject}`, { $remove: ["INBOX"] });
    if (tool === "gmail_trash") return preview(`Bin ${subject}`, { $add: ["TRASH"] });
    if (tool === "gmail_spam") return { ...preview(`Mark ${subject} as spam`, { $add: ["SPAM"] }, "R2"), caution: "Gmail may learn from this. Undo takes it back out of spam." };
    const add = list(args.add);
    const remove = list(args.remove);
    if (!add.length && !remove.length) throw missing("label to add or remove");
    return preview(`Label ${subject}: ${[...add.map((name) => `+${name}`), ...remove.map((name) => `-${name}`)].join(" ")}`, { $add: add, $remove: remove });
  },
};

export const gdrive: AppSpec = {
  app: "gdrive",
  label: "Google Drive",
  noLearning: true,
  kinds: { file: { ignore: ["shared"] } },
  tools: tools("gdrive", {
    search: { title: "Search files", description: "Finds files in your Google Drive by name or content.", readOnly: true, schema: z.object({ query: z.string().max(500).optional() }) },
    read: { title: "Read a file", description: "Reads the text of one file.", readOnly: true, schema: z.object({ id }) },
    create_file: { title: "Create a file", description: "Creates a text file, optionally in a folder.", schema: z.object({ title: z.string().min(1).max(300), text: z.string().max(1_000_000), folder: id.optional() }) },
    update_file: { title: "Rename, move or star a file", description: "Changes a file's name, folder or star.", schema: z.object({ id, title: z.string().min(1).max(300).optional(), folder: id.optional(), starred: z.boolean().optional() }) },
    copy_file: { title: "Copy a file", description: "Makes a copy of a file.", schema: z.object({ id, title: z.string().min(1).max(300).optional(), folder: id.optional() }) },
    trash: { title: "Move a file to the bin", description: "Moves a file to the bin.", schema: z.object({ id }) },
  }),
  async describe(tool, args, read) {
    if (tool === "gdrive_search") return looks("Search your Google Drive");
    if (tool === "gdrive_read") return looks("Read a file in Google Drive");
    if (tool === "gdrive_create_file") return { summary: `Create "${short(text(args.title))}" in Google Drive`, level: "R1", audience: "you", recovery: "compensate", targets: [], caution: "Undo moves it to the bin." };
    const target = ref("gdrive", "file", args.id);
    const file = await read(target);
    if (!file) throw missing("file with that ID");
    const name = `"${short(text(file.title))}"`;
    const shared = file.shared === true;
    const audience = shared ? "team" : "you";
    if (tool === "gdrive_copy_file") return { summary: `Copy ${name}`, level: "R1", audience: "you", recovery: "compensate", targets: [], places: [text(file.title)], caution: "Undo moves the copy to the bin." };
    if (tool === "gdrive_trash")
      return { summary: `Bin ${name}`, level: "R3", audience, recovery: "none", targets: [{ ref: target, asserts: { trashed: true } }], places: [text(file.title)], caution: "Google's tools for assistants can't take files out of the bin. You can restore it from the bin in Google Drive for 30 days." };
    return { summary: `Change ${name}`, level: shared ? "R2" : "R1", audience, recovery: "exact", targets: [{ ref: target, asserts: pick(args, ["title", "folder", "starred"]) }], places: [text(file.title)], ...(shared && { caution: "People it is shared with will see the change." }) };
  },
};
