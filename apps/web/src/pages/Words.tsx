import { Link, useRouterState } from "@tanstack/react-router";
import { type ReactNode, useEffect, useState } from "react";
import bandit from "../../../../evals/bandit.json";
import ml from "../../../../ml/results.json";
import quality from "../quality.json";
import { cx } from "../ui/kit";
import { Footer, TopBar } from "./Home";

const H = ({ children }: { children: ReactNode }) => <h2 className="mt-10 text-2xl font-bold">{children}</h2>;
const L = ({ items }: { items: ReactNode[] }) => (
  <ul className="grid list-disc gap-2 pl-6">
    {items.map((item, i) => (
      <li key={i}>{item}</li>
    ))}
  </ul>
);

const Help = () => (
  <>
    <p>Takeback sits between your AI assistant and your apps. The assistant asks, Takeback decides, and you can change your mind later.</p>
    <H>Connect Claude</H>
    <L
      items={[
        <>
          Open Takeback, then Assistants, and copy the address. It is <code className="rounded bg-sunk px-1">https://takeback-roan.vercel.app/mcp</code>.
        </>,
        "In Claude: Settings, Connectors, Add custom connector. Paste it and connect.",
        "Allow the connection on our page.",
        <>
          Switch off any other connector Claude has to the same app. <strong>Takeback can't protect what doesn't pass through it.</strong>
        </>,
      ]}
    />
    <H>Connect Claude Code</H>
    <p>
      Run <code className="rounded bg-sunk px-1">claude mcp add --transport http takeback</code> followed by your address, then <code className="rounded bg-sunk px-1">/mcp</code> to sign in.
    </p>
    <H>Protect files on your own computer</H>
    <p>
      A small program keeps local files safe without sending them anywhere. It is in the <code className="rounded bg-sunk px-1">packages/local</code> folder of the source code, with instructions.
    </p>
    <H>Connect your apps</H>
    <p>Keep your account with a passkey first. Then, in Apps:</p>
    <L
      items={[
        <>
          <strong>GitHub:</strong> install our GitHub App on the repositories you choose, then sign in to GitHub once to prove they are yours.
        </>,
        <>
          <strong>Google:</strong> one sign-in connects Calendar, Gmail and Drive, through Google's own servers for assistants. While Google reviews the app, only invited accounts can connect, and Google asks you to sign in again every 7 days.
        </>,
        <>
          <strong>Slack:</strong> choose Add to Slack and pick a workspace.
        </>,
        <>
          <strong>PayPal:</strong> paste the keys of a sandbox app from PayPal's developer site. No real money can move.
        </>,
      ]}
    />
    <H>What each app can do</H>
    <L
      items={[
        <>
          <strong>GitHub:</strong> files, issues, comments and branches. A file change is undone with a new commit, so history keeps both.
        </>,
        <>
          <strong>Google Calendar:</strong> list, create and change events, and answer invitations. Google's tools for assistants can't delete events, so a new event stays until you remove it.
        </>,
        <>
          <strong>Gmail:</strong> search, read, label, archive and write drafts. Nothing is sent: sending, binning and spam need Google's own confirmation, which only you can give in Gmail.
        </>,
        <>
          <strong>Google Drive:</strong> search, read, create, rename, move, star and copy. Moving to the bin needs your confirmation in Drive.
        </>,
        <>
          <strong>Slack:</strong> post, edit and delete the bot's own messages.
        </>,
        <>
          <strong>PayPal:</strong> sandbox only. Hold, capture, release and refund.
        </>,
        <>
          <strong>Practice apps:</strong> calendar, mail, files, code, chat, payments and food. All pretend.
        </>,
      ]}
    />
    <H>What the words mean</H>
    <L
      items={[
        <>
          <strong>Held:</strong> it will happen when the timer ends, unless you stop it.
        </>,
        <>
          <strong>Needs you:</strong> it won't happen unless you say yes. Unanswered questions expire after a day.
        </>,
        <>
          <strong>Checking:</strong> the app never replied, so we are looking before doing anything else.
        </>,
        <>
          <strong>Partly undone:</strong> some of it couldn't come back. Open it to see which part and why.
        </>,
      ]}
    />
    <H>If you lose your passkey</H>
    <p>Use your recovery code on the sign-in page. If you've lost that too, nobody can open the account, including us.</p>
  </>
);

