![Navigation Graph: your vault in the center, with its domains in a ring around it](images/01-domain-map.jpg)

# Navigation Graph

Create domains, assign note types, and link your notes with different link types, all by drag and drop. Navigate your vault visually on a clean graph.

- **It stays where it is.** Nothing floats or rearranges itself. You learn your vault the way you learn a city.
- **You sort on the map.** Drag a note, a selection or a whole folder to where it belongs.
- **Domains, note types and links are saved in your own notes,** as ordinary properties. If you stop using the plugin, your work is still there.

## Try it in a tutorial vault

Want to play with it before you use it on your own notes? [Download the tutorial vault](https://github.com/HeraSkalmold/navigation-graph/raw/main/tutorial/Navigation-Graph-tutorial-vault.zip). It has the plugin inside, 13 short lessons, and example notes to sort and link.

1. Unzip the file.
2. In Obsidian, choose **Open folder as vault** and pick the unzipped folder.
3. Choose **Trust author and enable plugins**, and follow the note **Start here**.

## The views

### Domain map
What your notes are about. The vault is in the center, your domains are around it, and lines show how they are connected. Click a line to see the notes behind it. You can create, remove or hide domains.

![A line between Cooking and Garden is selected, and a panel lists the notes that connect them](images/02-line-between-domains.jpg)

### Notes you have not sorted yet
They wait outside the ring, grouped by folder. Point at a folder to see what is in it, and drag it to a domain when you are ready. You can also find these notes in the panel on the left.

![Seven unsorted notes outside the ring, with their names](images/03-notes-to-sort.jpg)

### Show all
Every note at once, each in the slice of its own domain.

![The domain map with every note visible](images/04-show-all.jpg)

### Inside a domain
Click a domain to see its sub-domains, folders and notes, with the links between them.

- **To sort a note,** drag it onto another sub-domain. Hold Shift to move it there instead of adding it. Drag it onto a folder to move the file.
- **To select several notes,** hold Ctrl (Cmd on a Mac) and click them.
- **To add a new note,** right-click a folder or a sub-domain.

The panel on the right holds your link types. Hide the ones you do not need.

![The Garden domain with its sub-domains, folders, notes and links](images/05-inside-a-domain.jpg)

### Linking notes
You can create your own link types on both the domain map and the note types map. Select a link type on the right, then drag one note onto another to connect them with that type. The links show up in all views, and you can hide them when you do not need them.

### The links of one note
Click any note to see what it is connected to, and how. To add a link, find a note in the panel on the left and drag it onto the selected one.

![A note in the center, with linked notes and the kind of link under each name](images/06-links-of-a-note.jpg)

### Note types map
The same vault by what your notes are: books, people, projects, or your own types. It also shows the links between notes, and it has a compact and an expanded view.

![Notes arranged around their note types](images/07-note-types-map.jpg)

### Inside a note type
For example, all your projects, grouped by the domains you created on the domain map.

![All notes of the type Project, grouped by domain](images/08-inside-a-type.jpg)

### One domain by note type
Everything in one domain, sorted into methods, people, books and so on.

![The Photography domain, grouped by note type](images/09-domain-by-type.jpg)

### Connections of a domain
One domain with the notes outside it that it is linked to, one or two steps away.

![The Photography domain with linked notes from other domains](images/10-connections.jpg)

## Install

In Obsidian, open Settings → Community plugins → Browse, search for Navigation Graph, and press Install and then Enable. It works on desktop: phones and tablets are not supported yet.

## How it is saved

```yaml
Domain:
  - Garden
Note type: Book
Link Built on:
  - "[[Other note]]"
```

## Start

Open a map from the ribbon. The first time, a card shows which three folders the plugin needs. Nothing is written until you press the button. Two folders then get starting notes: 6 note types and 5 link types. Rename or delete them as you like.

Each domain, note type and link type is a note in one of those folders. Its properties hold the color, icon and order. You can edit the note or the map.

## Use

| Do this | Result |
|---|---|
| Drag a note, selection or folder onto a circle | Gives it that domain or type |
| Click a note | Shows its links. "Open note" at the top opens it |
| Drag a note onto a note | Links them, with the link type chosen on the right |
| Point at a folder's name outside the ring | Shows the notes in it |
| Drag a note, selection or folder onto a folder | Moves the files, after a question |
| Right-click a folder, domain, note type or the background | New note there, with its domain and type filled in |
| Click an eye on the right | Hides or shows one kind of link |
| Click a domain inside a note type | Opens the domain in a new tab |
| Right-click anything | Everything else: rename, merge, color, icon, archive, hide |
| Show all | Every note, instead of a few per circle |
| Views | Save how the maps look now, and show again what is hidden |
| Esc | One step back |

## Settings

Folders, the name of the domain property (renaming changes it in notes, bases and Dataview queries, and can be changed back), the archive tag, everything that is hidden, and saved views.

## What it changes in your vault

Only the properties for domain, note type, links and `tags`, and the notes in its three folders. It creates or moves your own notes only when you ask for that and confirm it. Renaming the domain property also changes bases and queries that use it. It uses no network.

## Development

`npm install`, `npm run build`, `npm run test:areas`.

Files without Obsidian imports, which a website can reuse: `src/data/areaModel.ts`, `typeModel.ts`, `linkModel.ts`, `archiveTag.ts`, `renameText.ts` and `src/engine/*`.

## License and credit

Made by [Frida Skalmold](https://github.com/HeraSkalmold). Navigation Graph is free, and it should stay free.

- **You may** use it for anything, also at work, and change and share the code.
- **You must** include the [LICENSE](LICENSE) and [NOTICE](NOTICE) files, which name her as the author, in every copy, and say which files you changed.
- **You may not** sell it, or a product or service that is mostly this plugin.

If you build on it, please also credit Frida Skalmold in your README, with a link to this repository.

The code is source-available under the Apache License 2.0 with the Commons Clause. The exact terms are in [LICENSE](LICENSE).
