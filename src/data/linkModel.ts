// Typed links between notes. No Obsidian imports, so the website can reuse it.
// A link is saved in the note it starts from: `Link Built on: ["[[Other note]]"]`.
// A link type is stored like a domain or note type: one note each, with name, reverse name, colour and line.
import { AreaConfig, DocKeys, MapNote, plain } from './areaModel';

export const LINK_PREFIX = 'Link ';
export const REVERSE = 'Reverse name';
export const LINE = 'Line';
export const LINK_KEYS: DocKeys = { name: 'Defines link type', subs: 'Sublinks', extra: [REVERSE, LINE] };
export const LINES: Record<string, string> = { Solid: '', Dashed: '7 4', Dotted: '2 4' };

export interface LinkMapData {
  /** The link types. Named `areas` because the domain logic does the work. */
  areas: Record<string, AreaConfig>;
  folder: string; seeded: boolean;
  /** Link types that are not drawn. Plain links are "~types", "~domain" and "~note": one switch per kind of view. */
  hidden: string[];
  /** The link type used when one note is dropped on another */
  active: string;
  /** How many steps outside a domain its connections are shown */
  depth: number;
  panel: boolean;
}
export function makeDefaultLinkMap(): LinkMapData {
  return { areas: {}, folder: '', seeded: false, hidden: ['~types', '~domain'], active: 'Relates to', depth: 1, panel: true };
}
const START: Array<[string, string, string, string]> = [
  ['Authored by', 'Authored', '#a78bfa', 'Solid'], ['Informs', 'Informed by', '#2dd4bf', 'Dashed'], ['Relates to', '', '#fbbf24', 'Dotted'],
  ['Built on', 'Foundation of', '#f472b6', 'Solid'], ['Example of', 'Exemplified by', '#a3e635', 'Dashed'],
];
export function seedLinkTypes(d: LinkMapData): void {
  START.forEach(([name, rev, color, line], order) => { if (!d.areas[name]) d.areas[name] = { color, order, extra: { [REVERSE]: rev, [LINE]: line } }; });
}
/** The notes for the starting link types */
export const starterLinks = () => START.map(([name, rev, color, line], i) => ({ name, text: `---\n${LINK_KEYS.name}: ${name}\nColor: "${color}"\n${rev ? `${REVERSE}: ${rev}\n` : ''}${LINE}: ${line}\nOrder: ${i + 1}\n---\n` }));
export const reverseOf = (c?: AreaConfig) => c?.extra?.[REVERSE] ?? '';
export const lineOf = (c?: AreaConfig) => Object.keys(LINES).find(l => l.toLowerCase() === (c?.extra?.[LINE] ?? '').toLowerCase()) ?? 'Solid';
export const orderedTypes = (areas: Record<string, AreaConfig>) => Object.keys(areas).sort((a, b) => areas[a].order - areas[b].order || a.localeCompare(b));

