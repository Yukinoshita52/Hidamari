const gaps = ['0.25', '0.5', '0.75', '1'];
const widths = ['33', '50', '75', '100'];

function registerLayout(plugin) {
  const { workspace } = plugin.app;
  const documents = new Set();
  let classes = [];
  function add(doc) {
    if (!doc || documents.has(doc)) return;
    documents.add(doc);
    doc.body.classList.add(...classes);
  }
  add(workspace.containerEl.ownerDocument);
  workspace.iterateAllLeaves(leaf => add(leaf.view.containerEl.ownerDocument));
  plugin.registerEvent(workspace.on('window-open', (_, win) => add(win.document)));
  plugin.registerEvent(workspace.on('window-close', (_, win) => documents.delete(win.document)));
  const clear = () => {
    for (const doc of documents) doc.body.classList.remove(...classes);
  };
  const removeBreaks = () => {
    for (const doc of documents) {
      for (const space of doc.querySelectorAll('.hidamari-break')) space.remove();
    }
  };
  plugin.register(() => { clear(); removeBreaks(); });

  // 阅读模式把单次回车渲染为 br。用空元素留白，保留复制时的换行。
  function addBreaks(el) {
    if (!classes.includes('hidamari-reading')) return;
    for (const br of el.querySelectorAll('p > br')) {
      if (br.closest('li, blockquote, table, pre, .callout') ||
          br.nextElementSibling?.classList.contains('hidamari-break')) continue;
      const space = br.ownerDocument.createElement('span');
      space.className = 'hidamari-break';
      space.setAttribute('aria-hidden', 'true');
      br.after(space);
    }
  }
  plugin.registerMarkdownPostProcessor(addBreaks);
  return ({ paragraphs, gap, reading, images, width, constrain }) => {
    const wasReading = classes.includes('hidamari-reading');
    clear();
    classes = [];
    if (paragraphs) {
      classes.push('hidamari-gap-' + gaps.indexOf(gap));
      if (reading) classes.push('hidamari-reading');
    }
    if (images) {
      classes.push('hidamari-width-' + width);
      if (constrain) classes.push('hidamari-constrain');
    }
    for (const doc of documents) doc.body.classList.add(...classes);
    if (wasReading && !classes.includes('hidamari-reading')) removeBreaks();
    if (!wasReading && classes.includes('hidamari-reading')) {
      for (const doc of documents) {
        for (const view of doc.querySelectorAll('.markdown-reading-view')) addBreaks(view);
      }
    }
  };
}

module.exports = { registerLayout, gaps, widths };
