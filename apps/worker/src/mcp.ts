import { createMcpHandler, type McpHttpHandler, Server } from "@modelcontextprotocol/server";
import { type Action, type Fields, type Json, UNDO_TOOL } from "@takeback/core";
import { type Env, type LedgerApi, ledgerOf } from "./env";
import type { Answer } from "./ledger";

export interface Grant extends Record<string, unknown> {
  userId: string;
  agent: string;
}
interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: { type: "object" } & Record<string, unknown>;
  annotations: { title: string; readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean };
}

/** Assistants get confused by long lists. Past this, they search for tools instead. */
const MOST_TOOLS = 50;
const object = (properties: Record<string, Json>, required: string[] = []) => ({ type: "object" as const, properties, required, additionalProperties: false });
const own = (name: string, title: string, description: string, inputSchema: Tool["inputSchema"], readOnly = true): Tool => ({
  name,
  title,
  description,
  inputSchema,
  annotations: { title, readOnlyHint: readOnly, destructiveHint: false, idempotentHint: readOnly, openWorldHint: false },
});
const OWN: Tool[] = [
  own("takeback_recent", "List recent actions", "Lists what you recently did through Takeback, with IDs and whether each finished.", object({ limit: { type: "integer", minimum: 1, maximum: 50 } })),
  own("takeback_check", "Check an action", "Tells you what happened to an action that was held or needed a yes. Call it only when the person asks, or once before you finish.", object({ id: { type: "string" } }, ["id"])),
  own(UNDO_TOOL, "Ask to undo", "Asks the person to approve undoing one or more finished actions.", object({ actions: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 100 }, include_dependents: { type: "boolean", description: "Also undo later actions that build on these" } }, ["actions"]), false),
  own("takeback_explain", "Explain a decision", "Explains why an action was allowed, held, asked about or stopped.", object({ id: { type: "string" } }, ["id"])),
];
const FIND: Tool[] = [
  own("takeback_find_tools", "Find a tool", "Finds tools for the person's connected apps by words, such as 'delete event'.", object({ query: { type: "string" } }, ["query"])),
  own("takeback_run_tool", "Run a tool", "Runs a tool found with takeback_find_tools.", object({ name: { type: "string" }, arguments: { type: "object" } }, ["name", "arguments"]), false),
];

const said = (value: unknown, isError = false) => ({ content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value) }], isError });
const brief = ({ id, summary, status, at }: Action) => ({ id, summary, status, at: new Date(at).toISOString() });

/** What the assistant is told. It never waits for a person: it gets an answer at once and moves on. */
export function report(action: Action, output: Json | undefined) {
  const tail = `Action ID: ${action.id}`;
  switch (action.status) {
    case "done":
      // The ID comes back with the result, so the assistant can refer to it later, for example to ask for an undo.
      if (output === undefined || output === null) return said(`Done. ${tail}`);
      return said(action.level === "R0" ? output : { result: output, action: action.id });
    case "stopped":
      return said(`The person stopped this. It did not happen. Don't try it another way. ${tail}`, true);
    case "undone":
    case "partly":
      return said(`This happened, then the person ${action.status === "partly" ? "partly undid" : "undid"} it. ${tail}`);
    case "executing":
    case "undoing":
      return said(`Takeback is still working on this. ${tail}`);
    case "held":
      return said(`Held, not done yet. ${action.decision.reason} It goes ahead at ${new Date(action.due!).toISOString()} unless the person stops it. Don't repeat this call. ${tail}`);
    case "asking":
      return said(`Waiting for the person to approve this in Takeback. ${action.decision.reason} It has not happened. Don't repeat this call. ${tail}`);
    case "blocked":
      return said(`Stopped by the person's limits. ${action.decision.reason} Don't try another way around it. ${tail}`, true);
    case "unknown":
      return said(`The app didn't confirm this. Takeback is checking whether it happened. Don't repeat this call. ${tail}`);
    default:
      return said(`This did not happen. ${action.error ?? ""} ${tail}`, true);
  }
}

async function runTool(ledger: LedgerApi, agent: string, name: string, args: Fields): Promise<ReturnType<typeof said>> {
  const unwrap = <T>(answer: Answer<T>, then: (value: T) => ReturnType<typeof said>) => (answer.ok ? then(answer.value) : said(answer.message, true));
  if (name === "takeback_recent") {
    const mine = await ledger.list({ limit: 200 });
    return unwrap(mine, (actions) =>
      said(
        actions
          .filter((action) => action.agent === agent && action.level !== "R0")
          .slice(0, Number(args.limit ?? 20))
          .map(brief),
      ),
    );
  }
  if (name === "takeback_check" || name === "takeback_explain") {
    // Another assistant's actions are none of this one's business.
    return unwrap(await ledger.details(String(args.id)), ({ action, output }) => {
      if (action.agent !== agent) return said("There is no such action.", true);
      return name === "takeback_check" ? report(action, output) : said({ ...brief(action), decision: action.decision.verdict, why: action.decision.reason });
    });
  }
  if (name === UNDO_TOOL) return unwrap(await ledger.askUndo(agent, (args.actions ?? []) as string[], args.include_dependents === true), ({ action, output }) => report(action, output));
  if (name === "takeback_run_tool") return runTool(ledger, agent, String(args.name), (args.arguments ?? {}) as Fields);
  if (name === "takeback_find_tools") {
    const words =
      String(args.query)
        .toLowerCase()
        .match(/\w{3,}/g) ?? [];
    return unwrap(await ledger.tools(), (tools) =>
      said(
        tools
          .filter((tool) => words.some((word) => `${tool.name} ${tool.description}`.toLowerCase().includes(word)))
          .slice(0, 12)
          .map(({ name: tool, description, input }) => ({ name: tool, description, input })),
      ),
    );
  }
  return unwrap(await ledger.propose(agent, name, args), ({ action, output }) => report(action, output));
}

export function gateway(env: Env, grant: Grant): McpHttpHandler {
  const ledger = ledgerOf(env, grant.userId);
  return createMcpHandler(() => {
    const server = new Server(
      { name: "takeback", title: "Takeback", version: "1.0.0" },
      { capabilities: { tools: {} }, instructions: "These tools act on the person's own apps through Takeback. Some actions wait for the person's approval. When that happens, say so and carry on. Never look for a way around a stopped action." },
    );
    server.setRequestHandler("tools/list", async () => {
      const answer = await ledger.tools();
      const apps: Tool[] = (answer.ok ? answer.value : []).map(({ name, title, description, readOnly, input }) => ({
        name,
        title,
        description,
        inputSchema: input as Tool["inputSchema"],
        annotations: { title, readOnlyHint: readOnly, destructiveHint: !readOnly && /delete|trash|send|forward|release|refund|order/.test(name), idempotentHint: readOnly, openWorldHint: true },
      }));
      return { tools: apps.length > MOST_TOOLS ? [...OWN, ...FIND] : [...OWN, ...apps] };
    });
    server.setRequestHandler("tools/call", async (request) => runTool(ledger, grant.agent, request.params.name, (request.params.arguments ?? {}) as Fields));
    return server;
  });
}
