// The domain map with every note shown. No Obsidian imports.
// Every main domain has the same angle and sits evenly on the circle. Inside its slice everything comes in blocks
// going outward, each as wide as the slice: a sub-domain with its notes, the next one, and the domain's own notes last.
import { AreaNode, MapNote } from '../data/areaModel';
import { EDGE, FanDot, ROW, arcs, clearHeight, stack } from './typeLayout';

export interface Heading { lines: string[]; /** Room the name takes, from the middle of its circle */ width: number }
export interface Mark extends Heading { x: number; y: number; side: 1 | -1 }
export interface Block {
  /** The domain these notes are in: a sub-domain, or the main domain itself for the last block */
  owner: AreaNode;
  mark?: Mark;
  dots: Array<FanDot<MapNote>>;
  /** SVG path from the main domain to this block */
  branch: string;
  /** Thin lines between the notes */
  lines: string[];
}
export interface Branch { node: AreaNode; angle: number; x: number; y: number; r: number; blocks: Block[]; width: number }
export interface BranchMap { branches: Branch[]; R: number; box: { x0: number; x1: number; y0: number; y1: number }; reach: number }

const SIDE = 156, NARROW = 134;
const at = (q: number, a: number): [number, number] => [q * Math.cos(a), q * Math.sin(a)];

export function domainBlocks(node: AreaNode): AreaNode[] {
  const walk = (n: AreaNode): AreaNode[] => n.children.flatMap(c => [c, ...walk(c)]);
  return [...walk(node), ...(node.own.length ? [node] : [])];
}

