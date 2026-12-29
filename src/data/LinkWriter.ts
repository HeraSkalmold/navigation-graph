// The only file that writes typed links into notes. Touches `Link …` properties and nothing else.
import { App, Notice, TFile } from 'obsidian';
import { UndoFile } from './areaModel';
import { copy } from './AreaWriter';
import { LINK_PREFIX, LinkEdit, LinkProp, groupEdits, linkItems, linkProps, linkTarget } from './linkModel';

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
type Done = (path: string, now: LinkProp[]) => void;
/** The note a link leads to, as seen from the note it is written in */
export function destOf(app: App, value: string, from: string): string | null {
  const t = linkTarget(value);
  return t ? app.metadataCache.getFirstLinkpathDest(t, from)?.path ?? null : null;
}
const keyFor = (fm: Record<string, unknown>, type: string) => Object.keys(fm).find(k => k.toLowerCase().startsWith('link ') && k.slice(5).trim().toLowerCase() === type.toLowerCase()) ?? LINK_PREFIX + type;

export async function writeLinks(app: App, all: LinkEdit[], done: Done): Promise<{ files: UndoFile[]; failed: string[] }> {
  const edits = groupEdits(all), files: UndoFile[] = [], failed: string[] = [];
  const notice = edits.length > 20 ? new Notice(`Updating ${edits.length} notes`, 0) : null;
  for (let i = 0; i < edits.length; i++) {
    const e = edits[i], file = app.vault.getAbstractFileByPath(e.path);
    if (!(file instanceof TFile)) { failed.push(e.path); continue; }
    try {
      let recs: UndoFile[] = [], now: LinkProp[] = [];
      await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
        const was = new Map<string, { had: boolean; before: unknown }>();
        const touch = (k: string) => { if (!was.has(k)) was.set(k, { had: k in fm, before: k in fm ? copy(fm[k]) : null }); };
        const put = (k: string, list: string[]) => { touch(k); if (list.length) fm[k] = list; else delete fm[k]; };
        for (const r of e.remove ?? []) if (r.key in fm) put(r.key, linkItems(fm[r.key]).filter(v => destOf(app, v, e.path) !== r.to));
        for (const m of e.move ?? []) {
          if (!(m.key in fm)) continue;
          const list = linkItems(fm[m.key]);
          put(m.key, []);
          const k = keyFor(fm, m.type), old = linkItems(fm[k]);
          put(k, [...old, ...list.filter(v => !old.includes(v))]);
        }
        for (const a of e.add ?? []) {
          const to = app.vault.getAbstractFileByPath(a.to);
          if (!(to instanceof TFile)) continue;
          const k = keyFor(fm, a.type), list = linkItems(fm[k]);
          if (!list.some(v => destOf(app, v, e.path) === a.to)) put(k, [...list, `[[${app.metadataCache.fileToLinktext(to, e.path, true)}]]`]);
        }
        recs = [...was].map(([prop, w]) => ({ path: e.path, prop, ...w, after: copy(fm[prop]) }));
        now = linkProps(fm);
      });
      files.push(...recs);
      done(e.path, now);
    } catch (err) {
      console.error('[Navigation Graph] Could not link', e.path, err);
      failed.push(e.path);
    }
    if (notice && i % 10 === 0) notice.setMessage(`Updating notes: ${i + 1} of ${edits.length}`);
  }
  notice?.hide();
  return { files, failed };
}

/** Puts back earlier links. A note whose links were edited since is left alone. */
export async function undoLinks(app: App, files: UndoFile[], done: Done): Promise<{ skipped: string[] }> {
  const skipped: string[] = [], byNote = new Map<string, UndoFile[]>();
  files.forEach(f => { const l = byNote.get(f.path); if (l) l.push(f); else byNote.set(f.path, [f]); });
  for (const [path, recs] of byNote) {
    const file = app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) { skipped.push(path); continue; }
    try {
      let now: LinkProp[] | null = null;
      await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
        if (!recs.every(r => same(fm[r.prop!], r.after))) return;
        recs.forEach(r => { if (r.had) fm[r.prop!] = r.before; else delete fm[r.prop!]; });
        now = linkProps(fm);
      });
      if (now) done(path, now); else skipped.push(path);
    } catch (err) {
      console.error('[Navigation Graph] Could not undo', path, err);
      skipped.push(path);
    }
  }
  return { skipped };
}
