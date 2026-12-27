'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { createMap } = require('../src/atlas/map')

function setup(t, dark = false) {
  const frames = new Set(), listeners = new Map(), labels = [], picks = [], selections = [], views = []
  let base = null, zoom, removed = false, disconnected = false, resized
  const ctx = new Proxy({
    createRadialGradient() { return { addColorStop() {} } },
    fillText(label) { labels.push(label) },
  }, { get(target, key) { return target[key] || (() => {}) } })
  const canvas = {
    style: {}, setAttribute() {}, getContext: () => ctx,
    addEventListener: (type, handler) => listeners.set(type, handler),
    removeEventListener: type => listeners.delete(type),
    getBoundingClientRect: () => ({ top: 0, left: 0 }),
    remove() { removed = true },
  }
  const env = {
    window: { devicePixelRatio: 2, addEventListener() {}, removeEventListener() {} },
    document: { createElement: () => canvas },
    requestAnimationFrame: fn => { frames.add(fn); return fn },
    cancelAnimationFrame: fn => frames.delete(fn),
    ResizeObserver: class {
      constructor(fn) { resized = fn }
      observe() {}
      disconnect() { disconnected = true }
    },
  }
  const prev = Object.keys(env).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
  Object.assign(globalThis, env)
  t.after(() => {
    for (const [key, descriptor] of prev) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
  })
  const container = { clientWidth: 800, clientHeight: 500, appendChild() {} }
  const map = createMap(container, {
    dark,
    land: [[[75, 30], [135, 35], [-50, 15], [75, 30]]],
    drawBase(_, view) { views.push(view); base = view; return false },
    onZoom(z) { zoom = z },
    onPick(id) { picks.push(id) },
    onLasso(ids) { selections.push(ids) },
  })
  function draw() {
    base = null
    labels.length = 0
    for (const fn of frames) {
      frames.delete(fn)
      fn()
    }
    return base
  }
  function pointer(type, x, y, pointerId = 1) {
    listeners.get(type)({ type, clientX: x, clientY: y, pointerId, button: 0 })
  }
  function click(x, y) {
    pointer('pointerdown', x, y)
    pointer('pointerup', x, y)
  }
  return { map, draw, click, pointer, labels, picks, selections, views, zoom: () => zoom, listeners,
    resize(w, h) { container.clientWidth = w; container.clientHeight = h; resized() },
    disposed: () => removed && disconnected && !frames.size && !listeners.size }
}

const tokyo = { id: 't', lat: 35.68, lon: 139.76 }

test('地图自动定位首批数据，更新选择后保留视野，支持返回地球和释放资源', t => {
  const h = setup(t, true)
  h.map.update([])
  assert.equal(h.draw(), null)
  h.map.update([tokyo])
  const first = h.draw()
  assert.ok(Math.abs(first.centerLat - tokyo.lat) < 1e-7)
  h.click(400, 250)
  assert.deepEqual(h.picks, ['t'])
  h.pointer('pointerdown', 300, 250)
  h.pointer('pointermove', 360, 280)
  h.pointer('pointerup', 360, 280)
  const moved = h.draw()
  assert.ok(moved.centerLon < first.centerLon && moved.centerLat > first.centerLat)
  h.map.update([tokyo], ['t'])
  assert.equal(h.draw().centerLon, moved.centerLon)
  h.map.zoom(-30)
  assert.equal(h.draw(), null)
  assert.equal(h.views.at(-1), null)
  h.resize(500, 800)
  assert.equal(h.draw(), null)
  h.map.fit()
  assert.equal(h.draw().width, 500)
  h.map.invalidate()
  h.map.destroy()
  assert.ok(h.disposed())
})

