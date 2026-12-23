import type { Rule } from "@takeback/core";
import { useMemo, useState } from "react";
import { useClient, useLoaded, useView, useWork } from "../client/context";
import type { ReplayRow } from "../client/types";
import { ago, Button, cx, Empty, Section, WORDS } from "../ui/kit";
import { VERDICTS } from "./ActionSheet";

const TRY: { label: string; rules: Rule[] }[] = [
  { label: "No limits at all", rules: [] },
  { label: "Ask about every change", rules: ["calendar", "mail", "files", "github", "chat", "slack", "pay", "paypal", "food"].map((app) => ({ id: app, kind: "ask" as const, app })) },
  { label: "Stop anything over 500", rules: [{ id: "b", kind: "budget", amount: 50_000, currency: "INR", per: "day" }] },
];

export function Developer({ open }: { open: (id: string) => void }) {
  const client = useClient();
  const view = useView();
  const [run, setRun] = useState("");
  const [rows, setRows] = useState<ReplayRow[] | null>(null);
  const [busy, work] = useWork();
  const { data: all } = useLoaded(() => client.list({ limit: 200 }), [client]);
  const runs = useMemo(() => {
    const groups = new Map<string, { at: number; agent: string; n: number }>();
    for (const action of all ?? []) groups.set(action.run, { at: action.at, agent: action.agent, n: (groups.get(action.run)?.n ?? 0) + 1 });
    return [...groups];
  }, [all]);
  const chosen = run || runs[0]?.[0] || "";
  const count = (states: string[]) => (all ?? []).filter((action) => states.includes(action.status)).length;
  const finished = (all ?? [])
    .filter((action) => action.endedAt && action.startedAt)
    .map((action) => action.endedAt! - action.startedAt!)
    .sort((a, b) => a - b);
  const facts: [string, string][] = [
    ["Finished", `${count(["done", "undone", "partly"])}`],
    ["Undone", `${count(["undone"])}`],
    ["Stopped", `${count(["blocked", "stopped"])}`],
    ["Unconfirmed", `${count(["unknown"])}`],
    ["Middle run time", finished.length ? `${finished[Math.floor(finished.length / 2)]} ms` : "none yet"],
    ["Record", view.intact ? "Whole" : "Broken"],
  ];
  return (
    <div className="grid gap-10">
      <Section title="Health" hint="The last 200 calls, reads included.">
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
          {facts.map(([label, value]) => (
            <div key={label} className="border-t border-line pt-2">
              <dt className="text-soft">{label}</dt>
              <dd className={cx("num text-xl font-bold", value === "Broken" && "text-need")}>{value}</dd>
            </div>
          ))}
        </dl>
      </Section>
      <Section title="Replay a session" hint="Run a past session against different limits. Nothing is sent to any app.">
        {runs.length ? (
          <>
            <div className="flex flex-wrap gap-2">
              <select
                className="field w-auto max-w-full"
                aria-label="Session"
                value={chosen}
                onChange={(event) => {
                  setRun(event.target.value);
                  setRows(null);
                }}
              >
                {runs.map(([id, info]) => (
                  <option key={id} value={id}>
                    {info.agent}, {ago(info.at)} ({info.n} calls)
                  </option>
                ))}
              </select>
              {[{ label: "My limits now", rules: view.settings.rules }, ...TRY].map(({ label, rules }) => (
                <Button key={label} disabled={busy} onClick={() => work(async () => setRows(await client.replay(chosen, rules)))}>
                  {label}
                </Button>
              ))}
            </div>
            {rows && (
              <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Replay results" aria-live="polite">
                <p className="mb-2 font-semibold">
                  {rows.filter((row) => row.changed).length} of {rows.length} would be decided differently.
                </p>
                <table className="w-full min-w-[34rem] text-left">
                  <thead>
                    <tr className="text-soft">
                      <th className="py-2 font-normal">Call</th>
                      <th className="font-normal">Then</th>
                      <th className="font-normal">With these limits</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.slice(0, 60).map((row) => (
                      <tr key={row.id} className="border-t border-line">
                        <td className="py-2 pr-4">
                          <button type="button" className="text-left hover:underline" onClick={() => open(row.id)}>
                            {row.summary}
                          </button>
                        </td>
                        <td>{VERDICTS[row.was as "ask"]}</td>
                        <td className={cx(row.changed && "font-bold")} title={row.reason}>
                          {VERDICTS[row.now as "ask"]}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ) : (
          <Empty title="No sessions yet">Give your AI a job first.</Empty>
        )}
      </Section>
      <Section title="Saved tests" hint="Open any action, then Step by step, and say what should have happened. It is checked against your limits from then on.">
        {view.tests.length ? (
          <ul className="divide-y divide-line">
            {view.tests.map((test) => (
              <li key={test.id} className="flex items-center gap-3 py-2">
                <span className={cx("w-14 shrink-0 font-bold", test.pass ? "text-good" : "text-need")}>{test.pass ? "Pass" : "Fail"}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{test.name}</span>
                  <span className="text-soft">
                    Should be {VERDICTS[test.expect].toLowerCase()}
                    {!test.pass && `, but is ${VERDICTS[test.got as "ask"].toLowerCase()}`}
                  </span>
                </span>
                <Button small onClick={() => work(() => client.removeTest(test.id))}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-soft">No saved tests.</p>
        )}
      </Section>
      <Section title="Latest calls">
        <ul className="divide-y divide-line">
          {(all ?? []).slice(0, 15).map((action) => (
            <li key={action.id}>
              <button type="button" onClick={() => open(action.id)} className="flex w-full gap-3 py-2 text-left hover:underline">
                <code className="min-w-0 flex-1 truncate text-[0.95rem]">{action.tool}</code>
                <span className="text-soft">{action.decision.rule}</span>
                <span>{WORDS[action.status]}</span>
              </button>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}
