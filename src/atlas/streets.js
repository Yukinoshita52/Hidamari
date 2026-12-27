const week = 7 * 86400000;

function transaction(db, mode, action) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('tiles', mode);
    const request = action(tx.objectStore('tiles'));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error || Error('Tile cache unavailable'));
  });
}

async function openCache(win) {
  if (typeof win.createImageBitmap !== 'function') throw Error('Tile decoding unavailable');
  const db = await new Promise((resolve, reject) => {
    const request = win.indexedDB.open('hidamari-osm', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('tiles').createIndex('expires', 'expires');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
    request.onblocked = () => {
      request.onsuccess = () => request.result.close();
      reject(Error('Tile cache blocked'));
    };
  });
  try {
    // 先确认缓存可写，并只清理已经过期的瓦片。
    await transaction(db, 'readwrite', store => {
      const cursor = store.index('expires').openCursor(win.IDBKeyRange.upperBound(Date.now()));
      cursor.onsuccess = () => {
        if (!cursor.result) return;
        cursor.result.delete();
        cursor.result.continue();
      };
      return cursor;
    });
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function visible({ width, height, zoom, centerLat, centerLon }) {
  if (![width, height, zoom, centerLat, centerLon].every(Number.isFinite) || width <= 0 || height <= 0) return [];
  const z = Math.min(19, Math.max(0, Math.floor(zoom)));
  const count = 2 ** z;
  const size = 256 * 2 ** (zoom - z);
  const lat = Math.max(-85.05112878, Math.min(85.05112878, centerLat)) * Math.PI / 180;
  const left = ((centerLon % 360 + 180) / 360) * count - width / (2 * size);
  const top = (1 - Math.asinh(Math.tan(lat)) / Math.PI) / 2 * count - height / (2 * size);
  const right = Math.ceil(left + width / size);
  const bottom = Math.min(count, Math.ceil(top + height / size));
  const tiles = [];
  if (!Number.isFinite(size) || size <= 0 || right - left > 320) return tiles;
  for (let y = Math.max(0, Math.floor(top)); y < bottom; y++) {
    for (let x = Math.floor(left); x < right; x++) {
      if (tiles.length >= 320) return [];
      const key = [z, ((x % count) + count) % count, y].join('/');
      tiles.push({ key, x: (x - left) * size, y: (y - top) * size, size });
    }
  }
  return tiles;
}

function createStreets({ doc, requestUrl, version, invalidate, onError }) {
  const win = doc.defaultView;
  const images = new Map();
  const loading = new Set();
  let cache, timer, lastView, closed = false, stable = false;
  let wanted = new Set();

  function clearView() {
    clearTimeout(timer);
    lastView = undefined;
    stable = false;
    wanted.clear();
    for (const image of images.values()) image.close();
    images.clear();
  }

  function destroy() {
    if (closed) return;
    closed = true;
    clearView();
    cache?.then(db => db.close(), () => {});
  }

  function fail(error) {
    if (closed) return;
    destroy();
    onError?.(error);
  }

  async function load(key) {
    const db = await cache;
    if (!stable || !wanted.has(key)) return;
    let tile = await transaction(db, 'readonly', store => store.get(key));
    if (!stable || !wanted.has(key)) return;
    if (!tile || tile.expires <= Date.now()) {
      const response = await requestUrl({
        url: 'https://tile.openstreetmap.org/' + key + '.png',
        headers: { 'User-Agent': 'Hidamari/' + version + ' (+https://github.com/Yukinoshita52/Hidamari)' },
        throw: false
      });
      if (closed) return;
      if (response.status !== 200) throw Object.assign(Error('OSM HTTP ' + response.status), { status: response.status });
      const control = response.headers?.['cache-control'] || response.headers?.['Cache-Control'] || '';
      if (/no-store/i.test(control)) throw Error('Tile cannot be cached');
      const maxAge = Number(control.match(/\bmax-age=(\d+)/i)?.[1] || 0);
      tile = { data: response.arrayBuffer, expires: Date.now() + Math.max(week, maxAge * 1000) };
      await transaction(db, 'readwrite', store => store.put(tile, key));
    }
    if (!wanted.has(key)) return;
    const image = await win.createImageBitmap(new Blob([tile.data], { type: 'image/png' }));
    if (!wanted.has(key)) image.close();
    else {
      images.set(key, image);
      if (images.size === wanted.size) invalidate?.();
    }
  }

  function pump() {
    if (closed || !stable) return;
    for (const key of wanted) {
      if (loading.size >= 3) break;
      if (images.has(key) || loading.has(key)) continue;
      loading.add(key);
      load(key).catch(fail).finally(() => {
        loading.delete(key);
        pump();
      });
    }
  }

  function draw(ctx, view) {
    if (closed) return false;
    if (!view) {
      if (lastView !== undefined) clearView();
      return false;
    }
    const { width, height, zoom, centerLat, centerLon } = view;
    const signature = [width, height, zoom, centerLat, centerLon].join('/');
    const tiles = visible(view);
    if (lastView !== signature) {
      lastView = signature;
      clearTimeout(timer);
      stable = false;
      wanted = new Set(tiles.map(tile => tile.key));
      for (const [key, image] of images) {
        if (wanted.has(key)) continue;
        image.close();
        images.delete(key);
      }
      if (wanted.size) timer = setTimeout(() => {
        stable = true;
        if (!cache) cache = openCache(win);
        pump();
      }, 300);
    }
    if (!wanted.size || images.size !== wanted.size) return false;
    for (const { key, x, y, size } of tiles) {
      ctx.drawImage(images.get(key), x, y, size, size);
    }
    return true;
  }

  return { draw, destroy };
}

module.exports = { createStreets };
