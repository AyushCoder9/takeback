# Changes from the plan

| Plan | What we did | Why |
|---|---|---|
| three.js fabric | Our own WebGL2 renderer, about 400 lines | One shape and one shader need no 3D library, and pages load faster |
| GSAP, React Flow, TanStack Query | Left out | The pages didn't need them. Dependencies are a short list, not a graph |
| Undo compares three values | A full timeline per field | Three values gave wrong answers when undos and edits were mixed. Random testing found it |
| Real Google Calendar, Gmail and Drive | Practice versions only | Needs a Google project, and Google's terms on gateways are still unclear |
| Google and GitHub sign-in | Built, but switched off until keys are set | Passkeys and guests work without them |
| Learned approvals at 95% certainty | 80%, which is 13 approvals in a row | 95% would take 58 |
| Contextual bandit | Not built | There is no real usage to learn from yet |
| Prompt-injection model as a second opinion | Not built | The traceable check works without a model. Vague orders are its known gap |
| Fine-tuned undo model | Built and measured, not used | It missed a quarter of the dangerous tools. See `ml/` |
| 100 sequences on real test accounts | Recorded replies instead | Needs accounts and keys |
| Local program sends metadata to the server | Fully local | Simpler, and more private |
| GitHub App and webhooks | You paste a token, and nothing is pushed to us | Simpler to start. Outside edits are found when an action is undone |
| Mutation testing, picture comparison, nightly live checks | Not done | Left for later. One hand-made sabotage check did fail the tests, as it should |
