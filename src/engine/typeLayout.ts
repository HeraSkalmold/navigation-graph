// Fixed positions for the note type map. The domain map with all notes shown builds on it, see branchLayout.ts. No Obsidian imports.
// Circles sit evenly on a ring, clockwise from the top. Each one owns a slice of 360 degrees divided by
// their number, and its notes stay in that slice, on arcs going outward. So a type that gets more notes
// only grows outward and never moves another. Names are always horizontal, which gives two kinds of slice:
// at the sides, arcs one name apart with many rows each; near the top and bottom, arcs one row apart.
import { MapNote } from '../data/areaModel';

export const ROW = 21;
/** Kept free on each side of a slice's edge, so two types never look like one list */
export const EDGE = 20;
type Side = 1 | -1;
export interface FanDot<E = MapNote> { note: E; x: number; y: number; side: Side; ring: number; /** Dots with the same line are joined */ line: string; /** Radius of the arc, for slices at the sides */ arc?: number }
export interface FanGroup<T, E = MapNote> { item: T; angle: number; x: number; y: number; r: number; dots: Array<FanDot<E>> }
export interface Fan<T, E = MapNote> {
  groups: Array<FanGroup<T, E>>; R: number;
  /** Room for a dot with its name */
  width: number;
  box: { x0: number; x1: number; y0: number; y1: number };
  /** Distance from the centre to the farthest point */
  reach: number;
}

export function layoutFan<T, E = MapNote>(items: Array<{ item: T; notes: E[]; r?: number }>, minR: number): Fan<T, E> {
  const n = items.length, half = Math.PI / Math.max(1, n);
  const width = n > 14 ? 148 : 186;
  const R = Math.max(minR, (n * 116) / (2 * Math.PI)), first = R + 100;
  const groups = items.map(({ item, notes, r }, i): FanGroup<T, E> => {
    const angle = -Math.PI / 2 + i * 2 * half;
    const steep = n > 3 && Math.abs(Math.cos(angle)) < 0.6;
    return {
      item, angle, x: R * Math.cos(angle), y: R * Math.sin(angle), r: r ?? 40 + Math.min(14, Math.sqrt(notes.length) * 1.8),
      dots: steep ? stack(notes, angle, half, first, width) : arcs(notes, angle, half, first, width, n === 1),
    };
  });
  const box = { x0: 0, x1: 0, y0: 0, y1: 0 };
  let reach = 0;
  const cover = (x: number, y: number) => {
    box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x); box.y0 = Math.min(box.y0, y); box.y1 = Math.max(box.y1, y);
    reach = Math.max(reach, Math.hypot(x, y));
  };
  for (const g of groups) {
    for (const s of [-1, 1]) { cover(g.x + s * (g.r + 8), g.y); cover(g.x, g.y + s * (g.r + 8)); }
    for (const d of g.dots) { cover(d.x + d.side * width, d.y); cover(d.x, d.y - ROW / 2); cover(d.x, d.y + ROW / 2); }
  }
  return { groups, R, width, box, reach };
}

/** Near the top or bottom: one arc per row, with as many names side by side as the slice holds. */
export function stack<E>(notes: E[], angle: number, half: number, first: number, W: number, margin = 10): Array<FanDot<E>> {
  const dots: Array<FanDot<E>> = [], seen: Array<{ l: number; y: number }> = [];
  const up = Math.sin(angle) < 0 ? -1 : 1, middle = Math.abs(Math.cos(angle)) < 1e-6, dir: Side = middle || Math.cos(angle) > 0 ? 1 : -1;
  const inside = (x: number, y: number) => {
    const d = Math.atan2(y, x) - angle;
    return Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) <= half + 1e-6;
  };
  let p = 0, ring = 0;
  for (let q = first, guard = 0; p < notes.length && guard < 20000; guard++) {
    const a = q * Math.cos(angle - half), b = q * Math.cos(angle + half), x0 = Math.min(a, b) + margin, x1 = Math.max(a, b) - margin;
    let row: Array<{ x: number; y: number; side: Side; l: number }> | null = null;
    for (let k = Math.min(notes.length - p, Math.floor((x1 - x0) / W)); k > 0 && !row; k--) {
      // Around the vertical axis names point away from it, so they come in pairs.
      if (middle && k > 1 && k % 2) continue;
      const tryRow = Array.from({ length: k }, (_, c) => {
        let l = (x0 + x1) / 2 - (k * W) / 2 + c * W;
        const side: Side = middle && k > 1 ? (l + W / 2 < 0 ? -1 : 1) : dir;
        // A single name starts on the slice's own axis when there is room for it.
        if (k === 1) l = side > 0 ? Math.min(q * Math.cos(angle) - 8, x1 - W) : Math.max(q * Math.cos(angle) + 8 - W, x0);
        const x = side > 0 ? l + 8 : l + W - 8;
        return { x, y: up * Math.sqrt(Math.max(0, q * q - x * x)), side, l };
      });
      if (tryRow.every(d => [d.l, d.l + W].every(x => inside(x, d.y - 9) && inside(x, d.y + 9)))) row = tryRow;
    }
    if (!row || row.some(d => seen.some(o => Math.abs(o.y - d.y) < ROW - 0.5 && Math.abs(o.l - d.l) < W - 4))) { q += 2; continue; }
    const size = row.length;
    row.forEach((d, c) => { seen.push(d); dots.push({ note: notes[p++], x: d.x, y: d.y, side: d.side, ring, line: `${size}:${c}` }); });
    ring++; q += ROW - 1;
  }
  return dots;
}

