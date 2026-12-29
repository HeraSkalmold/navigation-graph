// Links with a type, shared by both maps: which notes have which, and the notes that describe the link types.
// There is one of these per plugin, so two open maps never write over each other.
import { App, TFile } from 'obsidian';
import type NavigationGraphPlugin from '../main';
import { AreaMapData, MapNote, addArea, applyDomainDocs, domainDocs } from './areaModel';
import { DomainStore } from './DomainStore';
import { destOf } from './LinkWriter';
import { Edge, LINE, LINK_KEYS, LinkMapData, LinkProp, NoteLinks, REVERSE, buildEdges, linkProps, orderedTypes, seedLinkTypes, typeNames } from './linkModel';
import type { AreaConfig } from './areaModel';

export class Links {
  /** Links typed in properties, per note */
  readonly typed = new Map<string, NoteLinks[]>();
  /** Just written. Obsidian's cache lags behind, on a synced drive by many seconds, so these win until it agrees. */
  private written = new Map<string, { now: string; props: LinkProp[]; until: number }>();
  /** Open maps, told when a link type changes */
  readonly listeners = new Set<() => void>();
  private store: DomainStore; private loaded = false; private listening = false; private ready = false;
  private app: App;
  constructor(private plugin: NavigationGraphPlugin) {
    this.app = plugin.app;
    this.store = new DomainStore(plugin.app, () => this.data.folder, LINK_KEYS);
  }
  get data(): LinkMapData { return this.plugin.typeMap.links; }
  get areas() { return this.data.areas; }
  /** The domain logic works on link types too */
  private get asMap() { return this.data as unknown as AreaMapData; }

  /** Called when a map opens. From then on changes to the notes of link types are followed. */
  start() {
    if (this.listening) return;
    this.listening = true;
    // The starting types may only be made once the vault is fully listed. Before that, existing ones look missing.
    this.app.workspace.onLayoutReady(() => { this.ready = true; this.tell(); });
    this.plugin.registerEvent(this.app.metadataCache.on('changed', f => {
      if (this.owns(f.path) && this.loaded && this.store.changed(f)) { applyDomainDocs(this.asMap, this.store.docs()); this.tell(); }
    }));
    this.plugin.registerEvent(this.app.vault.on('delete', f => {
      // Deleting a type's note deletes the type, unless notes still use it. Then its note comes back.
      const gone = this.store.removed(f.path);
      if (gone && this.areas[gone]) { delete this.areas[gone]; this.tell(); }
      this.typed.delete(f.path);
    }));
    this.plugin.registerEvent(this.app.vault.on('rename', (f, old) => { this.store.moved(old, f.path); this.typed.delete(old); }));
  }
  private tell() { this.listeners.forEach(f => f()); }
  owns(path: string) { return this.store.owns(path); }
  noteOf(type: string) { return this.store.pathOf(type); }

  /** Reads the links of one note. Returns its plain links: those in the text, and in properties that do not hold a link type. */
  index(f: TFile, fm: Record<string, unknown>): string[] {
    let props = linkProps(fm);
    const w = this.written.get(f.path);
    if (w) { if (w.now === JSON.stringify(props) || Date.now() > w.until) this.written.delete(f.path); else props = w.props; }
    this.set(f.path, props);
    const c = this.app.metadataCache.getFileCache(f), out = new Set<string>();
    if (!c) return [];
    for (const l of [...(c.links ?? []), ...(c.embeds ?? []), ...(c.frontmatterLinks ?? []).filter(x => !x.key.toLowerCase().startsWith('link '))]) {
      const to = this.app.metadataCache.getFirstLinkpathDest(l.link.split('#')[0], f.path);
      if (to && to.path !== f.path && to.extension === 'md') out.add(to.path);
    }
    return [...out];
  }
  /** Called right after links were written to a note */
  saved(path: string, props: LinkProp[]) {
    this.written.set(path, { now: JSON.stringify(props), props, until: Date.now() + 60000 });
    this.set(path, props);
  }
  private set(path: string, props: LinkProp[]) {
    const l = props.map(p => ({ key: p.key, name: p.name, to: p.values.map(v => destOf(this.app, v, path)).filter((x): x is string => !!x) })).filter(p => p.to.length);
    if (l.length) this.typed.set(path, l); else this.typed.delete(path);
  }
  /** Notes a note has a typed link to */
  targets(path: string) { return (this.typed.get(path) ?? []).flatMap(p => p.to); }
  edges(notes: MapNote[]): Edge[] { return buildEdges(notes, this.typed, this.areas); }

  /** Every time a map is refreshed: load the link types if that is still to be done, and add those typed by hand. */
  refresh(has: (path: string) => boolean) {
    if (!this.loaded && this.ready && this.plugin.settings.created && this.store.ready()) {
      this.store.load();
      const docs = this.store.docs();
      applyDomainDocs(this.asMap, docs);
      if (!this.data.seeded) {
        if (!docs.length && !Object.keys(this.areas).length) seedLinkTypes(this.data);
        this.data.seeded = true;
        void this.plugin.saveTypeMap();
      }
      if (!this.areas[this.data.active]) this.data.active = orderedTypes(this.areas)[0] ?? '';
      this.loaded = true;
    }
    if (!this.loaded) return;
    const names = typeNames(this.areas);
    let found = false;
    this.typed.forEach((l, path) => { if (has(path)) l.forEach(p => {
      if (names.has(p.name.toLowerCase())) return;
      this.add(p.name);
      names.set(p.name.toLowerCase(), { type: p.name, back: false }); found = true;
    }); });
    if (found) void this.plugin.saveTypeMap();
    this.sync();
  }
  add(name: string, cfg?: Pick<AreaConfig, 'color' | 'extra'>) {
    addArea(this.asMap, name);
    const c = this.areas[name];
    if (cfg) { c.color = cfg.color; c.extra = { ...cfg.extra }; } else c.extra = { [REVERSE]: '', [LINE]: 'Solid' };
  }
  sync(rename?: [string, string]) { if (this.loaded) void this.store.sync(domainDocs(this.asMap, () => ''), rename); }
  /** After a change made in one map, the other one follows. */
  changedBy(me: () => void) { this.listeners.forEach(f => { if (f !== me) f(); }); }
}
