'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { legacyFiles, copyLegacy } = require('../src/atlas/migrate')

const date = '2024-02-29'
const time = '01:02:03'
const filename = date + ' 010203'
const old = '日记/' + filename + '.md'
const dest = 'Hidamari/Entries/' + filename + '.md'
const header = '---\r\ndate: ' + date + '\r\ntime: "' + time + '"\r\nmood: "🌙"\r\n---\r\n\r\n'

function fixture() {
  const files = new Map(), index = new Map()
  function create(path, data) {
    if (files.has(path)) throw Error('拒绝覆盖')
    const file = { path, data }
    files.set(path, file)
    return file
  }
  function note(path, body, refs = [], fields = { date, time, mood: '🌙' }) {
    const file = create(path, header + body)
    const cache = { frontmatter: fields, links: [], embeds: [] }
    index.set(file, cache)
    let offset = header.length
    for (const [original, link] of refs) {
      const start = file.data.indexOf(original, offset)
      offset = start + original.length
      cache[original.startsWith('!') ? 'embeds' : 'links'].push({
        link, original, position: { start: { offset: start }, end: { offset } }
      })
    }
    return file
  }
  const app = {
    vault: {
      getMarkdownFiles: () => [...files.values()].filter(file => file.path.endsWith('.md')),
      getAbstractFileByPath: path => files.get(path),
      getFileByPath: path => files.get(path),
      createFolder: async path => create(path, null),
      create: async (path, text) => create(path, text),
      createBinary: async (path, bytes) => create(path, bytes.slice(0)),
      readBinary: async file => file.data.slice(0),
      read: async file => file.data
    },
    metadataCache: {
      getFileCache: file => index.get(file),
      getFirstLinkpathDest: (link, source) => {
        assert.match(source, /^(日记|Hidamari\/Entries)\//)
        return files.get(link.replace(/^\.\.\//, '')) || files.get('附件/' + link)
      }
    }
  }
  return { app, files, note, add: (p, data) => create(p, Uint8Array.from(data).buffer) }
}

test('限旧目录直属日记，拒绝普通笔记、日期时间不符、无索引和非法日期', async () => {
  const { app, note } = fixture()
  const entry = note(old, '旧版')
  const second = note('日记/' + filename + ' (2).md', '同一秒')
  note('日记/普通笔记.md', '普通')
  note('日记/子目录/' + filename + '.md', '子目录')
  note('日记/' + filename + ' (3).md', '其他', [], { date, time, tags: ['其他'] })
  note('日记/' + filename + ' (4).md', '其他', [], null)
  note('日记/2024-02-30 010203.md', '非法', [], { date: '2024-02-30', time })
  note('日记/2024-02-29 000000.md', '不符')
  assert.deepEqual(legacyFiles(app), [entry, second])
  const events = []
  const result = await copyLegacy(app, { progress: (...args) => events.push(args) })
  assert.equal(result.copied, 2)
  assert.deepEqual(events, [[1, 2], [2, 2]])
})

test('同时保留预览和原片、中文别名、尺寸及 Markdown 标题，复制只读且可重复执行', async () => {
  const { app, files, note, add } = fixture()
  const preview = add('附件/海边-preview.jpg', [1, 2, 3])
  const original = add('附件/海边.HEIC', [4, 5, 6])
  const video = add('视频/片 段.mov', [8, 7])
  add('未引用.png', [0])
  add('其它/海边.HEIC', [0])
  const refs = [
    ['![[海边-preview.jpg|300]]', '海边-preview.jpg'],
    ['[[海边.HEIC|原片]]', '海边.HEIC'],
    ['![片段](../视频/片%20段.mov "标题")', '../视频/片%20段.mov'],
    ['[视频](<../视频/片 段.mov>)', '../视频/片 段.mov'],
    ['[[普通笔记]]', '普通笔记'],
    ['![](https://host/test.jpg)', 'https://host/test.jpg']
  ]
  const raw = '🌅\r\n' + refs.map(ref => ref[0]).join('\r\n') + '\r\n`![[未引用.png]]`'
  const source = note(old, raw, refs)
  const result = await copyLegacy(app)
  assert.equal(result.copied, 1)
  assert.deepEqual(result.copiedMedia.map(m => m.source), [preview, original, video])
  for (const { source, target } of result.copiedMedia) {
    assert.deepEqual(target.data, source.data)
    assert.match(target.path, /^Hidamari\/Media\/[A-Za-z0-9.-]+$/)
  }
  const [a, b, c] = result.copiedMedia.map(m => m.target.path)
  assert.equal(a, b.replace(/\.heic$/, '-preview.jpg'))
  const text = header + raw.replace('海边-preview.jpg', a).replace('海边.HEIC', b)
    .replace('视频/片%20段.mov', c.slice(9)).replace('视频/片 段.mov', c.slice(9))
  assert.equal(source.data, header + raw)
  assert.equal(files.get(dest).data, text)
  assert.deepEqual(result.copiedNotes, [{ source, target: files.get(dest), originalText: header + raw, newText: text }])
  const count = files.size
  assert.equal((await copyLegacy(app)).copied, 1)
  assert.equal(files.size, count)
  files.get(dest).data += '后续编辑'
  assert.deepEqual(await copyLegacy(app), { copied: 0, skipped: 1, failed: 0, copiedNotes: [], copiedMedia: [] })
  assert.equal(files.size, count)
})

test('读回字节不一致时不登记成功，重试避开冲突并跨日记复用', async () => {
  const { app, files, note, add } = fixture()
  const original = add('附件/图片.png', [1, 2, 3])
  const data = ['![[图片.png]]', '图片.png']
  note(old, data[0], [data])
  const create = app.vault.createBinary
  app.vault.createBinary = (path, bytes) => create(path, Uint8Array.from([7, 8, 9]).buffer)
  const failed = await copyLegacy(app)
  assert.equal(failed.failed, 1)
  assert.deepEqual(failed.copiedMedia, [])
  assert.equal(files.has(dest), false)
  app.vault.createBinary = create
  note('日记/' + filename + ' (2).md', data[0], [data])
  const saved = await copyLegacy(app)
  assert.equal(saved.copied, 2)
  assert.equal(saved.copiedMedia.length, 1)
  assert.equal(saved.copiedMedia[0].source, original)
  assert.match(saved.copiedMedia[0].target.path, /-2\.png$/)
  assert.equal([...files.keys()].filter(p => p.startsWith('Hidamari/Media/')).length, 2)
})

test('中止、过期索引、缺失附件和日记读回不一致时不返回可清理来源', async () => {
  const { app, files, note } = fixture()
  note(old, '![[缺失.jpg]]', [['![[缺失.jpg]]', '缺失.jpg']])
  const file = note('日记/' + filename + ' (2).md', '内容')
  const count = files.size
  await copyLegacy(app, { live: () => false })
  assert.equal(files.size, count)
  app.vault.read = async f => f.path.startsWith('Hidamari/') ? '' : f.data
  const result = await copyLegacy(app)
  assert.equal(result.failed, 2)
  assert.deepEqual(result.copiedNotes, [])
  assert.deepEqual(result.copiedMedia, [])
  assert.equal(file.data, header + '内容')
})

test('相对笔记链接迁移后指向其他文件时，不写入错链副本', async () => {
  const { app, files, note } = fixture()
  note(old, '[文](../文.md)', [['[文](../文.md)', '../文.md']])
  app.metadataCache.getFirstLinkpathDest = (link, source) => ({ path: source.startsWith('日记/') ? '文.md' : 'Hidamari/文.md' })
  assert.equal((await copyLegacy(app)).failed, 1)
  assert.equal(files.has(dest), false)
})

test('保存旧草稿前一起复制原片和预览，原始附件保留', async () => {
  const { app, add, files } = fixture()
  const { copyDraftMedia } = require('../src/atlas/migrate')
  const original = add('相册/河边.HEIC', [2, 3, 4])
  const preview = add('相册/河边-preview.jpg', [1, 2])
  const current = await copyDraftMedia(app.vault, { original: original.path, preview: preview.path })
  assert.match(current.original, /^Hidamari\/Media\/legacy-\w+\.heic$/)
  assert.equal(current.preview, current.original.replace('.heic', '-preview.jpg'))
  for (const [key, f] of Object.entries({ original, preview })) {
    assert.deepEqual(files.get(current[key]).data, f.data)
    assert.ok(files.has(f.path))
  }
})
