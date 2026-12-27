# Hidamari

[简体中文](README.zh-CN.md) · [产品理念 · 只管生活，慢慢回忆](PHILOSOPHY.md)

Hidamari is an offline Markdown editing plugin for Obsidian. It helps you create tasks and quotes, space Chinese and English text, rearrange blocks, and return to earlier cursor positions across notes.

**Upgrading from 0.1.x?** Version 0.2.0 removed GitHub sign-in and note sync. Hidamari no longer uploads or downloads notes. Upgrading leaves your local notes and existing GitHub snapshots in place. If you used sync, check each device for edits you still need.

## Install or update

Search for [Hidamari](https://community.obsidian.md/plugins/yuki-workbench) in **Settings → Community plugins → Browse**, install it and enable it. Check for updates in Community plugins. Hidamari requires Obsidian 1.7.2 or later.

## Edit a Markdown note

In **Settings → Hidamari**, turn tasks, quotes, spacing, dragging and cursor history on or off independently. All five start enabled. Changes apply immediately. Turning off cursor history clears its entries.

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

Use `dist/main.js` and `dist/manifest.json` in an isolated test vault. Maintainers can follow the [release guide](RELEASE.md) to publish and request a Community review.

## License

[MIT](LICENSE)
