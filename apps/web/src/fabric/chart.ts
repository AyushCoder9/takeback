import type { Wool } from "./yarn";

const KEY: Record<string, Wool> = { s: "sky", m: "marigold", l: "lilac", f: "fern", r: "rose", g: "spruce" };

/** A colourwork chart, read like knitters read one. Each band repeats sideways. */
const BANDS: { each: number; rows: string[] }[] = [
  { each: 4, rows: ["g.g.", ".g.g"] },
  { each: 14, rows: ["......s.......", ".....sss......", "....ss.ss.....", "...ss.m.ss....", "..ss.mmm.ss...", "...ss.m.ss....", "....ss.ss.....", ".....sss......", "......s......."] },
  { each: 6, rows: ["r.....", ".r...r", "..r.r.", "...r.."] },
  { each: 14, rows: ["..ff.....ff...", ".ffff...ffff..", ".fffff.fffff..", "..ff.fff.ff...", "....fflff.....", "...fflllff....", "....fflff.....", "..ff.fff.ff...", ".fffff.fffff..", ".ffff...ffff..", "..ff.....ff..."] },
  { each: 4, rows: ["m.m.", ".m.m"] },
  { each: 14, rows: ["..rr...rr.....", ".rrrr.rrrr....", ".rrrrrrrrr....", ".rrrrrrrrr....", "..rrrrrrr.....", "...rrrrr......", "....rrr.......", ".....r........"] },
  { each: 6, rows: ["...l..", "..l.l.", ".l...l", "l....."] },
];
const GAP = 2;

export interface Cell {
  col: number;
  row: number;
  wool: Wool;
  /** Same number for every stitch of one motif, so it can be pulled as one. */
  group: number;
}

export function chart(cols: number, rows: number): Cell[] {
  const cells: Cell[] = [];
  let [row, band] = [0, 0];
  while (row < rows) {
    const { each, rows: lines } = BANDS[band % BANDS.length]!;
    // Small borders are pulled in wider pieces, or there would be nothing to grab.
    const piece = each < 8 ? each * 4 : each;
    for (const line of [...lines, ...Array<string>(GAP).fill(".")]) {
      if (row >= rows) break;
      for (let col = 0; col < cols; col++) {
        const wool = KEY[line[col % line.length]!];
        cells.push({ col, row, wool: wool ?? "ground", group: wool ? band * 1_000 + Math.floor(col / piece) : -1 });
      }
      row++;
    }
    band++;
  }
  return cells;
}
