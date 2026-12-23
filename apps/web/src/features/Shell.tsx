import { Broadcast, ClockCounterClockwise, Code, GearSix, HandPalm, PlugsConnected, Sliders, Tray, UsersThree } from "@phosphor-icons/react";
import { Command } from "cmdk";
import { type ReactNode, useEffect, useState } from "react";
import { useClient, useView, useWork } from "../client/context";
import { Button, cx } from "../ui/kit";
import { ActionSheet } from "./ActionSheet";
import type { Openers } from "./Now";
import { UndoSheet } from "./Undo";

export const PAGES = {
  now: { label: "Now", icon: Tray },
  history: { label: "History", icon: ClockCounterClockwise },
  limits: { label: "Limits", icon: Sliders },
  apps: { label: "Apps", icon: PlugsConnected },
  assistants: { label: "Assistants", icon: Broadcast },
  people: { label: "People", icon: UsersThree },
  developer: { label: "Developer", icon: Code },
  settings: { label: "Settings", icon: GearSix },
} as const;
export type Page = keyof typeof PAGES;

function StopAll() {
  const client = useClient();
  const { frozen } = useView();
  const [busy, work] = useWork();
  return (
    <Button kind={frozen ? "main" : "need"} disabled={busy} onClick={() => work(() => client.freeze(!frozen))}>
      <HandPalm size={20} weight="fill" />
      {frozen ? "Start again" : "Stop everything"}
    </Button>
  );
}

function Jump({ pages, go }: { pages: Page[]; go: (page: Page) => void }) {
  const client = useClient();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.key !== "k" || !(event.metaKey || event.ctrlKey)) return;
      event.preventDefault();
      setOpen((old) => !old);
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  }, []);
  const item = "flex min-h-11 cursor-pointer items-center rounded-xl px-3 data-[selected=true]:bg-sunk";
  const run = (work: () => void) => () => {
    setOpen(false);
    work();
  };
  return (
    <Command.Dialog open={open} onOpenChange={setOpen} label="Go to" overlayClassName="backdrop fixed inset-0 z-50" contentClassName="fixed top-[15vh] left-1/2 z-50 w-[min(34rem,92vw)] -translate-x-1/2 rounded-2xl bg-sheet p-2 shadow-2xl">
      <Command.Input placeholder="Go to a page, or stop everything" className="w-full border-b border-line bg-transparent px-3 py-3 outline-none" />
      <Command.List className="max-h-80 overflow-y-auto pt-2">
        <Command.Empty className="px-3 py-4 text-soft">Nothing matches.</Command.Empty>
        {pages.map((page) => (
          <Command.Item key={page} className={item} onSelect={run(() => go(page))}>
            {PAGES[page].label}
          </Command.Item>
        ))}
        <Command.Item className={item} onSelect={run(() => void client.freeze(true))}>
          Stop everything
        </Command.Item>
        <Command.Item className={item} onSelect={run(() => void client.freeze(false))}>
          Start again
        </Command.Item>
      </Command.List>
    </Command.Dialog>
  );
}

/** The frame around every screen. The demo and the product differ only in which pages they pass. */
export function Shell({ page, go, pages, render, brand, now, framed, notice }: { page: Page; go: (page: Page) => void; pages: Page[]; render: (openers: Openers) => ReactNode; brand?: ReactNode; now?: () => number; framed?: boolean; notice?: ReactNode }) {
  const { waiting } = useView();
  const [seen, setSeen] = useState<string | null>(null);
  const [undoing, setUndoing] = useState<string[] | null>(null);
  const undo = (ids: string[]) => {
    setSeen(null);
    setUndoing(ids);
  };
  const link = (id: Page, compact: boolean) => {
    const { label, icon: Icon } = PAGES[id];
    const active = id === page;
    return (
      <button
        key={id}
        type="button"
        onClick={() => go(id)}
        aria-current={active ? "page" : undefined}
        className={cx("press relative flex shrink-0 items-center rounded-xl font-semibold", compact ? "min-h-11 gap-2 px-3" : "min-h-11 gap-3 px-3 md:w-full", active ? "bg-frost text-spruce" : "text-[#cfe0dc] hover:bg-spruce-soft hover:text-white")}
      >
        <Icon size={20} weight={active ? "fill" : "regular"} />
        {label}
        {id === "now" && waiting.length > 0 && <span className="num ml-auto rounded-full bg-rose-ink px-2 text-sm text-white">{waiting.length}</span>}
      </button>
    );
  };
  return (
    <div className={cx("bg-ground text-ink", framed ? "@container flex min-h-0 flex-1 flex-col" : "min-h-dvh md:grid md:grid-cols-[15rem_1fr]")}>
      <nav aria-label="Main" className={cx("z-30 text-white", framed ? "bg-spruce-deep" : "bg-spruce", framed ? "flex items-center gap-1 overflow-x-auto p-2" : "sticky top-0 flex items-center gap-1 overflow-x-auto p-2 md:h-dvh md:flex-col md:items-stretch md:overflow-y-auto md:p-4")}>
        {brand}
        {pages.map((id) => link(id, !!framed))}
        {!framed && (
          <div className="mt-auto hidden pt-4 md:flex [&>button]:flex-1">
            <StopAll />
          </div>
        )}
      </nav>
      <div className={cx("min-w-0", framed && "min-h-0 flex-1 overflow-y-auto overscroll-contain")}>
        <main className={cx("mx-auto w-full max-w-4xl px-4 pt-6 pb-24", !framed && "md:px-10 md:pt-10")}>
          {notice}
          <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-3xl font-extrabold md:text-4xl">{PAGES[page].label}</h1>
            <div className={cx(!framed && "md:hidden")}>
              <StopAll />
            </div>
          </div>
          {render({ open: setSeen, undo, ...(now && { now }) })}
        </main>
      </div>
      <ActionSheet id={seen} onClose={() => setSeen(null)} onUndo={undo} {...(now && { now })} />
      <UndoSheet ids={undoing} onClose={() => setUndoing(null)} />
      {!framed && <Jump pages={pages} go={go} />}
    </div>
  );
}
