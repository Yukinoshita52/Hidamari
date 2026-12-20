const { EditorView } = require('@codemirror/view');

class CursorHistory {
  constructor() {
    this.entries = [];
    this.index = -1;
  }

  record(path, line, ch, jump = false) {
    const current = this.entries[this.index];
    if (current?.path === path) {
      if (current.line === line && current.ch === ch) return;
      if (!jump) {
        current.line = line;
        current.ch = ch;
        return;
      }
    }
    this.entries.splice(this.index + 1);
    this.entries.push({ path, line, ch });
    if (this.entries.length > 100) this.entries.shift();
    this.index = this.entries.length - 1;
  }

  changePath(oldPath, newPath) {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const entry = this.entries[i];
      if (entry.path !== oldPath && !entry.path.startsWith(oldPath + '/')) continue;
      if (newPath) entry.path = newPath + entry.path.slice(oldPath.length);
      else {
        this.entries.splice(i, 1);
        if (i <= this.index) this.index--;
      }
    }
  }
}

function registerCursorHistory(plugin, enabled = true) {
  const { MarkdownView, Platform, Notice, editorInfoField } = require('obsidian');
  const { workspace, vault } = plugin.app;
  const history = new CursorHistory();
  let restoring = false, disposed = false;
  let pending = Promise.resolve();
  plugin.register(() => { disposed = true; });

  function activeEditor() {
    const view = workspace.getActiveViewOfType(MarkdownView);
    if (view?.getMode() === 'source' && view.file?.extension === 'md') return view;
  }

  function capture() {
    if (!enabled || restoring || disposed) return;
    const view = activeEditor();
    if (view) {
      const { line, ch } = view.editor.getCursor();
      history.record(view.file.path, line, ch);
    }
  }

  plugin.registerEditorExtension(EditorView.updateListener.of(update => {
    if (!enabled || restoring || disposed || (!update.selectionSet && !update.docChanged)) return;
    const view = activeEditor();
    const info = update.state.field(editorInfoField, false);
    if (!view || info?.file !== view.file || info.editor !== view.editor) return;
    const { doc, selection } = update.state;
    const head = selection.main.head;
    const line = doc.lineAt(head);
    const from = update.startState;
    const previous = from.doc.lineAt(from.selection.main.head);
    const pointer = update.transactions.some(tr => tr.isUserEvent('select.pointer'));
    const jump = !update.docChanged && (pointer || Math.abs(line.number - previous.number) >= 10);
    const path = view.file.path;
    if (jump) history.record(path, previous.number - 1, from.selection.main.head - previous.from);
    history.record(path, line.number - 1, head - line.from, jump);
  }));
  workspace.onLayoutReady(capture);
  plugin.registerEvent(workspace.on('active-leaf-change', capture));
  plugin.registerEvent(workspace.on('file-open', capture));
  plugin.registerEvent(vault.on('rename', (file, oldPath) => history.changePath(oldPath, file.path)));
  plugin.registerEvent(vault.on('delete', file => history.changePath(file.path)));

  async function navigate(direction) {
    if (!enabled || disposed) return;
    capture();
    const view = activeEditor();
    const index = !view && direction < 0 ? history.index : history.index + direction;
    const target = history.entries[index];
    if (!target) return;
    restoring = true;
    try {
      let leaf = view?.leaf;
      if (view?.file.path !== target.path) {
        leaf = workspace.getLeavesOfType('markdown').find(candidate =>
          candidate.getViewState().state?.file === target.path);
        if (!leaf) leaf = workspace.getLeaf(workspace.activeLeaf?.getViewState().pinned ? 'tab' : false);
        if (leaf.view.file?.path !== target.path || leaf.view.getMode?.() !== 'source') {
          if (!vault.getFileByPath(target.path)) return;
          await leaf.setViewState({ ...leaf.getViewState(), type: 'markdown',
            state: { file: target.path, mode: 'source' }, active: true });
        }
        if (!enabled || disposed) return;
        workspace.setActiveLeaf(leaf, { focus: true });
      }
      if (!enabled || disposed || leaf.view.file?.path !== target.path) return;
      const editor = leaf.view.editor;
      const line = Math.min(target.line, editor.lastLine());
      const pos = { line, ch: Math.min(target.ch, editor.getLine(line).length) };
      editor.focus();
      editor.setCursor(pos);
      editor.scrollIntoView({ from: pos, to: pos });
      history.index = history.entries.indexOf(target);
    } finally {
      restoring = false;
    }
  }

  for (const [id, name, direction, key] of [
    ['cursor-back', '光标后退', -1, 'ArrowLeft'],
    ['cursor-forward', '光标前进', 1, 'ArrowRight']
  ]) plugin.addCommand({
    id, name,
    hotkeys: Platform.isMacOS ? [{ modifiers: ['Mod', 'Alt'], key }] : [],
    checkCallback: checking => {
      if (!enabled || disposed) return false;
      if (checking) return true;
      pending = pending.then(() => navigate(direction)).catch(error => {
        new Notice('光标跳转失败：' + error.message);
      });
      return true;
    }
  });
  return value => {
    enabled = value;
    history.entries.length = 0;
    history.index = -1;
    if (enabled) capture();
  };
}

module.exports = { CursorHistory, registerCursorHistory };
