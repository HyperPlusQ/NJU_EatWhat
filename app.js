/* NJU EatWhat — MD3 Expressive / 全屏地图 + 内容浮窗 / 无图版 / 纯静态 / GitHub Pages
 * Place {id,name,lat,lng,hours,phone,foods[]} / Food {id,name,price,tags,desc,createdAt,reviews[]}
 * Review {id,user,taste,portion,value,queue,text,createdAt}
 *
 * 结构：配置与状态 → DOM 缓存 → 工具 → 主题 → 地理/营业 → 地图 → 存储 →
 * 筛选快照 → 图钉同步 → 列表渲染 → 详情弹窗 → 新建 → 浮窗折叠 → 工具栏 → 启动
 * 性能要点：筛选只刷列表不碰图钉；距离/评分按次预计算；标签下拉按签名更新；搜索防抖。
 */

// ---------- 1. 配置与状态 ----------
const LS_KEY = 'njeatwhat_v2';
const MINE_KEY = 'njeatwhat_mine_v2';
const THEME_KEY = 'njeatwhat_theme';
const MERGE_M = 30;
const NJU = [32.1145, 118.9530];
const BAYES_M = 3.5, BAYES_C = 3;
const SEARCH_DEBOUNCE_MS = 120;

let DB = { places: [] };
let MINE = { want: [], eaten: [], fav: [] };
let markers = new Map();
let addMode = false;
let mode = 'list';
let tagSig = '';

// ---------- 2. DOM 缓存（静态节点只查一次） ----------
const $ = (s) => document.querySelector(s);
const el = {
  q: $('#q'), sort: $('#sort'), filterTag: $('#filter-tag'), filterPrice: $('#filter-price'),
  filterDist: $('#filter-dist'), filterMine: $('#filter-mine'), filterOpen: $('#filter-open'),
  tabList: $('#tab-list'), tabTop: $('#tab-top'), placeList: $('#place-list'), topList: $('#top-list'),
  snack: $('#snackbar'), themeBtn: $('#btn-theme'), pane: $('#info-pane'), grabber: $('#grabber'),
};

