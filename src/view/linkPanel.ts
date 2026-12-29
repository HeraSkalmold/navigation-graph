// The panel on the right of both maps, and the form for one link type.
import { App, Modal, setIcon } from 'obsidian';
import { AREA_COLORS, AreaConfig } from '../data/areaModel';
import { LINE, LINES, LinkMapData, REVERSE, lineOf, orderedTypes, reverseOf } from '../data/linkModel';

export const PLAIN = '#a9acc4';
/** Plain links on the domain map */
export const TEAL = '#2dd4bf';
/** types: all note types. type: one of them. split: a domain by note type. domain: its connections. note: one note. map: the domain map. */
export type Kind = 'types' | 'type' | 'split' | 'domain' | 'note' | 'map' | 'ring';
/** The switch for lines between domains that share notes */
export const SHARED = '~shared';
export const plainKey = (k: Kind) => '~' + (k === 'type' || k === 'split' ? 'types' : k);

export interface PanelHost {
  kind: Kind; data: LinkMapData; back: boolean;
  /** Links per type, over the whole vault. Plain ones under ''. */
  counts: Map<string, number>;
  /** On the main domain map: pairs of domains that share notes also have a line */
  shared?: number;
  /** False where links are not drawn one by one, so there is nothing to show or hide */
  eyes: boolean;
  choose(type: string, back: boolean): void;
  toggle(key: string): void;
  create(): void;
  /** Only for one domain */
  domain?: {
    name: string; left: number; types: Array<{ name: string; label: string; color: string; count: number }>; only: string | null;
    outside: Array<{ name: string; color: string; count: number }>;
    depth(n: number): void; pickType(name: string): void; open(domain: string): void;
  };
}
/** A short piece of line in the look of the link type */
function sample(p: HTMLElement, color: string, dash: string) {
  const s = p.createSvg('svg', { attr: { width: 28, height: 8, viewBox: '0 0 28 8', 'aria-hidden': 'true' } });
  s.createSvg('path', { attr: { d: 'M0 4H28', stroke: color, 'stroke-width': 2.5, 'stroke-dasharray': dash, fill: 'none' } });
}
export function drawPanel(box: HTMLElement, h: PanelHost) {
  const scroll = box.scrollTop, d = h.data, note = h.kind === 'note';
  box.empty();
  box.createEl('h4', { text: note ? 'The note you drop here is' : 'Link with' });
  const row = (label: string, color: string, dash: string, key: string, count: number | null, on: boolean, pick: (() => void) | null) => {
    const r = box.createDiv({ cls: 'kgl-row' + (d.hidden.includes(key) ? ' is-hidden-link' : '') });
    const b = r.createEl('button', { cls: 'kgl-type' + (on ? ' is-on' : ''), attr: { 'aria-pressed': String(on) } });
    b.style.setProperty('--c', color);
    sample(b, color, dash);
    b.createSpan({ cls: 'kgl-name', text: label });
    if (count !== null) b.createSpan({ cls: 'kgm-n', text: String(count) });
    if (pick) b.addEventListener('click', pick); else { b.addClass('is-plain'); b.disabled = true; b.removeAttribute('aria-pressed'); }
    if (count !== null && h.eyes) {
      const off = d.hidden.includes(key), e = r.createEl('button', { cls: 'kgl-eye', attr: { 'aria-label': `${off ? 'Show' : 'Hide'} ${label}` } });
      setIcon(e, off ? 'eye-off' : 'eye');
      e.addEventListener('click', () => h.toggle(key));
    }
    return b;
  };
  for (const t of orderedTypes(d.areas)) {
    const c = d.areas[t], dash = LINES[lineOf(c)], rev = reverseOf(c), on = d.active === t;
    row(t, c.color, dash, t, h.counts.get(t) ?? 0, on && !h.back, () => h.choose(t, false)).dataset.link = t;
    if (rev) row(rev, c.color, dash, t, null, on && h.back, () => h.choose(t, true)).dataset.link = t;
  }
  row('Plain [[links]]', h.kind === 'map' || h.kind === 'ring' ? TEAL : PLAIN, '', plainKey(h.kind), h.counts.get('') ?? 0, false, null);
  if (h.shared !== undefined) row('Shared notes', TEAL, '', SHARED, h.shared, false, null);
  const n = box.createEl('button', { cls: 'kgl-new', attr: { 'aria-label': 'New link type' } });
  setIcon(n.createSpan(), 'plus');
  n.appendText('New link type');
  n.addEventListener('click', () => h.create());
  box.createEl('p', { text: note ? 'Drag notes from the list onto the map. The words under a note describe that note. Right-click a line to turn it around or change it.' : 'Drag one note onto another. The words you choose describe the note you drag. Right-click a link type to edit it.' });
  const w = h.domain;
  if (w) {
    box.createEl('h4', { text: 'Notes outside the domain' });
    const seg = box.createDiv({ cls: 'kgt-tabs kgl-depth' });
    ['None', '1 step', '2 steps'].forEach((label, i) => {
      const b = seg.createEl('button', { cls: 'kgt-tab' + (d.depth === i ? ' is-on' : ''), text: label, attr: { 'aria-pressed': String(d.depth === i) } });
      b.addEventListener('click', () => w.depth(i));
    });
    if (w.left) box.createEl('p', { text: `${w.left} more notes are linked than fit here. Hide a link type to see others.` });
    box.createEl('h4', { text: `Note types in ${w.name}` });
    const legend = (label: string, color: string, count: number, square: boolean, on: boolean, fn: () => void) => {
      const b = box.createEl('button', { cls: 'kgl-type' + (on ? ' is-on' : '') });
      b.style.setProperty('--c', color);
      b.createSpan({ cls: 'kgt-pip' + (square ? ' is-square' : '') });
      b.createSpan({ cls: 'kgl-name', text: label });
      b.createSpan({ cls: 'kgm-n', text: String(count) });
      b.addEventListener('click', fn);
      return b;
    };
    w.types.forEach(t => { const b = legend(t.label, t.color, t.count, false, w.only === t.name, () => w.pickType(t.name)); if (t.name) b.dataset.area = t.name; });
    box.createEl('p', { text: 'Click a type to highlight its notes.' });
    if (w.outside.length) {
      box.createEl('h4', { text: 'Outside notes, by domain' });
      w.outside.forEach(o => legend(o.name || 'No domain', o.color, o.count, true, false, () => { if (o.name) w.open(o.name); }));
    }
  }
  box.scrollTop = scroll;
}

