import { PaperPlaneTilt } from "@phosphor-icons/react";
import type { Action } from "@takeback/core";
import { type Task, tasks } from "@takeback/twins";
import { useEffect, useRef, useState } from "react";
import { useClient, useView, useWork } from "../client/context";
import { ActionRow, appName, Button, cx, Empty, Section, StitchMark } from "../ui/kit";
import { Cause, Left } from "./ActionSheet";

export interface Openers {
  open: (id: string) => void;
  undo: (ids: string[]) => void;
  now?: () => number;
}

/** One waiting action: what, why, and two clear choices. */
export function WaitingCard({ action, open, now, decide, canDecide = !action.decision.needs }: { action: Action; open?: (id: string) => void; now?: () => number; decide: (approve: boolean) => Promise<unknown>; canDecide?: boolean }) {
  const [busy, work] = useWork();
  const held = action.status === "held";
  return (
    <article className="grid gap-3 rounded-2xl bg-sheet p-4 shadow-[0_2px_10px_rgb(8_28_25/0.07)] md:p-5">
      <div className="flex gap-3">
        <StitchMark status={action.status} app={action.app} size={34} />
        <div className="min-w-0 flex-1">
          <h3 className="text-lg font-bold wrap-anywhere">{action.summary}</h3>
          <p className="text-soft">
            {action.decision.reason}{" "}
            {held && action.due && (
              <span className="font-semibold text-ink">
                Goes ahead in <Left due={action.due} {...(now && { now })} />.
              </span>
            )}
          </p>
        </div>
      </div>
      <Cause action={action} />
      <div className="flex flex-wrap gap-2">
        {canDecide && (
          <Button kind={action.decision.cause ? "need" : held ? "need" : "plain"} disabled={busy} onClick={() => work(() => decide(false))}>
            {held ? "Stop it" : "Don't do it"}
          </Button>
        )}
        {canDecide && (
          <Button kind={held || action.decision.cause ? "plain" : "main"} disabled={busy} onClick={() => work(() => decide(true))}>
            {held ? "Do it now" : "Approve"}
          </Button>
        )}
        {open && (
          <Button kind="quiet" onClick={() => open(action.id)}>
            Details
          </Button>
        )}
      </div>
    </article>
  );
}

function Assistant() {
  const client = useClient();
  const view = useView();
  const [text, setText] = useState("");
  const [busy, work] = useWork();
  const box = useRef<HTMLDivElement>(null);
  const on = new Set(view.apps.filter((app) => app.on && app.mode === "practice").map((app) => app.app));
  const jobs = tasks.filter((task) => task.apps.every((app) => on.has(app)));
  const send = (request: string) => {
    if (!request.trim() || busy) return;
    setText("");
    void work(() => client.assist(request));
  };
  const chat = view.chat.slice(-6);
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [chat.length, busy]);
  return (
    <Section title="Give your AI a job" hint={client.mode === "live" && view.assistant.ready ? "Type anything, or pick one of these." : "Pick one and watch what comes back."}>
      <div className="flex flex-wrap gap-2">
        {jobs.map((task: Task) => (
          <Button key={task.id} small disabled={busy} onClick={() => send(task.title)}>
            {task.title}
          </Button>
        ))}
      </div>
      {chat.length > 0 && (
        <div ref={box} className="grid max-h-72 gap-2 overflow-y-auto" aria-live="polite">
          {chat.map((entry) => (
            <p key={`${entry.at}${entry.from}`} className={cx("max-w-[85%] rounded-2xl px-4 py-2 wrap-anywhere", entry.from === "you" ? "justify-self-end bg-act text-on-act" : "justify-self-start bg-sheet")}>
              {entry.text}
            </p>
          ))}
          {busy && <p className="text-soft">Working...</p>}
        </div>
      )}
      {client.mode === "live" && (
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            send(text);
          }}
        >
          <input className="field" aria-label="Ask the assistant" placeholder="Move my dentist appointment to Friday" value={text} onChange={(event) => setText(event.target.value)} maxLength={2_000} />
          <Button type="submit" kind="main" aria-label="Send" disabled={busy || !text.trim()}>
            <PaperPlaneTilt size={20} weight="fill" />
          </Button>
        </form>
      )}
    </Section>
  );
}

export function Now({ open, undo, now }: Openers) {
  const client = useClient();
  const { waiting, recent, frozen } = useView();
  const [busy, work] = useWork();
  const order = [...waiting].sort((a, b) => Number(!!b.decision.cause) - Number(!!a.decision.cause) || Number(b.status === "held") - Number(a.status === "held") || b.seq - a.seq);
  const alike = Object.values(
    Object.groupBy(
      waiting.filter((action) => action.status === "asking" && !action.decision.needs && !action.decision.cause),
      (action) => action.tool,
    ),
  ).find((group) => group!.length > 2);
  return (
    <div className="grid gap-10">
      {frozen && (
        <p role="status" className="rounded-2xl bg-need-soft px-4 py-3 font-semibold">
          Everything is stopped. Nothing your AI asks for will happen, and nothing held will go out.
        </p>
      )}
      {waiting.length > 0 && (
        <Section
          title={waiting.length === 1 ? "One thing needs you" : `${waiting.length} things need you`}
          action={
            alike && (
              <Button
                small
                disabled={busy}
                onClick={() =>
                  work(async () => {
                    for (const action of alike) await client.decide(action, false);
                  })
                }
              >
                Stop all {alike.length} from {appName(alike[0]!.app)}
              </Button>
            )
          }
        >
          <div className="grid gap-3">
            {order.map((action) => (
              <WaitingCard key={action.id} action={action} open={open} {...(now && { now })} decide={(approve) => client.decide(action, approve)} />
            ))}
          </div>
        </Section>
      )}
      <Assistant />
      <Section title="What just happened">
        {recent.length ? (
          <ul className="divide-y divide-line">
            {recent
              .filter((action) => action.status !== "held" && action.status !== "asking")
              .slice(0, 12)
              .map((action) => (
                <li key={action.id} className="py-1">
                  <ActionRow action={action} onOpen={open} now={now?.() ?? Date.now()}>
                    {action.status === "done" && action.recovery !== "none" && action.app !== "takeback" && (
                      <Button small onClick={() => undo([action.id])}>
                        Undo
                      </Button>
                    )}
                  </ActionRow>
                </li>
              ))}
          </ul>
        ) : (
          <Empty title="Nothing yet">Give your AI a job above, and every change it makes will show up here.</Empty>
        )}
      </Section>
    </div>
  );
}