// ---------- 3. 工具 ----------
const esc = (s = '') => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = (p = 'id') => p + '_' + Math.random().toString(36).slice(2, 9);
const distM = (a, b, c, d) => { const R = 6371000, r = x => x * Math.PI / 180; const h = Math.sin(r(c - a) / 2) ** 2 + Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(r(d - b) / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
const overall = (r) => ((+r.taste || 0) + (+r.portion || 0) + (+r.value || 0) + (+r.queue || 0)) / 4;
const bayes = (f) => { const n = f.reviews?.length || 0; if (!n) return null; const s = f.reviews.reduce((a, x) => a + overall(x), 0); return (BAYES_C * BAYES_M + s) / (BAYES_C + n); };
const dimAvg = (f, k) => { const n = f.reviews?.length || 0; if (!n) return null; return f.reviews.reduce((a, x) => a + (+x[k] || 0), 0) / n; };
const distNJU = (p) => Math.round(distM(NJU[0], NJU[1], p.lat, p.lng));
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

let snackTimer = null;
function snackbar(msg) {
  el.snack.textContent = msg; el.snack.classList.add('show');
  clearTimeout(snackTimer); snackTimer = setTimeout(() => el.snack.classList.remove('show'), 2600);
}

// ---------- 4. 主题 ----------
function initTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  const root = document.documentElement;
  const apply = (t) => {
    root.dataset.theme = t;
    const ic = el.themeBtn.querySelector('.ms');
    if (ic) ic.textContent = t === 'dark' ? 'light_mode' : 'dark_mode';
  };
  if (saved === 'light' || saved === 'dark') { apply(saved); }
  else if (window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches) { apply('dark'); }
  else { apply('light'); }
  el.themeBtn.onclick = () => {
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem(THEME_KEY, next); apply(next);
    snackbar(next === 'dark' ? '深色' : '浅色');
  };
}

// ---------- 5. 地理 / 营业时间 ----------
function parseHours(h) {
  const m = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/.exec((h || '').trim());
  if (!m) return null;
  return { a: +m[1] * 60 + +m[2], b: +m[3] * 60 + +m[4] };
}
function openState(place, now) {
  const h = parseHours(place.hours);
  if (!h) return { st: 'unknown', label: place.hours ? `⏰ ${esc(place.hours)}` : '⏰ 未知' };
  const cur = now.getHours() * 60 + now.getMinutes();
  const open = h.a <= h.b ? (cur >= h.a && cur <= h.b) : (cur >= h.a || cur <= h.b);
  return { st: open ? 'open' : 'closed', label: `${open ? '● 营业中' : '○ 休息中'} ${esc(place.hours)}` };
}

// ---------- 6. 地图 ----------
const map = L.map('map', { zoomControl: true }).setView(NJU, 16);
const gaode = L.tileLayer('https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}', { subdomains: '1234', maxZoom: 18, attribution: '© 高德 AutoNavi' });
const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' });
gaode.addTo(map);
L.control.layers({ '高德街道': gaode, 'OSM': osm }).addTo(map);
L.marker(NJU).addTo(map).bindPopup('<b>南京大学仙林校区</b>').openPopup();
[500, 1000, 2000].forEach(r => L.circle(NJU, { radius: r, color: '#5e2b97', weight: 1, dashArray: '4 4', fillOpacity: 0.03 }).addTo(map).bindTooltip(`${r}m`));

function setFab() {
  const fab = $('#btn-fab-add');
  fab.classList.toggle('armed', addMode);
  fab.setAttribute('aria-pressed', String(addMode));
  $('#fab-label').textContent = addMode ? '点地图选点' : '选点添加';
  map.getContainer().style.cursor = addMode ? 'crosshair' : '';
}
map.on('click', (e) => {
  if (!addMode) return;
  const lat = e.latlng.lat.toFixed(6), lng = e.latlng.lng.toFixed(6);
  $('#f-lat').value = lat;
  $('#f-lng').value = lng;
  const near = nearestPlace(e.latlng.lat, e.latlng.lng);
  if (near) {
    $('#f-place-name').value = near.name;
    $('#f-hours').value = near.hours || '';
    $('#f-phone').value = near.phone || '';
  } else {
    $('#f-place-name').value = '';
    $('#f-hours').value = '';
    $('#f-phone').value = '';
    $('#f-place-name').placeholder = '正在识别地点…';
    guessName(e.latlng).then((n) => {
      if (n && !$('#f-place-name').value && $('#f-lat').value === lat && $('#dlg-place').open) $('#f-place-name').value = n;
    }).finally(() => { $('#f-place-name').placeholder = '如：曼度广场 / 北苑三楼'; });
  }
  $('#dlg-place').showModal();
});
async function guessName(ll) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${ll.lat}&lon=${ll.lng}&zoom=17&accept-language=zh`, { signal: ctrl.signal }).then(x => x.json()).catch(() => null);
    if (r?.display_name) return r.display_name.split(',').slice(0, 2).join(' ').slice(0, 24);
  } catch {}
  finally { clearTimeout(timer); }
  return '';
}

// ---------- 7. 存储（写操作只走 commit*，自动配对刷新范围） ----------
async function load() {
  try { const raw = localStorage.getItem(LS_KEY); if (raw) { DB = JSON.parse(raw); } else throw 0; }
  catch {
    try { const r = await fetch('./data/foods.json'); if (r.ok) DB = await r.json(); } catch {}
  }
  try { const m = localStorage.getItem(MINE_KEY); if (m) MINE = { want: [], eaten: [], fav: [], ...JSON.parse(m) }; } catch {}
  DB.places?.forEach(p => p.foods?.forEach(f => f.reviews?.forEach(r => {
    if (r.score && !r.taste) { const s = +r.score || 3; r.taste = s; r.portion = s; r.value = s; r.queue = s; delete r.score; }
  })));
  if (!DB || !Array.isArray(DB.places)) DB = { places: [] };
  save();
}
function save() { try { localStorage.setItem(LS_KEY, JSON.stringify(DB)); localStorage.setItem(MINE_KEY, JSON.stringify(MINE)); } catch {} }
function nearestPlace(lat, lng) {
  let best = null, bd = 1e9;
  for (const p of DB.places) { const d = distM(lat, lng, p.lat, p.lng); if (d < bd) { bd = d; best = p; } }
  return bd <= MERGE_M ? best : null;
}
const hasMine = (kind, fid) => (MINE[kind] || []).includes(fid);
function toggleMine(kind, fid) {
  const s = new Set(MINE[kind] || []);
  if (s.has(fid)) { s.delete(fid); } else { s.add(fid); }
  MINE[kind] = [...s]; commitLists();
}
function commitLists() { save(); renderList(); if (window.Sync) Sync.pushSoon(); }
function commitAll() { save(); renderMarkers(); renderList(); if (window.Sync) Sync.pushSoon(); }

// ---------- 8. 筛选快照（每轮渲染只读一次 DOM，距离/评分按次预计算） ----------
function currentFilters() {
  return {
    q: el.q.value.trim().toLowerCase(), tag: el.filterTag.value,
    maxP: +el.filterPrice.value || 0, maxD: +el.filterDist.value || 0,
    mine: el.filterMine.value, openOnly: el.filterOpen.checked, sort: el.sort.value,
  };
}
function collectFoods(fs, now) {
  const distCache = new Map(), scoreCache = new Map();
  const dist = (p) => { let d = distCache.get(p.id); if (d === undefined) { d = distNJU(p); distCache.set(p.id, d); } return d; };
  const score = (f) => { let s = scoreCache.get(f.id); if (s === undefined) { s = bayes(f); scoreCache.set(f.id, s); } return s; };
  const pool = [];
  for (const p of DB.places) {
    const st = openState(p, now), d = dist(p);
    for (const f of p.foods) {
      if (fs.q && !((f.name + (f.desc || '') + p.name + (f.tags || []).join(' ')).toLowerCase().includes(fs.q))) continue;
      if (fs.tag && !(f.tags || []).includes(fs.tag)) continue;
      if (fs.maxP && (+f.price || 1e9) > fs.maxP) continue;
      if (fs.maxD && d > fs.maxD) continue;
      if (fs.mine && !hasMine(fs.mine, f.id)) continue;
      if (fs.openOnly && st.st !== 'open') continue;
      pool.push({ p, f, st, d, s: score(f) });
    }
  }
  const by = fs.sort;
  pool.sort((a, b) => {
    if (by === 'reviews_desc') return (b.f.reviews?.length || 0) - (a.f.reviews?.length || 0);
    if (by === 'price_asc') return (+a.f.price || 1e9) - (+b.f.price || 1e9);
    if (by === 'price_desc') return (+b.f.price || -1) - (+a.f.price || -1);
    if (by === 'distance_asc') return a.d - b.d;
    if (by === 'newest') return (b.f.createdAt || '').localeCompare(a.f.createdAt || '');
    return (b.s ?? -1) - (a.s ?? -1);
  });
  return pool;
}
function allTags() { const s = new Set(); for (const p of DB.places) for (const f of p.foods) for (const t of (f.tags || [])) s.add(t); return [...s].sort(); }
function refreshTags() {
  const tags = allTags(), sig = tags.join('');
  if (sig === tagSig) return;
  tagSig = sig;
  const cur = el.filterTag.value;
  el.filterTag.innerHTML = '<option value="">全部标签</option>' + tags.map(t => `<option>${esc(t)}</option>`).join('');
  if (tags.includes(cur)) el.filterTag.value = cur;
}

// ---------- 9. 图钉同步（地点结构变化时才调，不跟筛选联动） ----------
function renderMarkers() {
  const seen = new Set(), now = new Date();
  for (const p of DB.places) {
    seen.add(p.id);
    const st = openState(p, now);
    const html = `<b>${esc(p.name)}</b><br/>${p.foods.length} 种 · ${st.label}`;
    let m = markers.get(p.id);
    if (!m) {
      m = L.marker([p.lat, p.lng]).addTo(map);
      m.on('click', () => document.querySelector(`[data-place="${p.id}"]`)?.scrollIntoView({ behavior: 'smooth' }));
      markers.set(p.id, m);
    } else {
      m.setLatLng([p.lat, p.lng]);
    }
    const pop = m.getPopup();
    if (pop) pop.setContent(html); else m.bindPopup(html);
  }
  for (const [id, m] of markers) if (!seen.has(id)) { m.remove(); markers.delete(id); }
}

// ---------- 10. 列表渲染（筛选/排序/搜索只走这里） ----------
function mineBadges(fid) {
  return `${hasMine('want', fid) ? '❤️' : ''}${hasMine('eaten', fid) ? '✅' : ''}${hasMine('fav', fid) ? '⭐' : ''}`;
}
function foodRow(p, f, s) {
  const row = document.createElement('div'); row.className = 'food-row';
  row.setAttribute('role', 'button'); row.setAttribute('tabindex', '0');
  row.setAttribute('aria-label', `${f.name}，${s == null ? '暂无评分' : s.toFixed(1) + '星'}，${f.reviews?.length || 0}条评价`);
  row.innerHTML = `<div class="t"><b>${esc(f.name)} <span class="badges">${mineBadges(f.id)}</span></b>
    <span class="s">${f.price ? ('¥' + esc(f.price) + ' · ') : ''}${(f.tags || []).map(t => `#${esc(t)}`).join(' ') || '无标签'} · 💬${f.reviews?.length || 0}</span></div>
    <div class="score">${s == null ? '–' : s.toFixed(1) + '★'}</div>`;
  row.onclick = () => openFood(p.id, f.id);
  row.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openFood(p.id, f.id); } };
  return row;
}
function renderList() {
  const fs = currentFilters(), now = new Date();
  const showTop = mode === 'top';
  el.tabList.classList.toggle('active', !showTop);
  el.tabTop.classList.toggle('active', showTop);
  el.tabList.setAttribute('aria-selected', String(!showTop));
  el.tabTop.setAttribute('aria-selected', String(showTop));
  el.placeList.classList.toggle('hidden', showTop);
  el.topList.classList.toggle('hidden', !showTop);
  el.placeList.innerHTML = ''; el.topList.innerHTML = '';
  refreshTags();
  if (showTop) {
    const pool = collectFoods(fs, now).slice(0, 10);
    pool.forEach(({ p, f, s }, i) => {
      const item = document.createElement('div'); item.className = 'rank';
      item.setAttribute('role', 'button'); item.setAttribute('tabindex', '0');
      item.innerHTML = `<div class="no">${i + 1}</div><div class="t"><b>${esc(f.name)}</b><div class="s">${esc(p.name)} · ${f.price ? '¥' + esc(f.price) + ' · ' : ''}💬${f.reviews?.length || 0} ${mineBadges(f.id)}</div></div><div class="score">${s == null ? '–' : s.toFixed(1) + '★'}</div>`;
      item.onclick = () => openFood(p.id, f.id);
      item.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openFood(p.id, f.id); } };
      el.topList.appendChild(item);
    });
    if (!pool.length) el.topList.innerHTML = '<div class="muted" style="padding:16px">暂无数据</div>';
    return;
  }
  const pool = collectFoods(fs, now);
  const filtering = fs.q || fs.tag || fs.maxP || fs.maxD || fs.mine || fs.openOnly;
  const byPlace = new Map();
  for (const e of pool) {
    if (!byPlace.has(e.p.id)) byPlace.set(e.p.id, { p: e.p, st: e.st, d: e.d, items: [] });
    byPlace.get(e.p.id).items.push(e);
  }
  for (const p of DB.places) {
    const g = byPlace.get(p.id);
    if (filtering && !g) continue;
    const st = g ? g.st : openState(p, now);
    const d = g ? g.d : distNJU(p);
    const card = document.createElement('div'); card.className = 'place-card'; card.dataset.place = p.id;
    const nav = `https://uri.amap.com/marker?position=${p.lng},${p.lat}&name=${encodeURIComponent(p.name)}`;
    card.innerHTML = `<h4><span class="dot ${st.st}"></span>${esc(p.name)}</h4>
      <div class="meta"><span>${st.label}</span><span>${d}m</span>${p.phone ? `<span>${esc(p.phone)}</span>` : ''}</div>
      <div class="meta"><a href="#" data-act="locate">定位</a><a href="${nav}" target="_blank" rel="noopener">导航</a><a href="#" data-act="addfood">+ 加食物</a><a href="#" data-act="edithours">改时间/电话</a></div>
      <div class="foods"></div>`;
    const box = card.querySelector('.foods');
    (filtering && g ? g.items : p.foods.map(f => ({ f, s: bayes(f) }))).forEach(({ f, s }) => box.appendChild(foodRow(p, f, s)));
    card.querySelector('[data-act=locate]').onclick = (e) => { e.preventDefault(); map.flyTo([p.lat, p.lng], 17); markers.get(p.id)?.openPopup(); };
    card.querySelector('[data-act=addfood]').onclick = (e) => { e.preventDefault(); quickAddFood(p); };
    card.querySelector('[data-act=edithours]').onclick = (e) => {
      e.preventDefault();
      const h = prompt('营业时间', p.hours || '');
      if (h !== null) p.hours = h.trim();
      const ph = prompt('电话', p.phone || '');
      if (ph !== null) p.phone = ph.trim();
      commitAll(); snackbar('已更新');
    };
    el.placeList.appendChild(card);
  }
  if (!el.placeList.children.length) el.placeList.innerHTML = '<div class="muted" style="padding:16px">暂无结果</div>';
}

