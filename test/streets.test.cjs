const test = require('node:test');
const assert = require('node:assert/strict');
const { createStreets } = require('../src/atlas/streets');

const view = { width: 128, height: 128, zoom: 2, centerLon: 45, centerLat: 40 };
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function fixture(status = 200) {
  const saved = new Map(), calls = [], errors = [], drawn = [], closed = [];
  const db = {
    close() {},
    transaction() {
      const tx = { objectStore: () => ({
        index: () => ({ openCursor: () => ({ result: null }) }),
        get: key => ({ result: saved.get(key) }),
        put: (tile, key) => { saved.set(key, tile); return {}; }
      }) };
      queueMicrotask(() => tx.oncomplete());
      return tx;
    }
  };
  const win = {
    indexedDB: { open: () => {
      const req = { result: db };
      queueMicrotask(() => req.onsuccess());
      return req;
    } },
    IDBKeyRange: { upperBound: v => v },
    createImageBitmap: async () => ({ close: () => closed.push(true) })
  };
  const ctx = { drawImage: (...args) => drawn.push(args) };
  const options = {
    doc: { defaultView: win }, version: '0.1.0',
    requestUrl: async request => {
      calls.push(request);
      return { status, headers: {}, arrayBuffer: new ArrayBuffer(8) };
    },
    invalidate() {},
    onError: e => errors.push(e)
  };
  return { options, win, ctx, saved, calls, errors, drawn, closed };
}

test('仅加载稳定视图内的瓦片，使用原生 UA，重新开启复用至少七天的缓存', async () => {
  const { options, ctx, saved, calls, errors, drawn, closed } = fixture();
  const layer = createStreets(options);
  const before = Date.now();
  assert.equal(layer.draw(ctx, { ...view, centerLon: -45 }), false);
  await pause(60);
  assert.equal(calls.length, 0);
  layer.draw(ctx, view);
  await pause(350);
  assert.deepEqual(errors, []);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://tile.openstreetmap.org/2/2/1.png');
  assert.equal(calls[0].headers['User-Agent'], 'Hidamari/0.1.0 (+https://github.com/Yukinoshita52/Hidamari)');
  assert.ok(saved.get('2/2/1').expires >= before + 7 * 86400000);
  assert.equal(layer.draw(ctx, view), true);
  assert.equal(drawn[0][1], -64);
  layer.destroy();
  assert.equal(closed.length, 1);
  const next = createStreets(options);
  next.draw(ctx, view);
  await pause(350);
  assert.equal(next.draw(ctx, view), true);
  assert.equal(calls.length, 1);
  next.destroy();
});

test('关闭前取消等待，缓存不可用则不联网，拒绝或限流后本次不再请求', async () => {
  await Promise.all(['destroy', 'offline', 403, 429].map(async mode => {
    const { options, win, ctx, calls, errors } = fixture(mode);
    if (mode === 'offline') delete win.indexedDB;
    const layer = createStreets(options);
    layer.draw(ctx, view);
    if (mode === 'destroy') layer.destroy();
    await pause(350);
    assert.equal(layer.draw(ctx, { ...view, centerLon: 0 }), false);
    await pause(350);
    assert.equal(errors.length, mode === 'destroy' ? 0 : 1);
    assert.equal(calls.length, typeof mode === 'number' ? 1 : 0);
    if (calls.length) assert.equal(errors[0].status, mode);
    layer.destroy();
  }));
});

test('跨日期线限制并发和层级，关闭后在途请求不再触发后续下载', async () => {
  const { options, ctx, calls, errors, drawn } = fixture();
  let finish;
  const wait = new Promise(resolve => { finish = resolve; });
  options.requestUrl = req => { calls.push(req.url); return wait; };
  const layer = createStreets(options);
  layer.draw(ctx, { ...view, zoom: 21, centerLon: 180, centerLat: 0 });
  await pause(350);
  assert.equal(calls.length, 3);
  assert.ok(calls.every(url => /\/19\/(0|524287)\/26214[34]\.png$/.test(url)));
  layer.destroy();
  finish({ status: 200 });
  await pause(10);
  assert.equal(calls.length, 3);
  assert.deepEqual(errors, []);
  assert.deepEqual(drawn, []);
});

test('切回地球取消待发瓦片，返回相同视野可以重新加载', async () => {
  const { options, ctx, calls, errors, closed } = fixture();
  const layer = createStreets(options);
  layer.draw(ctx, view);
  assert.equal(layer.draw(ctx, null), false);
  await pause(350);
  assert.equal(calls.length, 0);
  layer.draw(ctx, view);
  await pause(350);
  assert.equal(layer.draw(ctx, view), true);
  assert.equal(calls.length, 1);
  layer.draw(ctx, null);
  assert.equal(closed.length, 1);
  assert.deepEqual(errors, []);
  layer.destroy();
});

test('地球视图下旧街道请求完成不会启动后续请求', async () => {
  const { options, ctx, calls, errors } = fixture();
  let finish;
  const wait = new Promise(resolve => { finish = resolve; });
  options.requestUrl = req => { calls.push(req.url); return wait; };
  const layer = createStreets(options);
  layer.draw(ctx, { ...view, centerLon: 0, centerLat: 0 });
  await pause(350);
  assert.equal(calls.length, 3);
  layer.draw(ctx, null);
  finish({ status: 200, arrayBuffer: new ArrayBuffer(8) });
  await pause(10);
  assert.equal(calls.length, 3);
  assert.deepEqual(errors, []);
  layer.destroy();
});
