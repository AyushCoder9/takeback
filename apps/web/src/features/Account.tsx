import { Copy } from "@phosphor-icons/react";
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import type { Action } from "@takeback/core";
import { type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import { useClient, useLoaded, useView, useWork } from "../client/context";
import { api } from "../client/live";
import { ago, Button, download, Empty, Loading, Section, Trouble } from "../ui/kit";
import { applyTheme, type Theme } from "../ui/theme";
import { WaitingCard } from "./Now";

export interface Me {
  user: { id: string; name: string; guest: boolean } | null;
  providers: ("google" | "github")[];
  pushKey: string | null;
  mcp: string;
  /** Apps connected by installing our app on their side, instead of pasting a key. */
  installs?: string[];
}

const cancelled = (error: unknown) => error instanceof Error && ["NotAllowedError", "AbortError"].includes(error.name);
async function passkey<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (cancelled(error)) throw new Error("The passkey window was closed. Nothing was changed.");
    throw error;
  }
}
type RegistrationOptions = Parameters<typeof startRegistration>[0]["optionsJSON"];
type SignInOptions = Parameters<typeof startAuthentication>[0]["optionsJSON"];

export const signInWithPasskey = () =>
  passkey(async () => {
    const { ticket, options } = await api<{ ticket: string; options: SignInOptions }>("POST", "/signin/start", {});
    await api("POST", "/signin/finish", { ticket, response: await startAuthentication({ optionsJSON: options }) });
  });

export function CopyLine({ text, label }: { text: string; label: string }) {
  return (
    <div className="flex items-center gap-2 rounded-xl bg-sunk p-2 pl-4">
      <input readOnly value={text} aria-label={label} onFocus={(event) => event.target.select()} className="min-w-0 flex-1 bg-transparent font-mono" />
      <Button small onClick={() => void navigator.clipboard.writeText(text).then(() => toast.success("Copied"))}>
        <Copy size={18} />
        Copy
      </Button>
    </div>
  );
}

function Recovery({ code, done }: { code: string; done: () => void }) {
  return (
    <div className="grid gap-3 rounded-2xl bg-sheet p-5">
      <h3 className="text-xl font-bold">Write down your recovery code</h3>
      <p className="text-soft">It gets you back in if you lose your passkey. It works once, and we can't show it again.</p>
      <CopyLine text={code} label="Recovery code" />
      <Button kind="main" className="justify-self-start" onClick={done}>
        I've saved it
      </Button>
    </div>
  );
}

