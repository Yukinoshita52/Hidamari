'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { retire, verifyCopies } = require('../src/atlas/transfer')

const live = () => true

function fixture() {
  const files = new Map(), caches = new Map(), resolvedLinks = {}, trashed = [], reads = new Set()
  const header = '---\ndate: 2024-02-29\ntime: "10:20:30"\n---\n\n'
  function file(path, data) {
    const name = path.split('/').pop()
    const item = { path, name, extension: name.split('.').pop(), basename: name.slice(0, name.lastIndexOf('.')),
      data, stat: { mtime: 123, ctime: 123, size: typeof data === 'string' ? Buffer.byteLength(data) : data.byteLength } }
    files.set(path, item)
    return item
  }
  function note(path, dest) {
    const original = '![[' + dest.path + ']]'
    const f = file(path, header + original + '\n\n月光🌙\n')
    const offset = header.length
    caches.set(f, {
      frontmatter: { date: '2024-02-29', time: '10:20:30' },
      frontmatterPosition: { end: { offset: offset - 2 } },
      embeds: [{ original, link: dest.path, position: { start: { offset }, end: { offset: offset + original.length } } }]
    })
    resolvedLinks[path] = { [dest.path]: 1 }
    return f
  }
  const photo = file('附件/海边.png', Uint8Array.from([1, 10, 99]).buffer)
  const copy = file('Hidamari/Media/legacy-01234567.png', photo.data.slice(0))
  const source = note('日记/2024-02-29 102030.md', photo)
  const target = note('Hidamari/Entries/2024-02-29 102030.md', copy)
  const result = {
    copied: 1, skipped: 0, failed: 0,
    copiedNotes: [{ source, target, originalText: source.data, newText: target.data }],
    copiedMedia: [{ source: photo, target: copy }]
  }
  const app = {
    vault: {
      getFileByPath: path => files.get(path) || null,
      getAbstractFileByPath: path => files.get(path) || null,
      getMarkdownFiles: () => [...files.values()].filter(f => f.extension === 'md'),
      getFiles: () => [...files.values()],
      read: async f => { reads.add(f); return f.data },
      readBinary: async f => { reads.add(f); return f.data.slice(0) },
      async trash(f, system) {
        assert.equal(system, false)
        assert.ok([source, photo].includes(f))
        for (const item of [source, target, photo, copy]) assert.ok(reads.has(item), '移入回收站前应读回全部来源和副本')
        assert.ok(files.delete(f.path))
        trashed.push(f)
      }
    },
    metadataCache: {
      getFileCache: f => caches.get(f) || null,
      getFirstLinkpathDest: link => files.get(link) || null,
      resolvedLinks, unresolvedLinks: {}
    },
    loadLocalStorage: () => null
  }
  return { app, files, caches, note, source, target, photo, copy, trashed, result }
}

test('全部正文、链接和字节验证通过后，先回收旧日记才回收无人引用的媒体', async () => {
  const f = fixture()
  assert.equal(await retire(f.app, f.result, live), 2)
  assert.deepEqual(f.trashed, [f.source, f.photo])
  assert.ok(f.files.has(f.target.path) && f.files.has(f.copy.path))
})

test('其他笔记或草稿共享的附件保留，仍被引用的旧日记和附件一并保留', async () => {
  for (const key of ['note', 'original', 'preview', 'source']) {
    const f = fixture()
    if (key === 'note' || key === 'source') f.note('其他.md', key === 'source' ? f.source : f.photo)
    else f.app.loadLocalStorage = () => ({ media: [{ [key]: f.photo.path }] })
    await retire(f.app, f.result, live)
    assert.ok(f.files.has(f.photo.path))
    if (key === 'source') assert.ok(f.files.has(f.source.path))
  }
})

