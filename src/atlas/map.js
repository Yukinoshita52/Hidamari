'use strict'

const RAD = Math.PI / 180
const TAU = 2 * Math.PI
const MAX_ZOOM = 19
const LIMIT = 85.05112878
const clamp = (x, min, max) => Math.max(min, Math.min(max, x))
const wrap = x => ((x + 180) % 360 + 360) % 360 - 180
const merc = lat => Math.asinh(Math.tan(clamp(lat, -LIMIT, LIMIT) * RAD))
const unmerc = y => Math.atan(Math.sinh(y)) / RAD
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])

function fitBounds(points, w, h, minZoom, transition) {
  if (!points.length) return [115, 24, minZoom]
  const lons = points.map(p => wrap(p.lon)).sort((a, b) => a - b)
  let gap = 0, west = 0, south = 90, north = -90
  // 从最大空白区切开，避免把日期变更线附近的照片分到两侧。
  lons.forEach((lon, i) => {
    const next = i + 1 < lons.length ? lons[i + 1] : lons[0] + 360
    if (next - lon > gap) {
      gap = next - lon
      west = next
    }
    south = Math.min(south, points[i].lat)
    north = Math.max(north, points[i].lat)
  })
  const span = 360 - gap
  const lon = wrap(west + span / 2)
  const lat = unmerc((merc(north) + merc(south)) / 2)
  const scale = Math.min(Math.max(40, w - 112) / Math.max(span / 360, 1e-8),
    Math.max(40, h - 112) / Math.max((merc(north) - merc(south)) / TAU, 1e-8))
  const z = Math.log2(scale / 256)
  return z < transition || span > 145 ? [lon, (north + south) / 2, minZoom]
    : [lon, lat, Math.min(points.length > 1 ? 18 : 16, z)]
}

function inside([x, y], polygon) {
  let hit = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [a, b] = polygon[i], [c, d] = polygon[j]
    if ((b > y) !== (d > y) && x < a + (y - b) * (c - a) / (d - b)) hit = !hit
  }
  return hit
}

function groupPoints(visible, radius) {
  const groups = [], cells = new Map()
  for (const point of visible) {
    const { x, y } = point
    const u = Math.floor(x / radius), v = Math.floor(y / radius)
    let group
    for (let i = u - 1; i <= u + 1 && !group; i++) {
      for (let j = v - 1; j <= v + 1 && !group; j++) {
        group = cells.get(i + ',' + j)?.find(g => Math.hypot(g.x - x, g.y - y) < radius)
      }
    }
    if (!group) {
      const key = u + ',' + v
      group = { x, y, items: [] }
      if (!cells.has(key)) cells.set(key, [])
      cells.get(key).push(group)
      groups.push(group)
    }
    group.items.push(point)
  }
  for (const g of groups) {
    g.x = g.items.reduce((sum, p) => sum + p.x, 0) / g.items.length
    g.y = g.items.reduce((sum, p) => sum + p.y, 0) / g.items.length
  }
  return groups
}

// 裁掉背向观者的轮廓，出入点沿球面边缘闭合，避免穿过海面的直线。
function globeRing(ctx, ring, project3d, cx, cy, r) {
  const line = ring.map(project3d)
  const start = line.findIndex(p => p[2] < 0)
  ctx.beginPath()
  if (start === -1) {
    for (const [x, y] of line) ctx.lineTo(x, y)
    ctx.closePath()
  } else {
    let a = line[start], first
    for (let i = 1; i <= line.length; i++) {
      const b = line[(start + i) % line.length]
      if ((a[2] < 0) !== (b[2] < 0)) {
        const t = a[2] / (a[2] - b[2])
        const angle = Math.atan2(a[1] + (b[1] - a[1]) * t - cy, a[0] + (b[0] - a[0]) * t - cx)
        if (a[2] < 0) {
          first = angle
          ctx.moveTo(cx + r * Math.cos(angle), cy + r * Math.sin(angle))
        } else {
          ctx.arc(cx, cy, r, angle, first, Math.sin(first - angle) < 0)
          ctx.closePath()
        }
      }
      if (b[2] >= 0) ctx.lineTo(b[0], b[1])
      a = b
    }
  }
  ctx.fill()
  ctx.stroke()
}