const Quality = () => (
  <>
    <p>Measured on {quality.measured || "each release"}, by the tests in our source code. The apps here are exact pretend copies unless it says otherwise.</p>
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Results">
      <table className="mt-6 w-full min-w-[36rem] text-left">
        <thead>
          <tr className="text-soft">
            <th className="py-2 pr-4 font-normal">What we check</th>
            <th className="pr-4 text-right font-normal">Result</th>
            <th className="pr-4 text-right font-normal">Goal</th>
            <th className="font-normal">Met</th>
          </tr>
        </thead>
        <tbody>
          {quality.results.map((result) => {
            const share = result.passed / result.cases;
            const met = share >= result.target;
            return (
              <tr key={result.id} className="border-t border-line align-top">
                <td className="py-3 pr-4">
                  <strong className="block">{result.title}</strong>
                  <span className="text-soft">{result.note}</span>
                </td>
                <td className="num py-3 pr-4 text-right whitespace-nowrap">
                  {(share * 100).toLocaleString("en", { maximumFractionDigits: 2 })}%
                  <span className="block text-soft">
                    {result.passed.toLocaleString("en")} of {result.cases.toLocaleString("en")}
                  </span>
                </td>
                <td className="num py-3 pr-4 text-right">{result.target * 100}%</td>
                <td className={cx("py-3 font-bold", met ? "text-good" : "text-need")}>{met ? "Yes" : "No"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
    <H>Can a model spot dangerous tools by name?</H>
    <p>
      Not well enough. We trained a small model on {ml.tools} tools rated by the{" "}
      <a className="underline" href="https://github.com/TwoMuchLabs/reversibility-classes">
        Reversibility Classes
      </a>{" "}
      project (CC BY 4.0), then tested it on apps it had never seen. It beat a word list, but still called {Math.round(ml.tuned_encoder_average.missed_hard_tools * 100)}% of the hard-to-undo tools safe. So it is not in the product, and any tool we don't know counts as permanent.
    </p>
    <H>Tried on real accounts</H>
    <L
      items={[
        "GitHub, through the live site: an issue's title and label changed and then undone, keeping a text edit made on GitHub meanwhile. A file edit undone with a new commit while a second file stayed. A comment held and stopped. Two commits held for two minutes, then made on time.",
        "Google Calendar: an event moved and renamed, then put back exactly.",
        "Gmail: a thread starred, then unstarred.",
        "Google Drive: a file created and starred, and the star taken back. Binning it was refused by Google until a person confirms, so we removed that from what assistants can ask for.",
        "Edits made directly on GitHub show up within seconds, through signed notices.",
      ]}
    />
    <H>How strong are the tests?</H>
    <p>We changed the undo engine and the decision rules in 836 small ways, one at a time, to see whether the tests notice. They caught 87% of the changes: 85% in undo and 89% in decisions. Our goal is 90%.</p>
    <H>Would a smarter learner ask less?</H>
    <p>
      Takeback stops asking after 13 approvals in a row. We tried a contextual bandit on {bandit.people} simulated people, {bandit.actionsEach.toLocaleString("en")} actions each. As safe as our rule, it asked {bandit.bestAtSameSafety?.interruptionsPer100 ?? "more"} times per 100 actions, against our{" "}
      {bandit.results[1]!.interruptionsPer100}. So the simple rule stays.
    </p>
    <H>What doesn't work</H>
    <L
      items={[
        "If you retype exactly what your AI wrote, we can't tell it was you. Undo treats it as untouched.",
        "A sent email or a food order can't be taken back. Holding it first is the only protection.",
        "The attack check finds names, links, files and amounts copied from someone else's text. It misses an instruction that contains none of those.",
        "Real apps can behave differently from our pretend ones. GitHub and Google were tried on real accounts, but not yet by many people. Slack and PayPal are tested against recorded replies.",
      ]}
    />
  </>
);

function Status() {
  const [state, setState] = useState<{ ok: boolean; checks: Record<string, boolean>; ms: number } | "loading" | "down">("loading");
  useEffect(
    () =>
      void fetch("/api/status")
        .then((response) => response.json())
        .then(setState, () => setState("down")),
    [],
  );
  const rows: [string, boolean | null][] =
    state === "loading"
      ? [
          ["This site", true],
          ["Sign-in and accounts", null],
          ["History and timers", null],
        ]
      : state === "down"
        ? [
            ["This site", true],
            ["Sign-in and accounts", false],
            ["History and timers", false],
          ]
        : [
            ["This site", true],
            ["Sign-in and accounts", state.checks.accounts!],
            ["History and timers", state.checks.ledger!],
          ];
  return (
    <>
      <p>Checked just now, from your browser.</p>
      <ul className="mt-6 divide-y divide-line border-y border-line" aria-live="polite">
        {rows.map(([label, ok]) => (
          <li key={label} className="flex py-4 text-xl">
            <span className="flex-1">{label}</span>
            <strong className={ok === false ? "text-need" : "text-good"}>{ok === null ? "Checking" : ok ? "Working" : "Not reachable"}</strong>
          </li>
        ))}
      </ul>
    </>
  );
}

const Changes = () => (
  <>
    <H>24 December 2026</H>
    <L
      items={[
        "Accounts are open. Everything, including the assistant connection, lives at takeback-roan.vercel.app.",
        "GitHub connects through our GitHub App, and edits made on GitHub show up as they happen.",
        "Google Calendar, Gmail and Drive, through Google's own servers for assistants.",
        "Add to Slack, with Slack's edits shown as they happen.",
        "Sign in with GitHub or Google, as well as passkeys.",
      ]}
    />
    <H>23 December 2026: first version</H>
    <L
      items={[
        "Hold, approve, stop and undo for GitHub, Slack, the PayPal sandbox and seven practice apps.",
        "Undo that keeps your later edits, then checks the result in the app.",
        "Attack check, limits, second approver, learning, history questions, replay and saved tests.",
        "A connection for Claude and other assistants, a program for local files, and a demo that runs in your browser.",
      ]}
    />
  </>
);

const Privacy = () => (
  <>
    <p>In short: we keep what undo needs, encrypted, for as long as you choose, and nothing else.</p>
    <H>What we store</H>
    <L
      items={[
        "A name you choose and your passkey's public half. No email, no password.",
        "A record of each action: what it was, when, and what was decided.",
        "The contents needed to undo it. Encrypted, and deleted after 7, 30 or 90 days, as you choose.",
        "Keys for the apps you connect. Encrypted, never shown again, never sent to an assistant.",
        "If you sign in with GitHub or Google, only the account's ID and your name.",
      ]}
    />
    <H>Google data</H>
    <p>
      Takeback's use of information from Google APIs follows the{" "}
      <a className="underline" href="https://developers.google.com/terms/api-services-user-data-policy">
        Google API Services User Data Policy
      </a>
      , including its Limited Use rules. We read and change your Calendar, Gmail and Drive only to do what you or your assistant asked, and to undo it. Google data is never used to train models, never saved as a test, and never used to learn what you approve. It is deleted with the rest of an action's details, after 7,
      30 or 90 days. Disconnecting Google ends Google's permission at once.
    </p>
    <H>Who else sees anything</H>
    <L
      items={[
        "Cloudflare runs our servers. Vercel serves this site and passes requests on to them.",
        "If you type your own request to the built-in assistant, your words and the app data it needs go to a model on Cloudflare, or to the provider whose key you added.",
        "Your browser's notification service gets an empty nudge, with no details.",
        "Nobody else. No ads, no tracking, no training on your data.",
      ]}
    />
    <H>Your choices</H>
    <p>Download everything or delete everything in Settings, at any time. Deleting is immediate. Guest accounts are deleted after 14 days away. The demo runs in your browser and sends us nothing.</p>
  </>
);
const Terms = () => (
  <>
    <p>Takeback is free, and new. Use it with care.</p>
    <H>What we promise</H>
    <L items={["To say plainly when something can't be undone.", "Never to call something undone without checking.", "To tell you here before anything becomes paid."]} />
    <H>What we can't promise</H>
    <L items={["That it will always be available, or catch every mistake.", "To protect actions that don't pass through it.", "To cover losses. Don't make it your only protection for anything you can't afford to lose."]} />
    <H>What we ask</H>
    <L items={["Connect only apps and accounts you're allowed to use.", "Don't attack the service or use it to harm people. We may close accounts that do."]} />
  </>
);

const PAGES: Record<string, { title: string; body: () => ReactNode }> = {
  "/help": { title: "Help", body: Help },
  "/quality": { title: "Quality, including what fails", body: Quality },
  "/status": { title: "Status", body: Status },
  "/changes": { title: "Changes", body: Changes },
  "/privacy": { title: "Privacy", body: Privacy },
  "/terms": { title: "Terms", body: Terms },
};
export default function Words() {
  const path = useRouterState({ select: (state) => state.location.pathname });
  const { title, body: Body } = PAGES[path.replace(/\/$/, "")] ?? PAGES["/help"]!;
  return (
    <div className="min-h-dvh bg-spruce text-white">
      <TopBar />
      <main className="bg-ground px-5 py-12 text-ink md:px-10 md:py-20">
        <div className="mx-auto max-w-3xl text-lg">
          <h1 className="mb-6 text-5xl font-extrabold">{title}</h1>
          <Body />
          <p className="mt-14">
            <Link to="/" className="font-semibold underline">
              Back to the home page
            </Link>
          </p>
        </div>
      </main>
      <Footer />
    </div>
  );
}
