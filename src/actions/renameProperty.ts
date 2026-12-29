// Gives a property another name in the whole vault: in notes, in bases and in query blocks.
import { Notice, TFile } from 'obsidian';
import type NavigationGraphPlugin from '../main';
import { RenameLog } from '../settings';
import { renameInBlocks, renameInQuery, renameKey } from '../data/renameText';

export interface Found { notes: TFile[]; blocks: TFile[]; bases: TFile[] }
const has = (fm: Record<string, unknown> | undefined, key: string) => !!fm && Object.keys(fm).some(k => k.toLowerCase() === key.toLowerCase());

/** Several at once: on a synced drive every file takes a moment */
async function each<T>(list: T[], fn: (x: T) => Promise<void>, step?: (done: number) => void) {
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: Math.min(6, list.length) }, async () => {
    while (next < list.length) { const x = list[next++]; await fn(x); done++; if (done % 10 === 0) step?.(done); }
  }));
}
/** What would change. The notes that describe domains and types are left out. */
export async function findUses(plugin: NavigationGraphPlugin, from: string): Promise<Found> {
  const { vault, metadataCache } = plugin.app, out: Found = { notes: [], blocks: [], bases: [] };
  const md = vault.getMarkdownFiles().filter(f => !plugin.isDefinition(f.path));
  out.notes = md.filter(f => has(metadataCache.getFileCache(f)?.frontmatter, from));
  await each(md.filter(f => (metadataCache.getFileCache(f)?.sections ?? []).some(s => s.type === 'code' || s.type === 'callout' || s.type === 'blockquote')), async f => {
    const t = await vault.cachedRead(f);
    if (renameInBlocks(t, from, from + '\u0001') !== t) out.blocks.push(f);
  });
  await each(vault.getFiles().filter(f => f.extension === 'base'), async f => {
    const t = await vault.read(f);
    if (renameInQuery(t, from, from + '\u0001', false) !== t) out.bases.push(f);
  });
  return out;
}
export async function renameProperty(plugin: NavigationGraphPlugin, found: Found, from: string, to: string, progress: (log: RenameLog) => void): Promise<{ log: RenameLog; skipped: string[] }> {
  const { vault } = plugin.app, log: RenameLog = { from, to, notes: [], texts: [] }, skipped: string[] = [];
  const total = found.notes.length + found.blocks.length + found.bases.length, notice = new Notice(`Renaming ${from} to ${to}`, 0);
  const guard = (f: TFile, fn: () => Promise<void>) => fn().catch((err: unknown) => { console.error('Could not rename the property in', f.path, err); skipped.push(f.path); });
  try {
    await each(found.notes, f => guard(f, async () => {
      let state: string = 'none';
      await vault.process(f, t => { const n = renameKey(t, from, to); state = n === 'none' || n === 'both' ? n : 'done'; return state === 'done' ? n : t; });
      if (state === 'done') log.notes.push(f.path); else if (state === 'both') skipped.push(f.path);
    }), n => { notice.setMessage(`Renaming ${from} to ${to}: ${n} of ${total}`); if (n % 200 === 0) progress(log); });
    progress(log);
    await each([...found.blocks, ...found.bases], f => guard(f, async () => {
      await vault.process(f, t => {
        const n = f.extension === 'base' ? renameInQuery(t, from, to, false) : renameInBlocks(t, from, to);
        if (n !== t) log.texts.push({ path: f.path, before: t, after: n });
        return n;
      });
    }));
  } finally { notice.hide(); }
  return { log, skipped };
}
/** Changes it back. A query that was edited since keeps its new text. */
export async function renameBack(plugin: NavigationGraphPlugin, log: RenameLog): Promise<string[]> {
  const { vault } = plugin.app, left: string[] = [];
  await each(log.texts, async x => {
    const f = vault.getFileByPath(x.path);
    if (!f) { left.push(x.path); return; }
    await vault.process(f, t => { if (t === x.after) return x.before; left.push(x.path); return t; });
  });
  await each(log.notes, async p => {
    const f = vault.getFileByPath(p);
    if (!f) { left.push(p); return; }
    await vault.process(f, t => { const n = renameKey(t, log.to, log.from); if (n === 'both') left.push(p); return n === 'none' || n === 'both' ? t : n; });
  });
  return left;
}
