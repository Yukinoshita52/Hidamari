const test = require('node:test');
const assert = require('node:assert/strict');
const { scan, filter, collect } = require('../src/atlas/library');

function fixture() {
  const file = path => {
    const name = path.split('/').pop();
    return { path, name, basename: name.slice(0, name.lastIndexOf('.')), stat: { size: 4, mtime: 0 } };
  };
  const files = ['Hidamari/Media/a-preview.jpg', 'Hidamari/Media/a.heic', 'other.png', 'Hidamari/Media/a.mov'].map(file);
  const note = file('Hidamari/Entries/2026-01-31 235959.md');
  const vault = {
    getFolderByPath: name => {
      assert.equal(name, 'Hidamari/Entries');
      return { children: [note, file('Hidamari/Entries/other.md'), file('日记/2026-01-30 000000.md')] };
    },
    readBinary: async f => {
      assert.ok([files[1],files[3]].includes(f));
      return new ArrayBuffer(4);
    }
  };
  const metadataCache = {
    getFileCache: f => {
      assert.equal(f, note);
      return { links: [...files,files[3]].map((f,i) => ({ link: f.path + (f === files[3] ? '#t=10' : ''), position: { start: { offset:i } } })) };
    },
    getFirstLinkpathDest: path => files.find(f => f.path === path)
  };
  return { app: { vault, metadataCache }, files };
}

test('只从日记收录本目录媒体，合并预览和重复项，缺少时间回退日记日期，按文件变化更新缓存', async () => {
  const { app, files } = fixture();
  const live = () => true;
  const first = await scan(app, live);
  assert.equal(first.reads, 2);
  assert.equal(first.failed, 0);
  assert.equal(first.items.length, 2);
  assert.equal(first.items.find(i => !i.video).preview, files[0]);
  assert.equal(first.items[0].time, '2026-01-31T23:59:59');
  assert.equal((await scan(app, live)).reads, 0);
  files[1].stat.mtime++;
  assert.equal((await scan(app, live)).reads, 1);
  assert.equal(await scan(app, () => false), null);
  app.metadataCache.getFileCache = () => null;
  assert.equal(collect(app).pending, 1);
});

test('拍摄日包含起止两天，叠加圈选和定位状态，不把无定位项放在原点', () => {
  const a = { time: '2026-01-31T23:59:59', id: 'a' };
  const b = { time: '2026-02-01T00:00:01', id: 'b', lat: 0, lon: 0 };
  const dates = { start: '2026-01-31', end: '2026-02-01' };
  assert.deepEqual(filter([a,b], dates), [a,b]);
  assert.deepEqual(filter([a,b], { ...dates, region: new Set(['b']), scope: 'gps' }), [b]);
  assert.deepEqual(filter([a,b], { ...dates, scope: 'unknown' }), [a]);
  assert.deepEqual(filter([a,b], { ...dates, end: '2026-01-31', scope: 'gps' }), []);
});
