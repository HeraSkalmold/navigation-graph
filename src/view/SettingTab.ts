import { App, Notice, PluginSettingTab, Setting } from 'obsidian';
import type NavigationGraphPlugin from '../main';
import type { FolderKind } from '../main';
import { findUses, renameBack, renameProperty } from '../actions/renameProperty';
import type { RenameLog } from '../settings';
import { ask, choose, plural } from './dialogs';

export class MapSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: NavigationGraphPlugin) { super(app, plugin); }

  display() {
    const { containerEl: el, plugin } = this, s = plugin.settings;
    el.empty();
    const list = (names: string[], none: string, heading: string, desc: string, show: (n: string) => void) => {
      const top = new Setting(el).setName(heading).setDesc(names.length ? desc : `${desc} ${none}`);
      names.forEach(n => { new Setting(el).setName(n).setClass('kgs-item').addButton(b => b.setButtonText('Show again').onClick(() => { show(n); this.display(); })); });
      return top;
    };

    new Setting(el).setName('Folders').setHeading();
    const folder = (kind: FolderKind, name: string, desc: string) => {
      const row = new Setting(el).setName(name).setDesc(desc);
      row.addText(t => {
        t.setValue(plugin.folder(kind));
        const done = async () => {
          if (t.getValue().trim() === plugin.folder(kind)) return;
          const wrong = await plugin.moveFolder(kind, t.getValue());
          if (wrong) new Notice(wrong, 8000);
          this.display();
        };
        t.inputEl.addEventListener('blur', () => { void done(); });
        t.inputEl.addEventListener('keydown', e => { if (e.key === 'Enter') t.inputEl.blur(); });
      });
    };
    folder('domains', 'Domains', 'One note per domain: its colour, icon, order and sub-domains. If you change the folder, its notes move along.');
    folder('types', 'Note types', 'One note per note type, such as book or person.');
    folder('links', 'Link types', 'One note per link type, such as "Built on".');
    new Setting(el).setName('Create folders and starting notes')
      .setDesc('Makes the three folders above if they are missing. An empty note types folder gets 6 starting types (Method, Person, Workshop, Project, Topic, Book). An empty link types folder gets 5 (Authored by, Informs, Relates to, Built on, Example of). Notes that exist are never changed.')
      .addButton(b => { b.setButtonText('Create'); if (!s.created) b.setCta(); b.onClick(async () => { const n = await plugin.createFolders(); new Notice(n ? `Folders are ready, with ${plural(n, 'new note')}` : 'Folders are ready. Nothing new was needed.'); this.display(); }); });

    new Setting(el).setName('Properties and tag').setHeading();
    new Setting(el).setName('Domain property').setDesc(`Notes name their domains in the property "${s.domainProp}". Renaming changes it in your notes, bases and Dataview queries.`)
      .addButton(b => b.setButtonText('Rename').onClick(() => { void this.rename(); }));
    if (s.renaming) new Setting(el).setName('Renaming was interrupted').setDesc(`Some notes may still have "${s.renaming.from}". The maps read both names.`)
      .addButton(b => b.setButtonText('Finish').setCta().onClick(() => { void this.run(s.renaming!.from, s.renaming!.to); }));
    const log = s.renamed;
    if (log && !s.renaming) new Setting(el).setName(`Renamed "${log.from}" to "${log.to}"`).setDesc(`In ${plural(log.notes.length)}, and in ${plural(log.texts.length, 'base or query note', 'bases and query notes')}.`)
      .addButton(b => b.setButtonText('Change back').onClick(() => { void this.undo(); }));
    new Setting(el).setName('Archive tag').setDesc('Archiving a note on the map adds this tag to it.')
      .addText(t => {
        t.setValue(s.archiveTag);
        t.inputEl.addEventListener('blur', () => {
          const v = t.getValue().trim().replace(/^#/, '');
          if (v === s.archiveTag) return;
          if (!v || /\s/.test(v)) { new Notice('A tag cannot be empty or have spaces.'); t.setValue(s.archiveTag); return; }
          s.archiveTag = v; void plugin.saveSettings(); plugin.redraw();
        });
      });

    new Setting(el).setName('Hidden on the maps').setHeading();
    list(s.hiddenDomains, 'None now.', 'Domains', 'Right-click a domain to hide it with its notes.', n => plugin.hide('domain', n, false));
    list(s.hiddenTypes, 'None now.', 'Note types', 'Right-click a note type to hide it with its notes.', n => plugin.hide('type', n, false));
    list(plugin.areaMap.exclude, 'None now.', 'Folders', 'Notes in these folders are never on the maps, for example templates. Right-click a folder in the list to hide it, or add one here.', n => plugin.hide('folder', n, false))
      .addButton(b => b.setButtonText('Add').onClick(async () => {
        const n = (await ask(this.app, 'Folder to hide', ''))?.replace(/^\/+|\/+$/g, '');
        if (!n) return;
        if (!this.app.vault.getFolderByPath(n)) { new Notice(`There is no folder ${n}`); return; }
        plugin.hide('folder', n, true); this.display();
      }));

    new Setting(el).setName('Saved views').setHeading();
    new Setting(el).setDesc(s.views.length ? 'A view remembers what is hidden, archived notes, "Show all" and links.' : 'None yet. Use "Views" at the top of a map to save how it looks now.');
    s.views.forEach(v => { new Setting(el).setName(v.name).setClass('kgs-item')
      .setDesc([v.hiddenDomains.length ? `Without ${v.hiddenDomains.join(', ')}` : '', v.hiddenTypes.length ? `Without ${v.hiddenTypes.join(', ')}` : ''].filter(Boolean).join('. '))
      .addButton(b => b.setButtonText('Show').onClick(() => { plugin.showView(v); this.display(); }))
      .addExtraButton(b => b.setIcon('pencil').setTooltip('Rename').onClick(() => { void ask(this.app, 'Name for this view', v.name).then(n => { if (n) { v.name = n; void plugin.saveSettings(); this.display(); } }); }))
      .addExtraButton(b => b.setIcon('trash-2').setTooltip('Delete').onClick(() => { s.views = s.views.filter(x => x !== v); void plugin.saveSettings(); this.display(); })); });
  }

  private async rename() {
    const s = this.plugin.settings, from = s.domainProp, to = await ask(this.app, `New name for "${from}"`, from === 'Area' ? 'Domain' : from);
    if (!to || to === from) return;
    if (/[:#[\]{},"']/.test(to) || to.toLowerCase() === s.typeProp.toLowerCase()) { new Notice('Choose a name without : # [ ] { } , or quotes, and not the one for note types.'); return; }
    await this.run(from, to);
  }
  private async run(from: string, to: string) {
    const { plugin } = this, s = plugin.settings;
    if (plugin.working) return;
    const found = await findUses(plugin, from), queries = [...found.blocks, ...found.bases];
    const text = `This changes the property name in ${plural(found.notes.length)}` + (queries.length ? `, and in the queries of ${plural(queries.length, 'file')}: ${queries.map(f => f.basename).join(', ')}` : '') + '. Values stay as they are. It can take a few minutes on a synced drive. You can change it back here in the settings.';
    if (!(await choose(this.app, `Rename "${from}" to "${to}"?`, text, [['Rename', 'go']]))) return;
    plugin.working = true;
    const before = s.renaming && s.renamed?.from === from ? s.renamed : null;
    s.renaming = { from, to };
    plugin.setDomainProp(to, from);
    await plugin.saveSettings();
    try {
      // Kept up to date on the way, so it can still be changed back when Obsidian is closed halfway.
      const keep = (l: RenameLog) => { s.renamed = before ? { ...l, notes: [...new Set([...before.notes, ...l.notes])], texts: [...before.texts, ...l.texts] } : l; };
      const { log, skipped } = await renameProperty(plugin, found, from, to, l => { keep(l); void plugin.saveSettings(); });
      keep(log);
      s.renaming = null;
      new Notice(`"${from}" is now "${to}" in ${plural(log.notes.length)} and ${plural(log.texts.length, 'base or query note', 'bases and query notes')}.` + (skipped.length ? ` Not changed: ${skipped.slice(0, 5).join(', ')}${skipped.length > 5 ? ` and ${skipped.length - 5} more` : ''}. They may have both names.` : ''), 12000);
    } finally { plugin.working = false; await plugin.saveSettings(); plugin.redraw(); this.display(); }
  }
  private async undo() {
    const { plugin } = this, s = plugin.settings, log = s.renamed;
    if (!log || plugin.working || !(await choose(this.app, `Change "${log.to}" back to "${log.from}"?`, `This changes ${plural(log.notes.length + log.texts.length, 'file')}.`, [['Change back', 'go']]))) return;
    plugin.working = true;
    try {
      const left = await renameBack(plugin, log);
      plugin.setDomainProp(log.from, log.to); s.renamed = null;
      new Notice(`The property is "${log.from}" again.` + (left.length ? ` Not changed back: ${left.slice(0, 5).join(', ')}` : ''), 10000);
    } finally { plugin.working = false; await plugin.saveSettings(); plugin.redraw(); this.display(); }
  }
}
