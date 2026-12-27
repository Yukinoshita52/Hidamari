'use strict'

// 通过视图跳过媒体正文，各层偏移都以当前容器为原点，兼容 Uint8Array 切片。
class View extends DataView {
  u8(p) { return this.getUint8(p) }
  u16(p) { return this.getUint16(p, this.le) }
  u32(p) { return this.getUint32(p, this.le) }

  uint(p, n) {
    if (n === 0) return 0
    if (n === 1) return this.u8(p)
    if (n === 2) return this.u16(p)
    if (n === 4) return this.u32(p)
    if (n === 8) {
      const value = this.u32(p) * 0x100000000 + this.u32(p + 4)
      if (Number.isSafeInteger(value)) return value
    }
    throw new RangeError('无效的条目偏移')
  }

  part(p, n = this.byteLength - p) {
    if (p < 0 || n < 0 || n > this.byteLength - p) throw new RangeError('无效的元数据范围')
    return new View(this.buffer, this.byteOffset + p, n)
  }

  text(p = 0, n = this.byteLength - p) {
    if (n > 256 || p < 0 || n < 0 || p + n > this.byteLength) return ''
    let value = ''
    for (let i = p; i < p + n && this.u8(i); i++) value += String.fromCharCode(this.u8(i))
    return value
  }
}

function timestamp(value, zone = '') {
  const m = /^(\d{4})[:-](\d\d)[:-](\d\d)[T ](\d\d:\d\d:\d\d)(?:\.\d+)?(Z|[+-]\d\d:?\d\d)?$/.exec(value.trim())
  if (!m || m[1] === '0000') return {}
  const capturedAt = m[1] + '-' + m[2] + '-' + m[3] + 'T' + m[4]
  const date = new Date(capturedAt + 'Z')
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 19) !== capturedAt) return {}
  zone = m[5] || zone.trim()
  if (zone === 'Z') zone = '+00:00'
  const z = /^([+-])(\d\d):?(\d\d)$/.exec(zone)
  if (!z || +z[2] > 14 || +z[3] > 59 || (+z[2] === 14 && +z[3])) return { capturedAt }
  return { capturedAt, offset: z[1] + z[2] + ':' + z[3] }
}

function position(lat, lon) {
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat: lat || 0, lon: lon || 0 } : {}
}

function tiff(v) {
  if (v.text(0, 2) === 'II') v.le = true
  else if (v.text(0, 2) !== 'MM') return {}
  if (v.byteLength < 8 || v.u16(2) !== 42) return {}

  function directory(p) {
    const tags = new Map()
    if (!p || p < 8 || p + 2 > v.byteLength) return tags
    const count = v.u16(p)
    if (count > 4096 || p + 2 + count * 12 > v.byteLength) return tags
    for (let i = 0, e = p + 2; i < count; i++, e += 12) tags.set(v.u16(e), e)
    return tags
  }

  function child(root, id) {
    const e = root.get(id)
    return directory(e && v.u16(e + 2) === 4 && v.u32(e + 4) === 1 && v.u32(e + 8))
  }

  function ascii(tags, id) {
    const e = tags.get(id)
    if (!e || v.u16(e + 2) !== 2) return ''
    const n = v.u32(e + 4)
    return v.text(n <= 4 ? e + 8 : v.u32(e + 8), n).trim()
  }

  const root = directory(v.u32(4))
  const exif = child(root, 0x8769)
  const gps = child(root, 0x8825)

  function degrees(id, refs) {
    const ref = ascii(gps, id - 1).toUpperCase()
    const e = gps.get(id)
    if (ref.length !== 1 || !refs.includes(ref) || !e || v.u16(e + 2) !== 5 || v.u32(e + 4) !== 3) return NaN
    const p = v.u32(e + 8)
    if (p < 8 || p + 24 > v.byteLength) return NaN
    const rational = i => v.u32(i) / v.u32(i + 4)
    const d = rational(p), m = rational(p + 8), s = rational(p + 16)
    if (m >= 60 || s >= 60) return NaN
    return (ref === refs[0] ? 1 : -1) * (d + m / 60 + s / 3600)
  }

  const result = position(degrees(2, 'NS'), degrees(4, 'EW'))
  for (const [tags, id, offsetId] of [[exif, 0x9003, 0x9011], [exif, 0x9004, 0x9012], [root, 0x0132, 0x9010]]) {
    const time = timestamp(ascii(tags, id), ascii(exif, offsetId))
    if (time.capturedAt) return Object.assign(result, time)
  }
  return result
}

