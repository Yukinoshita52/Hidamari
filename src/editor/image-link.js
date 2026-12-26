// 只替换尺寸后缀，保留别名、路径、转义和 Markdown 标题。
function imageLink(doc, pos) {
  const line = doc.lineAt(pos);
  const text = line.text.slice(pos - line.from);
  const wiki = /^!\[\[([^\]\n]+)\]\]/.exec(text);
  const match = wiki || /^!\[((?:\\.|[^\[\]\\])*)\]\(/.exec(text);
  if (!match) return null;
  let end = pos + match[0].length;
  if (!wiki) {
    let depth = 1, quote = '';
    for (; end < line.to && depth; end++) {
      const c = line.text[end - line.from];
      if (c === '\\') end++;
      else if (quote) {
        if (c === quote) quote = '';
      } else if (c === '<') quote = '>';
      else if ((c === '"' || c === "'") && /\s/.test(line.text[end - line.from - 1])) quote = c;
      else if (c === '(') depth++;
      else if (c === ')') depth--;
    }
    if (depth) return null;
  }
  const label = match[1];
  const size = /(?:^|\|)\d+(?:x\d+)?$/.exec(label);
  const to = pos + (wiki ? 3 : 2) + label.length;
  let escapes = 0;
  if (size) {
    while (label[size.index - 1 - escapes] === '\\') escapes++;
  }
  const hasSize = size && escapes % 2 === 0 && (!wiki || size[0].startsWith('|'));
  const from = hasSize ? to - size[0].length : to;
  return { from, to, end, pipe: !!wiki || from > pos + 2 };
}

function sizeChange(link, width) {
  const { from, to, pipe } = link;
  return { from, to, insert: width ? (pipe ? '|' : '') + Math.round(width) : '' };
}

function continueBelow(doc, end) {
  const line = doc.lineAt(end);
  if (line.text.slice(end - line.from).trim() ||
      /^\s*(?:>|(?:[-+*]|\d+[.)]|#{1,6})\s)/.test(line.text)) return null;
  if (line.number < doc.lines && !doc.line(line.number + 1).text) {
    return { selection: { anchor: line.to + 1 } };
  }
  return { changes: { from: line.to, insert: '\n' }, selection: { anchor: line.to + 1 } };
}

module.exports = { imageLink, sizeChange, continueBelow };
