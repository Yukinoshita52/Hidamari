const { Plugin, editorInfoField } = require('obsidian');
const { blockDrag } = require('./editor/block-drag');
const { registerCursorHistory } = require('./editor/cursor-history');
const { todoExtension } = require('./editor/todo');
const { quoteExtension } = require('./editor/quote');
const { mixedSpacing } = require('./editor/mixed-spacing');

module.exports = class Hidamari extends Plugin {
  onload() {
    const isMarkdown = state => state.field(editorInfoField, false)?.file?.extension === 'md';
    this.registerEditorExtension([
      todoExtension(isMarkdown),
      quoteExtension(isMarkdown),
      mixedSpacing(isMarkdown),
      blockDrag(this.app.metadataCache, isMarkdown)
    ]);
    registerCursorHistory(this);
  }
};
