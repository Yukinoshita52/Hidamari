'use strict'

const entries = 'Hidamari/Entries'
const media = 'Hidamari/Media'
const legacy = /^日记\/(\d{4}-\d{2}-\d{2}) (\d{2})(\d{2})(\d{2})(?: \((?:[2-9]|[1-9]\d+)\))?\.md$/
const { mediaType: supported } = require('../diary/entry')

function matches(path, fields) {
  const m = legacy.exec(path)
  if (!m || !fields || fields.date !== m[1] || fields.time !== m.slice(2).join(':')) return false
  if (!Object.keys(fields).every(key => ['date', 'time', 'mood', 'position'].includes(key))) return false
  if (fields.mood !== undefined && typeof fields.mood !== 'string') return false
  const iso = fields.date + 'T' + fields.time + 'Z'
  const date = new Date(iso)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 19) === iso.slice(0, -1)
}

function legacyFiles(app) {
  const files = app.vault.getFolderByPath ? app.vault.getFolderByPath('日记')?.children || [] : app.vault.getMarkdownFiles()
  return files.filter(file => legacy.test(file.path) &&
    matches(file.path, app.metadataCache.getFileCache(file)?.frontmatter))
}

// 路径代号仅用于稳定命名。复用既有文件前仍逐字节核对，不能靠代号判断内容相同。
function mediaName(path) {
  const extension = path.slice(path.lastIndexOf('.')).toLowerCase()
  const stem = path.slice(0, -extension.length)
  const preview = extension === '.jpg' && /-preview(?: \d+)?$/i.test(stem)
  const base = preview ? stem.replace(/-preview(?: \d+)?$/i, '') : stem
  let hash = 2166136261
  for (let i = 0; i < base.length; i++) hash = Math.imul(hash ^ base.charCodeAt(i), 16777619)
  return { base, prefix: 'legacy-' + (hash >>> 0).toString(16).padStart(8, '0'), suffix: (preview ? '-preview' : '') + extension }
}

function refs(app, file, cache, raw, dest) {
  const links = [...(cache.embeds || []), ...(cache.links || [])]
    .sort((a, b) => a.position.start.offset - b.position.start.offset)
  const result = []
  for (const ref of links) {
    const link = ref.link.split('#')[0]
    if (!link || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(link)) continue
    let decoded = link
    try { decoded = decodeURIComponent(link) } catch { /* 文件名可包含单独的百分号。 */ }
    if (!supported.test(decoded) && !supported.test(link)) {
      const resolve = from => app.metadataCache.getFirstLinkpathDest(link, from) ||
        app.metadataCache.getFirstLinkpathDest(decoded, from)
      if (resolve(file.path)?.path !== resolve(dest)?.path || /^(?:\.\.?\/)/.test(decoded) && !resolve(file.path)) {
        throw Error('Link target would change')
      }
      continue
    }
    const target = app.metadataCache.getFirstLinkpathDest(link, file.path) ||
      (decoded !== link && app.metadataCache.getFirstLinkpathDest(decoded, file.path))
    if (!target || !supported.test(target.path) || app.vault.getFileByPath(target.path)?.path !== target.path ||
        target.path.startsWith('Hidamari/')) throw Error('Missing or managed media')
    const start = ref.position.start.offset
    const end = ref.position.end.offset
    if (start < (result[result.length - 1]?.end || 0) || raw.slice(start, end) !== ref.original) throw Error('Stale index')
    result.push({ start, end, original: ref.original, target })
  }
  return result
}

