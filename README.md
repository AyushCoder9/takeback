# Takeback

**See what your AI is about to do. Stop it, or take it back.**

[**Try the demo**](https://takeback-roan.vercel.app/demo). No account needed.

> **Status:** the demo is live. The app opens as a preview on sample data. Accounts and assistant connections work locally, but their backend is not online yet.

![The Takeback home page](docs/images/home.jpg)

AI assistants now change calendars, send messages and move money. When one gets something wrong, "restore everything" also wipes out the work you did since. Takeback sits between the assistant and your apps. It holds risky actions until you decide, and it can undo a single action while keeping your later edits.

## What it does

- **Holds what can't be taken back.** Messages wait two minutes. Payments and permanent changes wait for a yes.
- **Undoes one thing.** Your own later edits stay, and the result is read back from the app before it says "restored".
- **Shows hidden orders.** If an email or file told your AI to do something, you see the exact text that caused it.
- **Asks a second person** when you want one, for example before spending.
- **Learns what you always approve**, but never past a limit you set.
- **Handles lost replies.** If an app doesn't answer, it checks what happened instead of trying again blindly.
- **Stops everything** with one button.

![The demo: pretend apps on the left, Takeback on the right](docs/images/demo.jpg)

## Measured, including the misses

| Test | Result |
|---|---|
| Undo matches a world where the action never happened | 1,000,000 of 1,000,000 random histories |
| Nothing lost, repeated or misreported, with dropped connections | 5,000 of 5,000 random sessions |
| Recovers after being killed at any step | 40 of 40 |
| Finishes correctly after a lost reply | 20 of 20 |
| Hidden orders stopped until you say yes | **43 of 47. Below our 95% goal** |
| Ordinary requests not mistaken for attacks | 30 of 31 |
| Changes that didn't need to interrupt you | 46 of 55 |

These run on pretend apps and attack cases we wrote ourselves. The four missed orders were too vague to trace to their source, and led only to changes you can undo. Run them yourself with `pnpm quality`.

We also trained a small model to spot dangerous tools by name. It missed a quarter of them, [so we left it out](ml/README.md).

## What works today

| App | State |
|---|---|
| Practice calendar, mail, files, code, chat, payments, food | Working, in the demo and in accounts |
| Files on your computer | Working, [runs entirely on your machine](packages/local/README.md) |
| GitHub, Slack, PayPal sandbox | Built and tested against recorded replies. **Not yet tried on real accounts** |
| Google Calendar, Gmail, Drive | Not built. Practice versions only |

Takeback protects only what passes through it. If your assistant also has a direct connection to an app, those changes can't be held or undone.

## Run it

You need Node 24 and pnpm.

```bash
pnpm install
cp apps/worker/.dev.vars.example apps/worker/.dev.vars   # then fill in MASTER_KEY
pnpm dev                                                 # http://localhost:5173
```

| Command | What it checks |
|---|---|
| `pnpm test` | Engine, connectors, backend and local program |
| `pnpm test:browser` | Whole journeys on desktop, phone and Safari, plus accessibility |
| `pnpm quality` | The table above |
| `pnpm lint && pnpm typecheck` | Style and types |

## Inside

```
apps/web         React site, demo and app. The knitted fabric is our own WebGL
apps/worker      Cloudflare Worker: sign-in, API, MCP gateway, one ledger per account
packages/core    The engine: decide, run, record, undo. No network or clock
packages/apps    What each app's tools do, and the live connectors
packages/twins   Pretend apps, used by both the demo and the tests
packages/local   Undo for files on your computer
evals, e2e, ml   Quality tests, browser tests, research
```

The demo runs the same engine as the real product. [How it works](docs/ARCHITECTURE.md) · [Original plan](docs/PLAN.md) · [What changed from it](docs/decisions/0001-changes-from-the-plan.md)

## Deploy

The site deploys to Vercel from `main`. For the backend, on Cloudflare's free plan:

```bash
npx wrangler login
pnpm deploy:backend               # lists your accounts, changes nothing
pnpm deploy:backend <account id>
```

It creates the database, key store and secrets, deploys, and points the site at the new backend. Then commit `apps/web/vercel.json` and push. Running it again is safe.

## Credits

Tool ratings used in `ml/` come from [Reversibility Classes](https://github.com/TwoMuchLabs/reversibility-classes) by Two Much Labs, under CC BY 4.0.
