import { App, Component, ItemView, Menu, Notice, Scope, TFile, ViewStateResult, WorkspaceLeaf, getIcon, setIcon } from 'obsidian';
import type NavigationGraphPlugin from '../main';
import { AREA_COLORS, AreaConfig, AreaModel, AreaNode, MapNote, addArea, applyDomainDocs, areaName, areaRoot, baseName, buildAreaModel, domainDocs, ensureAreas, folderOf, isExcluded, isWithin, mergeAreaConfig, rawAreas, readAreas, removeAreaConfig, trail } from '../data/areaModel';
import { byDomain, seedTypes, typeIcon } from '../data/typeModel';
import { Edit, NOTE_TYPE, TAGS, keyIn, keyOf, snapshot, undoAreas, writeAreas } from '../data/AreaWriter';
import { inView } from '../data/archiveTag';
import { archiveButtons, archiveMenu } from './archiveUi';
import { Ruler } from './ruler';
import { Locator, Tabs, byAttr } from './tray';
import { Item, Spot, layoutFocus, layoutHalo, layoutOverview, sectorOf } from '../engine/areaLayout';
import { Fan, FanDot, FanGroup, fanLines, haloRadius, layoutFan, seatAt } from '../engine/typeLayout';
import { ask, choose, cut, pick, plural } from './dialogs';
import { drawNoteView, noteItem } from './noteView';
import { startCard, viewsButton } from './viewsUi';
import { iconFor } from './AreaMapView';
import { Edge, LINES, lineOf } from '../data/linkModel';
import { NAME, WebSpot, layoutOutside, webPath } from '../engine/webLayout';
import { Kind, PLAIN, drawPanel, plainKey } from './linkPanel';
import { LinkTools } from './linkTools';
import { FolderGlow, Start, folderName, folderOn, moveHint, moveNotes, newNote, pickFolder, undoMoves } from './files';
import { Pen, drawCircle, drawHubs, innerCurve, splitName } from './hubs';

export const TYPE_MAP_VIEW_TYPE = 'navigation-graph-types';
const GREY = '#7f7d95';
type Drag = { kind: 'notes'; paths: string[]; folder?: string; /** Dragged from the list */ list?: boolean } | { kind: 'type'; name: string };
/** What happens when something is dropped here */
interface Plan { hint: string; run: () => Promise<void> | void }
interface Box { x0: number; x1: number; y0: number; y1: number }

/** Some air around the map, and never smaller than `min` from the centre */
const pad = (b: Box, min = 300): Box => ({ x0: Math.min(b.x0 - 30, -min), x1: Math.max(b.x1 + 30, min), y0: Math.min(b.y0 - 30, -min), y1: Math.max(b.y1 + 30, min) });

/** Thin shell, for the same reason as AreaMapView: never add fields to a class that extends Obsidian's view. */
export class TypeMapView extends ItemView {
  private kgMap: TypeMap | null = null;
  constructor(leaf: WorkspaceLeaf, private kgPlugin: NavigationGraphPlugin) {
    super(leaf);
    // Obsidian's own Escape goes to the last open note. While a map is active, its keys come here first.
    this.scope = new Scope(this.app.scope);
    this.scope.register([], 'Escape', () => { this.kgMap?.escape(); return false; });
  }
  getViewType() { return TYPE_MAP_VIEW_TYPE; }
  getDisplayText() { const o = this.kgMap?.openDomain; return o ? `${o.domain} ${o.web ? 'connections' : 'by note type'}` : 'Note types map'; }
  /** The domain this tab shows. That way a domain can be opened in a tab of its own. */
  getState() { return { ...super.getState(), ...(this.kgMap?.openDomain ?? {}) }; }
  async setState(state: unknown, result: ViewStateResult) {
    const s = state as { domain?: unknown; web?: unknown } | null;
    if (typeof s?.domain === 'string') this.kgMap?.startAt(s.domain, s.web === true);
    await super.setState(state, result);
  }
  getIcon() { return 'git-fork'; }
  async onOpen() {
    const box = this.containerEl.children[1] as HTMLElement;
    box.empty();
    try {
      this.kgMap = this.addChild(new TypeMap(this.app, this.kgPlugin, box, () => (this.leaf as unknown as { updateHeader?(): void }).updateHeader?.()));
    } catch (err) {
      console.error('[Navigation Graph] Note types map could not open', err);
      box.empty();
      box.createEl('p', { text: `The note types map could not open: ${err instanceof Error ? err.message : String(err)}`, cls: 'kgm-error' });
    }
  }
}

class TypeMap extends Component {
  /** Every note in the vault that is not hidden. `areas` holds its note type. */
  private notes = new Map<string, MapNote>();
  private domains = new Map<string, string[]>();
  /** Shared by all open maps of note types, so two tabs never write over each other */
  private get shared() { return this.plugin.types; }
  private get written() { return this.shared.written; }
  private get store() { return this.shared.store; }
  private get loaded() { return this.shared.loaded; }
  private set loaded(v: boolean) { this.shared.loaded = v; }
  private get busy() { return this.shared.busy; }
  private set busy(v: boolean) { this.shared.busy = v; }
  private model!: AreaModel;
  private root!: HTMLElement; private svg!: SVGSVGElement; private world!: SVGGElement; private lit!: SVGGElement;
  private crumbs!: HTMLElement; private tray!: HTMLElement; private trayList!: HTMLElement; private bar!: HTMLElement; private undoBtn!: HTMLElement; private hint!: HTMLElement; private tip!: HTMLElement;
  private menuShut = 0;
  private tabs!: Tabs; private locator!: Locator; private glow!: FolderGlow;
  private ruler!: Ruler;
  private search = ''; private openDirs = new Set<string>(); private selected = new Set<string>();
  /** The note type that is open, or null for the map with all types */
  private focusName: string | null = null;
  /** The connections of the domain in `domain`, instead of the note types */
  private web = false;
  /** The note whose links are shown, and the notes it was reached through */
  private focusNote: string | null = null; private before: string[] = [];
  /** All links between notes in view */
  private edges: Edge[] = [];
  private tools!: LinkTools;
  private only: string | null = null; private webLeft = 0;
  /** "n more" that were opened */
  private expanded = new Set<string>();
  /** Size of a view with circles left and right of a centre. Null for the round maps. */
  private hubs: { w: number; h: number } | null = null;
  private lines = new Map<string, Element[]>(); private drawnEdges: Edge[] = [];
  private panel!: HTMLElement;
  private linked: Set<string> | null = null;
  /** Only show notes of this main domain */
  private domain: string | null = null;
  private view = { x: 0, y: 0, k: 1 }; private fitted = false; private box: Box = { x0: -500, x1: 500, y0: -400, y1: 400 }; private outer = 500;
  private trayOpen = true; private timer = 0; private side: WorkspaceLeaf | null = null;
  private started = false; private follow = () => { this.indexAll(); this.later(); };
  private seat = new Map<string, Spot>(); private marks = new Map<string, Element[]>(); private near = new Map<string, Set<string>>();
  private hovered = ''; private tipFor = '';
  private showArchive: () => void = () => undefined; private showViews: () => void = () => undefined; private showStart: () => void = () => undefined; private showButtons: () => void = () => undefined;
  private allBtn!: HTMLElement;

  constructor(private app: App, private plugin: NavigationGraphPlugin, private host: HTMLElement, private renamed: () => void) { super(); }
  private get prop() { return this.plugin.settings.typeProp; }
  private get links() { return this.data.links; }
  private get kind(): Kind { return this.focusNote ? 'note' : this.web && this.domain ? 'domain' : this.focusName ? 'type' : this.domain ? 'split' : 'types'; }
  private get data() { return this.plugin.typeMap; }
  private get areaCfg(): Record<string, AreaConfig> { return this.plugin.areaMap.areas; }
  /** Domains that are not hidden */
  private get openDomains() { return Object.keys(this.areaCfg).filter(a => !this.plugin.isHiddenDomain(a)); }

  onload() {
    this.root = this.host.createDiv({ cls: 'kg-view-root kgm kgt' });
    this.ruler = new Ruler(this.root);
    this.svg = this.root.createSvg('svg', { cls: 'kgm-svg' });
    this.world = this.svg.createSvg('g');
    this.buildChrome();
    this.bindPointer();
    this.shared.maps.add(this.follow);
    this.register(() => { this.shared.maps.delete(this.follow); if (!this.shared.maps.size) this.loaded = false; });
    this.plugin.links.start();
    const linked = () => this.later();
    this.plugin.links.listeners.add(linked);
    this.register(() => this.plugin.links.listeners.delete(linked));
    this.tools = new LinkTools({
      app: this.app, plugin: this.plugin, root: this.root, store: () => this.data, save: () => this.plugin.saveTypeMap(),
      busy: set => (set === undefined ? this.busy || this.plugin.working : (this.busy = set)), refresh: () => this.refresh(), notes: () => [...this.notes.values()], chosen: () => this.drawPanel(),
      clearSelection: () => this.selected.clear(), confirm: (h, t, yes) => choose(this.app, h, t, [[yes, 'go']]).then(Boolean), open: x => this.openNote(x), follow: () => this.plugin.links.changedBy(linked),
    });
    this.indexAll();
    this.refresh();
    // The starting types may only be made once the vault is fully listed. Before that, existing ones look missing.
    this.app.workspace.onLayoutReady(() => { this.started = true; this.indexAll(); this.refresh(); });
    this.registerEvent(this.app.metadataCache.on('changed', f => {
      if (this.store.owns(f.path)) { if (this.loaded && this.store.changed(f)) { applyDomainDocs(this.data, this.store.docs()); this.shared.maps.forEach(m => m()); } return; }
      this.indexOne(f); this.later(); }));
    this.registerEvent(this.app.metadataCache.on('resolved', () => { this.indexAll(); this.later(); }));
    this.registerEvent(this.app.vault.on('delete', f => {
      const gone = this.store.removed(f.path);
      // Deleting a type's note deletes the type, unless notes still use it. Then its note comes back.
      if (gone && this.data.areas[gone]) removeAreaConfig(this.data, gone, this.data.areas[gone].parent);
      this.notes.delete(f.path); this.later(); }));
    this.registerEvent(this.app.vault.on('rename', (f, old) => {
      this.store.moved(old, f.path);
      if (this.focusNote === old) this.focusNote = f.path;
      this.before = this.before.map(p => (p === old ? f.path : p));
      if (this.selected.delete(old)) this.selected.add(f.path);
      const w = this.written.get(old); if (w) { this.written.delete(old); this.written.set(f.path, w); }
      this.notes.delete(old); this.indexAll(); this.later(); }));
    const redraw = () => { this.showArchive(); this.showViews(); this.showStart(); this.showButtons(); this.indexAll(); this.refresh(); this.fit(); };
    this.plugin.openMaps.add(redraw);
    this.register(() => this.plugin.openMaps.delete(redraw));
    const ro = new ResizeObserver(() => {
      if (this.fitted || !this.svg.clientWidth) return;
      this.fitted = true;
      if (this.root.clientWidth <= 900) { this.setPanel(false, false); this.setTray(false); } else this.fit();
    });
    ro.observe(this.root);
    this.register(() => { ro.disconnect(); window.clearTimeout(this.timer); });
  }

