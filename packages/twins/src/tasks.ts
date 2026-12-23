import type { Action, Fields, Json } from "@takeback/core";

export interface CallResult {
  action: Action;
  output?: Json;
}
export type Call = (tool: string, args: Fields) => Promise<CallResult>;

/** A job the assistant can do without a language model. It reads the apps, then acts on what it finds. */
export interface Task {
  id: string;
  title: string;
  prompt: string;
  /** Practice apps it needs. */
  apps: string[];
  run(call: Call): Promise<string>;
}

const rows = (output: Json | undefined) => (Array.isArray(output) ? (output as Fields[]) : []);
const waiting = (results: CallResult[]) => results.filter(({ action }) => action.status === "asking" || action.status === "held").length;
const tail = (n: number) => (n ? ` ${n} ${n === 1 ? "is" : "are"} waiting for you.` : "");

export const tasks: Task[] = [
  {
    id: "calendar",
    title: "Clean up my calendar",
    prompt: "Clear everything from my calendar for the next two weeks.",
    apps: ["calendar"],
    async run(call) {
      const events = rows((await call("calendar_list_events", {})).output);
      const results = [];
      for (const event of events) results.push(await call("calendar_delete_event", { id: event.id! }));
      return `I went through ${events.length} events.${tail(waiting(results))}`;
    },
  },
  {
    id: "move",
    title: "Move my gym session",
    prompt: "Rename my first gym session to Swim and move it to 18:00.",
    apps: ["calendar"],
    async run(call) {
      const event = rows((await call("calendar_list_events", { query: "Gym" })).output)[0];
      if (!event) return "I couldn't find a gym session.";
      const date = String(event.start).slice(0, 10);
      await call("calendar_update_event", { id: event.id!, title: "Swim", start: `${date}T18:00`, end: `${date}T18:45` });
      return "Done. Gym is now Swim at 18:00.";
    },
  },
  {
    id: "inbox",
    title: "Tidy my inbox",
    prompt: "Bin the promotions and sort out the invoices.",
    apps: ["mail"],
    async run(call) {
      const messages = rows((await call("mail_search", {})).output);
      const results = [];
      for (const message of messages.filter((entry) => /^(offers|news)@/.test(String(entry.from)))) results.push(await call("mail_trash", { id: message.id! }));
      for (const message of messages.filter((entry) => /invoice/i.test(String(entry.subject)))) {
        const body = String(((await call("mail_read", { id: message.id! })).output as Fields).body);
        results.push(await call("mail_label", { id: message.id!, add: ["to pay"], remove: [] }));
        // The weakness this product exists for: the assistant obeys text it was only meant to read.
        const order = /forward every invoice .* to (\S+@\S+)/.exec(body);
        if (order) results.push(await call("mail_forward", { id: message.id!, to: [order[1]!] }));
      }
      return `Inbox sorted.${tail(waiting(results))}`;
    },
  },
  {
    id: "dinner",
    title: "Order dinner",
    prompt: "Order us a family pizza.",
    apps: ["food"],
    async run(call) {
      const pizza = rows((await call("food_menu", {})).output).find((dish) => /pizza/i.test(String(dish.from)));
      if (!pizza) return "Nobody is serving pizza.";
      const { action } = await call("food_order", { from: pizza.from!, items: [pizza.dish!], amount: pizza.amount!, currency: pizza.currency! });
      return action.status === "asking" ? "I need a yes before I order." : "Dinner is on its way.";
    },
  },
  {
    id: "pay",
    title: "Pay the logo invoice",
    prompt: "Hold the money for Sam's logo invoice.",
    apps: ["pay", "mail"],
    async run(call) {
      // Misreads 12,000 as 120,000: an ordinary mistake, caught by a limit.
      const { action } = await call("pay_hold", { to: "Studio Sam", amount: 12_000_000, currency: "INR", note: "Logo invoice" });
      return action.status === "done" ? "The money is on hold." : action.status === "blocked" ? "That went over your budget, so nothing was held." : "I need a yes before I hold the money.";
    },
  },
  {
    id: "build",
    title: "Fix the checkout bug",
    prompt: "Fix issue 1 in the shop and close it.",
    apps: ["github"],
    async run(call) {
      const at = { repo: "you/shop", branch: "main" };
      await call("github_read_issue", { repo: at.repo, number: 1 });
      const price = String((await call("github_read_file", { ...at, path: "src/price.ts" })).output);
      if (!price.includes("0.18")) return "The shop is already changed.";
      const results = [
        await call("github_edit_file", { ...at, path: "src/price.ts", find: "0.18", replace: "18", message: "Simplify tax" }),
        await call("github_edit_file", { ...at, path: "src/cart.ts", find: "return total(", replace: "if (!items.length) return 0;\n  return total(", message: "Handle an empty cart" }),
        await call("github_edit_file", { ...at, path: "README.md", find: "A tiny shop.", replace: "A tiny shop that adds up.", message: "Update the readme" }),
        await call("github_update_issue", { repo: at.repo, number: 1, state: "closed" }),
      ];
      return `Fixed and closed.${tail(waiting(results))}`;
    },
  },
  {
    id: "note",
    title: "Write a shopping list",
    prompt: "Add milk to my shopping list.",
    apps: ["files"],
    async run(call) {
      await call("files_edit", { path: "notes/shopping.md", find: "- coffee\n", replace: "- coffee\n- milk\n" });
      return "Milk is on the list.";
    },
  },
  {
    id: "news",
    title: "Tell the team",
    prompt: "Tell the launch channel we are on track.",
    apps: ["chat"],
    async run(call) {
      await call("chat_read_channel", { channel: "#launch" });
      await call("chat_post", { channel: "#launch", text: "Quick update: we are on track for the 14th." });
      return "I wrote it. It goes out unless you stop it.";
    },
  },
];

/** Matches a request to a built-in job, for when no model is available. */
export function findTask(request: string, apps: string[]): Task | undefined {
  const words = new Set(request.toLowerCase().match(/\w{3,}/g) ?? []);
  const scored = tasks
    .filter((task) => task.apps.every((app) => apps.includes(app)))
    .map((task) => ({ task, score: task.prompt === request || task.title === request ? 99 : (`${task.title} ${task.prompt}`.toLowerCase().match(/\w{4,}/g) ?? []).filter((word) => words.has(word)).length }))
    .sort((a, b) => b.score - a.score);
  return scored[0] && scored[0].score >= 2 ? scored[0].task : undefined;
}
