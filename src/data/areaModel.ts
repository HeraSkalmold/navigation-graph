// Pure area/domain logic. No Obsidian imports, so the website can reuse it.
import type { ArchiveView } from './archiveTag';
export interface AreaConfig {
  color: string;
  icon?: string;
  /** Name of the domain this one sits under. Any depth is allowed. */
  parent?: string;
  order: number;
  /** Further properties of a link type */
  extra?: Record<string, string>;
}
export interface UndoFile { path: string; /** Set for links, where one step can touch several properties */ prop?: string; had: boolean; before: unknown; after: unknown }
export interface UndoEntry { label: string; files: UndoFile[]; areas: Record<string, AreaConfig>; rename?: [string, string]; /** Set when tags were changed instead of the map's own property */ tags?: boolean; /** Set when links were changed */ linked?: boolean; /** Set when files were moved to another folder */ moves?: Array<{ from: string; to: string }>; /** Link types as they were, when those changed too */ links?: Record<string, AreaConfig> }
export interface AreaMapData {
  areas: Record<string, AreaConfig>;
  exclude: string[];
  showLinks: boolean;
  /** The domain map with every note, instead of up to five per domain */
  showAll: boolean;
  /** Is the link panel open on the domain map? */
  panel: boolean;
  /** Shared by both maps */
  archiveView: ArchiveView;
  undo: UndoEntry[];
  /** Where the domain notes live. Empty until the map is first opened. */
  domainFolder: string;
}
export interface MapNote { path: string; title: string; areas: string[]; raw: string[]; links: string[] }
export interface AreaNode {
  name: string; cfg: AreaConfig; children: AreaNode[]; depth: number;
  /** Notes assigned to exactly this domain */
  own: MapNote[];
  /** Distinct notes here and in every sub-domain */
  total: number;
}
export interface AreaModel {
  top: AreaNode[]; byName: Map<string, AreaNode>; notes: MapNote[];
  unplaced: MapNote[]; placed: number;
}

export const AREA_COLORS = ['#a78bfa', '#60a5fa', '#2dd4bf', '#f472b6', '#fbbf24', '#a3e635', '#fb923c', '#e879f9', '#38bdf8', '#f87171'];

export function makeDefaultAreaMap(): AreaMapData {
  return { areas: {}, exclude: [], showLinks: true, showAll: false, panel: true, archiveView: 'hide', undo: [], domainFolder: '' };
}

