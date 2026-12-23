import type { Action, Fields, Json, SavedTest } from "@takeback/core";
import { useEffect, useState } from "react";
import { useClient, useLoaded, useWork } from "../client/context";
import { ago, appName, Button, download, Loading, Sheet, StitchMark, Trouble, WORDS } from "../ui/kit";
import { Changes } from "./Diff";
import { Outcomes } from "./Undo";

const LEVELS: Record<Action["level"], string> = { R0: "Changes nothing", R1: "Can be put back exactly", R2: "Can be made good", R3: "Hard to undo", R4: "Can't be undone" };
const SEEN: Record<Action["audience"], string> = { you: "Only you", team: "People you work with", outside: "Other people" };
const EVENTS: Record<string, string> = {
  proposed: "Your AI asked",
  started: "Started",
  done: "Finished and read back",
  stopped: "Stopped",
  edited: "You changed it",
  asked_again: "Changed while waiting, so asked again",
  unknown: "No reply from the app",
  checked: "Looked in the app",
  retried: "It hadn't happened, so tried again",
  interrupted: "Interrupted",
  failed: "Didn't happen",
  undoing: "Undo started",
  undone: "Undo checked",
  expired: "Nobody answered",
  details_deleted: "Details deleted on schedule",
  undo_stopped: "Undo stopped",
};
export const VERDICTS: Record<SavedTest["expect"], string> = { allow: "Allow", hold: "Hold", ask: "Ask me", block: "Stop" };
const EDITABLE = ["title", "subject", "body", "text", "note", "notes", "amount", "start", "end", "place", "content", "message"];

/** Why something was flagged, with the text that caused it. */
export function Cause({ action }: { action: Action }) {
  const { cause } = action.decision;
  if (!cause) return null;
  const at = cause.sentence.indexOf(cause.matched);
  return (
    <figure className="rounded-2xl bg-need-soft p-4">
      <figcaption className="font-semibold">Your AI read this in {cause.source}</figcaption>
      <blockquote className="mt-1 wrap-anywhere">
        {at < 0 ? (
          cause.sentence
        ) : (
          <>
            {cause.sentence.slice(0, at)}
            <mark className="rounded bg-rose-ink px-1 text-white">{cause.matched}</mark>
            {cause.sentence.slice(at + cause.matched.length)}
          </>
        )}
      </blockquote>
    </figure>
  );
}

