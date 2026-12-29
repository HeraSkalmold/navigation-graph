import { Menu, Notice, setIcon } from 'obsidian';
import type NavigationGraphPlugin from '../main';
import { ArchiveView } from '../data/archiveTag';
import { Edit } from '../data/AreaWriter';

/** The two buttons at the top of both maps. Returns a function that shows which one is on. */
export function archiveButtons(tools: HTMLElement, plugin: NavigationGraphPlugin): () => void {
  const make = (view: ArchiveView, icon: string, text: string, label: string) => {
    const b = tools.createEl('button', { cls: 'kg-btn kgm-btn', attr: { 'aria-label': label } });
    setIcon(b.createSpan(), icon);
    b.createSpan({ cls: 'kgm-btn-text', text });
    b.addEventListener('click', () => plugin.setArchiveView(view));
    return () => { const on = plugin.areaMap.archiveView === view; b.toggleClass('kg-btn-active', on); b.setAttribute('aria-pressed', String(on)); };
  };
  const all = [make('hide', 'archive', 'Hide archived', 'Leave out archived notes'), make('only', 'archive-restore', 'Only archived', 'Show only archived notes')];
  const show = () => all.forEach(f => f());
  show();
  return show;
}

/** "Archive" and "Take out of archive" for the notes that were right-clicked */
export function archiveMenu(menu: Menu, plugin: NavigationGraphPlugin, paths: string[], apply: (label: string, edits: Edit[]) => Promise<void>, name: (paths: string[]) => string, confirm: (n: number) => Promise<boolean>) {
  const add = plugin.archive.add(paths), old = paths.filter(p => plugin.archive.is(p));
  const count = (n: number) => (paths.length > 1 ? ` ${n} ${n === 1 ? 'note' : 'notes'}` : '');
  if (add.length) menu.addItem(i => i.setTitle(`Archive${count(add.length)}`).setIcon('archive').onClick(async () => {
    if (add.length <= 20 || await confirm(add.length)) await apply(`Archived ${name(add.map(e => e.path))}`, add);
  }));
  if (old.length) menu.addItem(i => i.setTitle(`Take${count(old.length)} out of archive`).setIcon('archive-restore').onClick(async () => {
    const text = old.filter(p => plugin.archive.inText(p));
    const edits = old.filter(p => !text.includes(p)).map(path => ({ path, add: [], remove: plugin.archive.names() }));
    if (edits.length) await apply(`Took ${name(edits.map(e => e.path))} out of the archive`, edits);
    if (text.length) new Notice(`${text.length === 1 ? 'One note has' : `${text.length} notes have`} the archive tag in the text itself. Remove it there: ${text.slice(0, 3).map(p => p.slice(p.lastIndexOf('/') + 1).replace(/\.md$/, '')).join(', ')}`, 10000);
  }));
}
