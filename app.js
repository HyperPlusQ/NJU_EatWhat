/* NJU EatWhat — MD3 Expressive / 全屏地图 + 内容浮窗 / 无图版 / 纯静态 / GitHub Pages
 * Place {id,name,lat,lng,hours,phone,foods[]} / Food {id,name,price,tags,desc,createdAt,reviews[]}
 * Review {id,user,taste,portion,value,queue,text,createdAt}
 */
const LS_KEY = 'njeatwhat_v2';
const MINE_KEY = 'njeatwhat_mine_v2';
const THEME_KEY = 'njeatwhat_theme';
const MERGE_M = 30;
const NJU = [32.1145, 118.9530];
const BAYES_M = 3.5, BAYES_C = 3;

let DB = { places: [] };
let MINE = { want: [], eaten: [], fav: [] };
let markers = new Map();
let addMode = false;
let mode = 'list';

const $ = (s) => document.querySelector(s);
const esc = (s = '') => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = (p = 'id') => p + '_' + Math.random().toString(36).slice(2, 9);
const distM = (a, b, c, d) => { const R = 6371000, r = x => x * Math.PI / 180; const h = Math.sin(r(c - a) / 2) ** 2 + Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(r(d - b) / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
const overall = (r) => ((+r.taste || 0) + (+r.portion || 0) + (+r.value || 0) + (+r.queue || 0)) / 4;
const bayes = (f) => { const n = f.reviews?.length || 0; if (!n) return null; const s = f.reviews.reduce((a, x) => a + overall(x), 0); return (BAYES_C * BAYES_M + s) / (BAYES_C + n); };
const dimAvg = (f, k) => { const n = f.reviews?.length || 0; if (!n) return null; return f.reviews.reduce((a, x) => a + (+x[k] || 0), 0) / n; };
const distNJU = (p) => Math.round(distM(NJU[0], NJU[1], p.lat, p.lng));

let snackTimer = null;
function snackbar(msg) {
  const el = $('#snackbar');
  el.textContent = msg; el.classList.add('show');
  clearTimeout(snackTimer); snackTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

function initTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  const root = document.documentElement;
  const apply = (t) => {
    root.dataset.theme = t;
    const ic = $('#btn-theme').querySelector('.ms');
    if (ic) ic.textContent = t === 'dark' ? 'light_mode' : 'dark_mode';
  };
  if (saved === 'light' || saved === 'dark') { apply(saved); }
  else if (window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches) { apply('dark'); }
  else { apply('light'); }
  $('#btn-theme').onclick = () => {
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem(THEME_KEY, next); apply(next);
    snackbar(next === 'dark' ? '深色' : '浅色');
  };
}

function parseHours(h) {
  const m = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/.exec((h || '').trim());
  if (!m) return null;
  return { a: +m[1] * 60 + +m[2], b: +m[3] * 60 + +m[4] };
}
function openState(place, now = new Date()) {
  const h = parseHours(place.hours);
  if (!h) return { st: 'unknown', label: place.hours ? `⏰ ${esc(place.hours)}` : '⏰ 未知' };
  const cur = now.getHours() * 60 + now.getMinutes();
  const open = h.a <= h.b ? (cur >= h.a && cur <= h.b) : (cur >= h.a || cur <= h.b);
  return { st: open ? 'open' : 'closed', label: `${open ? '● 营业中' : '○ 休息中'} ${esc(place.hours)}` };
}

// ---------- map ----------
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
map.on('click', async (e) => {
  if (!addMode) return;
  $('#f-lat').value = e.latlng.lat.toFixed(6);
  $('#f-lng').value = e.latlng.lng.toFixed(6);
  const near = nearestPlace(e.latlng.lat, e.latlng.lng);
  $('#f-place-name').value = near ? near.name : await guessName(e.latlng);
  $('#f-hours').value = near?.hours || '';
  $('#f-phone').value = near?.phone || '';
  $('#dlg-place').showModal();
});
async function guessName(ll) {
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${ll.lat}&lon=${ll.lng}&zoom=17&accept-language=zh`).then(x => x.json()).catch(() => null);
    if (r?.display_name) return r.display_name.split(',').slice(0, 2).join(' ').slice(0, 24);
  } catch {}
  return '';
}

// ---------- storage ----------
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
  MINE[kind] = [...s]; save(); render();
}

// ---------- filter / sort ----------
function allTags() { const s = new Set(); DB.places.forEach(p => p.foods.forEach(f => (f.tags || []).forEach(t => s.add(t)))); return [...s].sort(); }
function passFilters(p, f) {
  const q = $('#q').value.trim().toLowerCase(), tag = $('#filter-tag').value;
  const maxP = +$('#filter-price').value || 0, maxD = +$('#filter-dist').value || 0;
  const mine = $('#filter-mine').value, openOnly = $('#filter-open').checked;
  if (q && !((f.name + (f.desc || '') + p.name + (f.tags || []).join(' ')).toLowerCase().includes(q))) return false;
  if (tag && !(f.tags || []).includes(tag)) return false;
  if (maxP && (+f.price || 1e9) > maxP) return false;
  if (maxD && distNJU(p) > maxD) return false;
  if (mine && !hasMine(mine, f.id)) return false;
  if (openOnly && openState(p).st !== 'open') return false;
  return true;
}
function sortFoods(arr, placeOf) {
  const sort = $('#sort').value;
  const getP = (f) => placeOf ? placeOf(f) : DB.places.find(p => p.foods.includes(f));
  arr.sort((a, b) => {
    if (sort === 'reviews_desc') return (b.reviews?.length || 0) - (a.reviews?.length || 0);
    if (sort === 'price_asc') return (+a.price || 1e9) - (+b.price || 1e9);
    if (sort === 'price_desc') return (+b.price || -1) - (+a.price || -1);
    if (sort === 'distance_asc') return distNJU(getP(a)) - distNJU(getP(b));
    if (sort === 'newest') return (b.createdAt || '').localeCompare(a.createdAt || '');
    return (bayes(b) ?? -1) - (bayes(a) ?? -1);
  });
  return arr;
}

// ---------- render ----------
function mineBadges(fid) {
  return `${hasMine('want', fid) ? '❤️' : ''}${hasMine('eaten', fid) ? '✅' : ''}${hasMine('fav', fid) ? '⭐' : ''}`;
}
function foodRow(p, f) {
  const b = bayes(f);
  const row = document.createElement('div'); row.className = 'food-row';
  row.setAttribute('role', 'button'); row.setAttribute('tabindex', '0');
  row.setAttribute('aria-label', `${f.name}，${b == null ? '暂无评分' : b.toFixed(1) + '星'}，${f.reviews?.length || 0}条评价`);
  row.innerHTML = `<div class="t"><b>${esc(f.name)} <span class="badges">${mineBadges(f.id)}</span></b>
    <span class="s">${f.price ? ('¥' + esc(f.price) + ' · ') : ''}${(f.tags || []).map(t => `#${esc(t)}`).join(' ') || '无标签'} · 💬${f.reviews?.length || 0}</span></div>
    <div class="score">${b == null ? '–' : b.toFixed(1) + '★'}</div>`;
  row.onclick = () => openFood(p.id, f.id);
  row.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openFood(p.id, f.id); } };
  return row;
}
function render() {
  const sel = $('#filter-tag'), cur = sel.value;
  sel.innerHTML = '<option value="">全部标签</option>' + allTags().map(t => `<option>${esc(t)}</option>`).join('');
  if ([...sel.options].some(o => o.value === cur)) sel.value = cur;
  markers.forEach(m => m.remove()); markers.clear();
  const list = $('#place-list'), top = $('#top-list');
  list.innerHTML = ''; top.innerHTML = '';
  $('#tab-list').classList.toggle('active', mode === 'list');
  $('#tab-top').classList.toggle('active', mode === 'top');
  $('#tab-list').setAttribute('aria-selected', String(mode === 'list'));
  $('#tab-top').setAttribute('aria-selected', String(mode === 'top'));
  list.classList.toggle('hidden', mode !== 'list');
  top.classList.toggle('hidden', mode !== 'top');

  if (mode === 'top') {
    const all = [];
    DB.places.forEach(p => p.foods.forEach(f => { if (passFilters(p, f)) all.push([p, f]); }));
    all.sort((a, b) => (bayes(b[1]) ?? -1) - (bayes(a[1]) ?? -1));
    all.slice(0, 10).forEach(([p, f], i) => {
      const b = bayes(f);
      const el = document.createElement('div'); el.className = 'rank';
      el.setAttribute('role', 'button'); el.setAttribute('tabindex', '0');
      el.innerHTML = `<div class="no">${i + 1}</div><div class="t"><b>${esc(f.name)}</b><div class="s">${esc(p.name)} · ${f.price ? '¥' + esc(f.price) + ' · ' : ''}💬${f.reviews?.length || 0} ${mineBadges(f.id)}</div></div><div class="score">${b == null ? '–' : b.toFixed(1) + '★'}</div>`;
      el.onclick = () => openFood(p.id, f.id);
      el.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openFood(p.id, f.id); } };
      top.appendChild(el);
    });
    if (!top.children.length) top.innerHTML = '<div class="muted" style="padding:16px">暂无数据</div>';
    return;
  }
  DB.places.forEach(p => {
    const foods = sortFoods(p.foods.filter(f => passFilters(p, f)));
    const filtering = $('#q').value || $('#filter-tag').value || $('#filter-price').value || $('#filter-dist').value || $('#filter-mine').value || $('#filter-open').checked;
    if (filtering && !foods.length) return;
    const st = openState(p);
    const m = L.marker([p.lat, p.lng]).addTo(map).bindPopup(`<b>${esc(p.name)}</b><br/>${p.foods.length} 种 · ${st.label}`);
    m.on('click', () => document.querySelector(`[data-place="${p.id}"]`)?.scrollIntoView({ behavior: 'smooth' }));
    markers.set(p.id, m);
    const el = document.createElement('div'); el.className = 'place-card'; el.dataset.place = p.id;
    const nav = `https://uri.amap.com/marker?position=${p.lng},${p.lat}&name=${encodeURIComponent(p.name)}`;
    el.innerHTML = `<h4><span class="dot ${st.st}"></span>${esc(p.name)}</h4>
      <div class="meta"><span>${st.label}</span><span>${distNJU(p)}m</span>${p.phone ? `<span>${esc(p.phone)}</span>` : ''}</div>
      <div class="meta"><a href="#" data-act="locate">定位</a><a href="${nav}" target="_blank" rel="noopener">导航</a><a href="#" data-act="addfood">+ 加食物</a><a href="#" data-act="edithours">改时间/电话</a></div>
      <div class="foods"></div>`;
    const box = el.querySelector('.foods');
    (filtering ? foods : p.foods).forEach(f => box.appendChild(foodRow(p, f)));
    el.querySelector('[data-act=locate]').onclick = (e) => { e.preventDefault(); map.flyTo([p.lat, p.lng], 17); markers.get(p.id)?.openPopup(); };
    el.querySelector('[data-act=addfood]').onclick = (e) => { e.preventDefault(); quickAddFood(p); };
    el.querySelector('[data-act=edithours]').onclick = (e) => {
      e.preventDefault();
      const h = prompt('营业时间', p.hours || '');
      if (h !== null) p.hours = h.trim();
      const ph = prompt('电话', p.phone || '');
      if (ph !== null) p.phone = ph.trim();
      save(); render(); snackbar('已更新');
    };
    list.appendChild(el);
  });
  if (!list.children.length) list.innerHTML = '<div class="muted" style="padding:16px">暂无结果</div>';
}

