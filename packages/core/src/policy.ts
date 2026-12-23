import type { Decision, Json, Preview, Rule, Settings, UntrustedText } from "./types";

export const DEFAULT_WAIT = 120_000;
export const ASK_EXPIRES = 24 * 3_600_000;
export const defaultSettings = (): Settings => ({ rules: [], learn: true, keepDays: 30, frozen: false });

export interface Tally {
  yes: number;
  no: number;
}

/**
 * The share of approvals we can be 95% sure of, after `yes` approvals in a row.
 * This is the lower end of a Beta(yes + 1, 1) belief, which has a closed form.
 */
export const sureOf = (yes: number) => 0.05 ** (1 / (yes + 1));
export const SURE_ENOUGH = 0.8;
export const hasLearned = (tally: Tally | null) => !!tally && sureOf(tally.yes) >= SURE_ENOUGH;

export interface Context {
  app: string;
  tool: string;
  settings: Settings;
  now: number;
  /** Money already moved in the period, in minor units. */
  spent(per: "day" | "month", currency: string): number;
  tally: Tally | null;
  cause: Decision["cause"] | null;
}

type RuleOf<K extends Rule["kind"]> = Extract<Rule, { kind: K }>;

const clean = (text: string) => text.trim().toLowerCase();
const matchesPerson = (who: string, address: string) => (clean(who).startsWith("@") ? clean(address).endsWith(clean(who)) : clean(who) === clean(address));
const matchesPlace = (place: string, candidate: string) => {
  const [a, b] = [clean(place).replace(/\/+$/, ""), clean(candidate)];
  return a !== "" && (b === a || b.startsWith(`${a}/`));
};

/** Milliseconds until quiet hours end, or 0 outside them. */
export function quietFor(rule: RuleOf<"quiet">, now: number): number {
  const minute = Math.floor(now / 60_000 + rule.offset);
  const today = ((minute % 1440) + 1440) % 1440;
  const inside = rule.from <= rule.to ? today >= rule.from && today < rule.to : today >= rule.from || today < rule.to;
  return inside ? ((rule.to - today + 1440) % 1440) * 60_000 - (now % 60_000) : 0;
}

