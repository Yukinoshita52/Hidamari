const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EditorState } = require('@codemirror/state');
const { foldState, foldEffect, unfoldEffect, foldedRanges } = require('@codemirror/language');
const { indexBlocks, blockAt, moveBlock, dispatchBlockMove } = require('../src/editor/blocks');

function entry(type, first, last = first) {
  return { type, position: { start: { line: first - 1 }, end: { line: last - 1 } } };
}

test('引用和代码块按整块处理，独立列表按列表项处理，属性区不参与拖动', () => {
  const doc = '---\nx: 1\n---\n> - 引用\n>   - 子项\n\n- 第一项\n  续行\n- 第二项\n\n~~~\n# 文本\n~~~';
  const state = EditorState.create({ doc });
  const blocks = indexBlocks({
    sections: [entry('yaml', 1, 3), entry('blockquote', 4, 5), entry('list', 7, 9), entry('code', 11, 13)],
    listItems: [entry(null, 4), entry(null, 5), entry(null, 7, 8), entry(null, 9)]
  });
  assert.equal(blockAt(state, blocks, 2), null);
  assert.deepEqual(blockAt(state, blocks, 5), { first: 4, last: 5 });
  assert.deepEqual(blockAt(state, blocks, 8), { first: 7, last: 8 });
  assert.deepEqual(blockAt(state, blocks, 12), { first: 11, last: 13 });
  assert.equal(blockAt(state, blocks, 10), null);
});

test('展开的标题只移动标题行，正文保持独立段落', () => {
  const state = EditorState.create({ doc: '# 甲\n正文甲\n# 乙\n正文乙' });
  const blocks = indexBlocks({ sections: [
    entry('heading', 1), entry('paragraph', 2), entry('heading', 3), entry('paragraph', 4)
  ] });
  const source = blockAt(state, blocks, 3);
  const moved = state.update(moveBlock(state, blocks, source, 1)).state;
  assert.equal(moved.doc.toString(), '# 乙\n# 甲\n正文甲\n\n正文乙');
  assert.equal(moved.selection.main.head, 0);
});

test('移走标题后保留正文与横线的分隔', () => {
  const state = EditorState.create({ doc: '# A\n正文\n# B\n---' });
  const blocks = indexBlocks({ sections: [
    entry('heading', 1), entry('paragraph', 2), entry('heading', 3), entry('thematicBreak', 4)
  ] });
  const moved = state.update(moveBlock(state, blocks, blockAt(state, blocks, 3), 1)).state;
  assert.equal(moved.doc.toString(), '# B\n# A\n正文\n\n---');
});

test('折叠章节下移时携带正文和嵌套折叠，保留末尾换行', () => {
  let state = EditorState.create({ doc: '# 甲\n## 子标题\n第一行\n第二行\n# 乙\n正文乙\n', extensions: [foldState] });
  const blocks = indexBlocks({ sections: [
    entry('heading', 1), entry('heading', 2), entry('paragraph', 3, 4), entry('heading', 5), entry('paragraph', 6)
  ] });
  state = state.update({ effects: [1, 2].map(i => foldEffect.of({
    from: state.doc.line(i).to, to: state.doc.line(4).to
  })) }).state;
  const source = blockAt(state, blocks, 1);
  for (const boundary of [1, 2, 4, 5]) assert.equal(moveBlock(state, blocks, source, boundary), null);
  const moved = state.update(moveBlock(state, blocks, source, 7)).state;
  assert.equal(moved.doc.toString(), '# 乙\n正文乙\n# 甲\n## 子标题\n第一行\n第二行\n');
  assert.equal(moved.selection.main.head, moved.doc.line(3).from);
  const folds = [];
  foldedRanges(moved).between(0, moved.doc.length, (a, b) => folds.push([moved.doc.lineAt(a).number, moved.doc.lineAt(b).number]));
  assert.deepEqual(folds, [[3, 6], [4, 6]]);
});

test('移动覆盖文件末尾的折叠时，最终换行保留在文末', () => {
  const initial = EditorState.create({ doc: '# 甲\n# 乙\n正文\n', extensions: [foldState] });
  const blocks = indexBlocks({ sections: [entry('heading', 1), entry('heading', 2), entry('paragraph', 3)] });
  const state = initial.update({ effects: foldEffect.of({ from: initial.doc.line(2).to, to: initial.doc.length }) }).state;
  const moved = state.update(moveBlock(state, blocks, blockAt(state, blocks, 2), 1)).state;
  assert.equal(moved.doc.toString(), '# 乙\n正文\n# 甲\n');
  const folds = foldedRanges(moved);
  assert.equal(folds.size, 1);
  assert.equal(folds.iter().from, moved.doc.line(1).to);
  assert.equal(folds.iter().to, moved.doc.line(2).to);
});

test('多行段落下移后仍是完整段落，保留原有空行和无换行结尾', () => {
  const state = EditorState.create({ doc: '甲\n续行\n\n乙\n\n丙' });
  const blocks = indexBlocks({ sections: [entry('paragraph', 1, 2), entry('paragraph', 4), entry('paragraph', 6)] });
  const moved = state.update(moveBlock(state, blocks, blockAt(state, blocks, 2), 7)).state;
  assert.equal(moved.doc.toString(), '乙\n\n丙\n\n甲\n续行');
  assert.equal(moved.selection.main.head, moved.doc.line(5).from);
});

