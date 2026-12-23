import { type Details, same } from "@takeback/core";
import { diffLines } from "diff";
import { cx, plain } from "../ui/kit";

const LONG = ["content", "body", "notes"];

function Lines({ before, after }: { before: string; after: string }) {
  return (
    <pre className="overflow-x-auto rounded-xl bg-sunk p-3 font-mono text-sm leading-relaxed">
      {diffLines(before, after).flatMap((part, i) =>
        part.value
          .replace(/\n$/, "")
          .split("\n")
          .map((line, j) => (
            <div key={`${i}-${j}`} className={cx("whitespace-pre", part.added && "font-semibold text-good", part.removed && "text-need line-through decoration-1")}>
              <span className="inline-block w-5 select-none">{part.added ? "+" : part.removed ? "-" : ""}</span>
              {line || " "}
            </div>
          )),
      )}
    </pre>
  );
}

/** Before, after the action, and right now, for each item it touched. */
export function Changes({ effects }: { effects: Details["effects"] }) {
  return (
    <div className="grid gap-5">
      {effects.map((effect) => {
        const { before, after, now } = effect;
        const names = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])].filter((name) => !same(before?.[name], after?.[name]));
        const moved = !same(now, after);
        return (
          <div key={`${effect.kind}/${effect.name}`} className="grid gap-2">
            <p className="font-semibold">
              {!before ? "Created" : !after ? "Deleted" : "Changed"} {effect.kind} <span className="font-normal text-soft wrap-anywhere">{effect.name}</span>
            </p>
            {before &&
              after &&
              names.map((name) =>
                LONG.includes(name) ? (
                  <Lines key={name} before={String(before[name] ?? "")} after={String(after[name] ?? "")} />
                ) : (
                  <dl key={name} className="grid grid-cols-[5rem_1fr] gap-x-3 gap-y-1 rounded-xl bg-sunk p-3">
                    <dt className="text-soft">Field</dt>
                    <dd className="font-semibold capitalize">{name.replace("_", " ")}</dd>
                    <dt className="text-soft">Before</dt>
                    <dd className="wrap-anywhere">{plain(before[name])}</dd>
                    <dt className="text-soft">After</dt>
                    <dd className="wrap-anywhere">{plain(after[name])}</dd>
                    {!same(now?.[name], after[name]) && (
                      <>
                        <dt className="text-soft">Now</dt>
                        <dd className="font-semibold wrap-anywhere">{now ? plain(now[name]) : "gone"}</dd>
                      </>
                    )}
                  </dl>
                ),
              )}
            {(!before || !after) && (
              <dl className="grid grid-cols-[5rem_1fr] gap-x-3 gap-y-1 rounded-xl bg-sunk p-3">
                {Object.entries(before ?? after ?? {}).map(([name, value]) => (
                  <div key={name} className="contents">
                    <dt className="text-soft capitalize">{name.replace("_", " ")}</dt>
                    <dd className="max-h-40 overflow-auto whitespace-pre-wrap wrap-anywhere">{plain(value)}</dd>
                  </div>
                ))}
              </dl>
            )}
            {moved && <p className="text-[0.95rem] text-soft">{now ? "This has changed since." : after ? "This no longer exists." : "This is back."}</p>}
          </div>
        );
      })}
    </div>
  );
}