export interface LinkForm { name: string; cfg: Pick<AreaConfig, 'color' | 'extra'> }
class LinkTypeModal extends Modal {
  private result: LinkForm | null = null;
  constructor(app: App, private heading: string, private start: LinkForm, private taken: string[], private done: (v: LinkForm | null) => void) { super(app); }
  onOpen() {
    this.titleEl.setText(this.heading);
    const f = this.contentEl.createEl('form', { cls: 'kgl-form' });
    const field = (label: string, value: string, hint: string) => {
      const l = f.createEl('label', { text: label });
      const i = l.createEl('input', { type: 'text', value, attr: { placeholder: hint } });
      return i;
    };
    const name = field('Name', this.start.name, 'Inspired by'), rev = field('Read from the other note', reverseOf(this.start.cfg as AreaConfig), 'Inspired');
    f.createEl('p', { text: 'Leave the second one empty if the link means the same both ways.' });
    let line = lineOf(this.start.cfg as AreaConfig), color = this.start.cfg.color;
    const look = f.createDiv({ cls: 'kgl-look' });
    const draw = () => {
      look.empty();
      const a = look.createDiv({ cls: 'kgl-options' });
      Object.keys(LINES).forEach(l => {
        const b = a.createEl('button', { type: 'button', cls: l === line ? 'is-on' : '', attr: { 'aria-pressed': String(l === line) } });
        sample(b, color, LINES[l]);
        b.appendText(l);
        b.addEventListener('click', () => { line = l; draw(); });
      });
      const c = look.createDiv({ cls: 'kgl-options' });
      [...new Set([...AREA_COLORS, this.start.cfg.color])].forEach((x, i) => {
        const b = c.createEl('button', { type: 'button', cls: 'kgl-color' + (x === color ? ' is-on' : ''), attr: { 'aria-label': `Colour ${i + 1}`, 'aria-pressed': String(x === color) } });
        b.style.setProperty('--c', x);
        b.addEventListener('click', () => { color = x; draw(); });
      });
    };
    draw();
    const error = f.createEl('p', { cls: 'kgl-error' });
    f.addEventListener('input', () => error.setText(''));
    f.createEl('button', { text: 'Save', cls: 'mod-cta', type: 'submit' });
    f.addEventListener('submit', e => {
      e.preventDefault();
      const n = name.value.trim(), r = rev.value.trim(), used = (v: string) => this.taken.includes(v.toLowerCase());
      const wrong = !n ? 'Give it a name.' : /[/:[\]]/.test(n + r) ? 'Leave out / : [ and ].' : used(n) ? `${n} is already used.` : r && used(r) ? `${r} is already used.` : '';
      if (wrong) { error.setText(wrong); return; }
      this.result = { name: n, cfg: { color, extra: { [REVERSE]: r.toLowerCase() === n.toLowerCase() ? '' : r, [LINE]: line } } };
      this.close();
    });
    window.setTimeout(() => name.focus(), 0);
  }
  onClose() { this.contentEl.empty(); this.done(this.result); }
}
export const linkForm = (app: App, heading: string, start: LinkForm, taken: string[]) => new Promise<LinkForm | null>(r => new LinkTypeModal(app, heading, start, taken, r).open());
