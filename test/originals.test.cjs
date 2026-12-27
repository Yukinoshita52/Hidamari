const { test } = require('node:test');
const assert = require('node:assert/strict');
const { identify, filename, liveStill, importPhoto } = require('../src/editor/originals');

const heic = Uint8Array.from([0, 0, 0, 16, ...Buffer.from('ftypheic'), 0, 0, 0, 0, 18, 253]).buffer;
const jpeg = Uint8Array.from([255, 216, 255, 225, 3, 4, 255, 217]).buffer;
const mov = Uint8Array.from([0, 0, 0, 16, ...Buffer.from('ftypqt  '), 0, 0, 0, 0]).buffer;
const file = (name, data) => ({ name, size: data.byteLength, arrayBuffer: async () => data.slice(0) });

function archive(data) {
  const bytes = new Uint8Array(30 + data.byteLength);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x04034b50, true);
  view.setUint32(18, data.byteLength, true);
  view.setUint32(22, data.byteLength, true);
  bytes.set(new Uint8Array(data), 30);
  return bytes.buffer;
}

function fixture() {
  const saved = new Map();
  const app = {
    fileManager: {
      async getAvailablePathForAttachment(name, source) {
        assert.equal(source, '日记.md');
        return '附件/' + (saved.has('附件/' + name) ? '2-' : '') + name;
      },
      generateMarkdownLink: (target, source, alias, label) => '[[' + target.path + (label ? '|' + label : '') + ']]'
    },
    vault: {
      async createBinary(path, data) {
        assert.equal(saved.has(path), false);
        saved.set(path, data.slice(0));
        return { path, basename: path.split('/').pop().split('.')[0] };
      },
      async readBinary(target) { return saved.get(target.path).slice(0); }
    }
  };
  const run = (input, preview = async () => jpeg, valid = () => true) =>
    importPhoto(app, '日记.md', input, preview, valid, true);
  return { app, run, saved };
}

test('相册按文件头验证 HEIC，拒绝伪装的扩展名', async () => {
  const { run, saved } = fixture();
  for (const bytes of [mov, new ArrayBuffer(2)]) {
    assert.equal((await run(file('a.HEIC', bytes))).error, 'format');
  }
  assert.equal(saved.size, 0);
  assert.equal(identify('a.jpeg', heic), 'heic');
  assert.doesNotMatch(filename('../a/b[#].heic', 'heic'), /[\/#[\]]/);
});

test('保存原片并回读校验，预览分开生成，重名不覆盖', async () => {
  const { saved, run } = fixture();
  const item = file('IMG_1100.HEIC', heic);
  const first = await run(item);
  assert.equal(first.markdown, '![[附件/IMG_1100-preview.jpg]]\n[[附件/IMG_1100.heic|原片]]');
  assert.deepEqual(saved.get('附件/IMG_1100.heic'), heic);
  assert.deepEqual(saved.get('附件/IMG_1100-preview.jpg'), jpeg);
  assert.match((await run(item)).markdown, /2-IMG_1100.heic/);
  assert.equal(saved.size, 4);
});

test('文件模式原样保留 JPEG、MOV 与实况包，静态预览不改变包', async () => {
  const { saved, run } = fixture();
  const live = archive(heic);
  for (const [name, bytes] of [['a.jpeg', jpeg], ['a.mov', mov], ['a.livp', live]]) {
    const result = await run(file(name, bytes), async still => {
      assert.deepEqual(still, new Uint8Array(heic));
      return jpeg;
    });
    assert.ok(result.markdown.includes(name));
    assert.deepEqual(saved.get('附件/' + name), bytes);
  }
  assert.equal(liveStill(live.slice(0, 35)), null);
  const compressed = archive(heic);
  new DataView(compressed).setUint16(8, 8, true);
  assert.equal(liveStill(compressed), null);
});

test('解码失败仍可链接原件，校验失败不插入', async () => {
  const { app, run, saved } = fixture();
  const image = file('a.heic', heic);
  const result = await run(image, async () => { throw Error('unsupported'); });
  assert.equal(result.markdown, '[[附件/a.heic|原片]]');
  assert.equal(result.noPreview, true);
  assert.equal(saved.size, 1);
  app.vault.readBinary = async () => new ArrayBuffer(heic.byteLength);
  await assert.rejects(run(image), /content mismatch/);
});

test('文件过大、笔记已切换或取消时不创建附件', async () => {
  const { saved, run } = fixture();
  assert.equal((await run({ size: 128 * 1024 * 1024 + 1 })).error, 'size');
  assert.equal((await run(file('a.heic', heic), null, () => false)).error, 'changed');
  assert.equal(saved.size, 0);
});

test('分配附件路径期间取消，不再创建原件或预览', async () => {
  for (const cancelAt of [1, 2]) {
    const { app, saved, run } = fixture();
    let step = 0;
    app.fileManager.getAvailablePathForAttachment = async name => {
      step++;
      return name;
    };
    const result = await run(file('照片.heic', heic), async () => jpeg, () => step < cancelAt);
    assert.equal(result.error, 'changed');
    assert.equal(saved.size, cancelAt - 1);
  }
});

test('相册直接保留 PNG 截图，按真实文件头识别，写入后字节一致', async () => {
  const png = Uint8Array.from([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82]).buffer;
  const { run, saved } = fixture();
  assert.equal(identify('无后缀', png), 'png');
  assert.equal(identify('错误.jpeg', png), 'png');
  const result = await run(file('截图.PNG', png), () => assert.fail('PNG 不应重新编码'));
  assert.equal(result.original, '附件/截图.png');
  assert.equal(result.markdown, '![[附件/截图.png]]');
  assert.deepEqual(saved.get(result.original), png);
  assert.equal(saved.size, 1);
  assert.equal((await run(file('错名.png', jpeg))).original, '附件/错名.jpeg');
});

test('图库直接写入 JPEG，文件名缺失或错误时仍按文件头识别，保留字节', async () => {
  const { run, saved } = fixture();
  for (const name of ['图.JPG', '相机.HEIC', '无后缀']) {
    const result = await run(file(name, jpeg), () => assert.fail('JPEG 不应重新编码'));
    assert.match(result.original, /\.jpe?g$/);
    assert.deepEqual(saved.get(result.original), jpeg);
    assert.equal(result.markdown, '![[' + result.original + ']]');
  }
});

test('日记媒体只用英文目录和文件名，原始字节和同名文件均保留', async () => {
  const { app, saved } = fixture();
  const folders = new Set();
  Object.assign(app.vault, {
    getFolderByPath: path => folders.has(path), createFolder: async path => folders.add(path),
    getAbstractFileByPath: path => saved.has(path)
  });
  const add = (name, data) => importPhoto(app, 'Hidamari/Entries/test.md', file(name, data), async () => jpeg, () => true, true, true);
  const still = await add('河边.HEIC', heic);
  assert.match(still.original, /^Hidamari\/Media\/Photo-\d+\.heic$/);
  assert.equal(still.preview, still.original.replace('.heic', '-preview.jpg'));
  assert.deepEqual(saved.get(still.original), heic);
  assert.deepEqual(saved.get(still.preview), jpeg);
  assert.match((await add('夕方.mov', mov)).original, /^Hidamari\/Media\/Video-\d+\.mov$/);
  assert.equal((await add('a.jpg', jpeg)).original, 'Hidamari/Media/a.jpg');
  assert.equal((await add('a.jpg', jpeg)).original, 'Hidamari/Media/a 1.jpg');
});
