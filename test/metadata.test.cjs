'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { parseMetadata } = require('../src/atlas/metadata')

const bytes = (...parts) => Buffer.concat(parts.map(s => Buffer.isBuffer(s) ? s : Buffer.from(s, 'latin1')))
function num(n, width = 4) {
  const b = Buffer.alloc(width)
  b.writeUIntBE(n, 0, width)
  return b
}
function box(type, ...values) {
  const body = bytes(...values)
  return bytes(num(body.length + 8), type, body)
}

const expected = { lat: -12.5, lon: -123.25, capturedAt: '2024-02-29T08:09:10', offset: '+08:00' }

function tiff(le) {
  const b = Buffer.alloc(224)
  const set = (p, n, w = 4) => le ? b.writeUIntLE(n, p, w) : b.writeUIntBE(n, p, w)
  function directory(p, entries) {
    set(p, entries.length, 2)
    p += 2
    for (const [id, type, count, value] of entries) {
      set(p, id, 2)
      set(p + 2, type, 2)
      set(p + 4, count)
      if (typeof value === 'string') b.write(value, p + 8)
      else set(p + 8, value)
      p += 12
    }
  }
  b.write(le ? 'II' : 'MM')
  set(2, 42, 2)
  set(4, 8)
  directory(8, [[0x8769, 4, 1, 40], [0x8825, 4, 1, 72]])
  directory(40, [[0x9003, 2, 20, 128], [0x9011, 2, 7, 148]])
  directory(72, [[1, 2, 2, 'S'], [2, 5, 3, 160], [3, 2, 2, 'W'], [4, 5, 3, 184]])
  b.write('2024:02:29 08:09:10', 128)
  b.write('+08:00', 148)
  ;[12, 1, 30, 1, 0, 1, 123, 1, 30, 2, 0, 1].forEach((n, i) => set(160 + i * 4, n))
  return b
}

function jpeg() {
  const image = tiff(true)
  return bytes([255, 216, 255, 224, 0, 2, 255, 225], num(image.length + 8, 2), 'Exif\0\0', image, [255, 217])
}

test('JPEG、PNG 和大小端 TIFF 读取拍摄地时间、时区及南纬西经', () => {
  const image = tiff(false)
  const png = bytes([137, 80, 78, 71, 13, 10, 26, 10], num(image.length), 'eXIf', image, num(0))
  for (const b of [image, tiff(true), jpeg(), png]) {
    assert.deepEqual(parseMetadata(bytes('prefix', b, 'suffix').subarray(6, 6 + b.length)), expected)
    assert.deepEqual(parseMetadata(Uint8Array.from(b).buffer), expected)
  }
})

test('拒绝无效坐标与日期，保留独立有效字段', () => {
  for (const [pos, value] of [[164, 0], [160, 90], [184, 181], [168, 60], [94, 0xffffffff]]) {
    const image = tiff(false)
    image.writeUInt32BE(value, pos)
    assert.deepEqual(parseMetadata(image), { capturedAt: expected.capturedAt, offset: expected.offset })
  }
  const image = tiff(false)
  image.write('2023', 128)
  assert.deepEqual(parseMetadata(image), { lat: expected.lat, lon: expected.lon })
  image.write('X', 82)
  assert.deepEqual(parseMetadata(image), {})
})

function heic(fragmented) {
  const exif = bytes(num(6), 'Exif\0\0', tiff(false))
  const info = box('iinf', num(0), num(1, 2), box('infe', num(2 << 24), num(42, 2), num(0, 2), 'Exif\0'))
  const ftyp = box('ftyp', 'heic', num(0))
  const mdat = box('mdat', 'skip', fragmented ? '' : exif)
  const extents = fragmented
    ? bytes(num(2, 2), num(0), num(35), num(37), num(exif.length - 35))
    : bytes(num(1, 2), num(ftyp.length + 12), num(exif.length))
  const loc = box('iloc', num(1 << 24), [0x44, 0], num(1, 2), num(42, 2), num(+fragmented, 2), num(0, 2), extents)
  const data = fragmented ? box('idat', exif.subarray(0, 35), 'xx', exif.subarray(35)) : ''
  return bytes(ftyp, mdat, box('meta', num(0), info, loc, data))
}

test('HEIC 解析文件偏移和分片 idat 偏移，按 Exif 条目定位 TIFF', () => {
  assert.deepEqual(parseMetadata(heic(false)), expected)
  assert.deepEqual(parseMetadata(heic(true)), expected)
})

function mov(location, full = false) {
  const key = name => box('mdta', 'com.apple.quicktime.' + name)
  const data = (i, value) => box(num(i), box('data', num(1), num(0), value))
  const keys = box('keys', num(0), num(3), key('model'), key('location.ISO6709'), key('creationdate'))
  const items = box('ilst', data(3, expected.capturedAt + '.456+0800'), data(1, '+11.2+022.5/'), data(2, location))
  return box('moov', box('mvhd', num(0), num(2082844800)), box('meta', full ? num(0) : '', keys, items))
}

test('QuickTime 按键名和索引读取 ISO 6709 及拍摄地时间，忽略无关字符串', () => {
  assert.deepEqual(parseMetadata(mov('-12.5-123.25+12.000/')), expected)
  assert.deepEqual(parseMetadata(mov('-123000-1231500/', true)), expected)
  assert.deepEqual(parseMetadata(mov('+00.0+000.0/')), { ...expected, lat: 0, lon: 0 })
  for (const invalid of ['+91.0+100.0/', '+00.0-180.5/', 'bad']) {
    assert.equal(parseMetadata(mov(invalid)).lat, undefined)
  }
})

test('兼容旧版 ©xyz，缺少拍摄时间时保留 mvhd 的 UTC 时区', () => {
  const value = '-12.5-123.25/'
  const xyz = box('©xyz', num(value.length, 2), num(0, 2), value)
  for (const version of [0, 1]) {
    const header = box('mvhd', num(version << 24), num(1, 4), ...(version ? [num(1)] : []))
    const actual = parseMetadata(box('moov', header, box('udta', xyz)))
    assert.equal(actual.lat, expected.lat)
    assert.equal(actual.lon, expected.lon)
    assert.equal(actual.offset, '+00:00')
    assert.equal(actual.capturedAt, version ? '2040-02-06T06:28:17' : '1904-01-01T00:00:01')
  }
})

test('截断、错误尺寸与伪装在媒体正文中的坐标不会导致异常或误读', () => {
  for (const input of [tiff(false), jpeg(), heic(true), mov('+00.0+000.0/')]) {
    for (let i = 0; i < input.length; i++) assert.doesNotThrow(() => parseMetadata(input.subarray(0, i)))
  }
  for (const input of [box('mdat', mov('-12.5-123.25/')), bytes(num(1), 'meta', Buffer.alloc(8, 255)), Buffer.alloc(20)]) {
    assert.deepEqual(parseMetadata(input), {})
  }
})
