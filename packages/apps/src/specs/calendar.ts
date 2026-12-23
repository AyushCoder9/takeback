import type { AppSpec, Fields } from "@takeback/core";
import { list, looks, missing, pick, ref, short, text, tools, z } from "../spec";

const when = z.string().describe("ISO date and time, for example 2026-12-24T10:00");
const fields = {
  title: z.string().min(1).max(300),
  start: when,
  end: when,
  place: z.string().max(300),
  notes: z.string().max(5_000),
  guests: z.array(z.email()).max(100),
};

export const calendar: AppSpec = {
  app: "calendar",
  label: "Calendar",
  kinds: { event: { sets: ["guests"], text: ["notes"] } },
  tools: tools("calendar", {
    list_events: { title: "List events", description: "Lists calendar events, optionally between two dates or matching some words.", readOnly: true, schema: z.object({ from: when.optional(), to: when.optional(), query: z.string().optional() }) },
    create_event: {
      title: "Create an event",
      description: "Creates a calendar event. Guests are invited.",
      schema: z
        .object({ ...fields })
        .partial()
        .required({ title: true, start: true, end: true }),
    },
    update_event: {
      title: "Change an event",
      description: "Changes the given fields of one event.",
      schema: z
        .object({ id: z.string(), ...fields })
        .partial()
        .required({ id: true }),
    },
    delete_event: { title: "Delete an event", description: "Deletes one event.", schema: z.object({ id: z.string() }) },
  }),
  async describe(tool, args, read) {
    if (tool === "calendar_list_events") return looks("Look at your calendar");
    if (tool === "calendar_create_event") {
      const guests = list(args.guests);
      return {
        summary: `Create "${short(text(args.title))}"${guests.length ? ` and invite ${guests.length}` : ""}`,
        level: guests.length ? "R3" : "R1",
        audience: guests.length ? "outside" : "you",
        recovery: "exact",
        targets: [],
        ...(guests.length && { caution: "Guests will be told about it, and told again if it is removed." }),
      };
    }
    const target = ref("calendar", "event", args.id);
    const event = await read(target);
    if (!event) throw missing("event with that ID");
    const guests = [...new Set([...list(event.guests), ...list(args.guests)])];
    const remove = tool === "calendar_delete_event";
    const asserts: Fields = pick(args, Object.keys(fields));
    return {
      summary: `${remove ? "Delete" : "Change"} "${short(text(event.title))}"`,
      level: guests.length ? "R3" : "R1",
      audience: guests.length ? "outside" : "you",
      recovery: remove ? "copy" : "exact",
      targets: [{ ref: target, asserts }],
      ...(remove ? { caution: guests.length ? "It comes back as a new event, and guests may be told again." : "It comes back as a new event." } : guests.length ? { caution: "Guests may be told about the change." } : {}),
      places: [text(event.title)],
    };
  },
};
