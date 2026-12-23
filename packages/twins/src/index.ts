import { branchId, calendar, chat, fileId, files, food, github, issueId, list, mail, pay, replaceOnce, text } from "@takeback/apps";
import { type AppSpec, type Change, type Connector, type Fields, type Json, type Recovery, type Ref, Rejected, type RunResult, type State } from "@takeback/core";

type Items = Record<string, Fields>;
export interface WorldData {
  items: Record<string, Items>;
  /** Calls already carried out, by key. Repeating one changes nothing. */
  applied: Record<string, RunResult>;
  next: number;
}

/** What goes wrong with the next write. `lost`: it happens but the reply never arrives. */
export type Fault = "lost" | "offline" | null;

type Handler = (args: Fields, world: World) => RunResult;

/** Small, exact pretend versions of the apps, all in memory. */
export class World {
  fault: Fault = null;
  constructor(
    readonly data: WorldData = { items: {}, applied: {}, next: 1 },
    private readonly changed: () => void = () => undefined,
  ) {}

  shelf(app: string, kind: string): Items {
    return (this.data.items[`${app}/${kind}`] ??= {});
  }
  get(ref: Ref): State {
    const item = this.shelf(ref.app, ref.kind)[ref.id];
    return item ? structuredClone(item) : null;
  }
  set(ref: Ref, state: State) {
    if (state) this.shelf(ref.app, ref.kind)[ref.id] = structuredClone(state);
    else delete this.shelf(ref.app, ref.kind)[ref.id];
    this.changed();
  }
  id(prefix: string) {
    return `${prefix}${this.data.next++}`;
  }
  /** A person changing something by hand. */
  edit(ref: Ref, change: Fields) {
    const item = this.get(ref);
    if (item) this.set(ref, { ...item, ...change });
  }
}

const reads = (output: Json, untrusted?: RunResult["untrusted"]): RunResult => ({ output, ...(untrusted && { untrusted }) });
const wrote = (ref: Ref, output: Fields = {}): RunResult => ({ refs: [ref], output: { ok: true, id: ref.id, ...output } });
const entries = (items: Items) => Object.entries(items).map(([id, item]) => ({ id, ...item }));
const need = (world: World, ref: Ref, what: string): Fields => {
  const item = world.get(ref);
  if (!item) throw new Rejected(`There is no ${what} with that ID.`);
  return item;
};
const at = (app: string, kind: string, id: Json | undefined): Ref => ({ app, kind, id: text(id) });
const given = ({ id: _, ...rest }: Fields): Fields => rest;

