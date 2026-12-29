// The look of "inside something", shared by both maps: a centre, circles left and right of it, folder circles, and notes.
import { getIcon } from 'obsidian';
import type { Hub, Item, Spot } from '../engine/areaLayout';

export interface Pen {
  el<K extends keyof SVGElementTagNameMap>(p: Element, tag: K, attr: Record<string, string | number>, cls?: string): SVGElementTagNameMap[K];
  text(p: Element, x: number, y: number, s: string, cls: string, anchor?: string): SVGTextElement;
}
export interface Look { name: string; color: string; icon: string; total: number; attr?: Record<string, string> }

/** Break a long name over two lines, at a space or between camelCase words. */
export function splitName(s: string): string[] {
  if (s.length <= 10) return [s];
  const at: number[] = [];
  for (let i = 1; i < s.length; i++) if (s[i] === ' ' || (/[a-zа-я]/.test(s[i - 1]) && /[A-ZА-Я]/.test(s[i]))) at.push(i);
  if (!at.length) return [s];
  const mid = at.reduce((b, i) => (Math.abs(i - s.length / 2) < Math.abs(b - s.length / 2) ? i : b));
  return [s.slice(0, mid).trim(), s.slice(mid).trim()];
}
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

/** A circle with icon, name and number */
export function drawCircle(pen: Pen, p: Element, o: Look, x: number, y: number, r: number, cls: string) {
  const g = pen.el(p, 'g', { ...o.attr, transform: `translate(${x} ${y})` }, cls);
  g.style.setProperty('--c', o.color);
  pen.el(g, 'circle', { r }, 'kgm-disc');
  const size = r > 60 ? 28 : 22, icon = getIcon(o.icon) ?? getIcon('folder'), lines = splitName(o.name);
  if (icon) {
    icon.setAttribute('x', String(-size / 2)); icon.setAttribute('y', String(-size - (lines.length > 1 ? 12 : 4)));
    icon.setAttribute('width', String(size)); icon.setAttribute('height', String(size)); icon.setAttribute('class', 'kgm-icon');
    g.appendChild(icon);
  }
  const longest = Math.max(...lines.map(l => l.length)), fs = Math.max(10, Math.min(17, (r * 1.75) / (longest * 0.56)));
  lines.forEach((l, i) => { pen.text(g, 0, (lines.length > 1 ? 4 : 12) + i * (fs + 1), l, 'kgm-name').style.fontSize = fs + 'px'; });
  pen.text(g, 0, (lines.length > 1 ? 4 : 12) + lines.length * (fs + 1) + 2, String(o.total), 'kgm-count');
  pen.el(g, 'title', {}).textContent = `${o.name}: ${o.total} ${o.total === 1 ? 'note' : 'notes'}`;
  return g;
}
/** All circles and their notes. `item` draws one row, `area` one circle that is not a folder. */
export function drawHubs(pen: Pen, w: Element, hubs: Hub[], item: (it: Item, h: Hub) => void, area: (h: Hub) => void) {
  const draw = (h: Hub, from: Spot) => {
    const color = h.owner.cfg.color;
    pen.el(w, 'line', { x1: from.x, y1: from.y, x2: h.x, y2: h.y }, 'kgm-spoke').style.setProperty('--c', color);
    h.folders.forEach(f => draw(f, h));
    h.items.forEach(it => item(it, h));
    if (h.area) { area(h); return; }
    const g = pen.el(w, 'g', { transform: `translate(${h.x} ${h.y})`, 'data-group': h.folder ?? '', 'data-owner': h.owner.name }, 'kgm-folder');
    g.style.setProperty('--c', color);
    pen.el(g, 'circle', { r: h.r }, 'kgm-disc');
    const small = h.r < 30;
    splitName(h.label).forEach((l, i, a) => { pen.text(g, 0, (i - (a.length - 1) / 2) * (small ? 11 : 13), cut(l, small ? 10 : 11), 'kgm-mini').style.fontSize = small ? '9.5px' : ''; });
  };
  hubs.forEach(h => draw(h, { x: 0, y: 0 }));
}
/** A link between two notes in such a view. `nth`: a second link between the same notes goes a slightly different way. */
export const innerCurve = (a: Spot, b: Spot, nth = 0) => `M${a.x} ${a.y}C${a.x * (0.55 - nth * 0.06)} ${a.y} ${b.x * (0.55 - nth * 0.06)} ${b.y} ${b.x} ${b.y}`;
