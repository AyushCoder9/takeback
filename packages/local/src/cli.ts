import { createHash, randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { Server } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { type Action, Engine, type Fields, UNDO_TOOL } from "@takeback/core";
import { folder } from "./folder";
import { FileStore } from "./store";

const HELP = `Takeback for files on this computer

  takeback-files serve <folder>          Let an assistant use this folder (MCP over stdio)
  takeback-files history <folder>        See what was changed
  takeback-files undo <folder> <id>      Take one change back. Add --yes to skip the question
  takeback-files approve <folder> <id>   Say yes to something that is waiting
  takeback-files stop <folder> <id>      Say no to it

Contents stay on this computer. Undo details are kept for 30 days.`;

async function open(given: string) {
  const root = realpathSync(given);
  const place = process.env.TAKEBACK_HOME ?? path.join(homedir(), ".takeback");
  const store = new FileStore(path.join(place, `${createHash("sha256").update(root).digest("hex").slice(0, 16)}.db`));
  const connector = await folder(root);
  return { store, engine: new Engine({ store, connectors: () => [connector], now: Date.now, id: () => randomUUID().slice(0, 8) }), connector };
}

const say = (value: unknown, isError = false) => ({ content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value) }], isError });
const line = (action: Action) => `${action.id}  ${new Date(action.at).toLocaleString()}  ${action.status.padEnd(8)}  ${action.summary}`;

async function serve(root: string) {
  const { engine, connector } = await open(root);
  await engine.tick();
  const run = `files:${Date.now()}`;
  const undo = { name: UNDO_TOOL, title: "Ask to undo", description: "Asks the person to approve undoing earlier changes.", inputSchema: { type: "object" as const, properties: { actions: { type: "array", items: { type: "string" } } }, required: ["actions"] }, annotations: { readOnlyHint: false } };
  serveStdio(() => {
    const server = new Server({ name: "takeback-files", version: "1.0.0" }, { capabilities: { tools: {} } });
    server.setRequestHandler("tools/list", async () => ({
      tools: [...connector.tools.map((tool) => ({ name: tool.name, title: tool.title, description: tool.description, inputSchema: tool.input as { type: "object" }, annotations: { readOnlyHint: tool.readOnly, destructiveHint: false } })), undo],
    }));
    server.setRequestHandler("tools/call", async ({ params }) => {
      try {
        const { action, output } = await engine.propose({ tool: params.name, args: (params.arguments ?? {}) as Fields, agent: "Assistant", run });
        if (action.status === "done") return say(action.level === "R0" ? (output ?? "") : `Done. Action ID: ${action.id}`);
        if (action.status === "asking") return say(`Waiting for the person. ${action.decision.reason} They can run: takeback-files approve "${root}" ${action.id}`);
        return say(`This did not happen. ${action.error ?? action.decision.reason}`, true);
      } catch (error) {
        return say(error instanceof Error ? error.message : String(error), true);
      }
    });
    return server;
  });
}

async function main([command, root, id, ...flags]: string[]) {
  if (!command || !root || command === "help") return console.log(HELP);
  if (command === "serve") return serve(root);
  const { engine, store } = await open(root);
  if (command === "history") {
    const actions = store.list().filter((action) => action.level !== "R0");
    return console.log(actions.length ? actions.map(line).join("\n") : "Nothing has been changed yet.");
  }
  const action = id ? store.get(id) : null;
  if (!action) throw new Error("Give the ID of an action. You can find it with: takeback-files history");
  if (command === "approve" || command === "stop") {
    const result = await engine.resolve(action.id, { approve: command === "approve", hash: action.hash, by: "you" });
    return console.log(line(result.action));
  }
  if (command === "undo") {
    const plan = await engine.plan([action.id]);
    for (const item of plan.items) console.log(`${item.name}: ${item.note}`);
    for (const later of plan.dependents) console.log(`Builds on this: ${later.summary}`);
    if (!flags.includes("--yes")) {
      const ask = createInterface({ input: process.stdin, output: process.stdout });
      const reply = await ask.question("Undo this? (y/n) ");
      ask.close();
      if (!/^y/i.test(reply)) return console.log("Nothing was changed.");
    }
    const { actions } = await engine.undo([action.id], { hash: plan.hash, by: "you" });
    return console.log(
      actions
        .flatMap((done) => done.receipt ?? [])
        .map((item) => `${item.outcome === "restored" ? "Restored and checked" : item.outcome}: ${item.name}`)
        .join("\n"),
    );
  }
  throw new Error(`There is no command called ${command}.\n\n${HELP}`);
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
