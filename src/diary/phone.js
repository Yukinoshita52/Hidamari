const { ItemView, Notice, setIcon, Platform } = require('obsidian');

const type = 'hidamari-journal';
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
  if (!source) return;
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
  const t = (cn, en) => zh ? cn : en;
  const label = t('日记', 'Diary');
  let previous, opening;
  function remember(leaf) {
    if (leaf && leaf.view.getViewType() === 'markdown' && leaf.getRoot() === workspace.rootSplit) previous = leaf;
  }
  async function activate(leaf) {
    await workspace.revealLeaf(leaf);
    if (!plugin.stopped) workspace.setActiveLeaf(leaf, { focus: true });
  }
  function notes() {
    const others = [];
    workspace.iterateRootLeaves(leaf => { if (leaf.view.getViewType() !== type) others.push(leaf); });
    const leaf = others.includes(previous) ? previous :
      others.find(l => l.view.getViewType() === 'markdown') || others.find(l => l.view.getViewType() === 'empty') || others[0];
    if (leaf) return activate(leaf);
    workspace.setActiveLeaf(workspace.getLeaf('tab'));
  }

  class DiaryHome extends ItemView {
    getViewType() { return type; }
    getDisplayText() { return label; }
    getIcon() { return 'notebook-pen'; }

    async onOpen() {
      this.contentEl.classList.add('hidamari-diary', 'hd-home');
      this.write();
    }

    clear() {
      this.session?.onClose?.();
      this.session = null;
      this.contentEl.empty();
    }

    async onClose() { this.clear(); }

    write() {
      this.clear();
      const host = this.session = {
        contentEl: this.contentEl.createDiv({ cls: 'hd-editor' }),
        notes,
        review: () => this.review(),
        saved: (file, entry) => this.review(file, entry),
        close: () => this.clear()
      };
      if (!compose(host)) {
        this.session = null;
        button(host.contentEl, 'notebook-tabs', t('返回笔记', 'Notes'), notes);
        button(host.contentEl, 'refresh-cw', t('重新打开', 'Try again'), () => this.write());
      }
    }

    async review(file, entry) {
      this.clear();
      const root = this.contentEl.createDiv({ cls: 'hd-editor' });
      const header = root.createDiv({ cls: 'hd-header' });
      button(header, 'chevron-left', file ? t('回看', 'Past entries') : t('笔记', 'Notes'),
        file ? () => this.review() : notes);
      button(header, 'notebook-pen', t('写日记', 'Write'), () => this.write());
      const page = root.createDiv({ cls: 'hd-review' });
      if (!file) {
        const files = entries(app.vault);
        page.createEl('h2', { text: t('回看', 'Past entries') });
        if (!files.length) page.createEl('p', { text: t('保存的日记会出现在这里。', 'Saved entries will appear here.') });
        let index = 0;
        const more = () => {
          for (const item of files.slice(index, index + 30)) {
            const row = button(page, 'calendar-days', item.basename.replace(/ (\d\d)(\d\d)(\d\d)/, '  $1:$2:$3'), () => this.review(item));
            row.classList.add('hd-row');
            setIcon(row.createSpan(), 'chevron-right');
          }
          index += 30;
          if (index < files.length) {
            const load = button(page, 'chevron-down', t('更多', 'More'), () => { load.remove(); more(); });
          }
        };
        more();
        return;
      }
      page.createEl('h2', { text: file.basename.slice(0, 10) });
      const edit = button(page, 'file-pen-line', t('在笔记中打开', 'Open note'), async () => {
        const leaf = workspace.getLeavesOfType('markdown').find(l => l.view.file === file);
        if (leaf) await activate(leaf);
        else await workspace.getLeaf('tab').openFile(file);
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
          figure.createEl('figcaption', { text: original.name + ' · ' + describe(original) });
        }
        page.createDiv({ cls: 'hd-prose', text: record.text });
      } catch {
        if (!this.contentEl.contains(root)) return;
        page.createEl('p', { text: t('暂时无法读取日记。可以稍后重试，或在笔记中打开。', 'Entry not ready. Retry or open the note.') });
        button(page, 'refresh-cw', t('重试', 'Retry'), () => this.review(file));
      }
    }
  }

  plugin.registerView(type, leaf => new DiaryHome(leaf));
  async function show() {
    if (plugin.stopped || opening) return;
    remember(workspace.activeLeaf);
    opening = true;
    try {
      let leaf = workspace.getLeavesOfType(type)[0];
      if (!leaf) {
        leaf = workspace.getLeaf('tab');
        await leaf.setViewState({ type, active: true });
      }
      if (!plugin.stopped) {
        await activate(leaf);
        if (!plugin.stopped && leaf.view instanceof DiaryHome) {
          if (!leaf.view.session) leaf.view.write();
          else leaf.view.session.refreshClock?.();
        }
      }
    } catch {
      new Notice(t('未能打开日记页，请重试。', 'Could not open diary. Try again.'));
    } finally { opening = false; }
  }

  const shortcut = button(workspace.containerEl, 'notebook-pen', label, show);
  shortcut.classList.add('hd-shortcut');
  const refresh = () => {
    const active = workspace.activeLeaf;
    remember(active);
    shortcut.hidden = !enabled(app) || !['markdown', 'empty'].includes(active?.view.getViewType());
  };
  refresh();
  plugin.registerEvent(workspace.on('active-leaf-change', refresh));
  plugin.register(() => shortcut.remove());
  plugin.registerDomEvent(workspace.containerEl.ownerDocument, 'visibilitychange', () => {
    const leaf = workspace.activeLeaf;
    if (workspace.containerEl.ownerDocument.visibilityState === 'visible' && leaf?.view instanceof DiaryHome) {
      leaf.view.session?.refreshClock?.();
    }
  });
  workspace.onLayoutReady(() => {
    if (!plugin.stopped && enabled(app)) show();
  });
  plugin.phonePreference = value => {
    app.saveLocalStorage(setting, { enabled: value });
    refresh();
    if (value) show();
    else if (workspace.activeLeaf?.view.getViewType() === type) notes();
  };
  return show;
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
