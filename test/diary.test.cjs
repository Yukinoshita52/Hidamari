const { test } = require('node:test');
const assert = require('node:assert/strict');
const { newEntry, entryPath, saveEntry, loadDraft, keepDraft } = require('../src/diary/entry');

function fixture() {
  const notes = new Map();
  const assets = new Set(['Hidamari/Media/a.heic', 'Hidamari/Media/a-preview.jpg', 'Hidamari/Media/b.png', 'Hidamari/Media/c.mp4', 'Hidamari/Media/d.mov', 'Hidamari/Media/e.livp']);
  let storage;
  const app = {
    vault: {
      getAbstractFileByPath: path => notes.has(path),
      createFolder: async path => notes.set(path, null),
      getFileByPath: path => assets.has(path) ? { path } : null,
      create: async (path, text) => {
        assert.ok(!notes.has(path));
        notes.set(path, text);
        return { path, text };
      }
    },
    fileManager: {
      generateMarkdownLink: (f, source, subpath, label) => '[[' + f.path.split('/').pop() + (label ? '|' + label : '') + ']]'
    },
    loadLocalStorage: () => structuredClone(storage),
    saveLocalStorage: (key, value) => { storage = structuredClone(value); }
  };
  return { app, notes, assets, entry: newEntry(new Date(2026, 0, 2, 0, 5, 9)) };
}

test('空白页不建文件，使用本地日期，同秒保存也不覆盖', async () => {
  const { app, notes, entry } = fixture();
  assert.equal(entryPath(entry), 'Hidamari/Entries/2026-01-02 000509.md');
  entry.text = '  ';
  await assert.rejects(saveEntry(app, entry, true));
  assert.equal(notes.size, 0);
  entry.text = '冬日散步\n\n  保留缩进';
  const first = await saveEntry(app, entry, true);
  entry.text = '今天的第二次记录';
  const next = await saveEntry(app, entry, true);
  assert.notEqual(next.path, first.path);
  assert.ok(notes.get(first.path).endsWith('冬日散步\n\n  保留缩进\n'));
  assert.match(next.text, /今天的第二次记录/);
});

test('只存照片、实况包、视频或心情均可完成记录', async () => {
  const { app, entry } = fixture();
  for (const original of ['Hidamari/Media/b.png', 'Hidamari/Media/c.mp4', 'Hidamari/Media/d.mov']) {
    entry.media = [{ original }];
    const { text } = await saveEntry(app, entry, true);
    assert.ok(text.endsWith('![[' + original.split('/').pop() + ']]\n'));
    assert.doesNotMatch(text, /mood/);
  }
  entry.media = [{ original: 'Hidamari/Media/e.livp' }];
  assert.match((await saveEntry(app, entry, true)).text, /\[\[e.livp\|原片\]\]/);
  entry.media = [];
  entry.mood = '平静';
  assert.match((await saveEntry(app, entry, true)).text, /mood: "平静"/);
});

test('草稿保留日期、心情、文字和媒体顺序，丢失预览时仍可回到原片', async () => {
  const { app, entry, assets } = fixture();
  entry.date = '2025-12-25';
  entry.mood = '期待';
  entry.text = '慢慢回忆';
  entry.media = [{ original: 'Hidamari/Media/a.heic', preview: 'Hidamari/Media/a-preview.jpg' }, { original: 'Hidamari/Media/b.png' }];
  assert.ok(keepDraft(app, entry));
  const restored = loadDraft(app, new Date());
  assert.deepEqual(restored, entry);
  const first = await saveEntry(app, restored, true);
  assert.ok(first.text.includes('![[a-preview.jpg]]\n[[a.heic|原片]]\n\n![[b.png]]\n\n慢慢回忆'));
  assets.delete('Hidamari/Media/a-preview.jpg');
  const next = await saveEntry(app, restored, true);
  assert.ok(next.text.includes('[[a.heic|原片]]'));
  assert.ok(!next.text.includes('preview'));
  keepDraft(app, null);
  assert.equal(loadDraft(app, new Date()).text, '');
});

test('原件丢失或写入失败时草稿仍可恢复，不保存残缺的笔记', async () => {
  const { app, entry, notes } = fixture();
  entry.media = [{ original: 'missing.jpg' }];
  keepDraft(app, entry);
  await assert.rejects(saveEntry(app, entry, true), /Missing attachment/);
  assert.deepEqual(loadDraft(app, new Date()), entry);
  entry.media = [{ original: 'Hidamari/Media/b.png' }];
  keepDraft(app, entry);
  app.vault.create = async () => { throw Error('full'); };
  await assert.rejects(saveEntry(app, entry, true), /full/);
  assert.deepEqual(loadDraft(app, new Date()), entry);
  assert.equal([...notes.keys()].filter(n => n.endsWith('.md')).length, 0);
});

test('旧版宿主没有本地草稿接口时不宣称持久化，异常路径不允许写入', () => {
  const { app, entry } = fixture();
  assert.equal(keepDraft({}, entry), false);
  entry.date = '../outside';
  app.saveLocalStorage('', entry);
  assert.throws(() => loadDraft(app, new Date()), /Invalid date/);
});
