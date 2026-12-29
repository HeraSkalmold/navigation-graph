import { App, Component, ItemView, Menu, Notice, Scope, TFile, WorkspaceLeaf, getIcon, setIcon } from 'obsidian';
import type NavigationGraphPlugin from '../main';
import {
  AREA_COLORS, AreaModel, AreaNode, MapNote, Tie, addArea, applyDomainDocs, areaTies, domainDocs, baseName, buildAreaModel, ensureAreas,
  areaName, folderOf, fullPath, isExcluded, isWithin, mergeAreaConfig, rawAreas, removeAreaConfig, setParent, trail,
} from '../data/areaModel';
import { DomainStore } from '../data/DomainStore';
import { Edit, TAGS, keyIn, keyOf, snapshot, undoAreas, writeAreas } from '../data/AreaWriter';
import { inView } from '../data/archiveTag';
import { archiveButtons, archiveMenu } from './archiveUi';
import { Pen, drawCircle, drawHubs, innerCurve } from './hubs';
import { SHARED, TEAL, drawPanel, plainKey } from './linkPanel';
import { FolderGlow, Start, folderName, folderOn, moveHint, moveNotes, newNote, pickFolder, undoMoves } from './files';
import { LinkTools } from './linkTools';
import { ask, choose, cut, pick, plural } from './dialogs';
import { drawNoteView } from './noteView';
import { startCard, viewsButton } from './viewsUi';
import { Edge, LINES, lineOf } from '../data/linkModel';
import { Ruler } from './ruler';
import { Locator, Tabs, byAttr, notesIn } from './tray';
import { haloRadius } from '../engine/typeLayout';
import { BranchMap, layoutBranches } from '../engine/branchLayout';
import { Item, Spot, layoutFocus, layoutHalo, layoutOverview, sectorOf } from '../engine/areaLayout';

export const AREA_MAP_VIEW_TYPE = 'navigation-graph-domains';

type Drag = { kind: 'notes'; paths: string[]; from: string | null; folder?: string; /** Dragged from inside a domain: also the notes in its subfolders */ deep?: string[] } | { kind: 'area'; name: string };

/** A first guess for a new domain's icon */
const ICONS: Array<[RegExp, string]> = [
  [/narrat|story|book|read/i, 'book-open'], [/work|job|career/i, 'briefcase'], [/manage|scrum|produc|project/i, 'kanban'], [/conflict|mediat|relation/i, 'handshake'],
  [/life|home|family/i, 'house'], [/music|song/i, 'music'], [/poet|writ|express/i, 'feather'], [/pkm|obsidian|knowledge/i, 'library'],
  [/lang/i, 'languages'], [/concept|idea|philo/i, 'lightbulb'], [/how/i, 'compass'], [/start-?up/i, 'rocket'], [/(^|[^a-z])art|Art|design/, 'palette'],
  [/game|unreal/i, 'gamepad-2'], [/food|recip|cook/i, 'utensils'], [/sport|health|fitness/i, 'dumbbell'], [/content|video|film/i, 'clapperboard'], [/travel/i, 'plane'], [/money|financ/i, 'wallet'],
];
export const iconFor = (name: string) => ICONS.find(([re]) => re.test(name))?.[1] ?? 'folder';

/** Thin shell. Obsidian's View has many undocumented members (open, close, ...), so the map keeps its own state in AreaMap. */
export class AreaMapView extends ItemView {
  private kgMap: AreaMap | null = null;
  constructor(leaf: WorkspaceLeaf, private kgPlugin: NavigationGraphPlugin) {
    super(leaf);
    // Obsidian's own Escape goes to the last open note. While a map is active, its keys come here first.
    this.scope = new Scope(this.app.scope);
    this.scope.register([], 'Escape', () => { this.kgMap?.escape(); return false; });
  }
  getViewType() { return AREA_MAP_VIEW_TYPE; }
  getDisplayText() { return 'Domain map'; }
  getIcon() { return 'orbit'; }
  async onOpen() {
    const box = this.containerEl.children[1] as HTMLElement;
    box.empty();
    try {
      this.kgMap = this.addChild(new AreaMap(this.app, this.kgPlugin, box));
    } catch (err) {
      console.error('[Navigation Graph] Domain map could not open', err);
      box.empty();
      box.createEl('p', { text: `The domain map could not open: ${err instanceof Error ? err.message : String(err)}`, cls: 'kgm-error' });
    }
  }
}

class AreaMap extends Component {
  private notes = new Map<string, MapNote>();
  /** Links in the text, per note. `links` in a note counts typed links too. */
  private plain = new Map<string, string[]>();
  private drawnEdges: Edge[] = []; private tools!: LinkTools; private panel!: HTMLElement;
  /** Values just written. Obsidian's cache lags a moment behind, so these win until it agrees. */
  private written = new Map<string, string[]>();
  private model!: AreaModel;
  private root!: HTMLElement; private svg!: SVGSVGElement; private world!: SVGGElement;
  private crumbs!: HTMLElement; private tray!: HTMLElement; private trayList!: HTMLElement; private bar!: HTMLElement; private newBtn!: HTMLElement; private undoBtn!: HTMLElement; private hint!: HTMLElement;
  private search = ''; private openDirs = new Set<string>(); private expanded = new Set<string>();
  private selected = new Set<string>();
  private focusName: string | null = null;
  /** The note whose links are shown, and the notes it was reached through */
  private focusNote: string | null = null; private before: string[] = [];
  /** Note types, only to know which notes are hidden */
  private types = new Map<string, string[]>();
  private view = { x: 0, y: 0, k: 1 }; private fitted = false;
  private trayOpen = true; private busy = false; private timer = 0; private side: WorkspaceLeaf | null = null;


  private store: DomainStore; private loaded = false;
  private ties: Tie[] = []; private why!: HTMLElement; private tip!: HTMLElement; private tipFor = ''; private whyFor: { a: string; b: string } | null = null;
  constructor(private app: App, private plugin: NavigationGraphPlugin, private box: HTMLElement) {
    super();
    this.store = new DomainStore(app, () => this.data.domainFolder);
  }
  private get data() { return this.plugin.areaMap; }

  onload() {
    this.root = this.box.createDiv({ cls: 'kg-view-root kgm' });
    this.ruler = new Ruler(this.root);
    this.svg = this.root.createSvg('svg', { cls: 'kgm-svg' });
    this.world = this.svg.createSvg('g');
    this.plugin.links.start();
    this.buildChrome();
    this.bindPointer();
    const linked = () => this.later();
    this.plugin.links.listeners.add(linked);
    this.register(() => this.plugin.links.listeners.delete(linked));
    this.tools = new LinkTools({
      app: this.app, plugin: this.plugin, root: this.root, store: () => this.data, save: () => this.plugin.saveAreaMap(),
      busy: set => (set === undefined ? this.busy || this.plugin.working : (this.busy = set)), refresh: () => this.refresh(), notes: () => this.withPlain(), chosen: () => this.drawPanel(),
      clearSelection: () => this.selected.clear(), confirm: (h, t, yes) => choose(this.app, h, t, [[yes, 'go']]).then(Boolean), open: p => this.openNote(p), follow: () => this.plugin.links.changedBy(linked),
    });
    this.indexAll();
    this.refresh();
    this.registerEvent(this.app.metadataCache.on('changed', f => {
      if (this.store.owns(f.path)) { if (this.loaded && this.store.changed(f)) { applyDomainDocs(this.data, this.store.docs()); this.later(); } return; }
      if (!this.busy) this.written.delete(f.path); this.indexOne(f); this.later(); }));
    // Links and properties may still be loading when the view is restored at startup.
    this.registerEvent(this.app.metadataCache.on('resolved', () => { this.indexAll(); this.later(); }));
    this.registerEvent(this.app.vault.on('delete', f => {
      const dom = this.store.removed(f.path);
      // Deleting a domain note deletes the domain, unless notes still use it. Then its note comes back.
      if (dom && this.data.areas[dom]) removeAreaConfig(this.data, dom, this.data.areas[dom].parent);
      this.notes.delete(f.path); this.later(); }));
    this.registerEvent(this.app.vault.on('rename', (f, old) => {
      this.store.moved(old, f.path);
      if (this.focusNote === old) this.focusNote = f.path;
      this.before = this.before.map(x => (x === old ? f.path : x));
      if (this.selected.delete(old)) this.selected.add(f.path);
      const w = this.written.get(old); if (w) { this.written.delete(old); this.written.set(f.path, w); }
      this.notes.delete(old); this.indexAll(); this.later(); }));
    const redraw = () => { this.showArchive(); this.showViews(); this.showStart(); this.markAll(); this.indexAll(); this.refresh(); };
    this.plugin.openMaps.add(redraw);
    this.register(() => this.plugin.openMaps.delete(redraw));
    const ro = new ResizeObserver(() => { 
      if (this.fitted || !this.svg.clientWidth) return;
      this.fitted = true;
      // In a narrow pane the list would cover the map, so start with it closed.
      if (this.root.clientWidth <= 900) { this.setPanel(false, false); this.setTray(false); } else this.fit();
     });
    ro.observe(this.root);
    this.register(() => { ro.disconnect(); window.clearTimeout(this.timer); });
  }