/** The lowest height above the horizontal at which a name starting on this arc ends before the slice's edge */
export function clearHeight(q: number, edge: number, W: number): number {
  let y = q * Math.sin(edge) + EDGE;
  while (y < q && y < (Math.sqrt(q * q - y * y) + W - 8) * Math.tan(edge) + 12) y += 1;
  return y;
}
/** At the sides: arcs one name apart. A name ends before the next arc begins, whatever its neighbours hold.
 *  `clear`: names may not reach over the slice's edge either, because a line runs there. */
export function arcs<E>(notes: E[], angle: number, half: number, first: number, W: number, whole: boolean, clear = false): Array<FanDot<E>> {
  const dots: Array<FanDot<E>> = [], middle = Math.abs(Math.cos(angle)) < 1e-6, up = Math.sin(angle) < 0;
  const sides: Side[] = whole || middle ? [1, -1] : [Math.cos(angle) > 0 ? 1 : -1];
  let p = 0;
  for (let ring = 0; p < notes.length; ring++) {
    const q = first + ring * W, lim = q * 0.965, low = q * Math.sin(angle - half), high = q * Math.sin(angle + half);
    const ends = whole ? [-lim, lim] : middle ? (up ? [-lim, high] : [high, lim]) : [low, high];
    let top = Math.max(-lim, Math.min(...ends) + EDGE), end = Math.min(lim, Math.max(...ends) - EDGE);
    if (clear && low * high > 0) {
      const h = clearHeight(q, Math.asin(Math.min(Math.abs(low), Math.abs(high)) / q), W);
      if (low < 0) end = Math.min(end, -h); else top = Math.max(top, h);
      // Too narrow this close to the centre: start further out, rather than with one note here and one there.
      if (end - top < ROW * (Math.min(4, notes.length - p) - 1)) continue;
    }
    const room = Math.max(1, Math.floor((end - top) / ROW) + 1);
    let left = Math.min(room * sides.length, notes.length - p);
    sides.forEach((side, i) => {
      const m = i === sides.length - 1 ? left : Math.ceil(left / 2);
      left -= m;
      const full = m === room && m > 1, gap = full ? (end - top) / (m - 1) : ROW, h = ((m - 1) * gap) / 2;
      const mid = full || middle || whole ? (top + end) / 2 : Math.max(top + h, Math.min(end - h, q * Math.sin(angle)));
      for (let j = 0; j < m; j++) {
        const y = mid + (j - (m - 1) / 2) * gap;
        dots.push({ note: notes[p++], x: side * Math.sqrt(q * q - y * y), y, side, ring, line: `${ring}:${side}`, arc: q });
      }
    });
  }
  return dots;
}

/** Where in the clockwise order something dropped at this spot belongs */
export function seatAt(at: { x: number; y: number }, others: Array<{ x: number; y: number }>): number {
  // The small extra keeps the circle at the very top first instead of last.
  const turn = (p: { x: number; y: number }) => (Math.atan2(p.y, p.x) + Math.PI / 2 + 2 * Math.PI + 1e-6) % (2 * Math.PI);
  return others.filter(o => turn(o) < turn(at)).length;
}
/** Loose notes keep their distance while the map grows, moving out only in steps. */
export const haloRadius = (f: { reach: number }) => Math.ceil((f.reach + 60) / 150) * 150;

/** Lines from a circle to its first notes, and along each further arc or row, as SVG paths */
export function fanLines(g: FanGroup<unknown, unknown>): string[] {
  const out: string[] = [], cos = Math.cos(g.angle), sin = Math.sin(g.angle), u = g.x + cos * (g.r + 30), v = g.y + sin * (g.r + 30);
  const lines = new Map<string, Array<FanDot<unknown>>>();
  for (const d of g.dots) {
    if (!d.ring) out.push(`M${g.x} ${g.y}C${u} ${v} ${d.x - (d.arc ? d.side * 40 : 0)} ${d.y - (d.arc ? 0 : sin * 30)} ${d.x} ${d.y}`);
    if (d.arc && !d.ring) continue;
    const l = lines.get(d.line); if (l) l.push(d); else lines.set(d.line, [d]);
  }
  lines.forEach(l => {
    const a = l[0], b = l[l.length - 1];
    if (l.length > 1) out.push(a.arc ? `M${a.x} ${a.y}A${a.arc} ${a.arc} 0 0 ${a.side > 0 ? 1 : 0} ${b.x} ${b.y}` : 'M' + l.map(d => `${d.x} ${d.y}`).join('L'));
  });
  return out;
}

