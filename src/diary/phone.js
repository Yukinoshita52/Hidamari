const { Modal, Notice, Platform } = require('obsidian');

const setting = 'yuki-workbench:iphone-start';
const isPhone = () => !!(Platform.isIosApp && Platform.isPhone);
const enabled = app => isPhone() && app.loadLocalStorage?.(setting)?.enabled !== false;

function entries(vault) {
  return vault.getMarkdownFiles()
    .filter(file => /^日记\/\d{4}-\d\d-\d\d \d{6}(?: \(\d+\))?\.md$/.test(file.path))
    .sort((a, b) => b.basename.slice(0, 17).localeCompare(a.basename.slice(0, 17)) || b.stat.ctime - a.stat.ctime);
}

function describe(file) {
  const bytes = file.stat.size;
  const size = bytes >= 1e6 ? (bytes / 1e6).toFixed(2) + ' MB' : Math.ceil(bytes / 1000) + ' KB';
  return file.extension.toUpperCase() + ' · ' + size;
}

function picture(app, parent, original, preview, zh) {
  const photo = /\.(heic|heif|jpe?g|png)$/i.test(original.path);
  const source = photo ? original : preview;
  if (!source) {
    parent.createSpan({ text: zh ? '原件已保留，暂无预览' : 'Original saved without preview' });
    return;
  }
  const loading = parent.parentElement.querySelector('img') ? 'lazy' : 'eager';
  const image = parent.createEl('img', { attr: { alt: source.name, loading } });
  const previewLabel = () => parent.createSpan({ cls: 'hd-preview-label', text: zh ? '预览' : 'Preview' });
  let fallback = source !== original ? previewLabel() : null;
  let triedBlob = false;
  let url;
  const release = () => {
    if (url) URL.revokeObjectURL(url);
    url = null;
  };
  image.onload = release;
  image.onerror = async () => {
    release();
    if (!triedBlob && /\.hei[cf]$/i.test(source.name)) {
      triedBlob = true;
      try {
        const data = await app.vault.readBinary(source);
        if (!parent.isConnected) return;
        url = URL.createObjectURL(new Blob([data], { type: 'image/heic' }));
        image.loading = 'eager';
        image.src = url;
        return;
      } catch { release(); }
    }
    if (!fallback && preview && preview !== source) {
      fallback = previewLabel();
      image.alt = preview.name;
      image.src = app.vault.getResourcePath(preview);
      return;
    }
    fallback?.remove();
    image.remove();
    parent.createSpan({ text: zh ? '无法预览，原件已保留' : 'Preview unavailable. Original retained.' });
  };
  image.src = app.vault.getResourcePath(source);
}

