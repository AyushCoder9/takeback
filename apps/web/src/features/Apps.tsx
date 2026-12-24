import type { AppView } from "@takeback/core";
import { type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import { useClient, useLoaded, useView, useWork } from "../client/context";
import { api } from "../client/live";
import { WOOL, woolOf } from "../fabric/yarn";
import { ago, Button, Section, Switch } from "../ui/kit";

const HOW: Record<string, { label: string; steps: ReactNode; fields: { name: string; label: string }[] }> = {
  github: {
    label: "GitHub",
    fields: [{ name: "token", label: "Access token" }],
    steps: (
      <>
        Create a{" "}
        <a className="underline" href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">
          fine-grained token
        </a>
        . Choose only the repositories you want, and allow Contents and Issues to read and write.
      </>
    ),
  },
  slack: {
    label: "Slack",
    fields: [{ name: "token", label: "Bot token (starts with xoxb-)" }],
    steps: (
      <>
        Create an app at{" "}
        <a className="underline" href="https://api.slack.com/apps" target="_blank" rel="noreferrer">
          api.slack.com/apps
        </a>
        . Give the bot channels:read, channels:history and chat:write, install it, and copy the bot token.
      </>
    ),
  },
  paypal: {
    label: "PayPal sandbox",
    fields: [
      { name: "id", label: "Client ID" },
      { name: "secret", label: "Secret" },
    ],
    steps: (
      <>
        Open the{" "}
        <a className="underline" href="https://developer.paypal.com/dashboard/applications/sandbox" target="_blank" rel="noreferrer">
          PayPal developer dashboard
        </a>
        , choose Sandbox, and copy the app's keys. Only pretend money can move.
      </>
    ),
  },
};

function Row({ app, children }: { app: AppView; children?: ReactNode }) {
  const client = useClient();
  const [busy, work] = useWork();
  return (
    <li className="grid gap-3 rounded-2xl bg-sheet p-4">
      <div className="flex items-center gap-3">
        <span className="size-4 shrink-0 rounded-full" style={{ background: WOOL[woolOf(app.app)] }} />
        <div className="min-w-0 flex-1">
          <p className="text-lg font-bold">{app.label}</p>
          <p className="text-soft">
            {app.mode === "practice" ? "Pretend app with sample data" : app.who} · {app.tools.length} tools
          </p>
        </div>
        <Switch checked={app.on} onChange={(on) => !busy && work(() => client.switchApp(app.app, on))} label={`Let assistants use ${app.label}`} />
      </div>
      {children}
    </li>
  );
}

interface Outside {
  app: string;
  what: string;
  by: string;
  at: number;
  link?: string;
}

/** Edits made in the app itself. Undo keeps them, and this shows they were seen. */
function Outside() {
  const { data } = useLoaded(() => api<Outside[]>("GET", "/apps/outside"), []);
  if (!data?.length) return null;
  return (
    <Section title="Changed outside Takeback" hint="Edits made in the app directly. Undo keeps them.">
      <ul className="grid gap-1">
        {data.slice(0, 8).map((note) => (
          <li key={`${note.at}${note.what}`} className="flex flex-wrap gap-x-2 rounded-xl bg-sheet px-4 py-3">
            <strong>{note.by}</strong>
            {note.link ? (
              <a className="underline" href={note.link} target="_blank" rel="noreferrer">
                {note.what}
              </a>
            ) : (
              <span>{note.what}</span>
            )}
            <span className="ml-auto text-soft">{ago(note.at)}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function Apps({ guest = false, keep, installs = [] }: { guest?: boolean; keep?: ReactNode; installs?: string[] }) {
  useEffect(() => {
    const query = new URLSearchParams(location.search);
    if (query.get("connected") === "github") toast.success("GitHub is connected");
    if (query.get("problem") === "github") toast.error("GitHub wasn't connected. Install the app, then try again.");
    if (query.get("connected") === "google") toast.success("Google is connected");
    if (query.get("connected") === "slack") toast.success("Slack is connected");
    if (query.get("problem") === "slack") toast.error("Slack wasn't connected. Try Add to Slack again.");
    if (query.get("problem") === "google") toast.error("Google wasn't connected. Allow Calendar, Gmail or Drive, then try again.");
    if (query.get("problem") === "keep") toast.error("Keep this account first, then connect real apps.");
    if (query.has("connected") || query.has("problem")) history.replaceState(null, "", location.pathname);
  }, []);
  const client = useClient();
  const { apps } = useView();
  const [adding, setAdding] = useState<string | null>(null);
  const [busy, work] = useWork();
  const real = apps.filter((app) => app.mode === "real");
  const missing = Object.keys(HOW).filter((app) => !real.some((entry) => entry.app === app));
  // One Google sign-in brings Calendar, Gmail and Drive. It is offered until any of them is connected.
  const google = installs.includes("google") && !real.some((entry) => ["gcal", "gmail", "gdrive"].includes(entry.app));
  return (
    <div className="grid gap-10">
      {client.mode === "live" && (
        <Section title="Your real apps" hint="Your keys are encrypted, and assistants never see them.">
          {real.length > 0 && (
            <ul className="grid gap-2">
              {real.map((app) => (
                <Row key={app.app} app={app}>
                  <Button small disabled={busy} className="justify-self-start" onClick={() => work(() => api("DELETE", `/apps/${app.app}/connection`))}>
                    Disconnect
                  </Button>
                </Row>
              ))}
            </ul>
          )}
          {guest ? (
            keep
          ) : adding ? (
            <form className="grid gap-4 rounded-2xl bg-sheet p-4" action={(form) => void work(() => api("PUT", `/apps/${adding}/connection`, Object.fromEntries(form))).then((ok) => ok && setAdding(null))}>
              <p className="max-w-prose">{HOW[adding]!.steps}</p>
              {HOW[adding]!.fields.map((field) => (
                <label key={field.name} className="grid gap-1 font-semibold">
                  {field.label}
                  <input name={field.name} type="password" autoComplete="off" required minLength={10} className="field font-normal" />
                </label>
              ))}
              <div className="flex gap-2">
                <Button type="submit" kind="main" disabled={busy}>
                  {busy ? "Checking..." : `Connect ${HOW[adding]!.label}`}
                </Button>
                <Button onClick={() => setAdding(null)}>Cancel</Button>
              </div>
            </form>
          ) : (
            (missing.length > 0 || google) && (
              <div className="flex flex-wrap gap-2">
                {google && (
                  <a href="/api/apps/google/install" className="press inline-flex min-h-11 items-center rounded-xl border-[1.5px] border-line bg-sheet px-4 font-semibold">
                    Connect Google: Calendar, Gmail, Drive
                  </a>
                )}
                {missing.map((app) =>
                  installs.includes(app) ? (
                    <a key={app} href={`/api/apps/${app}/install`} className="press inline-flex min-h-11 items-center rounded-xl border-[1.5px] border-line bg-sheet px-4 font-semibold">
                      Connect {HOW[app]!.label}
                    </a>
                  ) : (
                    <Button key={app} onClick={() => setAdding(app)}>
                      Connect {HOW[app]!.label}
                    </Button>
                  ),
                )}
              </div>
            )
          )}
        </Section>
      )}
      {client.mode === "preview" && (
        <Section title="Your real apps" hint="These connect once accounts open. Until then, the practice apps below behave the same way.">
          <div className="flex flex-wrap gap-2">
            {Object.entries(HOW).map(([app, { label }]) => (
              <Button key={app} disabled>
                Connect {label}
              </Button>
            ))}
          </div>
        </Section>
      )}
      {client.mode === "live" && real.length > 0 && <Outside />}
      <Section
        title="Practice apps"
        hint="Safe to break. Try anything here before you connect something real."
        action={
          <Button small disabled={busy} onClick={() => work(() => client.resetPractice())}>
            Start over
          </Button>
        }
      >
        <ul className="grid gap-2 lg:grid-cols-2">
          {apps
            .filter((app) => app.mode === "practice")
            .map((app) => (
              <Row key={app.app} app={app} />
            ))}
        </ul>
      </Section>
    </div>
  );
}
