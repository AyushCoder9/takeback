# How Takeback works

```mermaid
flowchart LR
  A[Claude and other assistants] -->|MCP + OAuth| W[Worker]
  P[Web app on Vercel] -->|/api, passed through| W
  P <-->|live updates| L
  W --> L[Ledger: one Durable Object per account]
  W --> D[(D1: people, passkeys, invitations)]
  L --> S[(SQLite: events, actions, encrypted details)]
  L --> C[Connectors: GitHub, Slack, PayPal sandbox, practice apps]
  F[takeback-files, on your computer] --> E[Same engine, local SQLite]
  B[Demo, in the browser] --> E2[Same engine, in memory]
```

## One engine, four homes
`packages/core` has no network, database or clock. The server, the demo, the local program and the tests all run the same code and only swap what is around it.

## The life of an action
1. **Describe.** The connector says what the call would do, who would see it, and how it could be undone.
2. **Decide.** `policy.ts` checks, in order: stopped, your limits, attack signs, second person, money, other people, how hard it is to undo. The first match wins and gives its reason.
3. **Run.** The current state is saved first. The call carries a unique key.
4. **Read back.** What really changed is recorded, field by field.
5. **If the reply is lost,** the action is *unknown*. We look in the app before doing anything else.

## How undo decides
`merge.ts` rebuilds a timeline of every value a field has had, and who set it. A person's edits are never reported to us, so they show up as gaps: the value we find is not the one we left. Undo removes one action from the timeline and takes the value that remains. The test for this replays a million random histories without the undone actions and compares.

Text is merged by line. Deleted items come back with every earlier undo already applied.

## Rules worth knowing
- Every event links to the last by hash. `rebuild()` recreates all actions from events alone, and a test does it.
- One account is one object, and work is queued, so two assistants can't race. Stop everything skips the queue.
- An approval must quote the hash of what was shown. If the item changed while waiting, it asks again.
- Each account's details are encrypted with its own key, which is locked by `MASTER_KEY`. Losing `MASTER_KEY` loses the details.

## Adding an app
1. Write a spec in `packages/apps/src/specs`: tools, and `describe`.
2. Add its pretend version to `packages/twins`. The demo and engine tests now cover it.
3. Write the live version in `packages/apps/src/live`: `snapshot`, `apply`, `verify`, `revert`. Throw `Rejected` only when nothing happened. Throw anything else when you can't be sure.

## Free limits
| Limit | Roughly |
|---|---|
| 100,000 rows written a day | 7,000 to 8,000 changes a day, at about 13 rows each |
| 100,000 requests a day | Shared by the app, assistants and timers |
| 5 GB stored | Details expire after 7, 30 or 90 days |
| 1,000 KV writes a day | A few hundred assistant sign-ins and refreshes |

The first paid step is Cloudflare's Workers plan. No code changes are needed. Vercel's free plan is for non-commercial use, so move the site to a paid plan before charging anyone.