/** `heading` measures and splits the name of a sub-domain for the room it has. */
export function layoutBranches(top: AreaNode[], heading: (node: AreaNode, room: number) => Heading): BranchMap {
  const n = top.length, step = (2 * Math.PI) / Math.max(1, n), half = Math.min(step / 2, 1.4);
  const R = Math.max(340, (n * 116) / (2 * Math.PI)), first = R + 112;
  const box = { x0: 0, x1: 0, y0: 0, y1: 0 };
  let reach = 0;
  const cover = (x: number, y: number) => {
    box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x); box.y0 = Math.min(box.y0, y); box.y1 = Math.max(box.y1, y);
    reach = Math.max(reach, Math.hypot(x, y));
  };
  const all = top.map(domainBlocks);
  const angleOf = (i: number) => -Math.PI / 2 + i * step;
  const isSteep = (a: number) => Math.abs(Math.cos(a)) < 0.6;

  const branches = top.map((node, i): Branch => {
    const angle = angleOf(i), cos = Math.cos(angle), sin = Math.sin(angle), s: 1 | -1 = cos < -1e-6 ? -1 : 1, up = sin < 0 ? -1 : 1;
    const steep = isSteep(angle), W = steep ? NARROW : SIDE, r = 37 + Math.min(12, Math.sqrt(node.total));
    const [x, y] = at(R, angle), blocks: Block[] = [];
    // Later blocks hang on a line along the edge nearest the vertical. Names of this domain point away from it.
    const es = sin >= 0 ? s : -s, edge = angle + es * (half - 0.006), sweep = es < 0 ? 1 : 0;
    // The neighbour on the other side may have such a line on our shared edge. Then our names stop before it.
    const nb = (i - es + n) % n, clear = n > 2 && !isSteep(angleOf(nb)) && all[nb].length > 1;
    const turn = at(R + r + 16, angle + es * half * 0.55);
    const rail = (q: number, end: string) => {
      cover(...at(q, edge));
      return `M${x} ${y}Q${turn.join()} ${at(first - 30, edge).join()}L${at(q - 14, edge).join()}Q${at(q, edge).join()} ${at(q, edge - (es * 14) / q).join()}${end}`;
    };
    const twig = (m: { x: number; y: number }) => `M${x} ${y}Q${x + cos * (r + 32)} ${y + sin * (r + 32)} ${m.x} ${m.y}`;
    const thread = (dots: Array<FanDot<MapNote>>, from: string) => {
      const l = new Map<string, Array<FanDot<MapNote>>>();
      dots.forEach(d => { const o = l.get(d.line); if (o) o.push(d); else l.set(d.line, [d]); });
      return [...l.values()].map((c, k) => (k ? 'M' : from) + c.map(d => `${d.x} ${d.y}`).join('L'));
    };
    const place = (side: 1 | -1, w: number, owner: AreaNode, mx: number, my: number): Mark => {
      const h = heading(owner, w - (steep ? 20 : 32));
      cover(mx + side * h.width, my);
      return { ...h, x: mx, y: my, side };
    };

    if (steep) {
      let q = first - 14;
      const spot = () => { const o = stack([0], angle, half, q, W, 3)[0]; return { ...o, q: Math.hypot(o.x, o.y) }; };
      all[i].forEach((owner, k) => {
        const wide = 2 * q * Math.sin(half) >= 2 * W + 6;
        if (k) q += wide ? 56 : 30;
        let mark: Mark | undefined;
        if (owner !== node) {
          const o = spot();
          mark = place(o.side, W, owner, o.x, o.y);
          q = o.q + (mark.lines.length > 1 ? 34 : 27) + (wide ? 24 : 0);
        } else if (!k) q = first;
        const dots = stack(owner.own, angle, half, q, W, 3), f = mark ?? dots[0];
        q = Math.max(q, ...dots.map(d => Math.hypot(d.x, d.y))) + ROW;
        const side = mark ? mark.side : s, gap = mark ? 9 : 6;
        const towards = Math.sign(at(1000, edge)[0] - f.x * (1000 / Math.hypot(f.x, f.y))) || -side;
        blocks.push({
          owner, mark, dots, branch: k ? rail(Math.hypot(f.x, f.y), `L${f.x + towards * gap} ${f.y}`) : mark ? twig(f) : '',
          lines: [...(k || mark ? [] : [twig(f)]), ...thread(dots, mark ? `M${mark.x} ${mark.y + up * 9}L` : 'M')],
        });
      });
    } else {
      let k = 0;
      const fan = (dots: Array<FanDot<MapNote>>, fx: number, fy: number, reachOut: number) => {
        const near = Math.min(...dots.map(d => d.ring)), rows = dots.filter(d => d.ring === near), out: string[] = [];
        rows.forEach(d => out.push(`M${fx} ${fy}C${fx + s * reachOut} ${fy} ${d.x - s * 40} ${d.y} ${d.x} ${d.y}`));
        const later = new Map<string, Array<FanDot<MapNote>>>();
        dots.forEach(d => { if (d.ring === near) return; const o = later.get(d.line); if (o) o.push(d); else later.set(d.line, [d]); });
        later.forEach(l => { const a = l[0], b = l[l.length - 1]; if (l.length > 1) out.push(`M${a.x} ${a.y}A${a.arc} ${a.arc} 0 0 ${s > 0 ? 1 : 0} ${b.x} ${b.y}`); });
        return out;
      };
      all[i].forEach((owner, b) => {
        const q0 = first + k * W, sub = owner !== node;
        if (!sub && !b) {
          const dots = arcs(owner.own, angle, half, first, W, false, clear);
          blocks.push({ owner, dots, branch: '', lines: fan(dots, x + cos * r, y + sin * r, 30) });
          return;
        }
        const dots = arcs(owner.own, angle, half, q0 + W, W, false, clear);
        k += 2 + (dots.length ? dots[dots.length - 1].ring : 0);
        if (sub) {
          // On the middle of the slice, or a little higher when its name would reach over the edge.
          let my = q0 * sin;
          const low = q0 * Math.sin(angle - half), high = q0 * Math.sin(angle + half);
          if (low * high > 0) my = up * Math.min(Math.max(Math.abs(my), clearHeight(q0, Math.asin(Math.min(Math.abs(low), Math.abs(high)) / q0), W)), Math.max(Math.abs(low), Math.abs(high)) - EDGE);
          const mark = place(s, W, owner, s * Math.sqrt(q0 * q0 - my * my), my), ma = Math.atan2(mark.y, mark.x);
          blocks.push({ owner, mark, dots, branch: b ? rail(q0, `A${q0} ${q0} 0 0 ${sweep} ${at(q0, ma + (es * 10) / q0).join()}`) : twig(mark), lines: fan(dots, mark.x + s * mark.width, mark.y, 28) });
        } else {
          const q = q0 + W * 0.45, [lx, ly] = at(q, angle);
          blocks.push({ owner, dots, branch: rail(q, `A${q} ${q} 0 0 ${sweep} ${lx} ${ly}`), lines: fan(dots, lx, ly, 10) });
        }
      });
    }
    for (const v of [-1, 1]) { cover(x + v * (r + 8), y); cover(x, y + v * (r + 8)); }
    blocks.forEach(b => b.dots.forEach(d => { cover(d.x + d.side * W, d.y); cover(d.x, d.y - ROW / 2); cover(d.x, d.y + ROW / 2); }));
    return { node, angle, x, y, r, blocks, width: W };
  });
  return { branches, R, box, reach };
}
