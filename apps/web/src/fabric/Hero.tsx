import { ArrowUUpLeft, CheckCircle } from "@phosphor-icons/react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { chart } from "./chart";
import { calm } from "./History";
import { Loom, type Point } from "./loom";
import { type Rgb, WOOL, type Wool, yarn } from "./yarn";

/** Sample actions. Each motif on the fabric is one of these, chosen by its wool. */
const STORIES: Partial<Record<Wool, { did: string; thing: string; now: string; before: string }>> = {
  sky: { did: "Moved your design review", thing: "Design review", now: "16:00", before: "11:00" },
  marigold: { did: "Rewrote your shopping list", thing: "shopping.md", now: "2 items", before: "3 items" },
  fern: { did: "Changed the tax rate", thing: "price.ts", now: "TAX = 18", before: "TAX = 0.18" },
  rose: { did: "Put money on hold", thing: "Studio Sam", now: "₹12,000 held", before: "₹12,000 released" },
  lilac: { did: "Edited a team message", thing: "#launch", now: "“on the 24th”", before: "“on the 14th”" },
  spruce: { did: "Relabelled your invoices", thing: "Northwind", now: "to pay", before: "invoices" },
};
const MENDED: Rgb = [0.76, 0.83, 0.86];
const REACH = 300;

type Phase = { kind: "idle" } | { kind: "drag"; from: Point; to: Point } | { kind: "away"; from: Point; time: number } | { kind: "back" };

