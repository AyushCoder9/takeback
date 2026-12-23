# Can a small model spot tools that are hard to undo?

**No, not safely enough.** It is not used in the product.

Data: 536 tools on 20 servers from [Reversibility Classes](https://github.com/TwoMuchLabs/reversibility-classes) by Two Much Labs (CC BY 4.0). Its ratings are drafts, and a reviewer agreed with about half of a sample, so treat these numbers as rough. Each server is held out in turn, and the model sees only tool names.

| Method | Right | Dangerous tools called safe | False alarms |
|---|---|---|---|
| Always ask | 28.7% | 0% | 100% |
| Word list | 81.0% | 39.6% | 10.7% |
| Linear model on letters | 80.0% | 43.5% | 10.5% |
| Fine-tuned MiniLM, 3 runs averaged | 86.0% | 25.3% | 9.4% |
| The same, asking above 10% | 85.3% | 12.3% | 15.7% |

The 10% line was chosen after seeing the results, so that last row is optimistic.

```
git clone https://github.com/TwoMuchLabs/reversibility-classes
uv run undoable.py reversibility-classes/registry
```
