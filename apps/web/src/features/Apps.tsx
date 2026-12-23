import type { AppView } from "@takeback/core";
import { type ReactNode, useState } from "react";
import { useClient, useView, useWork } from "../client/context";
import { api } from "../client/live";
import { WOOL, woolOf } from "../fabric/yarn";
import { Button, Section, Switch } from "../ui/kit";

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

export function Apps({ guest = false, keep }: { guest?: boolean; keep?: ReactNode }) {
  const client = useClient();
  const { apps } = useView();
  const [adding, setAdding] = useState<string | null>(null);
  const [busy, work] = useWork();
  const real = apps.filter((app) => app.mode === "real");
  const missing = Object.keys(HOW).filter((app) => !real.some((entry) => entry.app === app));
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
            missing.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {missing.map((app) => (
                  <Button key={app} onClick={() => setAdding(app)}>
                    Connect {HOW[app]!.label}
                  </Button>
                ))}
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
