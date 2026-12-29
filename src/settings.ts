// What the settings screen holds. The maps' own state (order, colours, undo) lives in AreaMapData and TypeMapData.
import type { ArchiveView } from './data/archiveTag';

/** A look at the maps that can be called back */
export interface SavedView {
  name: string; hiddenDomains: string[]; hiddenTypes: string[]; archiveView: ArchiveView;
  domainsAll: boolean; domainsLinks: boolean; typesAll: boolean; typesLinks: boolean; hideUnlinked: boolean; hiddenLinks: string[];
}
/** What a renamed property was, so it can be changed back */
export interface RenameLog { from: string; to: string; notes: string[]; texts: Array<{ path: string; before: string; after: string }> }
export interface Settings {
  /** The property that holds a note's domains, and the one for its type */
  domainProp: string; typeProp: string;
  archiveTag: string;
  /** The folders and starting notes were made. Until then the plugin writes nothing by itself. */
  created: boolean;
  hiddenDomains: string[]; hiddenTypes: string[];
  views: SavedView[];
  /** Set while a property is being renamed. If that was interrupted, both names are read. */
  renaming: { from: string; to: string } | null;
  renamed: RenameLog | null;
}
export const DEFAULTS: Settings = { domainProp: 'Domain', typeProp: 'Note type', archiveTag: 'archive', created: false, hiddenDomains: [], hiddenTypes: [], views: [], renaming: null, renamed: null };
export const FOLDERS = { domains: 'Maps/Domains', types: 'Maps/Note types', links: 'Maps/Link types' };
