// Fixed positions, no physics. The same input always gives the same map. No Obsidian imports.
import { AreaModel, AreaNode, MapNote, folderOf } from '../data/areaModel';

export interface Spot { x: number; y: number }
export interface Item extends Spot { kind: 'note' | 'area' | 'more'; side: 1 | -1; note?: MapNote; area?: AreaNode; label: string; count?: number; group?: string }
export interface Circle extends Spot { r: number; node: AreaNode; items: Item[] }
export interface HaloDot extends Spot { note: MapNote }
export interface HaloSector extends Spot { folder: string; label: string }

const ROW = 26;

function rowsAt(cx: number, cy: number, n: number, i: number, side: 1 | -1): Spot {
  const t = n === 1 ? 0.5 : i / (n - 1);
  return { x: cx + side * 14 * (1 - (2 * t - 1) ** 2), y: cy + (i - (n - 1) / 2) * ROW };
}

/** `most`: rows beside each circle. `more`: say how many are left out. */
export function layoutOverview(model: Pick<AreaModel, 'top'>, degree: Map<string, number>, most = 5, more = false): { circles: Circle[]; core: number; ring: number } {
  const n = model.top.length;
  const ring = Math.max(330, (n * (more ? 226 : 200)) / (2 * Math.PI));
  const circles = model.top.map((node, i) => {
    const a = -Math.PI / 2 + (i / Math.max(1, n)) * 2 * Math.PI;
    const cos = Math.cos(a), sin = Math.sin(a);
    const x = ring * cos, y = ring * sin;
    const r = 52 + Math.min(24, Math.sqrt(node.total) * 2.2);
    const side: 1 | -1 = cos > -0.01 ? 1 : -1;
    const list: Item[] = node.children.slice(0, most).map(c => ({ x: 0, y: 0, kind: 'area' as const, side, area: c, label: c.name, count: c.total }));
    const best = node.own.slice().sort((p, q) => (degree.get(q.path) ?? 0) - (degree.get(p.path) ?? 0) || p.title.localeCompare(q.title));
    // One more than fits is shown rather than "1 more".
    const room = most - list.length, take = more && best.length === room + 1 ? room + 1 : room;
    for (const note of best.slice(0, take)) list.push({ x: 0, y: 0, kind: 'note', side, note, label: note.title });
    if (more && best.length > take) list.push({ x: 0, y: 0, kind: 'more', side, label: `${best.length - take} more`, group: 'type:' + node.name });
    const half = ((list.length - 1) * ROW) / 2;
    const lx = x + cos * (r + 62), ly = y + sin * (r + 40 + half);
    list.forEach((it, k) => Object.assign(it, rowsAt(lx, ly, list.length, k, side)));
    return { x, y, r, node, items: list };
  });
  return { circles, core: ring * 0.4, ring };
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
}

/** The folder used to cluster loose notes: first level below the vault's main folder. */
export function sectorOf(path: string): string {
  const p = folderOf(path).split('/');
  return p.slice(0, p.length > 1 ? 2 : 1).join('/');
}

/**
 * Every note owns a seat around the map, whether or not it is placed yet.
 * Only loose notes are drawn, so placing one leaves a gap and nothing else moves.
 */
export function layoutHalo(notes: MapNote[], loose: Set<string>, inner: number): { dots: HaloDot[]; sectors: HaloSector[]; outer: number } {
  const sorted = notes.slice().sort((a, b) => sectorOf(a.path).localeCompare(sectorOf(b.path)) || a.path.localeCompare(b.path));
  const gap = 30;
  const seats: Array<{ a: number; r: number }> = [];
  let r = inner;
  while (seats.length < sorted.length) {
    const c = Math.floor((2 * Math.PI * r) / gap);
    // A part-filled last ring is spread evenly so the outline stays round.
    const k = Math.min(c, sorted.length - seats.length);
    for (let i = 0; i < k; i++) seats.push({ a: ((i + 0.5) / k) * 2 * Math.PI, r });
    r += gap;
  }
  seats.sort((p, q) => p.a - q.a || p.r - q.r);
  const dots: HaloDot[] = [];
  const spans = new Map<string, { from: number; to: number; n: number }>();
  sorted.forEach((note, i) => {
    const s = seats[i];
    const key = sectorOf(note.path);
    const span = spans.get(key);
    if (span) span.to = s.a; else spans.set(key, { from: s.a, to: s.a, n: 0 });
    if (!loose.has(note.path)) return;
    spans.get(key)!.n++;
    const h = hash(note.path), h2 = hash(note.title + '#');
    const a = s.a - Math.PI / 2, rr = s.r + (h - 0.5) * 14;
    dots.push({ note, x: rr * Math.cos(a) + (h2 - 0.5) * 12, y: rr * Math.sin(a) + (h - 0.5) * 10 });
  });
  const sectors: HaloSector[] = [];
  spans.forEach((s, folder) => {
    if (!s.n) return;
    const a = (s.from + s.to) / 2 - Math.PI / 2;
    const name = folder.slice(folder.lastIndexOf('/') + 1) || 'Vault root';
    sectors.push({ folder, label: `${name} (${s.n})`, x: (r + 34) * Math.cos(a), y: (r + 34) * Math.sin(a) });
  });
  return { dots, sectors, outer: r };
}

