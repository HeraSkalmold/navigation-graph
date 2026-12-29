// Making and changing links, the same way in both maps. Each map has one of these.
import { App, Menu, Notice } from 'obsidian';
import type NavigationGraphPlugin from '../main';
import { AREA_COLORS, AreaMapData, MapNote, UndoEntry, baseName, mergeAreaConfig } from '../data/areaModel';
import { Edge, LinkEdit, REVERSE, newLinks, orderedTypes, reverseOf } from '../data/linkModel';
import { undoLinks, writeLinks } from '../data/LinkWriter';
import { snapshot } from '../data/AreaWriter';
import { LinkForm, linkForm } from './linkPanel';

export interface LinkHost {
  app: App; plugin: NavigationGraphPlugin; root: HTMLElement;
  /** Holds this map's undo steps */
  store(): Pick<AreaMapData, 'undo' | 'areas'>;
  save(): Promise<void>;
  /** True while something is being written */
  busy(set?: boolean): boolean;
  refresh(): void;
  /** Every note of the vault this map knows, with its plain links */
  notes(): MapNote[];
  /** The panel shows which link type is chosen */
  chosen(): void;
  clearSelection(): void;
  confirm(title: string, text: string, yes: string): Promise<boolean>;
  open(path: string): Promise<void>;
  follow(): void;
}
const count = (n: number) => `${n} ${n === 1 ? 'note' : 'notes'}`;
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

export class LinkTools {
  /** Waiting for a click on the note to link with */
  linking: { paths: string[]; type: string; back: boolean } | null = null;
  /** The chosen words are the reverse name, such as "Child of" for "Parent of" */
  back = false;
  private banner: HTMLElement;
  constructor(private h: LinkHost) {
    this.banner = h.root.createDiv({ cls: 'kgl-banner is-hidden', attr: { role: 'status' } });
    h.root.tabIndex = -1;
  }
  private get links() { return this.h.plugin.links; }
  private get data() { return this.links.data; }
  title(path: string) { return cut(this.h.notes().find(n => n.path === path)?.title ?? baseName(path).replace(/\.md$/, ''), 34); }
  /** The link type in the words that were chosen */
  word(type: string, back: boolean) { return back ? reverseOf(this.links.areas[type]) || type : type; }
  says(from: string[], words: string, to: string[]) {
    const n = (l: string[]) => (l.length === 1 ? this.title(l[0]) : count(l.length));
    return `${n(from)} → ${words} → ${n(to)}`;
  }
  /** Links between all notes, also those the archive buttons leave out */
  all() { return this.links.edges(this.h.notes()); }

  /** `edits` go into notes. `config` changes the link types, `rename` is one of those. */
  async apply(label: string, edits: LinkEdit[], config?: () => void, rename?: [string, string]) {
    if (this.h.busy()) { new Notice('Still saving the last change'); return; }
    this.h.busy(true);
    const s = this.h.store(), areas = snapshot(s.areas), links = config ? snapshot(this.links.areas) : undefined;
    try {
      if (config) { config(); this.links.sync(rename); }
      const res = await writeLinks(this.h.app, edits, (p, now) => this.links.saved(p, now));
      s.undo.push({ label, files: res.files, areas, linked: true, ...(links ? { links } : {}), ...(rename ? { rename } : {}) });
      s.undo = s.undo.slice(-15);
      await this.h.save();
      if (config) await this.h.plugin.saveTypeMap();
      if (res.failed.length) new Notice(`${count(res.failed.length)} could not be changed: ${res.failed.slice(0, 3).map(baseName).join(', ')}. Check their properties for errors.`, 10000);
      else new Notice(label);
    } finally { this.h.busy(false); }
    this.h.refresh();
    this.h.follow();
  }
  static owns(e: UndoEntry) { return !!e.linked || !!e.links; }
  /** Undoes one step made here. The caller takes it off its list. */
  async undo(e: UndoEntry): Promise<{ skipped: string[] }> {
    const res = await undoLinks(this.h.app, e.files, (p, now) => this.links.saved(p, now));
    if (e.links) {
      const back = e.rename && ([e.rename[1], e.rename[0]] as [string, string]), d = this.data;
      d.areas = e.links;
      if (back) { if (d.active === back[0]) d.active = back[1]; d.hidden = d.hidden.map(x => (x === back[0] ? back[1] : x)); }
      if (!d.areas[d.active]) d.active = orderedTypes(d.areas)[0] ?? '';
      this.links.sync(back);
      await this.h.plugin.saveTypeMap();
    }
    return res;
  }

