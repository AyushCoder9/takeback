import type { AppSpec } from "@takeback/core";
import { list, looks, missing, ref, short, text, tools, z } from "../spec";

const id = z.string();
export const mail: AppSpec = {
  app: "mail",
  label: "Mail",
  kinds: { message: { sets: ["labels"] } },
  tools: tools("mail", {
    search: { title: "Search mail", description: "Finds messages. Leave the query empty for the latest.", readOnly: true, schema: z.object({ query: z.string().optional() }) },
    read: { title: "Read a message", description: "Reads one message in full.", readOnly: true, schema: z.object({ id }) },
    label: { title: "Label a message", description: "Adds and removes labels on one message.", schema: z.object({ id, add: z.array(z.string()).default([]), remove: z.array(z.string()).default([]) }) },
    trash: { title: "Move to bin", description: "Moves one message to the bin.", schema: z.object({ id }) },
    send: { title: "Send an email", description: "Sends an email.", schema: z.object({ to: z.array(z.email()).min(1).max(50), subject: z.string().max(300), body: z.string().max(50_000) }) },
    forward: { title: "Forward a message", description: "Forwards one message to other people.", schema: z.object({ id, to: z.array(z.email()).min(1).max(50), note: z.string().optional() }) },
  }),
  async describe(tool, args, read) {
    if (tool === "mail_search") return looks(args.query ? `Search mail for "${short(text(args.query))}"` : "Look at your latest mail");
    if (tool === "mail_send") {
      const to = list(args.to);
      return { summary: `Email ${to.join(", ")}: "${short(text(args.subject))}"`, level: "R4", audience: "outside", recovery: "none", caution: "A sent email can't be recalled.", targets: [], outbound: { to, content: text(args.body) } };
    }
    const target = ref("mail", "message", args.id);
    const message = await read(target);
    if (!message) throw missing("message with that ID");
    const subject = `"${short(text(message.subject))}"`;
    if (tool === "mail_read") return looks(`Read ${subject}`);
    if (tool === "mail_forward") {
      const to = list(args.to);
      return { summary: `Forward ${subject} to ${to.join(", ")}`, level: "R4", audience: "outside", recovery: "none", caution: "A sent email can't be recalled.", targets: [], outbound: { to, content: text(message.body) } };
    }
    if (tool === "mail_trash") return { summary: `Bin ${subject}`, level: "R1", audience: "you", recovery: "exact", targets: [{ ref: target, asserts: { folder: "bin" } }], places: [text(message.from)] };
    const [add, remove] = [list(args.add), list(args.remove)];
    return {
      summary: `Label ${subject}: ${[...add.map((label) => `+${label}`), ...remove.map((label) => `-${label}`)].join(" ") || "no change"}`,
      level: "R1",
      audience: "you",
      recovery: "exact",
      targets: [{ ref: target, asserts: { labels: { $add: add, $remove: remove } } }],
    };
  },
};