/** One `Link …` property: its key as typed and the links in it */
export interface LinkProp { key: string; name: string; values: string[] }
const flat = (v: unknown): string[] => (Array.isArray(v) ? v.reduce<string[]>((a, x) => a.concat(flat(x)), []) : v === null || v === undefined ? [] : [plain(v)]);
/** The values of a property, one per link. An unquoted [[Note]] reaches us as a list in a list. */
export function linkItems(v: unknown): string[] {
  return (Array.isArray(v) ? v : v === null || v === undefined ? [] : [v]).map(x => (Array.isArray(x) ? `[[${flat(x).join(', ')}]]` : String(x).trim()));
}
/** "[[Folder/Note#Part|Name]]" -> "Folder/Note". Anything that is not a link gives null. */
export function linkTarget(v: string): string | null {
  const m = v.match(/^\[\[([^\]|#]+)/);
  return m ? m[1].trim() : null;
}
export function linkProps(fm: Record<string, unknown> | null | undefined): LinkProp[] {
  return Object.keys(fm ?? {}).filter(k => k.toLowerCase().startsWith('link ') && k.trim().length > 5)
    .map(key => ({ key, name: key.slice(5).trim(), values: linkItems(fm![key]).filter(v => linkTarget(v)) }))
    .filter(p => p.values.length).sort((a, b) => a.key.localeCompare(b.key));
}

/** Where a link is written: the note, the property and the note it names there */
export interface Place { file: string; key: string; to: string }
/** `type` is empty for a plain [[link]] in the text */
export interface Edge { a: string; b: string; type: string; at: Place[] }
export interface NoteLinks { key: string; name: string; to: string[] }

/** Link type names as typed in notes, in any capitals. A reverse name ("Authored") reads the link the other way. */
export function typeNames(areas: Record<string, AreaConfig>): Map<string, { type: string; back: boolean }> {
  const m = new Map<string, { type: string; back: boolean }>();
  for (const t of orderedTypes(areas)) { const r = reverseOf(areas[t]).toLowerCase(); if (r && !m.has(r)) m.set(r, { type: t, back: true }); }
  for (const t of orderedTypes(areas)) m.set(t.toLowerCase(), { type: t, back: false });
  return m;
}
/** Every link between two of these notes. A plain link is left out when the same notes have a typed one. */
export function buildEdges(notes: MapNote[], typed: Map<string, NoteLinks[]>, areas: Record<string, AreaConfig>): Edge[] {
  const here = new Set(notes.map(n => n.path)), names = typeNames(areas), out = new Map<string, Edge>(), pairs = new Set<string>();
  const pair = (a: string, b: string) => (a < b ? a + '\n' + b : b + '\n' + a);
  for (const n of notes) for (const p of typed.get(n.path) ?? []) {
    const t = names.get(p.name.toLowerCase());
    if (!t) continue;
    for (const to of p.to) {
      if (to === n.path || !here.has(to)) continue;
      const [a, b] = t.back ? [to, n.path] : [n.path, to];
      const key = t.type + '\n' + (reverseOf(areas[t.type]) ? a + '\n' + b : pair(a, b)), place = { file: n.path, key: p.key, to }, old = out.get(key);
      if (old) old.at.push(place); else out.set(key, { a, b, type: t.type, at: [place] });
      pairs.add(pair(a, b));
    }
  }
  for (const n of notes) for (const to of n.links) {
    const k = pair(n.path, to);
    if (to === n.path || !here.has(to) || pairs.has(k)) continue;
    pairs.add(k);
    out.set('\n' + k, { a: n.path, b: to, type: '', at: [] });
  }
  return [...out.values()];
}
/** What a link says about one of its two notes: the words that would stand in that note's own properties. */
export function readsAs(e: Edge, note: string, areas: Record<string, AreaConfig>): string {
  if (!e.type) return 'Plain link';
  return e.a === note ? e.type : reverseOf(areas[e.type]) || e.type;
}

export interface LinkEdit {
  path: string;
  add?: Array<{ type: string; to: string }>;
  remove?: Array<{ key: string; to: string }>;
  /** Gives properties another name, for renaming a link type */
  move?: Array<{ key: string; type: string }>;
}
/** One edit per note, so a note is written once */
export function groupEdits(edits: LinkEdit[]): LinkEdit[] {
  const m = new Map<string, Required<LinkEdit>>();
  for (const e of edits) {
    const x = m.get(e.path) ?? { path: e.path, add: [], remove: [], move: [] };
    x.add.push(...(e.add ?? [])); x.remove.push(...(e.remove ?? [])); x.move.push(...(e.move ?? []));
    m.set(e.path, x);
  }
  return [...m.values()];
}
/** The links that are not there yet, from every `from` to every `to` */
export function newLinks(from: string[], type: string, to: string[], edges: Edge[], areas: Record<string, AreaConfig>): Array<[string, string]> {
  const both = !reverseOf(areas[type]), have = new Set<string>();
  for (const e of edges) if (e.type === type) { have.add(e.a + '\n' + e.b); if (both) have.add(e.b + '\n' + e.a); }
  const out: Array<[string, string]> = [];
  for (const a of from) for (const b of to) {
    if (a === b || have.has(a + '\n' + b)) continue;
    out.push([a, b]); have.add(a + '\n' + b); if (both) have.add(b + '\n' + a);
  }
  return out;
}