function registerPhone(plugin, zh, compose, button) {
  const { app } = plugin;
  const { workspace } = app;
  const { renderFeed, styles, readStyle, key } = require('./feed');
  const { newEntry, hasContent, loadDraft } = require('./entry');
  const t = (cn, en) => zh ? cn : en;
  const label = t('日记', 'Diary');
  let current, refreshTimer, style = readStyle(app);
  const shortcut = button(workspace.containerEl, 'notebook-pen', label, () => show());
  shortcut.classList.add('hd-shortcut');

  function refresh() {
    const active = workspace.activeLeaf?.view.getViewType();
    shortcut.hidden = !!current || !enabled(app) || !['markdown', 'empty', 'hidamari-journal'].includes(active);
  }

  class Journal extends Modal {
    onOpen() {
      this.setTitle(label);
      this.modalEl.classList.add('hidamari-diary', 'hd-home', 'hd-shell');
      this.containerEl.classList.add('hd-journal-layer');
      this.contentEl.classList.add('hd-surface');
      const doc = this.containerEl.ownerDocument;
      const resize = () => {
        const height = workspace.containerEl.clientHeight;
        if (height) this.containerEl.style.setProperty('--hd-available', height + 'px');
      };
      resize();
      const Observer = doc.defaultView.ResizeObserver;
      if (Observer) {
        this.observer = new Observer(resize);
        this.observer.observe(workspace.containerEl);
      }
      this.switcher = button(this.modalEl, 'notebook-tabs', t('笔记', 'Notes'), () => this.close());
      this.switcher.classList.add('hd-shortcut');
      this.feed();
    }

    clear() {
      this.session?.onClose?.();
      this.session = null;
      this.contentEl.empty();
      this.modalEl.dataset.skin = styles[style][0];
    }

    onClose() {
      this.observer?.disconnect();
      this.clear();
      if (current === this) current = null;
      refresh();
    }

    rememberPosition() {
      const stream = this.contentEl.querySelector('.hd-stream');
      if (!stream) return;
      this.scroll = stream.scrollTop;
      this.limit = Math.max(12, Math.ceil(stream.querySelectorAll('.hd-post').length / 12) * 12);
    }

    feed() {
      this.rememberPosition();
      this.clear();
      this.modalEl.dataset.page = 'feed';
      this.switcher.disabled = false;
      const now = new Date();
      let draft;
      try { draft = loadDraft(app, now); } catch { draft = newEntry(now); }
      const root = this.contentEl.createDiv({ cls: 'hd-editor' });
      const { stream, loaded } = renderFeed({
        app, root, zh, button, files: entries(app.vault), readEntry, date: draft.date,
        draft: hasContent(draft), style, limit: this.limit,
        switchStyle: () => {
          style = (style + 1) % styles.length;
          try { app.saveLocalStorage?.(key, styles[style][0]); }
          catch { new Notice(t('本次风格只在当前会话生效。', 'Style changed for this session only.')); }
          this.feed();
        },
        write: mode => this.write(mode),
        review: file => this.review(file)
      });
      const position = this.scroll;
      this.scroll = 0;
      loaded.then(() => {
        if (position && root.isConnected) stream.scrollTop = position;
      }).catch(() => {
        if (root.isConnected) new Notice(t('某些日记暂时无法显示。', 'Some entries could not be displayed.'));
      });
    }

    write(mode) {
      this.clear();
      this.modalEl.dataset.page = 'write';
      const host = this.session = {
        contentEl: this.contentEl.createDiv({ cls: 'hd-editor' }),
        feed: () => this.feed(),
        saved: (file, entry) => this.review(file, entry),
        lock: locked => { this.switcher.disabled = locked; },
        close: () => this.close()
      };
      if (!compose(host)) {
        this.feed();
        return;
      }
      if (mode === 'photo') host.pick();
      else if (mode === 'text') host.focus();
    }

    async review(file, entry) {
      this.rememberPosition();
      this.clear();
      this.modalEl.dataset.page = 'read';
      const root = this.contentEl.createDiv({ cls: 'hd-editor' });
      const header = root.createDiv({ cls: 'hd-header' });
      button(header, 'chevron-left', label, () => this.feed());
      button(header, 'notebook-pen', t('写日记', 'Write'), () => this.write('text'));
      const page = root.createDiv({ cls: 'hd-review' });
      page.createEl('h2', { text: file.basename.slice(0, 10) });
      const edit = button(page, 'file-pen-line', t('在笔记中打开', 'Open note'), async () => {
        this.close();
        try {
          const leaf = workspace.getLeavesOfType('markdown').find(l => l.view.file === file);
          if (leaf) {
            await workspace.revealLeaf(leaf);
            workspace.setActiveLeaf(leaf, { focus: true });
          } else await workspace.getLeaf('tab').openFile(file);
        } catch { new Notice(t('未能打开这篇笔记。', 'Unable to open note.')); }
      });
      edit.classList.add('hd-open-note');
      try {
        const record = entry || await readEntry(app, file);
        if (!this.contentEl.contains(root)) return;
        page.createDiv({ cls: 'hd-stamp', text: [record.time, record.mood].filter(Boolean).join(' · ') });
        for (const item of record.media) {
          const original = item.original && app.vault.getFileByPath(item.original);
          const preview = item.preview && app.vault.getFileByPath(item.preview);
          if (!original) {
            if (preview) {
              const figure = page.createEl('figure');
              figure.createEl('img', { attr: { src: app.vault.getResourcePath(preview), alt: preview.name } });
              figure.createEl('figcaption', { text: t('原件缺失，仅显示预览', 'Missing original. Preview only.') });
            } else page.createEl('p', { text: t('未找到附件', 'Attachment unavailable') });
            continue;
          }
          const figure = page.createEl('figure');
          if (/\.(mov|mp4)$/i.test(original.name)) {
            const video = figure.createEl('video', { attr: { controls: '', playsinline: '', preload: 'metadata' } });
            video.src = app.vault.getResourcePath(original);
          } else picture(app, figure, original, preview, zh);
          const details = figure.createEl('figcaption', { text: original.name + ' · ' + describe(original) });
          details.hidden = true;
          const info = button(figure, 'info', t('文件信息', 'File details'), () => {
            details.hidden = !details.hidden;
            info.setAttribute('aria-expanded', String(!details.hidden));
          }, true);
          info.classList.add('hd-info');
        }
        page.createDiv({ cls: 'hd-prose', text: record.text });
      } catch {
        if (!this.contentEl.contains(root)) return;
        page.createEl('p', { text: t('暂时无法读取日记。可以稍后重试，或在笔记中打开。', 'Entry not ready. Retry or open the note.') });
        button(page, 'refresh-cw', t('重试', 'Retry'), () => this.review(file));
      }
    }
  }

  function show(write = false) {
    if (plugin.stopped || current) return;
    const modal = current = new Journal(app);
    modal.shouldRestoreSelection = false;
    refresh();
    try {
      modal.open();
      if (write && modal.switcher) modal.write('text');
    } catch {
      current = null;
      modal.close();
      refresh();
      new Notice(t('未能打开日记页，请重试。', 'Could not open diary. Try again.'));
    }
  }

  function refreshFeed(file, oldPath) {
    if (current?.modalEl.dataset.page !== 'feed') return;
    if (file && !file.path.startsWith('日记/') && !oldPath?.startsWith?.('日记/')) return;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      if (!plugin.stopped && current?.modalEl.dataset.page === 'feed') current.feed();
    }, 250);
  }
  plugin.registerEvent(app.metadataCache.on('resolved', () => {
    if (current?.contentEl.querySelector('.hd-pending')) refreshFeed();
  }));
  plugin.registerEvent(app.metadataCache.on('changed', file => refreshFeed(file)));
  plugin.registerEvent(app.metadataCache.on('deleted', file => refreshFeed(file)));
  plugin.registerEvent(app.vault.on('rename', refreshFeed));
  refresh();
  plugin.registerEvent(workspace.on('active-leaf-change', refresh));
  plugin.registerEvent(workspace.on('layout-change', refresh));
  plugin.register(() => {
    clearTimeout(refreshTimer);
    current?.close();
    shortcut.remove();
  });
  plugin.registerDomEvent(workspace.containerEl.ownerDocument, 'visibilitychange', () => {
    if (workspace.containerEl.ownerDocument.visibilityState !== 'visible' || !current) return;
    current.session?.refreshClock?.();
    if (current.modalEl.dataset.page === 'feed') current.feed();
  });
  workspace.onLayoutReady(() => {
    if (!plugin.stopped && enabled(app)) show();
  });
  plugin.phonePreference = value => {
    app.saveLocalStorage(setting, { enabled: value });
    if (!value) current?.close();
    refresh();
  };
  return () => show(true);
}

