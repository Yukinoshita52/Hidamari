const { Modal, Notice, Platform } = require('obsidian');
const { importPhoto } = require('./originals');

async function makePreview(doc, bytes) {
  const image = doc.createElement('img');
  const canvas = doc.createElement('canvas');
  const url = URL.createObjectURL(new Blob([bytes], { type: bytes[0] === 255 ? 'image/jpeg' : 'image/heic' }));
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Error('preview timeout')), 12000);
  });
  try {
    // 移动端选择文件或切换窗口后，后台页面的 decode 可能一直等待下一次绘制。
    const loaded = new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = reject;
      image.src = url;
    });
    await Promise.race([loaded, deadline]);
    const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    const encoded = new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    const jpeg = await Promise.race([encoded, deadline]);
    return jpeg?.arrayBuffer();
  } finally {
    clearTimeout(timer);
    image.onload = image.onerror = null;
    URL.revokeObjectURL(url);
    image.removeAttribute('src');
    canvas.width = canvas.height = 0;
  }
}

const errors = {
  jpeg: ['相册返回 JPEG。HEIC 请用「当前」重选，原生 JPEG 请从文件导入。', 'Photos provided JPEG. Retry with Current for HEIC, or choose Files for original JPEGs.'],
  format: ['已跳过不支持的文件。', 'Unsupported file skipped.'],
  size: ['已跳过空文件或超过 128 MiB 的附件。', 'Empty file or attachment over 128 MiB skipped.'],
  changed: ['编辑位置已变化，已停止插入。已保存的文件保留在附件目录。', 'Editor changed. Import stopped. Saved files remain in the attachment folder.'],
  write: ['读取、保存或校验失败，请检查附件目录。', 'Read, save or verification failed. Check the attachment folder.'],
  preview: ['已保存原片，当前设备无法生成预览，已插入原片链接。', 'Original saved and linked. Preview unavailable on this device.']
};

function registerPhotos(plugin, zh) {
  const { app } = plugin;
  let current;
  const label = zh ? '插入原片' : 'Insert original photos';

  function open(editor, context) {
    if (current || !context.file || editor.cm?.state.readOnly) return;
    const source = context.file.path;
    const note = context.file;
    const pos = editor.getCursor('to');
    const snapshot = editor.getValue();
    const modal = new Modal(app);
    current = modal;
    const root = modal.contentEl, doc = root.ownerDocument;
    const valid = () => current === modal && !plugin.stopped && context.file === note &&
      app.workspace.activeEditor?.editor === editor &&
      app.workspace.getActiveFile() === note && note.path === source && !editor.cm?.state.readOnly &&
      editor.getValue() === snapshot;
    modal.setTitle(label);
    root.createEl('p', { text: zh ?
      '相册支持 HEIC 和 PNG 截图。要保留未修改的原片，请先从「照片」导出，再从「文件」选择。实况照片可选 LIVP 或同时选原片和 MOV。' :
      'Photos accepts HEIC and PNG screenshots. For exact originals, export unmodified originals and pick them in Files. For Live Photos, select LIVP or both the original and MOV.' });
    if (Platform.isIosApp) root.createEl('p', { text: zh ? '图库左下角「…」→ 选项 → 全尺寸、当前，可避免自动转换成 JPEG。' :
      'In Photos, choose … → Options → Full Size and Current to avoid automatic conversion.' });
    const actions = root.createDiv({ cls: 'hidamari-photo-actions' });
    const status = root.createEl('p', { attr: { 'aria-live': 'polite' } });
    status.textContent = zh ? '按收到的文件逐字节校验，可能含位置。HEIC 和 LIVP 可另存预览图，单文件上限 128 MiB。' :
      'Files are verified byte for byte and may include location. HEIC and LIVP get a separate preview. Limit 128 MiB per file.';
    let busy = false;
    async function insert(files, album) {
      if (busy || !files.length || current !== modal) return;
      busy = true;
      actions.hidden = true;
      const links = [], warnings = new Set();
      for (const [index, file] of files.entries()) {
        if (!valid()) break;
        status.textContent = (zh ? '正在导入 ' : 'Importing ') + (index + 1) + ' / ' + files.length;
        try {
          const item = await importPhoto(app, source, file, album, bytes => makePreview(doc, bytes), valid, zh);
          if (item.markdown) links.push(item.markdown);
          if (item.error) warnings.add(item.error);
          if (item.noPreview) warnings.add('preview');
        } catch { warnings.add('write'); }
      }
      if (plugin.stopped) return;
      if (!valid()) {
        warnings.delete('preview');
        warnings.add('changed');
      } else if (links.length) {
        const block = (pos.ch ? '\n' : '') + links.join('\n') + '\n';
        editor.replaceRange(block, pos);
        editor.setCursor({ line: pos.line + block.split('\n').length - 1, ch: 0 });
      }
      if (current === modal) modal.close();
      for (const key of warnings) new Notice(errors[key][zh ? 0 : 1], 8000);
    }

    function picker(album, title) {
      const input = actions.createEl('input', { type: 'file' });
      input.hidden = true;
      input.multiple = true;
      if (album) input.accept = 'image/heic,image/heif,image/*';
      const button = actions.createEl('button', { text: title, cls: album ? 'mod-cta' : '' });
      button.onclick = () => input.click();
      input.onchange = () => insert(Array.from(input.files || []), album).catch(() => {
        modal.close();
        new Notice(errors.write[zh ? 0 : 1]);
      });
    }
    picker(true, zh ? '从相册选择 HEIC 或 PNG' : 'Choose HEIC or PNG from Photos');
    picker(false, zh ? '从文件导入原件' : 'Import from Files');
    modal.onClose = () => { if (current === modal) current = null; };
    modal.open();
  }
  plugin.addCommand({ id: 'insert-original', name: label, icon: 'image-plus', editorCallback: open });
  plugin.registerEvent(app.workspace.on('editor-menu', (menu, editor, context) => {
    if (context?.file?.extension === 'md') menu.addItem(item =>
      item.setTitle(label).setIcon('image-plus').onClick(() => open(editor, context)));
  }));
  plugin.register(() => current?.close());
}

module.exports = { registerPhotos, makePreview, errors };
