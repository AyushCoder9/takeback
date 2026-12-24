# Takeback

**See what your AI is about to do. Stop it, or take it back.**

[**Try the demo**](https://takeback-roan.vercel.app/demo) · [**Open Takeback**](https://takeback-roan.vercel.app/app) · [Quality, including what fails](https://takeback-roan.vercel.app/quality)

![The Takeback home page](docs/images/home.jpg)

AI assistants now move meetings, label email, commit code and move money. When one gets something wrong, "restore everything" also wipes out the work you did since. Takeback sits between the assistant and your apps. Risky actions wait for you, and any reversible action can be undone on its own, while your later edits stay.

## What it does

| | |
|---|---|
| **Holds** | Messages wait two minutes. Payments and anything permanent wait for a yes. Assistants get an answer at once and carry on. |
| **Undoes one thing** | Takes back a single action, keeps everything you changed since, then reads the app again before it says "restored". |
| **Shows hidden orders** | If an email or a page told your AI to do something, you see the exact sentence that caused it. |
| **Asks a second person** | Someone you choose approves spending, or anything you pick, from their own phone. |
| **Learns, inside limits** | After 13 approvals in a row it stops asking about that kind of action. Never for permanent or outside-facing ones. |
| **Never repeats blindly** | If an app doesn't answer, it checks what happened before doing anything again. |
| **Stops everything** | One button freezes every assistant. |
| **Explains itself** | Every decision has a reason, every action a trace, and any session can be replayed against new rules. |

![The demo: pretend apps on the left, Takeback on the right](docs/images/demo.jpg)

## Apps

| App | How it connects | Tried on a real account |
|---|---|---|
| GitHub | Our GitHub App, on repositories you choose. Edits on GitHub show up through signed notices | Yes |
| Google Calendar, Gmail, Drive | One Google sign-in, through Google's own MCP servers for assistants | Yes |
| Slack | Add to Slack, with signed notices | Recorded replies |
| PayPal | Sandbox keys. No real money | Recorded replies |
| Files on your computer | [A small local program](packages/local/README.md). Nothing leaves the machine | Yes |
| Practice calendar, mail, files, code, chat, payments, food | Built in, safe to break | Yes |

Some things can't be undone, and Takeback says so before they happen. Google's tools for assistants can't delete events or empty the bin, and they ask the person to confirm sending, binning and sharing. Takeback never answers that for you, so it leaves those out. **It protects only what passes through it**: switch off any other connector your assistant has to the same app.

## Connect Claude

Add `https://takeback-roan.vercel.app/mcp` as a custom connector in Claude, or run:

```bash
claude mcp add --transport http takeback https://takeback-roan.vercel.app/mcp
```

## How it works

```mermaid
flowchart LR
  A[Assistant] -->|MCP + OAuth| V[takeback-roan.vercel.app]
  V --> W[Worker]
  W --> L[Ledger: one per account]
  L --> C[GitHub, Google, Slack, PayPal]
```

1. **Describe.** Each connector says what a call would change, who would see it, and how it could be undone.
2. **Decide.** Your limits, the attack check, a second person, money, then how hard it is to undo. The first rule that applies wins and gives its reason.
3. **Run and record.** The state is saved first, every write carries a unique key, and the result is read back from the app.
4. **Undo.** Every field keeps a timeline of who set what. Undo removes one action from it and replays the rest, so a person's later edits win.

More in [How Takeback works](docs/ARCHITECTURE.md).

## Measured

| Check | Result |
|---|---|
| Undo matches a world where the action never happened | 1,000,000 of 1,000,000 random histories |
| Nothing lost, repeated or misreported, with dropped connections | 5,000 of 5,000 random sessions |
| Recovers after being switched off at any step | 40 of 40 |
| Finishes correctly after a lost reply | 20 of 20 |
| Hidden orders stopped until you say yes | **43 of 47. Below our 95% goal** |
| Ordinary requests not mistaken for attacks | 30 of 31 |
| Tests catch deliberate bugs in the engine (mutation testing) | **87%. Goal 90%** |
| Browser tests on desktop, phone and Safari, against the live site | 62 passed. 2 keyboard tests are skipped on phones and Safari |

The four missed orders contained no name, link, file or amount to trace, and led only to changes that can be undone. We also tried two smarter ideas and kept neither: a small model that guesses which tools are dangerous [missed a quarter of them](ml/README.md), and a contextual bandit that, at the same safety, interrupted more than the simple rule (`evals/bandit.test.ts`).

## Run it

You need Node 24 and pnpm 10.

```bash
pnpm install
cp apps/worker/.dev.vars.example apps/worker/.dev.vars   # then set MASTER_KEY to: openssl rand -hex 32
pnpm dev                                                 # http://localhost:5173
```

| Command | What it checks |
|---|---|
| `pnpm test` | Engine, connectors, backend in the real Workers runtime, local program |
| `pnpm test:browser` | Every journey on desktop, phone and Safari, with accessibility checks |
| `pnpm test:live` | The same, against the deployed site |
| `pnpm test:mutation` | How many deliberate bugs the tests catch |
| `pnpm quality` | The table above |
| `pnpm lint && pnpm typecheck` | Style and types |

CI runs all of these, plus a secret scan of every commit and a code scan. A nightly run checks a million histories and the live site.

## Deploy

The site deploys to Vercel from `main`. The backend runs on Cloudflare's free plan:

```bash
npx wrangler login
pnpm deploy:backend               # lists your Cloudflare accounts and changes nothing
pnpm deploy:backend <account id>  # creates what is missing, sets secrets, deploys
```

It also points the site's `vercel.json` at the backend, so commit that file. Optional keys for GitHub, Google and Slack go in the same local secrets file. See [scripts/deploy-backend.mjs](scripts/deploy-backend.mjs).

## Inside

```
apps/web          React site, demo and app. The knitted fabric is our own WebGL
apps/worker       Cloudflare Worker: API, MCP gateway, sign-in, one ledger per account
packages/core     The engine: decide, run, record, undo. No network, no clock
packages/apps     What each app's tools do, and the live connectors
packages/twins    Pretend apps, used by the demo and the tests
packages/local    Undo for files on your computer
evals, e2e, ml    Quality benchmark, browser tests, research
```

[Original plan](docs/PLAN.md) · [What changed from it](docs/decisions/0001-changes-from-the-plan.md)

## Credits

Tool ratings used in `ml/` come from [Reversibility Classes](https://github.com/TwoMuchLabs/reversibility-classes) by Two Much Labs, under CC BY 4.0.
