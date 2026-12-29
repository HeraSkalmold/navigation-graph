// The archive tag itself. No Obsidian imports, so the website can leave archived notes out too.

const clean = (t: unknown) => String(t).trim().replace(/^#/, '');
/** `names`: the tags that count as archived */
export const hasArchiveTag = (tags: unknown[], names: string[]) => tags.some(t => names.some(n => n.toLowerCase() === clean(t).toLowerCase()));

/** The new value for `tags`. Text such as "a, b" becomes a list. Other tags stay as typed. Null removes the property. */
export function editTags(raw: unknown, add: string[], remove: string[]): unknown {
  const list: unknown[] = Array.isArray(raw) ? raw.filter(v => v !== null && v !== '') : typeof raw === 'string' ? raw.split(/[,\s]+/).filter(Boolean) : raw === null || raw === undefined ? [] : [raw];
  const gone = remove.map(r => r.toLowerCase());
  const kept = list.filter(v => !gone.includes(clean(v).toLowerCase()));
  for (const a of add) if (!kept.some(v => clean(v).toLowerCase() === a.toLowerCase())) kept.push(a);
  return kept.length ? kept : null;
}

/** Which notes a map shows */
export type ArchiveView = 'hide' | 'all' | 'only';
export const inView = (view: ArchiveView, archived: boolean) => view === 'all' || (view === 'only') === archived;
