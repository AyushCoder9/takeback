import type { Fields } from "@takeback/core";
import type { WorldData } from "@takeback/twins";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { PracticeRef } from "../client/types";
import { WOOL, woolOf } from "../fabric/yarn";
import { cx, Empty } from "../ui/kit";

type Items = WorldData["items"];
type Edit = (ref: PracticeRef, change: Fields) => void;
const TABS = [
  ["calendar", "Calendar"],
  ["mail", "Mail"],
  ["files", "Files"],
  ["github", "Code"],
  ["chat", "Chat"],
  ["pay", "Payments"],
  ["food", "Food"],
] as const;
export type Tab = (typeof TABS)[number][0];

/** Text you can change by hand, saved when you leave the box. */
function Own({ value, onSave, long, label }: { value: string; onSave: (text: string) => void; long?: boolean; label: string }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const shared = { "aria-label": label, value: text, onBlur: () => text !== value && onSave(text), className: "w-full rounded-lg border border-transparent bg-transparent px-2 py-1 hover:border-line focus:border-line focus:bg-sheet" };
  return long ? (
    <textarea {...shared} rows={Math.min(12, text.split("\n").length + 1)} className={`${shared.className} font-mono text-sm`} onChange={(event) => setText(event.target.value)} />
  ) : (
    <input {...shared} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} />
  );
}

/** Marks things that just appeared, so an undo is easy to see. */
function useFresh(ids: string[]) {
  const old = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const key = ids.join("|");
  useEffect(() => {
    const now = new Set(key.split("|"));
    const added = old.current && !old.current.has("") ? [...now].filter((id) => !old.current!.has(id)) : [];
    old.current = now;
    if (!added.length) return;
    setFresh(new Set(added));
    const timer = setTimeout(() => setFresh(new Set()), 2_500);
    return () => clearTimeout(timer);
  }, [key]);
  return fresh;
}
const glow = (on: boolean) => on && "outline-3 outline-rose outline-offset-1";
const s = (value: unknown) => String(value ?? "");

