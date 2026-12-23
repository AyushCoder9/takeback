import { Plus, Trash } from "@phosphor-icons/react";
import type { Rule } from "@takeback/core";
import { type ReactNode, useState } from "react";
import { useClient, useView, useWork } from "../client/context";
import { appName, Button, Empty, Section, Switch } from "../ui/kit";

type Kind = Rule["kind"];
const money = (rule: { amount: number; currency: string }) => new Intl.NumberFormat(undefined, { style: "currency", currency: rule.currency, maximumFractionDigits: 0 }).format(rule.amount / 100);
const clock = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

export function sentence(rule: Rule, toolTitle: (app: string, tool?: string) => string): ReactNode {
  const B = ({ children }: { children: ReactNode }) => <strong>{children}</strong>;
  switch (rule.kind) {
    case "never":
      return (
        <>
          Never let my AI <B>{toolTitle(rule.app, rule.tool)}</B>.
        </>
      );
    case "ask":
      return (
        <>
          Always ask me before my AI can <B>{toolTitle(rule.app, rule.tool)}</B>.
        </>
      );
    case "ask_over":
      return (
        <>
          Ask me before moving more than <B>{money(rule)}</B>. Less than that is fine.
        </>
      );
    case "budget":
      return (
        <>
          Never move more than <B>{money(rule)}</B> a {rule.per}.
        </>
      );
    case "protect":
      return (
        <>
          Never change anything in <B>{rule.place}</B>.
        </>
      );
    case "people":
      return rule.then === "never" ? (
        <>
          Never contact <B>{rule.who}</B>.
        </>
      ) : (
        <>
          Ask me before contacting <B>{rule.who}</B>.
        </>
      );
    case "trust":
      return (
        <>
          Send to <B>{rule.who}</B> without waiting.
        </>
      );
    case "wait":
      return rule.seconds === 0 ? (
        <>
          Don't hold anything from <B>{appName(rule.app)}</B>.
        </>
      ) : (
        <>
          Hold things from <B>{appName(rule.app)}</B> for <B>{rule.seconds >= 60 ? `${Math.round(rule.seconds / 60)} min` : `${rule.seconds} s`}</B>.
        </>
      );
    case "quiet":
      return (
        <>
          Between <B>{clock(rule.from)}</B> and <B>{clock(rule.to)}</B>, hold everything that would reach other people.
        </>
      );
    case "second_person":
      return (
        <>
          <B>{rule.name}</B> has to approve {rule.about === "money" ? "anything that moves money" : rule.about === "outside" ? "anything other people will see" : "every change"}.
        </>
      );
  }
}

const CHOICES: { kind: Kind; label: string }[] = [
  { kind: "ask", label: "Always ask me first" },
  { kind: "never", label: "Never allow something" },
  { kind: "budget", label: "Set a budget" },
  { kind: "ask_over", label: "Ask above an amount" },
  { kind: "protect", label: "Protect a folder or place" },
  { kind: "people", label: "Be careful with a person" },
  { kind: "trust", label: "Trust a person" },
  { kind: "wait", label: "Change how long things wait" },
  { kind: "quiet", label: "Set quiet hours" },
  { kind: "second_person", label: "Add a second approver" },
];

