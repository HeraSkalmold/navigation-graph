import { Notice, Plugin, TFolder, WorkspaceLeaf, normalizePath } from 'obsidian';
import { AreaMapView, AREA_MAP_VIEW_TYPE } from './view/AreaMapView';
import { TypeMapView, TYPE_MAP_VIEW_TYPE } from './view/TypeMapView';
import { MapSettingTab } from './view/SettingTab';
import { AreaMapData, makeDefaultAreaMap, trail } from './data/areaModel';
import { TYPE_KEYS, TypeMapData, makeDefaultTypeMap, starterTypes } from './data/typeModel';
import { DomainStore } from './data/DomainStore';
import { starterLinks } from './data/linkModel';
import { Archive } from './data/archive';
import { ArchiveView } from './data/archiveTag';
import { Links } from './data/Links';
import { DEFAULTS, FOLDERS, SavedView, Settings } from './settings';

/** One JSON file: what the settings screen holds, and the state of each map */
interface PersistedData { settings?: Settings; areaMap?: AreaMapData; typeMap?: TypeMapData }
export type FolderKind = keyof typeof FOLDERS;

export default class NavigationGraphPlugin extends Plugin {
  settings: Settings = { ...DEFAULTS };
  areaMap: AreaMapData = makeDefaultAreaMap();
  typeMap: TypeMapData = makeDefaultTypeMap();
  archive = new Archive(this.app, () => this.archiveNames());
  links = new Links(this);
  /** What all tabs with the note types map share: the notes of the types, values just written, and whether something is being saved */
  types = { store: new DomainStore(this.app, () => this.typeMap.domainFolder, TYPE_KEYS), written: new Map<string, string[]>(), loaded: false, busy: false, maps: new Set<() => void>() };
  /** Open maps, so a setting they share changes both */
  openMaps = new Set<() => void>();
  /** True while every note is being changed. The maps wait. */
  working = false;
  /** A former name of the domain property. Obsidian's cache may still report it for a while after renaming. */
  private former: string | null = null;
  private pathTimer = 0;
  private saving: Promise<void> = Promise.resolve();

  async onload() {
    const saved = (await this.loadData()) as PersistedData | null;
    if (saved?.areaMap) this.areaMap = { ...makeDefaultAreaMap(), ...saved.areaMap };
    if (saved?.typeMap) {
      const base = makeDefaultTypeMap();
      this.typeMap = { ...base, ...saved.typeMap, links: { ...base.links, ...saved.typeMap.links } };
    }
    // Before 0.14 there were no settings: the property was "Area" and the folders were made at once.
    const old = !saved?.settings && !!(saved?.areaMap ?? saved?.typeMap);
    this.settings = { ...DEFAULTS, ...(old ? { domainProp: 'Area', created: true } : {}), ...saved?.settings };
    if (!this.areaMap.domainFolder) this.areaMap.domainFolder = FOLDERS.domains;
    if (!this.typeMap.domainFolder) this.typeMap.domainFolder = FOLDERS.types;
    if (!this.typeMap.links.folder) this.typeMap.links.folder = FOLDERS.links;

    this.addSettingTab(new MapSettingTab(this.app, this));
    this.registerView(AREA_MAP_VIEW_TYPE, (leaf: WorkspaceLeaf) => new AreaMapView(leaf, this));
    this.registerView(TYPE_MAP_VIEW_TYPE, (leaf: WorkspaceLeaf) => new TypeMapView(leaf, this));
    this.addRibbonIcon('orbit', 'Open domain map', () => { void this.activateView(AREA_MAP_VIEW_TYPE); });
    this.addRibbonIcon('git-fork', 'Open note types map', () => { void this.activateView(TYPE_MAP_VIEW_TYPE); });
    this.addCommand({ id: 'open-domain-map', name: 'Open domain map', callback: () => { void this.activateView(AREA_MAP_VIEW_TYPE); } });
    this.addCommand({ id: 'open-note-types-map', name: 'Open note types map', callback: () => { void this.activateView(TYPE_MAP_VIEW_TYPE); } });

    // Undo steps name notes by path, so they follow when a note moves.
    this.registerEvent(this.app.vault.on('rename', (f, from) => {
      let hit = false;
      for (const m of [this.areaMap, this.typeMap]) m.undo.forEach(u => u.files.forEach(x => { if (x.path === from) { x.path = f.path; hit = true; } }));
      for (const m of [this.areaMap, this.typeMap]) m.undo.forEach(u => u.moves?.forEach(x => { if (x.to === from) { x.to = f.path; hit = true; } }));
      if (!hit) return;
      window.clearTimeout(this.pathTimer);
      this.pathTimer = window.setTimeout(() => { void this.saveAreaMap(); void this.saveTypeMap(); }, 1000);
    }));
    this.register(() => window.clearTimeout(this.pathTimer));
  }