// ---------- 11. 新建地点 / 食物 ----------
function quickAddFood(p) {
  $('#f-place-name').value = p.name; $('#f-hours').value = p.hours || ''; $('#f-phone').value = p.phone || '';
  $('#f-lat').value = p.lat.toFixed(6); $('#f-lng').value = p.lng.toFixed(6);
  $('#f-food-name').value = ''; $('#f-price').value = ''; $('#f-tags').value = ''; $('#f-desc').value = '';
  $('#dlg-place').showModal();
}
$('#form-place').addEventListener('submit', (e) => {
  if (e.submitter?.value === 'cancel') return;
  e.preventDefault();
  const pname = $('#f-place-name').value.trim() || '未命名地点';
  const fname = $('#f-food-name').value.trim(); if (!fname) return;
  const lat = +$('#f-lat').value, lng = +$('#f-lng').value;
  let place = nearestPlace(lat, lng);
  if (!place) { place = { id: uid('p'), name: pname, lat, lng, hours: $('#f-hours').value.trim(), phone: $('#f-phone').value.trim(), foods: [] }; DB.places.push(place); }
  place.foods.push({
    id: uid('f'), name: fname, price: $('#f-price').value ? +$('#f-price').value : null,
    tags: $('#f-tags').value.split(/[\s,，]+/).filter(Boolean).slice(0, 6),
    desc: $('#f-desc').value.trim(), createdAt: new Date().toISOString(), reviews: []
  });
  commitAll();
  $('#dlg-place').close(); snackbar(`已收录「${fname}」`);
  map.flyTo([place.lat, place.lng], 17);
});