function planeRing(ctx, ring, project, world, width, height) {
  const path = []
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
  for (const [lon, lat] of ring) {
    let [x, y] = project(lon, lat)
    if (path.length) x += Math.round((path[path.length - 1][0] - x) / world) * world
    path.push([x, y])
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
  }
  if (bottom < 0 || top > height || right - left < 0.4) return
  for (let dx = Math.ceil(-right / world) * world; dx + left <= width; dx += world) {
    ctx.beginPath()
    for (const [x, y] of path) ctx.lineTo(x + dx, y)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
  }
}

function createMap(container, options = {}) {
  const doc = container.ownerDocument || document
  const win = doc.defaultView || window
  const nextFrame = win.requestAnimationFrame?.bind(win) || requestAnimationFrame
  const stopFrame = win.cancelAnimationFrame?.bind(win) || cancelAnimationFrame
  const canvas = doc.createElement('canvas')
  const ctx = canvas.getContext('2d')
  canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;user-select:none;cursor:grab'
  canvas.setAttribute('aria-label', '生活地图')
  container.appendChild(canvas)
  const land = (options.land || []).filter(r => r.length > 2)
  const sphereLand = land.map(ring => ring.map(([lon, lat]) => {
    const cos = Math.cos(lat * RAD)
    return [cos * Math.sin(lon * RAD), Math.sin(lat * RAD), cos * Math.cos(lon * RAD)]
  }))
  let width = 1, height = 1, dpr = 1, minZoom = 0, transition = 3
  let centerLon = 115, centerLat = 24, zoom = 0, points = [], selected = new Set(), route = []
  let groups = [], frame = null, dead = false, firstFit = true, fitPending = true
  let lasso = false, stroke = [], clicked = null, lastZoom, lastPick
  const pointers = new Map()
  const globe = () => zoom < transition
  const world = () => 256 * 2 ** zoom
  const radius = () => world() / TAU
  const cursor = () => { canvas.style.cursor = lasso ? 'crosshair' : pointers.size ? 'grabbing' : 'grab' }

  function invalidate() {
    if (frame == null && !dead) frame = nextFrame(render)
  }

  function fit() {
    if (width <= 1 || height <= 1) { fitPending = true; return }
    ;[centerLon, centerLat, zoom] = fitBounds(points, width, height, minZoom, transition)
    fitPending = false
    firstFit = !points.length
    invalidate()
  }

  function resize() {
    const w = container.clientWidth, h = container.clientHeight
    if (dead || !w || !h) return
    const overview = zoom <= minZoom + 1e-6
    width = w
    height = h
    dpr = Math.min(2, win.devicePixelRatio || 1)
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    minZoom = Math.log2(Math.min(w, h) * 0.425 * TAU / 256)
    transition = Math.max(3, Math.ceil(Math.log2(Math.max(w, h) / 256)), Math.ceil(minZoom + 1))
    if (fitPending) fit()
    else if (overview) zoom = minZoom
    else zoom = Math.max(zoom, minZoom)
    invalidate()
  }

  function changeZoom(delta, x = width / 2, y = height / 2) {
    const next = clamp(zoom + delta, minZoom, MAX_ZOOM)
    const dx = x - width / 2, dy = height / 2 - y
    const u = dx / radius(), v = dy / radius()
    let lon = centerLon, lat = centerLat, anchor = dx !== 0 || dy !== 0
    if (anchor && globe()) {
      const depth = 1 - u * u - v * v
      if (depth < 0) anchor = false
      else {
        const sin = Math.sin(centerLat * RAD), cos = Math.cos(centerLat * RAD)
        lon += Math.atan2(u, Math.sqrt(depth) * cos - v * sin) / RAD
        lat = Math.asin(clamp(v * cos + Math.sqrt(depth) * sin, -1, 1)) / RAD
      }
    } else if (anchor) {
      lon += u / RAD
      lat = unmerc(merc(centerLat) + v)
    }
    zoom = next
    if (anchor && globe()) {
      // 在新球面上反解中心点，使指针指向的地理位置保持不变。
      const a = dx / radius(), b = dy / radius(), depth = 1 - a * a - b * b
      if (depth > 0 && Math.abs(Math.cos(lat * RAD)) > Math.abs(a)) {
        const phi = Math.asin(Math.sin(lat * RAD) / Math.sqrt(1 - a * a)) - Math.atan2(b, Math.sqrt(depth))
        centerLat = clamp(phi / RAD, -90, 90)
        centerLon = wrap(lon - Math.atan2(a, Math.sqrt(depth) * Math.cos(phi) - b * Math.sin(phi)) / RAD)
      }
    } else if (!globe()) {
      if (anchor) {
        centerLon = wrap(lon - dx / radius() / RAD)
        centerLat = unmerc(merc(lat) - dy / radius())
      }
      centerLat = clamp(centerLat, -LIMIT, LIMIT)
    }
    invalidate()
  }

  function pan(dx, dy) {
    if (globe()) {
      centerLon = wrap(centerLon - dx / radius() / RAD)
      centerLat = clamp(centerLat + dy / radius() / RAD, -90, 90)
    } else {
      centerLon = wrap(centerLon - dx * 360 / world())
      centerLat = clamp(unmerc(merc(centerLat) + dy * TAU / world()), -LIMIT, LIMIT)
    }
    invalidate()
  }

  function render() {
    frame = null
    if (dead) return
    const cx = width / 2, cy = height / 2, w = world(), r = radius()
    const flat = !globe(), dark = options.dark
    const sin = Math.sin(centerLat * RAD), cos = Math.cos(centerLat * RAD), centerY = merc(centerLat)
    const project = flat
      ? (lon, lat) => [cx + wrap(lon - centerLon) * w / 360, cy + (centerY - merc(lat)) * r]
      : (lon, lat) => {
        const dl = (lon - centerLon) * RAD
        const s = Math.sin(lat * RAD), c = Math.cos(lat * RAD), z = c * Math.cos(dl)
        return [cx + r * c * Math.sin(dl), cy - r * (cos * s - sin * z), sin * s + cos * z]
      }
    function circle(x, y, size) {
      ctx.beginPath()
      ctx.arc(x, y, size, 0, TAU)
    }
    function visible(p) {
      const [x, y, z] = project(p.lon, p.lat)
      return z < 0 || x < -20 || x > width + 20 || y < -20 || y > height + 20
        ? [] : [{ x, y, id: p.id, lon: p.lon, lat: p.lat }]
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.save()
    ctx.lineJoin = ctx.lineCap = 'round'
    ctx.fillStyle = dark ? '#101b29' : '#f7f2e7'
    ctx.fillRect(0, 0, width, height)
    if (!flat) {
      circle(cx, cy, r)
      ctx.shadowColor = dark ? '#5da9b74d' : '#39596630'
      ctx.shadowBlur = 25 * dpr
      ctx.fill()
      ctx.shadowBlur = 0
      ctx.clip()
    }
    let hasTiles = false
    if (!flat) options.drawBase?.(ctx, null)
    else if (options.drawBase) {
      ctx.save()
      hasTiles = options.drawBase(ctx, { width, height, zoom, centerLat, centerLon, project })
      ctx.restore()
    }
    if (!hasTiles) {
      ctx.fillStyle = dark ? '#19384e' : '#dce9e6'
      ctx.fillRect(0, 0, width, height)
      ctx.fillStyle = dark ? '#577368' : '#e9e1c9'
      ctx.strokeStyle = dark ? '#82978c' : '#c6bda6'
      ctx.lineWidth = 0.75
      if (flat) {
        for (const ring of land) planeRing(ctx, ring, project, w, width, height)
      } else {
        const sl = Math.sin(centerLon * RAD), cl = Math.cos(centerLon * RAD)
        const rotate = ([x, y, z]) => {
          const depth = z * cl + x * sl
          return [cx + r * (x * cl - z * sl), cy - r * (cos * y - sin * depth), sin * y + cos * depth]
        }
        for (const ring of sphereLand) globeRing(ctx, ring, rotate, cx, cy, r)
      }
      ctx.beginPath()
      if (flat) {
        const step = 10 ** Math.floor(Math.log10(110 * 360 / w))
        const unit = step * (step * w / 360 < 25 ? 5 : step * w / 360 < 50 ? 2 : 1)
        const lonStart = centerLon - cx * 360 / w
        for (let lon = Math.ceil(lonStart / unit) * unit; lon <= centerLon + cx * 360 / w; lon += unit) {
          const x = project(lon, centerLat)[0]
          ctx.moveTo(x, 0)
          ctx.lineTo(x, height)
        }
        const south = unmerc(centerY - cy / r), north = unmerc(centerY + cy / r)
        for (let lat = Math.ceil(south / unit) * unit; lat <= north; lat += unit) {
          const y = project(centerLon, lat)[1]
          ctx.moveTo(0, y)
          ctx.lineTo(width, y)
        }
      } else {
        for (let lon = -180; lon < 180; lon += 15) {
          let open = false
          for (let lat = -90; lat <= 90; lat += 2) {
            const [x, y, z] = project(lon, lat)
            if (z >= 0) open ? ctx.lineTo(x, y) : ctx.moveTo(x, y)
            open = z >= 0
          }
        }
        for (let lat = -75; lat <= 75; lat += 15) {
          let open = false
          for (let lon = -180; lon <= 180; lon += 2) {
            const [x, y, z] = project(lon, lat)
            if (z >= 0) open ? ctx.lineTo(x, y) : ctx.moveTo(x, y)
            open = z >= 0
          }
        }
      }
      ctx.lineWidth = 0.7
      ctx.strokeStyle = dark ? '#cee9ee26' : '#4566612c'
      ctx.stroke()
    }
    if (!flat) {
      const shade = ctx.createRadialGradient(cx - r * 0.28, cy - r * 0.35, 0, cx, cy, r)
      shade.addColorStop(0, '#ffffff25')
      shade.addColorStop(0.77, '#19334400')
      shade.addColorStop(1, dark ? '#07132274' : '#5e776f40')
      ctx.fillStyle = shade
      ctx.fillRect(0, 0, width, height)
      circle(cx, cy, r)
      ctx.lineWidth = 3
      ctx.strokeStyle = '#ffffff75'
      ctx.stroke()
    }
    ctx.restore()

    ctx.save()
    ctx.lineJoin = ctx.lineCap = 'round'
    const numbered = new Map(route.map((p, i) => [p.id, i + 1]))
    if (route.length > 1) {
      ctx.beginPath()
      for (let i = 1; i < route.length; i++) {
        const a = route[i - 1], b = route[i]
        const dl = wrap(b.lon - a.lon), dy = b.lat - a.lat
        const steps = flat ? 1 : Math.ceil(Math.max(1, Math.abs(dl), Math.abs(dy)) / 2)
        let prev
        for (let j = 0; j <= steps; j++) {
          const q = project(a.lon + dl * j / steps, a.lat + dy * j / steps)
          if (q[2] < 0) { prev = null; continue }
          if (prev && flat && Math.abs(q[0] - prev[0]) > w / 2) {
            const offset = q[0] > prev[0] ? w : -w
            ctx.lineTo(q[0] - offset, q[1])
            ctx.moveTo(prev[0] + offset, prev[1])
          }
          if (prev) ctx.lineTo(q[0], q[1])
          else ctx.moveTo(q[0], q[1])
          prev = q
        }
      }
      ctx.lineWidth = 5
      ctx.strokeStyle = '#fff8e8ce'
      ctx.stroke()
      ctx.lineWidth = 2.6
      ctx.strokeStyle = '#d86a2d'
      ctx.stroke()
    }
    groups = groupPoints(points.filter(p => !numbered.has(p.id)).flatMap(visible), zoom >= MAX_ZOOM ? 10 : 32)
    for (const p of route.flatMap(visible)) groups.push({ ...p, items: [p], number: numbered.get(p.id) })
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    for (const group of groups) {
      const { x, y, items, number } = group
      const active = items.some(p => selected.has(p.id)), count = items.length
      const label = number || (count > 1 ? (count >= 10000 ? Math.floor(count / 1000) + 'k' : count) : '')
      const size = label ? Math.max(11, 7 + String(label).length * 3) : active ? 8 : 5.6
      group.hit = Math.max(14, size + 4)
      circle(x, y, size + (active ? 6 : 3))
      ctx.fillStyle = active ? '#fa91466b' : '#38201026'
      ctx.fill()
      circle(x, y, size)
      ctx.fillStyle = number || active ? '#bc4a21' : '#ffb64d'
      ctx.fill()
      ctx.strokeStyle = '#fffdf4'
      ctx.lineWidth = active ? 2.5 : 1.7
      ctx.stroke()
      if (label) {
        ctx.fillStyle = number || active ? '#fffaf3' : '#492a18'
        ctx.font = 'bold 11px system-ui,sans-serif'
        ctx.fillText(String(label), x, y + 0.5)
      }
    }
    if (stroke.length) {
      ctx.beginPath()
      for (const [x, y] of stroke) ctx.lineTo(x, y)
      ctx.closePath()
      ctx.fillStyle = '#eda13e35'
      ctx.fill()
      ctx.lineWidth = 2
      ctx.strokeStyle = dark ? '#ffc571' : '#b55a1c'
      ctx.stroke()
    }
    if (width > 140 && height > 78) {
      const meters = 40075016.686 * (flat ? cos : 1) / w
      const power = 10 ** Math.floor(Math.log10(meters * 88))
      const length = [5, 2, 1].find(n => n * power <= meters * 88) * power
      const px = length / meters
      ctx.translate(14, height - 14)
      ctx.fillStyle = dark ? '#112231ce' : '#fffcf0dc'
      ctx.fillRect(-5, -22, Math.max(54, px) + 10, 27)
      ctx.strokeStyle = ctx.fillStyle = dark ? '#ecf3ee' : '#384542'
      ctx.font = '11px system-ui,sans-serif'
      ctx.textAlign = 'left'
      ctx.fillText(length >= 1000 ? length / 1000 + ' km' : length + ' m', 0, -13)
      ctx.beginPath()
      ctx.moveTo(0, -4)
      ctx.lineTo(0, 0)
      ctx.lineTo(px, 0)
      ctx.lineTo(px, -4)
      ctx.lineWidth = 1.4
      ctx.stroke()
    }
    ctx.restore()
    if (lastZoom !== zoom) {
      lastZoom = zoom
      options.onZoom?.(zoom)
    }
  }

  function pick(at) {
    let hit, best = Infinity
    for (const g of groups) {
      const delta = distance(at, [g.x, g.y])
      if (delta <= g.hit && delta <= best) {
        best = delta
        hit = g
      }
    }
    if (!hit) return
    if (hit.items.length > 1 && zoom < MAX_ZOOM) {
      const anchor = hit.items[0].lon
      centerLon = wrap(anchor + hit.items.reduce((sum, p) => sum + wrap(p.lon - anchor), 0) / hit.items.length)
      centerLat = hit.items.reduce((sum, p) => sum + p.lat, 0) / hit.items.length
      const bounds = fitBounds(hit.items, width, height, minZoom, transition)
      changeZoom(Math.max(2, transition - zoom, bounds[2] - zoom))
    } else {
      // 多选会同时保留多个命中点，轮换位置不能一直由第一个已选项决定。
      let current = hit.items.findIndex(p => p.id === lastPick)
      if (current < 0) current = hit.items.findIndex(p => selected.has(p.id))
      lastPick = hit.items[(current + 1) % hit.items.length].id
      options.onPick?.(lastPick)
    }
  }

  function position(e) {
    const bounds = canvas.getBoundingClientRect()
    return [(e.clientX - bounds.left) * width / (bounds.width || width),
      (e.clientY - bounds.top) * height / (bounds.height || height)]
  }

  function down(e) {
    if (e.button !== 0 || pointers.size >= (lasso ? 1 : 2)) return
    canvas.setPointerCapture?.(e.pointerId)
    const p = position(e)
    pointers.set(e.pointerId, p)
    clicked = pointers.size === 1 ? p : null
    if (lasso) stroke = [p]
    cursor()
  }

  function move(e) {
    const old = pointers.get(e.pointerId)
    if (!old) return
    const p = position(e)
    if (clicked && distance(clicked, p) >= 4) clicked = null
    if (lasso) {
      if (distance(old, p) < 2) return
      stroke.push(p)
      invalidate()
    } else if (pointers.size === 2) {
      const other = [...pointers.values()].find(q => q !== old)
      const before = Math.max(5, distance(other, old)), after = Math.max(5, distance(other, p))
      pan((p[0] - old[0]) / 2, (p[1] - old[1]) / 2)
      changeZoom(Math.log2(after / before), (p[0] + other[0]) / 2, (p[1] + other[1]) / 2)
    } else if (!clicked) pan(p[0] - old[0], p[1] - old[1])
    pointers.set(e.pointerId, p)
  }

  function end(e) {
    if (!pointers.delete(e.pointerId)) return
    cursor()
    const completed = e.type === 'pointerup'
    if (lasso && completed && stroke.length >= 3) {
      const ids = groups.filter(g => inside([g.x, g.y], stroke)).flatMap(g => g.items.map(p => p.id))
      options.onLasso?.(ids)
    } else if (completed && clicked && !lasso) pick(position(e))
    clicked = null
    stroke = []
    invalidate()
  }

  function wheel(e) {
    e.preventDefault()
    if (stroke.length) return
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? height : 1
    changeZoom(clamp(-e.deltaY * unit / (e.ctrlKey ? 35 : 280), -1, 1), ...position(e))
  }

  const events = { pointerdown: down, pointermove: move, pointerup: end,
    pointercancel: end, lostpointercapture: end, wheel }
  for (const [type, fn] of Object.entries(events)) canvas.addEventListener(type, fn, { passive: false })
  const Observer = win.ResizeObserver || globalThis.ResizeObserver
  const observer = Observer ? new Observer(resize) : null
  observer?.observe(container)
  win.addEventListener('resize', resize)
  resize()

  return {
    update(next = [], selectedIds = [], routeIds = []) {
      points = next.filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lon))
      selected = new Set(selectedIds)
      const index = new Map(points.map(p => [p.id, p]))
      route = routeIds.map(id => index.get(id)).filter(Boolean)
      if (firstFit && points.length) fit()
      invalidate()
    },
    fit,
    focus(items) {
      if (!items.length) return
      ;[centerLon, centerLat, zoom] = fitBounds(items, width, height, minZoom, transition)
      invalidate()
    },
    invalidate,
    zoom(delta) { changeZoom(delta) },
    setLasso(enabled) {
      lasso = !!enabled
      pointers.clear()
      stroke = []
      clicked = null
      cursor()
      invalidate()
    },
    destroy() {
      dead = true
      if (frame != null) stopFrame(frame)
      observer?.disconnect()
      win.removeEventListener('resize', resize)
      for (const [type, fn] of Object.entries(events)) canvas.removeEventListener(type, fn)
      canvas.remove()
    }
  }
}

module.exports = { createMap, groupPoints, inside, fitBounds }
