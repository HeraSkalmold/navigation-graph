// New notes, and moving notes to other folders. The only place where the maps create or move your own files.
import { AbstractInputSuggest, App, FuzzySuggestModal, Modal, Notice, TAbstractFile, TFile, TFolder, normalizePath, stringifyYaml } from 'obsidian';
import type NavigationGraphPlugin from '../main';
import { baseName, folderOf } from '../data/areaModel';
import { choose, cut, plural } from './dialogs';

export interface Move { from: string; to: string }
/** Where a new note starts: its folder, domain and type. `like`: notes that show which folder is usual here. */
export interface Start { folder?: string; domain?: string | null; type?: string | null; like?: string[] }

export const folderName = (path: string) => baseName(path) || 'the main folder of the vault';
const folderAt = (app: App, path: string): TFolder | null => (path === '' ? app.vault.getRoot() : app.vault.getFolderByPath(path));
const title = (path: string) => baseName(path).replace(/\.md$/, '');
const inside = (path: string, folder: string) => path === folder || path.startsWith(folder + '/');
/** The folder a drop target or menu target stands for. '' is the main folder. */
export function folderOn(e: Element | null): string | undefined {
  const f = e?.closest?.('[data-group],[data-folder],[data-sector]');
  return f?.getAttribute('data-group') ?? f?.getAttribute('data-folder') ?? f?.getAttribute('data-sector') ?? undefined;
}
/** Folders for your own notes: not the ones that hold domains, note types and link types */
function ownFolders(plugin: NavigationGraphPlugin): string[] {
  const all = plugin.app.vault.getAllFolders(true).map(f => (f.isRoot() ? '' : f.path));
  return all.filter(f => !plugin.isDefinition(f + '/x')).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}
/** The folder most of these notes are in */
function usual(paths: string[]): string | undefined {
  const n = new Map<string, number>();
  paths.forEach(p => n.set(folderOf(p), (n.get(folderOf(p)) ?? 0) + 1));
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
}
async function makeFolder(app: App, path: string) {
  let at = '';
  for (const part of path.split('/').filter(Boolean)) { at = at ? at + '/' + part : part; if (!app.vault.getAbstractFileByPath(at)) await app.vault.createFolder(at); }
}

