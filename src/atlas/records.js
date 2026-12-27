const folders = { comment: 'Hidamari/Comments', route: 'Hidamari/Routes' };
const pending = new WeakMap();
const pad = n => String(n).padStart(2, '0');

async function ensureFolder(vault, path) {
  if (vault.getFolderByPath(path)) return;
  try {
    await vault.createFolder(path);
  } catch (error) {
    if (!vault.getFolderByPath(path)) throw error;
  }
}

async function saveRecord(app, { kind, text, paths, now = new Date() }) {
  if (kind !== 'comment' && kind !== 'route') throw Error('Invalid record kind');
  if (typeof text !== 'string' || !text.trim()) throw Error('Empty record');
  if (!Array.isArray(paths) || !paths.length) throw Error('Missing media');
  const { vault, fileManager } = app;
  const media = new Map();
  for (const path of paths) {
    const file = typeof path === 'string' && !/[\r\n]/.test(path) && vault.getFileByPath(path);
    if (!file || !file.path.startsWith('Hidamari/Media/')) throw Error('Missing media');
    media.set(file.path, file);
  }
  if (kind === 'route' && media.size < 2) throw Error('Route requires two media files');

  const createdAt = now.toISOString();
  const date = [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join('-');
  const time = [now.getHours(), now.getMinutes(), now.getSeconds()].map(pad).join('');
  const base = folders[kind] + '/' + date + ' ' + time;
  await ensureFolder(vault, 'Hidamari');
  await ensureFolder(vault, folders[kind]);
  let path = base + '.md';
  for (let i = 2; vault.getAbstractFileByPath(path); i++) path = base + ' (' + i + ').md';

  const links = new Map();
  const lines = ['---', 'hidamari: ' + kind, 'createdAt: "' + createdAt + '"', '---', ''];
  for (const file of media.values()) {
    const link = fileManager.generateMarkdownLink(file, path).replace(/^!/, '');
    if (links.has(link)) throw Error('Ambiguous media link');
    links.set(link, file);
    lines.push(links.size + '. ' + link);
  }
  lines.push('', text.trim().replace(/\r\n?/g, '\n'), '');
  const file = await vault.create(path, lines.join('\n'));
  // Obsidian 在 create 返回后异步建立索引。临时保留文件引用，避免重复持久化媒体路径。
  pending.set(file, { kind, createdAt, links });
  return file;
}

async function readRecord(app, file, kind) {
  const { vault, metadataCache } = app;
  const meta = metadataCache.getFileCache(file);
  const saved = pending.get(file);
  const fields = meta?.frontmatter;
  if ((fields?.hidamari ?? saved?.kind) !== kind) return null;
  const createdAt = Date.parse(fields?.createdAt ?? saved?.createdAt);
  const raw = await vault.cachedRead(file);
  const body = raw.replace(/\r\n?/g, '\n').replace(/^\uFEFF?---[ \t]*\n[\s\S]*?\n---[ \t]*\n/, '').trim();
  const split = body.search(/\n[ \t]*\n/);
  if (split < 0) return null;

  // 只解析开头的有序列表。感想正文中的其他笔记链接不属于这次选择。
  const indexed = new Map((meta?.links || []).map(link => [link.original, link.link]));
  const paths = new Set();
  let resolved = true;
  for (const line of body.slice(0, split).split('\n')) {
    const item = /^\s*\d+\.\s+(.+)$/.exec(line.trim());
    if (!item) continue;
    const link = indexed.get(item[1]);
    const target = link && metadataCache.getFirstLinkpathDest(link, file.path);
    if (target?.path.startsWith('Hidamari/Media/')) paths.add(target.path);
    else {
      resolved = false;
      const original = saved?.links.get(item[1]);
      if (!target && original?.path.startsWith('Hidamari/Media/') && vault.getFileByPath(original.path)) paths.add(original.path);
    }
  }
  if (resolved && fields) pending.delete(file);
  if (!paths.size) return null;
  const incomplete = kind === 'route' && paths.size !== body.slice(0, split).split('\n').length;
  return { file, kind, ...(incomplete ? { incomplete } : {}), paths: [...paths], text: body.slice(split).trim(),
    createdAt: Number.isFinite(createdAt) ? createdAt : file.stat.ctime };
}

async function listRecords(app, onError, live = () => true) {
  const records = [];
  for (const [kind, folder] of Object.entries(folders)) {
    const files = app.vault.getFolderByPath(folder)?.children.filter(f => f.extension === 'md') || [];
    for (let i = 0; i < files.length; i += 16) {
      if (!live()) return [];
      const batch = await Promise.all(files.slice(i, i + 16).map(file =>
        readRecord(app, file, kind).catch(() => { onError?.(); return null; })));
      records.push(...batch.filter(Boolean));
    }
  }
  return records.sort((a, b) => b.createdAt - a.createdAt || b.file.path.localeCompare(a.file.path));
}

module.exports = { saveRecord, listRecords };