for (const foldedDestination of [true, false]) {
  test('Mistral 拖到文末后，MiniMax 保持' + (foldedDestination ? '折叠' : '展开'), () => {
    let state = EditorState.create({
      doc: '# Mistral\n正文一\n# Kimi\n正文二\n# MiniMax\n## 子标题\n正文三\n', extensions: [foldState]
    });
    const blocks = indexBlocks({ sections: [
      entry('heading', 1), entry('paragraph', 2), entry('heading', 3), entry('paragraph', 4),
      entry('heading', 5), entry('heading', 6), entry('paragraph', 7)
    ] });
    const fold = (first, last) => foldEffect.of({ from: state.doc.line(first).to, to: state.doc.line(last).to });
    const effects = [fold(1, 2), fold(3, 4)];
    if (foldedDestination) effects.push(fold(5, 8));
    effects.push(fold(6, 8));
    state = state.update({ effects }).state;
    // 落在展开章节末尾时，拖过的是其中最后一个可见的子标题。
    const target = blockAt(state, blocks, foldedDestination ? 5 : 6);
    const moved = state.update(moveBlock(state, blocks, blockAt(state, blocks, 1), target.last + 1)).state;
    const slices = {};
    foldedRanges(moved).between(0, moved.doc.length, (from, to) => {
      slices[moved.doc.lineAt(from).text] = moved.doc.sliceString(from, to).trimEnd();
    });
    assert.deepEqual(slices, {
      '# Kimi': '\n正文二',
      ...(foldedDestination ? { '# MiniMax': '\n## 子标题\n正文三' } : {}),
      '## 子标题': '\n正文三',
      '# Mistral': '\n正文一'
    });
    assert.equal(moved.doc.toString(), '# Kimi\n正文二\n# MiniMax\n## 子标题\n正文三\n# Mistral\n正文一\n');
  });
}

test('落在只有末尾换行的折叠标题之后，两个标题仍能分别展开', () => {
  const initial = EditorState.create({ doc: '# Mistral\n正文\n# MiniMax\n', extensions: [foldState] });
  const blocks = indexBlocks({ sections: [entry('heading', 1), entry('paragraph', 2), entry('heading', 3)] });
  const state = initial.update({ effects: [
    foldEffect.of({ from: initial.doc.line(1).to, to: initial.doc.line(2).to }),
    foldEffect.of({ from: initial.doc.line(3).to, to: initial.doc.length })
  ] }).state;
  const target = blockAt(state, blocks, 3);
  const moved = state.update(moveBlock(state, blocks, blockAt(state, blocks, 1), target.last + 1)).state;
  assert.equal(moved.doc.toString(), '# MiniMax\n\n# Mistral\n正文\n');
  const ranges = [];
  foldedRanges(moved).between(0, moved.doc.length, (a, b) => ranges.push([a, b]));
  assert.deepEqual(ranges, [[moved.doc.line(1).to, moved.doc.line(2).to], [moved.doc.line(3).to, moved.doc.line(4).to]]);
});

test('文末只有换行的折叠标题上移，原位置保持展开', () => {
  const initial = EditorState.create({ doc: '# A\n# B\n', extensions: [foldState] });
  const blocks = indexBlocks({ sections: [entry('heading', 1), entry('heading', 2)] });
  const state = initial.update({ effects: foldEffect.of({ from: initial.doc.line(2).to, to: initial.doc.length }) }).state;
  const moved = state.update(moveBlock(state, blocks, blockAt(state, blocks, 2), 1)).state;
  assert.equal(moved.doc.toString(), '# B\n\n# A\n');
  const folds = foldedRanges(moved);
  assert.equal(folds.size, 1);
  assert.equal(folds.iter().from, moved.doc.line(1).to);
  assert.equal(folds.iter().to, moved.doc.line(2).to);
});

test('上移时前一章节拥有的空行保留折叠', () => {
  const initial = EditorState.create({ doc: '# A\n# B\n\n# C\n正文', extensions: [foldState] });
  const blocks = indexBlocks({ sections: [entry('heading', 1), entry('heading', 2), entry('heading', 4), entry('paragraph', 5)] });
  const state = initial.update({ effects: [
    foldEffect.of({ from: initial.doc.line(2).to, to: initial.doc.line(3).to }),
    foldEffect.of({ from: initial.doc.line(4).to, to: initial.doc.length })
  ] }).state;
  const moved = state.update(moveBlock(state, blocks, blockAt(state, blocks, 4), 1)).state;
  assert.equal(moved.doc.toString(), '# C\n正文\n# A\n# B\n');
  const folded = [];
  foldedRanges(moved).between(0, moved.doc.length, (a, b) => folded.push([moved.doc.lineAt(a).number, moved.doc.lineAt(b).number]));
  assert.deepEqual(folded, [[1, 2], [4, 5]]);
});

test('宿主过滤器额外展开途经的章节时恢复其状态', () => {
  const host = EditorState.transactionFilter.of(tr => {
    if (!tr.docChanged) return tr;
    const moved = tr.newDoc;
    return [tr, { effects: unfoldEffect.of({ from: moved.line(3).to, to: moved.line(4).to }), sequential: true }];
  });
  const initial = EditorState.create({ doc: '# A\n正文甲\n# B\n正文乙\n# C\n正文丙', extensions: [foldState, host] });
  const blocks = indexBlocks({ sections: [
    entry('heading', 1), entry('paragraph', 2), entry('heading', 3), entry('paragraph', 4), entry('heading', 5), entry('paragraph', 6)
  ] });
  const state = initial.update({ effects: foldEffect.of({ from: initial.doc.line(1).to, to: initial.doc.line(2).to }) }).state;
  const view = { state, dispatch(value) { this.state = value.startState ? value.state : this.state.update(value).state; } };
  dispatchBlockMove(view, moveBlock(state, blocks, { first: 5, last: 6 }, 1));
  const folds = foldedRanges(view.state);
  assert.equal(folds.size, 1);
  assert.equal(folds.iter().from, view.state.doc.line(3).to);
  assert.equal(folds.iter().to, view.state.doc.line(4).to);
});
