const test = require('node:test');
const assert = require('node:assert/strict');
const { saveRecord, listRecords } = require('../src/atlas/records');

const a = 'Hidamari/Media/夜 景.heic';
const b = 'Hidamari/Media/山.mov';
const now = new Date(2026, 5, 12, 8, 30, 15);
const input = { kind: 'comment', text: '山顶\r\n夜色', paths: [b, a, b], now };

function fixture() {
  const files = new Map([[a, { path: a }], [b, { path: b }]]);
  const vault = {
    getFileByPath: path => files.get(path),
    getAbstractFileByPath: path => files.get(path),
    getFolderByPath: path => files.get(path),
    createFolder: async path => files.set(path, { path, children: [] }),
    create: async (path, body) => {
      assert.ok(!files.has(path));
      const file = { path, body, extension: 'md' };
      files.set(path, file);
      files.get(path.slice(0, path.lastIndexOf('/'))).children.push(file);
      return file;
    },
    cachedRead: async file => {
      assert.ok(file.body);
      return file.body;
    }
  };
  const metadataCache = {
    getFileCache: file => file.meta,
    getFirstLinkpathDest: (link, source) => {
      assert.ok(files.has(source));
      return files.get('Hidamari/Media/' + link);
    }
  };
  const fileManager = {
    generateMarkdownLink: file => '![[' + file.path.split('/').pop() + ']]'
  };
  return { vault, metadataCache, fileManager, files };
}

test('多选感想只写一篇，保留顺序，索引就绪前也能读取，同秒追加不覆盖', async () => {
  const app = fixture();
  const file = await saveRecord(app, input);
  assert.equal(file.path, 'Hidamari/Comments/2026-06-12 083015.md');
  assert.equal(file.body, '---\nhidamari: comment\ncreatedAt: "' + now.toISOString() +
    '"\n---\n\n1. [[山.mov]]\n2. [[夜 景.heic]]\n\n山顶\n夜色\n');
  assert.deepEqual(await listRecords(app), [
    { file, kind: 'comment', text: '山顶\n夜色', paths: [b, a], createdAt: now.getTime() }
  ]);
  const next = await saveRecord(app, { ...input, text: '又来一次' });
  assert.equal(next.path, 'Hidamari/Comments/2026-06-12 083015 (2).md');
  assert.equal((await listRecords(app)).length, 2);
});

test('路线按原文顺序读取重命名后的媒体，正文可编辑，跳过无关笔记', async () => {
  const app = fixture();
  const file = await saveRecord(app, { ...input, kind: 'route' });
  assert.ok(file.path.startsWith('Hidamari/Routes/'));
  const dest = 'Hidamari/Media/新名.mov';
  app.files.delete(b);
  app.files.set(dest, { path: dest });
  file.body = file.body.replace('山.mov', '新名.mov').replace('山顶\n夜色', '改名\n\n[[参考]]').replace(/\n/g, '\r\n');
  file.meta = {
    frontmatter: { hidamari: 'route', createdAt: now.toISOString() },
    links: ['参考', '夜 景.heic', '新名.mov'].map(link => ({ original: '[[' + link + ']]', link }))
  };
  app.vault.getFolderByPath('Hidamari/Routes').children.push({ extension: 'md' });
  assert.deepEqual(await listRecords(app), [
    { file, kind: 'route', text: '改名\n\n[[参考]]', paths: [dest, a], createdAt: now.getTime() }
  ]);
  app.files.delete(a);
  const partial = (await listRecords(app))[0];
  assert.deepEqual(partial.paths, [dest]);
  assert.equal(partial.incomplete, true);
});

test('拒绝空内容、缺失附件和去重后不足两项的路线，写入失败传给调用方', async () => {
  const app = fixture();
  for (const bad of [{ text: ' \n' }, { paths: [] }, { paths: [a, '不存在.jpg'] },
    { kind: 'route', paths: [b, b] }, { kind: 'other' }]) {
    await assert.rejects(saveRecord(app, { ...input, ...bad }));
  }
  assert.equal(app.files.size, 2);
  app.vault.create = async () => { throw Error('Disk full'); };
  await assert.rejects(saveRecord(app, input), /Disk full/);
  assert.deepEqual(await listRecords(app), []);
});

test('单篇感想损坏时其他记录可读，拒绝引用库外媒体', async () => {
  const app = fixture();
  app.files.set('other.jpg', { path: 'other.jpg' });
  await assert.rejects(saveRecord(app, { ...input, paths: ['other.jpg'] }));
  const bad = await saveRecord(app, input);
  const good = await saveRecord(app, input);
  bad.body = null;
  let failures = 0;
  assert.deepEqual((await listRecords(app, () => failures++)).map(r => r.file), [good]);
  assert.equal(failures, 1);
});
