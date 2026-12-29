// Archived notes: an ordinary Obsidian tag, so bases and search can use it too.
import type { App } from 'obsidian';
import { TFile, getAllTags } from 'obsidian';
import { hasArchiveTag } from './archiveTag';

/** Knows which notes are archived. Shared by both maps. */
export class Archive {
  /** Tags just written. Obsidian's cache lags behind, on a synced drive by many seconds, so these win until it agrees. */
  private written = new Map<string, { on: boolean; until: number }>();
  /** `names`: the tags that count as archived. The first one is what gets written. */
  constructor(private app: App, readonly names: () => string[]) {}

  is(path: string): boolean {
    const f = this.app.vault.getAbstractFileByPath(path);
    const cache = f instanceof TFile ? this.app.metadataCache.getFileCache(f) : null;
    const on = hasArchiveTag(cache ? getAllTags(cache) ?? [] : [], this.names());
    const w = this.written.get(path);
    if (!w) return on;
    if (w.on !== on && Date.now() < w.until) return w.on;
    this.written.delete(path);
    return on;
  }
  /** Called right after the tags in the properties were saved. `raw` is what they say now. */
  saved(path: string, raw: string[]) { this.written.set(path, { on: hasArchiveTag(raw, this.names()) || this.inText(path), until: Date.now() + 30000 }); }
  /** The tag is typed in the text itself, where the map does not change anything */
  inText(path: string): boolean {
    const f = this.app.vault.getAbstractFileByPath(path);
    const tags = f instanceof TFile ? this.app.metadataCache.getFileCache(f)?.tags : undefined;
    return hasArchiveTag((tags ?? []).map(t => t.tag), this.names());
  }
  add(paths: string[]) { return paths.filter(p => !this.is(p)).map(path => ({ path, add: [this.names()[0]], remove: [] })); }
}
