# Hidamari

[简体中文](README.zh-CN.md)

Hidamari is an offline Markdown editing plugin for Obsidian. It helps you create tasks and quotes, space Chinese and English text, rearrange blocks, and return to earlier cursor positions across notes.

**Upgrading from 0.1.x?** Version 0.2.0 removed GitHub sign-in and note sync. Hidamari no longer uploads or downloads notes. Upgrading leaves your local notes and existing GitHub snapshots in place. If you used sync, check each device for edits you still need.

## Install or update

1. Download `main.js` and `manifest.json` from the [latest release](https://github.com/Yukinoshita52/Hidamari/releases/latest). Hidamari requires Obsidian 1.7.2 or later.
2. Place both files in `.obsidian/plugins/yuki-workbench/` inside your vault. The plugin ID is unchanged, so you can replace the two files in an existing installation.
3. Enable **Hidamari** under **Settings → Community plugins**. If it is already enabled, turn it off and back on to load the update.

## Edit a Markdown note

- **Create a task.** At the start of a line, type `[]`, `【】`, `- []` or `-【】` and press Space. Hidamari inserts `- [ ] `. To start a task below a paragraph, leave a space after the paragraph and use the same shortcut.
- **Start a quote.** Type `>` or `》` at the start of a line and press Space. Press Backspace immediately after a quote or task marker and its trailing space to remove the marker while keeping the text.
- **Space Chinese and English text.** As you type, Hidamari adds spaces between Chinese characters and English letters. For example, `现在AI发展` becomes `现在 AI 发展`. Pasted text stays unchanged.
- **Move a block.** Drag the handle to the left of a paragraph, list item or heading. Fold a heading first to move the whole section. Dragging an expanded heading moves only the heading line.
- **Return to an earlier edit.** In the command palette, use `光标后退` (back) or `光标前进` (forward) to navigate across notes. On macOS, the default shortcuts are `⌘⌥←` and `⌘⌥→`.

## Build locally

Run these commands in the project directory with Node.js 22 or later.

```sh
npm ci
npm test
npm run build
```

The build produces `dist/main.js` and `dist/manifest.json`. Install them together using the steps above.

## License

[MIT](LICENSE)
