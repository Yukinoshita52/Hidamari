const { Notice, requestUrl } = require('obsidian');
const { createMap } = require('./map');
const { coastline } = require('./land');
const { createStreets } = require('./streets');
const { saveRecord, listRecords } = require('./records');
const { scan, filter, located } = require('./library');

function mountAtlas({ app, plugin, root, zh, button, picture, back, path }) {
  const t = (cn, en) => zh ? cn : en;
  const doc = root.ownerDocument;
  let closed = false, layer, busy = false, lasso = false, multi = false;
  let items = [], index = new Map(), shown = [], records = [], route = [], pageSize = 24;
  const query = { start: '', end: '', scope: '', region: null };
  const selected = new Set(), commented = new Set();
  let routeDraft, tiles = [];
  const live = () => !closed && !plugin.stopped;
  const notify = message => { if (live()) new Notice(message); };
  const action = (parent, icon, caption, click, cls = '', iconOnly = false) => {
    const el = button(parent, icon, caption, click, iconOnly);
    if (cls) el.classList.add(cls);
    el.title = caption;
    return el;
  };
  const head = root.createDiv({ cls: 'ha-head' });
  action(head, 'chevron-left', t('返回日记', 'Journal'), back, '', true);
  head.createEl('h2', { text: t('生活地图', 'Life map') });
  const calendar = action(head, 'calendar-days', t('时间', 'Dates'), dates);
  const history = action(head, 'route', t('路线', 'Routes'), savedRoutes);
  const body = root.createDiv({ cls: 'ha-body' });
  const stage = body.createDiv({ cls: 'ha-stage' });
  const canvas = stage.createDiv({ cls: 'ha-world' });
  const controls = stage.createDiv({ cls: 'ha-controls' });
  const attribution = stage.createDiv({ cls: 'ha-credit' });
  const street = action(stage, 'map', t('街道', 'Streets'), toggleStreets, 'ha-street');
  const toolbar = body.createDiv({ cls: 'ha-tray' });
  const summary = toolbar.createDiv({ cls: 'ha-summary' });
  const strip = toolbar.createDiv({ cls: 'ha-strip' });
  const actions = toolbar.createDiv({ cls: 'ha-actions' });
  const hint = stage.createDiv({ cls: 'ha-hint', attr: { 'aria-live': 'polite' } });
  const panel = root.createDiv({ cls: 'ha-popup' });
  panel.hidden = true;
  const globe = action(controls, 'globe', t('地球', 'Globe'), () => map.zoom(-30), '', true);
  action(controls, 'locate-fixed', t('聚焦拍摄点', 'Fit photos'), () => focus(), '', true);
  action(controls, 'plus', t('放大', 'Zoom in'), () => map.zoom(1), '', true);
  action(controls, 'minus', t('缩小', 'Zoom out'), () => map.zoom(-1), '', true);
  const circle = action(stage, 'lasso', t('圈选', 'Lasso'), () => {
    setLasso(!lasso);
    hint.textContent = lasso ? t('在地图上画圈，选取其中的拍摄点', 'Draw around the places to select') : '';
  }, 'ha-circle');
  const map = createMap(canvas, {
    dark: doc.body.classList.contains('theme-dark'),
    land: coastline(),
    drawBase: (ctx, view) => {
      const ready = layer?.draw(ctx, view) || false;
      if (stage.dataset.streetReady !== String(ready)) stage.dataset.streetReady = String(ready);
      return ready;
    },
    onPick: id => pick(id),
    onLasso: ids => {
      setLasso(false);
      hint.textContent = '';
      if (!ids.length) return notify(t('圈内没有拍摄点', 'No locations inside the selection'));
      query.region = new Set(ids);
      multi = true;
      selected.clear();
      for (const item of shown) if (query.region.has(item.id)) selected.add(item.id);
      route = [];
      render();
    }
  });

  function setLasso(value) {
    lasso = value;
    map.setLasso(value);
    circle.setAttribute('aria-pressed', String(value));
  }
  function focus() {
    const points = shown.filter(p => located(p) && (!selected.size || selected.has(p.id)));
    if (points.length) map.focus(points);
    else notify(t('所选记录没有拍摄地点', 'No locations available'));
  }
  function close() {
    if (busy) return;
    panel.hidden = true;
    panel.empty();
  }
  function sheet(title) {
    panel.empty();
    panel.hidden = false;
    const top = panel.createDiv({ cls: 'ha-head' });
    top.createEl('h2', { text: title });
    action(top, 'x', t('关闭', 'Close'), close, '', true);
    const content = panel.createDiv({ cls: 'ha-content' });
    content.onscroll = null;
    return content;
  }
  function toggleStreets() {
    if (layer) return offline();
    const content = sheet(t('开启街道底图？', 'Show street map?'));
    content.createEl('p', { text: t('本次打开地图期间，OpenStreetMap 会收到你查看的地图区域和 IP 地址。照片、日记和感想留在本地。瓦片在设备上缓存至少 7 天。', 'OpenStreetMap receives your IP and the areas you view during this session. Your photos and notes stay local. Tiles are cached for at least seven days.') });
    action(content, 'map', t('本次开启', 'Enable for this session'), () => {
      if (!live() || layer) return;
      close();
      layer = createStreets({ doc, requestUrl, version: plugin.manifest.version, invalidate: map.invalidate,
        onError() {
          offline();
          notify(t('街道底图暂不可用，已切回离线地图', 'Street layer unavailable. Back to offline map.'));
        } });
      street.setAttribute('aria-pressed', 'true');
      attribution.createEl('a', { text: '© OpenStreetMap contributors', href: 'https://www.openstreetmap.org/copyright', attr: { target: '_blank', rel: 'noopener' } });
      focus();
      map.invalidate();
    }, 'ha-primary');
  }
  function offline() {
    layer?.destroy();
    layer = null;
    street.setAttribute('aria-pressed', 'false');
    attribution.empty();
    map.invalidate();
  }

  function resetSelection() {
    multi = false;
    routeDraft = null;
    selected.clear();
    route = [];
    query.region = null;
    setLasso(false);
    pageSize = 24;
    hint.textContent = '';
  }
  function dates() {
    const content = sheet(t('时间和地点', 'Time and place'));
    function date(label, value) {
      const row = content.createEl('label', { cls: 'ha-date', text: label });
      const field = row.createEl('input', { type: 'date' });
      field.value = value;
      return field;
    }
    const start = date(t('从', 'From'), query.start);
    const end = date(t('至', 'To'), query.end);
    const scope = content.createEl('select', { attr: { 'aria-label': t('位置', 'Location') } });
    for (const [value, text] of [['', t('全部照片和视频', 'All media')], ['gps', t('有拍摄地点', 'Has location')], ['unknown', t('无拍摄地点', 'No location')]]) {
      scope.createEl('option', { text, value }).value = value;
    }
    scope.value = query.scope;
    content.createEl('p', { text: t('优先按拍摄日期筛选。照片没有时间信息时，使用日记日期。', 'Uses capture dates, falling back to entry dates.') });
    const apply = () => {
      if (start.value && end.value && start.value > end.value) return notify(t('开始日期不能晚于结束日期', 'Check the date range.'));
      resetSelection();
      Object.assign(query, { start: start.value, end: end.value, scope: scope.value });
      close();
      render();
      map.fit();
    };
    action(content, 'check', t('应用', 'Apply'), apply, 'ha-primary');
    action(content, 'rotate-ccw', t('清除筛选', 'Reset'), () => {
      start.value = end.value = scope.value = '';
      apply();
    });
  }

  function thumbnail(parent, item) {
    const source = item.preview || item.file;
    if (item.video) parent.createSpan({ text: '▶', cls: 'ha-play' });
    else if (source.extension.toLowerCase() === 'livp') parent.createSpan({ text: 'LIVE' });
    else {
      const img = parent.createEl('img', { attr: { loading: 'lazy', alt: item.file.name } });
      img.src = app.vault.getResourcePath(source);
    }
  }
  function format(item) {
    return item.time.replace('T', ' ').slice(0, 16);
  }
  function pick(id) {
    const item = index.get(id);
    if (!item) return;
    if (multi) {
      if (selected.has(id)) selected.delete(id);
      else selected.add(id);
      route = [];
      render();
      return;
    }
    selected.clear();
    selected.add(id);
    render();
    detail(item);
  }
  function detail(item) {
    const content = sheet(format(item));
    const media = content.createEl('figure');
    if (item.video) {
      const video = media.createEl('video', { attr: { controls: '', playsinline: '', preload: 'metadata' } });
      video.src = app.vault.getResourcePath(item.file);
    } else picture(app, media, item.file, item.preview, zh);
    const line = item.capturedAt ? t('拍摄时间', 'Captured') : t('日记时间', 'Entry time');
    content.createEl('small', { text: line + ' · ' + item.time.replace('T', ' ') + (item.offset ? ' ' + item.offset : '') +
      (located(item) ? '' : t(' · 无定位', ' · Unlocated')) });
    action(content, 'message-circle', t('写感想', 'Reflect'), () => compose('comment', [item.id]), 'ha-primary');
    if (located(item)) action(content, 'locate-fixed', t('在地图上看', 'Locate'), () => { close(); focus(); });
    for (const record of records) {
      if (record.kind !== 'comment' || !record.paths.includes(item.id)) continue;
      const row = content.createDiv({ cls: 'ha-memory' });
      row.createEl('small', { text: new Date(record.createdAt).toLocaleString(zh ? 'zh-CN' : 'en-US') +
        (record.paths.length > 1 ? ' · ' + record.paths.length + t(' 项共有', ' items') : '') });
      row.createEl('p', { text: record.text });
    }
  }

  function previewRoute(order) {
    route = order.slice();
    selected.clear();
    for (const id of route) selected.add(id);
    map.update(shown, [...selected], route);
    map.focus(route.map(id => index.get(id)));
  }
  function compose(kind, paths) {
    const isRoute = kind === 'route';
    const ids = paths.slice();
    const content = sheet(isRoute ? t('连接拍摄点', 'Connect places') : t('写感想', 'Reflect'));
    const summary = content.createEl('p');
    summary.textContent = isRoute ? t('连线表示拍摄顺序，不代表实际行走路线。', 'Lines connect photos, not a GPS track.') :
      (zh ? '为 ' + ids.length + ' 个瞬间留下一段话' : 'For ' + ids.length + ' moments');
    const field = content.createEl(isRoute ? 'input' : 'textarea', { cls: 'ha-input', attr: {
      placeholder: isRoute ? t('给这条路线取个名字', 'Route name') : t('现在想起了什么？', 'What comes to mind?')
    } });
    const send = action(content, 'check', t('保存', 'Save'), async () => {
      if (busy || !field.value.trim() || !live()) return;
      if (ids.some(id => index.get(id)?.file.path !== id)) return notify(t('附件位置变了，请重新打开地图', 'Media moved. Reopen the map.'));
      busy = true;
      field.disabled = send.disabled = true;
      try {
        const file = await saveRecord(app, { kind, paths: ids, text: field.value });
        if (!live()) return;
        records.unshift({ file, kind, paths: ids.slice(), text: field.value.trim(), createdAt: Date.now() });
        busy = false;
        close();
        if (isRoute) { routeDraft = null; previewRoute(ids); }
        else for (const id of ids) commented.add(id);
        if (!isRoute && ids.length === 1) detail(index.get(ids[0]));
        notify(isRoute ? t('路线已保存', 'Route saved') : t('感想已保存', 'Reflection saved'));
        render();
      } catch {
        field.disabled = send.disabled = false;
        notify(t('保存失败，内容已保留，请重试。', 'Could not save. Try again.'));
      } finally { busy = false; }
    }, 'ha-primary');
    if (isRoute && routeDraft && ids.length === routeDraft.ids.length && ids.every((id, i) => id === routeDraft.ids[i])) {
      field.value = routeDraft.name;
    }
    send.disabled = !field.value.trim();
    field.oninput = () => { send.disabled = !field.value.trim(); };
    const list = content.createDiv({ cls: 'ha-order' });
    let limit = 24;
    function orderList() {
      list.empty();
      for (const [i,id] of ids.slice(0, limit).entries()) {
        const item = index.get(id);
        const row = list.createDiv();
        thumbnail(row, item);
        row.createSpan({ text: (i + 1) + ' · ' + format(item) });
        if (!isRoute) continue;
        function move(delta) {
          if (busy) return;
          ids.splice(i + delta, 0, ...ids.splice(i, 1));
          orderList();
        }
        action(row, 'arrow-up', t('向前', 'Up'), () => move(-1), '', true).disabled = !i;
        action(row, 'arrow-down', t('向后', 'Down'), () => move(1), '', true).disabled = i === ids.length - 1;
      }
      if (ids.length > limit) action(list, 'plus', t('更多', 'More'), () => { limit += 24; orderList(); });
    }
    if (isRoute) {
      action(content, 'clock', t('按拍摄时间', 'Chronological'), () => {
        if (busy) return;
        ids.sort((a,b) => index.get(a).instant - index.get(b).instant);
        orderList();
      });
      action(content, 'eye', t('预览连线', 'Preview'), () => {
        if (busy) return;
        routeDraft = { name: field.value, ids: ids.slice() };
        close();
        previewRoute(ids);
        render();
      });
    } else field.focus();
    orderList();
  }

  function savedRoutes() {
    const content = sheet(t('我的路线', 'My routes'));
    const routes = records.filter(r => r.kind === 'route');
    if (!routes.length) content.createEl('p', { text: t('多选两张有定位的照片或视频，就可以把拍摄点连起来。', 'Select two or more located items to draw a route.') });
    for (const record of routes) {
      const ids = record.paths.filter(id => located(index.get(id) || {}));
      const missing = record.incomplete || ids.length !== record.paths.length || ids.length < 2;
      const label = missing ? record.text + t(' · 拍摄点不全', ' · Missing places') : record.text;
      const row = action(content, 'route', label, () => {
        resetSelection();
        query.start = query.end = query.scope = '';
        multi = true;
        close();
        render();
        previewRoute(ids);
        render();
      }, 'ha-record');
      row.disabled = missing;
    }
  }

  function render() {
    shown = filter(items, query);
    const places = shown.filter(located);
    map.update(places, [...selected], route);
    calendar.setAttribute('aria-pressed', String(!!(query.start || query.end || query.scope)));
    circle.disabled = !places.length;
    street.disabled = !places.length && !layer;
    summary.empty();
    const info = summary.createDiv();
    info.createEl('strong', { text: zh ? shown.length + ' 个瞬间' : shown.length + ' moments' });
    info.createEl('small', { text: zh ? places.length + ' 个有定位' : places.length + ' located' });
    action(summary, null, multi ? t('取消', 'Cancel') : t('多选', 'Select'), () => {
      if (multi) resetSelection();
      else { multi = true; selected.clear(); }
      render();
    }).disabled = !shown.length && !multi;
    const visible = shown.slice(0, pageSize);
    const more = shown.length > pageSize;
    if (tiles.length !== visible.length || visible.some((item, i) => tiles[i].item !== item) ||
        strip.children.length !== visible.length + Number(more)) {
      const left = strip.scrollLeft, top = strip.scrollTop;
      strip.empty();
      tiles = visible.map(item => {
        const tile = action(strip, null, format(item), () => pick(item.id), 'ha-thumb', true);
        thumbnail(tile, item);
        tile.createSpan({ cls: 'ha-date-tag', text: item.time.slice(5,10).replace('-', '/') });
        return { item, tile };
      });
      if (more) action(strip, 'plus', t('更多', 'More'), () => { pageSize += 24; render(); });
      strip.scrollLeft = left;
      strip.scrollTop = top;
    }
    for (const { item, tile } of tiles) {
      const checked = selected.has(item.id);
      tile.classList.toggle('ha-commented', commented.has(item.id));
      if (tile.getAttribute('aria-pressed') === String(checked)) continue;
      tile.setAttribute('aria-pressed', String(checked));
      if (checked) tile.createSpan({ cls: 'ha-tick', text: '✓' });
      else tile.querySelector('.ha-tick')?.remove();
    }
    actions.empty();
    if (multi) {
      const chosen = [...selected];
      const gps = chosen.filter(id => located(index.get(id)));
      action(actions, null, t('全选', 'All'), () => {
        for (const item of shown) selected.add(item.id);
        route = [];
        render();
      });
      action(actions, 'message-circle', t('感想', 'Reflect') + ' ' + chosen.length, () => compose('comment', chosen), 'ha-primary').disabled = !chosen.length;
      action(actions, 'route', t('连线', 'Route') + ' ' + gps.length, () => compose('route', gps)).disabled = gps.length < 2;
    } else {
      actions.createEl('small', { text: !items.length ? t('先在日记里记录照片或视频', 'Add media to an entry to get started.') :
        !shown.length ? t('此时间段没有匹配的记录', 'No matching entries') :
        route.length ? t('拍摄点连线', 'Photo sequence') :
        t('轻点照片写感想，圈选地点或多选连线', 'Tap to reflect. Select places to connect.') });
    }
  }

  async function init() {
    hint.textContent = t('正在整理拍摄时间和地点…', 'Reading moments…');
    const result = await scan(app, live, (n,total) => { hint.textContent = n + ' / ' + total; });
    if (!live() || !result) return;
    items = result.items;
    index = new Map(items.map(item => [item.id, item]));
    let partial = false;
    records = await listRecords(app, () => { partial = true; }, live);
    for (const r of records) if (r.kind === 'comment') for (const id of r.paths) commented.add(id);
    if (!live()) return;
    hint.textContent = '';
    root.dataset.reads = result.reads;
    root.dataset.items = items.length;
    render();
    map.zoom(-30);
    if (partial) notify(t('部分感想或路线暂时无法读取', 'Some reflections or routes are unavailable.'));
    if (result.failed || result.pending) notify(t('部分附件或笔记暂时不可用，稍后重新打开地图可重试。', 'Some files are not ready. Reopen the map to retry.'));
    if (path && index.has(path)) pick(path);
  }

  init().catch(() => { if (live()) hint.textContent = t('读取日记失败，请重试', 'Could not load entries.'); });
  return () => {
    closed = true;
    layer?.destroy();
    map.destroy();
    panel.empty();
  };
}

module.exports = { mountAtlas };
