import { Dialog } from "@base-ui/react/dialog";
import { Switch as BaseSwitch } from "@base-ui/react/switch";
import { X } from "@phosphor-icons/react";
import type { Action, Json, Status } from "@takeback/core";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { WOOL, woolOf } from "../fabric/yarn";

export const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(" ");

const KINDS = {
  main: "bg-act text-on-act hover:opacity-90",
  need: "bg-rose-ink text-white hover:bg-[#8f1a3d]",
  plain: "border-[1.5px] border-line bg-sheet hover:border-soft",
  quiet: "hover:bg-sunk",
};
export function Button({ kind = "plain", small, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: keyof typeof KINDS; small?: boolean }) {
  return <button type="button" {...rest} className={cx("press inline-flex items-center justify-center gap-2 rounded-xl font-semibold whitespace-nowrap disabled:opacity-50", small ? "min-h-9 px-3 text-[0.95rem]" : "min-h-11 px-4", KINDS[kind], className)} />;
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (on: boolean) => void; label: string }) {
  return (
    <BaseSwitch.Root checked={checked} onCheckedChange={onChange} aria-label={label} className="press relative h-7 w-12 shrink-0 rounded-full bg-line data-[checked]:bg-act">
      <BaseSwitch.Thumb className="block size-5 translate-x-1 rounded-full bg-white shadow-sm transition-transform duration-150 data-[checked]:translate-x-6" />
    </BaseSwitch.Root>
  );
}

/** A panel that slides in from the side, or up from the bottom on phones. */
export function Sheet({ open, onClose, title, children, footer }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="backdrop fixed inset-0 z-40" />
        <Dialog.Popup className="sheet fixed inset-x-0 bottom-0 z-50 flex max-h-[92dvh] flex-col rounded-t-3xl bg-sheet shadow-[0_-8px_40px_rgb(8_28_25/0.25)] md:inset-y-0 md:right-0 md:left-auto md:max-h-none md:w-[min(34rem,92vw)] md:rounded-l-3xl md:rounded-tr-none">
          <header className="flex items-start gap-4 px-5 pt-5 pb-3 md:px-7 md:pt-7">
            <Dialog.Title className="flex-1 text-2xl font-bold wrap-anywhere">{title}</Dialog.Title>
            <Dialog.Close aria-label="Close" className="press grid size-11 shrink-0 place-items-center rounded-xl hover:bg-sunk">
              <X size={22} weight="bold" />
            </Dialog.Close>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-6 md:px-7">{children}</div>
          {footer && <footer className="flex flex-wrap gap-3 border-t border-line px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:px-7">{footer}</footer>}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export const WORDS: Record<Status, string> = {
  held: "Held",
  asking: "Needs you",
  blocked: "Stopped by your limits",
  stopped: "Stopped",
  executing: "Running",
  unknown: "Checking",
  done: "Done",
  failed: "Didn't happen",
  undoing: "Undoing",
  undone: "Undone",
  partly: "Partly undone",
};

/** One stitch per action. Shape carries the state, wool carries the app. */
export function StitchMark({ status, app, size = 28 }: { status: Status; app: string; size?: number }) {
  const wool = WOOL[woolOf(app)];
  const legs = "M5 5 C6 13 9 18 12 21 C15 18 18 13 19 5";
  const shape = {
    knit: <path d={legs} stroke={wool} strokeWidth="6" />,
    open: <path d="M8 21 C2 12 4 3 12 3 C20 3 22 12 16 21" stroke={wool} strokeWidth="4.5" />,
    knot: (
      <>
        <path d="M4 6 L20 18 M20 6 L4 18" stroke={wool} strokeWidth="5" />
      </>
    ),
    mend: (
      <>
        <path d={legs} stroke="var(--color-line)" strokeWidth="6" />
        <path d={legs} stroke={wool} strokeWidth="2.5" strokeDasharray="3 4.5" />
      </>
    ),
  };
  const kind = status === "held" || status === "asking" ? "open" : status === "undone" || status === "partly" ? "mend" : status === "blocked" || status === "stopped" || status === "failed" ? "knot" : "knit";
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">
      {shape[kind]}
    </svg>
  );
}

export function ago(at: number, now = Date.now()): string {
  const minutes = Math.round((now - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const date = new Date(at);
  const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return new Date(now).toDateString() === date.toDateString() ? time : `${date.toLocaleDateString([], { day: "numeric", month: "short" })}, ${time}`;
}

export const APP_NAMES: Record<string, string> = { calendar: "Calendar", mail: "Mail", files: "Files", github: "GitHub", chat: "Chat", slack: "Slack", pay: "Payments", paypal: "PayPal", gcal: "Google Calendar", gmail: "Gmail", gdrive: "Google Drive", food: "Food", takeback: "Takeback" };
export const appName = (app: string) => APP_NAMES[app] ?? app;

export function ActionRow({ action, onOpen, children, now }: { action: Action; onOpen: (id: string) => void; children?: ReactNode; now?: number }) {
  return (
    <div className="flex items-center gap-3">
      <StitchMark status={action.status} app={action.app} />
      <button type="button" onClick={() => onOpen(action.id)} className="min-w-0 flex-1 rounded-lg py-2 text-left hover:underline">
        <span className={cx("block truncate font-semibold", (action.status === "undone" || action.status === "stopped") && "text-soft line-through decoration-1")}>{action.summary}</span>
        <span className="block truncate text-[0.95rem] text-soft">
          {WORDS[action.status]} · {appName(action.app)} · {action.agent} · <time>{ago(action.at, now)}</time>
        </span>
      </button>
      {children}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="grid justify-items-start gap-2 rounded-2xl border-[1.5px] border-dashed border-line px-5 py-8">
      <p className="font-display text-xl font-bold">{title}</p>
      {children && <div className="max-w-prose text-soft">{children}</div>}
    </div>
  );
}
export const Section = ({ title, hint, action, children }: { title: string; hint?: ReactNode; action?: ReactNode; children: ReactNode }) => (
  <section className="grid gap-4">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="max-w-prose">
        <h2 className="text-2xl font-bold">{title}</h2>
        {hint && <p className="mt-1 text-soft">{hint}</p>}
      </div>
      {action}
    </div>
    {children}
  </section>
);
export const Loading = ({ what }: { what: string }) => (
  <p role="status" className="py-8 text-soft">
    Loading {what}...
  </p>
);
export const Trouble = ({ message, retry }: { message: string; retry?: () => void }) => (
  <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl bg-need-soft px-4 py-3">
    <p className="flex-1">{message}</p>
    {retry && (
      <Button small onClick={retry}>
        Try again
      </Button>
    )}
  </div>
);

export function plain(value: Json | undefined): string {
  if (value === null || value === undefined || value === "") return "empty";
  if (Array.isArray(value)) return value.length ? value.map(plain).join(", ") : "none";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}
export function download(name: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
