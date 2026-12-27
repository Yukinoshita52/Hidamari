const { EditorView, ViewPlugin } = require('@codemirror/view');
const { foldedRanges } = require('@codemirror/language');
const { setIcon } = require('obsidian');
const { indexBlocks, precedingBlock, blockAt, moveBlock, dispatchBlockMove } = require('./blocks');

const gripWidth = 42;
const numberGap = 6;
const numberGutter = '.cm-gutters:not(.cm-gutters-after):has(> .cm-lineNumbers)';
const blockContainer = '.cm-contentContainer:has(> .hidamari-block-controls)';
const theme = EditorView.theme({
  [blockContainer + ' > ' + numberGutter + '::before']: {
    content: '""', flex: '0 0 ' + (gripWidth + numberGap) + 'px', order: -1
  },
  [blockContainer + ':not(:has(> .cm-gutters:not(.cm-gutters-after) > .cm-lineNumbers))::before']: {
    content: '""', flex: '0 0 ' + gripWidth + 'px', order: -1
  },
  '.hidamari-block-handle, .hidamari-drop': { position: 'absolute', zIndex: 5 },
  '.hidamari-block-handle': {
    width: gripWidth + 'px', height: '26px', boxSizing: 'border-box', borderRadius: '6px',
    border: '1px solid color-mix(in srgb, var(--text-normal) 18%, transparent)',
    backgroundColor: 'color-mix(in srgb, var(--background-primary) 90%, var(--text-normal))',
    color: 'var(--text-muted)', transform: 'translateY(-50%)', cursor: 'grab', touchAction: 'none', userSelect: 'none'
  },
  '.hidamari-block-handle:not([hidden])': { display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px' },
  '.hidamari-block-handle > *': { display: 'flex', pointerEvents: 'none' },
  '.hidamari-block-handle-mark svg': { width: '14px', height: '14px', strokeWidth: '2', color: 'var(--color-green)' },
  '.hidamari-block-handle-dots svg': { width: '13px', height: '14px', opacity: '0.8' },
  '.hidamari-block-handle:hover': { borderColor: 'color-mix(in srgb, var(--text-normal) 32%, transparent)', color: 'var(--text-normal)' },
  '.hidamari-block-handle:active': { cursor: 'grabbing' },
  '.hidamari-drop': { height: '2px', background: 'var(--interactive-accent)', pointerEvents: 'none' }
});

function blockDrag(metadataCache, isMarkdown) {
  const contentClass = EditorView.contentAttributes.of(view =>
    isMarkdown(view.state) && !view.state.readOnly ? { class: 'hidamari-block-controls' } : {});
  return [theme, contentClass, ViewPlugin.fromClass(class {
    constructor(view) {
      this.view = view;
      const document = view.dom.ownerDocument;
      this.win = document.defaultView;
      this.events = new this.win.AbortController();
      const listen = (el, type, fn) => el.addEventListener(type, fn, { signal: this.events.signal });
      this.grip = document.createElement('div');
      this.grip.className = 'hidamari-block-handle';
      this.grip.title = '拖动这个块';
      const mark = this.grip.createSpan({ cls: 'hidamari-block-handle-mark' });
      const dots = this.grip.createSpan({ cls: 'hidamari-block-handle-dots' });
      setIcon(mark, 'square-pen');
      setIcon(dots, 'grip-vertical');
      this.marker = document.createElement('div');
      this.marker.className = 'hidamari-drop';
      view.dom.append(this.grip, this.marker);
      this.clear();

      listen(view.dom, 'pointermove', e => { if (!this.drag && e.pointerType !== 'touch') this.pointerMove(e); });
      listen(this.win, 'pointermove', e => {
        if (!this.drag || e.pointerId !== this.drag.pointerId) return;
        if (!e.buttons) { this.clear(); return; }
        this.point = { x: e.clientX, y: e.clientY };
        this.showTarget();
      });
      listen(this.win, 'pointerout', e => {
        if (this.drag && e.pointerId === this.drag.pointerId && !e.relatedTarget) this.clear();
      });
      listen(view.dom, 'pointerleave', e => { if (!this.drag && e.pointerType !== 'touch') this.clear(); });
      listen(this.grip, 'pointerdown', e => this.start(e));
      listen(this.win, 'pointerup', e => this.finish(e));
      listen(this.win, 'pointercancel', e => { if (e.pointerId === this.drag?.pointerId) this.clear(); });
      listen(this.win, 'blur', () => this.clear());
      listen(this.win, 'keydown', e => { if (e.key === 'Escape' && this.drag) this.clear(); });
      listen(view.scrollDOM, 'scroll', () => {
        if (!this.drag && this.touch) this.clear();
        else if (!this.drag && this.point && this.blocks && this.indexDoc === view.state.doc) this.hover();
      });
      listen(view.dom, 'pointerup', e => {
        if (e.pointerType === 'touch' && !this.drag && view.contentDOM.contains(e.target)) this.pointerMove(e);
      });
    }

    async loadBlocks(doc) {
      this.indexDoc = doc;
      this.blocks = null;
      const metadata = await metadataCache.computeMetadataAsync(new TextEncoder().encode(doc.toString()).buffer);
      if (this.indexDoc !== doc || this.view.state.doc !== doc) return;
      if (metadata) {
        this.blocks = indexBlocks(metadata);
        if (this.point) this.hover();
      } else this.indexDoc = null;
    }

    pointerMove(e) {
      if (!e.isPrimary) return;
      this.touch = e.pointerType === 'touch';
      this.point = { x: e.clientX, y: e.clientY };
      if (e.buttons || e.target === this.grip) return;
      if (!isMarkdown(this.view.state) || this.view.state.readOnly) { this.clear(); return; }
      const doc = this.view.state.doc;
      if (this.indexDoc !== doc) this.loadBlocks(doc).catch(() => { if (this.indexDoc === doc) this.indexDoc = null; });
      else if (this.blocks) this.hover();
    }

    hit(y) {
      const view = this.view;
      const line = view.state.doc.lineAt(view.lineBlockAtHeight(y - view.documentTop).from);
      return { line, block: blockAt(view.state, this.blocks, line.number) };
    }

    hover() {
      const { x, y } = this.point, view = this.view;
      const content = view.contentDOM.getBoundingClientRect(), frame = view.dom.getBoundingClientRect();
      const gutter = view.contentDOM.parentElement.querySelector(':scope > ' + numberGutter)?.getBoundingClientRect();
      const gripLeft = gutter?.width ? gutter.left : Math.max(frame.left, content.left - gripWidth - 24);
      const { line, block } = this.hit(y);
      const row = view.lineBlockAt(line.from);
      const top = view.documentTop + row.top;
      this.source = block;
      this.grip.hidden = !block || x < gripLeft - 6 || x > content.right || y < top || y > top + row.height;
      if (this.grip.hidden) return;
      const prefix = line.text.match(/^ {0,3}#{1,6}[ \t]+/);
      const text = view.coordsAtPos(line.from + (prefix?.[0].length ?? 0));
      const center = text ? (text.top + text.bottom) / 2 : top + Math.min(row.height, view.defaultLineHeight) / 2;
      this.grip.style.left = (gripLeft - frame.left) + 'px';
      this.grip.style.top = (center - frame.top) + 'px';
    }

    start(e) {
      if (!e.isPrimary || !this.source || this.grip.hidden || e.button !== 0 || this.view.state.readOnly) return;
      e.preventDefault();
      this.drag = { pointerId: e.pointerId };
      this.point = { x: e.clientX, y: e.clientY };
      const scroll = () => {
        if (!this.drag) return;
        const el = this.view.scrollDOM, rect = el.getBoundingClientRect();
        const y = this.point.y;
        if (y < rect.top + 32 || y > rect.bottom - 32) {
          el.scrollTop += y < rect.top + 32 ? -12 : 12;
          this.showTarget();
        }
        this.frame = this.win.requestAnimationFrame(scroll);
      };
      this.frame = this.win.requestAnimationFrame(scroll);
    }

    showTarget() {
      const { x, y } = this.point, view = this.view;
      const frame = view.dom.getBoundingClientRect(), content = view.contentDOM.getBoundingClientRect();
      this.marker.hidden = true;
      this.boundary = null;
      if (x < frame.left || x > frame.right || y < frame.top || y > frame.bottom) return;
      const { line, block } = this.hit(y);
      const previous = block || precedingBlock(this.blocks, line.number);
      if (!block && (!previous || previous.type === 'yaml' || line.text.trim())) return;
      const { first, last } = previous;
      const top = view.documentTop + view.lineBlockAt(view.state.doc.line(first).from).top;
      const bottom = view.documentTop + view.lineBlockAt(view.state.doc.line(last).to).bottom;
      const after = !block || y >= (top + bottom) / 2;
      const boundary = after ? last + 1 : first;
      if (boundary >= this.source.first && boundary <= this.source.last + 1) return;
      this.boundary = boundary;
      this.marker.style.left = (content.left - frame.left) + 'px';
      this.marker.style.width = content.width + 'px';
      this.marker.style.top = ((after ? bottom : top) - frame.top - 1) + 'px';
      this.marker.hidden = false;
    }

    finish(e) {
      if (!this.drag || e.pointerId !== this.drag.pointerId) return;
      this.point = { x: e.clientX, y: e.clientY };
      this.showTarget();
      const spec = this.boundary != null && !this.view.state.readOnly &&
        moveBlock(this.view.state, this.blocks, this.source, this.boundary);
      this.clear();
      if (spec) {
        dispatchBlockMove(this.view, spec);
        this.view.focus();
      }
    }

    update(update) {
      if (update.docChanged) {
        this.indexDoc = this.blocks = null;
        this.clear();
      } else if (foldedRanges(update.state) !== foldedRanges(update.startState)) this.clear();
    }

    clear() {
      this.drag = this.source = this.point = this.boundary = null;
      this.grip.hidden = this.marker.hidden = true;
      this.win.cancelAnimationFrame(this.frame);
    }

    destroy() {
      this.indexDoc = null;
      this.clear();
      this.events.abort();
      this.grip.remove();
      this.marker.remove();
    }
  })];
}

module.exports = { blockDrag };
