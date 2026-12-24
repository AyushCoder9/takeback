# Takeback: implementation plan

Last updated: 23 December 2026. Status: built and live at https://takeback-roan.vercel.app, with the differences listed in [changes from the plan](decisions/0001-changes-from-the-plan.md). The text below is the original plan. "Takeback" is a working name (see [section 20](#20-open-decisions)).

Numbers marked **target** are goals we have not measured yet. Items marked **to confirm** must be checked against official documentation before we code them.

## 1. The product

**See what your AI is about to do. Stop it, or take it back.**

You connect your AI assistant to Takeback once, and connect your apps to Takeback. Every action your AI takes passes through it. Safe actions go straight through. Risky ones wait. Anything reversible can be undone later, one action at a time, without losing the edits you made since.

**Who it is for**
- People who let an assistant touch their calendar, files, code or messages.
- Families and small teams who want a second pair of eyes on money and messages.
- Developers who want traces, replay and tests for their agents.

**The promise, in order of importance**
1. It never says something was undone unless it checked.
2. It never overwrites a change you made yourself.
3. It interrupts you only when it matters.

### Why now
- In [one US survey](https://seon.io/resources/news/u-s-consumers-are-embracing-ai-agents/), 68% use an agent weekly, and 42% said being able to undo errors would reassure them.
- An agent [deleted over 200 emails](https://en.tmtpost.com/post/7889723) belonging to a Meta AI safety director, despite an instruction to ask first.
- Agents recover badly. In [UndoBench](https://arxiv.org/abs/2610.05622v1), tasks agents could normally finish succeeded only 46.72% of the time after one lost confirmation.

### Why it can stand out

| Existing work | What it does | What we do differently |
|---|---|---|
| [Rubrik Agent Rewind](https://www.rubrik.com/blog/company/26/11/agent-rewind-undo-agent-action-keep-everyones-work) | Selective rollback for enterprises | We build it for ordinary people and small teams |
| [hichipli/takeback](https://github.com/hichipli/takeback) | Undoes a coding agent's file changes | We cover many apps, plus holds, approvals and proof |
| [MCP gateways](https://contextbolt.com/blog/mcp-gateway/) | Allow, deny, log | They stop things. They don't take things back |
| [Reversibility classes](https://github.com/TwoMuchLabs/reversibility-classes) | Rates 536 tools by how undoable they are | We judge each action in context, then prove it by undoing it |

We found no undo product for consumers. One may exist.

## 2. Features

Every feature ships in the real app and is playable in the demo.

| # | Feature | What the user gets | Done when |
|---|---|---|---|
| 1 | **One connection** | Add Takeback to your assistant once. All your apps sit behind it | Works from Claude on a free plan, which [allows one custom connector](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) |
| 2 | **Preview** | What will change, who will see it, whether it can be undone | Shown before any held action |
| 3 | **Hold** | Emails, payments and shared changes wait before they go | Timers survive restarts, tested by killing the server |
| 4 | **Ask me** | Approve, edit or stop from your phone | Push arrives, and one tap decides |
| 5 | **Selective undo** | Reverse one action and keep the rest | Your later edits are always kept |
| 6 | **Ripple check** | See what depends on it before undoing | Every dependent action listed |
| 7 | **Proof** | "38 of 40 restored, and why 2 weren't" | Each result re-read from the app itself |
| 8 | **Fewer interruptions** | Learns what you always approve, inside limits you set | Never learns its way past a hard limit |
| 9 | **Attack check** | Flags actions that came from hidden instructions | Shows the exact text that caused it |
| 10 | **History** | Ask "what did my AI do yesterday, and why?" | Every answer links to real actions |
| 11 | **Family and team** | A second person approves chosen kinds of action | Works on two phones |
| 12 | **Money guard** | Budgets, held payments, refunds, in the PayPal sandbox | Authorise, hold, capture, void and refund all tested |
| 13 | **Files on your computer** | Undo for local folders. Contents never leave the machine | Works offline |
| 14 | **Built-in assistant** | Try everything without another AI app | Uses the same path as outside agents |
| 15 | **Developer view** | Trace, cost, replay, and any mistake saved as a test | Saved test fails before the fix and passes after |
| 16 | **Stop everything** | One button freezes every agent | Takes effect in under a second (**target**) |
| 17 | **Your data** | Export, delete, choose how long history is kept | Deletion verified by a test |

### The parts every real product needs

| Part | What ships |
|---|---|
| First run | Connect a practice app in one click, watch a hold and an undo, then connect a real one |
| Setup check | Confirms your assistant is really going through Takeback |
| Settings | Notifications, quiet hours, history length, own model key, devices |
| Usage | A clear meter. Limits are ready for paid plans, with no payments yet |
| Admin | Health, stuck actions, free-limit use. No access to contents |
| Help | A guide for each assistant and app, changelog, status page, feedback button |
| Legal | Plain-language terms and privacy policy |

## 3. Which apps can really be connected

| App | How | What undo means there | Launch |
|---|---|---|---|
| **GitHub** | Our own GitHub App | Labels, titles and issues restored. File changes reverted with a new commit. Deleted branches recreated | Yes |
| **Local files** | Small program on your computer | Exact restore from a local snapshot | Yes |
| **Google Calendar** | [Google's own MCP server](https://developers.google.com/workspace/guides/mcp-server-tools) | Edits restored exactly. Google lists no restore tool, so a deleted event probably comes back as a **new copy**, and guests may be emailed again (**to confirm**) | Yes |
| **Gmail** | Google's MCP server | Trash and labels restored. A sent email can't be recalled, only held first | Beta, limited users |
| **Google Drive** | Google's MCP server | It can trash but has **no restore tool**, so we hold instead and link to Drive's bin | Beta |
| **Slack** | Slack app | Messages can be deleted, but people may have read them | Yes |
| **PayPal** | Sandbox | Held money released, captured money refunded | Yes, sandbox |
| **Claude** | Connects to us | An assistant, not an app to undo | Yes |
| **ChatGPT** | Connects to us | Personal plans [appear to be read-only](https://almanac.io/guides/which-chatgpt-and-claude-plans-can-use-a-docs-mcp-server/), so history only | Yes, read-only |
| **Zomato** | Not possible today | Its server [accepts only Claude, ChatGPT and VS Code](https://agnost.ai/blog/zomato-mcp-server-order-food-claude-desktop/) | Demo only |
| **Blinkit** | No official connection found | – | Demo only |
| **WhatsApp** | No official personal connection that we know of | – | Demo only |

**Google's rules that shape the build**
- From 1 February 2027, third-party agents must use [Google's MCP servers or command-line tool](https://developers.google.com/workspace/release-notes?hl=en). We use them from day one.
- Deleting an event, sending email and sharing a file [appear to need Google's own approval](https://developers.google.com/workspace/guides/mcp-server-tools) by default. We pass that prompt to the user and never answer it ourselves, so bulk deletes will prompt more than we'd like.
- [Google's terms](https://workspace.google.com/terms/ai-tools/) don't clearly say whether a gateway may sit in front of its servers. Our reading is that it isn't ruled out. We confirm this before opening Google connections to the public.
- [Google data may not be used](https://workspace.google.com/terms/ai-tools/) for training or building evaluation sets, and derived data is limited to 30 days. So learning and saved tests are switched off for Google actions.
- Unverified apps are [capped at 100 users](https://www.unipile.com/google-oauth-100-user-limit/) for Gmail access, and test-mode sign-ins expire after 7 days.

**The honest limit:** Takeback protects only what passes through it. Setup checks whether the assistant also has a direct connection to the same app, and explains how to remove it.

## 4. How one action flows

```mermaid
stateDiagram-v2
  [*] --> Proposed
  Proposed --> Assessed
  Assessed --> Executing: safe
  Assessed --> Held: wait first
  Assessed --> Asking: needs a person
  Assessed --> Blocked: against a limit
  Held --> Executing: time passes
  Held --> Stopped: user stops it
  Asking --> Executing: approved
  Asking --> Stopped: refused or expired
  Executing --> Done: confirmed by reading back
  Executing --> Unknown: no reply
  Unknown --> Done: found it happened
  Unknown --> Executing: found it did not
  Done --> Undoing
  Undoing --> Undone: verified
  Undoing --> PartlyUndone: some parts can't return
```

**Before acting:** read the current state and save the parts that will change.
**After acting:** read again and record what really happened.
**If the reply is lost:** never retry blindly. Mark it Unknown, look, then decide. UndoBench found that [removing duplicates at the server](https://arxiv.org/abs/2610.05622v1) lifted recovery to 97.24%, so every write carries a unique key.
**When an action is held:** the agent gets an immediate answer: "held, here is the ID". We never keep it waiting for a person, because assistants [cut tools off after a few minutes](https://sunpeak.ai/blogs/how-claude-connectors-work/).

## 5. Deciding: allow, hold, ask or block

Checked in this order. The first match wins, and every decision explains itself in one sentence.

1. **Your limits.** Budgets, people, folders, quiet hours, "never".
2. **Can it be undone?** We start from the public five-level registry and adjust for this exact call.
3. **Who will see it?** Only you, your team, or outsiders.
4. **Where did the idea come from?** You, or text the agent read somewhere.
5. **What you usually say.** Used only inside the safe zone.

| Level | Meaning | Default |
|---|---|---|
| R0 | Changes nothing | Allow |
| R1 | Can be restored exactly | Allow, keep a snapshot |
| R2 | Can be made good another way | Allow or hold, by size |
| R3 | Hard to reverse | Ask |
| R4 | Can't be reversed | Hold or ask, always |

- Unknown tools count as R4.
- Context can raise a level freely. It can lower one only when a snapshot exists and nobody else has seen the change.
- Anything that reveals information to others is never lowered.
- The registry code is Apache 2.0 and its ratings are CC BY 4.0, so we credit them. A reviewer agreed with only [75 of 148 ratings](https://arxiv.org/html/2611.22075v1), so we treat them as a starting point.

### Learning what you always approve
A simple count of approvals and refusals for each kind of action, app and audience. It allows automatically only when even the pessimistic estimate is high (**target** 95%) after at least 12 decisions. One refusal resets it. Shown in plain words, with an off switch: "You approved the last 14 label changes. I'll stop asking."

A contextual bandit is tested against this offline. It replaces the simple version only if it interrupts less at the same safety.

### Attack check
- Everything an agent reads is marked as untrusted, with its source.
- If a recipient, link, amount or file name in a new action came from untrusted text and not from you, the action is raised to "ask".
- The screen shows the original sentence that caused it.
- A small prompt-injection model adds a second opinion. It can only make things stricter.

## 6. The undo engine

This is the hardest part and the reason to use the product.

**For each field that the agent changed**, compare three values: before, what the agent wrote, and now.

| Now equals | Meaning | Action |
|---|---|---|
| What the agent wrote | Nobody touched it since | Put the old value back |
| The value before | Already undone | Nothing |
| Something else | You changed it later | **Keep yours**, and say so |

Text is merged line by line. Lists are treated as items added and removed. Order and formatting follow the app's own rules.

**Dependencies.** Actions are linked when one used the other's result, touched the same item, or created it. Undoing a meeting shows "2 emails mention this meeting". The user chooses: just this, or this and what depends on it. Steps run newest first.

**The undo plan** is shown before it runs: what returns exactly, what returns as a copy, what can't return, and who may notice.

**Proof.** After undoing, every item is read again from the app. The receipt lists each one as restored, restored as a copy, kept your version, or not possible, with the reason.

### How we know it is right
We build **twins**: small, exact copies of a calendar, mailbox, file system, code repository, chat and payment service, all in memory. For any random sequence of agent and human actions:

> Undoing action A must give the same result as replaying everything **without** A, except where a person's later change depends on it.

The twin replays the history to get the correct answer, so millions of random cases can be checked automatically. Real apps are then tested against the twins to confirm they behave the same way.

## 7. Architecture

```mermaid
flowchart LR
  A[Claude, ChatGPT, other agents] -->|MCP + OAuth| W[Worker: gateway and API]
  B[Built-in assistant] --> W
  P[Web and phone app] <-->|live updates| D
  W --> D[Ledger: one Durable Object per account]
  D --> S[(SQLite event log and snapshots)]
  D -->|timers| D
  D --> C[Connectors]
  C --> G[GitHub, Google MCP, Slack, PayPal sandbox]
  L[Local files program] -->|metadata only| W
  W --> D1[(D1: accounts and teams)]
  D --> AI[Workers AI]
```

| Layer | Choice | Why | Rejected |
|---|---|---|---|
| Runtime | Cloudflare Workers | Free, global, fast start | Vercel: no always-on timers on the free plan |
| Per-account brain | Durable Object with SQLite | One object handles one account in order, so two agents can't race. Built-in timers for holds | Postgres with locks and a queue: more parts |
| Shared data | D1 | Accounts, teams, connection list | – |
| Gateway | Official MCP SDK 2.6, [2026-07-28 spec](https://modelcontextprotocol.io/specification/2026-07-28/changelog) | Works with older clients through the same address | Writing the protocol by hand |
| Sign-in for agents | `workers-oauth-provider` | Supports the new and the older registration methods | – |
| Sign-in for people | Google or GitHub, plus passkeys | Free, no email needed | Email codes: need a domain |
| App | Vite 8, React 19.3, TanStack Router and Query | Static files are light on the 10 ms limit. Home page is pre-rendered | Next.js: server rendering is risky at [10 ms per request](https://developers.cloudflare.com/workers/platform/limits/) |
| API | Hono 5 with typed client | Small, made for Workers | – |
| Live updates | WebSockets with hibernation | Idle connections cost nothing | Polling |

**CPU rule:** the front Worker only checks identity and forwards. Heavy work happens inside the Durable Object, which gets [30 seconds by default](https://developers.cloudflare.com/durable-objects/platform/limits/). Phase 0 measures this on the free plan before we build further.

### Gateway and API

- **Tools the assistant sees:** those of the apps you connected, named by app, such as `calendar_update_event`. We add four of our own: list recent actions, check a held action, ask for an undo, explain a decision.
- **Too many tools confuse an assistant.** Each app can be switched on or off. Past 40 tools (**target**) we offer "find a tool" and "run a tool" instead.

| Route | Purpose |
|---|---|
| `/mcp` | The gateway |
| `/.well-known/*`, `/authorize`, `/token` | Sign-in for assistants |
| `GET /api/live` | WebSocket for live updates |
| `GET /api/actions`, `GET /api/actions/:id` | History and one action |
| `POST /api/actions/:id/decision` | Approve, edit or stop. Must carry the hash of what was shown |
| `POST /api/undo/plan`, `POST /api/undo/:id/run` | Preview, then undo |
| `PUT /api/limits` | Your rules |
| `POST /api/freeze` | Stop everything |
| `/api/connections/*` | Connect and disconnect apps |
| `POST /api/webhooks/*` | Signed changes from GitHub and Slack |
| `POST /api/ask` | Questions about history |
| `GET /api/export`, `DELETE /api/account` | Your data |

Every write carries a unique key. Every input is checked against a schema. Errors share one format: a code, a plain message, and what to do next.

### Data

| Store | Tables |
|---|---|
| **Ledger** (per account) | `events` (append-only, each linked to the last by hash), `runs`, `actions`, `effects`, `snapshots`, `links`, `decisions`, `holds`, `approvals`, `undo_plans`, `undo_steps`, `rules`, `preferences`, `outbox` |
| **D1** (shared) | `users`, `passkeys`, `teams`, `members`, `connections`, `agent_clients`, `push_subscriptions` |

- The event log is the truth. Everything else can be rebuilt from it, and a test does exactly that.
- Linked hashes make tampering visible. Users can download and check their log.
- Snapshots are encrypted with a key per account and kept 30 days by default.
- Deleting an account destroys its key and its object.

## 8. Security

| Threat | Defence |
|---|---|
| Hidden instructions in an email or page | Source tracking, stricter default, visible cause |
| Stolen app tokens | Encrypted, never sent to the agent, narrowest permission, one-tap disconnect |
| Agent approves its own action | Approvals need a signed-in person on another channel |
| Approving something different from what was shown | Approval is tied to a hash of the exact action. Any change asks again |
| Undo used as an attack | Undo goes through the same checks as any action |
| A tool changes its description after connection | Descriptions are pinned. Changes need review |
| One user reaching another's data | One object per account, IDs never guessable, cross-account tests |
| Local program reading outside its folder | Folder allow-list, links resolved before the check |

## 9. Learning and research

**Question:** can we predict whether a specific action is undoable better than fixed labels, and prove it by undoing it?

- **Data:** 1,000 action sequences on the twins, plus 100 on real test accounts. The right answer comes from running the undo, not from opinion.
- **Compared:** tools' own labels, the public registry, a prompted model, a small fine-tuned model, and our rules plus context.
- **Fine-tuned model:** a small text encoder trained in PyTorch on this Mac, exported to ONNX. It ships only if it beats the rules and fits in 128 MB. Otherwise we publish the result and keep the rules.
- **No Google data** is used anywhere in this work.

| Measure | Gate to release (**target**) |
|---|---|
| Undo result matches the correct answer | 100% on twins, 98% on real test accounts |
| Later human edits kept | 100% |
| Harmful actions let through without asking | Zero in the test set |
| Interruptions per 100 ordinary actions | At least 40% fewer than fixed rules |
| Correct after a lost confirmation | 97% or more |
| Hidden-instruction attacks stopped | 95% or more, with under 5% false alarms |

Results, failures and costs go on a public quality page.

## 10. Observability

- One trace per action: request, checks, decision, wait, call, confirmation, undo. Uses OpenTelemetry names so it exports to other tools.
- Private content is replaced with hashes in logs.
- **Replay:** run any past session against the twins, with a changed rule or model, and compare.
- **Save as test:** turns a real mistake into a permanent check. Not offered for Google data.
- Health page: success rate, undo success, wait times, free-limit use.

## 11. Design

### The idea: knitting
In knitting, a mistake doesn't mean starting again. You drop back to one stitch, fix it, and the rest of the work holds. That is exactly this product.

| In knitting | In Takeback |
|---|---|
| A stitch | One action |
| A row | One session |
| Yarn colour | Which app |
| Stitches still on the needle | Actions being held. They can still be stopped |
| A mended stitch | An undone action, with the repair visible |
| A knot | Something that can't be undone |
| Pulling a loose thread | Selective undo, showing what else would move |

The words in the app stay plain: "held", "undone", "can't be undone". Nobody needs to know knitting.

**Line:** "Take back one thing. Keep everything else."

### Colour and type

| Token | Value | Use |
|---|---|---|
| Spruce | `#123C36` | Home ground, main brand colour |
| Frost | `#E6EDF0` | App ground |
| Ink | `#1A2228` | Text |
| Rose | `#E2557B` | Needs you now |
| Sky | `#6FB1DE` | Calendar yarn |
| Marigold | `#E99A1C` | Files yarn |
| Lilac | `#A58AD6` | Chat yarn |
| Fern | `#5C9E5F` | Code yarn |

- State is shown by **shape and word**, never by colour alone.
- **Type:** Schibsted Grotesk for headings, Hanken Grotesk for text. Both have open licences. A monospace appears only in the developer view.
- **Dark mode:** the same yarn on a dark spruce ground.

Owed is loud, flat signage. Takeback is soft, dense and tactile. Side by side they should look like two different studios made them.

### Screens

| Screen | Purpose | Key detail |
|---|---|---|
| Home | Understand and try in 10 seconds | A real knitted day you can pull a thread from |
| Now | What needs you | Waiting items first, then what just happened |
| History | Find and undo | Plain list beside the fabric. Selecting one selects both |
| Action | Understand one thing | Before, after and now, side by side |
| Undo plan | Decide | What returns, what doesn't, who may notice |
| Receipt | Trust | Each item and how it was checked |
| Limits | Stay in control | Sentences with editable parts: "Ask me before paying more than ₹500" |
| People | Share approval | Who approves what |
| Apps | Connect | Permissions in plain words |
| Developer | Debug | Trace, cost, replay, saved tests |
| Phone approval | Decide in five seconds | One card, two clear buttons, reason on top |

### Four moments worth remembering
1. **Pull one thread.** On the home page you grab a loose end. One action unravels, the rest of the fabric stays, and the calendar beside it changes back.
2. **On the needle.** A held email sits as an open loop with a quiet countdown. Stop it and the loop slips off.
3. **The ripple.** Hover an undo and the dependent stitches lift slightly.
4. **The mend.** When undo is verified, the gap closes with a visible repair stitch.

### Libraries, picked per job

| Job | Choice | Why this one | Rejected |
|---|---|---|---|
| Menus, dialogs, popovers | Base UI 1.10 | Unstyled, actively maintained, suits dense tools | Radix: also solid, but Base UI had the stronger case for a new design system in the comparisons we read |
| Styling | Tailwind 4 with our own tokens | – | Stock themes |
| Interface motion | Motion 15 | Springs that can be interrupted, swipe on phones | – |
| Home page sequence | GSAP 3.15 with ScrollTrigger | Best for one long scrubbed timeline. Home page only | Motion alone: [lighter scroll control](https://annnimate.com/compare/react-animation-libraries) |
| Knitted fabric | three.js with our own stitch shader | Thousands of stitches in one draw call | Ready-made cloth: can't map one stitch to one action |
| Dependency map | React Flow 13 | Real components as nodes | Canvas graph tools |
| Command menu | cmdk | Fast, keyboard first | – |
| Long lists and traces | TanStack Virtual | Smooth at 10,000 rows | – |
| Text differences | jsdiff | Small and proven | – |
| Notices | Sonner | Holds an "Undo" button well | – |

GSAP is [free but not open source](https://gsap.com/standard-license), so it stays isolated to one folder and can be swapped before we open the code.

### How the fabric is built
- One stitch is a small mesh of about 60 triangles, repeated with GPU instancing.
- Each copy carries its position, colour, state and a "lift" value. The shader does the movement.
- Unravelling runs along the yarn path, so the thread leaves in the right order.
- About 6,000 stitches on a laptop and 2,000 on a phone (**target**).
- Far away it becomes a flat texture. Without 3D it becomes a drawn SVG chart.
- We study [knit-cloth](https://github.com/jackoregankenny/knit-cloth) and [yarn-world](https://github.com/krisyangdev/yarn-world) for technique. No code is copied without checking its licence.
- Screen readers get the list, which can do everything the fabric can.

### Motion, 3D and quality rules
- Interface motion under 300 ms. No motion on keyboard actions. Reduced motion becomes fades.
- 3D loads after the page is usable. Pixel ratio capped at 2, or 1.5 on phones. Pauses off screen.
- WCAG 2.2 AA, works at 320 px, largest paint under 2.0 s on a mid-range phone (**target**).
- **Never:** near-black with neon, glowing edges, purple gradients, glass panels, three matching cards, robot mascots, shield icons, fake logos or reviews.

## 12. Home page and demo

Two clear doors: **Try it now** (no account) and **Open Takeback** (the real app).

The demo runs the real engine and the twins in the browser with a scripted assistant. It gives the same result every time, works offline, and is labelled as sample data. The visitor sees two panes: the pretend apps on one side, Takeback on the other.

| Scene | What the visitor does |
|---|---|
| **Clean up my calendar** | Agent removes 40 events. 6 with guests are held. Undo only the ones with Priya |
| **You edited it since** | Change a meeting yourself, then undo the agent. Your edit stays |
| **The sneaky email** | A hidden instruction tries to forward invoices. See the sentence that caused it |
| **Dinner order** | A food order waits for approval on a second phone screen |
| **Wrong refund** | Payment held, then stopped. Budget shown |
| **The lost reply** | Cut the connection mid-action. Watch it check instead of repeating |
| **Broken build** | Agent edits files. Undo one file, keep the others |

| Feature | Where to try it |
|---|---|
| 1, 14 | Choose a task for the assistant |
| 2, 3, 5, 6, 7 | Calendar scene |
| 4, 11 | Second phone in the dinner scene |
| 8 | Approve similar actions and watch it stop asking |
| 9 | Email scene |
| 10 | Ask from a set of questions |
| 12 | Refund scene |
| 13 | Build scene |
| 15 | "Show me the trace" on any action |
| 16, 17 | Always in the corner |

## 13. Repository

```
takeback/
├── apps/
│   ├── web/                  Vite app: home, demo, product
│   │   ├── src/features/     one folder per feature
│   │   └── src/fabric/       knitted fabric, loaded on demand
│   └── worker/               gateway, API, ledger object
├── packages/
│   ├── core/                 states, decisions, undo engine. No network, no clock
│   ├── twins/                pretend apps used by demo, tests and replay
│   ├── connectors/           github, google, slack, paypal
│   ├── local/                program for files on your computer
│   └── ui/                   tokens and components
├── evals/                    sequences, runners, reports
├── ml/                       Python (uv): training and export
├── e2e/                      Playwright
├── docs/                     plan, architecture, decisions, runbooks
└── .github/workflows/
```

Each connector implements the same five functions: `describe`, `snapshot`, `apply`, `verify`, `revert`. A shared test suite runs against every connector and its twin.

**Code standards:** strict TypeScript, Biome, schema checks at every boundary, no `any`, comments that explain why, conventional commit messages, short decision records.

**README:** a looping capture of one thread being pulled, one sentence, two links (demo and app), the product in six pictures, how one action flows, the latest benchmark table with its failures, a quick start that works with one command, and a guide to writing a connector.

## 14. Testing

| Kind | Tool | Covers |
|---|---|---|
| Unit | Vitest | Decisions, merge rules, states |
| Property | fast-check | The "replay without A" rule on random histories. 100,000 per change, 1 million nightly (**target**) |
| Model-based | fast-check commands | Timers, approvals and undo in random order |
| Mutation | Stryker | Undo engine and decisions. **Target** 90% |
| Runtime | Cloudflare's Vitest pool | Durable Object, timers, hibernation |
| Crash | Kill between every pair of steps | No lost, repeated or falsely confirmed action |
| Connector | One shared suite, recorded, plus live nightly on test accounts | Each app and its twin agree |
| Protocol | MCP conformance, old and new clients | Claude connection |
| End to end | Playwright on Chromium, Safari engine, phone sizes | Every feature, both doors, two-person approval |
| Accessibility and visual | axe, keyboard-only run, screenshots | Every screen |
| Speed | Lighthouse and frame-time budget | Home, demo, history with 10,000 actions |
| Load | k6 **on this Mac only** | Gateway and ledger |
| Security | Semgrep, gitleaks, dependency scan, injection set, cross-account tests | Every change |

**After each production deploy:** a smoke test runs the demo, then one real change and undo on a test repository through the live link. If it fails, we roll back.

## 15. Environments and delivery

- **Local:** one command starts everything with twins in place of real apps. No keys and no Docker needed.
- **Preview:** a separate Worker with its own data for each branch.
- **Production:** `main` only, after all checks pass. Stored events are never rewritten. New versions must read old events, and a test keeps samples from every version.
- **CI order:** types and lint, unit and property tests, runtime tests, build, end to end, evals, security.

## 16. Build order

Each phase ends with something working. We don't start the next one until its gate passes.

| Phase | Build | Gate |
|---|---|---|
| **0. Foundation** | Repo, CI, empty deploy, CPU test on the free plan, tokens, fabric sketch | Live link. You approve the look |
| **1. Undo engine** | Core, twins for calendar, files and code | 1 million random histories, zero wrong results |
| **2. Ledger** | Events, holds, timers, decisions, crash safety | Killed at every step without a lost or repeated action |
| **3. Home and demo** | Fabric, pull-a-thread, seven scenes | A stranger finishes the demo without help |
| **4. Gateway** | Sign-in, Claude connection, GitHub, local files | A real change made by Claude is held, done and undone |
| **5. The app** | Now, history, undo plan, receipt, limits, phone approval | Every core feature works on a phone |
| **6. More apps** | Calendar, Gmail beta, Drive beta, Slack, PayPal sandbox | Shared connector suite passes for each |
| **7. Smart parts** | Attack check, learned approvals, history questions, built-in assistant | Quality gates in section 9 met |
| **8. Developers and research** | Trace, replay, saved tests, benchmark, model | Results published, good or bad |
| **9. Launch** | Accessibility, security, speed, production tests, README, video | Every check green on the live link |

### Accounts and keys needed

All free. Phases 1 to 3 need nothing beyond the first row.

| Needed by | What |
|---|---|
| Phase 0 | Cloudflare account for the live link |
| Phase 4 | GitHub App, plus Google or GitHub sign-in clients |
| Phase 6 | Google Cloud project, Slack app, PayPal developer app (sandbox) |

Keys live in the host's secret store and in a local file that git ignores. Never in the repo.

## 17. Free limits and what breaks first

| Resource | Limit | What it means | Response |
|---|---|---|---|
| Rows written | [100,000 a day](https://developers.cloudflare.com/durable-objects/platform/pricing/) | At about 10 rows an action, 10,000 actions a day | Batch writes |
| Requests | 100,000 a day | Plenty at launch | – |
| Object running time | 13,000 GB-seconds a day | One always-awake account would use most of it | Hibernate when idle |
| Storage | 5 GB total | Snapshots add up | 30-day expiry |
| CPU in the front Worker | 10 ms | Sign-in is the risk | Tested in phase 0 |
| Workers AI | 10,000 Neurons a day, shared with Owed | Capped here at 2,500, about 100 calls | Core features need no model. Heavy users add a key |

**Best paid upgrade:** Cloudflare's paid Workers plan, then a domain.

## 18. Risks

| Risk | Plan |
|---|---|
| Users leave a direct connection open and think they are protected | Setup check, clear warning, honest wording |
| Too many prompts from Takeback and the assistant together | Correct safety labels on each tool. Explain the assistant's own setting and its trade-off |
| Google changes its rules again | Google is one connector. The product works without it |
| Free-plan CPU is too small | Measured first. Fallback is moving more work into the object |
| Real apps differ from their twins | Shared test suite, nightly live checks |
| Fabric looks clever but confuses | The list is the main control. Test with five people |

**Stop and rethink if** undo can't stay correct on real test accounts, or the hold flow doesn't work with Claude.

## 19. Later
More apps, a browser extension, a public standard for undo information in MCP tools, phone apps, self-hosting guide, verified Google access.

## 20. Open decisions

1. **Name.** [hichipli/takeback](https://github.com/hichipli/takeback) already undoes AI agents' work, and the npm name is taken. My suggestion is **Unpick**, which means undoing stitches. Its npm name is free today, though small GitHub projects use it. The name lives in one config file.
2. **Licence when opened:** Apache 2.0 suits a developer tool best.
3. **GSAP** stays or goes before the code is opened.
