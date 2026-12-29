// The only file that changes notes for the maps. Touches one property (Area, Note type or tags) and nothing else.
import { App, Notice, TFile } from 'obsidian';
import { AreaConfig, UndoEntry, UndoFile, editAreaValue, editSingleValue, rawAreas } from './areaModel';
import { editTags } from './archiveTag';

export interface Edit { path: string; add: string[]; remove: string[] }
export interface WriteResult { files: UndoFile[]; failed: string[] }

/** A separate copy of a property's value */
export const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v ?? null)) as T;
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** `edit`: how to change a value that is not a list of domains. Null removes the property. */
export interface Prop { name: string; /** A former name some notes may still have */ old?: string; edit?: (raw: unknown, add: string[], remove: string[]) => unknown }
export const NOTE_TYPE = (name: string): Prop => ({ name, edit: editSingleValue });
export const TAGS: Prop = { name: 'tags', edit: editTags };
export const keyIn = (fm: Record<string, unknown>, prop: string) => Object.keys(fm).find(k => k.toLowerCase() === prop.toLowerCase()) ?? prop;

/** The property as this note has it: the present name, or else the former one */
export const keyOf = (fm: Record<string, unknown>, p: Prop) => { const k = keyIn(fm, p.name); return k in fm || !p.old ? k : [keyIn(fm, p.old)].find(o => o in fm) ?? k; };

export async function writeAreas(app: App, edits: Edit[], done: (path: string, raw: string[]) => void, prop: Prop): Promise<WriteResult> {
  const files: UndoFile[] = [], failed: string[] = [];
  const notice = edits.length > 20 ? new Notice(`Updating ${edits.length} notes`, 0) : null;
  for (let i = 0; i < edits.length; i++) {
    const e = edits[i];
    const file = app.vault.getAbstractFileByPath(e.path);
    if (!(file instanceof TFile)) { failed.push(e.path); continue; }
    try {
      let rec: UndoFile | null = null;
      let now: string[] = [];
      await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
        const key = keyOf(fm, prop);
        const had = key in fm;
        const before = had ? copy(fm[key]) : null;
        if (prop.edit) {
          const after = prop.edit(fm[key], e.add, e.remove);
          now = rawAreas(after);
          if (after === null) delete fm[key]; else fm[key] = after;
          rec = { path: e.path, had, before, after };
          return;
        }
        const after = editAreaValue(fm[key], e.add, e.remove);
        now = rawAreas(after);
        if (after.length || had) fm[key] = after;
        rec = { path: e.path, had, before, after: after.length || had ? after : null };
      });
      if (rec) files.push(rec);
      done(e.path, now);
    } catch (err) {
      console.error('[Navigation Graph] Could not update', e.path, err);
      failed.push(e.path);
    }
    if (notice && i % 10 === 0) notice.setMessage(`Updating notes: ${i + 1} of ${edits.length}`);
  }
  notice?.hide();
  return { files, failed };
}

/** Puts back earlier values. Skips a note whose Area was edited since, so nothing newer is lost. */
export async function undoAreas(app: App, entry: UndoEntry, done: (path: string, raw: string[]) => void, prop: Prop): Promise<{ skipped: string[] }> {
  const skipped: string[] = [];
  for (const f of entry.files) {
    const file = app.vault.getAbstractFileByPath(f.path);
    if (!(file instanceof TFile)) { skipped.push(f.path); continue; }
    try {
      let now: string[] | null = null;
      await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
        const key = keyOf(fm, prop);
        if (!same(fm[key], f.after)) return;
        if (f.had) fm[key] = f.before; else delete fm[key];
        now = rawAreas(f.had ? f.before : null);
      });
      if (now) done(f.path, now); else skipped.push(f.path);
    } catch (err) {
      console.error('[Navigation Graph] Could not undo', f.path, err);
      skipped.push(f.path);
    }
  }
  return { skipped };
}

export function snapshot(areas: Record<string, AreaConfig>): Record<string, AreaConfig> {
  return copy(areas);
}