/** Turns a guest account into one the person can come back to. */
export function KeepAccount({ me, refresh, why }: { me: Me; refresh: () => void; why?: string }) {
  const [busy, work] = useWork();
  const [code, setCode] = useState<string | null>(null);
  const keep = (form: FormData) =>
    void work(() =>
      passkey(async () => {
        const name = String(form.get("name")).trim();
        const { ticket, options } = await api<{ ticket: string; options: RegistrationOptions }>("POST", "/passkeys/start", { name });
        const response = await startRegistration({ optionsJSON: options });
        const result = await api<{ code: string | null }>("POST", "/passkeys/finish", { ticket, name, response });
        if (result.code) setCode(result.code);
        else refresh();
      }),
    );
  if (code) return <Recovery code={code} done={refresh} />;
  return (
    <div className="grid gap-4 rounded-2xl bg-sheet p-5">
      <div>
        <h3 className="text-xl font-bold">Keep this account</h3>
        <p className="max-w-prose text-soft">{why ?? "You are a guest. Guest accounts are deleted after 14 days away."} A passkey uses your fingerprint, face or screen lock. No password, no email.</p>
      </div>
      <form action={keep} className="flex flex-wrap gap-2">
        <input name="name" required maxLength={60} autoComplete="name" placeholder="Your name" aria-label="Your name" className="field w-60" />
        <Button type="submit" kind="main" disabled={busy}>
          {busy ? "Waiting..." : "Add a passkey"}
        </Button>
      </form>
      {me.providers.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {me.providers.map((provider) => (
            <a key={provider} href={`/api/auth/${provider}`} className="press inline-flex min-h-11 items-center rounded-xl border-[1.5px] border-line px-4 font-semibold">
              Use {provider === "google" ? "Google" : "GitHub"}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

export function Welcome({ me, refresh, message }: { me: Me; refresh: () => void; message?: string | null }) {
  const [busy, work] = useWork();
  const [recovering, setRecovering] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  if (code) return <Recovery code={code} done={refresh} />;
  return (
    <div className="grid w-full max-w-lg gap-5 rounded-3xl bg-sheet p-6 text-ink md:p-8">
      <h1 className="text-3xl font-extrabold">Open Takeback</h1>
      {message && <Trouble message={message} />}
      <p className="text-lg text-soft">Start with practice apps. Connect real ones when you trust it.</p>
      <Button kind="main" className="min-h-13 text-lg" disabled={busy} onClick={() => work(() => api("POST", "/guest", {})).then((ok) => ok && refresh())}>
        Start as a guest
      </Button>
      <Button className="min-h-13 text-lg" disabled={busy} onClick={() => work(signInWithPasskey).then((ok) => ok && refresh())}>
        Sign in with a passkey
      </Button>
      {me.providers.map((provider) => (
        <a key={provider} href={`/api/auth/${provider}`} className="press inline-flex min-h-13 items-center justify-center rounded-xl border-[1.5px] border-line text-lg font-semibold">
          Continue with {provider === "google" ? "Google" : "GitHub"}
        </a>
      ))}
      {recovering ? (
        <form className="flex gap-2" action={(form) => void work(async () => setCode((await api<{ code: string }>("POST", "/signin/recover", { code: form.get("code") })).code))}>
          <input name="code" required className="field" placeholder="Recovery code" aria-label="Recovery code" autoComplete="off" />
          <Button type="submit" disabled={busy}>
            Sign in
          </Button>
        </form>
      ) : (
        <button type="button" className="justify-self-start text-soft underline" onClick={() => setRecovering(true)}>
          I lost my passkey
        </button>
      )}
    </div>
  );
}

export function Assistants({ me }: { me: Me }) {
  const { data, error, reload } = useLoaded(() => api<{ id: string; name: string; since: number }[]>("GET", "/assistants"), []);
  const preview = useClient().mode === "preview";
  const [busy, work] = useWork();
  return (
    <div className="grid gap-10">
      <Section title="Connect an assistant" hint="Add this address once. Every app you connect here is then behind it.">
        {preview ? <p className="rounded-xl bg-sunk p-4 text-lg">Your private address appears here once accounts open.</p> : <CopyLine text={me.mcp} label="Connection address" />}
        <ol className="grid max-w-prose list-decimal gap-2 pl-6 text-lg marker:font-bold">
          <li>In Claude, open Settings, then Connectors, then Add custom connector.</li>
          <li>Paste the address and choose Connect.</li>
          <li>Come back here and allow it.</li>
          <li>
            <strong>Check for a side door.</strong> If Claude also has its own GitHub or Slack connector, switch that one off. Takeback can't see what goes through it.
          </li>
        </ol>
        <p className="max-w-prose text-soft">
          In Claude Code: <code className="rounded bg-sunk px-1">claude mcp add --transport http takeback {preview ? "<your address>" : me.mcp}</code>. ChatGPT may only allow reading on personal plans.
        </p>
      </Section>
      <Section title="Connected now">
        {error ? (
          <Trouble message={error} retry={reload} />
        ) : !data ? (
          <Loading what="assistants" />
        ) : data.length ? (
          <ul className="grid gap-2">
            {data.map((entry) => (
              <li key={entry.id} className="flex items-center gap-3 rounded-2xl bg-sheet p-4">
                <span className="flex-1">
                  <strong className="block text-lg">{entry.name}</strong>
                  <span className="text-soft">Since {ago(entry.since)}</span>
                </span>
                <Button
                  disabled={busy}
                  onClick={() =>
                    work(async () => {
                      await api("DELETE", `/assistants/${entry.id}`);
                      reload();
                    })
                  }
                >
                  Disconnect
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <Empty title="No assistants yet">The built-in one on the Now page always works.</Empty>
        )}
      </Section>
    </div>
  );
}

interface Person {
  id: string;
  name: string;
}
export const loadPeople = () => api<{ approvers: Person[]; approvesFor: Person[] }>("GET", "/people");

export function InviteButton() {
  const [url, setUrl] = useState<string | null>(null);
  const [busy, work] = useWork();
  return url ? (
    <div className="grid w-full gap-2">
      <p>Send this link to one person. It works once, for 7 days.</p>
      <CopyLine text={url} label="Invitation link" />
    </div>
  ) : (
    <Button kind="main" disabled={busy} onClick={() => work(async () => setUrl((await api<{ url: string }>("POST", "/people/invite", {})).url))}>
      Invite someone
    </Button>
  );
}

export function People({ me, refresh }: { me: Me; refresh: () => void }) {
  const people = useLoaded(loadPeople, []);
  const [busy, work] = useWork();
  const list = (title: string, hint: string, entries: Person[]) =>
    entries.length > 0 && (
      <Section title={title} hint={hint}>
        <ul className="grid gap-2">
          {entries.map((person) => (
            <li key={person.id} className="flex items-center gap-3 rounded-2xl bg-sheet p-4">
              <strong className="flex-1 text-lg">{person.name}</strong>
              <Button
                disabled={busy}
                onClick={() =>
                  work(async () => {
                    await api("DELETE", `/people/${person.id}`);
                    people.reload();
                  })
                }
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      </Section>
    );
  if (me.user!.guest) return <KeepAccount me={me} refresh={refresh} why="Keep this account first, so approvals always reach you." />;
  return (
    <div className="grid gap-10">
      <Section title="A second pair of eyes" hint="Someone you choose can approve certain actions, such as anything that moves money. They see only what needs their answer.">
        <div className="justify-self-start">
          <InviteButton />
        </div>
      </Section>
      {people.error && <Trouble message={people.error} retry={people.reload} />}
      {people.data && (
        <>
          {list("Can approve for you", "Choose what they approve in Limits.", people.data.approvers)}
          {list("You approve for", "Their questions show up on your Now page.", people.data.approvesFor)}
        </>
      )}
    </div>
  );
}

/** Questions from people who chose this person as their second approver. */
export function SharedWaiting() {
  const { data, reload } = useLoaded(() => api<{ owner: Person; action: Action }[]>("GET", "/shared"), []);
  useEffect(() => {
    const timer = setInterval(() => document.visibilityState === "visible" && reload(), 20_000);
    return () => clearInterval(timer);
  }, []);
  if (!data?.length) return null;
  return (
    <div className="mb-10">
      <Section title="Others need your answer">
        {data.map(({ owner, action }) => (
          <div key={action.id} className="grid gap-1">
            <p className="font-semibold">{owner.name} asks:</p>
            <WaitingCard
              action={action}
              canDecide
              decide={async (approve) => {
                await api("POST", `/shared/${owner.id}/${action.id}/decision`, { approve, hash: action.hash });
                reload();
              }}
            />
          </div>
        ))}
      </Section>
    </div>
  );
}

async function subscribe(key: string) {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) throw new Error("This browser can't show notifications. On iPhone, add Takeback to your home screen first.");
  if ((await Notification.requestPermission()) !== "granted") throw new Error("Notifications are blocked. Allow them in your browser's settings.");
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await api("PUT", "/push", { endpoint: subscription.endpoint });
}

function Notifications({ pushKey }: { pushKey: string | null }) {
  const [on, setOn] = useState(false);
  const [busy, work] = useWork();
  const current = async () => (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription();
  useEffect(() => void current().then((found) => setOn(!!found)), []);
  const off = async () => {
    const found = await current();
    if (found) {
      await api("POST", "/push/remove", { endpoint: found.endpoint });
      await found.unsubscribe();
    }
    setOn(false);
  };
  return (
    <Section title="Notifications" hint="Get a nudge on this device when something needs you. The nudge itself carries no details.">
      <div>
        {pushKey ? (
          <Button
            disabled={busy}
            onClick={() =>
              work(
                on
                  ? off
                  : async () => {
                      await subscribe(pushKey);
                      setOn(true);
                    },
              )
            }
          >
            {on ? "Turn off on this device" : "Turn on for this device"}
          </Button>
        ) : (
          <p className="text-soft">Not available yet.</p>
        )}
      </div>
    </Section>
  );
}

function Model() {
  const { assistant } = useView();
  const client = useClient();
  const [busy, work] = useWork();
  if (assistant.ownKey)
    return (
      <Section title="Your own model key" hint="The built-in assistant uses your key, with no daily limit from us.">
        <Button className="justify-self-start" disabled={busy} onClick={() => work(() => api("PUT", "/model", { model: null }))}>
          Remove the key
        </Button>
      </Section>
    );
  return (
    <Section title="Your own model key" hint="Lets the built-in assistant do anything you type, with no daily limit from us. It is encrypted, and only sent to the provider you choose.">
      <form
        className="flex flex-wrap gap-2"
        action={(form) =>
          void work(async () => {
            await api("PUT", "/model", { model: { provider: form.get("provider"), key: form.get("key") } });
            await client.settings({});
          })
        }
      >
        <select name="provider" aria-label="Provider" className="field w-auto">
          <option value="groq">Groq</option>
          <option value="openai">OpenAI</option>
          <option value="openrouter">OpenRouter</option>
        </select>
        <input name="key" type="password" required minLength={8} autoComplete="off" aria-label="Key" placeholder="Key" className="field w-72 max-w-full" />
        <Button type="submit" disabled={busy}>
          Save
        </Button>
      </form>
    </Section>
  );
}

export function Settings({ me, refresh }: { me: Me; refresh: () => void }) {
  const client = useClient();
  const { settings } = useView();
  const [busy, work] = useWork();
  const [theme, setTheme] = useState<Theme>((localStorage.getItem("theme") as Theme) ?? "");
  const [code, setCode] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const leave = () => {
    location.href = "/";
  };
  const row = (label: string, hint: string, control: ReactNode) => (
    <div className="flex flex-wrap items-center gap-3 py-3">
      <span className="min-w-0 flex-1 basis-56">
        <strong className="block">{label}</strong>
        <span className="text-soft">{hint}</span>
      </span>
      {control}
    </div>
  );
  return (
    <div className="grid gap-10">
      {client.mode === "preview" ? null : me.user!.guest ? (
        <KeepAccount me={me} refresh={refresh} />
      ) : code ? (
        <Recovery code={code} done={() => setCode(null)} />
      ) : (
        <Section title={me.user!.name} hint="Signed in with a passkey.">
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => work(async () => setCode((await api<{ code: string }>("POST", "/recovery", {})).code))}>
              Get a new recovery code
            </Button>
            <Button disabled={busy} onClick={() => work(() => api("POST", "/signout", {})).then((ok) => ok && leave())}>
              Sign out
            </Button>
          </div>
        </Section>
      )}
      <Notifications pushKey={me.pushKey} />
      <Section title="This account">
        <div className="divide-y divide-line">
          {row(
            "Look",
            "Light, dark, or the same as your device.",
            <select
              className="field w-auto"
              aria-label="Look"
              value={theme}
              onChange={(event) => {
                const next = event.target.value as Theme;
                setTheme(next);
                localStorage.setItem("theme", next);
                applyTheme(next);
              }}
            >
              <option value="">Same as device</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>,
          )}
          {row(
            "Keep details for",
            "After this, contents are deleted and those actions can't be undone here. New actions only.",
            <select className="field w-auto" aria-label="Keep details for" value={settings.keepDays} onChange={(event) => work(() => client.settings({ keepDays: Number(event.target.value) }))}>
              {[7, 30, 90].map((days) => (
                <option key={days} value={days}>
                  {days} days
                </option>
              ))}
            </select>,
          )}
          {row(
            "Download everything",
            "Your full history, limits and record, as one file.",
            <Button disabled={busy} onClick={() => work(async () => download("takeback-export.json", await api("GET", "/export")))}>
              Download
            </Button>,
          )}
          {client.mode !== "preview" &&
            row(
              "Delete this account",
              "Removes everything at once. This can't be undone, even by us.",
              sure ? (
                <span className="flex gap-2">
                  <Button onClick={() => setSure(false)}>Keep it</Button>
                  <Button kind="need" disabled={busy} onClick={() => work(() => api("DELETE", "/account")).then((ok) => ok && leave())}>
                    Delete for good
                  </Button>
                </span>
              ) : (
                <Button onClick={() => setSure(true)}>Delete</Button>
              ),
            )}
        </div>
      </Section>
      {client.mode !== "preview" && <Model />}
      <p className="text-soft">
        Something wrong or missing?{" "}
        <a className="font-semibold underline" href="https://github.com/AyushCoder9/takeback/issues" target="_blank" rel="noreferrer">
          Tell us on GitHub
        </a>
        .
      </p>
    </div>
  );
}
