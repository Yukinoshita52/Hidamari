const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runInNewContext } = require('node:vm');
const { readFileSync } = require('node:fs');

function load(platform = { isIosApp: true, isPhone: true }) {
  const mod = {};
  class ItemView {
    constructor(leaf) {
      this.leaf = leaf;
      this.contentEl = { classList: { add() {} }, empty() {}, createDiv() { return {}; } };
    }
  }
  runInNewContext(readFileSync('src/diary/phone.js', 'utf8'), {
    module: mod, require: () => ({ Platform: platform, ItemView })
  });
  return mod.exports;
}

test('首页仅在 iPhone 默认启用，支持设备级关闭', () => {
  for (const platform of [{}, { isPhone: true }, { isIosApp: true, isPhone: false }]) {
    assert.equal(load(platform).enabled({}), false);
  }
  assert.ok(load().enabled({}));
  assert.equal(load().enabled({ loadLocalStorage: () => ({ enabled: false }) }), false);
});

test('自动打开只增加一个日记标签，切回原笔记和关闭快捷入口不影响笔记', async () => {
  const root = {}, leaves = [], handlers = {};
  let creator, launch, session, shortcut, preference;
  const workspace = {
    containerEl: {}, rootSplit: root,
    onLayoutReady(fn) { launch = fn; },
    on(key, fn) { handlers[key] = fn; },
    getLeavesOfType: type => leaves.filter(l => l.view.getViewType() === type),
    getLeaf(mode) {
      assert.equal(mode, 'tab');
      const leaf = { getRoot: () => root, view: { getViewType: () => 'empty' },
        async setViewState() { this.view = creator(this); await this.view.onOpen(); } };
      leaves.push(leaf);
      return leaf;
    },
    setActiveLeaf(leaf) { this.activeLeaf = leaf; handlers['active-leaf-change'](); },
    iterateRootLeaves(fn) { leaves.forEach(fn); },
    async revealLeaf() {}
  };
  const original = { getRoot: () => root, view: { getViewType: () => 'markdown' } };
  workspace.activeLeaf = original;
  leaves.push(original);
  const plugin = {
    app: { workspace, loadLocalStorage: () => preference, saveLocalStorage: (k, v) => { preference = v; } },
    registerView(type, fn) { creator = fn; }, registerEvent() {}, register() {}, registerDomEvent() {}
  };
  const show = load().registerPhone(plugin, true, host => { session = host; return true; }, () => {
    shortcut = { classList: { add() {} } };
    return shortcut;
  });
  launch();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(workspace.activeLeaf.view.getViewType(), 'hidamari-journal');
  await session.notes();
  assert.equal(workspace.activeLeaf, original);
  assert.equal(shortcut.hidden, false);
  await Promise.all([show(), show()]);
  assert.equal(leaves.length, 2);
  plugin.phonePreference(false);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(workspace.activeLeaf, original);
  assert.ok(shortcut.hidden);
  assert.equal(preference.enabled, false);
});

test('回看只列日记目录中按日记格式命名的文件，按日期倒序', () => {
  const files = ['日记/2025-01-09 000000.md', '日记/普通笔记.md', '其他/2025-11-01 120000.md',
    '日记/2026-01-09 234500 (2).md'].map(path => ({ path, basename: path.slice(3, -3) }));
  const list = load().entries({ getMarkdownFiles: () => files });
  assert.deepEqual(list, [files[3], files[0]]);
});

test('回看识别原件与兼容预览，保留独立图片和正文', async () => {
  const { readEntry, describe } = load();
  const file = { path: '日记/2026-12-26 144330.md', basename: '2026-12-26 144330' };
  const lines = ['![[a-preview.jpg]]','[[a.heic|原片]]','![[b-preview.jpg]]','[[c.heic|原片]]'];
  const front = '---\ndate: 2026-12-26\n---';
  const body = front + '\n' + lines.join('\n') + '\n\n在河边\n[[普通笔记]]';
  const meta = { frontmatterPosition: { end: { offset: front.length } }, frontmatter: { mood: '平静' },
    links: lines.map(original => ({ original, link: original.match(/\[\[([^|\]]+)/)[1],
      position: { start: { offset: body.indexOf(original) } } })) };
  const result = await readEntry({ vault: { cachedRead: async () => body },
    metadataCache: { getFileCache: () => meta, getFirstLinkpathDest: path => ({ path }) } }, file);
  assert.equal(result.media.length, 3);
  assert.equal(result.media[0].original, 'a.heic');
  assert.equal(result.media[0].preview, 'a-preview.jpg');
  assert.equal(result.media[1].original, 'b-preview.jpg');
  assert.equal(result.text, '在河边\n[[普通笔记]]');
  assert.equal(result.time, '14:43:30');
  assert.equal(describe({extension:'heic',stat:{size:5709280}}),'HEIC · 5.71 MB');
});

test('部分附件尚未同步时不阻断后续图片和正文', async () => {
  const { readEntry } = load();
  const lines = ['![[a-preview.jpg]]', '[[a.heic|原片]]', '![[b-preview.jpg]]', '[[b.heic|原片]]', '![[c.png]]'];
  const raw = lines.join('\n') + '\n正文';
  const links = lines.map(original => ({ original, link: original.match(/\[\[([^|\]]+)/)[1],
    position: { start: { offset: raw.indexOf(original) } } }));
  const app = { vault: { cachedRead: () => raw }, metadataCache: {
    getFileCache: () => ({ links }), getFirstLinkpathDest: path =>
      ['a-preview.jpg', 'b.heic'].includes(path) ? null : { path }
  } };
  const record = await readEntry(app, { path: '日记/2026-12-26 144330.md', basename: '2026-12-26 144330' });
  assert.equal(record.media.length, 3);
  assert.equal(record.media[0].original, 'a.heic');
  assert.equal(record.media[1].original, 'b.heic');
  assert.equal(record.media[1].preview, 'b-preview.jpg');
  assert.equal(record.media[2].original, 'c.png');
  assert.equal(record.text, '正文');
});