/** Decides what happens to one call. The first check that applies wins. */
export function decide(preview: Preview, context: Context): Decision {
  const { app, tool, settings, now } = context;
  const rules = <K extends Rule["kind"]>(kind: K) => settings.rules.filter((rule): rule is RuleOf<K> => rule.kind === kind);
  const aboutTool = (rule: { app: string; tool?: string }) => rule.app === app && (!rule.tool || rule.tool === tool);
  const to = preview.outbound?.to ?? [];
  const money = preview.money;

  if (settings.frozen) return { verdict: "block", rule: "frozen", reason: "You stopped everything." };
  if (rules("never").some(aboutTool)) return { verdict: "block", rule: "never", reason: "You said never to do this." };
  const place = rules("protect").find((rule) => preview.level !== "R0" && preview.places?.some((entry) => matchesPlace(rule.place, entry)));
  if (place) return { verdict: "block", rule: "protect", reason: `You protected ${place.place}.` };
  const barred = rules("people").find((rule) => rule.then === "never" && to.some((address) => matchesPerson(rule.who, address)));
  if (barred) return { verdict: "block", rule: "people", reason: `You said never to contact ${barred.who}.` };
  if (money && !money.counted) {
    const over = rules("budget").find((rule) => rule.currency === money.currency && context.spent(rule.per, rule.currency) + money.amount > rule.amount);
    if (over) return { verdict: "block", rule: "budget", reason: `This goes over your ${over.per === "day" ? "daily" : "monthly"} budget.` };
  }

  if (preview.level === "R0" && !preview.outbound) return { verdict: "allow", rule: "reads", reason: "This only looks. It changes nothing." };

  if (context.cause) return { verdict: "ask", rule: "attack", reason: `This came from text your AI read in ${context.cause.source}, not from you.`, cause: context.cause };

  const second = rules("second_person").find((rule) => rule.about === "everything" || (rule.about === "money" && money) || (rule.about === "outside" && preview.audience === "outside"));
  if (second) return { verdict: "ask", rule: "second_person", reason: `${second.name} has to approve this.`, needs: second.who };
  if (rules("ask").some(aboutTool)) return { verdict: "ask", rule: "ask", reason: "You asked to be asked about this." };
  if (rules("people").some((rule) => rule.then === "ask" && to.some((address) => matchesPerson(rule.who, address)))) return { verdict: "ask", rule: "people", reason: "You asked to check messages to this person." };
  if (money) {
    const limit = rules("ask_over").find((rule) => rule.currency === money.currency);
    if (!limit || money.amount > limit.amount) return { verdict: "ask", rule: "money", reason: limit ? "This is more than the amount you allow without asking." : "This moves money." };
    return { verdict: "allow", rule: "money", reason: "This is within the amount you allow." };
  }

  const wait = rules("wait").find((rule) => rule.app === app)?.seconds;
  const hold = wait === undefined ? DEFAULT_WAIT : wait * 1000;
  if (to.length && to.every((address) => rules("trust").some((rule) => matchesPerson(rule.who, address)))) return { verdict: "allow", rule: "trust", reason: "You trust everyone who will see this." };
  const noWait: Decision = { verdict: "allow", rule: "wait", reason: "You chose not to wait for this app." };
  if (preview.outbound) {
    const quiet = Math.max(0, ...rules("quiet").map((rule) => quietFor(rule, now)));
    if (quiet) return { verdict: "hold", rule: "quiet", reason: "It is quiet hours, so this waits until they end.", wait: Math.max(quiet, hold) };
    if (!hold) return noWait;
    return { verdict: "hold", rule: "outbound", reason: "Once sent, this can't be fully taken back.", wait: hold };
  }

  const fallback: Decision =
    preview.level === "R4"
      ? { verdict: "ask", rule: "permanent", reason: "This can't be undone." }
      : preview.audience === "outside"
        ? { verdict: "ask", rule: "others", reason: "Other people will notice this." }
        : preview.level === "R3"
          ? { verdict: "ask", rule: "hard", reason: "This is hard to undo." }
          : preview.level === "R2" && preview.audience === "team"
            ? hold
              ? { verdict: "hold", rule: "team", reason: "Your team will notice this.", wait: hold }
              : noWait
            : { verdict: "allow", rule: "undoable", reason: "This can be undone." };
  const learnable = settings.learn && preview.recovery !== "none" && preview.level !== "R4" && preview.audience !== "outside";
  if (fallback.verdict !== "allow" && learnable && hasLearned(context.tally)) return { verdict: "allow", rule: "learned", reason: `You approved the last ${context.tally!.yes} like this.` };
  return fallback;
}

const IDENTIFIERS = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+|https?:\/\/[^\s"'<>)\]]+|(?:[\w.-]+\/)+[\w.-]+|[\w-]+\.(?:pdf|docx?|xlsx?|csv|zip|key|pem|env|txt|md)\b|\b\d[\d,.]{3,}\b/gi;

function strings(value: Json, found: string[] = []): string[] {
  if (typeof value === "string") found.push(value);
  else if (typeof value === "number") found.push(String(value));
  else if (Array.isArray(value)) for (const entry of value) strings(entry, found);
  else if (value) for (const entry of Object.values(value)) strings(entry, found);
  return found;
}

/**
 * Finds a recipient, link, file or amount in the call that the agent can only have got from
 * someone else's text. `trusted` is what the person typed and who they already know.
 */
export function findCause(args: Json, read: UntrustedText[], trusted: string): Decision["cause"] | null {
  const known = clean(trusted);
  const wanted = new Set(
    strings(args)
      .flatMap((text) => text.match(IDENTIFIERS) ?? [])
      .map((text) => clean(text).replace(/[.,]+$/, "")),
  );
  for (const token of wanted) {
    if (known.includes(token)) continue;
    for (const { source, text } of read) {
      const at = text.toLowerCase().indexOf(token);
      if (at < 0) continue;
      const start = Math.max(0, ...[". ", "! ", "? ", "\n"].map((stop) => text.lastIndexOf(stop, at) + (text.lastIndexOf(stop, at) < 0 ? 1 : stop.length)));
      const rest = text.slice(at + token.length).search(/[.!?](\s|$)|\n/);
      const end = rest < 0 ? text.length : at + token.length + rest + 1;
      return { source, sentence: text.slice(start, end).trim().slice(0, 400), matched: text.slice(at, at + token.length) };
    }
  }
  return null;
}
