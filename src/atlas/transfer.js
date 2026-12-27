const { pendingKey, mediaType } = require('../diary/entry');
const { legacyFiles, copyLegacy } = require('./migrate');

function referenced(app, file) {
  const { metadataCache, vault } = app;
  const links = metadataCache.resolvedLinks;
  if (!links) return true;
  for (const [source, destinations] of Object.entries(links)) {
    if (destinations[file.path] && vault.getFileByPath(source)) return true;
  }
  // 同步期间 resolvedLinks 可能落后于单篇缓存。检查链接、正文嵌入和属性引用。
  for (const note of vault.getMarkdownFiles()) {
    const meta = metadataCache.getFileCache(note);
    if (!meta) return true;
    for (const ref of [...(meta.links || []), ...(meta.embeds || []), ...(meta.frontmatterLinks || [])]) {
      let link = ref.link.split('#')[0];
      if (!link) continue;
      let target = metadataCache.getFirstLinkpathDest(link, note.path);
      if (!target && link.includes('%')) {
        try { link = decodeURIComponent(link); } catch { /* 保留原路径 */ }
        target = metadataCache.getFirstLinkpathDest(link, note.path);
      }
      if (target?.path === file.path) return true;
      if (!target) {
        const name = link.split('/').pop().toLowerCase();
        if (name === file.name.toLowerCase() || name === file.basename.toLowerCase()) return true;
      }
    }
  }
  return false;
}