// ---------- add ----------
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
  const food = {
    id: uid('f'), name: fname, price: $('#f-price').value ? +$('#f-price').value : null,
    tags: $('#f-tags').value.split(/[\s,，]+/).filter(Boolean).slice(0, 6),
    desc: $('#f-desc').value.trim(), createdAt: new Date().toISOString(), reviews: []
  };
  place.foods.push(food); save(); render();
  $('#dlg-place').close(); snackbar(`已收录「${fname}」`);
  map.flyTo([place.lat, place.lng], 17);
});

// ---------- detail + 多维评价 ----------
const DIMS = [['taste', '口味'], ['portion', '分量'], ['value', '性价比'], ['queue', '排队/出餐']];
function dimsHtml(f) {
  return DIMS.map(([k, n]) => { const v = dimAvg(f, k); return `<div class="dim"><span>${n}</span><div class="bar"><i style="width:${v == null ? 0 : v / 5 * 100}%"></i></div><span>${v == null ? '–' : v.toFixed(1)}</span></div>`; }).join('');
}
function openFood(pid, fid) {
  const p = DB.places.find(x => x.id === pid), f = p?.foods.find(x => x.id === fid); if (!f) return;
  const b = bayes(f), st = openState(p);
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
      <div class="u">${esc(r.user || '匿名')} · ${esc((r.createdAt || '').slice(0, 10))} · <a href="#" data-delrev="${r.id}">删除</a></div></div>`).join('') || '<p class="muted">暂无评价</p>'}</div>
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
    save(); render(); dlg.close(); snackbar('已删除');
  };
  $('#d-edit').onclick = () => {
    const name = prompt('食物名称', f.name); if (name !== null && name.trim()) f.name = name.trim();
    const price = prompt('人均价格', f.price ?? ''); if (price !== null) f.price = price === '' ? null : +price;
    const tags = prompt('标签（空格分隔）', (f.tags || []).join(' ')); if (tags !== null) f.tags = tags.split(/[\s,，]+/).filter(Boolean);
    const desc = prompt('简介', f.desc || ''); if (desc !== null) f.desc = desc;
    save(); render(); openFood(pid, fid); snackbar('已保存');
  };
  document.querySelectorAll('[data-delrev]').forEach(a => a.onclick = (e) => { e.preventDefault(); f.reviews = f.reviews.filter(r => r.id !== a.dataset.delrev); save(); render(); openFood(pid, fid); });
  $('#r-submit').onclick = () => {
    const text = $('#r-text').value.trim();
    f.reviews.unshift({
      id: uid('r'), user: $('#r-user').value.trim() || '匿名同学',
      taste: +$('#r-taste').value, portion: +$('#r-portion').value, value: +$('#r-value').value, queue: +$('#r-queue').value,
      text, createdAt: new Date().toISOString()
    });
    save(); render(); openFood(pid, fid); snackbar('已发表');
  };
}

// ---------- 浮窗折叠/展开（拖拽小横条，点按切换） ----------
const pane = $('#info-pane'), grabber = $('#grabber');
function paneTopFor(collapsed) {
  const cur = pane.classList.contains('collapsed');
  pane.classList.add('no-anim');
  pane.classList.toggle('collapsed', collapsed);
  const t = pane.offsetTop;
  pane.classList.toggle('collapsed', cur);
  pane.classList.remove('no-anim');
  return t;
}
function snapPane(toCollapsed, fromTop) {
  const startTop = (fromTop ?? pane.offsetTop);
  pane.style.top = '';
  pane.classList.toggle('collapsed', toCollapsed);
  grabber.setAttribute('aria-expanded', String(!toCollapsed));
  const endTop = pane.offsetTop;
  if (!toCollapsed) {
    pane.classList.add('pop');
    setTimeout(() => pane.classList.remove('pop'), 400);
  }
  if (startTop === endTop) return;
  pane.style.top = startTop + 'px';
  pane.getBoundingClientRect();
  pane.style.transition = 'top .34s cubic-bezier(.32,.72,0,1)';
  pane.style.top = endTop + 'px';
  let done = false;
  const finish = () => { if (done) return; done = true; pane.style.top = ''; pane.style.transition = ''; pane.removeEventListener('transitionend', finish); };
  pane.addEventListener('transitionend', finish);
  setTimeout(finish, 450);
}
let drag = null;
grabber.addEventListener('pointerdown', (e) => {
  try { grabber.setPointerCapture(e.pointerId); } catch {}
  const wasCollapsed = pane.classList.contains('collapsed');
  drag = {
    startY: e.clientY, startTop: pane.offsetTop, wasCollapsed,
    expTop: paneTopFor(false), colTop: paneTopFor(true),
    lastY: e.clientY, lastT: performance.now(), v: 0, moved: false
  };
  pane.style.transition = 'none';
  e.preventDefault();
});
grabber.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dy = e.clientY - drag.startY;
  if (Math.abs(dy) > 4) drag.moved = true;
  const now = performance.now();
  drag.v = (e.clientY - drag.lastY) / Math.max(1, now - drag.lastT);
  drag.lastY = e.clientY; drag.lastT = now;
  const lo = Math.min(drag.expTop, drag.colTop), hi = Math.max(drag.expTop, drag.colTop);
  pane.style.top = Math.min(hi, Math.max(lo, drag.startTop + dy)) + 'px';
  const shouldCollapse = pane.offsetTop > (drag.expTop + drag.colTop) / 2;
  if (shouldCollapse !== pane.classList.contains('collapsed')) {
    pane.classList.toggle('collapsed', shouldCollapse);
    grabber.setAttribute('aria-expanded', String(!shouldCollapse));
  }
});
function endDrag() {
  if (!drag) return;
  const d = drag; drag = null;
  pane.style.transition = '';
  if (!d.moved) { snapPane(!d.wasCollapsed); return; }
  let toCollapsed;
  if (d.v > 0.45) toCollapsed = true;
  else if (d.v < -0.45) toCollapsed = false;
  else toCollapsed = pane.offsetTop > (d.expTop + d.colTop) / 2;
  snapPane(toCollapsed, pane.offsetTop);
}
grabber.addEventListener('pointerup', endDrag);
grabber.addEventListener('pointercancel', endDrag);
grabber.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); snapPane(!pane.classList.contains('collapsed')); }
});

// ---------- toolbar ----------
$('#btn-fab-add').onclick = () => { addMode = !addMode; setFab(); };
$('#btn-random').onclick = () => {
  const pool = []; DB.places.forEach(p => p.foods.forEach(f => { if (passFilters(p, f)) pool.push([p, f]); }));
  const card = $('#random-card');
  if (!pool.length) { card.classList.remove('hidden'); card.innerHTML = '暂无符合筛选的食物'; return; }
  const [p, f] = pool[Math.floor(Math.random() * pool.length)];
  const b = bayes(f);
  card.classList.remove('hidden');
  card.innerHTML = `<h3>🎲 ${esc(f.name)}</h3><p>📍 ${esc(p.name)} · ${f.price ? ('¥' + esc(f.price) + ' · ') : ''}${b == null ? '暂无评分' : b.toFixed(1) + '★'}（${f.reviews?.length || 0}评）· ${distNJU(p)}m</p>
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
  try { const j = JSON.parse(await f.text()); if (!j.places) throw 0; DB = j; save(); render(); snackbar('导入成功'); }
  catch { snackbar('导入失败'); } e.target.value = '';
};
$('#btn-import').onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#file-import').click(); } };
$('#tab-list').onclick = () => { mode = 'list'; render(); };
$('#tab-top').onclick = () => { mode = 'top'; render(); };
['#q', '#sort', '#filter-tag', '#filter-price', '#filter-dist', '#filter-mine', '#filter-open'].forEach(s => $(s).addEventListener('input', render));

initTheme();
load().then(() => { render(); setFab(); map.invalidateSize(); });
if ('serviceWorker' in navigator) { window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {})); }