test('任一端正文或原始字节变化、空附件、部分复制失败、中途取消时均不回收', async () => {
  for (const key of ['source', 'target', 'photo', 'copy', 'empty', 'failed', 'cancel']) {
    const f = fixture()
    if (key === 'source' || key === 'target') f[key].data += '编辑'
    if (key === 'photo' || key === 'copy') new Uint8Array(f[key].data)[2] ^= 1
    if (key === 'empty') f.photo.data = f.copy.data = new ArrayBuffer(0)
    if (key === 'failed') f.result.failed = 1
    assert.equal(await retire(f.app, f.result, () => key !== 'cancel'), 0, key)
    assert.deepEqual(f.trashed, [])
  }
})

test('索引缺失、迁移后链接仍指向旧文件或无法解析时，保留来源', async () => {
  for (const key of ['source', 'target', 'wrong', 'missing', 'unindexed']) {
    const f = fixture()
    if (key === 'source' || key === 'target') f.caches.delete(f[key])
    if (key === 'wrong') f.caches.get(f.target).embeds[0].link = f.photo.path
    if (key === 'missing') f.caches.get(f.target).embeds[0].link = 'missing.png'
    if (key === 'unindexed') {
      f.caches.get(f.source).embeds = []
      f.caches.get(f.target).embeds = []
    }
    assert.equal(await verifyCopies(f.app, f.result, live), false, key)
    assert.deepEqual(f.trashed, [])
  }
})

test('无法确认反向引用时保留来源', async () => {
  const f = fixture()
  delete f.app.metadataCache.resolvedLinks
  assert.equal(await retire(f.app, f.result, live), 0)
  assert.deepEqual(f.trashed, [])
})

test('读回期间附件变化时，首次回收前停止整批清理', async () => {
  const f = fixture()
  const read = f.app.vault.readBinary
  f.app.vault.readBinary = async file => {
    const bytes = await read(file)
    if (file === f.copy) f.photo.stat.mtime++
    return bytes
  }
  assert.equal(await retire(f.app, f.result, live), 0)
  assert.deepEqual(f.trashed, [])
})

test('反向索引存在但为空且另有笔记尚未编入索引时，保留共享媒体', async () => {
  const f = fixture()
  const other = f.note('未完成索引.md', f.photo)
  f.caches.delete(other)
  f.app.metadataCache.resolvedLinks = {}
  await retire(f.app, f.result, live)
  assert.ok(f.files.has(f.photo.path))
})

test('反向索引滞后时仍保护正文、嵌入和属性中的共享附件', async () => {
  for (const key of ['links', 'embeds', 'frontmatterLinks']) {
    const f = fixture()
    const other = f.note('其他.md', f.photo)
    f.caches.set(other, { [key]: [{ link: f.photo.path }] })
    delete f.app.metadataCache.resolvedLinks[other.path]
    assert.equal(await retire(f.app, f.result, live), 1)
    assert.deepEqual(f.trashed, [f.source])
  }
})

test('回收日记后中断可再次核验附件，新引用和变化的副本阻止回收', async () => {
  const { resumeMedia } = require('../src/atlas/transfer')
  for (const variant of ['safe', 'shared', 'edited']) {
    const f = fixture()
    const store = new Map()
    f.app.saveLocalStorage = (key,value) => store.set(key,value)
    f.app.loadLocalStorage = key => store.get(key)
    assert.equal(await retire(f.app, f.result, () => !f.trashed.length), 1)
    const links = f.app.metadataCache.resolvedLinks
    f.app.metadataCache.resolvedLinks = {}
    await assert.rejects(resumeMedia(f.app, live), /Index not ready/)
    f.app.metadataCache.resolvedLinks = links
    if (variant === 'shared') f.note('新笔记.md', f.photo)
    if (variant === 'edited') new Uint8Array(f.copy.data)[0]++
    assert.equal(await resumeMedia(f.app, live), variant === 'safe' ? 1 : 0)
    assert.equal(f.files.has(f.photo.path), variant !== 'safe')
  }
})
