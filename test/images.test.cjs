const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EditorState } = require('@codemirror/state');
const { imageLink, sizeChange, continueBelow } = require('../src/editor/image-link');

function resize(doc, width, pos = 0) {
  const state = EditorState.create({ doc });
  const link = imageLink(state.doc, pos);
  return state.update({ changes: sizeChange(link, width) }).newDoc.toString();
}

test('双链保留别名，清除旧的固定高度，恢复默认只移除尺寸', () => {
  assert.equal(resize('![[日记/冬天 01.jpeg]]', 320.6), '![[日记/冬天 01.jpeg|321]]');
  assert.equal(resize('![[图.png|河边|512x350]]', 260), '![[图.png|河边|260]]');
  assert.equal(resize('![[图.png|河边|260]]', 0), '![[图.png|河边]]');
  assert.equal(resize('![[图.png|260]]', 0), '![[图.png]]');
});

test('精确命中同一行的第二张图片和跨行的相同引用', () => {
  for (const prefix of ['🪷 ![[图.jpg]] ', '![[图.jpg]]\n游记\n']) {
    assert.equal(resize(prefix + '![[图.jpg]] 文字', 300, prefix.length), prefix + '![[图.jpg|300]] 文字');
  }
});

test('标准 Markdown 保留描述、路径及标题', () => {
  assert.equal(resize('![](a.png)', 200), '![200](a.png)');
  assert.equal(resize('![200](a.png)', 0), '![](a.png)');
  assert.equal(resize('![说明|200](<a (1).png> "标题")', 330), '![说明|330](<a (1).png> "标题")');
  assert.equal(resize('![说明](a.png)', 330), '![说明|330](a.png)');
});

test('非图片语法、错误的定位、未完成的链接不写入', () => {
  for (const text of ['文字![[图片.jpg]]', '[[图片.jpg]]', '![[图片', '![说明](a.jpg', '![书 [作者](bio.md) 封面](cover.jpg)']) {
    assert.equal(imageLink(EditorState.create({ doc: text }).doc, 0), null);
  }
});

test('图片下方续写只插入一行，保留下一段和已有空行', () => {
  for (const photo of ['![[照片.jpeg]]', '![海边](photo(2).jpg)']) {
    for (const tail of ['', '\n后文', '\n\n后文', '\n']) {
      const state = EditorState.create({ doc: photo + tail });
      const tr = state.update(continueBelow(state.doc, imageLink(state.doc, 0).end));
      assert.equal(tr.newDoc.toString(), photo + (tail && tail !== '\n后文' ? '' : '\n') + tail);
      assert.equal(tr.newSelection.main.head, photo.length + 1);
    }
    const state = EditorState.create({ doc: photo + '行内文字' });
    assert.equal(continueBelow(state.doc, photo.length), null);
  }
});

test('列表、标题和引用内不插入普通正文换行', () => {
  for (const prefix of ['> ', '- ', '1. ', '## ']) {
    const { doc } = EditorState.create({ doc: prefix + '![[图.png]]' });
    assert.equal(continueBelow(doc, doc.length), null);
  }
});

test('描述中的转义分隔符不算尺寸，成对反斜杠不影响尺寸', () => {
  const escaped = String.raw`![照片\|123](a.jpg)`;
  assert.equal(resize(escaped, 200), String.raw`![照片\|123|200](a.jpg)`);
  assert.equal(resize(String.raw`![目录\\|300](a.jpg)`, 200), String.raw`![目录\\|200](a.jpg)`);
});

test('触屏拖动只在松手时提交，取消和文档切换均不写入', () => {
  const { imageControls } = require('../src/editor/images');
  const win = Object.assign(new EventTarget(), { AbortController });
  const doc = Object.assign(new EventTarget(), { defaultView: win, createElement: () => new Element() });
  class Element extends EventTarget {
    ownerDocument = doc;
    style = { setProperty() {}, removeProperty() {} };
    classList = { add() {}, remove() {} };
    append(child) { this.lastElementChild = child; }
    closest() { return null; }
    contains() { return true; }
    setPointerCapture() {}
    remove() {}
    getBoundingClientRect() { return { width: 200, top: 0, left: 0, right: 200, bottom: 150 }; }
  }
  const embed = new Element();
  const image = Object.assign(new Element(), { tagName: 'IMG', naturalWidth: 1000, closest: () => embed });
  const note = '图\n![[a.png]]';
  const view = {
    dom: new Element(), contentDOM: Object.assign(new Element(), { clientWidth: 350 }),
    scrollDOM: new Element(), posAtDOM: () => 2, state: EditorState.create({ doc: note }),
    dispatch(spec) { this.state = this.state.update(spec).state; }
  };
  const controls = imageControls(() => true, true, true).create(view);
  const trigger = (type, clientX) => controls.grip.dispatchEvent(Object.assign(new Event(type), {
    isPrimary: true, pointerType: 'touch', pointerId: 1, button: 0, clientX
  }));
  const start = () => {
    controls.show(controls.find({ target: image }), true);
    trigger('pointerdown', 200);
    trigger('pointermove', 265);
    assert.equal(view.state.doc.toString(), note);
  };
  start();
  trigger('pointercancel', 265);
  assert.equal(view.state.doc.toString(), note);
  start();
  view.state = EditorState.create({ doc: '其他文档' });
  trigger('pointerup', 265);
  assert.equal(view.state.doc.toString(), '其他文档');
  view.state = EditorState.create({ doc: note });
  start();
  trigger('pointerup', 265);
  assert.equal(view.state.doc.toString(), '图\n![[a.png|265]]');
  controls.destroy();
});
