const { Text } = require('@codemirror/state');
const { foldedRanges, foldEffect, unfoldEffect } = require('@codemirror/language');

function indexBlocks(metadata) {
  const blocks = [];
  const add = entry => blocks.push({
    first: entry.position.start.line + 1,
    last: entry.position.end.line + 1,
    type: entry.type || 'listItem'
  });
  const items = metadata.listItems || [];
  let index = 0;
  for (const section of metadata.sections || []) {
    if (section.type !== 'list') {
      add(section);
      continue;
    }
    const { start, end } = section.position;
    while (index < items.length && items[index].position.start.line < start.line) index++;
    const first = index;
    while (index < items.length && items[index].position.start.line <= end.line) add(items[index++]);
    if (index === first) add(section);
  }
  return blocks;
}

function precedingBlock(blocks, line) {
  let low = 0, high = blocks.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (blocks[mid].first <= line) low = mid + 1;
    else high = mid;
  }
  return blocks[low - 1];
}

function blockAt(state, blocks, line) {
  const block = precedingBlock(blocks, line);
  if (!block || line > block.last || block.type === 'yaml') return null;
  const start = state.doc.line(block.first);
  let last = block.last;
  foldedRanges(state).between(start.from, start.to, (from, to) => {
    if (from >= start.from && from <= start.to) last = Math.max(last, state.doc.lineAt(to).number);
  });
  // 文末换行属于整篇笔记。原生折叠范围有时会覆盖这个空行。
  if (last === state.doc.lines && last > block.first && state.doc.line(last).length === 0) last--;
  return { first: block.first, last };
}

// 把源块与途经的内容交换位置，块间原有的空行留作分隔。
function moveBlock(state, blocks, source, boundary) {
  const { doc } = state;
  if (boundary >= source.first && boundary <= source.last + 1) return null;
  const down = boundary > source.last;
  const from = doc.line(source.first).from, to = doc.line(source.last).to;
  let next = down ? source.last + 1 : source.first - 1;
  const limit = down ? boundary - 1 : boundary;
  while (next !== limit && !doc.line(next).text.trim()) next += down ? 1 : -1;
  if (!doc.line(next).text.trim()) return null;
  const folds = foldedRanges(state);
  if (!down) {
    // 折叠章节末尾的空行随章节保留。
    const end = doc.line(next).to;
    folds.between(end, end, (a, b) => {
      if (a <= end && b > end && b < from) next = Math.max(next, doc.lineAt(b).number);
    });
  }
  const adjacent = doc.line(next);
  const target = down ? doc.line(limit).to : doc.line(limit).from;
  const gap = down ? doc.slice(to, adjacent.from) : doc.slice(adjacent.to, from);
  const content = doc.slice(from, to);
  const middle = down ? { first: next, last: limit } : { first: limit, last: next };
  const [left, right] = down ? [middle, source] : [source, middle];
  function padding(a, b) {
    const leftBlock = precedingBlock(blocks, a), rightBlock = precedingBlock(blocks, b);
    if (leftBlock?.last !== a || rightBlock?.first !== b) return Text.empty;
    const merges = rightBlock.type === 'paragraph' && ['paragraph', 'listItem', 'blockquote', 'table'].includes(leftBlock.type)
      || leftBlock.type === 'paragraph' && rightBlock.type === 'thematicBreak' && /^ {0,3}-{3,}[ \t]*$/.test(doc.line(b).text)
      || rightBlock.type === 'blockquote' && leftBlock.type === 'blockquote';
    return merges ? Text.of(['', '']) : Text.empty;
  }
  const before = padding(Math.min(source.first, middle.first) - 1, left.first);
  let between = gap.lines === 2 ? padding(left.last, right.first).append(gap) : gap;
  const after = padding(right.last, Math.max(source.last, middle.last) + 1);
  const foldEnd = to === doc.length - 1 && doc.line(doc.lines).length === 0 ? doc.length : to;
  const edge = down ? target : to;
  const crossing = [];
  if (down || foldEnd > to) {
    for (let it = folds.iter(edge); it.value && it.from <= edge; it.next()) {
      if (it.to > edge) crossing.push({ start: it.from, end: it.to });
    }
  }
  // 空标题的折叠范围只有一个换行，另一个换行用于分隔两个标题。
  const emptyFold = crossing.some(f => f.start === edge);
  if (emptyFold && between.lines === 2) between = Text.of(['', '']).append(between);
  const changes = down ? [
    { from, to: adjacent.from, insert: before },
    { from: target, insert: between.append(content).append(after) }
  ] : [
    { from: target, insert: before.append(content).append(between) },
    { from: adjacent.to, to, insert: after }
  ];
  const edits = state.changes(changes);
  const anchor = edits.mapPos(target, -1) + (down ? between.length : before.length);
  // 原生折叠可以覆盖文件末尾的换行。先清掉跨越编辑边界的默认映射，
  // 避免折叠吞入新章节，或在移走章节后把最后一行留给相邻块。
  const effects = crossing.map(({ start, end }) =>
    unfoldEffect.of({ from: edits.mapPos(start, 1), to: edits.mapPos(end, -1) }));
  const keepNewline = emptyFold ? 1 : 0;
  if (down) {
    for (const { start } of crossing) effects.push(foldEffect.of({
      from: edits.mapPos(start, -1), to: edits.mapPos(target, -1) + keepNewline
    }));
  }
  for (let it = folds.iter(from); it.value && it.from <= to; it.next()) {
    if (it.from < from || it.to > foldEnd) continue;
    const last = it.to > to ? to + keepNewline : it.to;
    if (last > it.from) effects.push(foldEffect.of({
      from: anchor + it.from - from, to: anchor + last - from
    }));
  }
  return { changes: edits, selection: { anchor }, effects, userEvent: 'move.block' };
}

function dispatchBlockMove(view, spec) {
  const tr = view.state.update(spec);
  view.dispatch(tr);
  if (!tr.docChanged || view.state.doc !== tr.newDoc) return;

  // Obsidian 的编辑事务过滤器会额外展开编辑区间附近的折叠。
  // 仅恢复原本折叠、且由过滤器额外打开的范围。
  const key = ({ from, to }) => from + ':' + to;
  const extra = new Set(tr.effects.filter(e => e.is(unfoldEffect)).map(e => key(e.value)));
  for (const e of spec.effects) if (e.is(unfoldEffect)) extra.delete(key(e.value));
  if (!extra.size) return;
  const effects = [];
  for (let it = foldedRanges(tr.startState).map(tr.changes).iter(); it.value; it.next()) {
    if (extra.has(key(it))) effects.push(foldEffect.of({ from: it.from, to: it.to }));
  }
  if (effects.length) view.dispatch({ effects });
}

module.exports = { indexBlocks, precedingBlock, blockAt, moveBlock, dispatchBlockMove };