function Calendar({ items, edit }: { items: Items; edit: Edit }) {
  const events = Object.entries(items["calendar/event"] ?? {});
  const fresh = useFresh(events.map(([id]) => id));
  const [chosen, setChosen] = useState<string | null>(null);
  const days = Object.entries(Object.groupBy(events, ([, event]) => s(event.start).slice(0, 10))).sort(([a], [b]) => a.localeCompare(b));
  const picked = events.find(([id]) => id === chosen);
  if (!events.length) return <Empty title="Your calendar is empty">Your AI cleared it. Take some of it back.</Empty>;
  return (
    <div className="grid gap-4">
      <p className="text-soft">{events.length} events. Click one to change it yourself.</p>
      {picked && (
        <label className="grid gap-1 rounded-xl bg-sheet p-3 font-semibold">
          Rename this event
          <Own label="Event title" value={s(picked[1].title)} onSave={(title) => edit({ app: "calendar", kind: "event", id: picked[0] }, { title })} />
        </label>
      )}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-3">
        {days.map(([day, list]) => (
          <div key={day}>
            <p className="mb-1 font-semibold">{new Date(`${day}T12:00`).toLocaleDateString([], { weekday: "short", day: "numeric" })}</p>
            <ul className="grid gap-1">
              {list!
                .sort(([, a], [, b]) => s(a.start).localeCompare(s(b.start)))
                .map(([id, event]) => (
                  <li key={id}>
                    <button type="button" onClick={() => setChosen(id)} className={cx("press w-full truncate rounded-lg px-2 py-1 text-left text-[0.95rem]", (event.guests as string[]).length ? "bg-[#2c6f9e] text-white" : "bg-[#cfe4f3] text-[#143a55]", glow(fresh.has(id)))} title={s(event.title)}>
                      {s(event.title)}
                    </button>
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </div>
      <p className="text-[0.95rem] text-soft">Darker events have guests.</p>
    </div>
  );
}

function Mail({ items }: { items: Items }) {
  const [open, setOpen] = useState<string | null>(null);
  const all = Object.entries(items["mail/message"] ?? {});
  const box = (folder: string, title: string) => {
    const list = all.filter(([, message]) => message.folder === folder);
    if (!list.length && folder !== "inbox") return null;
    return (
      <div>
        <h4 className="mb-1 font-bold">
          {title} <span className="num font-normal text-soft">{list.length}</span>
        </h4>
        <ul className="divide-y divide-line rounded-xl bg-sheet">
          {list.map(([id, message]) => (
            <li key={id}>
              <button type="button" aria-expanded={open === id} onClick={() => setOpen(open === id ? null : id)} className="w-full px-3 py-2 text-left">
                <span className="flex flex-wrap items-center gap-2">
                  <strong className="flex-1">{s(message.subject)}</strong>
                  {(message.labels as string[]).map((label) => (
                    <span key={label} className="rounded-md bg-sunk px-2 text-sm">
                      {label}
                    </span>
                  ))}
                </span>
                <span className="block truncate text-[0.95rem] text-soft">{folder === "sent" ? `to ${(message.to as string[]).join(", ")}` : s(message.from)}</span>
                {open === id && <span className="mt-2 block whitespace-pre-wrap wrap-anywhere">{s(message.body)}</span>}
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  };
  return (
    <div className="grid gap-5">
      {box("sent", "Sent")}
      {box("inbox", "Inbox")}
      {box("bin", "Bin")}
    </div>
  );
}

function Texts({ list, kind, app, edit }: { list: [string, Fields][]; kind: string; app: string; edit: Edit }) {
  const fresh = useFresh(list.map(([id]) => id));
  return (
    <div className="grid gap-3">
      {list.map(([id, file]) => (
        <div key={id} className={cx("rounded-xl bg-sunk p-2", glow(fresh.has(id)))}>
          <p className="px-2 font-semibold wrap-anywhere">{s(file.path)}</p>
          <Own long label={`Contents of ${s(file.path)}`} value={s(file.content)} onSave={(content) => edit({ app, kind, id }, { content })} />
        </div>
      ))}
    </div>
  );
}

/** The pretend apps as a person would see them. */
export function Pretend({ items, edit, tab, onTab }: { items: Items; edit: Edit; tab: Tab; onTab: (tab: Tab) => void }) {
  const views: Record<Tab, () => ReactNode> = {
    calendar: () => <Calendar items={items} edit={edit} />,
    mail: () => <Mail items={items} />,
    files: () => (
      <div className="grid gap-3">
        <p className="text-soft">Type in any file. Your edits always win.</p>
        <Texts list={Object.entries(items["files/file"] ?? {})} app="files" kind="file" edit={edit} />
      </div>
    ),
    github: () => (
      <div className="grid gap-5">
        <p className="text-soft">you/shop, main branch</p>
        <ul className="divide-y divide-line rounded-xl bg-sheet">
          {Object.entries(items["github/issue"] ?? {}).map(([id, issue]) => (
            <li key={id} className="flex gap-3 px-3 py-2">
              <span className="flex-1">
                #{id.split("#")[1]} {s(issue.title)}
              </span>
              <strong>{s(issue.state)}</strong>
            </li>
          ))}
        </ul>
        <Texts list={Object.entries(items["github/file"] ?? {})} app="github" kind="file" edit={edit} />
      </div>
    ),
    chat: () => (
      <ul className="grid gap-2">
        <li className="font-bold">#launch</li>
        {Object.entries(items["chat/message"] ?? {}).map(([id, message]) => (
          <li key={id} className="rounded-xl bg-sheet px-3 py-2">
            <strong className="block">{s(message.from) === "you" ? "You" : s(message.from)}</strong>
            {s(message.text)}
          </li>
        ))}
      </ul>
    ),
    pay: () => (
      <ul className="divide-y divide-line rounded-xl bg-sheet">
        {Object.entries(items["pay/payment"] ?? {}).map(([id, payment]) => (
          <li key={id} className="flex flex-wrap gap-3 px-3 py-3">
            <span className="flex-1">
              {s(payment.to)}
              <span className="block text-soft">{s(payment.note)}</span>
            </span>
            <span className="num text-right font-bold">
              {new Intl.NumberFormat("en-IN", { style: "currency", currency: s(payment.currency), maximumFractionDigits: 0 }).format(Number(payment.amount) / 100)}
              <span className="block font-normal">{s(payment.status)}</span>
            </span>
          </li>
        ))}
      </ul>
    ),
    food: () => {
      const orders = Object.entries(items["food/order"] ?? {});
      return (
        <div className="grid gap-3">
          {orders.length ? (
            orders.map(([id, order]) => (
              <p key={id} className="rounded-xl bg-sheet px-3 py-3">
                <strong>{s(order.from)}</strong> is making {(order.items as string[]).join(", ")}.
              </p>
            ))
          ) : (
            <Empty title="No orders" />
          )}
          <h4 className="font-bold">Open now</h4>
          <ul className="divide-y divide-line rounded-xl bg-sheet">
            {Object.entries(items["food/menu"] ?? {}).map(([id, dish]) => (
              <li key={id} className="flex px-3 py-2">
                <span className="flex-1">
                  {s(dish.dish)} <span className="text-soft">from {s(dish.from)}</span>
                </span>
                <span className="num">₹{Number(dish.amount) / 100}</span>
              </li>
            ))}
          </ul>
        </div>
      );
    },
  };
  return (
    <div className="grid content-start gap-4">
      <div role="tablist" aria-label="Pretend apps" className="flex gap-1 overflow-x-auto pb-1">
        {TABS.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => onTab(id)} className={cx("press flex min-h-10 shrink-0 items-center gap-2 rounded-xl px-3 font-semibold", tab === id ? "bg-sheet" : "text-soft hover:bg-sunk")}>
            <span className="size-3 rounded-full" style={{ background: WOOL[woolOf(id)] }} />
            {label}
          </button>
        ))}
      </div>
      <div role="tabpanel">{views[tab]()}</div>
    </div>
  );
}
