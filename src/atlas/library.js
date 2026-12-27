const { parseMetadata } = require('./metadata');
const { liveStill } = require('../editor/originals');
const { resolveLink, entries, mediaType, videoType } = require('../diary/entry');

const cache = new WeakMap();
const located = item => Number.isFinite(item.lat) && Number.isFinite(item.lon);

function collect(app) {
  const files = new Map();
  let pending = 0;
  for (const note of entries(app.vault)) {
    const meta = app.metadataCache.getFileCache(note);
    if (!meta) { pending++; continue; }
    const links = [...(meta.embeds || []), ...(meta.links || [])]
      .sort((a, b) => a.position.start.offset - b.position.start.offset);
    const found = links.map(ref => resolveLink(app, note.path, ref.link));
    for (let i = 0; i < found.length; i++) {
      let file = found[i], preview;
      if (!file || !file.path.startsWith('Hidamari/Media/') || !mediaType.test(file.path)) continue;
      // 旧版日记把跨端预览和原片分两行写入，地图只索引原片。
      if (/-preview(?: \d+)?\.jpg$/i.test(file.name) &&
          /\.(?:heic|heif|livp)$/i.test(found[i + 1]?.name || '') &&
          file.name.replace(/-preview(?: \d+)?\.jpg$/i, '') === found[i + 1].name.replace(/\.[^.]+$/, '')) {
        preview = file;
        file = found[++i];
        if (!file?.path.startsWith('Hidamari/Media/')) continue;
      }
      if (files.has(file.path)) {
        const existing = files.get(file.path);
        if (!existing.preview) existing.preview = preview;
        continue;
      }
      files.set(file.path, { file, preview, note, id: file.path, video: videoType.test(file.path),
        fallback: note.basename.slice(0, 10) + 'T' + note.basename.slice(11, 17).replace(/(..)(..)(..)/, '$1:$2:$3') });
    }
  }
  return { items: Array.from(files.values()), pending };
}

function instant(item) {
  if (!item.capturedAt) return Date.parse(item.fallback);
  return Date.parse(item.capturedAt + (item.offset || ''));
}

async function scan(app, live, progress) {
  const { items, pending } = collect(app);
  let reads = 0, failed = 0, last = Date.now();
  for (const [i, item] of items.entries()) {
    if (!live()) return null;
    const { file } = item;
    const signature = file.stat.size + ':' + file.stat.mtime;
    let info = cache.get(file);
    if (!info || info.signature !== signature) {
      try {
        if (file.stat.size > 128 * 1024 * 1024) throw Error('Large file');
        reads++;
        const data = await app.vault.readBinary(file);
        if (!live()) return null;
        const bytes = /\.livp$/i.test(file.name) ? liveStill(data) : data;
        info = { signature, meta: bytes ? parseMetadata(bytes) : {} };
        cache.set(file, info);
      } catch { failed++; info = { meta: {} }; }
    }
    Object.assign(item, info.meta);
    item.time = item.capturedAt || item.fallback;
    item.instant = instant(item);
    if (Date.now() - last > 60) {
      progress?.(i + 1, items.length);
      await new Promise(resolve => setTimeout(resolve, 0));
      last = Date.now();
    }
  }
  items.sort((a, b) => b.instant - a.instant || b.id.localeCompare(a.id));
  return { items, pending, reads, failed };
}

function filter(items, { start, end, scope, region }) {
  return items.filter(item => {
    const date = item.time.slice(0, 10);
    return (!start || date >= start) && (!end || date <= end) &&
      (scope !== 'gps' || located(item)) && (scope !== 'unknown' || !located(item)) &&
      (!region || region.has(item.id));
  });
}

module.exports = { collect, scan, filter, located };