  // ---- data ----
  private indexOne(f: TFile) {
    if (f.extension !== 'md' || this.store.owns(f.path) || this.plugin.isTypeNote(f.path) || this.plugin.links.owns(f.path) || isExcluded(f.path, this.data.exclude)) { this.notes.delete(f.path); return; }
    const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
    const key = keyOf(fm ?? {}, this.plugin.domainKey), typeKey = keyIn(fm ?? {}, this.plugin.settings.typeProp);
    this.types.set(f.path, rawAreas(fm?.[typeKey]).map(areaName));
    const plain = this.plugin.links.index(f, fm ?? {}), links = [...new Set([...plain, ...this.plugin.links.targets(f.path)])];
    this.plain.set(f.path, plain);
    let raw = rawAreas(fm?.[key]);
    const own = this.written.get(f.path);
    if (own) { if (JSON.stringify(own) === JSON.stringify(raw)) this.written.delete(f.path); else raw = own; }
    this.notes.set(f.path, { path: f.path, title: f.basename.replace(/\.excalidraw$/, ''), areas: [...new Set(raw.map(areaName))], raw, links });
  }
  private indexAll() { this.notes.clear(); this.app.vault.getMarkdownFiles().forEach(f => this.indexOne(f)); }
  private setAreas(path: string, raw: string[]) {
    this.written.set(path, raw);
    const n = this.notes.get(path);
    if (n) { n.raw = raw; n.areas = [...new Set(raw.map(areaName))]; }
  }
  private later() {
    if (this.busy || this.plugin.working) return;
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.refresh(), 150);
  }
  private withPlain() { return [...this.notes.values()].map(n => ({ ...n, links: this.plain.get(n.path) ?? [] })); }
  /** Links between the notes the archive buttons let through */
  private edges() { return this.plugin.links.edges(this.withPlain().filter(n => this.shown(n))); }
  /** Neither archived (when those are left out) nor hidden with its domain or type */
  private shown(n: MapNote) { return inView(this.data.archiveView, this.plugin.archive.is(n.path)) && !this.plugin.isHidden(n.areas.filter(a => this.data.areas[a]), this.types.get(n.path) ?? []); }
  private get visibleAreas() { return Object.fromEntries(Object.entries(this.data.areas).filter(([a]) => !this.plugin.isHiddenDomain(a))); }
  private refresh() {
    const notes = [...this.notes.values()];
    this.plugin.links.refresh(p => this.notes.has(p));
    if (!this.loaded && this.plugin.settings.created && this.store.ready()) {
      this.store.load();
      applyDomainDocs(this.data, this.store.docs());
      this.loaded = true;
    }
    if (ensureAreas(this.data, notes)) void this.plugin.saveAreaMap();
    this.syncDomains();
    this.model = buildAreaModel({ ...this.data, areas: this.visibleAreas }, notes.filter(n => this.shown(n)));
    this.before = this.before.filter(x => this.notes.has(x));
    if (this.focusNote && !this.notes.has(this.focusNote)) this.focusNote = this.before.pop() ?? null;
    if (this.focusName && !this.model.byName.has(this.focusName)) this.focusName = null;
    this.selected.forEach(p => { if (!this.notes.has(p)) this.selected.delete(p); });
    this.draw(); this.drawTray(); this.drawBar(); this.drawPanel();
  }

  /** Colours, icons, order and nesting go into the domain notes. */
  private syncDomains(rename?: [string, string]) {
    if (!this.loaded) return;
    void this.store.sync(domainDocs(this.data, iconFor), rename);
  }

  // ---- actions ----
  /** Every change goes through here, so every change can be undone. */
  private async apply(label: string, edits: Edit[], config?: () => void, rename?: [string, string], tags = false) {
    if (this.busy || this.plugin.working) { new Notice('Still saving the last change'); return; }
    this.busy = true;
    const areas = snapshot(this.data.areas);
    config?.();
    this.syncDomains(rename);
    try {
      const res = tags ? await writeAreas(this.app, edits, (p, a) => this.plugin.archive.saved(p, a), TAGS) : await writeAreas(this.app, edits, (p, a) => this.setAreas(p, a), this.plugin.domainKey);
      // If some notes could not be rewritten, their old domain comes back by itself on refresh.
      this.data.undo.push({ label, files: res.files, areas, ...(rename ? { rename } : {}), ...(tags ? { tags } : {}) });
      this.data.undo = this.data.undo.slice(-15);
      await this.plugin.saveAreaMap();
      if (res.failed.length) new Notice(`${plural(res.failed.length)} could not be changed: ${res.failed.slice(0, 3).map(baseName).join(', ')}. Check their properties for errors.`, 10000);
      else new Notice(label);
    } finally { this.busy = false; }
    this.refresh();
  }
  private async undo() {
    const last = this.data.undo[this.data.undo.length - 1];
    if (!last || this.busy || this.plugin.working) return;
    if (last.moves) {
      this.data.undo.pop();
      const { skipped } = await undoMoves(this.app, last.moves);
      await this.plugin.saveAreaMap();
      new Notice(`Undone: ${last.label}` + (skipped.length ? `. ${skipped.length} could not go back, because the old place is taken or the file is gone.` : ''));
      this.refresh();
      return;
    }
    this.busy = true;
    try {
      const { skipped } = LinkTools.owns(last) ? await this.tools.undo(last) : last.tags ? await undoAreas(this.app, last, (p, a) => this.plugin.archive.saved(p, a), TAGS) : await undoAreas(this.app, last, (p, a) => this.setAreas(p, a), this.plugin.domainKey);
      this.data.undo.pop();
      if (!LinkTools.owns(last)) { this.data.areas = last.areas; this.syncDomains(last.rename && [last.rename[1], last.rename[0]]); }
      await this.plugin.saveAreaMap();
      new Notice(`Undone: ${last.label}` + (skipped.length ? `. Left ${plural(skipped.length)} alone because they changed since.` : ''));
    } finally { this.busy = false; }
    this.refresh();
  }
  /** Moves files to another folder, after a question */
  private async moveTo(paths: string[], to: string, folder?: string) {
    const r = await moveNotes(this.plugin, paths, to, folder);
    if (!r) return;
    this.selected.clear();
    this.data.undo.push({ label: r.label, files: [], areas: snapshot(this.data.areas), moves: r.moves });
    this.data.undo = this.data.undo.slice(-15);
    await this.plugin.saveAreaMap();
    this.refresh();
  }
  private async pickAndMove(paths: string[], folder?: string) {
    const to = await pickFolder(this.plugin, 'Move to which folder?');
    if (to !== null) await this.moveTo(paths, to, folder);
  }
  private async make(at: Start) { const p = await newNote(this.plugin, at); if (p) await this.openNote(p); }
  private async assign(paths: string[], area: string, moveFrom: string | null, setup?: () => void, opt: { sure?: boolean; parent?: string } = {}) {
    const edits = paths.filter(p => this.notes.has(p) && (moveFrom || !this.notes.get(p)!.areas.some(a => isWithin(a, area, this.data.areas))))
      // A note keeps only the lowest domain of a branch: adding Planning replaces life.
      .map(path => ({ path, add: [area], remove: [...(moveFrom ? [moveFrom] : []), ...(opt.parent !== undefined ? trail(opt.parent, this.data.areas) : trail(area, this.data.areas).slice(0, -1))] }));
    if (!edits.length && !setup) { new Notice(`Already in ${area}`); return; }
    const what = edits.length === 1 ? cut(this.notes.get(edits[0].path)!.title, 40) : plural(edits.length);
    if (edits.length > 20 && !setup && !opt.sure && !(await choose(this.app, `Add ${what} to ${area}?`, `This writes the property "${this.plugin.settings.domainProp}" in each note. You can undo it.`, [['Add', 'go']]))) return;
    this.selected.clear();
    await this.apply(moveFrom ? `Moved ${what} from ${moveFrom} to ${area}` : `Added ${what} to ${area}`, edits, setup);
  }
  /** Notes in exactly this domain, archived ones included */
  private using(area: string) { return [...this.notes.values()].filter(n => n.areas.includes(area)).length; }
  private archiveItems(m: Menu, paths: string[]) {
    archiveMenu(m, this.plugin, paths, async (label, edits) => { this.selected.clear(); await this.apply(label, edits, undefined, undefined, true); },
      p => (p.length === 1 ? cut(this.notes.get(p[0])?.title ?? '', 40) : plural(p.length)), n => choose(this.app, `Archive ${plural(n)}?`, 'This adds the tag "archive" to each note. The notes stay where they are. You can undo it.', [['Archive', 'go']]).then(Boolean));
  }
  private async merge(from: string, to: string, verb = 'Merged') {
    const edits = [...this.notes.values()].filter(n => n.areas.includes(from)).map(n => ({ path: n.path, add: [to], remove: [from] }));
    if (this.focusName === from) this.focusName = to;
    if (verb === 'Renamed') this.plugin.renamedHidden('domain', from, to);
    await this.apply(`${verb} ${from} ${verb === 'Renamed' ? 'to' : 'into'} ${to}`, edits, () => mergeAreaConfig(this.data, from, to), verb === 'Renamed' ? [from, to] : undefined);
  }
  private nest(name: string, parent: string | undefined) {
    if (parent !== undefined && isWithin(parent, name, this.data.areas)) { new Notice(`${parent} is already inside ${name}. Move it out first.`); return; }
    void this.apply(parent === undefined ? `${name} is now a top-level domain` : `Put ${name} under ${parent}`, [], () => {
      setParent(this.data, name, parent);
    });
  }
  private async create(paths: string[], suggested = '', parent?: string) {
    const name = await ask(this.app, parent ? `New sub-domain in ${parent}` : 'New domain', suggested);
    if (!name) return;
    if (name.includes('/')) { new Notice('Leave out the slash. To nest a domain, drag it onto another one.'); return; }
    if (this.data.areas[name]) { if (paths.length) await this.assign(paths, name, null); else new Notice(`${name} already exists`); return; }
    if (paths.length) await this.assign(paths, name, null, () => addArea(this.data, name, parent), { parent });
    else await this.apply(`Created ${name}`, [], () => addArea(this.data, name, parent));
  }
  /** A folder may have subfolders whose notes are in the same domain. Ask which ones are meant. */
  private async withSubfolders(d: { paths: string[]; deep?: string[] }, name: string): Promise<string[] | null> {
    const deep = d.deep ?? [];
    if (deep.length <= d.paths.length) return d.paths;
    const c = await choose(this.app, name, 'This folder has subfolders with notes in the same domain.',
      [[`With subfolders (${plural(deep.length)})`, 'all'], [`Only this folder (${plural(d.paths.length)})`, 'one']]);
    return c === 'all' ? deep : c === 'one' ? d.paths : null;
  }
  /** A folder circle inside a domain: that domain's notes in the folder, and those in its subfolders too */
  private group(folder: string, owner: string): Extract<Drag, { kind: 'notes' }> {
    const own = this.model.byName.get(owner)?.own ?? [];
    return {
      kind: 'notes', from: owner, folder,
      paths: own.filter(n => folderOf(n.path) === folder).map(n => n.path),
      deep: own.filter(n => folderOf(n.path) === folder || n.path.startsWith(folder + '/')).map(n => n.path),
    };
  }
  private async drop(d: Drag, target: string | null, isNew: boolean, at: Spot, shift: boolean) {
    if (d.kind === 'notes') {
      const folderName = d.folder !== undefined ? baseName(d.folder).replace(/^\d+\s+/, '') : '';
      if (d.deep) {
        if (!isNew && (!target || target === d.from)) return;
        const paths = await this.withSubfolders(d, folderName);
        if (!paths) return;
        if (isNew) return this.create(paths, folderName, this.focusName ?? undefined);
        return this.assign(paths, target!, shift ? d.from : null, undefined, { sure: true });
      }
      if (isNew) return this.create(d.paths, folderName, this.focusName ?? undefined);
      if (!target) return;
      if (d.folder !== undefined && d.paths.length > 1 && folderName !== target) {
        const c = await choose(this.app, `${folderName}: ${plural(d.paths.length)}`, `Where should they go in ${target}?`,
          [[`Straight into ${target}`, 'in'], [`New sub-domain in ${target}`, 'sub']]);
        if (c === 'sub') return this.create(d.paths, folderName, target);
        if (!c) return;
        return this.assign(d.paths, target, null, () => undefined);
      }
      return this.assign(d.paths, target, shift && d.from && d.from !== target ? d.from : null);
    }
    if (target && target !== d.name) {
      const n = this.using(d.name);
      const c = await choose(this.app, `${d.name} onto ${target}`, 'Merging rewrites the notes. Putting it under keeps every note as it is.',
        [[`Put ${d.name} under ${target}`, 'under'], [`Merge into ${target} (${plural(n)})`, 'merge']]);
      if (c === 'under') this.nest(d.name, target);
      if (c === 'merge') await this.merge(d.name, target);
      return;
    }
    if (!target && !this.focusName && !this.focusNote) {
      if (this.data.areas[d.name].parent !== undefined) return this.nest(d.name, undefined);
      // Dropped on empty space: re-seat it on the ring at that angle.
      const turn = (Math.atan2(at.y, at.x) + Math.PI / 2 + 2 * Math.PI) % (2 * Math.PI);
      const rest = this.model.top.map(t => t.name).filter(n => n !== d.name);
      const seat = Math.round((turn / (2 * Math.PI)) * this.model.top.length) % this.model.top.length;
      // Hidden domains keep their place between the others.
      const next = rest[seat], order = Object.keys(this.data.areas).filter(n => n !== d.name && this.data.areas[n].parent === undefined).sort((a, b) => this.data.areas[a].order - this.data.areas[b].order || a.localeCompare(b));
      order.splice(next === undefined ? order.length : order.indexOf(next), 0, d.name);
      await this.apply(`Moved ${d.name} on the map`, [], () => order.forEach((n, i) => { this.data.areas[n].order = i; }));
    }
  }

  // ---- drawing ----
  private el<K extends keyof SVGElementTagNameMap>(p: Element, tag: K, attr: Record<string, string | number>, cls = ''): SVGElementTagNameMap[K] {
    const e = p.ownerDocument.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const k of Object.keys(attr)) e.setAttribute(k, String(attr[k]));
    if (cls) e.setAttribute('class', cls);
    p.appendChild(e);
    return e;
  }
  private text(p: Element, x: number, y: number, s: string, cls: string, anchor = 'middle') {
    const t = this.el(p, 'text', { x, y, 'text-anchor': anchor, 'dominant-baseline': 'central' }, cls);
    t.textContent = s;
    return t;
  }
  private circle(p: Element, node: AreaNode, x: number, y: number, r: number, cls = '') {
    return drawCircle(this.pen, p, { name: node.name, color: node.cfg.color, icon: node.cfg.icon ?? iconFor(node.name), total: node.total, attr: { 'data-area': node.name } }, x, y, r, 'kgm-area ' + cls);
  }
  private pen: Pen = { el: (p, tag, attr, cls) => this.el(p, tag, attr, cls), text: (p, x, y, s, cls, anchor) => this.text(p, x, y, s, cls, anchor) };
  private item(p: Element, it: Item, from: Spot, color: string, owner: string, max: number) {
    this.el(p, 'line', { x1: from.x, y1: from.y, x2: it.x, y2: it.y }, 'kgm-spoke').style.setProperty('--c', color);
    this.row_(p, it, color, owner, max, cut(it.label, max));
  }
  /** A dot with its name */
  private row_(p: Element, it: Item, color: string, owner: string, max: number, label: string) {
    const g = this.el(p, 'g', { transform: `translate(${it.x} ${it.y})` }, `kgm-item is-${it.kind}`);
    g.style.setProperty('--c', it.area?.cfg.color ?? color);
    if (it.kind === 'note') { g.dataset.note = it.note!.path; g.dataset.owner = owner; if (this.selected.has(it.note!.path)) g.classList.add('is-on'); if (this.faded(it.note!.path)) g.classList.add('is-archived'); }
    if (it.kind === 'area') g.dataset.area = it.area!.name;
    if (it.kind === 'more') g.dataset.more = it.group!;
    this.el(g, 'rect', { x: it.side > 0 ? -10 : -max * 7 - 14, y: -13, width: max * 7 + 24, height: 26 }, 'kgm-hit');
    this.el(g, 'circle', { r: it.kind === 'area' ? 9 : it.kind === 'more' ? 4 : 6 }, 'kgm-dot');
    this.text(g, it.side * 16, 0, label + (it.count !== undefined ? `  ${it.count}` : ''), 'kgm-label', it.side > 0 ? 'start' : 'end');
    if (it.note) {
      const also = it.note.areas.filter(a => a !== owner);
      if (also.length && this.focusName) this.el(g, 'circle', { r: 9.5 }, 'kgm-shared').style.setProperty('--c', this.data.areas[also[0]]?.color ?? '#fff');
    }
  }
  /** Archived notes are only paler when they stand among others. */
  private faded(path: string) { return this.data.archiveView === 'all' && this.plugin.archive.is(path) ? ' is-archived' : ''; }
  private draw() {
    const w = this.world;
    while (w.firstChild) w.removeChild(w.firstChild);
    this.branchOn = ''; w.classList.remove('has-branch');
    this.drawnEdges = []; this.hovered = ''; w.classList.remove('has-lit');
    this.locator?.clear(); this.glow?.clear();
    if (this.focusNote) this.drawNote(w, this.focusNote); else if (this.focusName) this.drawFocus(w, this.model.byName.get(this.focusName)!); else this.drawOverview(w);
    this.drawCrumbs();
    this.applyView();
    this.drawWhy();
  }
  private showArchive: () => void = () => undefined; private showViews: () => void = () => undefined; private showStart: () => void = () => undefined;
  private menuShut = 0;
  private tabs!: Tabs; private locator!: Locator; private glow!: FolderGlow;
  private ruler!: Ruler; private allBtn!: HTMLElement; private linkBtn?: HTMLElement;
  private bounds = { w: 1200, h: 1200, all: 1200 };

  private drawOverview(w: SVGGElement) {
    const degree = new Map<string, number>();
    for (const n of this.notes.values()) for (const l of n.links) { degree.set(l, (degree.get(l) ?? 0) + 1); degree.set(n.path, (degree.get(n.path) ?? 0) + 1); }
    const fan = this.data.showAll ? layoutBranches(this.model.top, (n, room) => this.ruler.heading(n.name, n.total, room)) : null;
    const { circles, core, ring } = fan ? { circles: fan.branches.map(g => ({ node: g.node, x: g.x, y: g.y, r: g.r, items: [] as Item[] })), core: Math.max(112, fan.R * 0.42), ring: fan.R } : layoutOverview(this.model, degree);
    const halo = layoutHalo(this.model.notes, new Set(this.model.unplaced.map(n => n.path)), fan ? haloRadius(fan) : ring + 330);
    this.bounds = { w: (ring + 340) * 2, h: (ring + 270) * 2, all: (halo.outer + 80) * 2 };
    if (fan) this.bounds = {
      w: Math.max(-fan.box.x0, fan.box.x1) * 2 + 60, h: Math.max(-fan.box.y0, fan.box.y1) * 2 + 60,
      all: this.model.unplaced.length ? this.bounds.all : fan.reach * 2 + 80,
    };

    const loose = this.el(w, 'g', {}, 'kgm-loose');
    for (const d of halo.dots) {
      this.el(loose, 'circle', { cx: d.x, cy: d.y, r: 5, 'data-note': d.note.path }, 'kgm-free' + (this.selected.has(d.note.path) ? ' is-on' : '') + this.faded(d.note.path));
    }
    for (const s of halo.sectors) {
      this.text(loose, s.x, s.y, s.label, 'kgm-sector', Math.abs(s.x) < 90 ? 'middle' : s.x > 0 ? 'start' : 'end').dataset.sector = s.folder;
    }
    const at = new Map(circles.map(c => [c.node.name, c]));
    if (this.data.showLinks) {
      const lines = this.el(w, 'g', {}, 'kgm-ties');
      const hits = this.el(w, 'g', {});
      this.ties = this.tiesShown();
      this.ties.forEach((t, i) => {
        const a = at.get(t.a), b = at.get(t.b);
        if (!a || !b) return;
        const d = `M${a.x} ${a.y}Q${(a.x + b.x) * 0.3} ${(a.y + b.y) * 0.3} ${b.x} ${b.y}`;
        const p = this.el(lines, 'path', { d, 'stroke-width': Math.min(6, 0.8 + Math.sqrt(t.shared.length + t.links.length) * 0.6), 'data-a': t.a, 'data-b': t.b, 'data-line': i }, 'kgm-tie');
        p.style.setProperty('--c', a.node.cfg.color);
        this.el(hits, 'path', { d, 'data-tie': i }, 'kgm-tie-hit');
      });
    }
    if (fan) this.drawBranches(w, fan);
    for (const c of circles) {
      const g = this.el(w, 'g', {});
      c.items.forEach(it => this.item(g, it, c, c.node.cfg.color, c.node.name, 20));
      this.circle(g, c.node, c.x, c.y, c.r);
    }
    const hub = this.el(w, 'g', {}, 'kgm-core');
    this.el(hub, 'circle', { r: core }, 'kgm-core-disc');
    const total = this.model.notes.length, share = total ? this.model.placed / total : 0, pr = core - 12, len = 2 * Math.PI * pr;
    this.el(hub, 'circle', { r: pr }, 'kgm-track');
    this.el(hub, 'circle', { r: pr, 'stroke-dasharray': `${len * share} ${len}`, transform: 'rotate(-90)' }, 'kgm-done');
    this.text(hub, 0, -14, this.app.vault.getName(), 'kgm-title');
    this.text(hub, 0, 22, `${this.model.placed} of ${total} notes placed`, 'kgm-sub');
  }

  /** Lines between domains, without the kinds of link that are switched off in the panel */
  private tiesShown(): Tie[] {
    const off = this.plugin.links.data.hidden, pair = (a: string, b: string) => (a < b ? a + '\n' + b : b + '\n' + a), gone = new Set<string>(), kept = new Set<string>();
    this.edges().forEach(e => (off.includes(e.type || plainKey('ring')) ? gone : kept).add(pair(e.a, e.b)));
    const notes = !gone.size ? this.model.notes : this.model.notes.map(n => ({ ...n, links: n.links.filter(l => kept.has(pair(n.path, l)) || !gone.has(pair(n.path, l))) }));
    const ties = areaTies({ ...this.model, notes }, this.visibleAreas);
    if (!off.includes(SHARED)) return ties;
    return ties.map(t => ({ ...t, shared: [] })).filter(t => t.links.length);
  }
  /** Every note, in blocks per sub-domain. See branchLayout.ts. */
  private drawBranches(w: SVGGElement, map: BranchMap) {
    for (const b of map.branches) for (const k of b.blocks) {
      const color = k.owner.cfg.color, g = this.el(w, 'g', { 'data-branch': b.node.name, 'data-block': k.owner.name }, 'kgt-block');
      g.style.setProperty('--c', color);
      if (k.branch) this.el(g, 'path', { d: k.branch }, 'kgt-branch' + (k === b.blocks[0] ? '' : ' is-later'));
      k.lines.forEach(d => this.el(g, 'path', { d }, 'kgt-spoke'));
      for (const d of k.dots) this.row_(g, { x: d.x, y: d.y, side: d.side, kind: 'note', note: d.note, label: d.note.title }, color, k.owner.name, (b.width - 34) / 7, this.ruler.fit(d.note.title, b.width - 34));
      if (!k.mark) continue;
      const m = k.mark, e = this.el(g, 'g', { transform: `translate(${m.x} ${m.y})`, 'data-area': k.owner.name }, 'kgm-item is-area kgt-mark');
      this.el(e, 'rect', { x: m.side > 0 ? -12 : 4 - m.width, y: -9 * m.lines.length - 3, width: m.width + 8, height: 18 * m.lines.length + 6 }, 'kgm-hit');
      this.el(e, 'circle', { r: 9 }, 'kgm-dot');
      m.lines.forEach((l, i) => {
        const t = this.text(e, m.side * 17, (i - (m.lines.length - 1) / 2) * 17, l, 'kgm-label', m.side > 0 ? 'start' : 'end');
        if (i === m.lines.length - 1) { const c = this.el(t, 'tspan', { dx: 6 }, 'kgt-count'); c.textContent = String(k.owner.total); }
      });
    }
  }
  private branchOn = '';
  /** With all notes shown: pointing at a block or a domain leaves only that branch bright. */
  private showBranch(t: EventTarget | null) {
    const e = this.data.showAll && !this.focusName && !this.focusNote && !this.root.hasClass('is-dragging') ? (t as Element | null)?.closest?.('.kgt-block,.kgm-area') : null;
    const dom = e?.getAttribute('data-branch') ?? e?.getAttribute('data-area') ?? '', block = e?.getAttribute('data-block') ?? '';
    const key = dom + '\n' + block;
    if (key === this.branchOn) return;
    this.branchOn = key;
    this.world.classList.toggle('has-branch', !!dom);
    this.world.querySelectorAll('.kgt-block').forEach(b => b.classList.toggle('is-lit', b.getAttribute('data-branch') === dom && (!block || b.getAttribute('data-block') === block)));
    this.world.querySelectorAll('.kgm-area').forEach(b => b.classList.toggle('is-lit', b.getAttribute('data-area') === dom));
  }

  /** A link between two notes, which can be pointed at and right-clicked */
  private noteLine(p: Element, d: string, e: Edge) {
    const c = this.plugin.links.areas[e.type], dash = c ? LINES[lineOf(c)] : '';
    this.el(p, 'path', { d, 'stroke-width': c ? 1.8 : 1.4, 'data-a': e.a, 'data-b': e.b, 'data-line': 'n' + this.drawnEdges.length, ...(dash ? { 'stroke-dasharray': dash } : {}) }, 'kgm-tie is-note' + (c ? ' is-typed' : '')).style.setProperty('--c', c?.color ?? TEAL);
    this.el(p, 'path', { d, 'data-link': this.drawnEdges.length }, 'kgl-hit');
    this.drawnEdges.push(e);
  }
  /** One note, with every note it is linked to around it. Dots have the colour of their domain here. */
  private drawNote(w: SVGGElement, path: string) {
    const me = this.notes.get(path)!, color = (n: MapNote) => this.data.areas[n.areas[0]]?.color ?? '#7f7d95', hidden = this.plugin.links.data.hidden;
    // A hidden or archived note can be opened too, so its links are looked up over all notes.
    const mine = this.tools.all().filter(e => (e.a === path || e.b === path) && this.shown(this.notes.get(e.a === path ? e.b : e.a)!));
    const b = drawNoteView(w, {
      pen: this.pen, ruler: this.ruler, me, color: color(me), under: me.areas[0] ?? 'No domain', cls: this.faded(path), mine, shown: e => !hidden.includes(e.type || '~note'), types: this.plugin.links.areas,
      note: x => this.notes.get(x)!, colorOf: color, lineColor: e => this.plugin.links.areas[e.type]?.color ?? '#a9acc4', mark: n => (this.selected.has(n.path) ? ' is-on' : '') + this.faded(n.path),
      line: (p, d, e) => this.noteLine(p, d, e), placed: () => undefined,
    });
    this.bounds = { w: 2 * Math.max(-b.x0, b.x1), h: 2 * Math.max(-b.y0, b.y1), all: 2 * Math.max(-b.x0, b.x1, -b.y0, b.y1) };
  }

  private drawFocus(w: SVGGElement, node: AreaNode) {
    const { hubs, r, width, height } = layoutFocus(node, this.expanded);
    this.bounds = { w: width, h: height + 80, all: Math.max(width, height + 80) };
    const links = this.el(w, 'g', {}, 'kgm-ties'), seat = new Map<string, Spot>();
    drawHubs(this.pen, w, hubs, (it, h) => {
      if (it.note && !seat.has(it.note.path)) seat.set(it.note.path, it);
      this.item(w, it, h, h.owner.cfg.color, h.owner.name, 40);
    }, h => this.circle(w, h.area!, h.x, h.y, h.r, 'is-sub'));
    if (this.data.showLinks) {
      const nth = new Map<string, number>(), hidden = this.plugin.links.data.hidden;
      for (const e of this.edges()) {
        const a = seat.get(e.a), b = seat.get(e.b);
        if (!a || !b || hidden.includes(e.type || '~map')) continue;
        const k = e.a < e.b ? e.a + '\n' + e.b : e.b + '\n' + e.a, i = nth.get(k) ?? 0;
        nth.set(k, i + 1);
        this.noteLine(links, innerCurve(a, b, i), e);
      }
    }
    this.circle(w, node, 0, 0, r, 'is-center');
    if (!hubs.length) this.text(w, 0, r + 30, 'Empty. Drag notes from the list onto the circle.', 'kgm-sub');
  }

  // ---- panels ----
  private buildChrome() {
    const top = this.root.createDiv({ cls: 'kgm-top' });
    this.crumbs = top.createDiv({ cls: 'kgm-crumbs' });
    const tools = top.createDiv({ cls: 'kgm-tools' });
    const btn = (icon: string, label: string, fn: () => void, text = '') => {
      const b = tools.createEl('button', { cls: 'kg-btn kgm-btn', attr: { 'aria-label': label } });
      setIcon(b.createSpan(), icon);
      if (text) b.createSpan({ cls: 'kgm-btn-text', text });
      b.addEventListener('click', fn);
      return b;
    };
    this.showArchive = archiveButtons(tools, this.plugin);
    this.showViews = viewsButton(tools, this.plugin);
    this.allBtn = btn('expand', 'Show every note on the map', () => {
      this.data.showAll = !this.data.showAll; this.markAll();
      void this.plugin.saveAreaMap(); this.draw(); this.fit();
    }, 'Show all');
    this.markAll();
    this.newBtn = btn('plus', 'New domain. You can also drop notes here.', () => void this.create([], '', this.focusName ?? undefined), 'New');
    this.newBtn.dataset.new = '1';
    this.undoBtn = btn('undo-2', 'Undo', () => void this.undo());
    const l = btn('spline', 'Show or hide connections', () => { this.data.showLinks = !this.data.showLinks; l.toggleClass('kg-btn-active', this.data.showLinks); void this.plugin.saveAreaMap(); this.draw(); this.drawPanel(); });
    l.toggleClass('kg-btn-active', this.data.showLinks);
    this.linkBtn = l;
    btn('scan', 'Fit the map', () => this.fit());
    btn('orbit', 'Show everything, including loose notes', () => this.fit(true));
    btn('panel-left', 'Show or hide the list', () => this.setTray(!this.trayOpen));
    btn('panel-right', 'Show or hide the link types', () => this.setPanel(!this.data.panel));

    this.tray = this.root.createDiv({ cls: 'kgm-tray' });
    this.tabs = new Tabs(this.tray, () => this.drawTray());
    const s = this.tray.createEl('input', { cls: 'kg-filter-input', type: 'search', attr: { placeholder: 'Search notes', 'aria-label': 'Search notes' } });
    s.addEventListener('input', () => { this.search = s.value.toLowerCase(); this.drawTray(); });
    this.trayList = this.tray.createDiv({ cls: 'kgm-list' });
    this.bar = this.root.createDiv({ cls: 'kgm-bar' });
    this.panel = this.root.createDiv({ cls: 'kgl-panel' });
    this.panel.toggleClass('is-hidden', !this.data.panel);
    this.root.toggleClass('has-panel', this.data.panel);
    this.hint = this.root.createDiv({ cls: 'kgm-hint' });
    this.tip = this.root.createDiv({ cls: 'kgm-tip is-hidden' });
    this.locator = new Locator(this.root, this.svg, this.world, this.view, () => this.applyView(), () => this.inset(), this.hint, () => this.insetRight());
    this.register(() => this.locator.stop());
    this.glow = new FolderGlow(this.root, this.world, () => ({ left: this.inset(), right: this.insetRight() }));
    this.why = this.root.createDiv({ cls: 'kgm-why is-hidden' });
    this.showStart = startCard(this.root, this.plugin);
    this.showViews(); this.showStart();
  }
  private markAll() { this.linkBtn?.toggleClass('kg-btn-active', this.data.showLinks); this.allBtn.toggleClass('kg-btn-active', this.data.showAll); this.allBtn.setAttribute('aria-pressed', String(this.data.showAll)); }
  private drawPanel() {
    const l = this.plugin.links.data, counts = new Map<string, number>();
    this.edges().forEach(e => counts.set(e.type, (counts.get(e.type) ?? 0) + 1));
    drawPanel(this.panel, {
      kind: this.focusNote ? 'note' : this.focusName ? 'map' : 'ring', data: l, back: this.tools.back, counts, eyes: !!this.focusNote || this.data.showLinks,
      ...(this.focusNote || this.focusName || !this.data.showLinks ? {} : { shared: new Set(this.model.notes.filter(n => new Set(n.areas.filter(a => this.data.areas[a]).map(a => trail(a, this.data.areas)[0])).size > 1).map(n => n.path)).size }),
      choose: (t, back) => { l.active = t; this.tools.back = back; void this.plugin.saveTypeMap(); this.drawPanel(); },
      toggle: key => { l.hidden = l.hidden.includes(key) ? l.hidden.filter(x => x !== key) : [...l.hidden, key]; void this.plugin.saveTypeMap(); this.draw(); this.drawPanel(); },
      create: () => void this.tools.newType(),
    });
  }
  private setPanel(show: boolean, save = true) {
    this.data.panel = show;
    this.panel.toggleClass('is-hidden', !show);
    this.root.toggleClass('has-panel', show);
    if (save) void this.plugin.saveAreaMap();
    this.fit();
  }
  private setTray(show: boolean) { this.trayOpen = show; this.tray.toggleClass('is-hidden', !show); this.fit(); }
  /** Explains one line between two domains: the notes behind it. */
  private drawWhy() {
    const w = this.whyFor, t = w && !this.focusName && !this.focusNote && this.data.showLinks ? this.ties.find(x => x.a === w.a && x.b === w.b) : undefined;
    this.why.empty();
    this.why.toggleClass('is-hidden', !t);
    if (!t) this.whyFor = null;
    this.world.querySelectorAll('.kgm-tie').forEach(p => p.classList.toggle('is-picked', !!t && p.getAttribute('data-a') === t.a && p.getAttribute('data-b') === t.b));
    this.world.classList.toggle('has-picked', !!t);
    this.world.querySelectorAll('.kgm-area').forEach(c => c.classList.toggle('is-end', !!t && (c.getAttribute('data-area') === t.a || c.getAttribute('data-area') === t.b)));
    if (!t) return;
    const head = this.why.createDiv({ cls: 'kgm-why-head' });
    head.createEl('h4', { text: `${t.a} and ${t.b}` });
    const x = head.createEl('button', { cls: 'kgm-why-close', attr: { 'aria-label': 'Close' } });
    setIcon(x, 'x');
    x.addEventListener('click', () => { this.whyFor = null; this.drawWhy(); });
    this.why.createEl('p', { text: [t.shared.length ? plural(t.shared.length, 'shared note') : '', t.links.length ? plural(t.links.length, 'link') : ''].filter(Boolean).join(', ') });
    const list = this.why.createDiv({ cls: 'kgm-why-list' });
    const note = (box: HTMLElement, n: MapNote, cls = '') => {
      const b = box.createEl('button', { cls: 'kgm-why-note ' + cls, text: n.title, attr: { title: `${n.path}\nDomain: ${n.areas.map(a => fullPath(a, this.data.areas)).join(', ')}` } });
      b.addEventListener('click', () => this.showNote(n.path));
    };
    if (t.shared.length) {
      list.createEl('h5', { text: 'In both domains' });
      t.shared.slice().sort((p, q) => p.title.localeCompare(q.title)).forEach(n => note(list, n));
    }
    if (t.links.length) {
      list.createEl('h5', { text: 'Links between them' });
      t.links.slice().sort((p, q) => p.from.title.localeCompare(q.from.title) || p.to.title.localeCompare(q.to.title)).forEach(l => {
        const row = list.createDiv({ cls: 'kgm-why-link' });
        note(row, l.from);
        note(row, l.to, 'is-to');
      });
    }
  }
  private drawCrumbs() {
    this.crumbs.empty();
    const add = (name: string, go: string | null, last: boolean) => {
      const b = this.crumbs.createEl('button', { cls: 'kgm-crumb' + (last ? ' is-last' : ''), text: name });
      if (go) b.dataset.area = go;
      b.addEventListener('click', () => this.enter(go));
      if (!last) this.crumbs.createSpan({ text: '›' });
    };
    const path = this.focusName ? trail(this.focusName, this.data.areas) : [];
    add('All domains', null, !path.length && !this.focusNote);
    path.forEach((p, i) => add(p, p, i === path.length - 1 && !this.focusNote));
    if (this.focusNote) {
      const from = this.before[this.before.length - 1], crumb = (text: string, last: boolean, fn: () => void) => this.crumbs.createEl('button', { cls: 'kgm-crumb' + (last ? ' is-last' : ''), text }).addEventListener('click', fn);
      if (from) { crumb(this.tools.title(from), false, () => this.leave()); this.crumbs.createSpan({ text: '›' }); }
      crumb(this.tools.title(this.focusNote), true, () => this.fit());
      const open = this.crumbs.createEl('button', { cls: 'kg-btn kgm-btn', attr: { 'aria-label': 'Open this note' } });
      setIcon(open.createSpan(), 'file-text');
      open.createSpan({ cls: 'kgm-btn-text', text: 'Open note' });
      open.addEventListener('click', () => void this.openNote(this.focusNote!));
    }
    const last = this.data.undo[this.data.undo.length - 1];
    this.undoBtn.toggleClass('is-off', !last);
    this.undoBtn.setAttribute('aria-label', last ? `Undo: ${last.label}` : 'Nothing to undo');
  }
  /** Inside a domain, the other domains stay in reach along the bottom as drop targets. */
  private drawBar() {
    this.bar.empty();
    const inside = !!this.focusName || !!this.focusNote;
    this.bar.toggleClass('is-hidden', !inside);
    this.root.toggleClass('is-focus', inside);
    this.allBtn.toggleClass('is-hidden', inside);
    if (!inside) return;
    for (const t of this.model.top) {
      const b = this.bar.createEl('button', { cls: 'kgm-chip', text: t.name });
      b.dataset.area = t.name; b.style.setProperty('--c', t.cfg.color);
      b.addEventListener('click', () => this.enter(t.name));
    }
  }
  /** The notes the map holds right now: everything, or the open domain */
  private here(): MapNote[] { const f = this.focusName && !this.focusNote ? this.model.byName.get(this.focusName) : undefined; return f ? notesIn(f) : this.model.notes; }
  private tab() { return this.tabs.current(['loose', 'all'], this.model.unplaced.length ? 'loose' : 'all'); }
  private listed(): MapNote[] { return this.tab() === 'loose' ? this.model.unplaced : this.here(); }
  /** Points out a note from the list. The compact view does not draw every note: then its domain gets the ring. */
  private locate(t: EventTarget | null) {
    const path = this.root.hasClass('is-dragging') ? undefined : (t as Element | null)?.closest?.('.kgm-row')?.getAttribute('data-note'), n = path ? this.notes.get(path) : undefined;
    if (!n) { this.locator.show('', []); return; }
    const within = n.areas.filter(a => !this.focusName || isWithin(a, this.focusName, this.data.areas)), folder = folderOf(n.path);
    const where = (a: string) => `In ${trail(a, this.data.areas).join(' › ')}`;
    const finders: Array<{ css: string; say?: string }> = [{ css: byAttr('note', n.path) }];
    for (const a of within) finders.push({ css: byAttr('more', `${a}:${folder}`), say: `${where(a)}, under "more"` });
    for (const a of within) for (const up of trail(a, this.data.areas).reverse()) finders.push({ css: byAttr('area', up), say: where(a) });
    this.locator.show(n.path, finders);
  }
  private drawTray() {
    const notes = this.listed(), tab = this.tab(), here = this.here();
    this.tabs.draw([{ id: 'loose', label: 'No domain', count: this.model.unplaced.length }, { id: 'all', label: this.focusName && !this.focusNote ? `In ${this.focusName}` : 'All notes', count: here.length }], tab);
    const list = this.trayList, scroll = list.scrollTop;
    list.empty();
    const q = this.search;
    if (q) {
      const hits = notes.filter(n => n.path.toLowerCase().includes(q)).sort((a, b) => a.title.localeCompare(b.title));
      if (!hits.length) {
        list.createDiv({ cls: 'kgm-none', text: tab === 'loose' ? 'No match among these notes' : 'No notes match' });
        if (tab === 'loose') list.createEl('button', { cls: 'kgm-none kgt-link', text: `Search ${this.focusName && !this.focusNote ? `in ${this.focusName}` : 'all notes'} instead` }).addEventListener('click', () => this.tabs.choose('all'));
      }
      hits.slice(0, 200).forEach(n => this.row(list, n, 0));
      if (hits.length > 200) list.createDiv({ cls: 'kgm-none', text: `${hits.length - 200} more. Type a longer word.` });
      return;
    }
    if (!notes.length) list.createDiv({ cls: 'kgm-none', text: tab === 'loose' ? 'Every note has a domain' : 'No notes here' });
    interface Dir { path: string; name: string; dirs: Map<string, Dir>; notes: MapNote[]; n: number }
    const mk = (path: string, name: string): Dir => ({ path, name, dirs: new Map(), notes: [], n: 0 });
    const root = mk('', '');
    for (const n of notes) {
      let d = root, p = '';
      root.n++;
      for (const part of folderOf(n.path).split('/').filter(Boolean)) {
        p = p ? p + '/' + part : part;
        if (!d.dirs.has(part)) d.dirs.set(part, mk(p, part));
        d = d.dirs.get(part)!; d.n++;
      }
      d.notes.push(n);
    }
    // Skip wrapper folders that hold only one folder, such as "Vault".
    const show = (d: Dir, depth: number) => {
      [...d.dirs.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })).forEach(s => {
        const isOpen = this.openDirs.has(s.path) || (depth === 0 && d.dirs.size === 1);
        const r = list.createEl('button', { cls: 'kgm-row is-dir', attr: { 'aria-expanded': String(isOpen) } });
        r.style.paddingLeft = 8 + depth * 14 + 'px';
        r.dataset.folder = s.path;
        setIcon(r.createSpan({ cls: 'kgm-caret' }), isOpen ? 'chevron-down' : 'chevron-right');
        r.createSpan({ cls: 'kgm-row-name', text: s.name });
        r.createSpan({ cls: 'kgm-n', text: String(s.n) });
        if (isOpen) show(s, depth + 1);
      });
      d.notes.sort((a, b) => a.title.localeCompare(b.title)).forEach(n => this.row(list, n, depth));
    };
    show(root, 0);
    list.scrollTop = scroll;
  }
  private row(list: HTMLElement, n: MapNote, depth: number) {
    const r = list.createEl('button', { cls: 'kgm-row' + (this.selected.has(n.path) ? ' is-on' : ''), attr: { title: n.path } });
    r.style.paddingLeft = (n.areas.length ? 10 : 26) + depth * 14 + 'px';
    if (n.areas.length) r.createSpan({ cls: 'kgt-pip is-square' }).style.setProperty('--c', this.data.areas[n.areas[0]]?.color ?? '#7f7d95');
    r.appendText(n.title);
    r.dataset.note = n.path;
  }

  // ---- navigation ----
  private enter(name: string | null) {
    this.focusName = name; this.focusNote = null; this.before = []; this.expanded.clear();
    this.after();
  }
  /** Opens the links of a note, on top of the view it was found in */
  private showNote(path: string) {
    if (path === this.focusNote) return;
    if (this.focusNote) this.before.push(this.focusNote);
    this.focusNote = path; this.whyFor = null;
    this.after();
  }
  /** The Escape key */
  escape() {
    if (this.tools.linking) { this.tools.stop(); return; }
    // In the search field it only leaves the field.
    const el = this.root.ownerDocument.activeElement;
    if (el?.tagName === 'INPUT' && this.root.contains(el)) { this.root.focus({ preventScroll: true }); return; }
    if (Date.now() - this.menuShut < 150) return;
    if (this.whyFor) { this.whyFor = null; this.drawWhy(); } else if (this.selected.size) { this.selected.clear(); this.draw(); this.drawTray(); } else this.leave();
  }
  /** One step back */
  private leave() {
    if (this.focusNote) { this.focusNote = this.before.pop() ?? null; this.after(); }
    else if (this.focusName) this.enter(this.data.areas[this.focusName].parent ?? null);
  }
  private after() {
    this.root.focus({ preventScroll: true });
    this.tip.addClass('is-hidden'); this.tipFor = ''; this.selected.clear();
    this.draw(); this.drawTray(); this.drawBar(); this.drawPanel(); this.fit();
  }
  private insetRight() { return this.data.panel && this.root.clientWidth > 700 ? 236 : 0; }
  private inset() { return this.trayOpen && this.root.clientWidth > 700 ? 280 : 0; }
  private fit(all = false) {
    const left = this.inset(), W = this.svg.clientWidth - left - this.insetRight(), H = this.svg.clientHeight - 56 - (this.focusName || this.focusNote ? 48 : 0);
    if (W <= 0 || H <= 0) return;
    const b = this.bounds;
    let k = all ? Math.min(W, H) / b.all : Math.min(W / b.w, H / b.h);
    // A long domain scrolls instead of shrinking until its labels are unreadable.
    if (!all && this.focusName && !this.focusNote) k = Math.max(k, Math.min(0.75, W / b.w));
    // With every note shown, stay readable around the centre instead of shrinking further.
    if (!all && !this.focusName && !this.focusNote && this.data.showAll) k = Math.max(k, 0.42);
    this.view.k = Math.min(1.3, k);
    this.view.x = left + W / 2;
    this.view.y = 56 + ((this.focusName || this.focusNote) && b.h * k > H && !all ? (b.h / 2) * this.view.k : H / 2);
    this.applyView();
  }
  private applyView() {
    this.world.setAttribute('transform', `translate(${this.view.x} ${this.view.y}) scale(${this.view.k})`);
    this.root.toggleClass('is-far', this.view.k < 0.38);
  }
  private zoomAt(px: number, py: number, f: number) {
    const v = this.view, k = Math.max(0.12, Math.min(3, v.k * f));
    v.x = px - ((px - v.x) * k) / v.k; v.y = py - ((py - v.y) * k) / v.k; v.k = k;
    this.applyView();
  }
  private async openNote(path: string) {
    const f = this.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) return;
    const el = (this.side as unknown as { containerEl?: HTMLElement } | null)?.containerEl;
    if (!this.side || !el?.isConnected) this.side = this.app.workspace.getLeaf('split', 'vertical');
    await this.side.openFile(f, { active: false });
  }

  // ---- pointer ----
  private data_(t: EventTarget | null, key: string): string | undefined {
    const e = (t as Element | null)?.closest?.(`[data-${key}]`);
    return e?.getAttribute(`data-${key}`) ?? undefined;
  }
  private looseIn(folder: string, sector = false) {
    return (sector ? this.model.unplaced : this.listed()).filter(n => (sector ? sectorOf(n.path) === folder : n.path.startsWith(folder + '/'))).map(n => n.path);
  }
  private bindPointer() {
    const root = this.root;
    this.registerDomEvent(this.svg as unknown as HTMLElement, 'wheel', e => {
      e.preventDefault();
      this.locator.stop();
      const r = root.getBoundingClientRect();
      this.zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)));
    }, { passive: false });
    this.registerDomEvent(root, 'pointerover', e => this.hover(this.data_(e.target, 'area') ?? this.data_(e.target, 'note'), this.data_(e.target, 'tie') ?? (this.svg.contains(e.target as Node) && this.data_(e.target, 'link') ? 'n' + this.data_(e.target, 'link') : undefined)));
    // Our own label: the browser's tooltip waits about a second.
    this.registerDomEvent(root, 'pointerleave', () => { this.locator.clear(); if (!root.hasClass('is-dragging')) this.glow.clear(); });
    this.registerDomEvent(root, 'pointermove', e => { this.locate(e.target); this.showTip(e); this.showFolder(e); this.showBranch(this.svg.contains(e.target as Node) ? e.target : null); });
    this.registerDomEvent(root, 'pointerleave', () => this.tip.addClass('is-hidden'));
    this.registerDomEvent(root, 'contextmenu', e => this.menu(e));
    // Clicking anywhere on the map lets it hear the keys.
    root.tabIndex = -1;
    this.registerDomEvent(root, 'pointerdown', e => {
      if (e.button !== 0) return;
      const t = e.target as Element, svg = this.svg.contains(t), row = t.closest('.kgm-row');
      if (!svg && !row) return;
      const note = this.data_(t, 'note'), area = this.data_(t, 'area'), folder = this.data_(t, 'folder'), sector = this.data_(t, 'sector'), more = this.data_(t, 'more'), line = this.data_(t, 'tie'), group = this.data_(t, 'group');
      const owner = this.data_(t, 'owner') ?? null;
      const doc = root.ownerDocument, win = doc.defaultView!, r0 = root.getBoundingClientRect();
      const sx = e.clientX, sy = e.clientY, vx = this.view.x, vy = this.view.y;
      let drag: Drag | null = null, moved = false, ghost: HTMLElement | null = null, over: Element | null = null, box: HTMLElement | null = null;
      const target = (ev: PointerEvent) => {
        const h = doc.elementFromPoint(ev.clientX, ev.clientY);
        if (!h || !root.contains(h)) return null;
        const c = h.closest('[data-new],[data-area]');
        if (drag?.kind === 'area') return c?.getAttribute('data-area') === drag.name || c?.hasAttribute('data-new') ? null : c;
        // A folder's circle, its name outside the ring, or its row in the list: that moves files.
        const f = c ? null : h.closest('[data-group],[data-folder],[data-sector]');
        if (f) return f;
        if (c || !this.svg.contains(h)) return c;
        // With one note open, dropping from the list anywhere links with that note.
        if (this.focusNote && row && drag?.kind === 'notes') return this.svg;
        const n = h.closest('[data-note]');
        return n && !drag?.paths.includes(n.getAttribute('data-note')!) ? n : null;
      };
      const move = (ev: PointerEvent) => {
        const dx = ev.clientX - sx, dy = ev.clientY - sy;
        if (!moved && Math.hypot(dx, dy) < 5) return;
        if (!moved) {
          moved = true;
          if (note) drag = { kind: 'notes', paths: this.selected.has(note) ? [...this.selected] : [note], from: owner };
          else if (group !== undefined && owner) drag = this.group(group, owner);
          else if (area && area !== this.focusName) drag = { kind: 'area', name: area };
          else if (folder !== undefined) drag = { kind: 'notes', paths: this.looseIn(folder), from: null, folder };
          else if (sector !== undefined) drag = { kind: 'notes', paths: this.looseIn(sector, true), from: null, folder: sector };
          else if (svg && ev.shiftKey) box = root.createDiv({ cls: 'kgm-marquee' });
          if (drag) {
            const many = drag.kind === 'notes' && drag.paths.length !== 1;
            ghost = root.createDiv({ cls: 'kgm-ghost', text: drag.kind === 'area' ? drag.name : drag.deep ? `${baseName(drag.folder ?? '')} (${plural(drag.paths.length)})` : many ? plural(drag.paths.length) : cut(this.notes.get(drag.paths[0])?.title ?? '', 40) });
            root.addClass('is-dragging');
            this.tip.addClass('is-hidden');
            this.showBranch(null);
            this.locator.clear();
            this.glow.hideCard();
          }
        }
        if (drag && ghost) {
          ghost.style.transform = `translate(${ev.clientX - r0.left + 12}px,${ev.clientY - r0.top + 12}px)`;
          const o = target(ev);
          const map = o === (this.svg as Element);
          if (o !== over) { over?.classList.remove('is-over'); if (!map) o?.classList.add('is-over'); over = o; }
          root.toggleClass('is-map-target', map);
          const into = o && !map && drag.kind === 'notes' ? folderOn(o) : undefined;
          const n = o?.getAttribute('data-area'), other = map ? this.focusNote : o?.getAttribute('data-note'), link = other && drag.kind === 'notes' ? this.tools.plan(drag.paths, other) : null;
          this.hint.textContent = into !== undefined && drag.kind === 'notes' ? moveHint(this.plugin, drag.paths, into, drag.folder) ?? `Already in the folder ${folderName(into)}` : link ? link.hint : o?.hasAttribute('data-new') ? 'Drop to create a new domain'
            : drag.kind === 'area' ? (n ? `Drop to merge with ${n}, or put it under ${n}` : this.focusName ? 'Drop on another domain' : 'Drop here to move it on the ring')
            : !n ? 'Drop on a domain, on a note to link them, or on a folder to move the file' : n === drag.from ? `Already in ${n}` : ev.shiftKey && drag.from && drag.from !== n ? `Move from ${drag.from} to ${n}` : drag.from && isWithin(n, drag.from, this.data.areas) ? `Put in ${n}` : `Add to ${n}` + (drag.from ? '. Hold Shift to move instead' : '');
        } else if (box) {
          Object.assign(box.style, { left: Math.min(sx, ev.clientX) - r0.left + 'px', top: Math.min(sy, ev.clientY) - r0.top + 'px', width: Math.abs(dx) + 'px', height: Math.abs(dy) + 'px' });
        } else if (svg) { this.view.x = vx + dx; this.view.y = vy + dy; this.applyView(); }
      };
      const stop = () => {
        win.removeEventListener('pointermove', move); win.removeEventListener('pointerup', up); win.removeEventListener('pointercancel', stop);
        ghost?.remove(); box?.remove(); over?.classList.remove('is-over'); root.removeClass('is-dragging', 'is-map-target'); this.hint.textContent = ''; if (drag) this.glow.clear();
      };
      const up = (ev: PointerEvent) => {
        const o = drag ? target(ev) : null, frame = box?.getBoundingClientRect();
        stop();
        if (drag) {
          const onMap = this.svg.contains(doc.elementFromPoint(ev.clientX, ev.clientY));
          if (!o && !onMap) return;
          const at = { x: (ev.clientX - r0.left - this.view.x) / this.view.k, y: (ev.clientY - r0.top - this.view.y) / this.view.k };
          const into = o && o !== (this.svg as Element) && drag.kind === 'notes' ? folderOn(o) : undefined;
          if (into !== undefined && drag.kind === 'notes') { if (moveHint(this.plugin, drag.paths, into, drag.folder)) void this.moveTo(drag.paths, into, drag.folder); return; }
          const other = o === (this.svg as Element) ? this.focusNote : o?.getAttribute('data-note');
          if (other) { if (drag.kind === 'notes') void this.tools.plan(drag.paths, other)?.run(); return; }
          void this.drop(drag, o?.getAttribute('data-area') ?? null, !!o?.hasAttribute('data-new'), at, ev.shiftKey);
        } else if (frame) {
          this.world.querySelectorAll('[data-note]').forEach(x => {
            const b = (x.querySelector('.kgm-dot') ?? x).getBoundingClientRect(), cx = b.left + b.width / 2, cy = b.top + b.height / 2;
            if (cx > frame.left && cx < frame.right && cy > frame.top && cy < frame.bottom) this.selected.add(x.getAttribute('data-note')!);
          });
          this.draw(); this.drawTray();
          if (this.selected.size) new Notice(`${plural(this.selected.size)} selected. Drag any of them onto a domain, or onto a note to link them.`);
        } else if (!moved) {
          if (note && this.tools.clicked(note)) return;
          if (note) {
            if (ev.ctrlKey || ev.metaKey || ev.shiftKey) { if (!this.selected.delete(note)) this.selected.add(note); this.draw(); this.drawTray(); }
            else if (note === this.focusNote) void this.openNote(note); else this.showNote(note);
          } else if (more) { this.expanded.add(more); this.draw(); }
          else if (area) { if (area !== this.focusName) this.enter(area); }
          else if (folder !== undefined) { if (!this.openDirs.delete(folder)) this.openDirs.add(folder); this.drawTray(); }
          else if (line !== undefined) { const t = this.ties[Number(line)]; this.whyFor = { a: t.a, b: t.b }; this.drawWhy(); }
          else if (svg && this.whyFor) { this.whyFor = null; this.drawWhy(); }
          else if (svg && this.selected.size) { this.selected.clear(); this.draw(); this.drawTray(); }
        }
      };
      win.addEventListener('pointermove', move); win.addEventListener('pointerup', up); win.addEventListener('pointercancel', stop);
    });
    // Rows are buttons: keep Enter and Space working without a mouse.
    this.registerDomEvent(root, 'click', e => {
      if (e.detail !== 0) return;
      const row = (e.target as Element).closest<HTMLElement>('.kgm-row');
      if (row?.dataset.note) { if (!this.tools.clicked(row.dataset.note)) this.showNote(row.dataset.note); }
      else if (row?.dataset.folder) { if (!this.openDirs.delete(row.dataset.folder)) this.openDirs.add(row.dataset.folder); this.drawTray(); }
    });
  }
  /** The notes behind a folder's name outside the ring */
  private showFolder(e: PointerEvent) {
    if (e.buttons) return;
    if (this.root.hasClass('is-dragging')) return;
    const f = this.svg.contains(e.target as Node) ? this.data_(e.target, 'sector') : undefined, r = this.root.getBoundingClientRect();
    this.glow.show(f, () => this.looseIn(f!, true).map(p => this.notes.get(p)!), { x: e.clientX - r.left, y: e.clientY - r.top });
  }
  /** Name of the note under the pointer, at once. The list on the left already shows names. */
  private showTip(e: PointerEvent) {
    const path = this.svg.contains(e.target as Node) && !this.root.hasClass('is-dragging') ? this.data_(e.target, 'note') : undefined;
    const n = path !== undefined ? this.notes.get(path) : undefined;
    const group = !n && this.svg.contains(e.target as Node) && !this.root.hasClass('is-dragging') ? this.data_(e.target, 'group') : undefined;
    const line = !n && group === undefined && this.svg.contains(e.target as Node) && !this.root.hasClass('is-dragging') ? this.drawnEdges[Number(this.data_(e.target, 'link') ?? -1)] : undefined;
    this.tip.toggleClass('is-hidden', !n && !line && group === undefined);
    if (line) {
      this.tipFor = '';
      this.tip.empty();
      this.tip.createDiv({ cls: 'kgm-tip-name', text: `${this.tools.title(line.a)} → ${line.type || 'Plain link'} → ${this.tools.title(line.b)}` });
      this.tip.createDiv({ cls: 'kgm-tip-more', text: line.type ? 'Right-click to change or remove' : 'Right-click to give it a link type' });
    }
    if (group !== undefined && this.tipFor !== 'folder ' + group) {
      this.tipFor = 'folder ' + group;
      this.tip.empty();
      this.tip.createDiv({ cls: 'kgm-tip-name', text: baseName(group) || 'Vault root' });
      this.tip.createDiv({ cls: 'kgm-tip-more', text: `${plural(this.group(group, this.data_(e.target, 'owner') ?? '').paths.length)}. ${folderOf(group).split('/').slice(-3).join(' › ')}` });
    }
    if (!n && !line && group === undefined) { this.tipFor = ''; return; }
    if (n && this.tipFor !== n.path) {
      this.tipFor = n.path;
      this.tip.empty();
      this.tip.createDiv({ cls: 'kgm-tip-name', text: n.title });
      this.tip.createDiv({ cls: 'kgm-tip-more', text: n.areas.length ? n.areas.map(a => trail(a, this.data.areas).join(' › ')).join(', ') : folderOf(n.path).split('/').slice(-2).join(' › ') });
      if (this.plugin.archive.is(n.path)) this.tip.createDiv({ cls: 'kgm-tip-more', text: 'Archived' });
    }
    const r = this.root.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, w = this.tip.offsetWidth, h = this.tip.offsetHeight;
    this.tip.style.left = (x + 14 + w > r.width ? Math.max(4, x - w - 10) : x + 14) + 'px';
    this.tip.style.top = (y + 16 + h > r.height ? y - h - 10 : y + 16) + 'px';
  }
  private hovered = '';
  private hover(key?: string, line?: string) {
    const id = line !== undefined ? 'line ' + line : key ?? '';
    if (id === this.hovered) return;
    this.hovered = id;
    let any = false;
    this.world.querySelectorAll('.kgm-tie').forEach(p => {
      const on = line !== undefined ? p.getAttribute('data-line') === line : !!key && (p.getAttribute('data-a') === key || p.getAttribute('data-b') === key);
      p.classList.toggle('is-lit', on); any = any || on;
    });
    this.world.classList.toggle('has-lit', any);
  }
  private menu(e: MouseEvent) {
    const t = e.target, group = this.data_(t, 'group'), note = this.data_(t, 'note'), area = this.data_(t, 'area'), folder = this.data_(t, 'folder') ?? this.data_(t, 'sector'), link = this.data_(t, 'link');
    const empty = link === undefined && note === undefined && area === undefined && folder === undefined && group === undefined;
    if (empty && t !== this.svg) return;
    e.preventDefault();
    // Ctrl + right-click adds the note to the selection first.
    if (note !== undefined && (e.ctrlKey || e.metaKey) && !this.selected.has(note)) { this.selected.add(note); this.draw(); this.drawTray(); }
    const m = new Menu();
    const add = (title: string, icon: string, fn: () => unknown) => m.addItem(i => i.setTitle(title).setIcon(icon).onClick(() => { void fn(); }));
    const names = () => Object.keys(this.data.areas).sort((a, b) => a.localeCompare(b));
    if (empty) add(this.focusName && !this.focusNote ? `New note in ${this.focusName}` : 'New note', 'file-plus', () => this.make({ domain: this.focusNote ? null : this.focusName, like: this.focusName ? this.here().map(n => n.path) : [] }));
    else if (link !== undefined) {
      if (this.svg.contains(t as Node)) this.tools.lineMenu(m, this.drawnEdges[Number(link)]); else this.tools.typeMenu(m, link);
    } else if (group !== undefined) {
      const owner = this.data_(t, 'owner') ?? '', d = this.group(group, owner), name = baseName(group).replace(/^\d+\s+/, '');
      add('New note in this folder', 'file-plus', () => this.make({ folder: group, domain: owner }));
      add('Move to another folder', 'folder-input', () => this.pickAndMove(d.paths, group));
      m.addSeparator();
      add(`Make this a sub-domain of ${owner}`, 'plus', async () => { const p = await this.withSubfolders(d, name); if (p) await this.create(p, name, owner); });
      add('Put in domain', 'corner-down-right', async () => {
        const n = await pick(this.app, `Put ${name} in`, names().filter(x => x !== owner));
        const p = n ? await this.withSubfolders(d, name) : null;
        if (n && p) await this.assign(p, n, null, undefined, { sure: true });
      });
      add(`Remove from ${owner}`, 'x', async () => { const p = await this.withSubfolders(d, name); if (p) await this.apply(`Removed ${plural(p.length)} from ${owner}`, p.map(path => ({ path, add: [], remove: [owner] }))); });
      m.addSeparator();
      this.tools.noteMenu(m, d.paths);
      m.addSeparator();
      this.archiveItems(m, d.deep ?? d.paths);
    } else if (note !== undefined) {
      const owner = this.data_(t, 'owner'), paths = this.selected.has(note) ? [...this.selected] : [note];
      add('Open note', 'file-text', () => void this.openNote(note));
      if (note !== this.focusNote) add('Show its links', 'waypoints', () => this.showNote(note));
      add('Add to domain', 'plus', async () => { const n = await pick(this.app, 'Add to domain', names()); if (n) await this.assign(paths, n, null); });
      if (owner) add(`Remove from ${owner}`, 'x', () => void this.apply(`Removed ${paths.length === 1 ? cut(this.notes.get(note)!.title, 40) : plural(paths.length)} from ${owner}`, paths.filter(p => this.notes.get(p)?.areas.includes(owner)).map(path => ({ path, add: [], remove: [owner] }))));
      add(paths.length > 1 ? `Move ${plural(paths.length)} to a folder` : 'Move to a folder', 'folder-input', () => this.pickAndMove(paths));
      m.addSeparator();
      this.tools.noteMenu(m, paths);
      m.addSeparator();
      this.archiveItems(m, paths);
    } else if (area !== undefined) {
      const node = this.model.byName.get(area);
      if (!node) return;
      const own = this.store.pathOf(area);
      add(`New note in ${area}`, 'file-plus', () => this.make({ domain: area, like: node.own.length ? node.own.map(n => n.path) : notesIn(node).map(n => n.path) }));
      if (own) add('Open domain note', 'file-text', () => void this.openNote(own));
      add('New sub-domain', 'plus', () => void this.create([], '', area));
      add('Rename', 'pencil', async () => {
        const n = await ask(this.app, `Rename ${area}`, area);
        if (!n || n === area) return;
        if (n.includes('/')) { new Notice('Leave out the slash. To nest a domain, drag it onto another one.'); return; }
        if (this.data.areas[n]) { if (await choose(this.app, `${n} already exists`, `Merge ${area} into it?`, [['Merge', 'go']])) await this.merge(area, n); }
        else await this.merge(area, n, 'Renamed');
      });
      add('Merge into', 'merge', async () => { const n = await pick(this.app, `Merge ${area} into`, names().filter(x => x !== area)); if (n) await this.merge(area, n); });
      add('Put under', 'corner-down-right', async () => { const n = await pick(this.app, `Put ${area} under`, names().filter(x => !isWithin(x, area, this.data.areas))); if (n) this.nest(area, n); });
      if (node.cfg.parent !== undefined) add('Make top-level', 'corner-left-up', () => this.nest(area, undefined));
      m.addSeparator();
      add('Next colour', 'palette', () => { const c = this.data.areas[area]; c.color = AREA_COLORS[(AREA_COLORS.indexOf(c.color) + 1) % AREA_COLORS.length]; void this.plugin.saveAreaMap(); this.refresh(); });
      add('Change icon', 'smile', async () => {
        const n = await ask(this.app, 'Icon name from lucide.dev', node.cfg.icon ?? '');
        if (!n) return;
        if (!getIcon(n)) { new Notice(`No icon called ${n}`); return; }
        this.data.areas[area].icon = n; void this.plugin.saveAreaMap(); this.refresh();
      });
      add('Hide from both maps', 'eye-off', () => this.plugin.hide('domain', area, true));
      if (!this.using(area)) add('Delete empty domain', 'trash-2', () => void this.apply(`Deleted ${area}`, [], () => removeAreaConfig(this.data, area, node.cfg.parent)));
    } else {
      const loose = this.looseIn(folder!, this.data_(t, 'folder') === undefined), within = this.data_(t, 'folder') !== undefined && this.tab() === 'all' && !this.focusNote ? this.focusName : null;
      add('New note in this folder', 'file-plus', () => this.make({ folder: folder!, domain: within }));
      add('Move to another folder', 'folder-input', () => this.pickAndMove(loose, folder));
      m.addSeparator();
      add('Hide this folder from both maps', 'eye-off', () => this.plugin.hide('folder', folder!, true));
      add('Make this folder a domain', 'plus', () => void this.create(this.looseIn(folder!), baseName(folder!).replace(/^\d+\s+/, '')));
      m.addSeparator();
      this.archiveItems(m, this.looseIn(folder!, this.data_(t, 'folder') === undefined));
    }
    // Escape closes the menu. The same key press must not also leave the view.
    m.onHide(() => { this.menuShut = Date.now(); });
    m.showAtMouseEvent(e);
  }
}

