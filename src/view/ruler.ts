/** Cuts names to the room they have. Counting letters is not enough: Cyrillic and capitals are wider. */
export class Ruler {
  private ctx: CanvasRenderingContext2D | null = null;
  private known = new Map<string, string>();
  constructor(private root: HTMLElement) {}
  /** Width of a sub-domain's name, which is larger and bold */
  bold(text: string): number {
    this.fit('', 1);
    const c = this.ctx!, font = c.font;
    c.font = `700 ${font.replace('14px', '15.5px')}`;
    const w = c.measureText(text).width;
    c.font = font;
    return w;
  }
  /** A sub-domain's name with its number, on two lines when that is needed */
  heading(name: string, count: number, room: number): { lines: string[]; width: number } {
    const end = ` ${count}`, k = name.lastIndexOf(' ');
    const lines = this.bold(name + end) > room && k > 0 ? [name.slice(0, k), name.slice(k + 1)] : [name];
    const out = lines.map((l, i) => {
      const max = room - (i === lines.length - 1 ? this.bold(end) + 6 : 0);
      if (this.bold(l) <= max) return l;
      const c = Array.from(l);
      while (c.length > 1 && this.bold(c.join('') + '…') > max) c.pop();
      return c.join('').trimEnd() + '…';
    });
    return { lines: out, width: Math.max(...out.map((l, i) => this.bold(l + (i === out.length - 1 ? end : '')))) + 28 };
  }
  fit(name: string, room: number): string {
    const key = room + name, hit = this.known.get(key);
    if (hit !== undefined) return hit;
    if (!this.ctx) {
      this.ctx = this.root.ownerDocument.createElement('canvas').getContext('2d')!;
      this.ctx.font = `14px ${getComputedStyle(this.root).fontFamily}`;
    }
    const fits = (s: string) => this.ctx!.measureText(s).width <= room;
    let out = name;
    if (!fits(name)) {
      const letters = Array.from(name);
      let lo = 0, hi = Math.min(letters.length, 60);
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (fits(letters.slice(0, m).join('') + '…')) lo = m; else hi = m - 1; }
      out = letters.slice(0, lo).join('').trimEnd() + '…';
    }
    this.known.set(key, out);
    return out;
  }
}
