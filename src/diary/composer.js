const { Modal, Notice, setIcon } = require('obsidian');
const { importPhoto } = require('../editor/originals');
const { makePreview, errors } = require('../editor/photo-picker');
const { newEntry, hasContent, entryPath, saveEntry, loadDraft, keepDraft } = require('./entry');

const { registerPhone, isPhone, describe, picture } = require('./phone');

function landscape(parent) {
  const node = (tag, attrs, container = parent) => {
    const el = parent.ownerDocument.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
    container.append(el);
    return el;
  };
  const svg = node('svg', { viewBox: '0 0 146 76', 'aria-hidden': 'true', class: 'hd-scenery' });
  node('circle', { cx: 90, cy: 30, r: 18, fill: '#f6b65e' }, svg);
  for (const [d, opacity] of [
    ['M1 52Q22 50 38 40T68 39Q99 54 145 30V54H1Z', 0.24],
    ['M15 54Q37 50 49 45T85 47Q102 51 116 42T145 37V54Z', 0.52],
    ['M72 54Q102 52 119 47T145 44V54Z', 0.97]
  ]) node('path', { d, fill: 'currentColor', opacity }, svg);
  node('path', {
    d: 'M12 58h24m10 0h32m17 0h36M30 63h28m18 0h39M53 68h21m9 0h15M39 20q4 0 6 4 1-4 6-5m4-6q3 0 4 3 1-3 5-4',
    stroke: 'currentColor', 'stroke-linecap': 'round', 'stroke-width': 1.4, opacity: 0.68, fill: 'none'
  }, svg);
}

function button(parent, icon, text, onClick, iconOnly = false) {
  const element = parent.createEl('button', { type: 'button', attr: { 'aria-label': text } });
  if (icon) setIcon(element.createSpan(), icon);
  if (!iconOnly) element.createSpan({ text });
  element.onclick = onClick;
  return element;
}