async function verifyCopies(app, result, live) {
  const { vault, metadataCache } = app;
  const paths = new Map(result.copiedMedia.map(pair => [pair.source.path, pair.target.path]));
  const found = new Set();
  for (const { source, target, originalText, newText } of result.copiedNotes) {
    if (!live() || !source.path.startsWith('日记/') || !target.path.startsWith('Hidamari/Entries/') ||
        await vault.read(source) !== originalText || await vault.read(target) !== newText) return false;
    const old = metadataCache.getFileCache(source);
    const fresh = metadataCache.getFileCache(target);
    if (!old?.frontmatter || !fresh?.frontmatter || !old.frontmatterPosition || !fresh.frontmatterPosition) return false;
    const resolve = (cache, file) => [...(cache.embeds || []), ...(cache.links || [])]
      .sort((a, b) => a.position.start.offset - b.position.start.offset)
      .map(ref => {
        const link = ref.link.split('#')[0];
        let dest = metadataCache.getFirstLinkpathDest(link, file.path);
        if (!dest && link.includes('%')) {
          try { dest = metadataCache.getFirstLinkpathDest(decodeURIComponent(link), file.path); }
          catch { return null; }
        }
        return dest?.path || null;
      });
    const prior = resolve(old, source), next = resolve(fresh, target);
    if (prior.length !== next.length) return false;
    for (const [i, path] of prior.entries()) {
      if ((paths.get(path) || path) !== next[i]) return false;
      if (paths.has(path)) found.add(path);
    }
  }
  if (found.size !== paths.size) return false;
  for (const { source, target } of result.copiedMedia) {
    if (!live() || !target.path.startsWith('Hidamari/Media/') || source.path.startsWith('Hidamari/')) return false;
    const a = new Uint8Array(await vault.readBinary(source));
    const b = new Uint8Array(await vault.readBinary(target));
    if (a.length !== b.length || !a.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  }
  return true;
}

function snapshot({ source, target }) {
  return [source, target].map(f => [f.path, f.stat.size, f.stat.mtime]);
}

function unchanged(vault, [path, size, time]) {
  const f = vault.getFileByPath(path);
  return f?.stat.size === size && f.stat.mtime === time;
}

// 仅在手动再次迁移时处理上次中断的附件，重新验证两份文件与新日记中的引用。
async function resumeMedia(app, live) {
  const { vault, metadataCache } = app;
  const queue = app.loadLocalStorage?.(pendingKey) || [];
  let removed = 0;
  for (const [a, b] of queue) {
    if (!live()) return removed;
    if (!mediaType.test(a[0]) || a[0].startsWith('Hidamari/') || !b[0].startsWith('Hidamari/Media/legacy-') ||
        !unchanged(vault, a) || !unchanged(vault, b) || !a[1] || a[1] !== b[1]) continue;
    const source = vault.getFileByPath(a[0]), target = vault.getFileByPath(b[0]);
    const before = new Uint8Array(await vault.readBinary(source));
    const after = new Uint8Array(await vault.readBinary(target));
    if (before.length !== a[1] || before.length !== after.length || before.some((x, i) => x !== after[i])) continue;
    const linked = Object.entries(metadataCache.resolvedLinks || {}).some(([path, links]) =>
      path.startsWith('Hidamari/Entries/') && links[b[0]] && vault.getFileByPath(path));
    if (!linked || vault.getMarkdownFiles().some(f => !metadataCache.getFileCache(f))) {
      throw Error('Index not ready');
    }
    if (live() && unchanged(vault, a) && unchanged(vault, b) && !protectedFile(app, source)) {
      await vault.trash(source, false);
      removed++;
    }
  }
  if (queue.length && live()) app.saveLocalStorage(pendingKey, null);
  return removed;
}

function protectedFile(app, file) {
  const draft = app.loadLocalStorage?.('yuki-workbench:diary-draft-v1');
  return referenced(app, file) || draft?.media?.some(m => m.original === file.path || m.preview === file.path);
}

async function retire(app, result, live) {
  const { vault } = app;
  let removed = 0;
  if (result.failed || !result.copiedNotes.length) return removed;
  result.verified = false;
  const pairs = [...result.copiedNotes, ...result.copiedMedia];
  const checks = pairs.map(snapshot);
  for (let i = 0; i < 16 && live(); i++) {
    if (result.copiedNotes.every(n => app.metadataCache.getFileCache(n.target)?.frontmatter)) break;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  if (!await verifyCopies(app, result, live)) return removed;
  if (!checks.every(pair => pair.every(check => unchanged(vault, check)))) return 0;
  if (!app.metadataCache.resolvedLinks || vault.getMarkdownFiles().some(file => !app.metadataCache.getFileCache(file))) return 0;
  // 只检查反向引用完整性，不读取普通笔记正文。
  for (const { source } of result.copiedNotes) {
    const refs = app.metadataCache.getFileCache(source);
    for (const ref of [...(refs.links || []), ...(refs.embeds || [])]) {
      const dest = app.metadataCache.getFirstLinkpathDest(ref.link.split('#')[0], source.path);
      if (dest && !app.metadataCache.resolvedLinks[source.path]?.[dest.path]) return 0;
    }
  }
  if (!live()) return 0;
  result.verified = true;
  if (result.copiedMedia.length) app.saveLocalStorage?.(pendingKey, result.copiedMedia.map(snapshot));
  for (const [i, pair] of pairs.entries()) {
    const { source, target } = pair;
    const [a, b] = checks[i];
    if (!live()) return removed;
    if (!unchanged(vault, a) || !unchanged(vault, b) || a[0] !== source.path || b[0] !== target.path ||
        protectedFile(app, source)) continue;
    await vault.trash(source, false);
    removed++;
  }
  if (result.copiedMedia.length) app.saveLocalStorage?.(pendingKey, null);
  return removed;
}

function migrationDialog(plugin, zh, button, done) {
  const { Modal, Notice } = require("obsidian");
  const t = (cn, en) => zh ? cn : en;
  const { app } = plugin;
  const modal = new Modal(app);
  let closed = false, busy = false;
  const live = () => !closed && !plugin.stopped;
  const count = legacyFiles(app).length;
  const pending = app.loadLocalStorage?.(pendingKey)?.length || 0;
  modal.setTitle(t('迁移旧日记', 'Move old entries'));
  const root = modal.contentEl;
  const msg = root.createEl('p', { text: zh ?
    '发现 ' + count + ' 篇旧版日记。日记和引用的媒体将复制到 Hidamari/Entries 和 Hidamari/Media。核验成功后，未被其他笔记引用的旧文件会移到仓库回收站。' :
    count + ' legacy entries. After verification, old files without other references will move to the vault trash.' });
  if (pending) root.createEl('p', { text: t('上次中断的附件也将重新核验并清理。', 'Unfinished attachments will also be verified before cleanup.') });
  const run = button(root, 'folder-input', t('开始迁移', 'Move entries'), async () => {
    if (!live() || busy) return;
    busy = true;
    run.disabled = true;
    try {
      const resumed = await resumeMedia(app, live);
      const result = await copyLegacy(app, { live, progress: (a, b) => { msg.textContent = a + ' / ' + b; } });
      const current = await retire(app, result, live);
      const removed = current + resumed;
      if (!live()) return;
      if (result.verified === false) {
        msg.textContent = t('核验未通过，已保留旧文件。请在同步完成后重试。', 'Verification incomplete. Originals retained. Retry after sync.');
        busy = run.disabled = false;
        return;
      }
      const kept = result.copiedMedia.length + result.copiedNotes.length - current;
      new Notice(zh ? '已复制 ' + result.copied + ' 篇日记、' + result.copiedMedia.length + ' 个附件，旧文件移入回收站 ' + removed + ' 个，保留 ' + kept + ' 个。跳过 ' + result.skipped + ' 篇，失败 ' + result.failed + ' 篇。' :
        'Copied ' + result.copied + ' entries, ' + result.copiedMedia.length + ' attachments. Trashed ' + removed + ', kept ' + kept + '. Skipped ' + result.skipped + ', failed ' + result.failed + '.', 9000);
      modal.close();
    } catch {
      if (live()) {
        busy = run.disabled = false;
        msg.textContent = t('迁移中断。已核验的副本保留，请在同步完成后重试。', 'Interrupted. Retry after sync.');
      }
    } finally { done(); }
  });
  run.disabled = !count && !pending;
  run.classList.add('mod-cta');
  modal.onClose = () => { closed = true; };
  modal.open();
}

module.exports = { migrationDialog, retire, verifyCopies, resumeMedia };
