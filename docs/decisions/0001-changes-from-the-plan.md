# Changes from the plan

| Plan | What we did | Why |
|---|---|---|
| three.js fabric | Our own WebGL2 renderer, about 400 lines | One shape and one shader need no 3D library, and pages load faster |
| GSAP, React Flow, TanStack Query | Left out | The pages didn't need them. Dependencies are a short list, not a graph |
| Undo compares three values | A full timeline per field | Three values gave wrong answers when undos and edits were mixed. Random testing found it |
| Google Calendar, Gmail and Drive, everything Google offers | Only actions that need no Google confirmation | Takeback never answers Google's confirmation prompt for you, and its servers for assistants can't ask you directly. So no sending, deleting events or binning |
| A separate Worker per branch for previews | One production Worker | Free plan. Local runs and tests cover branches |
| Learned approvals at 95% certainty | 80%, which is 13 approvals in a row | 95% would take 58 |
| Contextual bandit | Built and tested offline, not used | As safe as the simple rule, it asked 59 times per 100 actions against 49. See `evals/bandit.test.ts` |
| Prompt-injection model as a second opinion | Not built | The traceable check works without a model. Vague orders are its known gap |
| Fine-tuned undo model | Built and measured, not used | It missed a quarter of the dangerous tools. See `ml/` |
| 100 sequences on real test accounts | About 15 real changes and undos on GitHub and Google, by hand through the live site | Slack and PayPal still use recorded replies |
| Local program sends metadata to the server | Fully local | Simpler, and more private |
| Hono typed client, TanStack Query | Plain fetch behind one `Client` interface | The demo and the real app share every screen through it |
| Mutation testing at 90% | 87% (undo 85%, decisions 89%) | Measured with Stryker. The gaps left are wording and logging |
| Picture comparison | Not done | Screens are checked by structure, accessibility and width instead. Pixel snapshots differ between machines |
