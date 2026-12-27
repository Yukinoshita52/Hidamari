const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runInNewContext } = require('node:vm');
const { readFileSync } = require('node:fs');

function load(platform = { isIosApp: true, isPhone: true }) {
  const mod = {};
  class Modal {
    constructor(app) {
      this.app = app;
      this.modalEl = { classList: { add() {} }, dataset: {} };
      this.containerEl = { classList: { add() {} }, ownerDocument: { defaultView: {} } };
      this.contentEl = { querySelector() {}, classList: { add() {} }, empty() {}, createDiv: () => ({}) };
    }
    setTitle() {}
    open() { this.app.openCount++; this.onOpen(); }
    close() { this.onClose(); }
  }
  runInNewContext(readFileSync('src/diary/phone.js', 'utf8'), {
    module: mod, require: id => {
      if (id === 'obsidian') return { Platform: platform, Modal };
      if (id === './entry') return require('../src/diary/entry');
      if (id === './feed') return { styles: [['sun']], readStyle: () => 0, renderFeed: () => ({ loaded: Promise.resolve() }) };
      throw Error(id);
    }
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

test('手机独立首页可关闭且保留原笔记，不再向笔记挂载浮动开关', async () => {
  const original = { view: { getViewType: () => 'markdown' } };
  let launch, session, preference;
  const workspace = {
    containerEl: {}, activeLeaf: original,
    onLayoutReady(fn) { launch = fn; }, on() {}
  };
  const plugin = {
    app: { workspace, openCount: 0, metadataCache: { on() {} }, vault: { on() {}, getMarkdownFiles: () => [] },
      loadLocalStorage: () => preference, saveLocalStorage: (key, v) => { preference = v; } },
    registerEvent() {}, register() {}, registerDomEvent() {}, addRibbonIcon() {}, addCommand() {}, registerObsidianProtocolHandler() {}
  };
  const show = load().registerPhone(plugin, true, host => {
    session = host;
    host.focus = () => {};
    return true;
  }, () => assert.fail('Unexpected workspace button'));
  launch();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(plugin.app.openCount, 1);
  assert.equal(workspace.activeLeaf, original);
  await show();
  assert.ok(session);
  session.close();
  plugin.phonePreference(false);
  launch();
  assert.equal(plugin.app.openCount, 1);
  assert.equal(workspace.activeLeaf, original);
  assert.equal(preference.enabled, false);
});

test('本地风格只接受三种已知选择，未知值恢复日光纸笺', () => {
  const mod = {};
  runInNewContext(readFileSync('src/diary/feed.js', 'utf8'), {
    module: mod, require: () => ({})
  });
  const { readStyle, styles } = mod.exports;
  assert.equal(styles.length, 3);
  for (const [i, [name]] of styles.entries()) {
    assert.equal(readStyle({ loadLocalStorage: () => name }), i);
  }
  assert.equal(readStyle({ loadLocalStorage: () => 'unknown' }), 0);
});

test('回看只列日记目录中按日记格式命名的文件，按日期倒序', () => {
  const files = ['Hidamari/Entries/2025-01-09 000000.md', 'Hidamari/Entries/普通笔记.md', '其他/2025-11-01 120000.md',
    'Hidamari/Entries/2026-01-09 234500 (2).md'].map(path => ({ path, basename: path.split('/').pop().slice(0, -3) }));
  const list = load().entries({ getMarkdownFiles: () => files });
  assert.deepEqual(list, [files[3], files[0]]);
});

test('回看识别原件与兼容预览，保留独立图片和正文', async () => {
  const { readEntry, describe } = load();
  const file = { path: 'Hidamari/Entries/2026-12-26 144330.md', basename: '2026-12-26 144330' };
  const lines = ['![[elsewhere.png]]', '![[Hidamari/Media/a-preview.jpg]]','[[Hidamari/Media/a.heic|原片]]','![[Hidamari/Media/b-preview.jpg]]','[[Hidamari/Media/c.heic|原片]]'];
  const front = '---\ndate: 2026-12-26\n---';
  const body = front + '\n' + lines.join('\n') + '\n\n在河边\n[[普通笔记]]';
  const meta = { frontmatterPosition: { end: { offset: front.length } }, frontmatter: { mood: '平静' },
    links: lines.map(original => ({ original, link: original.match(/\[\[([^|\]]+)/)[1],
      position: { start: { offset: body.indexOf(original) } } })) };
  const result = await readEntry({ vault: { cachedRead: async () => body },
    metadataCache: { getFileCache: () => meta, getFirstLinkpathDest: path => ({ path }) } }, file);
  assert.equal(result.media.length, 3);
  assert.equal(result.media[0].original, 'Hidamari/Media/a.heic');
  assert.equal(result.media[0].preview, 'Hidamari/Media/a-preview.jpg');
  assert.equal(result.media[1].original, 'Hidamari/Media/b-preview.jpg');
  assert.equal(result.text, '在河边\n[[普通笔记]]');
  assert.equal(result.time, '14:43:30');
  assert.equal(describe({extension:'heic',stat:{size:5709280}}),'HEIC · 5.71 MB');
});

test('部分附件尚未同步时不阻断后续图片和正文', async () => {
  const { readEntry } = load();
  const lines = ['![[elsewhere.png]]', '![[Hidamari/Media/a-preview.jpg]]', '[[Hidamari/Media/a.heic|原片]]', '![[Hidamari/Media/b-preview.jpg]]', '[[Hidamari/Media/b.heic|原片]]', '![[Hidamari/Media/c.png]]'];
  const raw = lines.join('\n') + '\n正文';
  const links = lines.map(original => ({ original, link: original.match(/\[\[([^|\]]+)/)[1],
    position: { start: { offset: raw.indexOf(original) } } }));
  const app = { vault: { cachedRead: () => raw }, metadataCache: {
    getFileCache: () => ({ links }), getFirstLinkpathDest: path =>
      ['Hidamari/Media/a-preview.jpg', 'Hidamari/Media/b.heic'].includes(path) ? null : { path }
  } };
  const record = await readEntry(app, { path: 'Hidamari/Entries/2026-12-26 144330.md', basename: '2026-12-26 144330' });
  assert.equal(record.media.length, 3);
  assert.equal(record.media[0].original, 'Hidamari/Media/a.heic');
  assert.equal(record.media[1].original, 'Hidamari/Media/b.heic');
  assert.equal(record.media[1].preview, 'Hidamari/Media/b-preview.jpg');
  assert.equal(record.media[2].original, 'Hidamari/Media/c.png');
  assert.equal(record.text, '正文');
});

test('无日记时仍能直接记录，翻页返回能加载第 13 篇记录', async () => {
  const mod = {};
  runInNewContext(readFileSync('src/diary/feed.js', 'utf8'), {
    module: mod, require: () => ({ setIcon() {}, shore() {}, companion() {} })
  });
  const clicks = new Map();
  const node = {
    isConnected: true, parentElement: {}, classList: { add() {} }, setAttribute() {},
    createDiv: () => node, createEl: () => node, createSpan: () => node
  };
  let mode;
  const args = { root: node, files: [], style: 0, zh: true, date: '2026-12-27',
    button(parent, icon, label, click) { clicks.set(label, click); return node; },
    write: target => { mode = target; }, readEntry: async () => ({ media: [] }) };
  const empty = mod.exports.renderFeed(args);
  await empty.loaded.then(() => {});
  clicks.get('写日记')();
  assert.equal(mode, 'text');
  clicks.get('添加照片或视频')();
  assert.equal(mode, 'photo');
  const files = Array.from({ length: 14 }, (_,i) => ({ basename: '2026-12-27 1234' + (20+i) }));
  await mod.exports.renderFeed({ ...args, files }).loaded;
  assert.equal(clicks.has(files[12].basename), false);
  await mod.exports.renderFeed({ ...args, files, limit: 24 }).loaded;
  assert.equal(clicks.has(files[12].basename), true);
});
