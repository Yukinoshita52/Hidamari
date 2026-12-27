const photoTypes = new Set(['heic', 'heif', 'jpeg', 'jpg', 'png', 'livp', 'mov', 'mp4']);
const ascii = (bytes, from, length) => String.fromCharCode(...bytes.subarray(from, from + length));

function heic(bytes) {
  if (ascii(bytes, 4, 4) !== 'ftyp') return false;
  const size = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
  if (size < 16 || size > bytes.length) return false;
  for (let i = 8; i + 4 <= Math.min(size, 256); i += 4) {
    if (i !== 12 && /^(?:heic|heix|hevc|hevx|heim|heis)$/.test(ascii(bytes, i, 4))) return true;
  }
  return false;
}

function identify(name, data, album) {
  const bytes = new Uint8Array(data);
  const ext = name.split('.').pop().toLowerCase();
  if (heic(bytes)) return 'heic';
  if (ascii(bytes, 0, 8) === '\x89PNG\r\n\x1a\n') return 'png';
  if (album || !photoTypes.has(ext)) return null;
  if (/^jpe?g$/.test(ext) && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return ext;
  if (ext === 'livp' && ascii(bytes, 0, 4) === 'PK\x03\x04') return ext;
  if ((ext === 'mov' || ext === 'mp4') && ascii(bytes, 4, 4) === 'ftyp') return ext;
  return null;
}

// 只读取实况包里未压缩的静态照片作为预览来源，不解压到文件系统。
function liveStill(data) {
  const bytes = new Uint8Array(data), view = new DataView(data);
  let offset = 0;
  for (let i = 0; i < 16 && offset + 30 <= data.byteLength; i++) {
    if (view.getUint32(offset, true) !== 0x04034b50) break;
    if (view.getUint16(offset + 6, true) & 9) break;
    const size = view.getUint32(offset + 18, true);
    const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
    if (start + size > bytes.length) break;
    if (view.getUint16(offset + 8, true) === 0) {
      const part = bytes.subarray(start, start + size);
      if (heic(part)) return part;
      if (part[0] === 255 && part[1] === 216 && part[2] === 255) return part;
    }
    offset = start + size;
  }
  return null;
}

function filename(name, type) {
  const base = name.replace(/\.[^.]*$/, '').replace(/[\\/:*?"<>|#^[\]\x00-\x1f]/g, '_')
    .replace(/^\.+|[. ]+$/g, '').slice(0, 100);
  return (base || 'Photo') + '.' + type;
}

async function saveOriginal(app, source, name, data, valid) {
  const path = await app.fileManager.getAvailablePathForAttachment(name, source);
  if (!valid()) return null;
  const file = await app.vault.createBinary(path, data);
  const check = new Uint8Array(await app.vault.readBinary(file));
  const input = new Uint8Array(data);
  if (check.length !== input.length) throw Error('size mismatch');
  for (let i = 0; i < input.length; i++) {
    if (check[i] !== input[i]) throw Error('content mismatch');
  }
  return file;
}

async function importPhoto(app, source, file, album, preview, valid, zh) {
  if (!file.size || file.size > 128 * 1024 * 1024) return { error: 'size' };
  const data = await file.arrayBuffer();
  const type = identify(file.name, data, album);
  if (!type) {
    // 同一张照片可能是原生 JPEG，也可能是系统交付的兼容副本。
    const jpeg = album && /^jpe?g$/.test(identify(file.name, data, false));
    return { error: jpeg ? 'jpeg' : 'format' };
  }
  const name = filename(file.name, type);
  if (!valid()) return { error: 'changed' };
  const original = await saveOriginal(app, source, name, data, valid);
  if (!original || !valid()) return { error: 'changed' };
  const link = (target, label) => app.fileManager.generateMarkdownLink(target, source, '', label).replace(/^!/, '');
  if (type === 'mov' || type === 'mp4') return { original: original.path, markdown: link(original, zh ? '视频' : 'Video') };
  if (type !== 'heic' && type !== 'livp') return { original: original.path, markdown: '!' + link(original) };
  const result = { original: original.path, markdown: link(original, zh ? '原片' : 'Original'), noPreview: true };
  try {
    const still = type === 'livp' ? liveStill(data) : new Uint8Array(data);
    if (!still || !valid()) return result;
    const jpeg = await preview(still);
    if (!jpeg || !valid()) return result;
    const previewName = original.basename + '-preview.jpg';
    const path = await app.fileManager.getAvailablePathForAttachment(previewName, source);
    if (!valid()) return { error: 'changed' };
    const thumbnail = await app.vault.createBinary(path, jpeg);
    return { original: original.path, preview: thumbnail.path, markdown: '!' + link(thumbnail) + '\n' + result.markdown };
  } catch {
    return result;
  }
}

module.exports = { identify, liveStill, filename, importPhoto };