export interface Hub extends Spot {
  key: string; label: string; side: 1 | -1; r: number; count: number;
  /** The domain whose notes these are */
  owner: AreaNode;
  /** Set for a sub-domain. Its folders are in `folders`. */
  area?: AreaNode;
  /** Set for a folder */
  folder?: string;
  items: Item[]; folders: Hub[];
}

const noteItem = (note: MapNote): Item => ({ x: 0, y: 0, kind: 'note', side: 1, note, label: note.title });

/** A domain's own notes, one group per folder they are in */
function byFolder(node: AreaNode): Array<{ folder: string; label: string; notes: MapNote[] }> {
  const m = new Map<string, MapNote[]>();
  for (const n of node.own) {
    const f = folderOf(n.path), l = m.get(f);
    if (l) l.push(n); else m.set(f, [n]);
  }
  return [...m.keys()].sort((a, b) => a.localeCompare(b)).map(folder => ({ folder, label: folder.slice(folder.lastIndexOf('/') + 1) || 'Vault root', notes: m.get(folder)! }));
}

/** Inside one domain: sub-domain -> folders -> notes on the outside, and the domain's own folders -> notes. */
/** `keep`: notes that may not disappear behind "n more". They have to come first in their domain. */
export function layoutFocus(node: AreaNode, expanded: Set<string>, keep?: (note: MapNote) => boolean): { hubs: Hub[]; r: number; width: number; height: number } {
  const folderHub = (owner: AreaNode, g: { folder: string; label: string; notes: MapNote[] }, least: number, r: number): Hub => {
    const limit = keep ? Math.max(least, g.notes.filter(keep).length) : least;
    const key = `${owner.name}:${g.folder}`, all = g.notes.map(noteItem);
    const items: Item[] = expanded.has(key) || all.length <= limit + 1 ? all
      : [...all.slice(0, limit), { x: 0, y: 0, kind: 'more', side: 1, label: `${all.length - limit} more`, group: key }];
    return { x: 0, y: 0, key, label: g.label, side: 1, r, count: all.length, owner, folder: g.folder, items, folders: [] };
  };
  const all: Hub[] = node.children.map(c => ({
    x: 0, y: 0, key: 'a:' + c.name, label: c.name, side: 1 as const, r: 46, count: c.total, owner: c, area: c,
    // Deeper sub-domains sit in the folder column. Click one to go inside it.
    items: c.children.map(s => ({ x: 0, y: 0, kind: 'area' as const, side: 1 as const, area: s, label: s.name, count: s.total })),
    folders: byFolder(c).map(g => folderHub(c, g, 8, 27)),
  }));
  all.push(...byFolder(node).map(g => folderHub(node, g, 12, 34)));

  const own = (h: Hub, min: number) => Math.max(min, h.items.length * ROW + (min > 90 ? 40 : 22));
  const tall = (h: Hub) => (h.area
    ? Math.max(130, (h.items.length ? h.items.length * ROW + 22 : 0) + h.folders.reduce((t, f) => t + own(f, 72), 0) + 30)
    : own(h, 110));
  // Alternate to whichever side is shorter, keeping reading order.
  const sides: Array<{ side: 1 | -1; h: number; hubs: Hub[] }> = [{ side: 1, h: 0, hubs: [] }, { side: -1, h: 0, hubs: [] }];
  for (const h of all) {
    const s = sides[1].h < sides[0].h ? sides[1] : sides[0];
    s.hubs.push(h); s.h += tall(h);
  }
  const seat = (items: Item[], x: number, y: number, side: 1 | -1) =>
    items.forEach((it, i) => { it.side = side; Object.assign(it, rowsAt(side * x, y, items.length, i, side)); });
  for (const s of sides) {
    let y = -s.h / 2;
    for (const h of s.hubs) {
      const size = tall(h);
      Object.assign(h, { side: s.side, x: s.side * 270, y: y + size / 2 });
      if (h.area) {
        let v = y + 15;
        if (h.items.length) { const k = h.items.length * ROW + 22; seat(h.items, 425, v + k / 2, s.side); v += k; }
        for (const f of h.folders) {
          const k = own(f, 72);
          Object.assign(f, { side: s.side, x: s.side * 430, y: v + k / 2 });
          seat(f.items, 535, v + k / 2, s.side);
          v += k;
        }
      } else seat(h.items, 400, h.y, s.side);
      y += size;
    }
  }
  const deep = all.some(h => h.folders.length > 0);
  return { hubs: all, r: 82, width: deep ? 1700 : 1420, height: Math.max(sides[0].h, sides[1].h, 260) };
}
