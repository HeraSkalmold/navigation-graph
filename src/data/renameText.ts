// Renames a property inside text. No Obsidian imports. Only the name changes: values, order and formatting stay as they are.
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** In a note's properties. Returns the new text, or "none": it is not there. "both": the new name is there already, so nothing is changed. */
export function renameKey(text: string, from: string, to: string): string {
  const m = text.match(/^(---[ \t]*\r?\n)(?!---[ \t]*\r?\n)([\s\S]*?)(\r?\n---[ \t]*(?:\r?\n|$))/);
  if (!m) return 'none';
  const key = (k: string) => new RegExp(`^(["']?)${esc(k)}\\1([ \\t]*:(?=[ \\t\\r\\n]|$))`, 'im');
  if (!key(from).test(m[2])) return 'none';
  if (from.toLowerCase() !== to.toLowerCase() && key(to).test(m[2])) return 'both';
  return m[1] + m[2].replace(key(from), (_all, q: string, end: string) => q + to + q + end) + text.slice(m[1].length + m[2].length);
}
/** In a query: every use of the name, but not inside quoted text, unless that is just the name (a column title). */
export function renameInQuery(text: string, from: string, to: string, anyCase: boolean): string {
  const word = new RegExp(`(^|[^\\p{L}\\p{N}_/#-])${esc(from)}(?![\\p{L}\\p{N}_/-])`, anyCase ? 'giu' : 'gu');
  const swap = (s: string) => s.replace(word, (_all, before: string) => before + to);
  return text.replace(/"[^"\n]*"|[^"]+|"/g, part => (part.startsWith('"') && part.length > 1 ? (part.slice(1, -1).toLowerCase() === from.toLowerCase() ? `"${to}"` : part) : swap(part)));
}
/** In the query blocks of a note (Dataview and Bases), also inside callouts. Everything else in the note is left alone. */
export function renameInBlocks(text: string, from: string, to: string): string {
  return text.replace(/(^[ \t>]*```(dataview|dataviewjs|base)\b[^\n]*\n)([\s\S]*?)(^[ \t>]*```)/gim,
    (all, open: string, kind: string, body: string, close: string) => (kind.toLowerCase() === 'dataviewjs' ? all : open + renameInQuery(body, from, to, kind.toLowerCase() === 'dataview') + close));
}
