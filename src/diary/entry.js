const mediaType = /\.(?:heic|heif|livp|png|jpe?g|mov|mp4|m4v|webp|gif|avif|webm|mkv|3gp|bmp|tiff?)$/i;
const videoType = /\.(?:mov|mp4|m4v|webm|mkv|3gp)$/i;
const pendingKey = 'yuki-workbench:pending-media-v1';
const folder = 'Hidamari/Entries';
const draftKey = 'yuki-workbench:diary-draft-v1';
const pad = n => String(n).padStart(2, '0');

function resolveLink(app, from, value) {
  const link = value.split('#')[0];
  if (!link) return null;
  const file = app.metadataCache.getFirstLinkpathDest(link, from);
  if (file || !link.includes('%')) return file;
  try { return app.metadataCache.getFirstLinkpathDest(decodeURIComponent(link), from); }
  catch { return null; }
}

function entries(vault) {
  const files = vault.getFolderByPath ? vault.getFolderByPath('Hidamari/Entries')?.children || [] : vault.getMarkdownFiles();
  return files
    .filter(file => /^Hidamari\/Entries\/\d{4}-\d\d-\d\d \d{6}(?: \(\d+\))?\.md$/.test(file.path))
    .sort((a, b) => b.basename.slice(0, 17).localeCompare(a.basename.slice(0, 17)) || b.stat.ctime - a.stat.ctime);
}

function newEntry(now) {
  return {
    date: [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join('-'),
    time: [now.getHours(), now.getMinutes(), now.getSeconds()].map(pad).join(':'),
    text: '', mood: '', media: []
  };
}

function hasContent(entry) {
  return !!(entry.text.trim() || entry.mood || entry.media.length);
}

function entryPath(entry) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.date) || !/^\d{2}:\d{2}:\d{2}$/.test(entry.time)) {
    throw Error('Invalid date');
  }
  return folder + '/' + entry.date + ' ' + entry.time.replace(/:/g, '') + '.md';
}

function mediaMarkdown(app, source, item, zh) {
  const original = app.vault.getFileByPath(item.original);
  if (!original) throw Error('Missing attachment');
  const link = (file, label) => app.fileManager.generateMarkdownLink(file, source, '', label).replace(/^!/, '');
  if (/\.(heic|heif|livp)$/i.test(original.path)) {
    const preview = item.preview && app.vault.getFileByPath(item.preview);
    return (preview ? '!' + link(preview) + '\n' : '') + link(original, zh ? '原片' : 'Original');
  }
  return '!' + link(original);
}

async function saveEntry(app, entry, zh) {
  if (!hasContent(entry)) throw Error('Empty entry');
  const base = entryPath(entry);
  for (const dir of ['Hidamari', folder]) {
    if (!app.vault.getAbstractFileByPath(dir)) await app.vault.createFolder(dir);
  }
  let path = base;
  for (let i = 2; app.vault.getAbstractFileByPath(path); i++) {
    path = base.slice(0, -3) + ' (' + i + ').md';
  }
  const { copyDraftMedia } = require('../atlas/migrate');
  const media = [];
  for (const item of entry.media) media.push(await copyDraftMedia(app.vault, item));
  const body = media.map(item => mediaMarkdown(app, path, item, zh));
  if (entry.text.trim()) body.push(entry.text);
  // 日期是用户选择的记录日期，不能替代照片的拍摄时间。
  const fields = ['---', 'date: ' + entry.date, 'time: "' + entry.time + '"'];
  if (entry.mood) fields.push('mood: ' + JSON.stringify(entry.mood));
  fields.push('---', '');
  const saved = await app.vault.create(path, fields.join('\n') + '\n' + body.join('\n\n') + '\n');
  entry.media = media;
  return saved;
}

function loadDraft(app, now) {
  const draft = app.loadLocalStorage?.(draftKey);
  if (!draft) return newEntry(now);
  entryPath(draft);
  if (typeof draft.text !== 'string' || typeof draft.mood !== 'string' || !Array.isArray(draft.media) ||
      draft.media.some(m => typeof m?.original !== 'string' || (m.preview && typeof m.preview !== 'string'))) {
    throw Error('Invalid draft');
  }
  return draft;
}

function keepDraft(app, entry) {
  if (!app.saveLocalStorage || !app.loadLocalStorage) return false;
  app.saveLocalStorage(draftKey, entry && hasContent(entry) ? entry : null);
  return true;
}

module.exports = { resolveLink, mediaType, videoType, pendingKey, entries, newEntry, hasContent, entryPath, saveEntry, loadDraft, keepDraft };
