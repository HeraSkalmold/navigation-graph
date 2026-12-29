// Reads and writes the notes in the Domains folder, and those in the Note types folder. Only the five properties below are touched.
import { App, TFile, TFolder } from 'obsidian';
import { DOMAIN_KEYS, DocKeys, DomainDoc, linkName, readDomainDoc } from './areaModel';

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export class DomainStore {
  /** Domain name -> its note and what it says now (or is about to say) */
  private known = new Map<string, { path: string; doc: DomainDoc }>();
  /** Obsidian's cache lags behind our own writes. Until it catches up, ignore what it says. */
  private waiting = new Map<string, { doc: DomainDoc | null; until: number }>();
  /** Notes that still have the former name of the property. They are written again. */
  private stale = new Set<string>();
  private queue: Promise<void> = Promise.resolve();
  constructor(private app: App, private folder: () => string, private keys: DocKeys = DOMAIN_KEYS) {}

  owns(path: string) { return path.startsWith(this.folder() + '/'); }
  pathOf(name: string) { return this.known.get(name)?.path; }
  docs() { return [...this.known.values()].map(k => k.doc); }
  private files() { return this.app.vault.getMarkdownFiles().filter(f => this.owns(f.path)); }
  /** False while Obsidian is still reading the folder. Writing then could replace real values with old ones. */
  ready() { return this.files().every(f => this.app.metadataCache.getFileCache(f) !== null); }

  load() {
    this.known.clear();
    for (const f of this.files()) {
      const doc = this.read(f);
      if (!doc || this.known.has(doc.name)) continue;
      this.known.set(doc.name, { path: f.path, doc });
      const fm = this.app.metadataCache.getFileCache(f)?.frontmatter ?? {};
      if (this.keys.old && !Object.keys(fm).some(k => k.toLowerCase() === this.keys.name.toLowerCase())) this.stale.add(doc.name);
    }
  }
  private read(f: TFile) { return readDomainDoc(this.app.metadataCache.getFileCache(f)?.frontmatter, this.keys); }

  /** A domain note changed on disk. Returns true when that was someone else's edit. */
  changed(f: TFile): boolean {
    const doc = this.read(f), w = this.waiting.get(f.path);
    if (w) {
      if (same(w.doc, doc)) { if (w.until !== Infinity) this.waiting.delete(f.path); return false; }
      if (Date.now() < w.until) return false;
      this.waiting.delete(f.path);
    }
    const old = [...this.known.entries()].find(([, k]) => k.path === f.path);
    if (old && doc && same(old[1].doc, doc)) return false;
    if (old) this.known.delete(old[0]);
    if (doc) this.known.set(doc.name, { path: f.path, doc });
    return !!old || !!doc;
  }
  moved(from: string, to: string) { this.known.forEach(k => { if (k.path === from) k.path = to; }); }
  removed(path: string): string | null {
    for (const [n, k] of this.known) if (k.path === path) { this.known.delete(n); return n; }
    return null;
  }

  /** Bring the folder in line with the map. Memory is updated at once, files follow in order. */
  sync(want: Map<string, DomainDoc>, rename?: [string, string]): Promise<void> {
    const jobs: Array<() => Promise<void>> = [];
    if (rename && this.known.has(rename[0]) && !want.has(rename[0]) && want.has(rename[1]) && !this.known.has(rename[1])) {
      const k = this.known.get(rename[0])!;
      const to = this.freePath(rename[1]), from = k.path;
      this.known.delete(rename[0]);
      this.known.set(rename[1], { path: to, doc: k.doc });
      jobs.push(async () => {
        const f = this.app.vault.getAbstractFileByPath(from);
        if (!(f instanceof TFile)) return;
        const links = this.app.metadataCache.resolvedLinks;
        const outside = Object.keys(links).some(p => !this.owns(p) && links[p][from]);
        // Links inside the folder are rewritten below. For links elsewhere Obsidian may ask
        // "Update links?" and only finish once answered, so never wait for that.
        if (!outside) { await this.app.vault.rename(f, to); return; }
        void this.app.fileManager.renameFile(f, to);
        for (let i = 0; i < 20 && f.path !== to; i++) await new Promise(r => window.setTimeout(r, 100));
      });
    }
    const gone = [...this.known.entries()].filter(([n]) => !want.has(n));
    const write: DomainDoc[] = [];
    want.forEach((doc, name) => {
      const k = this.known.get(name);
      if (k && same(k.doc, doc) && !this.stale.delete(name)) return;
      if (k) k.doc = doc; else this.known.set(name, { path: this.freePath(name), doc });
      write.push(doc);
    });
    const places = write.map(doc => ({ doc, path: this.known.get(doc.name)!.path }));
    // From this moment on, whatever the cache says about these files is older than what we know.
    for (const p of places) this.waiting.set(p.path, { doc: p.doc, until: Infinity });
    // Create every file first, so links to sub-domains resolve.
    jobs.push(async () => {
      if (!places.length) return;
      if (!(this.app.vault.getAbstractFileByPath(this.folder()) instanceof TFolder)) await this.app.vault.createFolder(this.folder());
      for (const p of places) if (!this.app.vault.getAbstractFileByPath(p.path)) await this.app.vault.create(p.path, '');
    });
    for (const p of places) jobs.push(async () => {
      // The wait ends only after this file is written, however slow the drive is.
      try { await this.write(p.path, p.doc); } finally { this.settle(p.path, p.doc); }
    });
    for (const [n, k] of gone) {
      this.known.delete(n);
      this.waiting.set(k.path, { doc: null, until: Infinity });
      jobs.push(async () => { try { await this.retire(k.path); } finally { this.settle(k.path, null); } });
    }
    const run = async () => {
      for (const j of jobs) {
        try { await j(); } catch (err) { console.error('[Navigation Graph] Domain note could not be saved', err); }
      }
    };
    this.queue = this.queue.then(run, run);
    return this.queue;
  }

  /** Written. Give Obsidian's cache a moment, unless a newer write is already queued for this file. */
  private settle(path: string, doc: DomainDoc | null) {
    const w = this.waiting.get(path);
    if (w && w.doc === doc) w.until = Date.now() + 10000;
  }
  private freePath(name: string): string {
    const base = name.replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').trim() || this.keys.name;
    const used = new Set([...this.known.values()].map(k => k.path.toLowerCase()));
    for (let i = 1; ; i++) {
      const p = `${this.folder()}/${base}${i > 1 ? ' ' + i : ''}.md`;
      if (used.has(p.toLowerCase())) continue;
      const f = this.app.vault.getAbstractFileByPath(p);
      // A note that was set aside earlier (no Domain property) can be taken up again.
      if (!f || (f instanceof TFile && !this.read(f))) return p;
    }
  }
  private async write(path: string, doc: DomainDoc) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    const links = doc.subs.map(s => {
      const f = this.app.vault.getAbstractFileByPath(this.pathOf(s) ?? '');
      const t = f instanceof TFile ? this.app.metadataCache.fileToLinktext(f, path, true) : s;
      return linkName(`[[${t}]]`) === s ? `[[${t}]]` : `[[${t}|${s}]]`;
    });
    await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
      const set = (k: string, v: unknown) => {
        const key = Object.keys(fm).find(x => x.toLowerCase() === k.toLowerCase()) ?? k;
        if (v === null) delete fm[key]; else fm[key] = v;
      };
      if (this.keys.old) set(this.keys.old, null);
      set(this.keys.name, doc.name);
      set(this.keys.subs, links.length ? links : null);
      set('Color', doc.color);
      (this.keys.extra ?? []).forEach(k => set(k, doc.extra?.[k] || null));
      if (!this.keys.extra) set('Icon', doc.icon);
      set('Order', doc.order);
    });
  }
  /** The domain is gone. A note with your own text in it is kept and only loses its domain properties. */
  private async retire(path: string) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    const text = await this.app.vault.read(file);
    const names = [this.keys.name, this.keys.old ?? this.keys.name, this.keys.subs, ...(this.keys.extra ?? []), 'color', 'icon', 'order'].map(k => k.toLowerCase());
    const ours = { test: (k: string) => names.includes(k.toLowerCase()) };
    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim();
    if (!body && Object.keys(fm).every(k => ours.test(k) || k === 'position')) { await this.app.fileManager.trashFile(file); return; }
    await this.app.fileManager.processFrontMatter(file, (f: Record<string, unknown>) => { for (const k of Object.keys(f)) if (ours.test(k)) delete f[k]; });
  }
}
