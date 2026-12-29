import type { AreaNode, MapNote } from '../data/areaModel';

/** The tabs above the list on the left. `short` is shown, `count` behind it. */
export interface TabItem { id: string; label: string; count: number }
export class Tabs {
  /** Until a tab is chosen, the view decides which one is open. */
  private chosen: string | null = null;
  private box: HTMLElement;
  constructor(parent: HTMLElement, private changed: () => void) { this.box = parent.createDiv({ cls: 'kgt-tabs' }); }
  current(ids: string[], start: string): string { return this.chosen !== null && ids.includes(this.chosen) ? this.chosen : start; }
  choose(t: string | null, draw = true) { this.chosen = t; if (draw) this.changed(); }
  draw(items: TabItem[], now: string) {
    this.box.empty();
    this.box.toggleClass('is-many', items.length > 2);
    items.forEach(t => {
      const b = this.box.createEl('button', { cls: 'kgt-tab' + (t.id === now ? ' is-on' : ''), attr: { 'aria-pressed': String(t.id === now), title: `${t.label} (${t.count})` } });
      b.createSpan({ cls: 'kgt-tab-name', text: t.label });
      b.createSpan({ cls: 'kgm-n', text: String(t.count) });
      b.addEventListener('click', () => this.choose(t.id));
    });
  }
}

/** Every note in a domain and its sub-domains, once */
export function notesIn(node: AreaNode): MapNote[] {
  const all = new Map(node.own.map(n => [n.path, n] as [string, MapNote]));
  node.children.forEach(c => notesIn(c).forEach(n => all.set(n.path, n)));
  return [...all.values()];
}

export interface View { x: number; y: number; k: number }
/** Shows where a note from the list is on the map. */
export class Locator {
  private key = ''; private timer = 0; private frame = 0; private ring: SVGGElement | null = null;
  constructor(private root: HTMLElement, private svg: SVGSVGElement, private world: SVGGElement, private view: View, private apply: () => void, private inset: () => number, private hint: HTMLElement, private right: () => number = () => 0) {}

  /** `finders`: what to look for, best first. The first one that is on the map gets the ring. */
  show(key: string, finders: Array<{ css: string; say?: string }>) {
    if (key === this.key) return;
    this.clear();
    this.key = key;
    if (!key) return;
    for (const f of finders) {
      const found = Array.from(this.world.querySelectorAll(f.css));
      if (!found.length) continue;
      const box = this.svg.getBoundingClientRect(), k = this.view.k;
      const spots = found.map(e => {
        const r = (e.querySelector('.kgm-dot,.kgm-disc') ?? e).getBoundingClientRect();
        return { px: r.left + r.width / 2 - box.left, py: r.top + r.height / 2 - box.top, r: r.width / 2 + 7 };
      });
      const ns = 'http://www.w3.org/2000/svg', g = this.root.ownerDocument.createElementNS(ns, 'g');
      g.setAttribute('class', 'kgt-found');
      for (const s of spots) {
        const c = this.root.ownerDocument.createElementNS(ns, 'circle');
        c.setAttribute('cx', String((s.px - this.view.x) / k)); c.setAttribute('cy', String((s.py - this.view.y) / k)); c.setAttribute('r', String(s.r / k));
        g.appendChild(c);
      }
      this.world.appendChild(g);
      this.ring = g;
      found.forEach(e => e.classList.add('is-found'));
      this.world.classList.add('has-found');
      this.hint.textContent = f.say ?? '';
      // Off the screen: bring it into view, but only when the pointer rests on the name.
      const seen = (s: { px: number; py: number }) => s.px > this.inset() + 20 && s.px < box.width - this.right() - 20 && s.py > 68 && s.py < box.height - 68;
      if (!spots.some(seen)) {
        const cx = this.inset() + (box.width - this.inset() - this.right()) / 2, cy = box.height / 2;
        const near = spots.reduce((a, b) => (Math.hypot(b.px - cx, b.py - cy) < Math.hypot(a.px - cx, a.py - cy) ? b : a));
        this.timer = window.setTimeout(() => this.glide(this.view.x + cx - near.px, this.view.y + cy - near.py), 250);
      }
      return;
    }
  }
  clear() {
    this.stop();
    if (!this.key) return;
    this.key = '';
    this.ring?.remove(); this.ring = null;
    this.world.classList.remove('has-found');
    this.world.querySelectorAll('.is-found').forEach(e => e.classList.remove('is-found'));
    this.hint.textContent = '';
  }
  /** Also called when the map is moved by hand */
  stop() { window.clearTimeout(this.timer); window.cancelAnimationFrame(this.frame); }
  private glide(x: number, y: number) {
    const x0 = this.view.x, y0 = this.view.y, t0 = performance.now(), time = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 260;
    const step = (t: number) => {
      const p = Math.min(1, Math.max(0, (t - t0) / time)), e = 1 - (1 - p) ** 3;
      this.view.x = x0 + (x - x0) * e; this.view.y = y0 + (y - y0) * e;
      this.apply();
      if (p < 1) this.frame = window.requestAnimationFrame(step);
    };
    this.frame = window.requestAnimationFrame(step);
  }
}
export const byAttr = (name: string, value: string) => `[data-${name}="${CSS.escape(value)}"]`;
