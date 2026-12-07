const { Text } = require('@codemirror/state');
const { foldedRanges, foldEffect } = require('@codemirror/language');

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
  const adjacent = doc.line(next);
  if (!adjacent.text.trim()) return null;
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
  const between = gap.lines === 2 ? padding(left.last, right.first).append(gap) : gap;
  const after = padding(right.last, Math.max(source.last, middle.last) + 1);
  const changes = down ? [
    { from, to: adjacent.from, insert: before },
    { from: target, insert: between.append(content).append(after) }
  ] : [
    { from: target, insert: before.append(content).append(between) },
    { from: adjacent.to, to, insert: after }
  ];
  const edits = state.changes(changes);
  const anchor = edits.mapPos(target, -1) + (down ? between.length : before.length);
  const effects = [];
  const foldEnd = source.last === doc.lines - 1 && doc.line(doc.lines).length === 0 ? doc.length : to;
  foldedRanges(state).between(from, foldEnd, (a, b) => {
    if (a >= from && a < to && b <= foldEnd) {
      effects.push(foldEffect.of({ from: anchor + a - from, to: anchor + Math.min(b, to) - from }));
    }
  });
  return { changes: edits, selection: { anchor }, effects, userEvent: 'move.block' };
}

module.exports = { indexBlocks, precedingBlock, blockAt, moveBlock };