  // ---- properties ----
  /** The property for domains, with its former name while notes may still have that */
  get domainKey() { return { name: this.settings.domainProp, old: this.settings.renaming?.from ?? this.former ?? undefined }; }
  setDomainProp(name: string, former: string) { this.settings.domainProp = name; this.former = former; }
  private archiveNames() { const t = this.settings.archiveTag; return t.toLowerCase() === 'archive' ? ['archive', 'archived'] : [t]; }

  // ---- hiding ----
  isHiddenDomain(name: string) { return this.settings.hiddenDomains.length > 0 && trail(name, this.areaMap.areas).some(d => this.settings.hiddenDomains.includes(d)); }
  isHiddenType(name: string) { return this.settings.hiddenTypes.includes(name); }
  /** A note is hidden when all its domains are, or its type is. */
  isHidden(domains: string[], types: string[]) {
    return (domains.length > 0 && domains.every(d => this.isHiddenDomain(d))) || (types.length > 0 && types.every(t => this.isHiddenType(t)));
  }
  hide(kind: 'domain' | 'type' | 'folder', name: string, on: boolean) {
    const s = this.settings, change = (l: string[]) => (on ? [...l.filter(x => x !== name), name] : l.filter(x => x !== name));
    if (kind === 'folder') { this.areaMap.exclude = change(this.areaMap.exclude); void this.saveAreaMap(); }
    else { if (kind === 'domain') s.hiddenDomains = change(s.hiddenDomains); else s.hiddenTypes = change(s.hiddenTypes); void this.saveSettings(); }
    this.redraw();
    if (on) new Notice(`${name} is hidden on both maps. Show it again from Views at the top, or in the plugin's settings.`, 7000);
  }
  /** A domain or type that got another name stays hidden. */
  renamedHidden(kind: 'domain' | 'type', from: string, to: string) {
    const swap = (l: string[]) => l.map(x => (x === from ? to : x)), key = kind === 'domain' ? 'hiddenDomains' : 'hiddenTypes', s = this.settings;
    if (!s[key].includes(from) && !s.views.some(v => v[key].includes(from))) return;
    s[key] = swap(s[key]);
    s.views.forEach(v => { v[key] = swap(v[key]); });
    void this.saveSettings();
  }
  /** Pressing the button that is on shows everything again. */
  setArchiveView(view: ArchiveView) {
    this.areaMap.archiveView = this.areaMap.archiveView === view ? 'all' : view;
    void this.saveAreaMap();
    this.redraw();
  }
  redraw() { this.openMaps.forEach(f => f()); }

  // ---- saved views ----
  saveView(name: string) {
    const s = this.settings, v: SavedView = {
      name, hiddenDomains: [...s.hiddenDomains], hiddenTypes: [...s.hiddenTypes], archiveView: this.areaMap.archiveView,
      domainsAll: this.areaMap.showAll, domainsLinks: this.areaMap.showLinks, typesAll: this.typeMap.showAll, typesLinks: this.typeMap.showLinks,
      hideUnlinked: this.typeMap.hideUnlinked, hiddenLinks: [...this.typeMap.links.hidden],
    };
    s.views = [...s.views.filter(x => x.name !== name), v];
    void this.saveSettings();
  }
  showView(v: SavedView) {
    Object.assign(this.settings, { hiddenDomains: [...v.hiddenDomains], hiddenTypes: [...v.hiddenTypes] });
    Object.assign(this.areaMap, { archiveView: v.archiveView, showAll: v.domainsAll, showLinks: v.domainsLinks });
    Object.assign(this.typeMap, { showAll: v.typesAll, showLinks: v.typesLinks, hideUnlinked: v.hideUnlinked });
    this.typeMap.links.hidden = [...v.hiddenLinks];
    void this.saveSettings(); void this.saveAreaMap(); void this.saveTypeMap();
    this.redraw();
  }

