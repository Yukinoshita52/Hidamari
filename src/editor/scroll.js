const { ViewPlugin } = require('@codemirror/view');

// 大量原图同时解码会增加移动端内存压力。
function shortPhotoNote(doc) {
  if (doc.lines > 120 || doc.length > 12000) return false;
  const text = doc.toString();
  const embeds = text.match(/!\[\[|!\[[^\]\n]*\]\(/g);
  if (!embeds || embeds.length > 8) return false;
  const images = text.match(/!\[\[[^\]\n|]+\.(?:jpe?g|png|webp|heic|heif|svg)(?=\||\]\])|!\[[^\]\n]*\]\([^\n)]*\.(?:jpe?g|png|webp|heic|heif|svg)(?=[?# )>])/gi);
  return images?.length === embeds.length;
}

function mobileScroll(isMarkdown) {
  return ViewPlugin.fromClass(class {
    constructor(view) {
      this.view = view;
      this.settle = () => {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => view.requestMeasure(), 100);
      };
      view.scrollDOM.addEventListener('scroll', this.settle, { passive: true });
      this.sync();
    }

    sync() {
      const { view } = this;
      const state = view.viewState;
      if (this.owned && state !== this.owned) this.release();
      // CodeMirror 没有公开的预渲染距离选项。仅在宿主提供全页测量标志时使用，
      // 未知版本只在滚动停止后重新测量，不覆盖宿主已开启的打印状态。
      if (typeof state?.printing !== 'boolean' || Object.isFrozen(state)) return;
      if (!isMarkdown(view.state) || !shortPhotoNote(view.state.doc)) {
        this.release();
      } else if (!state.printing) {
        state.printing = true;
        this.owned = state;
        view.requestMeasure();
      }
    }

    release() {
      if (!this.owned) return;
      this.owned.printing = false;
      this.owned = null;
      if (this.view.dom.isConnected) this.view.requestMeasure();
    }

    update(update) {
      if (update.docChanged || (this.owned && !this.owned.printing) ||
          isMarkdown(update.startState) !== isMarkdown(update.state)) this.sync();
    }

    destroy() {
      clearTimeout(this.timer);
      this.view.scrollDOM.removeEventListener('scroll', this.settle);
      this.release();
    }
  });
}

module.exports = { shortPhotoNote, mobileScroll };
