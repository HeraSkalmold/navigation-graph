// Shared by both maps: the Views menu, and the card that is shown before the folders exist.
import { Menu, setIcon } from 'obsidian';
import type NavigationGraphPlugin from '../main';
import { ask } from './dialogs';

/** Obsidian has no public way to open a plugin's settings, so this quietly does nothing where it is missing. */
export function openSettings(plugin: NavigationGraphPlugin) {
  const s = (plugin.app as unknown as { setting?: { open?(): void; openTabById?(id: string): void } }).setting;
  s?.open?.(); s?.openTabById?.(plugin.manifest.id);
}
/** Saved views, and what is hidden now */
export function viewsMenu(plugin: NavigationGraphPlugin, e: MouseEvent) {
  const m = new Menu(), s = plugin.settings, add = (title: string, icon: string, fn: () => unknown) => m.addItem(i => i.setTitle(title).setIcon(icon).onClick(() => { void fn(); }));
  if (s.views.length) {
    m.addItem(i => i.setTitle('Saved views').setIsLabel(true));
    s.views.forEach(v => add(v.name, 'eye', () => plugin.showView(v)));
    m.addSeparator();
  }
  add('Save this view', 'plus', async () => { const n = await ask(plugin.app, 'Name for this view', ''); if (n) plugin.saveView(n); });
  const hidden = [...s.hiddenDomains.map(n => ['domain', n] as const), ...s.hiddenTypes.map(n => ['type', n] as const)];
  if (hidden.length) {
    m.addSeparator();
    m.addItem(i => i.setTitle('Hidden').setIsLabel(true));
    hidden.forEach(([kind, n]) => add(`Show ${n}`, 'eye-off', () => plugin.hide(kind, n, false)));
    if (hidden.length > 1) add('Show all of them', 'eye', () => { s.hiddenDomains = []; s.hiddenTypes = []; void plugin.saveSettings(); plugin.redraw(); });
  }
  m.addSeparator();
  add('Settings', 'settings', () => openSettings(plugin));
  m.showAtMouseEvent(e);
}
export function viewsButton(tools: HTMLElement, plugin: NavigationGraphPlugin): () => void {
  const b = tools.createEl('button', { cls: 'kg-btn kgm-btn', attr: { 'aria-label': 'Saved views, and what is hidden' } });
  setIcon(b.createSpan(), 'layers');
  b.createSpan({ cls: 'kgm-btn-text', text: 'Views' });
  const n = b.createSpan({ cls: 'kgm-n' });
  b.addEventListener('click', e => viewsMenu(plugin, e));
  return () => { const c = plugin.settings.hiddenDomains.length + plugin.settings.hiddenTypes.length; n.setText(c ? `${c} hidden` : ''); n.toggleClass('is-hidden', !c); };
}
/** Before the first use. Nothing is written until the button is pressed. */
export function startCard(root: HTMLElement, plugin: NavigationGraphPlugin): () => void {
  const back = root.createDiv({ cls: 'kgs-back' }), box = back.createDiv({ cls: 'kgs-card' });
  box.createEl('h3', { text: 'Set up your maps' });
  box.createEl('p', { text: 'The maps keep your domains, note types and link types as notes in your vault, so nothing is locked in here. They need three folders:' });
  const list = box.createEl('ul');
  box.createEl('p', { text: 'Two folders get starting notes that you can rename or delete: 6 note types and 5 link types. Your own notes do not change until you sort them.' });
  const row = box.createDiv({ cls: 'kgs-row' });
  row.createEl('button', { cls: 'mod-cta', text: 'Create folders and starting notes' }).addEventListener('click', () => { void plugin.createFolders(); });
  row.createEl('button', { text: 'Choose other folders' }).addEventListener('click', () => openSettings(plugin));
  return () => {
    back.toggleClass('is-hidden', plugin.settings.created);
    list.empty();
    (['domains', 'types', 'links'] as const).forEach(k => list.createEl('li', { text: plugin.folder(k) }));
  };
}
