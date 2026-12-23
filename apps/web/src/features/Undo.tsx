import { ArrowUUpLeft, CheckCircle, CopySimple, HandPalm, MinusCircle, Question, XCircle } from "@phosphor-icons/react";
import type { Action, ItemReceipt, Outcome, UndoPlan } from "@takeback/core";
import { useEffect, useState } from "react";
import { useClient, useWork } from "../client/context";
import { Button, Loading, Sheet, Switch, Trouble } from "../ui/kit";

const MEANING: Record<Outcome, { plan: string; done: string; icon: typeof CheckCircle; good: boolean }> = {
  restored: { plan: "Goes back exactly", done: "Restored", icon: CheckCircle, good: true },
  copy: { plan: "Comes back as a copy", done: "Restored as a copy", icon: CopySimple, good: true },
  compensated: { plan: "Made good another way", done: "Made good", icon: ArrowUUpLeft, good: true },
  already: { plan: "Nothing to do", done: "Already as it was", icon: MinusCircle, good: true },
  kept_yours: { plan: "Keeps your version", done: "Kept your version", icon: HandPalm, good: false },
  kept_later: { plan: "Stays, a later action uses it", done: "Kept, a later action uses it", icon: MinusCircle, good: false },
  impossible: { plan: "Can't be undone", done: "Couldn't be undone", icon: XCircle, good: false },
  unverified: { plan: "Can't be confirmed", done: "Not confirmed", icon: Question, good: false },
};

export function Outcomes({ items, when }: { items: ItemReceipt[]; when: "plan" | "done" }) {
  const groups = Object.entries(Object.groupBy(items, (item) => item.outcome)) as [Outcome, ItemReceipt[]][];
  return (
    <div className="grid gap-5">
      {groups.map(([outcome, group]) => {
        const { icon: Icon, good, ...words } = MEANING[outcome];
        const note = new Set(group.map((item) => item.note)).size === 1 ? group[0]!.note : null;
        return (
          <div key={outcome}>
            <p className="flex items-center gap-2 font-semibold">
              <Icon size={22} weight="fill" className={good ? "text-good" : "text-need"} />
              {words[when]} <span className="num text-soft">{group.length}</span>
            </p>
            {note && <p className="ml-[30px] text-soft">{note}</p>}
            <ul className="mt-1 ml-[30px] max-h-56 overflow-y-auto">
              {group.map((item) => (
                <li key={`${item.actionId}-${item.ref.id}`} className="wrap-anywhere">
                  {item.name}
                  {!note && <span className="text-soft"> · {item.note}</span>}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

export const tally = (receipt: ItemReceipt[]) => {
  const good = receipt.filter((item) => MEANING[item.outcome].good).length;
  return good === receipt.length ? `All ${good === 1 ? "of it" : good} restored` : `${good} of ${receipt.length} restored`;
};

/** Shows exactly what an undo will do, runs it, then shows what was checked. */
export function UndoSheet({ ids, onClose }: { ids: string[] | null; onClose: () => void }) {
  const client = useClient();
  const [plan, setPlan] = useState<UndoPlan | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [together, setTogether] = useState(false);
  const [done, setDone] = useState<Action[] | null>(null);
  const [turn, setTurn] = useState(0);
  const [busy, work] = useWork();
  const key = ids?.join();

  useEffect(() => {
    setDone(null);
    setTogether(false);
  }, [key]);
  useEffect(() => {
    if (!ids?.length) return;
    let current = true;
    setProblem(null);
    setPlan(null);
    client.plan(ids, together).then(
      (next) => current && setPlan(next),
      (error: Error) => current && setProblem(error.message),
    );
    return () => void (current = false);
    // `key` stands for the list of ids.
  }, [client, key, together, turn]);

  const receipt = done?.flatMap((action) => action.receipt ?? []);
  const useful = plan?.items.some((item) => !["impossible", "already", "kept_yours", "kept_later"].includes(item.outcome));
  const run = () =>
    work(async () => {
      try {
        setDone(await client.undo(ids!, plan!, together));
      } catch (error) {
        setTurn((n) => n + 1);
        throw error;
      }
    });
  return (
    <Sheet
      open={!!ids?.length}
      onClose={onClose}
      title={receipt ? tally(receipt) : `Undo ${plan && plan.actions.length > 1 ? `${plan.actions.length} actions` : "this"}?`}
      footer={
        receipt ? (
          <Button kind="main" onClick={onClose}>
            Close
          </Button>
        ) : (
          plan && (
            <>
              <Button onClick={onClose}>Cancel</Button>
              <Button kind="main" disabled={busy || !useful} onClick={run}>
                {busy ? "Undoing and checking..." : useful ? "Undo" : "Nothing can be undone"}
              </Button>
            </>
          )
        )
      }
    >
      {problem && <Trouble message={problem} />}
      {!problem && !plan && !receipt && <Loading what="the plan" />}
      {receipt ? (
        <div className="grid gap-5" aria-live="polite">
          <p className="text-soft">Each item was read again from the app after the change.</p>
          <Outcomes items={receipt} when="done" />
        </div>
      ) : (
        plan && (
          <div className="grid gap-6">
            <Outcomes items={plan.items} when="plan" />
            {(plan.dependents.length > 0 || together) && (
              <div className="rounded-2xl bg-sunk p-4">
                <div className="flex items-center gap-4">
                  <p className="flex-1 font-semibold">{together ? "Including what builds on this" : `${plan.dependents.length} later ${plan.dependents.length === 1 ? "action builds" : "actions build"} on this`}</p>
                  <Switch checked={together} onChange={setTogether} label="Also undo what builds on this" />
                </div>
                <ul className="mt-2 grid gap-1">
                  {plan.dependents.map((action) => (
                    <li key={action.id}>
                      {action.summary} <span className="text-soft">· {action.why}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {plan.cautions.length > 0 && (
              <ul className="grid list-disc gap-1 pl-5 text-soft">
                {plan.cautions.map((caution) => (
                  <li key={caution}>{caution}</li>
                ))}
              </ul>
            )}
          </div>
        )
      )}
    </Sheet>
  );
}
