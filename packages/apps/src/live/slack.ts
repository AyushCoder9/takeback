import { type Connector, type Fields, type Json, type Ref, Rejected, type RunResult, type State } from "@takeback/core";
import { list, text } from "../spec";
import { slack } from "../specs/chat";
import { call, type Fetch } from "./http";

const PLAIN: Record<string, string> = {
  cant_update_message: "Slack only lets the app change its own messages.",
  cant_delete_message: "Slack only lets the app delete its own messages.",
  not_in_channel: "Add the app to that channel in Slack first.",
  channel_not_found: "There is no channel with that name.",
  invalid_auth: "Slack no longer accepts this connection. Connect it again.",
};
const NOT_SURE = ["internal_error", "fatal_error", "request_timeout", "service_unavailable"];

export function slackLive(token: string, fetcher: Fetch = (input, init) => fetch(input, init)): Connector {
  async function api(method: string, body: Fields): Promise<Fields> {
    const { json } = await call(fetcher, `https://slack.com/api/${method}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json; charset=utf-8" }, body });
    const reply = json as Fields;
    if (reply.ok) return reply;
    const code = text(reply.error);
    if (NOT_SURE.includes(code)) throw new Error(`Slack: ${code}`);
    throw new Rejected(PLAIN[code] ?? `Slack refused: ${code}`);
  }
  const channels = async () => ((await api("conversations.list", { exclude_archived: true, limit: 200 })).channels as Fields[]).map((channel) => ({ id: text(channel.id), name: `#${text(channel.name)}` }));
  async function channelId(name: string): Promise<string> {
    if (/^[CGD][A-Z0-9]{6,}$/.test(name)) return name;
    const found = (await channels()).find((channel) => channel.name === `#${name.replace(/^#/, "")}`);
    if (!found) throw new Rejected(PLAIN.channel_not_found!);
    return found.id;
  }
  const at = (channel: string, ts: Json | undefined): Ref => ({ app: "slack", kind: "message", id: `${channel}:${text(ts)}` });
  const split = (id: string) => id.split(":") as [string, string];
  const latest = async (channel: string, more: Fields = {}) => (await api("conversations.history", { channel, limit: 30, ...more })).messages as Fields[];

  async function snapshot(ref: Ref): Promise<State> {
    const [channel, ts] = split(ref.id);
    const [message] = await latest(channel, { latest: ts, oldest: ts, inclusive: true, limit: 1 });
    return message && message.ts === ts ? { channel, text: text(message.text) } : null;
  }
  const keyOf = (message: Fields) => text((((message.metadata as Fields | undefined)?.event_payload ?? {}) as Fields).key);

  return {
    ...slack,
    snapshot,
    async apply(tool, args, key): Promise<RunResult> {
      switch (tool) {
        case "slack_list_channels":
          return { output: await channels() };
        case "slack_read_channel": {
          const channel = await channelId(text(args.channel));
          const messages = await latest(channel);
          return { output: messages.map((message) => ({ id: `${channel}:${text(message.ts)}`, from: text(message.user ?? message.bot_id), text: text(message.text) })), untrusted: [{ source: `the channel ${text(args.channel)}`, text: messages.map((message) => text(message.text)).join("\n") }] };
        }
        case "slack_post": {
          const channel = await channelId(text(args.channel));
          const { ts } = await api("chat.postMessage", { channel, text: args.text!, metadata: { event_type: "takeback", event_payload: { key } } });
          return { refs: [at(channel, ts)], output: { ok: true, id: at(channel, ts).id } };
        }
        case "slack_edit":
        case "slack_delete": {
          const [channel, ts] = split(text(args.id));
          await api(tool === "slack_edit" ? "chat.update" : "chat.delete", { channel, ts, ...(args.text && { text: args.text }) });
          return { refs: [at(channel, ts)], output: { ok: true } };
        }
        default:
          throw new Rejected("Slack can't do that here.");
      }
    },
    async verify(tool, args, key, before) {
      if (tool === "slack_post") {
        const channel = await channelId(text(args.channel));
        const found = (await latest(channel, { include_all_metadata: true })).find((message) => keyOf(message) === key);
        return found ? { happened: "yes", result: { refs: [at(channel, found.ts)], output: { ok: true } } } : { happened: "no" };
      }
      const now = await snapshot(before[0]!.ref);
      const wanted = tool === "slack_edit" ? now?.text === args.text : now === null;
      return wanted ? { happened: "yes", result: { refs: [before[0]!.ref], output: { ok: true } } } : { happened: "no" };
    },
    async revert({ ref, to }, key) {
      const [channel, ts] = split(ref.id);
      if (to === null) {
        await api("chat.delete", { channel, ts });
        return { ref, how: "compensate" };
      }
      if (await snapshot(ref)) {
        await api("chat.update", { channel, ts, text: to.text! });
        return { ref, how: "exact" };
      }
      const posted = await api("chat.postMessage", { channel, text: to.text!, metadata: { event_type: "takeback", event_payload: { key } } });
      return { ref: at(channel, posted.ts), how: "copy" };
    },
  };
}

export async function slackWho(token: string, fetcher: Fetch = (input, init) => fetch(input, init)): Promise<string> {
  const { json } = await call(fetcher, "https://slack.com/api/auth.test", { method: "POST", headers: { authorization: `Bearer ${token}` } });
  const reply = json as Fields;
  if (!reply.ok) throw new Rejected("Slack did not accept that token.");
  return list([reply.team ?? "", reply.user ?? ""])
    .filter(Boolean)
    .join(" / ");
}