function registerDiary(plugin, zh) {
  const { app } = plugin;
  const t = (cn, en) => zh ? cn : en;
  const name = t('写日记', 'Write a diary entry');
  let current, saving = false, memory;

  function compose(host) {
    if (current || saving || plugin.stopped) return;
    let entry;
    try {
      entry = memory === undefined ? loadDraft(app, new Date()) : memory || newEntry(new Date());
    } catch {
      new Notice(t('无法读取草稿，已保留本地数据。', 'Could not read the draft. Local data was left intact.'));
      return;
    }
    const modal = host || new Modal(app);
    current = modal;
    const root = modal.contentEl, doc = root.ownerDocument;
    if (!host) {
      modal.modalEl.classList.add('hidamari-diary');
      modal.setTitle(name);
    }
    let busy = false;
    let started = hasContent(entry), customDate = !!entry.customDate || started;
    const active = () => current === modal && !plugin.stopped;
    const header = root.createDiv({ cls: 'hd-header' });
    const back = button(header, 'chevron-left', t('返回', 'Back'), host ? host.feed : () => modal.close(), true);
    const status = header.createSpan({ cls: 'hd-status', attr: { 'aria-live': 'polite' } });
    const save = button(header, 'check', t('保存', 'Save'), finish);
    save.classList.add('hd-save');

    const page = root.createDiv({ cls: 'hd-page' });
    const banner = page.createDiv({ cls: 'hd-banner' });
    const dateLabel = banner.createEl('label', { cls: 'hd-date' });
    const day = dateLabel.createSpan({ cls: 'hd-day' });
    const calendar = dateLabel.createSpan();
    const month = calendar.createSpan();
    const weekday = calendar.createSpan();
    const date = dateLabel.createEl('input', { type: 'date', attr: { 'aria-label': t('记录日期', 'Entry date') } });
    if (!host) landscape(banner);
    const gallery = page.createDiv({ cls: 'hd-gallery' });
    const text = page.createEl('textarea', { cls: 'hd-text', attr: {
      'aria-label': t('日记正文', 'Diary text'),
      placeholder: t('今天，有什么让你停下了脚步？', 'What made you pause today?')
    } });
    text.value = entry.text;
    text.oninput = changed;
    const moods = root.createDiv({ cls: 'hd-moods' });
    moods.hidden = true;
    const toolbar = root.createDiv({ cls: 'hd-toolbar' });
    const toggle = host && button(header, 'plus', t('添加', 'Add'), () => {
      if (!moods.hidden) return closeTools();
      toolbar.hidden = !toolbar.hidden;
      toggle.setAttribute('aria-expanded', String(!toolbar.hidden));
      if (toolbar.hidden) closeTools();
    }, true);
    if (host) {
      toggle.classList.add('hd-add');
      toggle.setAttribute('aria-expanded', 'false');
      header.insertBefore(toggle, save);
      toolbar.hidden = true;
      text.addEventListener('focus', closeTools);
    }
    function closeTools() {
      moods.hidden = true;
      mood.setAttribute('aria-expanded', 'false');
      if (host) {
        toolbar.hidden = true;
        toggle.setAttribute('aria-expanded', 'false');
      }
    }
    const options = zh ? ['开心', '平静', '期待', '疲惫', '低落', '生气'] :
      ['Happy', 'Calm', 'Hopeful', 'Tired', 'Low', 'Angry'];
    const shortcuts = [];
    function picker(album, caption, icon) {
      const input = toolbar.createEl('input', { type: 'file' });
      input.hidden = true;
      input.multiple = true;
      if (album) input.accept = 'image/heic,image/heif,image/*,video/quicktime,video/mp4';
      input.onchange = () => {
        const files = Array.from(input.files || []);
        input.value = '';
        if (files.length) addMedia(files);
      };
      const pick = () => { closeTools(); input.click(); };
      if (host && album) host.pick = pick;
      shortcuts.push(button(toolbar, icon, caption, pick));
    }
    picker(true, t('照片和视频', 'Photos & video'), 'images');
    picker(false, t('文件', 'Files'), 'folder-open');
    const mood = button(toolbar, 'smile', t('心情', 'Mood'), () => {
      moods.hidden = !moods.hidden;
      if (host) toolbar.hidden = !moods.hidden;
      mood.setAttribute('aria-expanded', String(!moods.hidden));
    });
    if (host) mood.setAttribute('aria-expanded', 'false');
    for (const option of options) button(moods, null, option, () => {
      entry.mood = entry.mood === option ? '' : option;
      closeTools();
      changed();
    });

    function renderDate() {
      date.value = entry.date;
      const value = new Date(entry.date + 'T12:00:00');
      const locale = zh ? 'zh-CN' : 'en-US';
      day.textContent = entry.date.slice(-2);
      month.textContent = value.toLocaleDateString(locale, { year: 'numeric', month: 'short' });
      weekday.textContent = value.toLocaleDateString(locale, { weekday: 'long' });
    }
    date.onchange = () => {
      if (date.value && date.value.length === 10) {
        entry.customDate = customDate = true;
        entry.date = date.value;
      }
      renderDate();
      changed();
    };

    function refreshClock() {
      if (!host || started || !active()) return;
      const now = newEntry(new Date());
      entry.time = now.time;
      if (!customDate && entry.date !== now.date) {
        entry.date = now.date;
        renderDate();
      }
    }
    if (host) {
      host.refreshClock = refreshClock;
      host.focus = () => text.focus();
    }

    function renderGallery() {
      gallery.empty();
      for (const [index, item] of entry.media.entries()) {
        const tile = gallery.createDiv({ cls: 'hd-tile' });
        const original = app.vault.getFileByPath(item.original);
        const file = item.preview ? app.vault.getFileByPath(item.preview) : original;
        if (!original) {
          tile.classList.add('hd-missing');
          tile.createSpan({ text: t('原件缺失', 'File missing') });
          tile.createSpan({ text: item.original.split('/').pop() });
        } else if (host && (/\.(heic|heif|png|jpe?g)$/i.test(original.path) ||
            (item.preview && file && /\.livp$/i.test(original.path)))) {
          picture(app, tile, original, item.preview ? file : null, zh);
        } else if (file && /\.(png|jpe?g)$/i.test(file.path)) {
          const img = tile.createEl('img', { attr: { alt: file.name, loading: 'lazy' } });
          img.src = app.vault.getResourcePath(file);
        } else {
          setIcon(tile.createSpan(), /\.(mov|mp4)$/i.test(item.original) ? 'film' : 'file-image');
          tile.createSpan({ text: item.original.split('/').pop() });
        }
        if (!host && original) tile.createDiv({ cls: 'hd-format', text: describe(original) });
        button(tile, 'x', t('从日记移除，保留附件', 'Remove from entry and keep file'), () => {
          if (saving || busy) return;
          entry.media.splice(index, 1);
          renderGallery();
          changed();
          new Notice(t('已从日记移除，附件仍保留在仓库。', 'Removed from entry. File kept in vault.'));
        }, true);
      }
      text.placeholder = entry.media.length ? t('想说的话，可以以后再写。', 'You can add words later.') :
        t('今天，有什么让你停下了脚步？', 'What made you pause today?');
    }

    function refresh() {
      save.disabled = busy || saving || !hasContent(entry);
      date.disabled = busy || saving;
      text.readOnly = saving;
      back.disabled = saving || (host && busy);
      mood.disabled = saving;
      if (toggle) toggle.disabled = saving || busy;
      if (host) host.lock?.(saving || busy);
      for (const el of shortcuts) el.disabled = busy || saving;
      for (const el of gallery.querySelectorAll('button')) el.disabled = busy || saving;
      mood.lastElementChild.textContent = entry.mood || t('心情', 'Mood');
      for (const el of moods.children) el.setAttribute('aria-pressed', String(el.textContent === entry.mood));
    }

    function changed() {
      if (!active() || saving) return;
      refreshClock();
      entry.text = text.value;
      started = hasContent(entry);
      memory = started || (host && customDate) ? entry : null;
      let stored = false;
      try { stored = keepDraft(app, entry); }
      catch {
        if (!started) new Notice(t('未能清除本机草稿，重启后可能再次出现。', 'Could not clear the draft. It may reappear after restart.'));
      }
      if (!busy) status.textContent = !started ? name : stored ?
        t('草稿已存到本机', 'Draft saved locally') : t('草稿仅本次有效', 'Draft in memory only');
      refresh();
    }

    async function addMedia(files) {
      if (busy || saving || !active()) return;
      refreshClock();
      busy = true;
      closeTools();
      refresh();
      const warnings = new Set();
      for (const [i, file] of files.entries()) {
        if (!active()) return;
        status.textContent = t('正在导入 ', 'Importing ') + (i + 1) + ' / ' + files.length;
        try {
          const item = await importPhoto(app, entryPath(entry), file,
            bytes => makePreview(doc, bytes), active, zh);
          if (!active()) return;
          if (item.error) warnings.add(item.error);
          if (item.noPreview) warnings.add('preview');
          if (item.original) {
            entry.media.push({ original: item.original, preview: item.preview });
            changed();
          }
        } catch { warnings.add('write'); }
      }
      if (!active()) return;
      busy = false;
      renderGallery();
      changed();
      gallery.scrollLeft = gallery.scrollWidth;
      for (const key of warnings) new Notice(errors[key][zh ? 0 : 1], 7000);
    }

    async function finish() {
      if (busy || saving || !active() || !hasContent(entry)) return;
      const missing = entry.media.findIndex(item => !app.vault.getFileByPath(item.original));
      if (missing >= 0) {
        renderGallery();
        gallery.children[missing].scrollIntoView({ block: 'nearest', inline: 'center' });
        new Notice(t('请找回缺失的原件，或从日记中移除该项后保存。', 'Restore the missing attachment or remove it from the entry to save.'));
        return;
      }
      saving = true;
      closeTools();
      refresh();
      status.textContent = t('正在保存…', 'Saving…');
      let file;
      try { file = await saveEntry(app, entry, zh); }
      catch {
        saving = false;
        if (active()) {
          refresh();
          status.textContent = t('未保存，请重试', 'Not saved. Try again.');
        }
        new Notice(t('请检查日记目录和附件是否可用。草稿仍保留。', 'Check the diary folder and attachments. Draft kept.'));
        return;
      }
      memory = null;
      saving = false;
      try { if (!plugin.stopped) keepDraft(app, null); } catch { new Notice(t('已保存日记，但本机草稿未能清除。', 'Saved, but the local draft could not be cleared.')); }
      if (!active()) return;
      if (host) {
        host.lock(false);
        host.saved(file, entry);
        return;
      }
      modal.close();
      try { await app.workspace.getLeaf('tab').openFile(file); }
      catch { new Notice(t('已保存到 ', 'Saved to ') + file.path); }
    }

    modal.onClose = () => {
      if (current === modal) current = null;
      if (busy) new Notice(t('导入已停止，已写入的附件会保留。', 'Import stopped. Written attachments are kept.'));
    };
    status.textContent = hasContent(entry) ? t('已恢复草稿', 'Draft restored') : name;
    renderDate();
    renderGallery();
    refresh();
    if (!host) modal.open();
    return true;
  }

  const open = isPhone() ? registerPhone(plugin, zh, compose, button) : () => compose();
  plugin.addCommand({ id: 'write-diary', name, icon: 'notebook-pen', callback: open });
  plugin.addRibbonIcon('notebook-pen', name, open);
  plugin.register(() => current?.close());
}

module.exports = { registerDiary };