function jpeg(v) {
  const result = {}
  let p = 2
  while (p + 4 <= v.byteLength && v.u8(p++) === 0xff) {
    while (p < v.byteLength && v.u8(p) === 0xff) p++
    if (p + 3 > v.byteLength) break
    const code = v.u8(p++)
    if (code === 0xda || code === 0xd9) break
    if (code === 1 || (code >= 0xd0 && code <= 0xd8)) continue
    const n = v.u16(p)
    if (n < 2 || n > v.byteLength - p) break
    if (code === 0xe1 && n >= 8 && v.u32(p + 2) === 0x45786966 && v.u16(p + 6) === 0) {
      Object.assign(result, tiff(v.part(p + 8, n - 8)))
      if (result.lat !== undefined && result.capturedAt) break
    }
    p += n
  }
  return result
}

function png(v) {
  for (let p = 8; p + 12 <= v.byteLength;) {
    const n = v.u32(p)
    if (n + 12 > v.byteLength - p || v.text(p + 4, 4) === 'IEND') break
    if (v.text(p + 4, 4) === 'eXIf') return tiff(v.part(p + 8, n))
    p += n + 12
  }
  return {}
}

// ISO BMFF 的长度包含头部，可以直接跳过压缩图像和视频。
function * boxes(v, p = 0) {
  for (let i = 0; i < 16384 && p + 8 <= v.byteLength; i++) {
    const size = v.u32(p)
    const header = size === 1 ? 16 : 8
    const n = size === 1 ? v.uint(p + 8, 8) : size || v.byteLength - p
    if (n < header || n > v.byteLength - p) break
    yield { type: v.text(p + 4, 4), index: v.u32(p + 4), body: v.part(p + header, n - header) }
    p += n
  }
}

function exifId(info) {
  for (const { type, body } of boxes(info, info.u8(0) ? 8 : 6)) {
    if (type !== 'infe' || body.byteLength < 12) continue
    const version = body.u8(0)
    const width = version === 2 ? 2 : 4
    if ((version === 2 || version === 3) && body.text(6 + width, 4) === 'Exif') return body.uint(4, width)
  }
}

function heif(file, loc, id, idat) {
  const version = loc.u8(0)
  if (version > 2 || id === undefined) return {}
  const offsetSize = loc.u8(4) >> 4, lengthSize = loc.u8(4) & 15
  const baseSize = loc.u8(5) >> 4, indexSize = version ? loc.u8(5) & 15 : 0
  const width = version === 2 ? 4 : 2
  let p = 6
  function next(n) {
    const value = loc.uint(p, n)
    p += n
    return value
  }
  const count = next(width)
  for (let i = 0; i < count && i < 16384; i++) {
    const item = next(width)
    const method = version ? next(2) & 15 : 0
    const external = next(2)
    const base = next(baseSize)
    const extentCount = next(2)
    if (item !== id) {
      p += extentCount * (indexSize + offsetSize + lengthSize)
      continue
    }
    const source = method === 0 ? file : method === 1 ? idat : null
    if (!source || external || !extentCount || extentCount > 256) return {}
    const parts = []
    let total = 0
    for (let j = 0; j < extentCount; j++) {
      p += indexSize
      const start = base + next(offsetSize)
      const length = next(lengthSize) || source.byteLength - start
      parts.push(source.part(start, length))
      total += length
    }
    let exif = parts[0]
    if (parts.length > 1) {
      if (total > 2 * 1024 * 1024) return {}
      const joined = new Uint8Array(total)
      let cursor = 0
      for (const part of parts) {
        joined.set(new Uint8Array(part.buffer, part.byteOffset, part.byteLength), cursor)
        cursor += part.byteLength
      }
      exif = new View(joined.buffer)
    }
    // HEIF 的 TIFF 偏移以四字节偏移字段的末尾为原点。
    return tiff(exif.part(4 + exif.u32(0)))
  }
  return {}
}

