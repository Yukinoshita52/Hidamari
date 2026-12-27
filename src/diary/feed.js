const { setIcon } = require('obsidian');
const { shore, companion } = require('./covers');

const styles = [
  ['sun', '日光纸笺', 'Sunlight'],
  ['album', '相簿', 'Album'],
  ['friend', '小伙伴', 'Companion']
];
const key = 'yuki-workbench:journal-style';

function readStyle(app) {
  const selected = app.loadLocalStorage?.(key);
  return Math.max(0, styles.findIndex(s => s[0] === selected));
}

function dateParts(value, zh) {
  const date = new Date(value + 'T12:00:00');
  const locale = zh ? 'zh-CN' : 'en-US';
  return [value.slice(-2), date.toLocaleDateString(locale, { year: 'numeric', month: 'short' }),
    date.toLocaleDateString(locale, { weekday: 'long' })];
}

function artwork(parent, style) {
  if (style === 2) companion(parent);
  else if (style === 0) shore(parent);
  else setIcon(parent, 'aperture');
}

function renderFeed({ app, root, zh, button, files, readEntry, date, draft, write, review, style, switchStyle, atlas, exit, migrate, pending, limit = 12 }) {
  const t = (cn, en) => zh ? cn : en;
  const top = root.createDiv({ cls: 'hd-mast' });
  if (exit) button(top, 'x', t('关闭', 'Close'), exit, true);
  top.createEl('h1', { text: t('日记', 'Journal') });
  const title = t('主题选择', 'Themes');
  const choices = root.createDiv({ cls: 'hd-themes', attr: { role: 'group', 'aria-label': title } });
  choices.hidden = true;
  const skin = button(top, 'palette', title, () => {
    if (!choices.childElementCount) {
      styles.forEach(([key, cn, en], i) => {
        const pick = button(choices, null, t(cn, en), () => {
          hideChoices();
          if (i !== style) switchStyle(i);
        }, true);
        pick.classList.add('hd-theme');
        pick.dataset.theme = key;
        pick.setAttribute('aria-pressed', String(i === style));
        artwork(pick.createSpan({ cls: 'hd-swatch' }), i);
        const caption = pick.createSpan({ cls: 'hd-theme-name' });
        if (i === style) setIcon(caption.createSpan(), 'check');
        caption.createSpan({ text: t(cn, en) });
      });
    }
    choices.hidden = !choices.hidden;
    skin.setAttribute('aria-expanded', String(!choices.hidden));
  });
  function hideChoices() {
    choices.hidden = true;
    skin.setAttribute('aria-expanded', 'false');
  }
  skin.setAttribute('aria-expanded', 'false');
  skin.classList.add('hd-style-switch');
  if (atlas) button(top, 'globe', t('生活地图', 'Life map'), atlas).classList.add('hd-open-map');
  const stream = root.createDiv({ cls: 'hd-stream' });
  const cover = stream.createDiv({ cls: 'hd-cover' });
  const art = cover.createDiv({ cls: 'hd-art' });
  artwork(art, style);
  const action = draft ? t('继续写', 'Resume') : t('写日记', 'Write');
  const main = button(cover, null, action, () => write('text'), true);
  main.classList.add('hd-start');
  const [day, month, weekday] = dateParts(date, zh);
  const stamp = main.createSpan({ cls: 'hd-cover-date' });
  stamp.createSpan({ cls: 'hd-numeral', text: day });
  const meta = stamp.createSpan();
  meta.createSpan({ text: month });
  meta.createSpan({ text: weekday });
  const actionLabel = main.createSpan({ cls: 'hd-write-label' });
  setIcon(actionLabel.createSpan(), 'pen-line');
  actionLabel.createSpan({ text: action });
  const quick = button(cover, 'image-plus', t('添加照片或视频', 'Add photos or videos'), () => write('photo'), true);
  quick.classList.add('hd-quick-photo');

  if (migrate && (pending || app.vault.getFolderByPath('日记')?.children.some(f => /^\d{4}-\d\d-\d\d \d{6}(?: \(\d+\))?\.md$/.test(f.name)))) {
    button(stream, 'folder-input', t('迁移旧日记', 'Move legacy entries'), migrate).classList.add('hd-legacy');
  }
  if (!files.length) return { stream, loaded: Promise.resolve() };
  const section = stream.createDiv({ cls: 'hd-section' });
  section.createEl('h2', { text: t('近日', 'Recent') });
  const list = stream.createDiv({ cls: 'hd-posts' });
  let index = 0;
  async function load(count = 12) {
    const batch = files.slice(index, index + count);
    index += batch.length;
    for (const file of batch) {
      if (!root.parentElement) return;
      const card = button(list, null, file.basename, () => review(file), true);
      card.classList.add('hd-post');
      const heading = card.createSpan({ cls: 'hd-when' });
      const [day, month] = dateParts(file.basename.slice(0, 10), zh);
      heading.createSpan({ text: zh ? month + day + '日' : month + ' · ' + day });
      heading.createSpan({ text: file.basename.slice(11, 13) + ':' + file.basename.slice(13, 15) });
      let record;
      try { record = await readEntry(app, file); }
      catch {
        card.createSpan({ cls: 'hd-pending', text: t('查看日记', 'Read entry') });
        continue;
      }
      if (!root.parentElement) return;
      const first = record.media[0];
      if (first) {
        const frame = card.createSpan({ cls: 'hd-frame' });
        const preview = first.preview && app.vault.getFileByPath(first.preview);
        const asset = preview || app.vault.getFileByPath(first.original);
        const video = require('./entry').videoType.test(first.original);
        if (asset && !video && !/\.livp$/i.test(asset.path)) {
          const img = frame.createEl('img', { attr: { loading: 'lazy', alt: '' } });
          img.onerror = () => { img.remove(); setIcon(frame.createSpan(), 'image'); };
          img.src = app.vault.getResourcePath(asset);
        } else setIcon(frame.createSpan(), video ? 'play-circle' : 'image');
        if (record.media.length > 1) frame.createSpan({ cls: 'hd-count', text: '+' + (record.media.length - 1) });
      }
      if (record.mood || record.text) {
        const caption = card.createSpan({ cls: 'hd-caption' });
        if (record.mood) caption.createSpan({ cls: 'hd-feeling', text: record.mood });
        if (record.text) caption.createSpan({ text: record.text.slice(0, 130) });
      }
    }
    if (index < files.length && root.isConnected) {
      const more = button(stream, 'chevron-down', t('更早的日记', 'Earlier entries'), () => {
        more.remove();
        load().catch(() => {
          if (root.isConnected) stream.append(more);
        });
      });
      more.classList.add('hd-earlier');
    }
  }
  return { stream, loaded: load(limit) };
}

module.exports = { renderFeed, styles, readStyle, key };
