import { MagnifyingGlass } from "@phosphor-icons/react";
import type { Action } from "@takeback/core";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { useMemo, useRef, useState } from "react";
import { useClient, useView, useWork } from "../client/context";
import { HistoryFabric } from "../fabric/History";
import { ActionRow, appName, Button, Empty } from "../ui/kit";
import type { Openers } from "./Now";

const ASKS = ["What did my AI do today?", "What was deleted?", "What was stopped, and why?"];
const undoable = (action: Action) => (action.status === "done" || action.status === "partly") && action.recovery !== "none" && action.app !== "takeback";

export function History({ open, undo, now }: Openers) {
  const client = useClient();
  const view = useView();
  const [question, setQuestion] = useState("");
  const [found, setFound] = useState<{ text: string; actions: Action[] } | null>(null);
  const [older, setOlder] = useState<Action[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [chosen, setChosen] = useState<string | null>(null);
  const [app, setApp] = useState("");
  const [busy, work] = useWork();
  const all = useMemo(() => [...view.recent, ...older.filter((action) => !view.recent.some((entry) => entry.id === action.id))], [view.recent, older]);
  // Answers keep the live version of each action, so an undo shows here too.
  const list = (found ? found.actions.map((action) => all.find((entry) => entry.id === action.id) ?? action) : all).filter((action) => !app || action.app === app);
  const holder = useRef<HTMLDivElement>(null);
  const rows = useWindowVirtualizer({ count: list.length, estimateSize: () => 69, overscan: 8, scrollMargin: holder.current?.offsetTop ?? 0 });
  const ask = (text: string) => {
    setQuestion(text);
    if (text.trim()) void work(async () => setFound(await client.ask(text)));
  };
  const toggle = (id: string) => setPicked((old) => (old.has(id) ? new Set([...old].filter((entry) => entry !== id)) : new Set([...old, id])));
  const ready = list.filter(undoable);
  const chosenIds = [...picked].filter((id) => all.some((action) => action.id === id && undoable(action)));
  const apps = [...new Set(all.map((action) => action.app))];

  return (
    <div className="grid gap-6">
      <form
        className="grid gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          ask(question);
        }}
      >
        <div className="relative">
          <MagnifyingGlass size={20} className="absolute top-3 left-3 text-soft" />
          <input
            className="field pl-10"
            aria-label="Ask about your history"
            placeholder="What did my AI do yesterday, and why?"
            value={question}
            onChange={(event) => {
              setQuestion(event.target.value);
              if (!event.target.value) setFound(null);
            }}
          />
        </div>
        <div className="flex flex-wrap gap-2">
          {ASKS.map((text) => (
            <Button key={text} small onClick={() => ask(text)}>
              {text}
            </Button>
          ))}
        </div>
        {found && (
          <p className="flex flex-wrap items-center gap-3 rounded-2xl bg-sheet px-4 py-3 text-lg" aria-live="polite">
            <span className="flex-1">{found.text}</span>
            <Button
              small
              kind="quiet"
              onClick={() => {
                setFound(null);
                setQuestion("");
              }}
            >
              Show everything
            </Button>
          </p>
        )}
      </form>
      {all.length > 0 && (
        <HistoryFabric
          actions={list}
          chosen={chosen}
          onChoose={(id) => {
            setChosen(id);
            open(id);
          }}
          rows={Math.min(7, Math.max(3, Math.ceil(list.length / 30) + 1))}
        />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <select className="field w-auto" aria-label="App" value={app} onChange={(event) => setApp(event.target.value)}>
          <option value="">All apps</option>
          {apps.map((entry) => (
            <option key={entry} value={entry}>
              {appName(entry)}
            </option>
          ))}
        </select>
        {ready.length > 0 && <Button onClick={() => setPicked(chosenIds.length ? new Set() : new Set(ready.slice(0, 500).map((action) => action.id)))}>{chosenIds.length ? "Clear selection" : `Select all ${ready.length}`}</Button>}
        {chosenIds.length > 0 && (
          <Button kind="main" onClick={() => undo(chosenIds)}>
            Undo {chosenIds.length} selected
          </Button>
        )}
      </div>
      {list.length ? (
        <div ref={holder} role="list" className="relative" style={{ height: rows.getTotalSize() }}>
          {rows.getVirtualItems().map((row) => {
            const action = list[row.index]!;
            return (
              <div key={action.id} role="listitem" onMouseEnter={() => setChosen(action.id)} onMouseLeave={() => setChosen(null)} className="absolute inset-x-0 flex h-[69px] items-center gap-3 border-b border-line" style={{ transform: `translateY(${row.start - rows.options.scrollMargin}px)` }}>
                <input type="checkbox" className="size-5 shrink-0" aria-label={`Select ${action.summary}`} disabled={!undoable(action)} checked={picked.has(action.id) && undoable(action)} onChange={() => toggle(action.id)} />
                <div className="min-w-0 flex-1">
                  <ActionRow action={action} onOpen={open} now={now?.() ?? Date.now()}>
                    {undoable(action) && (
                      <Button small onClick={() => undo([action.id])}>
                        Undo
                      </Button>
                    )}
                  </ActionRow>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <Empty title={found || app ? "No matches" : "No history yet"}>{found || app ? "Try other words, or show everything." : "Changes your AI makes will be listed here."}</Empty>
      )}
      {!found && client.mode === "live" && all.length >= 100 && all.length < view.total && (
        <Button
          disabled={busy}
          onClick={() =>
            work(async () => {
              const more = await client.list({ before: all.at(-1)!.seq });
              setOlder([...older, ...more.filter((action) => action.level !== "R0")]);
            })
          }
        >
          Show older
        </Button>
      )}
    </div>
  );
}