async function readEntry(app, file) {
  const raw = await app.vault.cachedRead(file);
  const meta = app.metadataCache.getFileCache(file);
  if (!meta || (raw.startsWith('---') && !meta.frontmatterPosition)) throw Error('Entry not indexed');
  const links = [...(meta?.embeds || []), ...(meta?.links || [])]
    .sort((a, b) => a.position.start.offset - b.position.start.offset);
  const media = [];
  let text = raw.slice(meta?.frontmatterPosition?.end.offset ?? 0);
  for (const link of links) {
    if (!text.trimStart().startsWith(link.original)) break;
    const target = app.metadataCache.getFirstLinkpathDest(link.link, file.path);
    const path = target?.path || link.link;
    if (!/\.(heic|heif|livp|png|jpe?g|mov|mp4)$/i.test(path)) break;
    const prev = media[media.length - 1];
    const stem = path.split('/').pop().replace(/\.[^.]+$/, '');
    const previousName = prev?.original.split('/').pop();
    if (/\.(heic|heif|livp)$/i.test(path) && previousName &&
        previousName.replace(/-preview(?: \d+)?\.jpg$/i, '') === stem && previousName !== stem) {
      prev.preview = prev.original;
      prev.original = path;
    } else media.push({ original: path });
    text = text.trimStart().slice(link.original.length);
  }
  return { time: file.basename.slice(11, 17).replace(/(\d\d)(\d\d)(\d\d)/, '$1:$2:$3'),
    mood: typeof meta?.frontmatter?.mood === 'string' ? meta.frontmatter.mood : '', media, text: text.trim() };
}

module.exports = { registerPhone, isPhone, enabled, describe, picture, entries, readEntry };
