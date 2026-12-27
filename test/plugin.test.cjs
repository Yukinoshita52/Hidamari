const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runInNewContext } = require('node:vm');
const { buildSync } = require('esbuild');
const { EditorState, StateField } = require('@codemirror/state');

test('编辑设置独立生效、持久化且不启动网络任务', async () => {
  const modules = ['obsidian', '@codemirror/state', '@codemirror/view', '@codemirror/language'];
  const { outputFiles } = buildSync({
    entryPoints: ['src/main.js'], bundle: true, format: 'cjs', platform: 'browser',
    target: 'es2020', external: modules, write: false
  });
  const code = outputFiles[0].text;
  assert.doesNotMatch(code, /api\.github\.com|yuki-workbench-v[12]|\bfetch\s*\(|\bsetInterval\s*\(/i);
  assert.equal((code.match(/requestUrl\s*\(/g) || []).length, 1);
  assert.ok(code.includes('https://tile.openstreetmap.org/'));
  let network = 0;

  const commands = [], extensions = [], cleanup = [], tabs = [];
  let saved = null, refreshes = 0, fail = false;
  const classes = new Set();
  const ownerDocument = { querySelectorAll: () => [], body: { classList: {
    add: (...names) => names.forEach(name => classes.add(name)),
    remove: (...names) => names.forEach(name => classes.delete(name))
  } } };
  class Plugin {
    registerMarkdownPostProcessor(fn) { this.post = fn; }
    app = {
      workspace: { containerEl: { ownerDocument }, iterateAllLeaves() {}, updateOptions() { refreshes++; }, onLayoutReady() {}, on() {} },
      vault: { on() {} },
      metadataCache: { on() {} }
    };
    addSettingTab(t) { tabs.push(t); }
    async loadData() { return saved; }
    async saveData(data) { if (fail) throw Error('disk'); saved = structuredClone(data); }
    register(fn) { cleanup.push(fn); }
    registerEvent() {}
    registerDomEvent() {}
    registerEditorExtension(extension) { extensions.push(extension); }
    registerView(type) { assert.equal(type, 'hidamari-home'); }
    registerObsidianProtocolHandler(id) { assert.equal(id, 'hidamari'); }
    addRibbonIcon(icon, name, open) { this.openDiary = open; }
    addCommand(command) { commands.push(command); }
  }
  const editorInfoField = StateField.define({ create: () => null, update: value => value });
  const entry = { exports: {} };
  runInNewContext(code, {
    module: entry, clearTimeout, setTimeout,
    require(id) {
      assert.ok(modules.includes(id));
      return id === 'obsidian' ? { Plugin, ItemView: class {}, PluginSettingTab: class {}, Notice: class {}, requestUrl() { network++; }, editorInfoField, Platform: { isMacOS: true } } : require(id);
    }
  });
  const plugin = new entry.exports();
  await plugin.onload();
  assert.deepEqual(commands.map(c => c.id).sort(), ['atlas', 'cursor-back', 'cursor-forward', 'home', 'insert-original', 'write-diary']);
  assert.equal(network, 0);
  assert.equal(typeof plugin.synchronize, 'undefined');

  for (const [extension, expected] of [['md', '- [ ] '], ['txt', '[] ']]) {
    const info = editorInfoField.init(() => ({ file: { extension } }));
    const state = EditorState.create({ doc: '[]', extensions: [info, extensions] });
    const tr = state.update({ changes: { from: 2, insert: ' ' }, selection: { anchor: 3 }, userEvent: 'input.type' });
    assert.equal(tr.state.doc.toString(), expected);
  }
  assert.equal(tabs.length, 1);
  const rows = tabs[0].getSettingDefinitions();
  assert.equal(rows.length, 13);
  assert.deepEqual([...classes], ['hidamari-gap-1', 'hidamari-reading', 'hidamari-width-50', 'hidamari-constrain']);
  const toggles = [], dropdowns = [];
  for (const row of rows) row.render({ addToggle(fn) {
    const toggle = {
      setValue(value) { this.value = value; return this; },
      setDisabled() { return this; },
      onChange(change) { this.change = change; return this; }
    };
    fn(toggle); toggles.push(toggle);
  }, addDropdown(fn) {
    const dropdown = {
      choices: [], addOption(key) { this.choices.push(key); },
      setValue(value) { this.value = value; return this; },
      setDisabled() {}, onChange(change) { this.change = change; return this; }
    };
    fn(dropdown); dropdowns.push(dropdown);
  } });
  assert.deepEqual(dropdowns.map(d => d.value), ['0.5', '50']);
  assert.deepEqual(dropdowns[1].choices, ['33', '50', '75', '100']);
  assert.ok(toggles.every(t => t.value));
  const typeSpace = doc => {
    const info = editorInfoField.init(() => ({ file: { extension: 'md' } }));
    const state = EditorState.create({ doc, selection: { anchor: doc.length }, extensions: [info, extensions] });
    return state.update({ changes: { from: doc.length, insert: ' ' }, selection: { anchor: doc.length + 1 }, userEvent: 'input.type' }).state.doc.toString();
  };
  await toggles[0].change(false);
  assert.equal(typeSpace('[]'), '[] ');
  assert.equal(typeSpace('》'), '> ');
  await toggles[1].change(false);
  assert.equal(typeSpace('》'), '》 ');
  await toggles[0].change(true);
  assert.equal(typeSpace('[]'), '- [ ] ');
  assert.equal(typeSpace('》'), '》 ');
  assert.equal(refreshes, 3);
  await dropdowns[0].change('0.75');
  await dropdowns[1].change('33');
  assert.ok(classes.has('hidamari-gap-2'));
  assert.ok(classes.has('hidamari-width-33'));
  await Promise.all(toggles.slice(2).map(t => t.change(false)));
  assert.equal(commands[0].checkCallback(true), false);
  assert.deepEqual(saved.editor, { todo: true, quote: false, spacing: false, drag: false, history: false,
    smoothScroll: false, paragraphs: false, gap: '0.75', reading: false, images: false, width: '33', handles: false, constrain: false });
  assert.equal(classes.size, 0);
  fail = true;
  await toggles[0].change(false);
  assert.equal(typeSpace('[]'), '- [ ] ');
  assert.equal(toggles[0].value, true);
  for (const fn of cleanup) fn();
  const other = new entry.exports();
  await other.onload();
  assert.deepEqual({ ...other.preferences }, saved.editor);
});
