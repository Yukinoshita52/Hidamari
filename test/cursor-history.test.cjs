const { test } = require('node:test');
const assert = require('node:assert/strict');
const { CursorHistory } = require('../src/editor/cursor-history');

test('连续输入合并到当前停靠点，后退后跳到新位置会替换前进历史', () => {
  const history = new CursorHistory();
  history.record('A.md', 20, 3);
  for (let ch = 4; ch < 500; ch++) history.record('A.md', 20, ch);
  history.record('A.md', 100, 2, true);
  history.record('B.md', 0, 0);
  history.index--;
  history.record('A.md', 100, 2, true);
  assert.equal(history.entries.length, 3);
  history.record('A.md', 50, 4, true);
  assert.deepEqual(history.entries, [
    { path: 'A.md', line: 20, ch: 499 },
    { path: 'A.md', line: 100, ch: 2 },
    { path: 'A.md', line: 50, ch: 4 }
  ]);
  assert.equal(history.index, 2);
});

test('跨文件跳转保留最近一百个位置', () => {
  const history = new CursorHistory();
  for (let i = 0; i < 101; i++) history.record(i + '.md', i, 0);
  assert.equal(history.entries.length, 100);
  assert.equal(history.entries[0].path, '1.md');
  assert.equal(history.entries[history.index].path, '100.md');
});

test('文件和目录改名或删除时只更新对应历史', () => {
  const history = new CursorHistory();
  for (const p of ['a/1.md', 'a/2.md', 'ab/3.md']) history.record(p, 10, 0);
  history.changePath('a', 'b');
  history.changePath('b/2.md', 'b/new.md');
  assert.deepEqual(history.entries.map(x => x.path), ['b/1.md', 'b/new.md', 'ab/3.md']);
  history.changePath('b');
  assert.equal(history.index, 0);
  assert.equal(history.entries[0].path, 'ab/3.md');
});