export function HeroFabric() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const loom = useRef<Loom | null>(null);
  const phase = useRef<Phase>({ kind: "idle" });
  const groups = useRef(new Map<number, { wool: Wool; members: { index: number; col: number; row: number }[] }>());
  const target = useRef<number>(-1);
  const pulled = useRef(0);
  const [wool, setWool] = useState<Wool>("sky");
  const [undone, setUndone] = useState(false);
  const [plainView, setPlainView] = useState(false);

  /** Picks a motif near the middle left, where the loose end hangs. */
  const suggest = useCallback(() => {
    const cloth = loom.current;
    if (!cloth) return;
    const { clientWidth: width, clientHeight: height } = canvas.current!;
    const wanted = { x: width * (width < 700 ? 0.42 : 0.36), y: height * 0.42 };
    let best = -1;
    let distance = Infinity;
    for (const [id, { wool: kind, members }] of groups.current) {
      if (members.length < 14 || kind === "spruce") continue;
      const middle = members[Math.floor(members.length / 2)]!;
      const at = cloth.centre(middle.col, middle.row);
      const far = Math.hypot(at.x - wanted.x, at.y - wanted.y);
      if (far < distance) [best, distance] = [id, far];
    }
    choose(best);
  }, []);
  const choose = (id: number) => {
    const old = groups.current.get(target.current);
    old?.members.forEach(({ index }) => loom.current?.aim(index, { lift: 0 }));
    target.current = id;
    pulled.current = 0;
    const next = groups.current.get(id);
    next?.members.forEach(({ index }) => loom.current?.aim(index, { lift: 0.55 }));
    if (next) setWool(next.wool);
  };

  useEffect(() => {
    let cloth: Loom;
    try {
      cloth = new Loom(canvas.current!, calm());
    } catch (error) {
      console.warn("Drawing the plain fabric instead:", error);
      setPlainView(true);
      return;
    }
    loom.current = cloth;
    const layout = () => {
      const { clientWidth: width, clientHeight: height } = canvas.current!;
      if (!width || !height) return;
      cloth.size = width < 700 ? 15 : Math.max(17, Math.min(23, width / 46));
      cloth.origin = { x: -cloth.size * 0.5, y: -cloth.size };
      cloth.resize(width, height);
      const cells = chart(Math.ceil(width / cloth.size) + 2, Math.ceil(height / (cloth.size * 0.82)) + 3);
      cloth.cast(cells.map(({ wool: kind, ...cell }) => ({ ...cell, color: yarn(kind) })));
      const found = new Map<number, { wool: Wool; members: { index: number; col: number; row: number }[] }>();
      const kinds = new Map(cells.map((cell) => [`${cell.col},${cell.row}`, cell.wool]));
      cloth.each(({ col, row, group }, index) => {
        if (group < 0) return;
        const entry = found.get(group) ?? { wool: kinds.get(`${col},${row}`)!, members: [] };
        entry.members.push({ index, col, row });
        found.set(group, entry);
      });
      // Yarn runs back and forth, so it must come out that way too.
      for (const { members } of found.values()) members.sort((a, b) => a.row - b.row || (a.row % 2 ? b.col - a.col : a.col - b.col));
      groups.current = found;
      phase.current = { kind: "idle" };
      suggest();
    };
    layout();
    let sway = 0;
    const finish = () => {
      const { members } = groups.current.get(target.current)!;
      phase.current = { kind: "idle" };
      cloth.pull(null);
      setUndone(true);
      const id = target.current;
      target.current = -1;
      setTimeout(() => {
        members.forEach(({ index }, i) => {
          cloth.recolor(index, i % 3 === 0 ? MENDED : yarn("ground"));
          cloth.aim(index, { gone: 0, lift: 0 });
        });
        groups.current.delete(id);
      }, 700);
      setTimeout(() => {
        setUndone(false);
        if (groups.current.size) suggest();
      }, 4_200);
    };
    cloth.onFrame = (seconds) => {
      sway += seconds;
      const group = groups.current.get(target.current);
      if (!group) return;
      const { members } = group;
      const now = phase.current;
      const color = yarn(group.wool);
      const out = (count: number) => {
        const next = Math.max(0, Math.min(members.length, Math.round(count)));
        const [low, high] = [Math.min(next, pulled.current), Math.max(next, pulled.current)];
        for (let i = low; i < high; i++) cloth.aim(members[i]!.index, next > pulled.current ? { gone: 1, lift: 1 } : { gone: 0, lift: 0.55 });
        pulled.current = next;
      };
      if (now.kind === "away") {
        now.time += seconds;
        out(pulled.current + Math.max(1, (members.length * seconds) / 0.75));
      }
      if (now.kind === "back") {
        out(pulled.current - Math.max(1, (members.length * seconds) / 0.35));
        if (pulled.current === 0) phase.current = { kind: "idle" };
      }
      if (now.kind === "drag") out((Math.hypot(now.to.x - now.from.x, now.to.y - now.from.y) / REACH) * members.length);
      const stitch = members[Math.min(pulled.current, members.length - 1)]!;
      const start = cloth.centre(stitch.col, stitch.row);
      const rest = { x: start.x - 46 + Math.sin(sway * 1.1) * 5, y: start.y + 78 + Math.cos(sway * 0.8) * 3 };
      const end = now.kind === "drag" ? now.to : now.kind === "away" ? { x: now.from.x - now.time * now.time * 2_600, y: now.from.y + Math.sin(now.time * 9) * 34 } : rest;
      const slack = now.kind === "drag" ? Math.max(8, 60 - pulled.current) : 34;
      const path: Point[] = [];
      for (let i = 0; i <= 26; i++) {
        const t = i / 26;
        path.push({ x: start.x + (end.x - start.x) * t + Math.sin(t * 9 + sway) * 2.5 * t, y: start.y + (end.y - start.y) * t + Math.sin(t * Math.PI) * slack });
      }
      cloth.pull({ path, color, alpha: 1 });
      if (now.kind === "away" && now.time > 0.95 && pulled.current >= members.length) finish();
    };
    const stop = cloth.start();
    let last = canvas.current!.clientWidth;
    const watch = new ResizeObserver(([entry]) => {
      const { width } = entry!.contentRect;
      if (Math.abs(width - last) < 2) return;
      last = width;
      layout();
    });
    watch.observe(canvas.current!);
    return () => {
      watch.disconnect();
      stop();
      loom.current = null;
    };
  }, [suggest]);

  const point = (event: React.PointerEvent): Point => {
    const edge = canvas.current!.getBoundingClientRect();
    return { x: event.clientX - edge.left, y: event.clientY - edge.top };
  };
  const down = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (undone || phase.current.kind === "away" || !event.isPrimary) return;
    const at = point(event);
    const stitch = loom.current?.at(at);
    if (stitch && groups.current.has(stitch.group) && stitch.group !== target.current) choose(stitch.group);
    if (target.current < 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    phase.current = { kind: "drag", from: at, to: at };
  };
  const move = (event: React.PointerEvent) => {
    const at = point(event);
    loom.current?.press(at);
    if (phase.current.kind === "drag") phase.current.to = at;
  };
  const up = () => {
    if (phase.current.kind !== "drag") return;
    const { from, to } = phase.current;
    const far = Math.hypot(to.x - from.x, to.y - from.y);
    // A tap pulls it all the way. A short, undecided drag lets go.
    phase.current = far < 6 || far > REACH * 0.3 ? { kind: "away", from: to, time: 0 } : { kind: "back" };
  };
  const pullIt = () => {
    if (undone) return;
    const cloth = loom.current;
    if (!cloth) {
      setUndone(true);
      setTimeout(() => {
        const kinds = Object.keys(STORIES) as Wool[];
        setUndone(false);
        setWool((kind) => kinds[(kinds.indexOf(kind) + 1) % kinds.length]!);
      }, 4_200);
      return;
    }
    const first = groups.current.get(target.current)?.members[0];
    if (first && phase.current.kind === "idle") phase.current = { kind: "away", from: { ...cloth.centre(first.col, first.row), x: cloth.centre(first.col, first.row).x - 60 }, time: 0 };
  };
  const story = STORIES[wool]!;

  return (
    <>
      <canvas ref={canvas} aria-hidden hidden={plainView} className="absolute inset-0 size-full cursor-grab touch-pan-y active:cursor-grabbing" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={() => loom.current?.press(null)} />
      {plainView && <PlainFabric />}
      <div className="absolute bottom-6 left-4 w-[min(21rem,calc(100%-2rem))] rounded-2xl bg-sheet p-4 text-ink shadow-[0_18px_50px_rgb(8_28_25/0.35)] md:bottom-12 md:-left-10 md:p-5" aria-live="polite">
        <p className="flex items-center gap-2 text-soft">
          <span className="size-3 rounded-full" style={{ background: WOOL[wool] }} />
          {undone ? "Taken back, and checked" : "Your AI just did this"}
        </p>
        <p className="font-display text-xl font-bold">{story.did}</p>
        <div className="mt-3 flex items-center gap-3 rounded-xl bg-sunk px-3 py-2">
          <span className="min-w-0 flex-1 truncate font-semibold">{story.thing}</span>
          <span className="relative h-6 min-w-28 overflow-hidden text-right">
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span
                key={undone ? "before" : "now"}
                className="num absolute right-0 whitespace-nowrap"
                initial={{ transform: "translateY(110%)", opacity: 0 }}
                animate={{ transform: "translateY(0%)", opacity: 1 }}
                exit={{ transform: "translateY(-110%)", opacity: 0 }}
                transition={{ type: "spring", duration: 0.45, bounce: 0.15 }}
              >
                {undone ? story.before : story.now}
              </motion.span>
            </AnimatePresence>
          </span>
        </div>
        <button type="button" onClick={pullIt} disabled={undone} className="press mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-rose-ink font-semibold text-white hover:bg-[#8f1a3d] disabled:bg-good disabled:text-sheet">
          {undone ? (
            <>
              <CheckCircle size={20} weight="fill" />
              Back as it was
            </>
          ) : (
            <>
              <ArrowUUpLeft size={20} weight="bold" />
              Take it back
            </>
          )}
        </button>
      </div>
    </>
  );
}

/** Drawn when WebGL is missing. */
function PlainFabric() {
  const size = 18;
  const rows = new Map<Wool, string>();
  for (const { col, row, wool } of chart(50, 47)) rows.set(wool, `${rows.get(wool) ?? ""}M${col * size + 3} ${row * size * 0.82}l6 14l6-14`);
  return (
    <svg aria-hidden className="absolute inset-0 size-full" preserveAspectRatio="xMinYMin slice" viewBox="0 0 900 700" fill="none" strokeLinecap="round" strokeWidth="7">
      <rect width="900" height="700" fill="#b9c8ce" />
      {[...rows].map(([wool, path]) => (
        <path key={wool} d={path} stroke={WOOL[wool]} />
      ))}
    </svg>
  );
}
