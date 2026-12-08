/* NJU EatWhat 云同步（Supabase，可选）
 * 无配置/无网络时静默降级为纯本地，不影响现有功能。
 * v1 语义：新增全网可见（insert-only）；同 id 冲突云端优先；编辑/删除仅本地。
 * 字段映射：desc<->description，user<->nickname，text<->body。
 */
window.Sync = (() => {
  const CFG_URL = './data/sync-config.json';
  const LS_SYNCED = 'njeatwhat_synced_v1';
  let api = null, client = null, synced = null, pushTimer = null;
  const orphans = { foods: [], reviews: [] };

  function loadSynced() {
    try { return JSON.parse(localStorage.getItem(LS_SYNCED)) || { places: [], foods: [], reviews: [] }; }
    catch { return { places: [], foods: [], reviews: [] }; }
  }
  function markSynced(kind, ids) {
    const s = new Set(synced[kind]);
    ids.forEach(id => s.add(id));
    synced[kind] = [...s];
    try { localStorage.setItem(LS_SYNCED, JSON.stringify(synced)); } catch {}
  }
  const isSynced = (kind, id) => synced[kind].includes(id);

  function findFood(fid) {
    for (const p of api.getDB().places) {
      const f = p.foods.find(x => x.id === fid);
      if (f) return { p, f };
    }
    return null;
  }
  function mergePlace(r) {
    const db = api.getDB();
    let p = db.places.find(x => x.id === r.id);
    if (!p) {
      p = { id: r.id, name: r.name, lat: r.lat, lng: r.lng, hours: r.hours || '', phone: r.phone || '', foods: [] };
      db.places.push(p);
      markSynced('places', [r.id]);
      return true;
    }
    let ch = false;
    const want = { name: r.name, lat: r.lat, lng: r.lng, hours: r.hours || '', phone: r.phone || '' };
    for (const k of Object.keys(want)) if (p[k] !== want[k]) { p[k] = want[k]; ch = true; }
    markSynced('places', [r.id]);
    return ch;
  }
  function mergeFood(r) {
    const db = api.getDB();
    const p = db.places.find(x => x.id === r.place_id);
    if (!p) {
      if (!orphans.foods.some(x => x.id === r.id)) orphans.foods.push(r);
      return false;
    }
    let f = p.foods.find(x => x.id === r.id);
    if (!f) {
      f = { id: r.id, name: r.name, price: r.price, tags: r.tags || [], desc: r.description || '', createdAt: r.created_at, reviews: [] };
      p.foods.push(f);
      markSynced('foods', [r.id]);
      return true;
    }
    let ch = false;
    const want = { name: r.name, price: r.price, desc: r.description || '', createdAt: r.created_at };
    for (const k of Object.keys(want)) if (f[k] !== want[k]) { f[k] = want[k]; ch = true; }
    const tags = r.tags || [];
    if (JSON.stringify(f.tags || []) !== JSON.stringify(tags)) { f.tags = tags; ch = true; }
    markSynced('foods', [r.id]);
    return ch;
  }
  function mergeReview(r, sort = true) {
    const hit = findFood(r.food_id);
    if (!hit) {
      if (!orphans.reviews.some(x => x.id === r.id)) orphans.reviews.push(r);
      return false;
    }
    if (!hit.f.reviews.some(x => x.id === r.id)) {
      hit.f.reviews.unshift({ id: r.id, user: r.nickname || '匿名', taste: r.taste, portion: r.portion, value: r.value, queue: r.queue, text: r.body || '', createdAt: r.created_at });
      markSynced('reviews', [r.id]);
      return true;
    }
    markSynced('reviews', [r.id]);
    return false;
  }
  function retryOrphans() {
    let ch = false;
    orphans.foods = orphans.foods.filter(r => { if (mergeFood(r)) { ch = true; return false; } return true; });
    orphans.reviews = orphans.reviews.filter(r => { if (mergeReview(r)) { ch = true; return false; } return true; });
    return ch;
  }
  function rerender() { api.save(); api.renderMarkers(); api.renderList(); }

  async function pull() {
    const [pl, fo, re] = await Promise.all([
      client.from('places').select('*').eq('hidden', false),
      client.from('foods').select('*').eq('hidden', false),
      client.from('reviews').select('*').eq('hidden', false).order('created_at', { ascending: false }),
    ]);
    if (pl.error || fo.error || re.error) return;
    let ch = false;
    (pl.data || []).forEach(r => { if (mergePlace(r)) ch = true; });
    (fo.data || []).forEach(r => { if (mergeFood(r)) ch = true; });
    (re.data || []).forEach(r => { if (mergeReview(r)) ch = true; });
    if (retryOrphans()) ch = true;
    api.getDB().places.forEach(p => p.foods.forEach(f => f.reviews.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))));
    if (ch) rerender();
  }

  async function push() {
    if (!client) return;
    const db = api.getDB();
    for (const p of db.places.filter(p => !isSynced('places', p.id))) {
      const { error } = await client.from('places').insert({ id: p.id, name: p.name, lat: p.lat, lng: p.lng, hours: p.hours || null, phone: p.phone || null });
      if (!error) markSynced('places', [p.id]);
    }
    for (const p of db.places) {
      if (!isSynced('places', p.id)) continue;
      for (const f of p.foods.filter(f => !isSynced('foods', f.id))) {
        const { error } = await client.from('foods').insert({ id: f.id, place_id: p.id, name: f.name, price: f.price, tags: f.tags || [], description: f.desc || null });
        if (!error) markSynced('foods', [f.id]);
      }
    }
    for (const p of db.places) {
      for (const f of p.foods) {
        if (!isSynced('foods', f.id)) continue;
        for (const r of (f.reviews || []).filter(r => !isSynced('reviews', r.id))) {
          const { error } = await client.from('reviews').insert({ id: r.id, food_id: f.id, nickname: r.user || '匿名', taste: r.taste, portion: r.portion, value: r.value, queue: r.queue, body: r.text || null });
          if (!error) markSynced('reviews', [r.id]);
        }
      }
    }
  }
  function pushSoon() { if (!client) return; clearTimeout(pushTimer); pushTimer = setTimeout(() => push().catch(() => {}), 800); }

  async function report(kind, targetId, reason) {
    if (!client) return false;
    const { error } = await client.from('reports').insert({ target_kind: kind, target_id: targetId, reason: reason || null });
    return !error;
  }

  async function init(a) {
    api = a; synced = loadSynced();
    let cfg;
    try { cfg = await (await fetch(CFG_URL, { cache: 'no-store' })).json(); } catch { return false; }
    if (!cfg || !cfg.supabaseUrl || !cfg.anonKey || String(cfg.anonKey).includes('PASTE')) return false;
    if (!window.supabase) return false;
    try {
      client = window.supabase.createClient(cfg.supabaseUrl, cfg.anonKey);
    } catch { return false; }
    try { await pull(); } catch {}
    try {
      client.channel('eatwhat')
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'places' }, (m) => { if (mergePlace(m.new)) rerender(); })
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'foods' }, (m) => { if (mergeFood(m.new) || retryOrphans()) rerender(); })
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'reviews' }, (m) => { if (mergeReview(m.new) || retryOrphans()) rerender(); })
        .subscribe();
    } catch {}
    pushSoon();
    return true;
  }

  return { init, pushSoon, report };
})();
