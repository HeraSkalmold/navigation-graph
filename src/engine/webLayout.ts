// Fixed positions for connections: those of one domain, and those of one note. No Obsidian imports.
// Names are horizontal and point away from the centre, so lines have the middle to themselves.
type Side = 1 | -1;
export interface WebSpot { x: number; y: number; side: Side; /** 0 = in the domain, 1 or 2 = steps outside */ step: number; /** Height of a row here */ gap: number }
interface Box { x0: number; x1: number; y0: number; y1: number }
/** Room for a name, from the dot outward */
export const NAME = 190;
const STEP = 260, MOST = 80;

/** Notes outside a domain that are linked to notes inside it, in columns further out and close to the note they belong to.
 *  `inner`: where the domain's own notes are. `x`: distance of the first column. */
export function layoutOutside(inner: Map<string, WebSpot>, links: Array<[string, string]>, depth: number, x: number): { spots: Map<string, WebSpot>; left: number; box: Box } {
  const spots = new Map(inner), next = new Map<string, string[]>();
  for (const [a, b] of links) for (const [p, q] of [[a, b], [b, a]]) { const l = next.get(p); if (l) l.push(q); else next.set(p, [q]); }
  let left = 0;
  for (let step = 1; step <= depth; step++) {
    const found = new Map<string, { from: WebSpot; n: number }>();
    for (const [p, s] of spots) if (s.step === step - 1) for (const q of next.get(p) ?? []) {
      if (spots.has(q)) continue;
      const f = found.get(q);
      if (f) f.n++; else found.set(q, { from: s, n: 1 });
    }
    for (const side of [1, -1] as Side[]) {
      const all = [...found].filter(([, f]) => f.from.side === side).sort((a, b) => b[1].n - a[1].n);
      left += Math.max(0, all.length - MOST);
      const col = all.slice(0, MOST).map(([note, f]) => ({ note, y: f.from.y, want: f.from.y })).sort((a, b) => a.want - b.want);
      for (let i = 1; i < col.length; i++) col[i].y = Math.max(col[i].y, col[i - 1].y + 27);
      const off = col.reduce((t, c) => t + c.y - c.want, 0) / (col.length || 1);
      col.forEach(c => spots.set(c.note, { x: side * (x + STEP * (step - 1)), y: c.y - off, side, step, gap: 27 }));
    }
  }
  inner.forEach((_, p) => spots.delete(p));
  return { spots, left, box: around(spots) };
}
/** Notes linked to one note, on both sides of it. Each has a second line for the link type. */
export function layoutAround(notes: string[]): { spots: Map<string, WebSpot>; box: Box } {
  const spots = new Map<string, WebSpot>(), half = Math.ceil(notes.length / 2), gap = 44;
  const put = (l: string[], side: Side) => l.forEach((n, i) => {
    const y = (i - (l.length - 1) / 2) * gap;
    spots.set(n, { x: side * (250 - 60 * (y / Math.max(120, (l.length * gap) / 2)) ** 2), y, side, step: 0, gap });
  });
  put(notes.slice(0, half), 1);
  put(notes.slice(half).reverse(), -1);
  return { spots, box: around(spots) };
}
function around(spots: Map<string, WebSpot>) {
  const b = { x0: -60, x1: 60, y0: -60, y1: 60 };
  spots.forEach(s => { b.x0 = Math.min(b.x0, s.x, s.x + s.side * NAME); b.x1 = Math.max(b.x1, s.x, s.x + s.side * NAME); b.y0 = Math.min(b.y0, s.y - 20); b.y1 = Math.max(b.y1, s.y + 20); });
  return b;
}
/** A line between two notes. `nth`: a second link between the same notes takes a slightly different way. */
export function webPath(p: WebSpot, q: WebSpot, nth = 0): string {
  const o = nth * 14;
  if (p.step === q.step && p.side === q.side) return `M${p.x} ${p.y}C${p.x - p.side * (34 + o)} ${p.y} ${q.x - q.side * (34 + o)} ${q.y} ${q.x} ${q.y}`;
  const [m, n] = p.step <= q.step ? [p, q] : [q, p], s = n.side;
  if (m.side !== s) return `M${m.x} ${m.y}C${m.x * 0.2} ${m.y * 0.2 + o} ${n.x * 0.4} ${n.y + o} ${n.x} ${n.y}`;
  // Along the space between two rows, so a line never runs through a name.
  const y = m.y + m.gap * 0.42 + nth * 2, bend = Math.max(Math.abs(m.x) + 16, Math.abs(n.x) - 52);
  return `M${m.x} ${m.y}Q${m.x + s * 2} ${y} ${m.x + s * 14} ${y}H${s * bend}C${s * (Math.abs(n.x) - 24)} ${y} ${n.x - s * 28} ${n.y} ${n.x} ${n.y}`;
}