// ---------- 12. 食物详情 + 多维评价 ----------
const DIMS = [['taste', '口味'], ['portion', '分量'], ['value', '性价比'], ['queue', '排队/出餐']];
function dimsHtml(f) {
  return DIMS.map(([k, n]) => { const v = dimAvg(f, k); return `<div class="dim"><span>${n}</span><div class="bar"><i style="width:${v == null ? 0 : v / 5 * 100}%"></i></div><span>${v == null ? '–' : v.toFixed(1)}</span></div>`; }).join('');
}
function openFood(pid, fid) {
  const p = DB.places.find(x => x.id === pid), f = p?.foods.find(x => x.id === fid); if (!f) return;
  const b = bayes(f), st = openState(p, new Date());
  const nav = `https://uri.amap.com/marker?position=${p.lng},${p.lat}&name=${encodeURIComponent(p.name)}`;
  $('#food-detail').innerHTML = `
    <h3>${esc(f.name)} <span class="muted">${esc(p.name)}</span></h3>
    <div class="kv"><span>综合 <b>${b == null ? '暂无评分' : b.toFixed(2) + ' ★'}</b>（${f.reviews?.length || 0}评）</span>
    <span>人均 <b>${f.price ? '¥' + esc(f.price) : '—'}</b></span>
    <span>${st.label} · ${distNJU(p)}m</span><span>${p.phone ? esc(p.phone) + ' · ' : ''}<a href="${nav}" target="_blank" rel="noopener">导航</a></span></div>
    <div>${(f.tags || []).map(t => `<span class="tag">${esc(t)}</span>`).join('') || '<span class="muted">无标签</span>'}</div>
    ${f.desc ? `<p>${esc(f.desc)}</p>` : ''}
    <div class="dims">${dimsHtml(f)}</div>
    <div class="actions-row">
      <button class="btn-tonal ${hasMine('want', f.id) ? 'on' : ''}" id="m-want">❤️ 想吃</button>
      <button class="btn-tonal ${hasMine('eaten', f.id) ? 'on' : ''}" id="m-eaten">✅ 吃过</button>
      <button class="btn-tonal ${hasMine('fav', f.id) ? 'on' : ''}" id="m-fav">⭐ 收藏</button>
      <button class="btn-tonal" id="d-edit">✏️ 编辑</button>
      <button class="btn-tonal" id="d-del">🗑 删除</button>
      <button class="btn-text" id="d-close">关闭</button>
    </div>
    <h4>评价（${f.reviews?.length || 0}）</h4>
    <div>${(f.reviews || []).map(r => `<div class="review"><b>${overall(r).toFixed(1)}★</b>
      <span class="muted">口${r.taste} · 量${r.portion} · 价${r.value} · 队${r.queue}</span>${r.text ? `<br/>${esc(r.text)}` : ''}
      <div class="u">${esc(r.user || '匿名')} · ${esc((r.createdAt || '').slice(0, 10))} · <a href="#" data-delrev="${r.id}">删除</a> · <a href="#" data-report="${r.id}">举报</a></div></div>`).join('') || '<p class="muted">暂无评价</p>'}</div>
    <hr/><h4>写评价</h4>
    <label>昵称<input id="r-user" maxlength="20" placeholder="如：仙林干饭人" /></label>
    <div class="grid4">
      <label>口味<select id="r-taste"><option>5</option><option>4</option><option selected>3</option><option>2</option><option>1</option></select></label>
      <label>分量<select id="r-portion"><option>5</option><option>4</option><option selected>3</option><option>2</option><option>1</option></select></label>
      <label>性价比<select id="r-value"><option>5</option><option>4</option><option selected>3</option><option>2</option><option>1</option></select></label>
      <label>排队/出餐<select id="r-queue"><option>5</option><option>4</option><option selected>3</option><option>2</option><option>1</option></select></label>
    </div>
    <label>评价内容<textarea id="r-text" maxlength="500" placeholder="味道 / 分量 / 排队 / 推荐菜…"></textarea></label>
    <menu><button class="btn-filled" id="r-submit">发表评价</button></menu>`;
  const dlg = $('#dlg-food'); dlg.showModal();
  $('#d-close').onclick = () => dlg.close();
  $('#m-want').onclick = () => { toggleMine('want', f.id); openFood(pid, fid); };
  $('#m-eaten').onclick = () => { toggleMine('eaten', f.id); openFood(pid, fid); };
  $('#m-fav').onclick = () => { toggleMine('fav', f.id); openFood(pid, fid); };
  $('#d-del').onclick = () => {
    if (!confirm('删除该食物及其全部评价？')) return;
    p.foods = p.foods.filter(x => x.id !== fid);
    if (!p.foods.length) DB.places = DB.places.filter(x => x.id !== pid);
    commitAll(); dlg.close(); snackbar('已删除');
  };
  $('#d-edit').onclick = () => {
    const name = prompt('食物名称', f.name); if (name !== null && name.trim()) f.name = name.trim();
    const price = prompt('人均价格', f.price ?? ''); if (price !== null) f.price = price === '' ? null : +price;
    const tags = prompt('标签（空格分隔）', (f.tags || []).join(' ')); if (tags !== null) f.tags = tags.split(/[\s,，]+/).filter(Boolean);
    const desc = prompt('简介', f.desc || ''); if (desc !== null) f.desc = desc;
    commitLists(); openFood(pid, fid); snackbar('已保存');
  };
  document.querySelectorAll('[data-delrev]').forEach(a => a.onclick = (e) => { e.preventDefault(); f.reviews = f.reviews.filter(r => r.id !== a.dataset.delrev); commitLists(); openFood(pid, fid); });
  document.querySelectorAll('[data-report]').forEach(a => a.onclick = async (e) => { e.preventDefault(); const reason = prompt('举报原因（可选）'); if (reason === null) return; if (window.Sync) await Sync.report('review', a.dataset.report, reason.trim()); snackbar('已收到'); });
  $('#r-submit').onclick = () => {
    const text = $('#r-text').value.trim();
    f.reviews.unshift({
      id: uid('r'), user: $('#r-user').value.trim() || '匿名同学',
      taste: +$('#r-taste').value, portion: +$('#r-portion').value, value: +$('#r-value').value, queue: +$('#r-queue').value,
      text, createdAt: new Date().toISOString()
    });
    commitLists(); openFood(pid, fid); snackbar('已发表');
  };
}

