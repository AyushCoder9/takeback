import type { Action } from "@takeback/core";
import { useEffect, useRef, useState } from "react";
import { Loom, type Stitch } from "./loom";
import { woolOf, yarn } from "./yarn";

const SIZE = 19;
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Recent actions as knitting, one stitch each, newest at the top left. The list beside it does everything this can. */
export function HistoryFabric({ actions, chosen, onChoose, rows = 7 }: { actions: Action[]; chosen: string | null; onChoose: (id: string) => void; rows?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const loom = useRef<Loom | null>(null);
  const [cols, setCols] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const watch = new ResizeObserver(([entry]) => setCols(Math.floor(entry!.contentRect.width / SIZE)));
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    try {
      loom.current = new Loom(canvas.current!, true);
    } catch {
      setFailed(true);
      return;
    }
    const stop = loom.current.start();
    return () => {
      stop();
      loom.current = null;
    };
  }, []);
  useEffect(() => {
    const cloth = loom.current;
    if (!cloth || !cols) return;
    cloth.size = SIZE;
    cloth.origin = { x: 2, y: 5 };
    cloth.resize(cols * SIZE + 4, rows * SIZE * 0.82 + 12);
    const stitches: Stitch[] = [];
    for (let row = 0; row < rows; row++)
      for (let col = 0; col < cols; col++) {
        const index = row * cols + col;
        const action = actions[index];
        const undone = action?.status === "undone";
        stitches.push({ col, row, group: action ? index : -1, color: action && !undone ? yarn(woolOf(action.app)) : yarn("ground") });
      }
    cloth.cast(stitches);
    cloth.each((stitch, i) => {
      const action = actions[stitch.group];
      if (action) cloth.aim(i, { open: action.status === "held" || action.status === "asking" ? 1 : 0, gone: action.status === "blocked" || action.status === "stopped" ? 0.6 : 0 });
    });
    cloth.settle();
  }, [actions, cols, rows]);
  useEffect(() => {
    const cloth = loom.current;
    const linked = new Set(actions.filter((action) => action.id === chosen || action.links.some((link) => link.to === chosen)).map((action) => action.id));
    cloth?.each((stitch, i) => cloth.aim(i, { lift: stitch.group >= 0 && linked.has(actions[stitch.group]!.id) ? 1 : 0 }));
  }, [actions, chosen, cols]);

  const find = (event: React.MouseEvent) => {
    const edge = canvas.current!.getBoundingClientRect();
    const stitch = loom.current?.at({ x: event.clientX - edge.left, y: event.clientY - edge.top });
    return stitch && stitch.group >= 0 ? actions[stitch.group]! : null;
  };
  const [label, setLabel] = useState("");
  return (
    <div ref={box} aria-hidden hidden={failed}>
      <canvas
        ref={canvas}
        style={{ width: cols * SIZE + 4, height: rows * SIZE * 0.82 + 12, cursor: label ? "pointer" : "default" }}
        onMouseMove={(event) => setLabel(find(event)?.summary ?? "")}
        onMouseLeave={() => setLabel("")}
        onClick={(event) => {
          const action = find(event);
          if (action) onChoose(action.id);
        }}
      />
      <p className="h-6 truncate text-[0.95rem] text-soft">{label}</p>
    </div>
  );
}
export { calm };