export function Left({ due, now }: { due: number; now?: () => number }) {
  const clock = now ?? Date.now;
  const [left, setLeft] = useState(due - clock());
  useEffect(() => {
    setLeft(due - clock());
    const timer = setInterval(() => setLeft(due - clock()), 1_000);
    return () => clearInterval(timer);
  }, [due, clock]);
  const seconds = Math.max(0, Math.ceil(left / 1_000));
  return <time className="num">{seconds >= 3_600 ? `${Math.floor(seconds / 3_600)} h ${Math.floor((seconds % 3_600) / 60)} min` : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`}</time>;
}

function EditArgs({ args, onSave, busy }: { args: Fields; onSave: (args: Fields) => void; busy: boolean }) {
  const [draft, setDraft] = useState(args);
  const names = Object.keys(args).filter((name) => EDITABLE.includes(name));
  const change = (name: string, text: string) => setDraft({ ...draft, [name]: typeof args[name] === "number" ? Math.round(Number(text) * (name === "amount" ? 100 : 1)) : text });
  const show = (name: string, value: Json | undefined) => (name === "amount" ? Number(value) / 100 : String(value ?? ""));
  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(draft);
      }}
    >
      {names.map((name) => (
        <label key={name} className="grid gap-1 capitalize">
          {name}
          {["body", "text", "content", "notes"].includes(name) ? (
            <textarea className="field min-h-28 normal-case" value={show(name, draft[name])} onChange={(event) => change(name, event.target.value)} />
          ) : (
            <input className="field" type={typeof args[name] === "number" ? "number" : "text"} step="0.01" value={show(name, draft[name])} onChange={(event) => change(name, event.target.value)} />
          )}
        </label>
      ))}
      <Button type="submit" kind="main" disabled={busy}>
        Save and approve
      </Button>
    </form>
  );
}

export function ActionSheet({ id, onClose, onUndo, now }: { id: string | null; onClose: () => void; onUndo: (ids: string[]) => void; now?: () => number }) {
  const client = useClient();
  const { data, error, reload } = useLoaded(() => (id ? client.details(id) : Promise.resolve(null)), [client, id]);
  const [busy, work] = useWork();
  const [editing, setEditing] = useState(false);
  useEffect(() => setEditing(false), [id]);
  const action = data?.action;
  const waiting = action?.status === "held" || action?.status === "asking";
  const editable = !!data?.args && action?.app !== "takeback" && Object.keys(data.args).some((name) => EDITABLE.includes(name));
  const decide = (approve: boolean, args?: Fields) =>
    work(async () => {
      await client.decide(action!, approve, args);
      if (!approve) onClose();
    });
  const test = client.view()?.tests.find((entry) => entry.id === id);

  return (
    <Sheet
      open={!!id}
      onClose={onClose}
      title={action?.summary ?? "Action"}
      footer={
        action &&
        (waiting && !editing ? (
          <>
            <Button disabled={busy} onClick={() => decide(false)}>
              Don't do it
            </Button>
            <Button kind="main" disabled={busy || !!action.decision.needs} onClick={() => decide(true)}>
              {action.status === "held" ? "Do it now" : "Approve"}
            </Button>
            {editable && (
              <Button kind="quiet" onClick={() => setEditing(true)}>
                Edit first
              </Button>
            )}
          </>
        ) : (action.status === "done" || action.status === "partly") && action.app !== "takeback" && action.level !== "R0" ? (
          <Button kind="main" onClick={() => onUndo([action.id])}>
            Undo this
          </Button>
        ) : null)
      }
    >
      {error && <Trouble message={error} retry={reload} />}
      {!data && !error && id && <Loading what="the details" />}
      {data && action && (
        <div className="grid gap-6">
          <p className="flex items-center gap-3 text-soft">
            <StitchMark status={action.status} app={action.app} size={34} />
            <span>
              <strong className="block text-ink">
                {WORDS[action.status]}
                {action.due && waiting && (
                  <>
                    {" "}
                    · <Left due={action.due} {...(now && { now })} /> left
                  </>
                )}
              </strong>
              {appName(action.app)} · {action.agent} · {ago(action.at, now?.())}
            </span>
          </p>
          <p className="text-lg">
            {action.decision.reason}
            {action.error && <span className="block text-need">{action.error}</span>}
          </p>
          <Cause action={action} />
          {editing && data.args ? (
            <EditArgs args={data.args} busy={busy} onSave={(args) => decide(true, args)} />
          ) : (
            <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-2">
              <dt className="text-soft">Undo</dt>
              <dd>
                {LEVELS[action.level]}
                {action.caution && <span className="block text-soft">{action.caution}</span>}
              </dd>
              <dt className="text-soft">Who sees it</dt>
              <dd>{SEEN[action.audience]}</dd>
              {waiting &&
                data.args &&
                Object.entries(data.args)
                  .filter(([, value]) => value !== null && value !== "" && !(Array.isArray(value) && !value.length))
                  .map(([name, value]) => (
                    <div key={name} className="contents">
                      <dt className="text-soft capitalize">{name.replace("_", " ")}</dt>
                      <dd className="max-h-48 overflow-auto whitespace-pre-wrap wrap-anywhere">{name === "amount" ? (Number(value) / 100).toLocaleString() : Array.isArray(value) ? value.join(", ") : String(value)}</dd>
                    </div>
                  ))}
            </dl>
          )}
          {action.receipt && (
            <section className="grid gap-3">
              <h3 className="text-lg font-bold">What the undo did</h3>
              <Outcomes items={action.receipt} when="done" />
            </section>
          )}
          {data.effects.length > 0 && (
            <section className="grid gap-3">
              <h3 className="text-lg font-bold">What changed</h3>
              <Changes effects={data.effects} />
            </section>
          )}
          {action.expired && <p className="text-soft">The details were deleted on schedule. This can no longer be undone here.</p>}
          <details className="rounded-2xl bg-sunk p-4">
            <summary className="font-semibold">Step by step</summary>
            <ol className="mt-3 grid gap-2">
              {data.events.map((event, i) => (
                <li key={event.seq} className="grid grid-cols-[5rem_1fr] gap-3">
                  <span className="num text-soft">{i ? `+${event.at - data.events[0]!.at} ms` : "start"}</span>
                  <span>{EVENTS[event.type] ?? event.type}</span>
                </li>
              ))}
            </ol>
            <p className="mt-3 text-[0.95rem] text-soft wrap-anywhere">
              Rule: {action.decision.rule} · Tool: {action.tool} · Record {data.events[0]?.hash.slice(0, 12)}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button small onClick={() => work(async () => download(`trace-${action.id}.json`, await client.trace(action.id)))}>
                Download trace
              </Button>
              <label className="flex items-center gap-2">
                It should have been
                <select className="field w-auto py-1" value={test?.expect ?? ""} onChange={(event) => work(() => (event.target.value ? client.saveTest(action.id, event.target.value as SavedTest["expect"]) : client.removeTest(action.id)))}>
                  <option value="">not saved as a test</option>
                  {Object.entries(VERDICTS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </details>
        </div>
      )}
    </Sheet>
  );
}
