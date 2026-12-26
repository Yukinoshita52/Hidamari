const { ViewPlugin } = require('@codemirror/view');
const { imageLink, sizeChange, continueBelow } = require('./image-link');

function imageControls(isMarkdown, handles, zh) {
  return ViewPlugin.fromClass(class {
    constructor(view) {
      this.view = view;
      const doc = view.dom.ownerDocument;
      this.win = doc.defaultView;
      this.events = new this.win.AbortController();
      const on = (el, type, fn, capture = false) =>
        el.addEventListener(type, fn, { capture, signal: this.events.signal });
      this.bar = doc.createElement('div');
      this.bar.className = 'hidamari-image-tools';
      this.grip = doc.createElement('div');
      this.grip.className = 'hidamari-image-grip';
      this.grip.title = zh ? '左右拖动调整大小' : 'Drag to resize';
      view.dom.append(this.bar, this.grip);
      this.clear();
      const labels = zh ? ['小', '中', '大', '原图', '默认', '续写'] :
        ['S', 'M', 'L', 'Original', 'Default', 'Write'];
      labels.forEach((label, i) => {
        const button = doc.createElement('button');
        button.type = 'button';
        button.textContent = label;
        on(button, 'click', e => {
          e.preventDefault();
          e.stopPropagation();
          if (!this.valid()) return this.clear();
          const { image, link } = this.target;
          if (i === 5) {
            const spec = continueBelow(view.state.doc, link.end);
            this.clear();
            if (spec) {
              view.dispatch({ ...spec, scrollIntoView: true, userEvent: 'input' });
              view.focus();
            }
          } else {
            const width = [0.33, 0.5, 1][i];
            this.apply(width ? width * this.available() : i === 3 ? image.naturalWidth : 0);
          }
        });
        this.bar.append(button);
      });
      on(this.bar, 'mousedown', e => e.preventDefault());
      on(this.bar, 'pointerdown', e => e.stopPropagation());
      on(view.dom, 'mousedown', e => {
        if (this.find(e)) {
          e.preventDefault();
          e.stopPropagation();
        }
      }, true);
      on(view.dom, 'click', e => {
        const target = this.find(e);
        if (!target) return;
        e.preventDefault();
        e.stopPropagation();
        if (this.target?.image === target.image && !this.bar.hidden) return this.clear();
        this.show(target, true);
      }, true);
      on(view.dom, 'pointermove', e => {
        if (!handles || e.pointerType !== 'mouse' || e.buttons || this.drag || !this.bar.hidden ||
            this.grip.contains(e.target)) return;
        const target = this.find(e);
        if (target && this.target?.image === target.image) return;
        if (target) this.show(target, false);
        else this.clear();
      });
      on(view.dom, 'pointerleave', () => { if (!this.drag && this.bar.hidden) this.clear(); });
      on(doc, 'pointerdown', e => {
        if (!this.bar.contains(e.target) && !this.grip.contains(e.target) &&
            e.target !== this.target?.image) this.clear();
      }, true);
      on(this.grip, 'pointerdown', e => {
        if (!e.isPrimary || e.button !== 0 || !this.valid()) return;
        e.preventDefault();
        e.stopPropagation();
        this.bar.hidden = true;
        this.drag = { id: e.pointerId, x: e.clientX, start: this.target.image.getBoundingClientRect().width };
        this.grip.setPointerCapture(e.pointerId);
      });
      on(this.grip, 'pointermove', e => {
        if (e.pointerId !== this.drag?.id) return;
        const delta = e.clientX - this.drag.x;
        if (Math.abs(delta) < 3 && !this.drag.width) return;
        const { embed } = this.target;
        this.drag.width = Math.min(this.available(), Math.max(48, Math.round(this.drag.start + delta)));
        embed.classList.add('hidamari-resizing');
        embed.style.setProperty('--hidamari-preview', this.drag.width + 'px');
        this.position();
      });
      on(this.grip, 'pointerup', e => {
        if (e.pointerId !== this.drag?.id) return;
        if (this.drag.width) this.apply(this.drag.width);
        else this.show(this.target, true);
      });
      on(this.grip, 'lostpointercapture', () => { if (this.drag) this.clear(); });
      on(this.grip, 'pointercancel', () => this.clear());
      on(this.win, 'blur', () => this.clear());
      on(this.win, 'keydown', e => { if (e.key === 'Escape') this.clear(); });
      on(view.scrollDOM, 'scroll', () => { if (!this.drag) this.clear(); });
    }

    find(e) {
      const { view } = this;
      if (e.target.tagName !== 'IMG' || e.button > 0 || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey ||
          view.state.readOnly || !isMarkdown(view.state) || !view.contentDOM.contains(e.target)) return;
      const image = e.target, embed = image.closest('.image-embed');
      if (!embed || !image.naturalWidth || embed.closest('.markdown-embed, table, a, .internal-link')) return;
      const doc = view.state.doc;
      const link = imageLink(doc, view.posAtDOM(embed));
      if (link) return { image, embed, doc, link };
    }

    valid() {
      const { view, target } = this;
      return target && !view.state.readOnly && target.doc === view.state.doc &&
        view.contentDOM.contains(target.image) && isMarkdown(view.state);
    }

    available() {
      return this.target.embed.closest('.cm-line')?.clientWidth || this.view.contentDOM.clientWidth;
    }

    show(target, menu) {
      this.clear();
      this.target = target;
      this.bar.hidden = !menu;
      this.grip.hidden = !handles;
      this.bar.lastElementChild.hidden = !continueBelow(target.doc, target.link.end);
      this.position();
    }

    position() {
      const frame = this.view.dom.getBoundingClientRect();
      const rect = this.target.image.getBoundingClientRect();
      this.grip.style.left = Math.min(frame.width - 12, rect.right - frame.left) + 'px';
      this.grip.style.top = (Math.max(frame.top, rect.top) + Math.min(frame.bottom, rect.bottom)) / 2 - frame.top + 'px';
      if (this.bar.hidden) return;
      this.bar.style.maxWidth = frame.width - 8 + 'px';
      this.bar.style.left = Math.max(4, Math.min(rect.left - frame.left, frame.width - this.bar.offsetWidth - 4)) + 'px';
      const above = rect.top - frame.top - this.bar.offsetHeight - 4;
      const below = rect.bottom - frame.top + 4;
      const fitsBelow = below + this.bar.offsetHeight <= frame.height;
      this.bar.style.top = (above >= 0 ? above : fitsBelow ? below : 4) + 'px';
    }

    apply(width) {
      if (!this.valid()) return this.clear();
      const changes = sizeChange(this.target.link, width);
      this.clear();
      if (this.view.state.sliceDoc(changes.from, changes.to) !== changes.insert) {
        this.view.dispatch({ changes, userEvent: 'input.resize' });
      }
    }

    update(update) {
      if (update.docChanged || update.selectionSet || (update.geometryChanged && !this.drag)) this.clear();
    }

    clear() {
      if (this.drag) {
        this.target.embed.classList.remove('hidamari-resizing');
        this.target.embed.style.removeProperty('--hidamari-preview');
      }
      this.target = this.drag = null;
      this.bar.hidden = this.grip.hidden = true;
    }

    destroy() {
      this.clear();
      this.events.abort();
      this.bar.remove();
      this.grip.remove();
    }
  });
}

module.exports = { imageControls };
