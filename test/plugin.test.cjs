const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runInNewContext } = require('node:vm');
const { buildSync } = require('esbuild');
const { EditorState, StateField } = require('@codemirror/state');

test('插件只注册编辑扩展和光标命令，不读取同步配置或启动网络任务', async () => {
  const modules = ['obsidian', '@codemirror/state', '@codemirror/view', '@codemirror/language'];
  const { outputFiles } = buildSync({
    entryPoints: ['src/main.js'], bundle: true, format: 'cjs', platform: 'browser',
    target: 'es2020', external: modules, write: false
  });
  const code = outputFiles[0].text;
  assert.doesNotMatch(code, /github\.com|yuki-workbench-v[12]|requestUrl|\bfetch\s*\(|\bsetInterval\s*\(/i);

  const commands = [], extensions = [], cleanup = [];
  class Plugin {
    app = {
      workspace: { onLayoutReady() {}, on() {} },
      vault: { on() {} },
      metadataCache: {}
    };
    register(fn) { cleanup.push(fn); }
    registerEvent() {}
    registerEditorExtension(extension) { extensions.push(extension); }
    addCommand(command) { commands.push(command.id); }
  }
  const editorInfoField = StateField.define({ create: () => null, update: value => value });
  const entry = { exports: {} };
  runInNewContext(code, {
    module: entry,
    require(id) {
      assert.ok(modules.includes(id));
      return id === 'obsidian' ? { Plugin, editorInfoField, Platform: { isMacOS: true } } : require(id);
    }
  });
  const plugin = new entry.exports();
  await plugin.onload();
  assert.deepEqual(commands.sort(), ['cursor-back', 'cursor-forward']);
  assert.equal(typeof plugin.synchronize, 'undefined');

  for (const [extension, expected] of [['md', '- [ ] '], ['txt', '[] ']]) {
    const info = editorInfoField.init(() => ({ file: { extension } }));
    const state = EditorState.create({ doc: '[]', extensions: [info, extensions] });
    const tr = state.update({ changes: { from: 2, insert: ' ' }, selection: { anchor: 3 }, userEvent: 'input.type' });
    assert.equal(tr.state.doc.toString(), expected);
  }
  for (const fn of cleanup) fn();
});