// ---- new note ----
class FolderSuggest extends AbstractInputSuggest<string> {
  constructor(app: App, private input: HTMLInputElement, private folders: string[]) { super(app, input); }
  getSuggestions(q: string) { return this.folders.filter(f => f && f.toLowerCase().includes(q.toLowerCase())).slice(0, 50); }
  renderSuggestion(f: string, el: HTMLElement) { el.setText(f); }
  selectSuggestion(f: string) { this.input.value = f; this.close(); }
}
class NewNoteModal extends Modal {
  private made: string | null = null;
  constructor(private plugin: NavigationGraphPlugin, private at: Start, private folder: string, private done: (path: string | null) => void) { super(plugin.app); }
  onOpen() {
    const { domain, type } = this.at, s = this.plugin.settings;
    this.titleEl.setText('New note');
    const form = this.contentEl.createEl('form', { cls: 'kgn-form' });
    const field = (label: string, value: string, hint: string) => {
      const l = form.createEl('label', { text: label });
      return l.createEl('input', { type: 'text', value, attr: { placeholder: hint } });
    };
    const name = field('Name', '', 'Name of the note'), folder = field('Folder', this.folder, 'Main folder of the vault');
    new FolderSuggest(this.app, folder, ownFolders(this.plugin));
    if (domain) form.createEl('p', { text: `${s.domainProp}: ${domain}` });
    if (type) form.createEl('p', { text: `${s.typeProp}: ${type}` });
    const wrong = form.createEl('p', { cls: 'kgn-wrong', attr: { role: 'alert' } });
    const row = form.createDiv({ cls: 'kgm-choices' });
    row.createEl('button', { text: 'Create note', cls: 'mod-cta', type: 'submit' });
    row.createEl('button', { text: 'Cancel', type: 'button' }).addEventListener('click', () => this.close());
    window.setTimeout(() => name.focus(), 0);
    let busy = false;
    form.addEventListener('submit', e => {
      e.preventDefault();
      if (busy) return;
      busy = true;
      void this.create(name.value.trim(), folder.value.trim()).then(w => { busy = false; if (w) wrong.setText(w); else this.close(); });
    });
  }
  /** Makes the note, or says what is wrong */
  private async create(name: string, typed: string): Promise<string | null> {
    if (!name) return 'Give the note a name.';
    if (/[\\/:*?"<>|#^[\]]/.test(name) || name.startsWith('.')) return 'A name cannot have \\ / : * ? " < > | # ^ [ ] or start with a dot.';
    const dir = normalizePath(typed || '/').replace(/^\/$/, ''), path = dir ? `${dir}/${name}.md` : `${name}.md`;
    if (this.plugin.isDefinition(path)) return 'That folder is for the notes that describe domains and types. Choose another one.';
    if (await this.app.vault.adapter.exists(path)) return `There is a note called ${name} in this folder already.`;
    const { domain, type } = this.at, s = this.plugin.settings, props = { ...(domain ? { [s.domainProp]: [domain] } : {}), ...(type ? { [s.typeProp]: type } : {}) };
    try {
      await makeFolder(this.app, dir);
      this.made = (await this.app.vault.create(path, Object.keys(props).length ? `---\n${stringifyYaml(props)}---\n` : '')).path;
      return null;
    } catch (err) {
      console.error('[Navigation Graph] Could not create the note', err);
      return `The note could not be made: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
  onClose() { this.contentEl.empty(); this.done(this.made); }
}
/** Asks for a name and folder, and makes the note. Returns its path. */
export function newNote(plugin: NavigationGraphPlugin, at: Start): Promise<string | null> {
  const free = (f?: string) => (f !== undefined && !plugin.isDefinition(f + '/x') ? f : undefined);
  const start = free(at.folder) ?? free(usual(at.like ?? [])) ?? plugin.app.fileManager.getNewFileParent('').path.replace(/^\/$/, '');
  return new Promise(r => new NewNoteModal(plugin, at, start, r).open());
}

// ---- move ----
class FolderPicker extends FuzzySuggestModal<string> {
  private got: string | null = null;
  constructor(app: App, private folders: string[], hint: string, private done: (f: string | null) => void) { super(app); this.setPlaceholder(hint); }
  getItems() { return this.folders; }
  getItemText(f: string) { return f || 'Main folder of the vault'; }
  onChooseItem(f: string) { this.got = f; }
  // Obsidian closes the window before it reports the choice.
  onClose() { super.onClose(); window.setTimeout(() => this.done(this.got), 0); }
}
export const pickFolder = (plugin: NavigationGraphPlugin, hint: string) => new Promise<string | null>(r => new FolderPicker(plugin.app, ownFolders(plugin), hint, r).open());

/** Can this whole folder go there? Folders that hold the maps' own notes stay, because the settings point to them. */
function canMove(plugin: NavigationGraphPlugin, folder: string, to: string) {
  if (!folder || !folderAt(plugin.app, folder) || inside(to, folder) || folderOf(folder) === to) return false;
  return !(['domains', 'types', 'links'] as const).some(k => inside(plugin.folder(k), folder));
}
/** What dropping notes on a folder would do, in words. Null when nothing would move. */
export function moveHint(plugin: NavigationGraphPlugin, paths: string[], to: string, folder?: string): string | null {
  const n = paths.filter(p => folderOf(p) !== to).length;
  if (folder === to || (!n && !(folder !== undefined && canMove(plugin, folder, to)))) return null;
  return `Move ${n ? plural(n) : folderName(folder!)} to the folder ${folderName(to)}`;
}
/** Asks first, then moves the files. Obsidian keeps the links to them right. */
export async function moveNotes(plugin: NavigationGraphPlugin, paths: string[], to: string, folder?: string): Promise<{ label: string; moves: Move[] } | null> {
  const { app } = plugin, list = paths.filter(p => folderOf(p) !== to), whole = folder !== undefined && canMove(plugin, folder, to), where = folderName(to);
  if (!folderAt(app, to)) { new Notice(`The folder ${to} is not there any more.`); return null; }
  if (!list.length && !whole) { new Notice(`Already in ${where}`); return null; }
  const one = list.length === 1, what = one ? cut(title(list[0]), 40) : plural(list.length), options: Array<[string, string]> = [];
  if (list.length) options.push([whole ? `Only ${one ? 'this note' : `these ${list.length} notes`}` : 'Move', 'notes']);
  if (whole) options.push([`The whole folder ${baseName(folder)}`, 'folder']);
  const from = [...new Set(list.map(folderOf))];
  const text = `This moves the ${one ? 'file' : 'files'} in your vault${from.length === 1 ? `, from ${from[0] || folderName('')} to ${to || folderName('')}` : ` to ${to || folderName('')}`}. Domains, types and links stay the same. You can undo it.`
    + (whole ? ` The whole folder also takes along everything else in it.` : '');
  const c = await choose(app, whole ? `Move to ${where}?` : `Move ${what} to ${where}?`, text, options, list.length > 1 || whole ? list.map(title) : []);
  if (!c) return null;
  const todo: string[] = c === 'folder' ? [folder!] : list, moves: Move[] = [], taken: string[] = [], failed: string[] = [];
  for (const p of todo) {
    const f = app.vault.getAbstractFileByPath(p), path = to ? `${to}/${baseName(p)}` : baseName(p);
    if (!f) continue;
    if (app.vault.getAbstractFileByPath(path) || await app.vault.adapter.exists(path)) { taken.push(title(p)); continue; }
    if (await rename(app, f, path)) moves.push({ from: p, to: path }); else failed.push(title(p));
  }
  if (taken.length) new Notice(`Not moved, because ${where} already has ${taken.length === 1 ? 'one' : 'files'} with the same name: ${taken.slice(0, 5).join(', ')}${taken.length > 5 ? ` and ${taken.length - 5} more` : ''}`, 10000);
  if (failed.length) new Notice(`Could not move ${failed.slice(0, 5).join(', ')}`, 10000);
  if (!moves.length) return null;
  const label = `Moved ${c === 'folder' ? `the folder ${baseName(folder!)}` : moves.length === 1 ? cut(title(moves[0].from), 40) : plural(moves.length)} to ${where}`;
  new Notice(label);
  return { label, moves };
}
async function rename(app: App, f: TAbstractFile, path: string): Promise<boolean> {
  try { await app.fileManager.renameFile(f, path); return true; } catch (err) { console.error('[Navigation Graph] Could not move', f.path, err); return false; }
}
/** Puts files back. Leaves one alone when its place is taken. */
export async function undoMoves(app: App, moves: Move[]): Promise<{ skipped: string[] }> {
  const skipped: string[] = [];
  for (const m of moves.map(x => ({ ...x })).reverse()) {
    const f = app.vault.getAbstractFileByPath(m.to);
    if (!(f instanceof TFile || f instanceof TFolder) || app.vault.getAbstractFileByPath(m.from)) { skipped.push(m.to); continue; }
    await makeFolder(app, folderOf(m.from));
    if (!(await rename(app, f, m.from))) skipped.push(m.to);
  }
  return { skipped };
}

// ---- what is in a folder ----
/** Pointing at a folder's name outside the ring: its notes light up with their names. */
export class FolderGlow {
  private on: string | undefined; private card: HTMLElement;
  constructor(private root: HTMLElement, private world: SVGGElement, private bounds: () => { left: number; right: number }) { this.card = root.createDiv({ cls: 'kgn-card is-hidden' }); }
  show(folder: string | undefined, notes: () => Array<{ path: string; title: string }>, at: { x: number; y: number }) {
    if (folder === this.on) return;
    this.clear();
    if (folder === undefined) return;
    this.on = folder;
    const list = notes(), paths = new Set(list.map(n => n.path));
    this.world.classList.add('has-folder');
    this.world.querySelectorAll('.kgm-free').forEach(e => e.classList.toggle('is-folder', paths.has(e.getAttribute('data-note')!)));
    this.world.querySelectorAll('.kgm-sector').forEach(e => e.classList.toggle('is-folder', e.getAttribute('data-sector') === folder));
    if (!this.names(list)) this.list(folder, list, at);
  }
  /** Where the lit notes are on the screen */
  private spots() {
    const r = this.root.getBoundingClientRect(), out = new Map<string, { x: number; y: number }>();
    this.world.querySelectorAll('.kgm-free.is-folder').forEach(e => { const b = e.getBoundingClientRect(); out.set(e.getAttribute('data-note')!, { x: b.left + b.width / 2 - r.left, y: b.top + b.height / 2 - r.top }); });
    return out;
  }
  /** A name beside every note. Returns false, and shows nothing, when they do not all fit. */
  private names(list: Array<{ path: string; title: string }>): boolean {
    if (!list.length || list.length > 60) return false;
    const spots = this.spots(), b = this.bounds(), x0 = b.left + 4, x1 = this.root.clientWidth - b.right - 4, y0 = 60, y1 = this.root.clientHeight - 8, r = this.root.getBoundingClientRect();
    const taken = [...spots.values()].map(p => ({ l: p.x - 6, r: p.x + 6, t: p.y - 5, b: p.y + 5 }));
    this.world.querySelectorAll('.kgm-sector.is-folder').forEach(e => { const q = e.getBoundingClientRect(); taken.push({ l: q.left - r.left, r: q.right - r.left, t: q.top - r.top, b: q.bottom - r.top }); });
    const mid = x0 + (x1 - x0) / 2;
    for (const n of list) {
      const p = spots.get(n.path);
      if (!p || p.x < x0 || p.x > x1 || p.y < y0 || p.y > y1) { this.pills(); return false; }
      const e = this.root.createDiv({ cls: 'kgn-pill', text: cut(n.title, 44) }), w = e.offsetWidth, h = e.offsetHeight;
      const sides = [p.x + 12, p.x - 12 - w];
      const box = (p.x > mid ? sides.reverse() : sides).map(l => ({ l, r: l + w, t: p.y - h / 2, b: p.y + h / 2 })).find(q => q.l >= x0 && q.r <= x1 && !taken.some(o => q.l < o.r && q.r > o.l && q.t < o.b && q.b > o.t));
      this.shown.push(e);
      if (!box) { this.pills(); return false; }
      taken.push(box);
      e.style.left = box.l + 'px'; e.style.top = box.t + 'px';
    }
    return true;
  }
  private shown: HTMLElement[] = [];
  /** Takes the names away */
  private pills() { this.shown.forEach(e => e.remove()); this.shown = []; }
  /** One list with all names, next to the notes and not over them */
  private list(folder: string, list: Array<{ path: string; title: string }>, at: { x: number; y: number }) {
    const c = this.card, H = this.root.clientHeight - 140, b = this.bounds(), W = this.root.clientWidth - b.left - b.right - 24;
    c.empty();
    c.removeClass('is-hidden');
    c.createEl('strong', { text: `${folderName(folder)}: ${plural(list.length)}` });
    c.createDiv({ cls: 'kgm-tip-more', text: 'Drag the name to move them all' });
    // As many columns as fit. Names are cut at the width of a column.
    const rows = Math.max(4, Math.floor((H - 50) / 20)), cols = Math.max(1, Math.min(Math.floor(W / 210), Math.ceil(list.length / Math.min(rows, 14)))), room = rows * cols;
    const box = c.createDiv({ cls: 'kgn-names' });
    box.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 200px))`;
    const sorted = list.slice().sort((x, y) => x.title.localeCompare(y.title, undefined, { numeric: true }));
    (sorted.length > room ? sorted.slice(0, room - 1) : sorted).forEach(n => box.createDiv({ text: n.title }));
    if (sorted.length > room) box.createDiv({ cls: 'kgm-tip-more', text: `and ${sorted.length - room + 1} more, in the list on the left` });
    const w = c.offsetWidth, h = c.offsetHeight, x0 = b.left + 8, x1 = this.root.clientWidth - b.right - w - 8;
    const lit = [...this.spots().values()].filter(p => p.x > b.left && p.x < this.root.clientWidth - b.right && p.y > 56 && p.y < this.root.clientHeight).map(p => p.x);
    const right = Math.max(at.x, ...lit) + 24, left = Math.min(at.x, ...lit) - w - 24, x = right <= x1 ? right : left >= x0 ? left : at.x < (x0 + x1) / 2 ? x1 : x0;
    c.style.left = Math.max(x0, Math.min(x1, x)) + 'px';
    c.style.top = Math.max(64, Math.min(this.root.clientHeight - h - 12, at.y - h / 2)) + 'px';
  }
  /** While dragging, the notes stay lit and only the card goes */
  hideCard() { this.card.addClass('is-hidden'); this.pills(); }
  clear() {
    if (this.on === undefined) return;
    this.on = undefined;
    this.pills();
    this.card.addClass('is-hidden');
    this.world.classList.remove('has-folder');
    this.world.querySelectorAll('.is-folder').forEach(e => e.classList.remove('is-folder'));
  }
}