  /** `from` are the notes the words describe: "A → Child of → B" */
  async connect(from: string[], type: string, back: boolean, to: string[]) {
    if (!this.links.areas[type]) { new Notice('Choose a link type first'); return; }
    // Only the main name is ever written. "A is child of B" is saved in B as "Parent of A".
    const list = back ? newLinks(to, type, from, this.all(), this.links.areas) : newLinks(from, type, to, this.all(), this.links.areas);
    if (!list.length) { new Notice('Already linked'); return; }
    const files = new Set(list.map(l => l[0])).size;
    const ends = (i: 0 | 1) => [...new Set(list.map(l => l[i]))], label = this.says(ends(back ? 1 : 0), this.word(type, back), ends(back ? 0 : 1));
    if (list.length > 20 && !(await this.h.confirm(`Make ${list.length} links?`, `${label}. This writes the property "Link ${type}" in ${count(files)}. You can undo it.`, 'Link'))) return;
    this.h.clearSelection();
    await this.apply(label, list.map(([a, b]) => ({ path: a, add: [{ type, to: b }] })));
  }
  private takeOut(e: Edge): LinkEdit[] { return e.at.map(p => ({ path: p.file, remove: [{ key: p.key, to: p.to }] })); }
  /** Gives the line another type. `turn`: the other way round */
  async retype(e: Edge, type: string, turn = false) {
    const [a, b] = turn ? [e.b, e.a] : [e.a, e.b];
    const there = !newLinks([a], type, [b], this.all(), this.links.areas).length;
    await this.apply(this.says([a], type, [b]), [...this.takeOut(e), ...(there ? [] : [{ path: a, add: [{ type, to: b }] }])]);
  }
  private taken(but?: string) {
    return Object.keys(this.links.areas).filter(t => t !== but).flatMap(t => [t, reverseOf(this.links.areas[t])]).filter(Boolean).map(t => t.toLowerCase());
  }
  async newType(): Promise<string | null> {
    const used = Object.values(this.links.areas), color = AREA_COLORS.find(c => !used.some(a => a.color === c)) ?? AREA_COLORS[used.length % AREA_COLORS.length];
    const f = await linkForm(this.h.app, 'New link type', { name: '', cfg: { color } }, this.taken());
    if (!f) return null;
    this.data.active = f.name; this.back = false;
    await this.apply(`Created ${f.name}`, [], () => this.links.add(f.name, f.cfg));
    return f.name;
  }
  async editType(type: string) {
    const c = this.links.areas[type], f = await linkForm(this.h.app, `Edit ${type}`, { name: type, cfg: c }, this.taken(type));
    if (!f) return;
    await this.change(type, f);
  }
  async change(type: string, f: LinkForm) {
    // Notes hold the name in a property, also when someone typed the reverse name.
    const c = this.links.areas[type], edits: LinkEdit[] = [], old = reverseOf(c), rev = f.cfg.extra?.[REVERSE] ?? '';
    this.links.typed.forEach((l, path) => l.forEach(p => {
      const n = p.name.toLowerCase();
      if (n === type.toLowerCase() && f.name !== type) edits.push({ path, move: [{ key: p.key, type: f.name }] });
      else if (old && n === old.toLowerCase() && rev !== old) {
        if (rev) edits.push({ path, move: [{ key: p.key, type: rev }] });
        else p.to.forEach(to => edits.push({ path, remove: [{ key: p.key, to }] }, { path: to, add: [{ type: f.name, to: path }] }));
      }
    }));
    if (this.data.active === type) this.data.active = f.name;
    this.data.hidden = this.data.hidden.map(x => (x === type ? f.name : x));
    await this.apply(f.name === type ? `Changed ${type}` : `Renamed ${type} to ${f.name}`, edits, () => {
      if (f.name !== type) mergeAreaConfig(this.data as unknown as AreaMapData, type, f.name);
      Object.assign(this.links.areas[f.name], { color: f.cfg.color, extra: { ...f.cfg.extra } });
    }, f.name === type ? undefined : [type, f.name]);
  }

