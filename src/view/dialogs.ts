// Small questions, and the words used in them
import { App, Modal } from 'obsidian';

export const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
export const plural = (n: number, w = 'note', many = w + 's') => `${n} ${n === 1 ? w : many}`;

class ChoiceModal extends Modal {
  private result: string | null = null;
  constructor(app: App, private heading: string, private body: string, private options: Array<[string, string]>, private names: string[], private done: (v: string | null) => void) { super(app); }
  onOpen() {
    this.titleEl.setText(this.heading);
    if (this.body) this.contentEl.createEl('p', { text: this.body });
    if (this.names.length) { const l = this.contentEl.createEl('ul', { cls: 'kgn-list' }); this.names.forEach(n => l.createEl('li', { text: n })); }
    const row = this.contentEl.createDiv({ cls: 'kgm-choices' });
    this.options.forEach(([label, v], i) => {
      const b = row.createEl('button', { text: label, cls: i ? '' : 'mod-cta' });
      b.addEventListener('click', () => { this.result = v; this.close(); });
    });
    row.createEl('button', { text: 'Cancel' }).addEventListener('click', () => this.close());
  }
  onClose() { this.contentEl.empty(); this.done(this.result); }
}
class NameModal extends Modal {
  private result: string | null = null;
  constructor(app: App, private heading: string, private value: string, private options: string[] | null, private done: (v: string | null) => void) { super(app); }
  onOpen() {
    this.titleEl.setText(this.heading);
    const form = this.contentEl.createEl('form', { cls: 'kgm-form' });
    let get: () => string;
    if (this.options) {
      const s = form.createEl('select', { cls: 'dropdown', attr: { 'aria-label': this.heading } });
      this.options.forEach(o => s.createEl('option', { text: o, value: o }));
      get = () => s.value;
    } else {
      const i = form.createEl('input', { type: 'text', value: this.value, attr: { 'aria-label': this.heading } });
      window.setTimeout(() => { i.focus(); i.select(); }, 0);
      get = () => i.value;
    }
    form.createEl('button', { text: 'OK', cls: 'mod-cta', type: 'submit' });
    form.addEventListener('submit', e => { e.preventDefault(); this.result = get().trim() || null; this.close(); });
  }
  onClose() { this.contentEl.empty(); this.done(this.result); }
}
export const choose = (app: App, h: string, b: string, o: Array<[string, string]>, names: string[] = []) => new Promise<string | null>(r => new ChoiceModal(app, h, b, o, names, r).open());
export const ask = (app: App, h: string, v: string) => new Promise<string | null>(r => new NameModal(app, h, v, null, r).open());
export const pick = (app: App, h: string, o: string[]) => new Promise<string | null>(r => new NameModal(app, h, '', o, r).open());