const handlers: Record<string, Handler> = {
  calendar_list_events: (args, world) => {
    const words = text(args.query).toLowerCase();
    return reads(
      entries(world.shelf("calendar", "event"))
        .filter((event) => (!args.from || text((event as Fields).start) >= text(args.from)) && (!args.to || text((event as Fields).start) < text(args.to)) && JSON.stringify(event).toLowerCase().includes(words))
        .sort((a, b) => text((a as Fields).start).localeCompare(text((b as Fields).start))),
    );
  },
  calendar_create_event: (args, world) => {
    const ref = at("calendar", "event", world.id("event-"));
    world.set(ref, { guests: [], ...args });
    return wrote(ref);
  },
  calendar_update_event: (args, world) => {
    const ref = at("calendar", "event", args.id);
    world.set(ref, { ...need(world, ref, "event"), ...given(args) });
    return wrote(ref);
  },
  calendar_delete_event: (args, world) => {
    const ref = at("calendar", "event", args.id);
    need(world, ref, "event");
    world.set(ref, null);
    return wrote(ref);
  },

  mail_search: (args, world) => {
    const words = text(args.query).toLowerCase();
    return reads(
      entries(world.shelf("mail", "message"))
        .filter((message) => (message as Fields).folder !== "bin" && JSON.stringify(message).toLowerCase().includes(words))
        .map(({ id, ...message }) => ({ id, from: (message as Fields).from ?? "", subject: (message as Fields).subject ?? "", labels: (message as Fields).labels ?? [] })),
    );
  },
  mail_read: (args, world) => {
    const message = need(world, at("mail", "message", args.id), "message");
    return reads(message, [{ source: `the email "${text(message.subject)}"`, text: text(message.body) }]);
  },
  mail_label: (args, world) => {
    const ref = at("mail", "message", args.id);
    const message = need(world, ref, "message");
    const [add, remove] = [list(args.add), list(args.remove)];
    world.set(ref, { ...message, labels: [...list(message.labels).filter((label) => !remove.includes(label) && !add.includes(label)), ...add] });
    return wrote(ref);
  },
  mail_trash: (args, world) => {
    const ref = at("mail", "message", args.id);
    world.set(ref, { ...need(world, ref, "message"), folder: "bin" });
    return wrote(ref);
  },
  mail_send: (args, world) => {
    const ref = at("mail", "message", world.id("sent-"));
    world.set(ref, { from: "you", labels: [], folder: "sent", ...args });
    return wrote(ref);
  },
  mail_forward: (args, world) => {
    const original = need(world, at("mail", "message", args.id), "message");
    const ref = at("mail", "message", world.id("sent-"));
    world.set(ref, { from: "you", to: args.to!, subject: `Fwd: ${text(original.subject)}`, body: `${text(args.note)}\n\n${text(original.body)}`.trim(), labels: [], folder: "sent" });
    return wrote(ref);
  },

  files_list: (args, world) =>
    reads(
      Object.keys(world.shelf("files", "file"))
        .filter((path) => path.startsWith(text(args.folder)))
        .sort(),
    ),
  files_read: (args, world) => {
    const file = need(world, at("files", "file", args.path), "file");
    return reads(text(file.content), [{ source: `the file ${text(args.path)}`, text: text(file.content) }]);
  },
  files_write: (args, world) => {
    const ref = at("files", "file", args.path);
    world.set(ref, { path: ref.id, content: text(args.content) });
    return wrote(ref);
  },
  files_edit: (args, world) => {
    const ref = at("files", "file", args.path);
    const file = need(world, ref, "file");
    world.set(ref, { ...file, content: replaceOnce(file, text(args.find), text(args.replace)) });
    return wrote(ref);
  },
  files_move: (args, world) => {
    const [from, to] = [at("files", "file", args.path), at("files", "file", args.to)];
    const file = need(world, from, "file");
    if (world.get(to)) throw new Rejected(`${to.id} already exists.`);
    world.set(from, null);
    world.set(to, { ...file, path: to.id });
    return { refs: [from, to], output: { ok: true, path: to.id } };
  },
  files_delete: (args, world) => {
    const ref = at("files", "file", args.path);
    need(world, ref, "file");
    world.set(ref, null);
    return wrote(ref);
  },

  github_list_repos: (_, world) => reads(entries(world.shelf("github", "repo"))),
  github_list_issues: (args, world) => reads(entries(world.shelf("github", "issue")).filter((issue) => issue.id.startsWith(`${text(args.repo)}#`) && (issue as Fields).state === "open")),
  github_read_issue: (args, world) => {
    const issue = need(world, at("github", "issue", issueId(args)), "issue");
    const comments = Object.values(world.shelf("github", "comment")).filter((comment) => comment.issue === issueId(args));
    return reads({ ...issue, comments }, [{ source: `issue #${text(args.number)}`, text: [text(issue.body), ...comments.map((comment) => text(comment.text))].join("\n") }]);
  },
  github_create_issue: (args, world) => {
    const number = Object.keys(world.shelf("github", "issue")).filter((id) => id.startsWith(`${text(args.repo)}#`)).length + 1;
    const ref = at("github", "issue", `${text(args.repo)}#${number}`);
    world.set(ref, { title: args.title!, body: args.body!, state: "open", labels: args.labels! });
    return wrote(ref, { number });
  },
  github_update_issue: (args, world) => {
    const ref = at("github", "issue", issueId(args));
    const { repo: _, number: __, ...change } = args;
    world.set(ref, { ...need(world, ref, "issue"), ...change });
    return wrote(ref);
  },
  github_comment: (args, world) => {
    const ref = at("github", "comment", `${text(args.repo)}/${world.id("")}`);
    need(world, at("github", "issue", issueId(args)), "issue");
    world.set(ref, { issue: issueId(args), text: args.text! });
    return wrote(ref);
  },
  github_list_files: (args, world) => {
    const prefix = `${branchId(text(args.repo), text(args.branch))}:`;
    return reads(
      Object.keys(world.shelf("github", "file"))
        .filter((id) => id.startsWith(prefix))
        .map((id) => id.slice(prefix.length)),
    );
  },
  github_read_file: (args, world) => {
    const file = need(world, at("github", "file", fileId(args)), "file");
    return reads(text(file.content), [{ source: `the file ${text(args.path)}`, text: text(file.content) }]);
  },
  github_write_file: (args, world) => {
    const ref = at("github", "file", fileId(args));
    world.set(ref, { path: args.path!, content: args.content! });
    return wrote(ref);
  },
  github_edit_file: (args, world) => {
    const ref = at("github", "file", fileId(args));
    const file = need(world, ref, "file");
    world.set(ref, { ...file, content: replaceOnce(file, text(args.find), text(args.replace)) });
    return wrote(ref);
  },
  github_delete_file: (args, world) => {
    const ref = at("github", "file", fileId(args));
    need(world, ref, "file");
    world.set(ref, null);
    return wrote(ref);
  },
  github_create_branch: (args, world) => {
    const [from, to] = [branchId(text(args.repo), text(args.from)), branchId(text(args.repo), text(args.branch))];
    need(world, at("github", "branch", from), "branch");
    world.set(at("github", "branch", to), { name: args.branch!, sha: `copy-of-${from}` });
    return wrote(at("github", "branch", to));
  },
  github_delete_branch: (args, world) => {
    const ref = at("github", "branch", branchId(text(args.repo), text(args.branch)));
    need(world, ref, "branch");
    world.set(ref, null);
    return wrote(ref);
  },

  chat_list_channels: (_, world) => reads([...new Set(Object.values(world.shelf("chat", "message")).map((message) => text(message.channel)))]),
  chat_read_channel: (args, world) => {
    const messages = entries(world.shelf("chat", "message")).filter((message) => (message as Fields).channel === args.channel);
    return reads(messages, [{ source: `the channel ${text(args.channel)}`, text: messages.map((message) => text((message as Fields).text)).join("\n") }]);
  },
  chat_post: (args, world) => {
    const ref = at("chat", "message", world.id("post-"));
    world.set(ref, { from: "you", ...args });
    return wrote(ref);
  },
  chat_edit: (args, world) => {
    const ref = at("chat", "message", args.id);
    world.set(ref, { ...need(world, ref, "message"), text: args.text! });
    return wrote(ref);
  },
  chat_delete: (args, world) => {
    const ref = at("chat", "message", args.id);
    need(world, ref, "message");
    world.set(ref, null);
    return wrote(ref);
  },

  pay_list_payments: (_, world) => reads(entries(world.shelf("pay", "payment"))),
  pay_hold: (args, world) => {
    const ref = at("pay", "payment", world.id("payment-"));
    world.set(ref, { status: "held", ...args });
    return wrote(ref);
  },
  ...Object.fromEntries(
    [
      ["capture", "taken"],
      ["release", "released"],
      ["refund", "refunded"],
    ].map(([name, status]) => [
      `pay_${name}`,
      ((args, world) => {
        const ref = at("pay", "payment", args.id);
        world.set(ref, { ...need(world, ref, "payment"), status: status! });
        return wrote(ref);
      }) satisfies Handler,
    ]),
  ),

  food_menu: (_, world) => reads(entries(world.shelf("food", "menu"))),
  food_order: (args, world) => {
    const ref = at("food", "order", world.id("order-"));
    world.set(ref, { status: "cooking", ...args });
    return wrote(ref);
  },
};