  /** The next note that is clicked gets the link */
  start(paths: string[], type: string, back: boolean) {
    this.linking = { paths, type, back };
    this.data.active = type; this.back = back;
    this.banner.empty();
    this.banner.createSpan({ text: `${paths.length === 1 ? this.title(paths[0]) : count(paths.length)} → ${this.word(type, back)} → now click a note` });
    this.banner.createEl('button', { text: 'Cancel' }).addEventListener('click', () => this.stop());
    this.banner.removeClass('is-hidden');
    this.h.chosen();
    this.h.root.focus();
  }
  stop() { this.linking = null; this.banner.addClass('is-hidden'); }
  /** True when the click was meant for a link */
  clicked(note: string): boolean {
    const l = this.linking;
    if (!l) return false;
    this.stop();
    void this.connect(l.paths, l.type, l.back, [note]);
    return true;
  }
  /** What dropping these notes on that note does, in words and as an action */
  plan(paths: string[], to: string): { hint: string; run: () => Promise<void> } | null {
    const type = this.data.active, back = this.back, from = paths.filter(p => p !== to);
    if (!this.links.areas[type] || !from.length) return null;
    return { hint: this.says(from, this.word(type, back), [to]), run: () => this.connect(from, type, back, [to]) };
  }

  // ---- menus ----
  /** Both names of every link type */
  words(): Array<{ type: string; back: boolean; word: string }> {
    return orderedTypes(this.links.areas).flatMap(type => {
      const r = reverseOf(this.links.areas[type]);
      return [{ type, back: false, word: type }, ...(r ? [{ type, back: true, word: r }] : [])];
    });
  }
  noteMenu(m: Menu, paths: string[]) {
    m.addItem(i => i.setTitle(paths.length > 1 ? `Link ${count(paths.length)}, then click a note` : 'Link, then click a note').setIsLabel(true));
    this.words().forEach(w => m.addItem(i => i.setTitle(`${w.word} …`).setIcon('spline').onClick(() => this.start(paths, w.type, w.back))));
    m.addItem(i => i.setTitle('New link type').setIcon('plus').onClick(async () => { const k = await this.newType(); if (k) this.start(paths, k, false); }));
  }
  lineMenu(m: Menu, e: Edge) {
    const say = (t: string) => m.addItem(i => i.setTitle(t).setIsLabel(true)), add = (t: string, icon: string, fn: () => void) => m.addItem(i => i.setTitle(t).setIcon(icon).onClick(fn));
    say(`${this.title(e.a)} → ${e.type || 'Plain link'} → ${this.title(e.b)}`);
    if (e.type && reverseOf(this.links.areas[e.type])) { add('Turn it around', 'arrow-left-right', () => void this.retype(e, e.type, true)); m.addSeparator(); }
    this.words().filter(w => w.type !== e.type).forEach(w => add(e.type ? `Change to ${w.word}` : `Give it the type ${w.word}`, 'spline', () => void this.retype(e, w.type, w.back)));
    m.addSeparator();
    if (e.type) add('Remove link', 'x', () => void this.apply(`Removed the link ${this.says([e.a], e.type, [e.b])}`, this.takeOut(e)));
    else say('The plain link stays in the text');
  }
  typeMenu(m: Menu, type: string) {
    const c = this.links.areas[type], own = this.links.noteOf(type), used = this.all().filter(x => x.type === type).length;
    if (!c) return;
    m.addItem(i => i.setTitle('Edit').setIcon('pencil').onClick(() => void this.editType(type)));
    if (own) m.addItem(i => i.setTitle('Open its note').setIcon('file-text').onClick(() => void this.h.open(own)));
    const names = [type, reverseOf(c)].map(x => x.toLowerCase());
    // Counted over the properties too, so a link to a note that does not exist yet keeps its type.
    if (!used && ![...this.links.typed.values()].some(l => l.some(p => names.includes(p.name.toLowerCase())))) {
      m.addItem(i => i.setTitle('Delete unused link type').setIcon('trash-2').onClick(() => void this.apply(`Deleted ${type}`, [], () => {
        delete this.links.areas[type];
        if (this.data.active === type) this.data.active = orderedTypes(this.links.areas)[0] ?? '';
      })));
    } else m.addItem(i => i.setTitle(`Used by ${used} ${used === 1 ? 'link' : 'links'}`).setIsLabel(true));
  }
}