// 保留 generateMarkdownLink 生成的链接样式、别名、尺寸及标题。显式路径避免同名文件抢占短链接。
function rewrite(original, path) {
  const wiki = /^(!?\[\[)[^|#\]]+((?:[#|][\s\S]*)?\]\])$/.exec(original)
  if (wiki) return wiki[1] + path + wiki[2]
  const angle = /^(!?\[[\s\S]*?\]\(\s*<)([^>]+)(>[\s\S]*\))$/.exec(original)
  const md = angle || /^(!?\[[\s\S]*?\]\(\s*<?)([^\s>]+?)(>?\s*(?:(?:"[^"]*"|'[^']*')\s*)?\))$/.exec(original)
  if (!md) throw Error('Unsupported media link')
  const fragment = md[2].indexOf('#')
  return md[1] + '../' + path.slice('Hidamari/'.length) + (fragment < 0 ? '' : md[2].slice(fragment)) + md[3]
}

async function same(vault, source, dest) {
  const a = new Uint8Array(source)
  const b = new Uint8Array(await vault.readBinary(dest))
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

async function ensure(vault, path, check) {
  check()
  if (!vault.getAbstractFileByPath(path)) await vault.createFolder(path)
}

// 同一原片及预览图共用主文件名。先确认整组无冲突，再逐个复制，避免常驻多份视频。
async function copyGroup(vault, group, check) {
  for (let i = 1; i <= 10000; i++) {
    let conflict = false
    for (const item of group) {
      check()
      item.path = media + '/' + item.prefix + (i === 1 ? '' : '-' + i) + item.suffix
      const existing = vault.getAbstractFileByPath(item.path)
      item.target = null
      if (!existing) continue
      if (!vault.getFileByPath(item.path) || !await same(vault, await vault.readBinary(item.source), existing)) {
        conflict = true
        break
      }
      item.target = existing
    }
    if (conflict) continue
    for (const item of group) {
      check()
      if (item.target) continue
      const data = await vault.readBinary(item.source)
      check()
      const dest = await vault.createBinary(item.path, data)
      if (!await same(vault, data, dest)) throw Error('Media verification failed')
      item.target = dest
    }
    return
  }
  throw Error('No free name')
}

async function copyOne(app, file, check) {
  const { vault, metadataCache } = app
  const source = file.path
  const path = entries + '/' + source.slice('日记/'.length)
  const raw = await vault.read(file)
  const cache = metadataCache.getFileCache(file)
  const header = /^\uFEFF?---\r?\ndate: (\d{4}-\d\d-\d\d)\r?\ntime: "(\d\d:\d\d:\d\d)"\r?\n(?:mood: "[^\r\n]*"\r?\n)?---(?:\r?\n|$)/.exec(raw)
  if (!matches(source, cache?.frontmatter) || !header ||
      header[1] !== cache.frontmatter.date || header[2] !== cache.frontmatter.time) throw Error('Changed entry')
  if (!raw.slice(header[0].length).trim() && !cache.frontmatter.mood) return false
  const links = refs(app, file, cache, raw, path)
  const assets = new Map(), groups = new Map()
  for (const { target } of links) {
    if (assets.has(target.path)) continue
    const item = { ...mediaName(target.path), source: target }
    const group = groups.get(item.base) || []
    if (group.some(other => other.suffix === item.suffix)) throw Error('Ambiguous media pair')
    group.push(item)
    groups.set(item.base, group)
    assets.set(target.path, item)
  }
  await ensure(vault, 'Hidamari', check)
  await ensure(vault, entries, check)
  if (links.length) await ensure(vault, media, check)
  for (const group of groups.values()) await copyGroup(vault, group, check)
  let text = '', cursor = 0
  for (const ref of links) {
    text += raw.slice(cursor, ref.start) + rewrite(ref.original, assets.get(ref.target.path).path)
    cursor = ref.end
  }
  text += raw.slice(cursor)
  if (source !== file.path || await vault.read(file) !== raw) throw Error('Changed entry')
  check()
  const existing = vault.getAbstractFileByPath(path)
  if (existing && (!vault.getFileByPath(path) || await vault.read(existing) !== text)) return false
  const target = existing || await vault.create(path, text)
  if (await vault.read(target) !== text) throw Error('Entry verification failed')
  return {
    note: { source: file, target, originalText: raw, newText: text },
    media: Array.from(assets.values(), item => ({ source: item.source, target: item.target }))
  }
}

async function copyLegacy(app, { progress = () => {}, live = () => true } = {}) {
  const files = legacyFiles(app)
  const summary = { copied: 0, skipped: 0, failed: 0, copiedNotes: [], copiedMedia: [] }
  const verified = new Set()
  const stopped = Error('Stopped')
  const check = () => { if (!live()) throw stopped }
  for (let i = 0; i < files.length && live(); i++) {
    try {
      const copied = await copyOne(app, files[i], check)
      if (!copied) summary.skipped++
      else {
        summary.copied++
        summary.copiedNotes.push(copied.note)
        for (const pair of copied.media) {
          if (verified.has(pair.source.path)) continue
          verified.add(pair.source.path)
          summary.copiedMedia.push(pair)
        }
      }
    } catch (error) {
      if (error === stopped) break
      summary.failed++
    }
    if (live()) progress(i + 1, files.length)
  }
  return summary
}

async function copyDraftMedia(vault, item) {
  const source = vault.getFileByPath(item.original)
  if (!source || !supported.test(source.path)) throw Error('Missing attachment')
  const preview = item.preview && vault.getFileByPath(item.preview)
  if (source.path.startsWith(media + '/') && (!preview || preview.path.startsWith(media + '/'))) return item
  const group = [{ ...mediaName(source.path), source }]
  if (preview) {
    if (!/\.jpg$/i.test(preview.path)) throw Error('Invalid preview')
    group.push({ source: preview, prefix: group[0].prefix, suffix: '-preview.jpg' })
  }
  await ensure(vault, media, () => {})
  await copyGroup(vault, group, () => {})
  return { original: group[0].path, preview: group[1]?.path }
}

module.exports = { legacyFiles, copyLegacy, copyDraftMedia }
