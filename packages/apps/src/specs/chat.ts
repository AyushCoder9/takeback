import type { AppSpec } from "@takeback/core";
import { looks, missing, ref, short, text, tools, z } from "../spec";

const channel = z.string().min(1).describe("Channel name or ID");
export const chatSpec = (app: string, label: string): AppSpec => ({
  app,
  label,
  kinds: { message: {} },
  tools: tools(app, {
    list_channels: { title: "List channels", description: "Lists channels.", readOnly: true, schema: z.object({}) },
    read_channel: { title: "Read a channel", description: "Reads the latest messages in a channel.", readOnly: true, schema: z.object({ channel }) },
    post: { title: "Post a message", description: "Posts a message to a channel.", schema: z.object({ channel, text: z.string().min(1).max(10_000) }) },
    edit: { title: "Edit a message", description: "Changes the text of a message.", schema: z.object({ id: z.string(), text: z.string().min(1).max(10_000) }) },
    delete: { title: "Delete a message", description: "Deletes a message.", schema: z.object({ id: z.string() }) },
  }),
  async describe(tool, args, read) {
    const action = tool.slice(app.length + 1);
    if (action === "list_channels") return looks("Look at your channels");
    if (action === "read_channel") return looks(`Read ${text(args.channel)}`);
    if (action === "post")
      return { summary: `Post in ${text(args.channel)}: "${short(text(args.text))}"`, level: "R3", audience: "team", recovery: "compensate", caution: "The message is deleted, but people may have read it.", targets: [], outbound: { to: [text(args.channel)], content: text(args.text) } };
    const target = ref(app, "message", args.id);
    const message = await read(target);
    if (!message) throw missing("message with that ID");
    if (action === "edit") return { summary: `Edit "${short(text(message.text))}"`, level: "R2", audience: "team", recovery: "exact", targets: [{ ref: target, asserts: { text: text(args.text) } }] };
    return { summary: `Delete "${short(text(message.text))}"`, level: "R3", audience: "team", recovery: "copy", caution: "It is posted again as a new message.", targets: [{ ref: target }] };
  },
});
export const chat = chatSpec("chat", "Chat");
export const slack = chatSpec("slack", "Slack");