test('地图按最近经度副本展示跨日期变更线的路线，支持圈选和取消', t => {
  const h = setup(t)
  const points = [{ id: 'a', lat: 32, lon: 179.6 }, { id: 'b', lat: 32, lon: -179.6 }]
  h.map.update(points, [], ['b', 'a'])
  const view = h.draw()
  assert.ok(Math.abs(Math.abs(view.centerLon) - 180) < 1e-7)
  assert.deepEqual(h.labels.slice(0, 2), ['1', '2'])
  const [x, y] = view.project(179.6, 32)
  assert.ok(x > 0 && x < 400)
  h.map.setLasso(true)
  for (const end of ['pointercancel', 'pointerup']) {
    h.pointer('pointerdown', x - 25, y - 25)
    h.pointer('pointermove', x + 25, y - 25)
    h.pointer('pointermove', x + 25, y + 25)
    h.pointer('pointermove', x - 25, y + 25)
    h.pointer(end, x - 25, y - 25)
  }
  assert.deepEqual(h.selections, [['a']])
  h.map.destroy()
})

test('地图点击聚合点放大，同一坐标到达最大缩放后可切换选择', t => {
  const h = setup(t)
  const points = [tokyo, { ...tokyo, id: 'u' }]
  h.map.update(points)
  const initial = h.draw().zoom
  assert.ok(h.labels.includes('2'))
  h.click(400, 250)
  assert.ok(h.draw().zoom > initial)
  h.map.zoom(30)
  h.draw()
  h.click(400, 250)
  h.map.update(points, ['t'])
  h.draw()
  h.click(400, 250)
  assert.deepEqual(h.picks, ['t', 'u'])
  h.map.destroy()
})

test('地图滚轮锚定鼠标位置，双指展开增大缩放级别', t => {
  const h = setup(t)
  h.map.update([tokyo])
  const view = h.draw()
  const [x, y] = view.project(tokyo.lon + 0.003, tokyo.lat + 0.004)
  h.listeners.get('wheel')({ clientX: x, clientY: y, deltaY: -140, preventDefault() {} })
  const next = h.draw()
  const [a, b] = next.project(tokyo.lon + 0.003, tokyo.lat + 0.004)
  assert.ok(Math.hypot(a - x, b - y) < 1e-5)
  h.pointer('pointerdown', 350, 250)
  h.pointer('pointerdown', 450, 250, 2)
  h.pointer('pointermove', 550, 250, 2)
  h.pointer('pointerup', 550, 250, 2)
  h.pointer('pointerup', 350, 250)
  h.draw()
  assert.ok(h.zoom() > next.zoom)
  assert.deepEqual(h.picks, [])
  h.map.destroy()
})

test('地图跨越正射投影与墨卡托投影时仍能点中滚轮指向的位置', t => {
  const h = setup(t)
  h.map.update([{ id: 'east', lon: 30, lat: 0 }, { id: 'west', lon: -30, lat: 0 }])
  h.map.zoom(-30)
  assert.equal(h.draw(), null)
  const x = 400 + 256 * 2 ** h.zoom() / (4 * Math.PI)
  h.click(x, 250)
  let view
  for (let i = 0; i < 4 && !view; i++) {
    h.listeners.get('wheel')({ clientX: x, clientY: 250, deltaY: -280, preventDefault() {} })
    view = h.draw()
  }
  assert.ok(view)
  assert.ok(Math.abs(view.project(30, 0)[0] - x) < 1e-5)
  h.click(x, 250)
  assert.deepEqual(h.picks, ['east', 'east'])
  h.map.destroy()
})

test('最大缩放下多选重合的三个拍摄点时，依次选中后可逐一取消', t => {
  const h = setup(t)
  const points = ['a', 'b', 'c'].map(id => ({ ...tokyo, id }))
  const picked = new Set()
  h.map.update(points)
  h.map.zoom(30)
  for (const id of ['a', 'b', 'c', 'a', 'b', 'c']) {
    h.draw()
    h.click(400, 250)
    assert.equal(h.picks.at(-1), id)
    if (!picked.delete(id)) picked.add(id)
    h.map.update(points, picked)
  }
  h.map.destroy()
})