/** Putting something back, with the same quirks as the real service. */
function putBack(world: World, change: Change): { ref: Ref; how: Recovery } {
  const { ref } = change;
  const kind = `${ref.app}/${ref.kind}`;
  if (kind === "pay/payment") {
    const payment = need(world, ref, "payment");
    const next: Record<string, string> = { taken: "refunded", held: "released" };
    world.set(ref, { ...payment, status: next[text(payment.status)] ?? payment.status! });
    return { ref, how: "compensate" };
  }
  if (kind === "github/issue" && change.to === null) {
    world.edit(ref, { state: "closed" });
    return { ref, how: "compensate" };
  }
  const recreated = change.to !== null && change.from === null;
  if (recreated && (kind === "calendar/event" || kind === "chat/message")) {
    const copy = { ...ref, id: world.id(`${ref.kind}-`) };
    world.set(copy, change.to);
    return { ref: copy, how: "copy" };
  }
  world.set(ref, change.to);
  return { ref, how: kind === "chat/message" || kind === "github/comment" ? "compensate" : "exact" };
}

export function twin(spec: AppSpec, world: World): Connector {
  const interfere = (work: () => void) => {
    const fault = world.fault;
    world.fault = null;
    if (fault === "offline") throw new Error("The app could not be reached.");
    work();
    if (fault === "lost") throw new Error("The connection dropped before the reply arrived.");
  };
  return {
    ...spec,
    snapshot: async (ref) => world.get(ref),
    async apply(tool, args, key) {
      const handler = handlers[tool];
      if (!handler) throw new Rejected(`${spec.label} can't do that.`);
      if (spec.tools.find((candidate) => candidate.name === tool)?.readOnly) return handler(args, world);
      interfere(() => {
        world.data.applied[key] ??= handler(args, world);
      });
      return world.data.applied[key]!;
    },
    async verify(_tool, _args, key) {
      const result = world.data.applied[key];
      return result ? { happened: "yes", result } : { happened: "no" };
    },
    async revert(change, key) {
      const done = world.data.applied[key];
      if (done) return done.output as unknown as { ref: Ref; how: Recovery };
      interfere(() => {
        world.data.applied[key] = { output: putBack(world, change) as unknown as Json };
      });
      return world.data.applied[key]!.output as unknown as { ref: Ref; how: Recovery };
    },
  };
}

export const twinSpecs = [calendar, mail, files, github, chat, pay, food] as const;
export const twins = (world: World): Connector[] => twinSpecs.map((spec) => twin(spec, world));
export * from "./seed";
export * from "./tasks";
