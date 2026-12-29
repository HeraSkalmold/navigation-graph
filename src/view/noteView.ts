// One note with every note it is linked to around it. The same on both maps.
import type { AreaConfig, MapNote } from '../data/areaModel';
import { Edge, orderedTypes, readsAs } from '../data/linkModel';
import { NAME, layoutAround } from '../engine/webLayout';
import type { Pen } from './hubs';
import type { Ruler } from './ruler';

const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
/** A title on a few lines, cut at the end when it is too long */
function wrap(s: string, width: number, most: number): string[] {
  const out: string[] = [];
  for (const w of s.split(/\s+/)) { const l = out.length - 1; if (l >= 0 && (out[l] + ' ' + w).length <= width) out[l] += ' ' + w; else out.push(cut(w, width + 1)); }
  return out.length > most ? [...out.slice(0, most - 1), cut(out[most - 1], width - 1).replace(/…$/, '') + '…'] : out;
}
/** A note with its name. `under` is a second, smaller line. */
export function noteItem(pen: Pen, ruler: Ruler, p: Element, note: MapNote, d: { x: number; y: number; side: number }, color: string, width: number, cls: string, under?: { text: string; color: string }) {
  const g = pen.el(p, 'g', { transform: `translate(${d.x} ${d.y})`, 'data-note': note.path }, 'kgm-item kgt-note' + cls), anchor = d.side > 0 ? 'start' : 'end';
  g.style.setProperty('--c', color);
  pen.el(g, 'rect', { x: d.side > 0 ? -8 : 10 - width, y: under ? -16 : -10, width: width - 2, height: under ? 36 : 20 }, 'kgm-hit');
  pen.el(g, 'circle', { r: 6 }, 'kgm-dot');
  pen.text(g, d.side * 13, under ? -6 : 0, ruler.fit(note.title, width - 34), 'kgm-label', anchor);
  if (under) pen.text(g, d.side * 13, 10, ruler.fit(under.text, (width - 34) * 1.15), 'kgm-label kgl-under', anchor).style.setProperty('--l', under.color);
  return g;
}
export interface NoteViewHost {
  pen: Pen; ruler: Ruler; me: MapNote; color: string; under: string; cls: string;
  /** Every link of this note */
  mine: Edge[]; shown(e: Edge): boolean;
  types: Record<string, AreaConfig>;
  note(path: string): MapNote; colorOf(n: MapNote): string; lineColor(e: Edge): string; mark(n: MapNote): string;
  /** Draws a line that can be right-clicked */
  line(p: Element, d: string, e: Edge): void;
  /** Called for every note drawn, the one in the middle included */
  placed(path: string, g: SVGGElement, x: number, y: number, side: number): void;
}
export function drawNoteView(w: SVGGElement, h: NoteViewHost) {
  const path = h.me.path, order = orderedTypes(h.types), by = new Map<string, Edge[]>();
  const rank = (e: Edge) => (e.type ? order.indexOf(e.type) : order.length) * 2 + (e.a === path ? 0 : 1);
  h.mine.filter(e => h.shown(e)).forEach(e => { const o = e.a === path ? e.b : e.a, l = by.get(o); if (l) l.push(e); else by.set(o, [e]); });
  by.forEach(l => l.sort((a, b) => rank(a) - rank(b)));
  const list = [...by].sort((a, b) => rank(a[1][0]) - rank(b[1][0]) || h.note(a[0]).title.localeCompare(h.note(b[0]).title));
  const web = layoutAround(list.map(l => l[0])), lg = h.pen.el(w, 'g', {}, 'kgl-edges');
  for (const [o, l] of list) {
    const s = web.spots.get(o)!, n = h.note(o);
    l.forEach((e, i) => h.line(lg, `M0 0C${s.side * 110} ${s.y * 0.5 + i * 16} ${s.x - s.side * 70} ${s.y + i * 8} ${s.x} ${s.y}`, e));
    h.placed(o, noteItem(h.pen, h.ruler, w, n, s, h.colorOf(n), NAME + 26, h.mark(n), { text: l.map(e => readsAs(e, o, h.types)).join(', '), color: h.lineColor(l[0]) }), s.x, s.y, s.side);
  }
  const g = h.pen.el(w, 'g', { 'data-note': path }, 'kgl-centre' + h.cls);
  g.style.setProperty('--c', h.color);
  h.pen.el(g, 'circle', { r: 72 }, 'kgm-disc');
  const words = wrap(h.me.title, 15, 4), top = -((words.length - 1) * 16) / 2 - (words.length > 3 ? 4 : 6);
  words.forEach((l, i) => h.pen.text(g, 0, top + i * 16, l, 'kgm-name kgl-title'));
  h.pen.text(g, 0, top + words.length * 16 + 3, cut(h.under, 18), 'kgm-count');
  h.placed(path, g, 0, 0, 1);
  if (!list.length) h.pen.text(w, 0, 100, h.mine.length ? `${h.mine.length} ${h.mine.length === 1 ? 'link is' : 'links are'} hidden in the panel on the right` : 'No links yet. Drag notes here from the list.', 'kgm-sub');
  return { x0: Math.min(web.box.x0, -330), x1: Math.max(web.box.x1, 330), y0: Math.min(web.box.y0, -200) - 10, y1: Math.max(web.box.y1, 200) + 10 };
}