function iso6709(text) {
  const match = /^([+-])(\d{2}(?:\d{2}){0,2}(?:\.\d+)?)([+-])(\d{3}(?:\d{2}){0,2}(?:\.\d+)?)(?:[+-]\d+(?:\.\d+)?)?(?:CRS[A-Za-z0-9.]+)?\/?$/.exec(text.trim())
  if (!match) return {}
  function parse(sign, value, width) {
    const extra = value.split('.')[0].length - width
    const d = extra ? +value.slice(0, width) : +value
    const m = extra ? +value.slice(width, extra === 4 ? width + 2 : undefined) : 0
    const s = extra === 4 ? +value.slice(width + 2) : 0
    return m >= 60 || s >= 60 ? NaN : (sign === '-' ? -1 : 1) * (d + m / 60 + s / 3600)
  }
  return position(parse(match[1], match[2], 2), parse(match[3], match[4], 3))
}

function quickTime(keys, items) {
  const result = {}
  const wanted = new Map()
  let index = 0
  for (const { type, body } of boxes(keys, 8)) {
    index++
    if (type !== 'mdta') continue
    const key = body.text().toLowerCase()
    if (key === 'com.apple.quicktime.location.iso6709' || key === 'com.apple.quicktime.creationdate') wanted.set(index, key)
  }
  for (const entry of boxes(items)) {
    const key = wanted.get(entry.index)
    if (!key) continue
    for (const { type, body } of boxes(entry.body)) {
      if (type !== 'data') continue
      const value = body.text(8)
      Object.assign(result, key.endsWith('creationdate') ? timestamp(value) : iso6709(value))
    }
  }
  return result
}

function bmff(file) {
  const result = {}
  let utc
  function visit(v, level) {
    for (const { type, body } of boxes(v)) {
      try {
        if (type === 'meta') {
          const children = new Map()
          for (const entry of boxes(body, body.u32(0) === 0 ? 4 : 0)) children.set(entry.type, entry.body)
          if (children.has('iinf') && children.has('iloc')) {
            Object.assign(result, heif(file, children.get('iloc'), exifId(children.get('iinf')), children.get('idat')))
          }
          if (children.has('keys') && children.has('ilst')) {
            Object.assign(result, quickTime(children.get('keys'), children.get('ilst')))
          }
        } else if (type === '©xyz' && body.byteLength >= 4) {
          Object.assign(result, iso6709(body.text(4, body.u16(0))))
        } else if (type === 'mvhd' && body.u8(0) <= 1) {
          const seconds = body.uint(4, body.u8(0) ? 8 : 4)
          if (seconds && seconds < 255485232000) utc = new Date((seconds - 2082844800) * 1000)
        } else if (level < 2 && (type === 'moov' || type === 'udta')) {
          visit(body, level + 1)
        }
      } catch (error) {
        if (!(error instanceof RangeError)) throw error
      }
    }
  }
  visit(file, 0)
  if (utc && !result.capturedAt) Object.assign(result, timestamp(utc.toISOString()))
  return result
}

function parseMetadata(data) {
  try {
    const v = ArrayBuffer.isView(data)
      ? new View(data.buffer, data.byteOffset, data.byteLength)
      : new View(data)
    if (v.byteLength < 8) return {}
    if (v.u16(0) === 0xffd8) return jpeg(v)
    if (v.u32(0) === 0x89504e47 && v.u32(4) === 0x0d0a1a0a) return png(v)
    if (v.u16(0) === 0x4949 || v.u16(0) === 0x4d4d) return tiff(v)
    return bmff(v)
  } catch (error) {
    if (error instanceof RangeError || error instanceof TypeError) return {}
    throw error
  }
}

module.exports = { parseMetadata }