/** A property's value as text. Lists and objects someone typed by hand become readable text instead of "[object Object]". */
export const plain = (v: unknown): string => (typeof v === 'string' ? v : v === null || v === undefined ? '' : typeof v === 'number' || typeof v === 'boolean' ? String(v) : JSON.stringify(v) ?? '');
/** The Area values as typed, whatever shape the property has. */
export function rawAreas(value: unknown): string[] {
  if (value === null || value === undefined) return [];
  const flat = (Array.isArray(value) ? value : [value]).reduce<unknown[]>((a, v) => a.concat(v), []);
  return flat.filter(v => v !== null && v !== undefined).map(v => plain(v).trim()).filter(Boolean);
}
/** Domain names a note belongs to. "life/Planning" means it is in Planning. */
export function readAreas(value: unknown): string[] {
  return [...new Set(rawAreas(value).map(areaName).filter(Boolean))];
}
/** "life/Planning" -> [life, Planning]. A [[wikilink]] is only ever a name: slashes in it are folders. */
export function areaPath(v: unknown): string[] {
  const s = String(v).trim();
  const m = s.match(/^\[\[([^\]|#]+)/);
  const parts = (m ? m[1] : s).split('/').map(x => x.trim()).filter(Boolean);
  return m ? parts.slice(-1) : parts;
}
export function areaName(v: unknown): string {
  const p = areaPath(v);
  return p[p.length - 1] ?? '';
}
export function fullPath(name: string, areas: Record<string, AreaConfig>): string {
  return trail(name, areas).join('/') || name;
}
export function isExcluded(path: string, exclude: string[]): boolean {
  return exclude.some(e => e !== '' && (path === e || path.startsWith(e.replace(/\/+$/, '') + '/')));
}

export function folderOf(path: string): string {
  const i = path.lastIndexOf('/');
  return i < 0 ? '' : path.slice(0, i);
}
export function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** Is `name` equal to, or nested somewhere below, `ancestor`? */
export function isWithin(name: string, ancestor: string, areas: Record<string, AreaConfig>): boolean {
  let cur: string | undefined = name;
  for (let i = 0; cur !== undefined && i < 100; i++) {
    if (cur === ancestor) return true;
    cur = areas[cur]?.parent;
  }
  return false;
}

/**
 * Adds domains found in notes. A path in a note (life/Planning) places domains that are
 * new to the map; after that the domain notes decide. Returns true on any change.
 */
export function ensureAreas(data: AreaMapData, notes: MapNote[]): boolean {
  let changed = false;
  // Version 0.1.1 and earlier could read a whole path as one name.
  for (const k of Object.keys(data.areas)) if (k.includes('/')) { delete data.areas[k]; changed = true; }
  const found = new Set<string>();
  const votes = new Map<string, Map<string, number>>();
  for (const n of notes) for (const v of n.raw) {
    const p = areaPath(v);
    p.forEach((name, i) => {
      found.add(name);
      if (!i || p[i - 1] === name) return;
      const m = votes.get(name) ?? new Map<string, number>();
      m.set(p[i - 1], (m.get(p[i - 1]) ?? 0) + 1);
      votes.set(name, m);
    });
  }
  const fresh = new Set([...found].filter(a => !data.areas[a]));
  for (const a of [...found].sort((x, y) => x.localeCompare(y))) {
    if (!data.areas[a]) { addArea(data, a); changed = true; }
  }
  votes.forEach((m, name) => {
    if (!fresh.has(name)) return;
    // If notes disagree, the most common parent wins.
    let best: string | undefined, top = 0;
    m.forEach((n, parent) => { if (n > top) { best = parent; top = n; } });
    if (best !== undefined && !isWithin(best, name, data.areas)) { setParent(data, name, best); changed = true; }
  });
  return changed;
}
export function addArea(data: AreaMapData, name: string, parent?: string): void {
  if (data.areas[name]) return;
  const all = Object.values(data.areas);
  const order = all.reduce((m, a) => Math.max(m, a.order), -1) + 1;
  data.areas[name] = { color: AREA_COLORS[all.length % AREA_COLORS.length], order };
  if (parent && data.areas[parent]) { data.areas[name].parent = parent; data.areas[name].color = data.areas[parent].color; }
}
/** Moves a domain under another (or to the top level). Sub-domains take on the colour they stem from. */
export function setParent(data: AreaMapData, name: string, parent?: string): void {
  if (parent === undefined) { delete data.areas[name].parent; return; }
  data.areas[name].parent = parent;
  for (const [n, c] of Object.entries(data.areas)) if (isWithin(n, name, data.areas)) c.color = data.areas[parent].color;
}

export function buildAreaModel(data: AreaMapData, notes: MapNote[]): AreaModel {
  const byName = new Map<string, AreaNode>();
  for (const [name, cfg] of Object.entries(data.areas)) {
    byName.set(name, { name, cfg, children: [], depth: 0, own: [], total: 0 });
  }
  const unplaced: MapNote[] = [];
  for (const n of notes) {
    const here = n.areas.filter(a => byName.has(a));
    if (!here.length) unplaced.push(n);
    for (const a of here) byName.get(a)!.own.push(n);
  }
  const top: AreaNode[] = [];
  for (const node of byName.values()) {
    const p = node.cfg.parent;
    const parent = p !== undefined ? byName.get(p) : undefined;
    // A missing or circular parent falls back to the top level instead of vanishing.
    if (parent && !isWithin(p!, node.name, data.areas)) parent.children.push(node);
    else top.push(node);
  }
  const byOrder = (a: AreaNode, b: AreaNode) => a.cfg.order - b.cfg.order || a.name.localeCompare(b.name);
  const finish = (node: AreaNode, depth: number): Set<string> => {
    node.depth = depth;
    node.children.sort(byOrder);
    node.own.sort((a, b) => a.title.localeCompare(b.title));
    const all = new Set(node.own.map(n => n.path));
    for (const c of node.children) finish(c, depth + 1).forEach(p => all.add(p));
    node.total = all.size;
    return all;
  };
  top.sort(byOrder).forEach(n => finish(n, 0));
  return { top, byName, notes, unplaced, placed: notes.length - unplaced.length };
}

/** Domain -> its trail from the top level, e.g. [Work, Management, Agile] */
export function trail(name: string, areas: Record<string, AreaConfig>): string[] {
  const out: string[] = [];
  let cur: string | undefined = name;
  while (cur !== undefined && areas[cur] && !out.includes(cur)) { out.unshift(cur); cur = areas[cur].parent; }
  return out;
}

export function areaRoot(name: string, areas: Record<string, AreaConfig>): string {
  return trail(name, areas)[0] ?? name;
}

export interface Tie {
  a: string; b: string;
  /** Notes that are in both domains */
  shared: MapNote[];
  /** Links from a note in one domain to a note in the other */
  links: Array<{ from: MapNote; to: MapNote }>;
}
/** What connects each pair of top-level domains. Sub-domains count towards the domain at the top. */
export function areaTies(model: AreaModel, areas: Record<string, AreaConfig>): Tie[] {
  const roots = new Map<string, string[]>(), byPath = new Map<string, MapNote>();
  for (const n of model.notes) {
    const r = [...new Set(n.areas.filter(a => areas[a]).map(a => areaRoot(a, areas)))];
    if (r.length) { roots.set(n.path, r); byPath.set(n.path, n); }
  }
  const ties = new Map<string, Tie>();
  const tie = (x: string, y: string): Tie => {
    const [a, b] = x < y ? [x, y] : [y, x];
    const k = JSON.stringify([a, b]);
    let t = ties.get(k);
    if (!t) { t = { a, b, shared: [], links: [] }; ties.set(k, t); }
    return t;
  };
  for (const n of byPath.values()) {
    const r = roots.get(n.path)!;
    for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) tie(r[i], r[j]).shared.push(n);
    for (const l of new Set(n.links)) {
      const to = byPath.get(l);
      if (!to || l === n.path) continue;
      // When both notes sit in several domains, one link still counts once per pair.
      const pairs = new Set<Tie>();
      for (const x of r) for (const y of roots.get(l)!) if (x !== y) pairs.add(tie(x, y));
      pairs.forEach(t => t.links.push({ from: n, to }));
    }
  }
  return [...ties.values()];
}

export function removeAreaConfig(data: AreaMapData, name: string, childrenTo?: string): void {
  for (const c of Object.values(data.areas)) {
    if (c.parent === name) { if (childrenTo !== undefined) c.parent = childrenTo; else delete c.parent; }
  }
  delete data.areas[name];
}

/** Merge or rename: moves config from one name to another. Notes are rewritten separately. */
export function mergeAreaConfig(data: AreaMapData, from: string, to: string): void {
  if (from === to || !data.areas[from]) return;
  if (!data.areas[to]) data.areas[to] = { ...data.areas[from] };
  // Merging a domain into its own descendant: lift the target out first.
  if (isWithin(to, from, data.areas)) {
    const up = data.areas[from].parent;
    if (up !== undefined) data.areas[to].parent = up; else delete data.areas[to].parent;
  }
  for (const [n, c] of Object.entries(data.areas)) if (c.parent === from && n !== to) c.parent = to;
  delete data.areas[from];
}

/** The new value for a property that holds one name, such as Note type. Null removes the property. */
export function editSingleValue(raw: unknown, add: string[], remove: string[]): unknown {
  if (add.length) return add[add.length - 1];
  return rawAreas(raw).some(v => remove.includes(areaName(v))) ? null : raw ?? null;
}

/** The new raw Area list for a note. Keeps values it does not touch exactly as they were typed. */
export function editAreaValue(raw: unknown, add: string[], remove: string[]): unknown[] {
  const list = (Array.isArray(raw) ? raw : raw === null || raw === undefined || raw === '' ? [] : [raw]).slice();
  const kept = list.filter(v => v !== null && !remove.includes(areaName(v)));
  for (const a of add) if (!kept.some(v => areaName(v) === a)) kept.push(a);
  return kept;
}

// ---- Domain notes: one note per domain, holding its look and its sub-domains ----
export interface DocKeys { name: string; subs: string; /** Text properties of a link type, which has no icon */ extra?: string[]; /** What `name` was called before. Still read, and replaced when the note is written. */ old?: string }
export const DOMAIN_KEYS: DocKeys = { name: 'Defines domain', subs: 'Subdomains', old: 'Domain' };
export interface DomainDoc { name: string; color: string; icon: string; order: number | null; subs: string[]; extra?: Record<string, string> }

/** Name behind a link. "[[Vault/Domains/Planning|Planning]]" -> Planning */
export function linkName(v: unknown): string {
  const m = String(v).trim().match(/^\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]$/);
  return m ? (m[2] ?? m[1].split('/').pop() ?? '').trim() : areaName(v);
}
/** `keys`: the properties that hold the name and the children. Note types use the same kind of note with other names. */
export function readDomainDoc(fm: Record<string, unknown> | undefined | null, keys: DocKeys = DOMAIN_KEYS): DomainDoc | null {
  if (!fm) return null;
  const get = (k: string) => fm[Object.keys(fm).find(x => x.toLowerCase() === k) ?? ''];
  const name = get(keys.name.toLowerCase()) ?? (keys.old ? get(keys.old.toLowerCase()) : undefined);
  if (name === null || name === undefined || !plain(name).trim()) return null;
  const order = get('order');
  // An unquoted [[link]] in YAML arrives as a nested list.
  const subs = rawAreas(flatten(get(keys.subs.toLowerCase()))).map(linkName).filter(Boolean);
  return {
    name: plain(name).trim(), color: plain(get('color')).trim(), icon: plain(get('icon')).trim(),
    order: order === null || order === undefined || order === '' || isNaN(Number(order)) ? null : Number(order),
    subs: [...new Set(subs)],
    ...(keys.extra ? { extra: Object.fromEntries(keys.extra.map(k => [k, plain(get(k.toLowerCase())).trim()])) } : {}),
  };
}
function flatten(v: unknown): unknown[] {
  return Array.isArray(v) ? v.reduce<unknown[]>((a, x) => a.concat(flatten(x)), []) : [v];
}

/** What each domain note should say. Position in Subdomains is the order, so only top-level domains need Order. */
export function domainDocs(data: AreaMapData, icon: (name: string) => string): Map<string, DomainDoc> {
  const model = buildAreaModel(data, []);
  const out = new Map<string, DomainDoc>();
  const walk = (n: AreaNode, order: number | null) => {
    out.set(n.name, { name: n.name, color: n.cfg.color, icon: n.cfg.icon ?? icon(n.name), order, subs: n.children.map(c => c.name), ...(n.cfg.extra ? { extra: { ...n.cfg.extra } } : {}) });
    n.children.forEach(c => walk(c, null));
  };
  model.top.forEach((n, i) => walk(n, i + 1));
  return out;
}

/** Domain notes win over the plugin's own settings. */
export function applyDomainDocs(data: AreaMapData, docs: DomainDoc[]): void {
  for (const d of docs) {
    if (!data.areas[d.name]) addArea(data, d.name);
    const c = data.areas[d.name];
    if (d.color) c.color = d.color;
    if (d.icon) c.icon = d.icon;
    if (d.order !== null) c.order = d.order;
    if (d.extra) c.extra = { ...d.extra };
  }
  const listed = new Map<string, string>();
  for (const d of docs) d.subs.forEach((s, i) => {
    if (listed.has(s) || s === d.name) return;
    listed.set(s, d.name);
    if (!data.areas[s]) addArea(data, s, d.name);
    data.areas[s].order = i;
  });
  const known = new Set(docs.map(d => d.name));
  known.forEach(n => { if (!listed.has(n)) delete data.areas[n].parent; });
  listed.forEach((parent, sub) => { delete data.areas[sub].parent; });
  listed.forEach((parent, sub) => { if (!isWithin(parent, sub, data.areas)) data.areas[sub].parent = parent; });
}