// ---------- 13. 浮窗折叠/展开（拖拽小横条，点按切换） ----------
function paneTopFor(collapsed) {
  const cur = el.pane.classList.contains('collapsed');
  el.pane.classList.add('no-anim');
  el.pane.classList.toggle('collapsed', collapsed);
  const t = el.pane.offsetTop;
  el.pane.classList.toggle('collapsed', cur);
  el.pane.classList.remove('no-anim');
  return t;
}
function snapPane(toCollapsed, fromTop) {
  const startTop = (fromTop ?? el.pane.offsetTop);
  el.pane.style.top = '';
  el.pane.classList.toggle('collapsed', toCollapsed);
  el.grabber.setAttribute('aria-expanded', String(!toCollapsed));
  const endTop = el.pane.offsetTop;
  if (!toCollapsed) {
    el.pane.classList.add('pop');
    setTimeout(() => el.pane.classList.remove('pop'), 320);
  }
  if (startTop === endTop) return;
  el.pane.style.top = startTop + 'px';
  el.pane.getBoundingClientRect();
  el.pane.style.transition = 'top .26s cubic-bezier(.32,.72,0,1)';
  el.pane.style.top = endTop + 'px';
  let done = false;
  const finish = () => { if (done) return; done = true; el.pane.style.top = ''; el.pane.style.transition = ''; el.pane.removeEventListener('transitionend', finish); };
  el.pane.addEventListener('transitionend', finish);
  setTimeout(finish, 350);
}
let drag = null;
el.grabber.addEventListener('pointerdown', (e) => {
  try { el.grabber.setPointerCapture(e.pointerId); } catch {}
  const wasCollapsed = el.pane.classList.contains('collapsed');
  drag = {
    startY: e.clientY, startTop: el.pane.offsetTop, wasCollapsed,
    expTop: paneTopFor(false), colTop: paneTopFor(true),
    lastY: e.clientY, lastT: performance.now(), v: 0, moved: false
  };
  el.pane.style.transition = 'none';
  e.preventDefault();
});
el.grabber.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dy = e.clientY - drag.startY;
  if (Math.abs(dy) > 4) drag.moved = true;
  const now = performance.now();
  drag.v = (e.clientY - drag.lastY) / Math.max(1, now - drag.lastT);
  drag.lastY = e.clientY; drag.lastT = now;
  const lo = Math.min(drag.expTop, drag.colTop), hi = Math.max(drag.expTop, drag.colTop);
  el.pane.style.top = Math.min(hi, Math.max(lo, drag.startTop + dy)) + 'px';
  const shouldCollapse = el.pane.offsetTop > (drag.expTop + drag.colTop) / 2;
  if (shouldCollapse !== el.pane.classList.contains('collapsed')) {
    el.pane.classList.toggle('collapsed', shouldCollapse);
    el.grabber.setAttribute('aria-expanded', String(!shouldCollapse));
  }
});
function endDrag() {
  if (!drag) return;
  const d = drag; drag = null;
  el.pane.style.transition = '';
  if (!d.moved) { snapPane(!d.wasCollapsed); return; }
  let toCollapsed;
  if (d.v > 0.45) toCollapsed = true;
  else if (d.v < -0.45) toCollapsed = false;
  else toCollapsed = el.pane.offsetTop > (d.expTop + d.colTop) / 2;
  snapPane(toCollapsed, el.pane.offsetTop);
}
el.grabber.addEventListener('pointerup', endDrag);
el.grabber.addEventListener('pointercancel', endDrag);
el.grabber.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); snapPane(!el.pane.classList.contains('collapsed')); }
});

