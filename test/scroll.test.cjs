const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Text } = require('@codemirror/state');
const { mobileScroll, shortPhotoNote } = require('../src/editor/scroll');

const note = count => Text.of(['首段', ...Array(count).fill('![[相册/图.jpeg|360]]'), '末段']);

test('只预渲染有限大小的图文，跳过长笔记和非图片嵌入', () => {
  assert.ok(shortPhotoNote(note(7)));
  assert.ok(shortPhotoNote(Text.of(['![图片](照片.jpg)'])));
  assert.ok(shortPhotoNote(note(8)));
  for (const doc of [note(0), note(9), Text.of(['![[a.pdf]]']), Text.of(['![[a.mov]]', '![[b.jpeg]]']),
    Text.of(['x'.repeat(12001), '![[a.png]]']), Text.of([...Array(120).fill('x'), '![[a.png]]'])]) {
    assert.ok(!shortPhotoNote(doc));
  }
});

test('预渲染随笔记变更释放，关闭后恢复原状，不占用已有打印状态', () => {
  const view = { dom: { isConnected: true }, scrollDOM: new EventTarget(), viewState: { printing: false },
    state: { doc: note(7) }, requestMeasure() {} };
  const extension = mobileScroll(() => true);
  const controller = extension.create(view);
  assert.ok(view.viewState.printing);
  view.state.doc = note(9);
  controller.update({ docChanged: true });
  assert.equal(view.viewState.printing, false);
  view.state.doc = note(7);
  controller.update({ docChanged: true });
  assert.ok(view.viewState.printing);
  controller.destroy();
  assert.equal(view.viewState.printing, false);
  view.viewState.printing = true;
  extension.create(view).destroy();
  assert.ok(view.viewState.printing);
  delete view.viewState;
  extension.create(view).destroy();
});