  // ---- folders ----
  folder(kind: FolderKind) { return kind === 'domains' ? this.areaMap.domainFolder : kind === 'types' ? this.typeMap.domainFolder : this.typeMap.links.folder; }
  private setFolder(kind: FolderKind, path: string) {
    if (kind === 'domains') this.areaMap.domainFolder = path; else if (kind === 'types') this.typeMap.domainFolder = path; else this.typeMap.links.folder = path;
    void this.saveAreaMap(); void this.saveTypeMap();
  }
  /** Notes that describe a note type or link type are settings, not content: neither map shows them. */
  isTypeNote(path: string) { return [this.typeMap.domainFolder, this.typeMap.links.folder].some(f => !!f && path.startsWith(f + '/')); }
  isDefinition(path: string) { return this.isTypeNote(path) || path.startsWith(this.areaMap.domainFolder + '/'); }
  private async makeFolder(path: string) {
    let at = '';
    for (const part of path.split('/')) {
      at = at ? at + '/' + part : part;
      if (!this.app.vault.getAbstractFileByPath(at)) await this.app.vault.createFolder(at);
    }
  }
  /** Gives a folder another place. Its notes move along. */
  async moveFolder(kind: FolderKind, to: string): Promise<string | null> {
    const from = this.folder(kind), path = normalizePath(to.trim());
    if (!path || path === '/' || path === from) return null;
    const others = (['domains', 'types', 'links'] as FolderKind[]).filter(k => k !== kind).map(k => this.folder(k));
    if (others.some(o => o === path || path.startsWith(o + '/') || o.startsWith(path + '/'))) return 'Each of the three folders needs a place of its own.';
    const here = this.app.vault.getAbstractFileByPath(from);
    if (here instanceof TFolder) {
      if (this.app.vault.getAbstractFileByPath(path)) return `${path} exists already. Choose a folder that is not there yet.`;
      if (path.startsWith(from + '/')) return 'A folder cannot move into itself.';
      const up = path.split('/').slice(0, -1).join('/');
      if (up) await this.makeFolder(up);
      this.setFolder(kind, path);
      await this.app.fileManager.renameFile(here, path);
    } else this.setFolder(kind, path);
    this.redraw();
    return null;
  }
  /** Makes the three folders, and starting types where there are none yet. Returns how many notes were made. */
  async createFolders(): Promise<number> {
    let made = 0;
    for (const kind of ['domains', 'types', 'links'] as FolderKind[]) {
      const path = this.folder(kind);
      await this.makeFolder(path);
      const start = kind === 'types' ? starterTypes() : kind === 'links' ? starterLinks() : [];
      if (this.app.vault.getMarkdownFiles().some(f => f.path.startsWith(path + '/'))) continue;
      for (const s of start) { await this.app.vault.create(`${path}/${s.name}.md`, s.text); made++; }
    }
    this.typeMap.seeded = true; this.typeMap.links.seeded = true; this.settings.created = true;
    await this.saveSettings(); await this.saveTypeMap(); await this.saveAreaMap();
    this.redraw();
    return made;
  }

  // ---- saving ----
  async saveSettings() { await this.savePart('settings', this.settings); }
  async saveTypeMap() { await this.savePart('typeMap', this.typeMap); }
  async saveAreaMap() { await this.savePart('areaMap', this.areaMap); }
  /** Saves run one after another: each reads the file first, so parallel saves would overwrite each other. */
  private savePart<K extends keyof PersistedData>(key: K, value: PersistedData[K]): Promise<void> {
    const run = async () => {
      const now = ((await this.loadData()) as PersistedData | null) ?? {};
      // Parts of versions before 0.14 are left out here.
      await this.saveData({ settings: this.settings, areaMap: now.areaMap, typeMap: now.typeMap, [key]: value });
    };
    this.saving = this.saving.then(run, run);
    return this.saving;
  }

  /** A domain in a tab of its own, or the tab that shows it already */
  async openDomainTab(domain: string, web: boolean) {
    const { workspace } = this.app, has = (l: WorkspaceLeaf) => { const s = l.getViewState().state; return s?.domain === domain && s?.web === web; };
    let leaf: WorkspaceLeaf | null = workspace.getLeavesOfType(TYPE_MAP_VIEW_TYPE).find(has) ?? null;
    if (!leaf) { leaf = workspace.getLeaf('tab'); await leaf.setViewState({ type: TYPE_MAP_VIEW_TYPE, active: true, state: { domain, web } }); }
    await workspace.revealLeaf(leaf);
    workspace.setActiveLeaf(leaf, { focus: true });
  }
  async activateView(type: string) {
    const { workspace } = this.app;
    // A tab that shows one domain is not the map itself, unless there is no other.
    const leaves = workspace.getLeavesOfType(type);
    let leaf: WorkspaceLeaf | null = leaves.find(l => !l.getViewState().state?.domain) ?? leaves[0] ?? null;
    if (!leaf) { leaf = workspace.getLeaf('tab'); await leaf.setViewState({ type, active: true }); }
    await workspace.revealLeaf(leaf);
    workspace.setActiveLeaf(leaf, { focus: true });
  }
}