export function Limits({ approvers = [], invite }: { approvers?: { id: string; name: string }[]; invite?: ReactNode }) {
  const client = useClient();
  const { settings, apps, learned } = useView();
  const [adding, setAdding] = useState<Kind | null>(null);
  const [busy, work] = useWork();
  const toolTitle = (app: string, tool?: string) => {
    const found = apps.find((entry) => entry.app === app)?.tools.find((entry) => entry.name === tool);
    return found ? `${found.title.toLowerCase()} in ${appName(app)}` : `change anything in ${appName(app)}`;
  };
  const save = (rules: Rule[]) => work(() => client.settings({ rules }));
  const add = (form: FormData) => {
    const get = (name: string) => String(form.get(name) ?? "").trim();
    const base = { id: crypto.randomUUID() };
    const [app, tool] = get("what").split("|") as [string, string | undefined];
    const what = { app, ...(tool && { tool }) };
    const amount = { amount: Math.round(Number(get("amount")) * 100), currency: get("currency") };
    const minute = (name: string) => {
      const [h, m] = get(name).split(":").map(Number);
      return h! * 60 + m!;
    };
    const made: Record<Kind, () => Rule> = {
      ask: () => ({ ...base, kind: "ask", ...what }),
      never: () => ({ ...base, kind: "never", ...what }),
      budget: () => ({ ...base, kind: "budget", ...amount, per: get("per") as "day" }),
      ask_over: () => ({ ...base, kind: "ask_over", ...amount }),
      protect: () => ({ ...base, kind: "protect", place: get("place") }),
      people: () => ({ ...base, kind: "people", who: get("who"), then: get("then") as "ask" }),
      trust: () => ({ ...base, kind: "trust", who: get("who") }),
      wait: () => ({ ...base, kind: "wait", app: get("app"), seconds: Math.round(Number(get("minutes")) * 60) }),
      quiet: () => ({ ...base, kind: "quiet", from: minute("from"), to: minute("to"), offset: -new Date().getTimezoneOffset() }),
      second_person: () => ({ ...base, kind: "second_person", about: get("about") as "money", who: get("person"), name: approvers.find((person) => person.id === get("person"))?.name ?? "" }),
    };
    void save([...settings.rules, made[adding!]()]).then((ok) => ok && setAdding(null));
  };

  const toolPicker = (
    <select name="what" className="field w-auto max-w-full" aria-label="What">
      {apps.map((entry) => (
        <optgroup key={entry.app} label={entry.label}>
          <option value={entry.app}>change anything in {entry.label}</option>
          {entry.tools
            .filter((tool) => !tool.readOnly)
            .map((tool) => (
              <option key={tool.name} value={`${entry.app}|${tool.name}`}>
                {tool.title.toLowerCase()}
              </option>
            ))}
        </optgroup>
      ))}
    </select>
  );
  const amountPicker = (
    <>
      <select name="currency" className="field w-auto" aria-label="Currency">
        {["INR", "USD", "EUR", "GBP"].map((entry) => (
          <option key={entry}>{entry}</option>
        ))}
      </select>
      <input name="amount" type="number" min="1" step="0.01" required defaultValue="500" className="field w-32" aria-label="Amount" />
    </>
  );
  const person = <input name="who" required placeholder="name@example.com or @example.com" className="field w-72 max-w-full" aria-label="Person" />;
  const forms: Record<Kind, ReactNode> = {
    ask: <>Always ask me before my AI can {toolPicker}</>,
    never: <>Never let my AI {toolPicker}</>,
    budget: (
      <>
        Never move more than {amountPicker} a{" "}
        <select name="per" className="field w-auto" aria-label="Period">
          <option value="day">day</option>
          <option value="month">month</option>
        </select>
      </>
    ),
    ask_over: <>Ask me before moving more than {amountPicker}</>,
    protect: (
      <>
        Never change anything in <input name="place" required placeholder="taxes/2026 or owner/repo" className="field w-60" aria-label="Place" />
      </>
    ),
    people: (
      <>
        <select name="then" className="field w-auto" aria-label="How careful">
          <option value="ask">Ask me before contacting</option>
          <option value="never">Never contact</option>
        </select>{" "}
        {person}
      </>
    ),
    trust: <>Send without waiting to {person}</>,
    wait: (
      <>
        Hold things from{" "}
        <select name="app" className="field w-auto" aria-label="App">
          {apps.map((entry) => (
            <option key={entry.app} value={entry.app}>
              {entry.label}
            </option>
          ))}
        </select>{" "}
        for <input name="minutes" type="number" min="0" max="1440" step="0.5" defaultValue="5" required className="field w-24" aria-label="Minutes" /> minutes
      </>
    ),
    quiet: (
      <>
        Between <input name="from" type="time" defaultValue="22:00" required className="field w-auto" aria-label="From" /> and <input name="to" type="time" defaultValue="07:00" required className="field w-auto" aria-label="To" />, hold everything that would reach other people
      </>
    ),
    second_person: (
      <>
        <select name="person" className="field w-auto" aria-label="Who">
          {approvers.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.name}
            </option>
          ))}
        </select>{" "}
        has to approve{" "}
        <select name="about" className="field w-auto" aria-label="What">
          <option value="money">anything that moves money</option>
          <option value="outside">anything other people will see</option>
          <option value="everything">every change</option>
        </select>
      </>
    ),
  };

  return (
    <div className="grid gap-10">
      <Section title="Your limits" hint="These always win. Nothing your AI says or learns can get past them.">
        {settings.rules.length ? (
          <ul className="grid gap-2">
            {settings.rules.map((rule) => (
              <li key={rule.id} className="flex items-center gap-3 rounded-2xl bg-sheet py-2 pr-2 pl-4 text-lg">
                <span className="flex-1 wrap-anywhere">{sentence(rule, toolTitle)}</span>
                <Button kind="quiet" aria-label="Remove this limit" disabled={busy} onClick={() => save(settings.rules.filter((entry) => entry.id !== rule.id))}>
                  <Trash size={20} />
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <Empty title="No limits of your own yet">Takeback already asks before anything permanent, and holds anything that would reach other people. Add your own on top.</Empty>
        )}
        {adding ? (
          adding === "second_person" && !approvers.length ? (
            <div className="grid justify-items-start gap-3 rounded-2xl bg-sheet p-4">
              {invite ?? <p>In the demo, open the dinner scene to see a second approver.</p>}
              <Button onClick={() => setAdding(null)}>Back</Button>
            </div>
          ) : (
            <form key={adding} className="grid gap-4 rounded-2xl bg-sheet p-4" action={add}>
              <div className="flex flex-wrap items-center gap-2 text-lg">{forms[adding]}</div>
              <div className="flex gap-2">
                <Button type="submit" kind="main" disabled={busy}>
                  Add limit
                </Button>
                <Button onClick={() => setAdding(null)}>Cancel</Button>
              </div>
            </form>
          )
        ) : (
          <div className="flex flex-wrap gap-2">
            {CHOICES.map(({ kind, label }) => (
              <Button key={kind} small onClick={() => setAdding(kind)}>
                <Plus size={16} weight="bold" />
                {label}
              </Button>
            ))}
          </div>
        )}
      </Section>
      <Section
        title="What it has learned"
        hint="After 13 approvals in a row, Takeback stops asking about that kind of action. One refusal and it starts asking again."
        action={
          <label className="flex items-center gap-3">
            Learn from my answers
            <Switch checked={settings.learn} onChange={(learn) => work(() => client.settings({ learn }))} label="Learn from my answers" />
          </label>
        }
      >
        {learned.length ? (
          <ul className="grid gap-2">
            {learned.map((entry) => (
              <li key={`${entry.tool}${entry.audience}`} className="flex items-center gap-3 rounded-2xl bg-sheet py-2 pr-2 pl-4">
                <span className="flex-1">
                  You approved the last {entry.yes} times to <strong>{toolTitle(entry.tool.split("_")[0]!, entry.tool)}</strong>. It no longer asks.
                </span>
                <Button small disabled={busy} onClick={() => work(() => client.forget(entry.tool, entry.audience))}>
                  Ask again
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-soft">Nothing yet.</p>
        )}
      </Section>
    </div>
  );
}