// ---------- 14. 工具栏与启动 ----------
$('#btn-fab-add').onclick = () => { addMode = !addMode; setFab(); };
$('#btn-random').onclick = () => {
  const pool = collectFoods(currentFilters(), new Date());
  const card = $('#random-card');
  if (!pool.length) { card.classList.remove('hidden'); card.innerHTML = '暂无符合筛选的食物'; return; }
  const { p, f, s } = pool[Math.floor(Math.random() * pool.length)];
  card.classList.remove('hidden');
  card.innerHTML = `<h3>🎲 ${esc(f.name)}</h3><p>📍 ${esc(p.name)} · ${f.price ? ('¥' + esc(f.price) + ' · ') : ''}${s == null ? '暂无评分' : s.toFixed(1) + '★'}（${f.reviews?.length || 0}评）· ${distNJU(p)}m</p>
    <button class="btn-filled" id="rc-go">查看详情</button> <button class="btn-text" id="rc-x">换一个</button> <button class="btn-text" id="rc-hide">收起</button>`;
  map.flyTo([p.lat, p.lng], 17); markers.get(p.id)?.openPopup();
  $('#rc-go').onclick = () => { card.classList.add('hidden'); openFood(p.id, f.id); };
  $('#rc-x').onclick = () => $('#btn-random').click();
  $('#rc-hide').onclick = () => card.classList.add('hidden');
};
$('#btn-export').onclick = () => {
  const blob = new Blob([JSON.stringify(DB, null, 2)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = 'njeatwhat-export.json'; a.click(); snackbar('已导出');
};
$('#file-import').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try { const j = JSON.parse(await f.text()); if (!j.places) throw 0; DB = j; commitAll(); snackbar('导入成功'); }
  catch { snackbar('导入失败'); } e.target.value = '';
};
$('#btn-import').onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#file-import').click(); } };
el.tabList.onclick = () => { mode = 'list'; renderList(); };
el.tabTop.onclick = () => { mode = 'top'; renderList(); };
el.q.addEventListener('input', debounce(renderList, SEARCH_DEBOUNCE_MS));
[el.sort, el.filterTag, el.filterPrice, el.filterDist, el.filterMine, el.filterOpen].forEach(s => s.addEventListener('input', renderList));

initTheme();
load().then(() => { renderMarkers(); renderList(); setFab(); map.invalidateSize(); if (window.Sync) Sync.init({ getDB: () => DB, save, renderMarkers, renderList }); });
if ('serviceWorker' in navigator) { window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {})); }