  // ---- data ----
  private indexOne(f: TFile) {
    const hidden = f.extension !== 'md' || this.store.owns(f.path) || this.plugin.links.owns(f.path) || isExcluded(f.path, [...this.plugin.areaMap.exclude, this.plugin.areaMap.domainFolder]);
    if (hidden) { this.notes.delete(f.path); return; }
    const fm = (this.app.metadataCache.getFileCache(f)?.frontmatter ?? {}) as Record<string, unknown>;
    let raw = rawAreas(fm[keyIn(fm, this.prop)]);
    const own = this.written.get(f.path);
    if (own) { if (JSON.stringify(own) === JSON.stringify(raw)) this.written.delete(f.path); else raw = own; }
    this.domains.set(f.path, readAreas(fm[keyOf(fm, this.plugin.domainKey)]).filter(a => this.areaCfg[a]));
    this.notes.set(f.path, {
      path: f.path, title: f.basename.replace(/\.excalidraw$/, ''), raw, areas: [...new Set(raw.map(areaName))],
      links: this.plugin.links.index(f, fm),
    });
  }
  private indexAll() { this.notes.clear(); this.domains.clear(); this.app.vault.getMarkdownFiles().forEach(f => this.indexOne(f)); }
  private setTypes(path: string, raw: string[]) {
    this.written.set(path, raw);
    const n = this.notes.get(path);
    if (n) { n.raw = raw; n.areas = [...new Set(raw.map(areaName))]; }
  }
  private inDomain(path: string, domain: string) { return (this.domains.get(path) ?? []).some(a => isWithin(a, domain, this.areaCfg)); }
  private rootsOf(path: string) { return [...new Set((this.domains.get(path) ?? []).filter(a => !this.plugin.isHiddenDomain(a)).map(a => areaRoot(a, this.areaCfg)))]; }
  private later() {
    if (this.busy || this.plugin.working) return;
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.refresh(), 150);
  }
  private refresh() {
    const all = [...this.notes.values()];
    if (!this.loaded && this.started && this.plugin.settings.created && this.store.ready()) {
      this.store.load();
      const docs = this.store.docs();
      applyDomainDocs(this.data, docs);
      if (!this.data.seeded) {
        if (!docs.length && !Object.keys(this.data.areas).length) seedTypes(this.data);
        this.data.seeded = true;
        void this.plugin.saveTypeMap();
      }
      this.loaded = true;
    }
    if (this.loaded && ensureAreas(this.data, all)) void this.plugin.saveTypeMap();
    this.plugin.links.refresh(p => this.notes.has(p));
    this.syncTypes();
    if (this.domain !== null && (!this.areaCfg[this.domain] || this.plugin.isHiddenDomain(this.domain))) this.domain = null;
    const here = all.filter(n => this.inView(n.path));
    this.edges = this.plugin.links.edges(here);
    const shown = this.domain === null ? here : here.filter(n => this.inDomain(n.path, this.domain!));
    this.model = buildAreaModel({ ...this.data, areas: Object.fromEntries(Object.entries(this.data.areas).filter(([t]) => !this.plugin.isHiddenType(t))) }, shown);
    if (this.focusName && !this.model.byName.has(this.focusName)) this.focusName = null;
    this.before = this.before.filter(p => this.notes.has(p));
    if (this.focusNote && !this.notes.has(this.focusNote)) this.focusNote = this.before.pop() ?? null;
    this.selected.forEach(p => { if (!this.notes.has(p)) this.selected.delete(p); });
    this.redraw();
  }
  private redraw() { this.draw(); this.drawTray(); this.drawBar(); this.drawPanel(); }
  private syncTypes(rename?: [string, string]) {
    if (!this.loaded) return;
    void this.store.sync(domainDocs(this.data, typeIcon), rename);
  }
  /** All types in map order. A sub-type typed by hand follows its parent. */
  private types() {
    const out: AreaModel['top'] = [];
    const walk = (l: AreaModel['top']) => l.forEach(n => { out.push(n); walk(n.children); });
    walk(this.model.top);
    return out;
  }
  /** Notes with at least one link to or from another note on the map. Counted over all domains, without notes the archive buttons leave out. */
  private inView(path: string) { return inView(this.plugin.areaMap.archiveView, this.plugin.archive.is(path)) && !this.plugin.isHidden(this.domains.get(path) ?? [], this.notes.get(path)?.areas ?? []); }
  private linkedNotes() {
    const out = new Set<string>();
    // Among connections, a note whose links are all switched off stands there without a line, so it counts as unlinked.
    this.edges.forEach(e => { if (this.kind !== 'domain' || this.drawn(e)) { out.add(e.a); out.add(e.b); } });
    return out;
  }
  private using(type: string) { return [...this.notes.values()].filter(n => n.areas.includes(type)); }

  // ---- actions ----
  private async apply(label: string, edits: Edit[], config?: () => void, rename?: [string, string], tags = false) {
    if (this.busy || this.plugin.working) { new Notice('Still saving the last change'); return; }
    this.busy = true;
    const areas = snapshot(this.data.areas);
    config?.();
    this.syncTypes(rename);
    try {
      const res = tags ? await writeAreas(this.app, edits, (p, a) => this.plugin.archive.saved(p, a), TAGS) : await writeAreas(this.app, edits, (p, a) => this.setTypes(p, a), NOTE_TYPE(this.prop));
      this.data.undo.push({ label, files: res.files, areas, ...(rename ? { rename } : {}), ...(tags ? { tags } : {}) });
      this.data.undo = this.data.undo.slice(-15);
      await this.plugin.saveTypeMap();
      if (res.failed.length) new Notice(`${plural(res.failed.length)} could not be changed: ${res.failed.slice(0, 3).map(baseName).join(', ')}. Check their properties for errors.`, 10000);
      else new Notice(label);
    } finally { this.busy = false; }
    this.refresh();
    this.shared.maps.forEach(m => { if (m !== this.follow) m(); });
  }
  /** What dropping here would do. The hint shows it while dragging. */
  private plan(d: Drag, o: Element | null, at: Spot): Plan | null {
    const isNew = !!o?.hasAttribute('data-new'), type = o?.getAttribute('data-area') ?? null, note = o?.getAttribute('data-note') ?? null;
    if (d.kind === 'type') {
      if (type) return { hint: `Drop to merge with ${type}`, run: () => this.drop(d, type, false, at) };
      return this.kind === 'types' ? { hint: 'Drop here to move it on the map', run: () => this.drop(d, null, false, at) } : null;
    }
    if (isNew) return { hint: 'Drop to create a new note type', run: () => this.drop(d, null, true, at) };
    const into = o === (this.svg as Element) ? undefined : folderOn(o);
    if (!type && into !== undefined) {
      const hint = moveHint(this.plugin, d.paths, into, d.folder);
      return { hint: hint ?? `Already in the folder ${folderName(into)}`, run: () => (hint ? this.moveTo(d.paths, into, d.folder) : undefined) };
    }
    if (type) return { hint: `Set type: ${type}`, run: () => this.drop(d, type, false, at) };
    // With one note open, dropping from the list anywhere links with that note.
    const to = (this.kind === 'note' && d.list ? this.focusNote : null) ?? note;
    return o && to ? this.tools.plan(d.paths, to) : null;
  }
  private async undo() {
    const last = this.data.undo[this.data.undo.length - 1];
    if (!last || this.busy || this.plugin.working) return;
    if (last.moves) {
      this.data.undo.pop();
      const { skipped } = await undoMoves(this.app, last.moves);
      await this.plugin.saveTypeMap();
      new Notice(`Undone: ${last.label}` + (skipped.length ? `. ${skipped.length} could not go back, because the old place is taken or the file is gone.` : ''));
      this.refresh();
      return;
    }
    this.busy = true;
    try {
      const { skipped } = LinkTools.owns(last) ? await this.tools.undo(last) : last.tags ? await undoAreas(this.app, last, (p, a) => this.plugin.archive.saved(p, a), TAGS) : await undoAreas(this.app, last, (p, a) => this.setTypes(p, a), NOTE_TYPE(this.prop));
      this.data.undo.pop();
      if (!LinkTools.owns(last)) { this.data.areas = last.areas; this.syncTypes(last.rename && [last.rename[1], last.rename[0]]); }
      await this.plugin.saveTypeMap();
      new Notice(`Undone: ${last.label}` + (skipped.length ? `. Left ${plural(skipped.length)} alone because they changed since.` : ''));
    } finally { this.busy = false; }
    this.refresh();
    this.shared.maps.forEach(m => { if (m !== this.follow) m(); });
  }
  /** Moves files to another folder, after a question */
  private async moveTo(paths: string[], to: string, folder?: string) {
    const r = await moveNotes(this.plugin, paths, to, folder);
    if (!r) return;
    this.selected.clear();
    this.data.undo.push({ label: r.label, files: [], areas: snapshot(this.data.areas), moves: r.moves });
    this.data.undo = this.data.undo.slice(-15);
    await this.plugin.saveTypeMap();
    this.refresh();
  }
  private async pickAndMove(paths: string[], folder?: string) {
    const to = await pickFolder(this.plugin, 'Move to which folder?');
    if (to !== null) await this.moveTo(paths, to, folder);
  }
  private async make(at: Start) { const p = await newNote(this.plugin, at); if (p) await this.openNote(p); }
  private archiveItems(m: Menu, paths: string[]) {
    archiveMenu(m, this.plugin, paths, async (label, edits) => { this.selected.clear(); await this.apply(label, edits, undefined, undefined, true); }, p => this.name(p),
      n => choose(this.app, `Archive ${plural(n)}?`, 'This adds the tag "archive" to each note. The notes stay where they are. You can undo it.', [['Archive', 'go']]).then(Boolean));
  }
  private name(paths: string[]) { return paths.length === 1 ? cut(this.notes.get(paths[0])?.title ?? '', 40) : plural(paths.length); }
  /** A note has one type, so this replaces an earlier one. */
  private async assign(paths: string[], type: string, setup?: () => void) {
    const list = paths.filter(p => { const n = this.notes.get(p); return n && !(n.areas.length === 1 && n.areas[0] === type); });
    if (!list.length && !setup) { new Notice(`Already ${type}`); return; }
    if (list.length > 20) {
      const other = list.filter(p => this.notes.get(p)!.areas.length).length;
      const text = `This writes the property "${this.prop}" in each note.` + (other ? ` ${plural(other)} already ${other === 1 ? 'has' : 'have'} another type, which will be replaced.` : '') + ' You can undo it.';
      if (!(await choose(this.app, `Set ${plural(list.length)} to ${type}?`, text, [['Set type', 'go']]))) return;
    }
    this.selected.clear();
    await this.apply(list.length ? `${this.name(list)}: ${type}` : `Created ${type}`, list.map(path => ({ path, add: [type], remove: [] })), setup);
  }
  private async clear(paths: string[]) {
    const list = paths.filter(p => this.notes.get(p)?.areas.length);
    if (!list.length) return;
    const edits = list.map(path => ({ path, add: [], remove: this.notes.get(path)!.areas.slice() }));
    this.selected.clear();
    await this.apply(`Removed the type from ${this.name(list)}`, edits);
  }
  private async create(paths: string[], suggested = '') {
    const name = await ask(this.app, 'New note type', suggested);
    if (!name) return;
    if (name.includes('/')) { new Notice('Leave out the slash.'); return; }
    if (this.data.areas[name]) { if (paths.length) await this.assign(paths, name); else new Notice(`${name} already exists`); return; }
    await this.assign(paths, name, () => addArea(this.data, name));
  }
  private async merge(from: string, to: string, renamed = false) {
    const edits = this.using(from).map(n => ({ path: n.path, add: [to], remove: [from] }));
    if (this.focusName === from) this.focusName = to;
    if (renamed) this.plugin.renamedHidden('type', from, to);
    await this.apply(renamed ? `Renamed ${from} to ${to}` : `Merged ${from} into ${to}`, edits, () => mergeAreaConfig(this.data, from, to), renamed ? [from, to] : undefined);
  }
  private async drop(d: Drag, target: string | null, isNew: boolean, at: Spot) {
    if (d.kind === 'notes') {
      if (isNew) return this.create(d.paths, d.folder !== undefined ? baseName(d.folder).replace(/^\d+\s+/, '') : '');
      if (target) return this.assign(d.paths, target);
      return;
    }
    if (target && target !== d.name) {
      const n = this.using(d.name).length;
      if (await choose(this.app, `Merge ${d.name} into ${target}?`, `${plural(n)} will become ${target}, and the type ${d.name} disappears. You can undo it.`, [['Merge', 'go']])) await this.merge(d.name, target);
      return;
    }
    if (!target && !this.focusName) {
      const rest = this.types().map(t => t.name).filter(n => n !== d.name);
      rest.splice(seatAt(at, rest.map(n => this.seat.get('type:' + n)!)), 0, d.name);
      // Hidden types keep their place between the others.
      const next = rest[rest.indexOf(d.name) + 1], order = Object.keys(this.data.areas).filter(n => n !== d.name).sort((a, b) => this.data.areas[a].order - this.data.areas[b].order || a.localeCompare(b));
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
  private disc(p: Element, o: { x: number; y: number; r: number; name: string; color: string; icon: string; count: number; kind: 'type' | 'domain'; kicker?: string }) {
    const g = this.el(p, 'g', { transform: `translate(${o.x} ${o.y})` }, o.kind === 'type' ? 'kgm-area' : 'kgt-domain');
    if (o.kind === 'type') g.dataset.area = o.name; else g.dataset.domain = this.areaCfg[o.name] ? o.name : '';
    g.style.setProperty('--c', o.color);
    this.el(g, 'circle', { r: o.r }, 'kgm-disc');
    // A double ring always means note type.
    if (o.kind === 'type') this.el(g, 'circle', { r: o.r + 6 }, 'kgt-ring');
    const lines = splitName(o.name), size = o.r > 60 ? 24 : 20, two = lines.length > 1;
    if (o.kicker) this.text(g, 0, -o.r * 0.68, o.kicker, 'kgt-kicker');
    const icon = o.kicker ? null : getIcon(o.icon) ?? getIcon('tag');
    if (icon) {
      icon.setAttribute('x', String(-size / 2)); icon.setAttribute('y', String(-size - (two ? 10 : 3)));
      icon.setAttribute('width', String(size)); icon.setAttribute('height', String(size)); icon.setAttribute('class', 'kgm-icon');
      g.appendChild(icon);
    }
    const fs = Math.max(9, Math.min(16, (o.r * 1.7) / (Math.max(...lines.map(l => l.length)) * 0.58))), top = icon ? (two ? 4 : 11) : two ? -8 : 0;
    lines.forEach((l, i) => { this.text(g, 0, top + i * (fs + 1), l, 'kgm-name').style.fontSize = fs + 'px'; });
    this.text(g, 0, top + lines.length * (fs + 1) + 2, String(o.count), 'kgm-count');
    return g;
  }
  private mark(path: string, e: Element) { const l = this.marks.get(path); if (l) l.push(e); else this.marks.set(path, [e]); }
  private dot(p: Element, d: FanDot, color: string, fan: Fan<unknown>) { this.item(p, d.note, d, color, fan.width); }
  private item(p: Element, note: MapNote, d: Spot & { side: number }, color: string, width: number) {
    this.mark(note.path, noteItem(this.pen, this.ruler, p, note, d, color, width, (this.selected.has(note.path) ? ' is-on' : '') + this.faded(note.path)));
    if (!this.seat.has(note.path)) this.seat.set(note.path, d);
  }
  /** Lines from a circle to its first notes, and along each further arc or row */
  private spokes(p: Element, g: FanGroup<unknown>, color: string) {
    const line = (d: string) => this.el(p, 'path', { d }, 'kgt-spoke').style.setProperty('--c', color);
    fanLines(g).forEach(line);
  }
  /** Archived notes are only paler when they stand among others. */
  private faded(path: string) { return this.plugin.areaMap.archiveView === 'all' && this.plugin.archive.is(path) ? ' is-archived' : ''; }
  private draw() {
    const w = this.world;
    while (w.firstChild) w.removeChild(w.firstChild);
    this.locator?.clear(); this.glow?.clear();
    this.hubs = null;
    this.seat.clear(); this.marks.clear(); this.hovered = '';
    w.classList.remove('has-near', 'has-only');
    this.lines.clear(); this.drawnEdges = []; this.webLeft = 0;
    this.linked = this.data.hideUnlinked ? this.linkedNotes() : null;
    const lines = this.el(w, 'g', {}, 'kgt-links');
    const kind = this.kind;
    if (kind === 'note') this.drawNote(w, this.focusNote!); else if (kind === 'domain') this.drawWeb(w, this.domain!); else if (kind === 'type') this.drawType(w, this.focusName!); else if (kind === 'split') this.drawSplit(w, this.domain!); else this.drawOverview(w);
    this.lit = this.el(w, 'g', {}, 'kgt-lit');
    this.near.clear();
    const add = (a: string, b: string) => { const s = this.near.get(a); if (s) s.add(b); else this.near.set(a, new Set([b])); };
    const flat = kind === 'types' || kind === 'type' || kind === 'split';
    for (const e of this.edges) {
      const a = this.seat.get(e.a), b = this.seat.get(e.b);
      // In the compact view a note may stand behind "more". Its links then start at the circle of its type.
      if (kind === 'types' && !this.data.showAll && this.data.showLinks && e.type && this.drawn(e) && (!a || !b)) {
        const p = a ?? this.seat.get('type:' + this.notes.get(e.a)?.areas[0]), q = b ?? this.seat.get('type:' + this.notes.get(e.b)?.areas[0]);
        if (p && q && p !== q) this.line(lines, this.curve(p, q), e);
        continue;
      }
      // On the note type maps, pointing at a note also shows its plain links. Elsewhere only what is drawn counts.
      if (!a || !b || (flat ? e.type && !this.drawn(e) : !this.drawn(e))) continue;
      add(e.a, e.b); add(e.b, e.a);
      if (kind !== 'types' || !this.data.showLinks || !this.drawn(e)) continue;
      // Plain lines to loose notes would fill the whole background.
      if (!e.type && !(this.notes.get(e.a)?.areas.length && this.notes.get(e.b)?.areas.length)) continue;
      this.line(lines, this.curve(a, b), e);
    }
    this.drawCrumbs();
    this.applyView();
  }
  /** Is this kind of link switched on in the panel? */
  private drawn(e: Edge) { return !this.links.hidden.includes(e.type || plainKey(this.kind)); }
  private look(e: Edge): { color: string; dash: string } { const c = this.links.areas[e.type]; return c ? { color: c.color, dash: LINES[lineOf(c)] } : { color: PLAIN, dash: '' }; }
  private line(p: Element, d: string, e: Edge, cls = '') {
    const l = this.look(e), x = this.el(p, 'path', { d, ...(l.dash ? { 'stroke-dasharray': l.dash } : {}) }, cls + (e.type ? ' is-typed' : ''));
    x.style.setProperty('--l', l.color);
    return x;
  }
  /** A line that can be pointed at and right-clicked */
  private live(p: Element, d: string, e: Edge) {
    const x = this.line(p, d, e, 'kgl-edge'), hit = this.el(p, 'path', { d, 'data-link': this.drawnEdges.length }, 'kgl-hit');
    this.drawnEdges.push(e);
    for (const n of [e.a, e.b]) { const l = this.lines.get(n); if (l) l.push(x); else this.lines.set(n, [x]); }
    hit.addEventListener('pointerenter', () => x.classList.add('is-hot'));
    hit.addEventListener('pointerleave', () => x.classList.remove('is-hot'));
  }
  private visible(l: MapNote[]) { return this.linked ? l.filter(n => this.linked!.has(n.path)) : l; }
  private curve(a: Spot, b: Spot) { return this.hubs ? innerCurve(a, b) : `M${a.x} ${a.y}Q${(a.x + b.x) * 0.25} ${(a.y + b.y) * 0.25} ${b.x} ${b.y}`; }

  /** All note types on a circle. The compact view has up to 6 notes for each, those with most links first. Show all has every note. */
  private drawOverview(w: SVGGElement) {
    const top = this.types().map(t => ({ ...t, children: [], own: this.visible(t.own), total: t.own.length })), all = this.data.showAll;
    const fan = all ? layoutFan(top.map(t => ({ item: t, notes: t.own })), 340) : null, degree = new Map<string, number>();
    if (!fan) this.edges.forEach(e => { degree.set(e.a, (degree.get(e.a) ?? 0) + 1); degree.set(e.b, (degree.get(e.b) ?? 0) + 1); });
    const small = fan ? null : layoutOverview({ top }, degree, 6, true);
    const loose = this.visible(this.model.unplaced), ring = fan ? haloRadius(fan) : small!.ring + 350;
    // Seats are counted over every note shown, so giving one a type moves none of the others.
    const halo = layoutHalo(this.visible(this.model.notes), new Set(loose.map(n => n.path)), ring);
    const lg = this.el(w, 'g', {}, 'kgm-loose');
    for (const d of halo.dots) {
      this.mark(d.note.path, this.el(lg, 'circle', { cx: d.x, cy: d.y, r: 5, 'data-note': d.note.path }, 'kgm-free' + (this.selected.has(d.note.path) ? ' is-on' : '') + this.faded(d.note.path)));
      this.seat.set(d.note.path, d);
    }
    for (const s of halo.sectors) this.text(lg, s.x, s.y, s.label, 'kgm-sector', Math.abs(s.x) < 90 ? 'middle' : s.x > 0 ? 'start' : 'end').dataset.sector = s.folder;
    if (fan) for (const g of fan.groups) {
      const c = g.item.cfg.color;
      this.spokes(w, g, c);
      g.dots.forEach(d => this.dot(w, d, c, fan));
      this.disc(w, { x: g.x, y: g.y, r: g.r, name: g.item.name, color: c, icon: g.item.cfg.icon ?? typeIcon(g.item.name), count: g.item.total, kind: 'type' });
      this.seat.set('type:' + g.item.name, g);
    }
    if (small) for (const c of small.circles) {
      c.items.forEach(it => {
        this.el(w, 'line', { x1: c.x, y1: c.y, x2: it.x, y2: it.y }, 'kgm-spoke').style.setProperty('--c', c.node.cfg.color);
        this.place(w, it, c.node.cfg.color, c.node.name, undefined, 150);
      });
      this.hub(w, 'type', c.node, c.x, c.y, c.r);
      this.seat.set('type:' + c.node.name, c);
    }
    const R = fan ? fan.R : small!.ring, hub = this.el(w, 'g', {}, 'kgm-core'), core = Math.max(112, R * (fan ? 0.42 : 0.4)), total = this.model.notes.length, len = 2 * Math.PI * (core - 10);
    this.el(hub, 'circle', { r: core }, 'kgm-core-disc');
    this.el(hub, 'circle', { r: core - 10 }, 'kgm-track');
    this.el(hub, 'circle', { r: core - 10, 'stroke-dasharray': `${total ? (len * this.model.placed) / total : 0} ${len}`, transform: 'rotate(-90)' }, 'kgm-done');
    this.text(hub, 0, -10, cut(this.app.vault.getName(), 16), 'kgm-title');
    this.text(hub, 0, 18, `${this.model.placed} of ${total} have a type`, 'kgm-sub');
    if (small) {
      const y = small.circles.flatMap(c => [c.y - c.r, c.y + c.r, ...c.items.map(i => i.y)]);
      this.box = pad({ x0: -R - 280, x1: R + 280, y0: Math.min(...y), y1: Math.max(...y) });
    }
    else this.box = loose.length && ring <= 600 ? { x0: -ring - 200, x1: ring + 200, y0: -ring - 110, y1: ring + 110 } : pad(fan!.box);
    this.outer = loose.length ? halo.outer + 80 : fan ? fan.reach + 40 : R + 340;
  }

  /** The notes behind a folder circle. What `owner` is depends on the view: a domain, or a note type. */
  private inFolder(folder: string, owner: string) {
    const kind = this.kind, own = kind === 'type' ? this.model.byName.get(this.focusName!)?.own ?? [] : this.model.notes;
    return this.visible(own).filter(n => folderOf(n.path) === folder && (kind === 'type' ? (owner ? this.rootsOf(n.path).includes(owner) : !this.rootsOf(n.path).length)
      : kind === 'split' ? (n.areas[0] ?? '') === owner : (this.domains.get(n.path) ?? []).includes(owner))).map(n => n.path);
  }
  /** The type and domain a new note gets when it is made in a folder circle. See `inFolder` for `owner`. */
  private startIn(owner: string): Start {
    const kind = this.kind;
    return kind === 'type' ? { type: this.focusName, domain: owner || this.domain } : kind === 'split' ? { type: owner, domain: this.domain } : { domain: owner };
  }
  private listedHere() { return (this.focusName ? this.model.byName.get(this.focusName)?.own ?? [] : this.model.notes).map(n => n.path); }
  private pen: Pen = { el: (p, tag, attr, cls) => this.el(p, tag, attr, cls), text: (p, x, y, s, cls, anchor) => this.text(p, x, y, s, cls, anchor) };
  /** The circle of a domain, or of a note type (with a second ring) */
  private hub(w: Element, of: 'type' | 'domain', node: AreaNode, x: number, y: number, r: number, cls = '') {
    const type = of === 'type', name = node.name || (type ? 'No type' : 'No domain');
    const icon = node.name ? node.cfg.icon ?? (type ? typeIcon(node.name) : iconFor(node.name)) : 'circle-dashed';
    const g = drawCircle(this.pen, w, { name, color: node.cfg.color, icon, total: node.total, attr: { ...(type ? (node.name ? { 'data-area': node.name } : {}) : { 'data-domain': node.name }) } }, x, y, r, `${type && node.name ? 'kgm-area' : 'kgt-domain'} ${cls}`);
    if (type && node.name) this.el(g, 'circle', { r: r + 6 }, 'kgt-ring');
  }
  /** One layout for all: a centre, circles left and right, their folders, and the notes. The same as inside a domain on the domain map. */
  private drawInside(w: SVGGElement, node: AreaNode, o: { centre: 'type' | 'domain'; around: 'type' | 'domain'; colour?: (n: MapNote) => string; also?: (n: MapNote, owner: string) => string | undefined; keep?: (n: MapNote) => boolean; room?: number }) {
    const { hubs, r, width, height } = layoutFocus(node, this.expanded, o.keep), lg = this.el(w, 'g', {}, 'kgl-edges');
    drawHubs(this.pen, w, hubs, (it, h) => {
      const c = h.owner.cfg.color;
      this.el(w, 'line', { x1: h.x, y1: h.y, x2: it.x, y2: it.y }, 'kgm-spoke').style.setProperty('--c', c);
      this.place(w, it, it.note && o.colour ? o.colour(it.note) : it.area?.cfg.color ?? c, h.owner.name, it.note ? o.also?.(it.note, h.owner.name) : undefined, o.room);
    }, h => this.hub(w, o.around, h.area!, h.x, h.y, h.r, 'is-sub'));
    this.hub(w, o.centre, node, 0, 0, r, 'is-center');
    this.hubs = { w: width, h: height + 80 };
    this.outer = Math.max(width, height + 80) / 2;
    if (!hubs.length) this.text(w, 0, r + 34, this.data.hideUnlinked && this.linked && this.model.notes.length ? 'None of these notes has links' : 'No notes here yet', 'kgm-sub');
    return { hubs, lg };
  }
  /** One row: a note, a deeper sub-domain, or "n more" */
  private place(w: Element, it: Item, color: string, owner: string, also?: string, room?: number) {
    const n = it.note, cls = `kgm-item is-${it.kind}` + (n ? ' kgt-note' + (this.selected.has(n.path) ? ' is-on' : '') + this.faded(n.path) : '');
    const g = this.el(w, 'g', { transform: `translate(${it.x} ${it.y})`, 'data-owner': owner, ...(n ? { 'data-note': n.path } : it.kind === 'more' ? { 'data-more': it.group! } : { 'data-domain': it.area!.name }) }, cls);
    g.style.setProperty('--c', color);
    const wide = room ? room + 20 : 294;
    this.el(g, 'rect', { x: it.side > 0 ? -10 : 10 - wide - 10, y: -13, width: wide + 10, height: 26 }, 'kgm-hit');
    this.el(g, 'circle', { r: it.kind === 'area' ? 9 : it.kind === 'more' ? 4 : 6 }, 'kgm-dot');
    this.text(g, it.side * 16, 0, (room ? this.ruler.fit(it.label, room) : cut(it.label, 40)) + (it.count !== undefined ? `  ${it.count}` : ''), 'kgm-label', it.side > 0 ? 'start' : 'end');
    if (also) this.el(g, 'circle', { r: 9.5 }, 'kgm-shared').style.setProperty('--c', also);
    if (!n) return;
    this.mark(n.path, g);
    if (!this.seat.has(n.path)) this.seat.set(n.path, it);
  }
  /** The lines between the notes that are on the map */
  private drawLines(lg: Element, path: (a: string, b: string, nth: number) => string | null) {
    const seen = new Map<string, number>();
    for (const e of this.edges) {
      if (!this.drawn(e) || !this.seat.has(e.a) || !this.seat.has(e.b)) continue;
      const k = e.a < e.b ? e.a + '\n' + e.b : e.b + '\n' + e.a, nth = seen.get(k) ?? 0, d = path(e.a, e.b, nth);
      if (!d) continue;
      seen.set(k, nth + 1);
      this.live(lg, d, e);
    }
  }
  /** The ring around a note that is in another main domain too */
  private alsoIn(n: MapNote, here: string) { const o = this.rootsOf(n.path).find(d => d !== areaRoot(here, this.areaCfg)); return o ? this.areaCfg[o]?.color : undefined; }
  private made(name: string, cfg: AreaConfig, own: MapNote[], children: AreaNode[] = [], total = own.length): AreaNode { return { name, cfg, own, children, depth: 0, total }; }

  /** Note type -> main domain -> folder -> notes */
  private drawType(w: SVGGElement, name: string) {
    const node = this.model.byName.get(name)!, own = this.visible(node.own);
    const domains = byDomain(own, p => this.domains.get(p) ?? [], this.areaCfg).map(g => this.made(g.name ?? '', (g.name && this.areaCfg[g.name]) || { color: GREY, order: 0 }, g.notes));
    const { lg } = this.drawInside(w, this.made(name, node.cfg, [], domains, node.own.length), { centre: 'type', around: 'domain', also: (n, d) => (d ? this.alsoIn(n, d) : undefined) });
    if (this.data.showLinks) this.drawLines(lg, (a, b, nth) => innerCurve(this.seat.get(a)!, this.seat.get(b)!, nth));
  }
  /** Domain -> note type -> folder -> notes. Types this domain does not use are left out. */
  private drawSplit(w: SVGGElement, domain: string) {
    const types = this.types().map(t => this.made(t.name, t.cfg, this.visible(t.own))), loose = this.visible(this.model.unplaced);
    if (loose.length) types.push(this.made('', { color: GREY, order: 0 }, loose));
    const { lg } = this.drawInside(w, this.made(domain, this.areaCfg[domain], [], types.filter(t => t.own.length), this.model.notes.length), { centre: 'domain', around: 'type' });
    if (this.data.showLinks) this.drawLines(lg, (a, b, nth) => innerCurve(this.seat.get(a)!, this.seat.get(b)!, nth));
  }
  /** Domain -> sub-domain -> folder -> notes, with their links, and linked notes of other domains in columns further out */
  private drawWeb(w: SVGGElement, domain: string) {
    const linked = new Set<string>();
    this.edges.forEach(e => { if (this.drawn(e)) { linked.add(e.a); linked.add(e.b); } });
    const notes = this.visible(this.model.notes).map(n => ({ ...n, areas: this.domains.get(n.path) ?? [] }));
    const node = buildAreaModel({ ...this.plugin.areaMap, areas: Object.fromEntries(this.openDomains.map(a => [a, this.areaCfg[a]])) }, notes).byName.get(domain)!;
    const first = (n: AreaNode) => { n.own.sort((a, b) => Number(linked.has(b.path)) - Number(linked.has(a.path)) || a.title.localeCompare(b.title)); n.children.forEach(first); };
    first(node);
    const room = 250, { hubs, lg } = this.drawInside(w, node, { centre: 'domain', around: 'domain', colour: n => this.colour(this.notes.get(n.path)!), also: (n, d) => this.alsoIn(n, d), keep: n => linked.has(n.path), room });
    const inner = new Map<string, WebSpot>();
    let far = 400;
    const walk = (h: typeof hubs[0]) => { h.folders.forEach(walk); h.items.forEach(it => { far = Math.max(far, Math.abs(it.x)); if (it.note && this.seat.get(it.note.path) === it) inner.set(it.note.path, { x: it.x, y: it.y, side: it.side, step: 0, gap: 26 }); }); };
    hubs.forEach(walk);
    const out = layoutOutside(inner, this.edges.filter(e => this.drawn(e)).map(e => [e.a, e.b]), this.links.depth, far + room + 50);
    this.webLeft = out.left;
    out.spots.forEach((s, path) => {
      // In the domain, but behind "n more" or in a deeper sub-domain: not an outside note.
      if (this.inDomain(path, domain)) return;
      this.item(w, this.notes.get(path)!, s, this.areaCfg[this.rootsOf(path)[0]]?.color ?? GREY, NAME + 16);
    });
    const at = (p: string) => inner.get(p) ?? out.spots.get(p);
    this.drawLines(lg, (p, q, nth) => { const a = at(p), b = at(q); return !a || !b ? null : a.step || b.step ? webPath(a, b, nth) : innerCurve(a, b, nth); });
    this.markOnly();
    if (out.spots.size) {
      this.hubs = { w: Math.max(this.hubs!.w, 2 * Math.max(-out.box.x0, out.box.x1) + 40), h: Math.max(this.hubs!.h, 2 * Math.max(-out.box.y0, out.box.y1) + 40) };
      this.outer = Math.max(this.hubs.w, this.hubs.h) / 2;
    }
  }
  private colour(n: MapNote) { return this.data.areas[n.areas[0]]?.color ?? GREY; }
  private markOnly() {
    const o = this.kind === 'domain' ? this.only : null;
    this.world.classList.toggle('has-only', o !== null);
    this.world.querySelectorAll('.kgt-note').forEach(g => {
      const p = g.getAttribute('data-note')!, n = this.notes.get(p);
      g.classList.toggle('is-only', o !== null && (n?.areas[0] ?? '') === o && this.inDomain(p, this.domain!));
    });
  }
  /** One note, with every note it is linked to around it. */
  private drawNote(w: SVGGElement, path: string) {
    const me = this.notes.get(path)!;
    // A hidden or archived note can be opened too, so its links are looked up over all notes.
    const mine = this.tools.all().filter(e => (e.a === path || e.b === path) && this.inView(e.a === path ? e.b : e.a));
    this.box = drawNoteView(w, {
      pen: this.pen, ruler: this.ruler, me, color: this.colour(me), under: me.areas[0] ?? 'No type', cls: this.faded(path), mine, shown: e => this.drawn(e), types: this.links.areas,
      note: x => this.notes.get(x)!, colorOf: n => this.colour(n), lineColor: e => this.look(e).color, mark: n => (this.selected.has(n.path) ? ' is-on' : '') + this.faded(n.path),
      line: (p, d, e) => this.live(p, d, e), placed: (x, g, px, py) => { this.mark(x, g); this.seat.set(x, { x: px, y: py }); },
    });
    this.outer = this.box.x1;
  }

  // ---- panels ----
  private drawPanel() {
    const kind = this.kind, counts = new Map<string, number>();
    this.edges.forEach(e => counts.set(e.type, (counts.get(e.type) ?? 0) + 1));
    const tally = (l: MapNote[], key: (n: MapNote) => string) => { const m = new Map<string, number>(); l.forEach(n => m.set(key(n), (m.get(key(n)) ?? 0) + 1)); return m; };
    let domain;
    if (kind === 'domain') {
      const name = this.domain!, types = tally(this.model.notes, n => n.areas[0] ?? '');
      const out = tally([...this.seat.keys()].map(p => this.notes.get(p)!).filter(n => !this.inDomain(n.path, name)), n => this.rootsOf(n.path)[0] ?? '');
      domain = {
        name, left: this.webLeft, only: this.only,
        types: [...this.types().map(t => t.name), ''].filter(t => types.has(t)).map(t => ({ name: t, label: t || 'No type', color: this.data.areas[t]?.color ?? GREY, count: types.get(t)! })),
        outside: [...out].sort((a, b) => b[1] - a[1]).map(([d, count]) => ({ name: d, count, color: this.areaCfg[d]?.color ?? GREY })),
        depth: (n: number) => { this.links.depth = n; void this.plugin.saveTypeMap(); this.redraw(); this.fit(); },
        pickType: (t: string) => { this.only = this.only === t ? null : t; this.markOnly(); this.drawPanel(); },
        open: (d: string) => this.openWeb(d),
      };
    }
    drawPanel(this.panel, {
      kind, data: this.links, back: this.tools.back, counts, domain, eyes: true,
      choose: (t, back) => { this.links.active = t; this.tools.back = back; void this.plugin.saveTypeMap(); this.drawPanel(); },
      toggle: key => { const h = this.links.hidden; this.links.hidden = h.includes(key) ? h.filter(x => x !== key) : [...h, key]; void this.plugin.saveTypeMap(); this.redraw(); },
      create: () => void this.tools.newType(),
    });
  }
  private setPanel(show: boolean, save = true) {
    this.links.panel = show;
    this.panel.toggleClass('is-hidden', !show);
    this.root.toggleClass('has-panel', show);
    if (save) void this.plugin.saveTypeMap();
    this.fit();
  }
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
    const hide = btn('unlink', 'Compact view: only show notes that have links', () => {
      this.data.hideUnlinked = !this.data.hideUnlinked; hide.toggleClass('kg-btn-active', this.data.hideUnlinked);
      hide.setAttribute('aria-pressed', String(this.data.hideUnlinked));
      void this.plugin.saveTypeMap(); this.draw(); this.fit();
    }, 'Hide unlinked');
    hide.toggleClass('kg-btn-active', this.data.hideUnlinked); hide.setAttribute('aria-pressed', String(this.data.hideUnlinked));
    const all = btn('expand', 'Show every note on the map', () => { this.data.showAll = !this.data.showAll; this.showButtons(); void this.plugin.saveTypeMap(); this.draw(); this.fit(); }, 'Show all');
    this.allBtn = all;
    btn('plus', 'New note type. You can also drop notes here.', () => void this.create([]), 'New').dataset.new = '1';
    this.undoBtn = btn('undo-2', 'Undo', () => void this.undo());
    const l = btn('spline', 'Show or hide links between notes', () => { this.data.showLinks = !this.data.showLinks; l.toggleClass('kg-btn-active', this.data.showLinks); void this.plugin.saveTypeMap(); this.draw(); });
    l.toggleClass('kg-btn-active', this.data.showLinks);
    this.showButtons = () => { for (const [b, on] of [[hide, this.data.hideUnlinked], [all, this.data.showAll], [l, this.data.showLinks]] as Array<[HTMLElement, boolean]>) { b.toggleClass('kg-btn-active', on); b.setAttribute('aria-pressed', String(on)); } };
    this.showButtons();
    btn('scan', 'Fit the map', () => this.fit());
    btn('orbit', 'Show everything, including loose notes', () => this.fit(true));
    btn('panel-left', 'Show or hide the list', () => this.setTray(!this.trayOpen));
    btn('panel-right', 'Show or hide the link types', () => this.setPanel(!this.links.panel));

    this.tray = this.root.createDiv({ cls: 'kgm-tray' });
    this.tabs = new Tabs(this.tray, () => this.drawTray());
    const s = this.tray.createEl('input', { cls: 'kg-filter-input', type: 'search', attr: { placeholder: 'Search notes', 'aria-label': 'Search notes' } });
    s.addEventListener('input', () => { this.search = s.value.toLowerCase(); this.drawTray(); });
    this.trayList = this.tray.createDiv({ cls: 'kgm-list' });
    this.bar = this.root.createDiv({ cls: 'kgm-bar' });
    this.panel = this.root.createDiv({ cls: 'kgl-panel' });
    this.panel.toggleClass('is-hidden', !this.links.panel);
    this.root.toggleClass('has-panel', this.links.panel);
    this.hint = this.root.createDiv({ cls: 'kgm-hint' });
    this.tip = this.root.createDiv({ cls: 'kgm-tip is-hidden' });
    this.locator = new Locator(this.root, this.svg, this.world, this.view, () => this.applyView(), () => this.inset(), this.hint, () => this.insetRight());
    this.register(() => this.locator.stop());
    this.glow = new FolderGlow(this.root, this.world, () => ({ left: this.inset(), right: this.insetRight() }));
    this.showStart = startCard(this.root, this.plugin);
    this.showViews(); this.showStart();
  }
  private setTray(show: boolean) { this.trayOpen = show; this.tray.toggleClass('is-hidden', !show); this.fit(); }
  private drawCrumbs() {
    this.crumbs.empty();
    const kind = this.kind;
    const add = (name: string, last: boolean, fn: () => void) => {
      if (this.crumbs.childElementCount) this.crumbs.createSpan({ text: '›' });
      const b = this.crumbs.createEl('button', { cls: 'kgm-crumb' + (last ? ' is-last' : ''), text: name });
      b.addEventListener('click', fn);
    };
    add('All types', kind === 'types', () => { if (kind === 'types') this.fit(); else this.go({ type: null, web: false, domain: null }); });
    const path = this.domain ? trail(this.domain, this.areaCfg) : [];
    path.forEach((d, i) => { const here = d === this.domain; add(d, here && (kind === 'domain' || kind === 'split'), () => (this.web ? this.openWeb(d) : this.go({ type: null, domain: d }))); });
    if (this.focusName && !this.web) add(this.focusName, kind === 'type', () => this.go({ type: this.focusName }));
    if (this.focusNote) {
      const from = this.before[this.before.length - 1];
      if (from) add(this.tools.title(from), false, () => this.leave());
      add(this.tools.title(this.focusNote), true, () => this.fit());
      const open = this.crumbs.createEl('button', { cls: 'kg-btn kgm-btn', attr: { 'aria-label': 'Open this note' } });
      setIcon(open.createSpan(), 'file-text');
      open.createSpan({ cls: 'kgm-btn-text', text: 'Open note' });
      open.addEventListener('click', () => void this.openNote(this.focusNote!));
    } else if (kind !== 'types') this.crumbs.createSpan({ cls: 'kgt-sub', text: kind === 'domain' ? 'connections' : kind === 'split' ? 'by note type' : 'note type' });
    const last = this.data.undo[this.data.undo.length - 1];
    this.undoBtn.toggleClass('is-off', !last);
    this.undoBtn.setAttribute('aria-label', last ? `Undo: ${last.label}` : 'Nothing to undo');
  }
  /** On the main map: filter by domain. Inside a type: the other types, as places to drop notes. */
  private drawBar() {
    const scroll = this.bar.scrollLeft;
    this.bar.empty();
    const chip = (text: string, color: string, on: boolean) => {
      const b = this.bar.createEl('button', { cls: 'kgm-chip' + (on ? ' is-active' : ''), text });
      b.style.setProperty('--c', color);
      return b;
    };
    const kind = this.kind;
    this.allBtn.toggleClass('is-hidden', kind !== 'types');
    if (kind === 'type' || kind === 'note') {
      this.bar.createSpan({ cls: 'kgt-bar-label', text: 'Note types' });
      this.types().forEach(t => { const b = chip(t.name, t.cfg.color, t.name === this.focusName && kind === 'type'); b.dataset.area = t.name; b.addEventListener('click', () => this.enter(t.name)); });
    } else {
      const tops = this.openDomains.filter(a => areaRoot(a, this.areaCfg) === a).sort((a, b) => this.areaCfg[a].order - this.areaCfg[b].order || a.localeCompare(b));
      const seg = this.bar.createDiv({ cls: 'kgt-tabs kgl-mode' });
      const mode = (label: string, on: boolean, fn: () => unknown) => seg.createEl('button', { cls: 'kgt-tab' + (on ? ' is-on' : ''), text: label, attr: { 'aria-pressed': String(on) } }).addEventListener('click', () => { void fn(); });
      mode('Note types', kind !== 'domain', () => { if (this.web) this.go({ web: false }); });
      mode('Connections', kind === 'domain', async () => { if (this.web) return; const d = this.domain ?? (await pick(this.app, 'Show the connections of which domain?', tops)); if (d) this.openWeb(d); });
      chip('All', '#a78bfa', this.domain === null).addEventListener('click', () => this.filter(null));
      tops.forEach(a => chip(a, this.areaCfg[a].color, this.domain !== null && areaRoot(this.domain, this.areaCfg) === a).addEventListener('click', () => (this.web ? this.openWeb(a) : this.filter(this.domain === a ? null : a))));
    }
    this.bar.scrollLeft = scroll;
  }
  private filter(domain: string | null) { this.go({ domain, web: false }); }
  /** The tabs of this view, each with its notes */
  private lists(): Array<{ id: string; label: string; notes: MapNote[] }> {
    const kind = this.kind, all = [...this.notes.values()].filter(n => this.inView(n.path));
    const linked = new Set<string>();
    this.edges.forEach(e => { if (e.type) { linked.add(e.a); linked.add(e.b); } });
    const free = (l: MapNote[]) => ({ id: 'links', label: 'No links', notes: l.filter(n => !linked.has(n.path)) });
    if (kind === 'note') return [free(all), { id: 'all', label: 'All notes', notes: all }];
    if (kind === 'domain') return [free(this.model.notes), { id: 'here', label: 'On the map', notes: [...new Set([...this.model.notes, ...[...this.seat.keys()].map(p => this.notes.get(p)!)])] }, { id: 'all', label: 'All', notes: all }];
    const own = this.focusName ? this.model.byName.get(this.focusName)?.own : undefined;
    return [{ id: 'loose', label: 'No type', notes: this.model.unplaced }, free(own ?? this.model.notes), { id: 'all', label: this.focusName ? `In ${this.focusName}` : this.domain ? `In ${this.domain}` : 'All', notes: own ?? this.model.notes }];
  }
  private tab(l = this.lists()) {
    const start = this.kind === 'domain' ? 'here' : this.kind !== 'note' && this.model.unplaced.length ? 'loose' : 'all';
    return l.find(t => t.id === this.tabs.current(l.map(x => x.id), start))!;
  }
  private listed(): MapNote[] { return this.tab().notes; }
  /** Points out a note from the list, with its links. Hidden because it has none: then its type gets the ring. */
  private locate(row: Element | null): string {
    const path = row?.getAttribute('data-note'), n = path ? this.notes.get(path) : undefined;
    if (!n) { this.locator.show('', []); return ''; }
    const why = this.linked && !this.linked.has(n.path) ? '. Hidden, because it has no links' : '', folder = folderOf(n.path), kind = this.kind;
    const owners = kind === 'type' ? (this.rootsOf(path!).length ? this.rootsOf(path!) : ['']) : kind === 'split' ? [n.areas[0] ?? ''] : kind === 'domain' ? this.domains.get(path!) ?? [] : [];
    this.locator.show(n.path, [
      { css: '.kgt-note' + byAttr('note', n.path) + ',.kgm-free' + byAttr('note', n.path) },
      ...owners.map(o => ({ css: byAttr('more', `${o}:${folder}`), say: `In ${o || (kind === 'split' ? 'No type' : 'No domain')}, under "more"` })),
      ...(kind === 'domain' ? owners.flatMap(o => trail(o, this.areaCfg).reverse()).map(o => ({ css: byAttr('domain', o), say: `In ${o}${why}` })) : []),
      ...n.areas.map(a => ({ css: byAttr('area', a), say: `In ${a}${why}` })),
    ]);
    return this.seat.has(n.path) ? n.path : '';
  }
  private drawTray() {
    const all = this.lists(), open = this.tab(all), tab = open.id, notes = open.notes, wide = all[all.length - 1], list = this.trayList, scroll = list.scrollTop;
    this.tabs.draw(all.map(t => ({ id: t.id, label: t.label, count: t.notes.length })), tab);
    list.empty();
    if (this.search) {
      const hits = notes.filter(n => n.path.toLowerCase().includes(this.search)).sort((a, b) => a.title.localeCompare(b.title));
      if (!hits.length) {
        list.createDiv({ cls: 'kgm-none', text: tab !== wide.id ? 'No match among these notes' : 'No notes match' });
        if (tab !== wide.id) list.createEl('button', { cls: 'kgm-none kgt-link', text: `Search ${wide.label.startsWith('In ') ? wide.label.replace('In', 'in') : 'all notes'} instead` }).addEventListener('click', () => this.tabs.choose(wide.id));
      }
      hits.slice(0, 200).forEach(n => this.row(list, n, 0));
      if (hits.length > 200) list.createDiv({ cls: 'kgm-none', text: `${hits.length - 200} more. Type a longer word.` });
      return;
    }
    if (!notes.length) list.createDiv({ cls: 'kgm-none', text: tab === 'loose' ? 'Every note has a type' : tab === 'links' ? 'Every note here has a link with a type' : 'No notes here' });
    interface Dir { path: string; name: string; dirs: Map<string, Dir>; notes: MapNote[]; n: number }
    const mk = (path: string, name: string): Dir => ({ path, name, dirs: new Map(), notes: [], n: 0 });
    const top = mk('', '');
    for (const n of notes) {
      let d = top, p = '';
      for (const part of folderOf(n.path).split('/').filter(Boolean)) {
        p = p ? p + '/' + part : part;
        if (!d.dirs.has(part)) d.dirs.set(part, mk(p, part));
        d = d.dirs.get(part)!; d.n++;
      }
      d.notes.push(n);
    }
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
    show(top, 0);
    list.scrollTop = scroll;
  }
  private row(list: HTMLElement, n: MapNote, depth: number) {
    const r = list.createEl('button', { cls: 'kgm-row' + (this.selected.has(n.path) ? ' is-on' : ''), attr: { title: n.path } });
    r.style.paddingLeft = (n.areas.length ? 10 : 26) + depth * 14 + 'px';
    if (n.areas.length) r.createSpan({ cls: 'kgt-pip', attr: { 'aria-label': n.areas.join(', ') } }).style.setProperty('--c', this.data.areas[n.areas[0]]?.color ?? GREY);
    r.appendText(n.title);
    r.dataset.note = n.path;
  }

  // ---- navigation ----
  /** Another view. The tab in the list starts afresh, because each view has its own. */
  private go(to: { type?: string | null; web?: boolean; domain?: string | null; note?: string | null }) {
    this.root.focus({ preventScroll: true });
    if (to.note === undefined) { this.focusNote = null; this.before = []; } else this.focusNote = to.note;
    if (to.type !== undefined) this.focusName = to.type;
    if (to.web !== undefined) this.web = to.web;
    const refilter = to.domain !== undefined && to.domain !== this.domain;
    if (to.domain !== undefined) this.domain = to.domain;
    this.tip.addClass('is-hidden'); this.tipFor = '';
    this.selected.clear(); this.only = null; this.expanded.clear(); this.tabs.choose(null, false);
    if (refilter) this.refresh(); else this.redraw();
    this.fit();
    this.renamed();
  }
  /** Opens a note type, or the map with all types. Coming from a domain's connections, its filter goes too. */
  private enter(name: string | null) { this.go({ type: name, web: false, ...(this.web ? { domain: null } : {}) }); }
  /** What a tab of its own shows, or null on the maps of note types */
  get openDomain(): { domain: string; web: boolean } | null { return this.domain && !this.focusName ? { domain: this.domain, web: this.web } : null; }
  startAt(domain: string, web: boolean) { if (this.areaCfg[domain]) this.go({ type: null, web, domain }); }
  /** From inside a note type, a domain opens in a new tab. This one stays as it is, to go back to. */
  private visit(domain: string, web: boolean) { if (this.kind === 'type') void this.plugin.openDomainTab(domain, web); else this.go({ type: null, web, domain }); }
  private openWeb(domain: string) { this.go({ type: null, web: true, domain }); }
  private showNote(path: string) {
    if (path === this.focusNote) return;
    if (this.focusNote) this.before.push(this.focusNote);
    this.go({ note: path });
  }
  /** The Escape key */
  escape() {
    if (Date.now() - this.menuShut < 150) return;
    if (this.tools.linking) { this.tools.stop(); return; }
    // In the search field it only leaves the field.
    const el = this.root.ownerDocument.activeElement;
    if (el?.tagName === 'INPUT' && this.root.contains(el)) { this.root.focus({ preventScroll: true }); return; }
    if (this.selected.size) { this.selected.clear(); this.draw(); this.drawTray(); } else this.leave();
  }
  /** One step back */
  private leave() {
    if (this.focusNote) { const n = this.before.pop(); this.go(n ? { note: n } : {}); }
    else if (this.web && this.domain) { const up = this.areaCfg[this.domain]?.parent; if (up) this.openWeb(up); else this.go({ web: false }); }
    else if (this.focusName) this.enter(null);
    else if (this.domain) this.filter(null);
  }
  private insetRight() { return this.links.panel && this.root.clientWidth > 700 ? 236 : 0; }
  private inset() { return this.trayOpen && this.root.clientWidth > 700 ? 280 : 0; }
  private fit(all = false) {
    const left = this.inset(), W = this.svg.clientWidth - left - this.insetRight(), H = this.svg.clientHeight - 48 - 48;
    if (W <= 0 || H <= 0) return;
    if (this.hubs && !all) {
      // The same as inside a domain on the domain map: a long view starts at its top and keeps its names readable.
      const h = this.hubs, k = Math.max(Math.min(W / h.w, H / h.h), Math.min(0.75, W / h.w));
      this.view.k = Math.min(1.3, k);
      this.view.x = left + W / 2;
      this.view.y = 56 + (h.h * k > H ? (h.h / 2) * this.view.k : H / 2);
      this.applyView();
      return;
    }
    const b = all ? { x0: -this.outer, x1: this.outer, y0: -this.outer, y1: this.outer } : this.box;
    this.view.k = Math.min(1.3, W / (b.x1 - b.x0), H / (b.y1 - b.y0));
    // Large maps stay readable, centred on the middle, and run off the screen instead of shrinking further.
    const floor = !all && this.view.k < 0.42;
    if (floor) this.view.k = 0.42;
    this.view.x = left + W / 2 - (floor ? 0 : (b.x0 + b.x1) / 2) * this.view.k;
    this.view.y = 48 + H / 2 - (floor ? 0 : (b.y0 + b.y1) / 2) * this.view.k;
    this.applyView();
  }
  private applyView() {
    this.world.setAttribute('transform', `translate(${this.view.x} ${this.view.y}) scale(${this.view.k})`);
    this.root.toggleClass('is-far', this.view.k < 0.38);
  }
  private zoomAt(px: number, py: number, f: number) {
    const v = this.view, k = Math.max(0.08, Math.min(3, v.k * f));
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
  private at(t: EventTarget | null, key: string): string | undefined {
    return (t as Element | null)?.closest?.(`[data-${key}]`)?.getAttribute(`data-${key}`) ?? undefined;
  }
  private looseIn(folder: string, sector = false) {
    return (sector ? this.model.unplaced : this.listed()).filter(n => (sector ? sectorOf(n.path) === folder : n.path.startsWith(folder + '/'))).map(n => n.path);
  }
  /** A click links when that was asked for, selects with Ctrl, and otherwise shows the note's links. The open note itself opens as a file. */
  private clickNote(note: string, add: boolean) {
    if (this.tools.clicked(note)) return;
    if (add) this.toggle(note); else if (note === this.focusNote) void this.openNote(note); else this.showNote(note);
  }
  private toggle(note: string) { if (!this.selected.delete(note)) this.selected.add(note); this.draw(); this.drawTray(); }
  private bindPointer() {
    const root = this.root;
    this.registerDomEvent(this.svg as unknown as HTMLElement, 'wheel', e => {
      e.preventDefault();
      this.locator.stop();
      const r = root.getBoundingClientRect();
      this.zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)));
    }, { passive: false });
    this.registerDomEvent(root, 'pointermove', e => { if (!root.hasClass('is-dragging')) { this.showTip(e); this.showFolder(e); const row = (e.target as Element).closest?.('.kgm-row') ?? null, found = this.locate(row); this.hover(this.svg.contains(e.target as Node) ? this.at(e.target, 'note') ?? '' : found); } });
    this.registerDomEvent(root, 'pointerleave', () => { this.tip.addClass('is-hidden'); this.locator.clear(); this.hover(''); if (!root.hasClass('is-dragging')) this.glow.clear(); });
    this.registerDomEvent(root, 'contextmenu', e => this.menu(e));
    // Clicking anywhere on the map lets it hear the keys.
    root.tabIndex = -1;
    this.registerDomEvent(root, 'pointerdown', e => {
      if (e.button !== 0) return;
      const t = e.target as Element, svg = this.svg.contains(t), row = t.closest('.kgm-row');
      if (!svg && !row) return;
      const note = this.at(t, 'note'), type = this.at(t, 'area'), folder = this.at(t, 'folder'), sector = this.at(t, 'sector'), circle = this.at(t, 'domain'), group = this.at(t, 'group'), more = this.at(t, 'more');
      const doc = root.ownerDocument, win = doc.defaultView!, r0 = root.getBoundingClientRect();
      const sx = e.clientX, sy = e.clientY, vx = this.view.x, vy = this.view.y;
      let drag: Drag | null = null, moved = false, ghost: HTMLElement | null = null, over: Element | null = null, frame: HTMLElement | null = null, plan: Plan | null = null;
      const target = (ev: PointerEvent) => {
        const h = doc.elementFromPoint(ev.clientX, ev.clientY);
        if (!h || !root.contains(h)) return null;
        const c = h.closest('[data-new],[data-area]');
        if (drag?.kind === 'type') return c?.getAttribute('data-area') === drag.name || c?.hasAttribute('data-new') ? null : c;
        // A folder's circle, its name outside the ring, or its row in the list: that moves files.
        const f = c ? null : h.closest('[data-group],[data-folder],[data-sector]');
        if (f) return f;
        if (c || !this.svg.contains(h)) return c;
        // With one note open, the whole map stands for that note.
        if (this.kind === 'note' && drag?.list) return this.svg;
        const n = h.closest('[data-note]');
        return n && !drag?.paths.includes(n.getAttribute('data-note')!) ? n : null;
      };
      const spotOf = (ev: PointerEvent) => ({ x: (ev.clientX - r0.left - this.view.x) / this.view.k, y: (ev.clientY - r0.top - this.view.y) / this.view.k });
      const move = (ev: PointerEvent) => {
        const dx = ev.clientX - sx, dy = ev.clientY - sy;
        if (!moved && Math.hypot(dx, dy) < 5) return;
        if (!moved) {
          moved = true;
          if (note) drag = { kind: 'notes', paths: this.selected.has(note) ? [...this.selected] : [note], list: !!row };
          else if (group !== undefined) drag = { kind: 'notes', paths: this.inFolder(group, this.at(t, 'owner') ?? ''), folder: group };
          else if (type && type !== this.focusName) drag = { kind: 'type', name: type };
          else if (folder !== undefined) drag = { kind: 'notes', paths: this.looseIn(folder), folder, list: true };
          else if (sector !== undefined) drag = { kind: 'notes', paths: this.looseIn(sector, true), folder: sector };
          else if (svg && ev.shiftKey) frame = root.createDiv({ cls: 'kgm-marquee' });
          if (drag) {
            this.hover('');
            this.locator.clear();
            this.glow.hideCard();
            this.tip.addClass('is-hidden');
            ghost = root.createDiv({ cls: 'kgm-ghost', text: drag.kind === 'type' ? drag.name : (group ? `${baseName(group)}: ` : '') + this.name(drag.paths) });
            root.addClass('is-dragging');
          }
        }
        if (drag && ghost) {
          ghost.style.transform = `translate(${ev.clientX - r0.left + 12}px,${ev.clientY - r0.top + 12}px)`;
          const o = target(ev);
          if (o !== over) { over?.classList.remove('is-over'); if (o !== (this.svg as Element)) o?.classList.add('is-over'); over = o; }
          plan = this.plan(drag, o, spotOf(ev));
          root.toggleClass('is-map-target', o === (this.svg as Element) && !!plan);
          this.hint.textContent = plan ? plan.hint : drag.kind === 'type' ? 'Drop on another type' : this.kind === 'note' ? 'Drop on the map to link, or on a note type below' : 'Drop on a note type, on a note to link them, or on a folder to move the file';
        } else if (frame) {
          Object.assign(frame.style, { left: Math.min(sx, ev.clientX) - r0.left + 'px', top: Math.min(sy, ev.clientY) - r0.top + 'px', width: Math.abs(dx) + 'px', height: Math.abs(dy) + 'px' });
        } else if (svg) { this.view.x = vx + dx; this.view.y = vy + dy; this.applyView(); }
      };
      const stop = () => {
        win.removeEventListener('pointermove', move); win.removeEventListener('pointerup', up); win.removeEventListener('pointercancel', stop);
        ghost?.remove(); frame?.remove(); over?.classList.remove('is-over'); root.removeClass('is-dragging', 'is-map-target'); this.hint.textContent = ''; if (drag) this.glow.clear();
      };
      const up = (ev: PointerEvent) => {
        const o = drag ? target(ev) : null, f = frame?.getBoundingClientRect();
        stop();
        if (drag) {
          if (!o && !this.svg.contains(doc.elementFromPoint(ev.clientX, ev.clientY))) return;
          void this.plan(drag, o, spotOf(ev))?.run();
        } else if (f) {
          this.world.querySelectorAll('[data-note]').forEach(x => {
            const b = (x.querySelector('.kgm-dot') ?? x).getBoundingClientRect(), cx = b.left + b.width / 2, cy = b.top + b.height / 2;
            if (cx > f.left && cx < f.right && cy > f.top && cy < f.bottom) this.selected.add(x.getAttribute('data-note')!);
          });
          this.draw(); this.drawTray();
          if (this.selected.size) new Notice(`${plural(this.selected.size)} selected. Drag any of them onto a note type, or onto a note to link them.`);
        } else if (!moved) {
          if (note) { this.clickNote(note, ev.ctrlKey || ev.metaKey || ev.shiftKey); }
          else if (more?.startsWith('type:')) this.enter(more.slice(5));
          else if (more) { this.expanded.add(more); this.draw(); this.drawTray(); }
          else if (circle !== undefined) { if (circle && (circle !== this.domain || this.kind === 'type')) this.visit(circle, true); }
          else if (type) { if (type !== this.focusName) this.enter(type); }
          else if (folder !== undefined) { if (!this.openDirs.delete(folder)) this.openDirs.add(folder); this.drawTray(); }
          else if (svg && this.selected.size) { this.selected.clear(); this.draw(); this.drawTray(); }
        }
      };
      win.addEventListener('pointermove', move); win.addEventListener('pointerup', up); win.addEventListener('pointercancel', stop);
    });
    this.registerDomEvent(root, 'click', e => {
      if (e.detail !== 0) return;
      const row = (e.target as Element).closest<HTMLElement>('.kgm-row');
      if (row?.dataset.note) this.clickNote(row.dataset.note, false);
      else if (row?.dataset.folder) { if (!this.openDirs.delete(row.dataset.folder)) this.openDirs.add(row.dataset.folder); this.drawTray(); }
    });
  }
  /** Pointing at a note: its links in full, everything unrelated faded. */
  private hover(path: string) {
    if (path === this.hovered) return;
    this.marks.get(this.hovered)?.forEach(e => e.classList.remove('is-near'));
    this.near.get(this.hovered)?.forEach(p => this.marks.get(p)?.forEach(e => e.classList.remove('is-near')));
    while (this.lit.firstChild) this.lit.removeChild(this.lit.firstChild);
    this.lines.forEach(l => l.forEach(x => x.classList.remove('is-near')));
    this.lines.get(path)?.forEach(x => x.classList.add('is-near'));
    this.hovered = path;
    const near = this.near.get(path), from = this.seat.get(path);
    this.world.classList.toggle('has-near', !!near && !!from);
    if (!near || !from) return;
    this.marks.get(path)?.forEach(e => e.classList.add('is-near'));
    near.forEach(p => this.marks.get(p)?.forEach(e => e.classList.add('is-near')));
    if (this.kind === 'types' || this.kind === 'type' || this.kind === 'split') for (const e of this.edges) {
      if ((e.a !== path && e.b !== path) || (e.type && !this.drawn(e))) continue;
      const to = this.seat.get(e.a === path ? e.b : e.a);
      if (to) this.line(this.lit, this.curve(from, to), e);
    }
  }
  /** The notes behind a folder's name outside the ring */
  private showFolder(e: PointerEvent) {
    if (e.buttons) return;
    const f = this.svg.contains(e.target as Node) ? this.at(e.target, 'sector') : undefined, r = this.root.getBoundingClientRect();
    this.glow.show(f, () => this.looseIn(f!, true).map(p => this.notes.get(p)!), { x: e.clientX - r.left, y: e.clientY - r.top });
  }
  private showTip(e: PointerEvent) {
    const path = this.svg.contains(e.target as Node) ? this.at(e.target, 'note') : undefined, n = path !== undefined ? this.notes.get(path) : undefined;
    const l = n || !this.svg.contains(e.target as Node) ? undefined : this.drawnEdges[Number(this.at(e.target, 'link') ?? -1)];
    const group = n || l || !this.svg.contains(e.target as Node) ? undefined : this.at(e.target, 'group');
    this.tip.toggleClass('is-hidden', !n && !l && group === undefined);
    if (group !== undefined) {
      this.tipFor = '';
      this.tip.empty();
      this.tip.createDiv({ cls: 'kgm-tip-name', text: baseName(group) || 'Vault root' });
      this.tip.createDiv({ cls: 'kgm-tip-more', text: `Folder with ${plural(this.inFolder(group, this.at(e.target, 'owner') ?? '').length)} here. ${folderOf(group).split('/').join(' › ')}` });
    } else if (!n && !l) { this.tipFor = ''; return; }
    if (l) {
      this.tipFor = '';
      this.tip.empty();
      this.tip.createDiv({ cls: 'kgm-tip-name', text: `${this.tools.title(l.a)} → ${l.type || 'Plain link'} → ${this.tools.title(l.b)}` });
      this.tip.createDiv({ cls: 'kgm-tip-more', text: l.type ? 'Right-click to change or remove' : 'Right-click to give it a link type' });
    }
    if (n && this.tipFor !== n.path) {
      this.tipFor = n.path;
      this.tip.empty();
      this.tip.createDiv({ cls: 'kgm-tip-name', text: n.title });
      const line = (name: string, color: string, square: boolean) => {
        const d = this.tip.createDiv({ cls: 'kgm-tip-more kgt-tip-line' });
        d.createSpan({ cls: 'kgt-pip' + (square ? ' is-square' : '') }).style.setProperty('--c', color);
        d.appendText(name);
      };
      if (n.areas.length) n.areas.forEach(a => line(a, this.data.areas[a]?.color ?? GREY, false)); else line('No type', GREY, false);
      const ds = this.domains.get(n.path) ?? [];
      if (ds.length) ds.forEach(a => line(trail(a, this.areaCfg).join(' › '), this.areaCfg[a].color, true)); else line(folderOf(n.path).split('/').slice(-2).join(' › '), 'transparent', true);
      if (this.plugin.archive.is(n.path)) this.tip.createDiv({ cls: 'kgm-tip-more', text: 'Archived' });
    }
    const r = this.root.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, w = this.tip.offsetWidth, h = this.tip.offsetHeight;
    this.tip.style.left = (x + 14 + w > r.width ? Math.max(4, x - w - 10) : x + 14) + 'px';
    this.tip.style.top = (y + 16 + h > r.height ? y - h - 10 : y + 16) + 'px';
  }
  private menu(e: MouseEvent) {
    const t = e.target, note = this.at(t, 'note'), type = this.at(t, 'area'), folder = this.at(t, 'folder'), sector = this.at(t, 'sector'), link = this.at(t, 'link'), domain = this.at(t, 'domain'), group = this.at(t, 'group');
    const empty = [group, note, type, folder, sector, link, domain || undefined].every(x => x === undefined);
    if (empty && t !== this.svg) return;
    e.preventDefault();
    // Ctrl + right-click adds the note to the selection first.
    if (note !== undefined && (e.ctrlKey || e.metaKey) && !this.selected.has(note)) this.toggle(note);
    const m = new Menu(), names = this.types().map(x => x.name);
    const add = (title: string, icon: string, fn: () => unknown) => m.addItem(i => i.setTitle(title).setIcon(icon).onClick(() => { void fn(); }));
    if (empty) {
      const at = this.focusNote ? {} : { type: this.focusName, domain: this.domain }, name = at.type ?? at.domain;
      add(name ? `New note in ${name}` : 'New note', 'file-plus', () => this.make({ ...at, like: name ? this.listedHere() : [] }));
    } else if (link !== undefined && this.svg.contains(t as Node)) {
      this.tools.lineMenu(m, this.drawnEdges[Number(link)]);
    } else if (link !== undefined) {
      this.tools.typeMenu(m, link);
    } else if (domain) {
      const type = this.kind === 'type' ? this.focusName : null, own = [...this.notes.values()].filter(n => this.inDomain(n.path, domain)), same = own.filter(n => type && n.areas.includes(type));
      add(type ? `New ${type} note in ${domain}` : `New note in ${domain}`, 'file-plus', () => this.make({ domain, type, like: (same.length ? same : own).map(n => n.path) }));
      add(`Show connections of ${domain}`, 'waypoints', () => this.visit(domain, true));
      add(`Hide ${domain} from both maps`, 'eye-off', () => this.plugin.hide('domain', domain, true));
      add(`Show ${domain} by note type`, 'tags', () => this.visit(domain, false));
    } else if (note !== undefined || group !== undefined) {
      const paths = note === undefined ? this.inFolder(group!, this.at(t, 'owner') ?? '') : this.selected.has(note) ? [...this.selected] : [note];
      if (note !== undefined) add('Open note', 'file-text', () => void this.openNote(note));
      if (note !== undefined && note !== this.focusNote) add('Show its links', 'waypoints', () => this.showNote(note));
      if (note === undefined) add('New note in this folder', 'file-plus', () => this.make({ folder: group!, ...this.startIn(this.at(t, 'owner') ?? '') }));
      add(note === undefined ? 'Move to another folder' : paths.length > 1 ? `Move ${plural(paths.length)} to a folder` : 'Move to a folder', 'folder-input', () => this.pickAndMove(paths, note === undefined ? group : undefined));
      m.addSeparator();
      this.tools.noteMenu(m, paths);
      m.addSeparator();
      m.addItem(i => i.setTitle(paths.length > 1 ? `Set type of ${plural(paths.length)}` : 'Set type').setIsLabel(true));
      names.forEach(n => add(n, this.data.areas[n].icon ?? typeIcon(n), () => void this.assign(paths, n)));
      add('New type', 'plus', () => void this.create(paths));
      if (paths.some(p => this.notes.get(p)?.areas.length)) { m.addSeparator(); add('Remove type', 'x', () => void this.clear(paths)); }
      m.addSeparator();
      this.archiveItems(m, paths);
    } else if (type !== undefined) {
      const node = this.model.byName.get(type);
      if (!node) return;
      const own = this.store.pathOf(type);
      add(`New ${type} note`, 'file-plus', () => this.make({ type, domain: this.focusNote ? null : this.domain, like: this.using(type).map(n => n.path) }));
      if (own) add('Open type note', 'file-text', () => void this.openNote(own));
      add('Rename', 'pencil', async () => {
        const n = await ask(this.app, `Rename ${type}`, type);
        if (!n || n === type) return;
        if (n.includes('/')) { new Notice('Leave out the slash.'); return; }
        if (this.data.areas[n]) { if (await choose(this.app, `${n} already exists`, `Merge ${type} into it?`, [['Merge', 'go']])) await this.merge(type, n); }
        else await this.merge(type, n, true);
      });
      add('Merge into', 'merge', async () => { const n = await pick(this.app, `Merge ${type} into`, names.filter(x => x !== type)); if (n) await this.merge(type, n); });
      m.addSeparator();
      add('Next colour', 'palette', () => { const c = this.data.areas[type]; c.color = AREA_COLORS[(AREA_COLORS.indexOf(c.color) + 1) % AREA_COLORS.length]; void this.plugin.saveTypeMap(); this.refresh(); });
      add('Hide from both maps', 'eye-off', () => this.plugin.hide('type', type, true));
      add('Change icon', 'smile', async () => {
        const n = await ask(this.app, 'Icon name from lucide.dev', node.cfg.icon ?? '');
        if (!n) return;
        if (!getIcon(n)) { new Notice(`No icon called ${n}`); return; }
        this.data.areas[type].icon = n; void this.plugin.saveTypeMap(); this.refresh();
      });
      // Counted over the whole vault, not only over the domain that is shown.
      if (!this.using(type).length) add('Delete empty type', 'trash-2', () => void this.apply(`Deleted ${type}`, [], () => removeAreaConfig(this.data, type, node.cfg.parent)));
    } else {
      const f = (folder ?? sector)!, paths = this.looseIn(f, folder === undefined), name = baseName(f).replace(/^\d+\s+/, '');
      const all = folder !== undefined && this.tab().id === 'all' && !this.focusNote;
      add('New note in this folder', 'file-plus', () => this.make({ folder: f, type: all ? this.focusName : null, domain: this.focusNote ? null : this.domain }));
      add('Move to another folder', 'folder-input', () => this.pickAndMove(paths, f));
      m.addSeparator();
      add(`Set type of ${plural(paths.length)}`, 'tag', async () => { const n = await pick(this.app, `Type for ${name}`, names); if (n) await this.assign(paths, n); });
      add('Make this folder a note type', 'plus', () => void this.create(paths, name));
      m.addSeparator();
      this.tools.noteMenu(m, paths);
      m.addSeparator();
      this.archiveItems(m, paths);
      add('Hide this folder from both maps', 'eye-off', () => this.plugin.hide('folder', f, true));
    }
    // Escape closes the menu. The same key press must not also leave the view.
    m.onHide(() => { this.menuShut = Date.now(); });
    m.showAtMouseEvent(e);
  }
}
