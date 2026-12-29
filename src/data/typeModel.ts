// Note types. No Obsidian imports, so the website can reuse it.
// A note type is stored exactly like a domain (one note each, with colour, icon and order), so the
// domain logic in areaModel.ts does the work. `areas` in this data therefore holds the types.
import { LinkMapData, makeDefaultLinkMap } from './linkModel';
import { AreaConfig, AreaMapData, DocKeys, MapNote, areaRoot, makeDefaultAreaMap } from './areaModel';

/** The properties in the note that describes a type. `Subtypes` is read and kept, but the map has no sub-types yet. */
export const TYPE_KEYS: DocKeys = { name: 'Defines note type', subs: 'Subtypes' };

export interface TypeMapData extends AreaMapData {
  /** The starting types were made once. Deleting them all is then respected. */
  seeded: boolean;
  /** Compact view: notes without links are left out */
  hideUnlinked: boolean;
  links: LinkMapData;
}
export function makeDefaultTypeMap(): TypeMapData {
  // Hidden folders are shared with the domain map, so `exclude` stays empty here.
  // Plain links start hidden (see LinkMapData): at first they are nearly all the links there are.
  return { ...makeDefaultAreaMap(), exclude: [], showLinks: true, seeded: false, hideUnlinked: false, links: makeDefaultLinkMap() };
}

const START: Array<[string, string, string]> = [
  ['Method', '#2dd4bf', 'compass'], ['Person', '#a78bfa', 'user'], ['Workshop', '#fbbf24', 'presentation'],
  ['Project', '#f472b6', 'kanban'], ['Topic', '#a3e635', 'hash'], ['Book', '#60a5fa', 'book-open'],
];
export function seedTypes(data: TypeMapData): void {
  START.forEach(([name, color, icon], order) => { if (!data.areas[name]) data.areas[name] = { color, icon, order }; });
}
/** The notes for the starting types, as they are written into the folder */
export const starterTypes = () => START.map(([name, color, icon], i) => ({ name, text: `---\n${TYPE_KEYS.name}: ${name}\nColor: "${color}"\nIcon: ${icon}\nOrder: ${i + 1}\n---\n` }));
export const typeIcon = (name: string): string => START.find(s => s[0].toLowerCase() === name.toLowerCase())?.[2] ?? 'tag';

export interface DomainGroup { name: string | null; notes: MapNote[] }
/** Notes of one type, by main domain and in the order of the domain map. A note in two domains is in both groups. */
export function byDomain(notes: MapNote[], domainsOf: (path: string) => string[], areas: Record<string, AreaConfig>): DomainGroup[] {
  const m = new Map<string | null, MapNote[]>();
  for (const n of notes) {
    const roots = [...new Set(domainsOf(n.path).map(a => areaRoot(a, areas)))];
    for (const r of roots.length ? roots : [null]) { const l = m.get(r); if (l) l.push(n); else m.set(r, [n]); }
  }
  const rank = (n: string | null) => (n === null ? Infinity : areas[n]?.order ?? 1e6);
  return [...m.keys()].sort((a, b) => (rank(a) === rank(b) ? String(a).localeCompare(String(b)) : rank(a) - rank(b))).map(name => ({ name, notes: m.get(name)! }));
}
