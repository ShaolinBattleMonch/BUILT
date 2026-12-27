/* DEV BUILT – Testseite (läuft vor app.js)
   Eigener Speicher (Präfix „dev.<person>.“, eigene IndexedDB), kein Service Worker, verstellbare Uhr und ein
   Supabase-Ersatz, der alles lokal im Browser hält. Das echte Konto und die echte App bleiben unberührt. */
(() => {
  'use strict';
  const RLS = window.localStorage;
  const SP = Storage.prototype, _get = SP.getItem, _set = SP.setItem, _rem = SP.removeItem;
  const rget = k => _get.call(RLS, k), rset = (k, v) => _set.call(RLS, k, v), rrem = k => _rem.call(RLS, k);

  // ---------- 3.11.4: Bildschirmgröße (CSS-Punkte, oben/unten = geschützter Rand). Die App läuft dann in einem Rahmen genau dieser Größe. ----------
  const SIZES = {
    se: ['iPhone SE', 375, 667, 20, 0], mini: ['iPhone 13 mini', 375, 812, 50, 34], e17: ['iPhone 17e, 14', 390, 844, 47, 34], i16: ['iPhone 16, 15', 393, 852, 59, 34],
    pro: ['iPhone 18 Pro, 17', 402, 874, 62, 34], air: ['iPhone Air', 420, 912, 68, 34], plus: ['iPhone 16 Plus', 430, 932, 59, 34], max: ['iPhone 18 Pro Max', 440, 956, 62, 34],
    a360: ['Android klein', 360, 800, 24, 16], a412: ['Android groß', 412, 915, 24, 16]
  };
  const size = SIZES[rget('dev.size')] ? rget('dev.size') : '', framed = window.top !== window && window.name === 'built-dev-frame';
  if (size && !framed) {
    const [n, w, h] = SIZES[size], hash = location.hash;
    window.stop();   // die App startet nur im Rahmen, nicht doppelt
    document.documentElement.innerHTML = '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>DEV BUILT</title><style>html,body{margin:0;height:100%;background:#1b1b1e;overflow:hidden}#fr{position:absolute;left:50%;top:50%;border:0;border-radius:44px;background:#000;box-shadow:0 0 0 1px #555,0 0 0 10px #000,0 0 0 11px #444}#ft{position:absolute;left:12px;top:10px;color:#a8a8a8;font:500 12px/1.4 ui-monospace,monospace}</style></head><body></body>';
    const f = document.createElement('iframe'), t = document.createElement('div');
    f.id = 'fr'; f.name = 'built-dev-frame'; f.allow = 'camera; clipboard-read; clipboard-write; web-share'; f.src = location.pathname + hash; f.title = 'DEV BUILT ' + n;
    if (h < 700) f.style.borderRadius = '4px';   // iPhone SE: eckiger Bildschirm
    f.style.width = w + 'px'; f.style.height = h + 'px'; t.id = 'ft';
    const fit = () => { const k = Math.min(1, (innerWidth - 24) / w, (innerHeight - 24) / h); f.style.transform = `translate(-50%,-50%) scale(${k})`; t.innerHTML = `${n}<br>${w} × ${h}${k < 1 ? '<br>' + Math.round(k * 100) + ' %' : ''}`; t.hidden = innerWidth < w * k + 260; };
    document.body.append(t, f); fit(); addEventListener('resize', fit);
    throw new Error('DEV: App läuft im Rahmen');
  }
  if (framed && size) { const z = SIZES[size], r = document.documentElement.style; r.setProperty('--sat', z[3] + 'px'); r.setProperty('--sab', z[4] + 'px'); }

  // ---------- Personen ----------
  const pid = n => `de000000-0000-4000-8000-00000000000${n}`;
  const PERSONS = [
    { key: 'manu', id: pid(1), name: 'Manu', buddy: 'MANUDEV1', tone: 'y', note: 'normal' },
    { key: 'robin', id: pid(2), name: 'Robin', buddy: 'ROBINDV2', tone: 'm', note: 'steigert zügig' },
    { key: 'sam', id: pid(3), name: 'Sam', buddy: 'SAMDEV03', tone: 'c', note: 'stagniert beim Bankdrücken' },
    { key: 'alex', id: pid(4), name: 'Alex', buddy: 'ALEXDEV4', tone: 'g', note: 'macht 3 Wochen Pause' },
    { key: 'kim', id: pid(5), name: 'Kim', buddy: 'KIMDEV05', tone: 'r', note: 'gibt öfter Schmerzen an' },
    { key: 'jo', id: pid(6), name: 'Jo', buddy: 'JODEV006', tone: 'v', note: 'bewertet oft 4+' }
  ];
  const CREW_ID = 'de0c0000-0000-4000-8000-000000000001';
  const byId = id => PERSONS.find(p => p.id === id);
  let who = rget('dev.who');
  if (!byId(who)) { who = PERSONS[0].id; rset('dev.who', who); }
  const PFX = 'dev.' + byId(who).key + '.';

  // ---------- Speicher: alles mit Präfix der aktuellen Person ----------
  SP.getItem = function (k) { return this === RLS ? _get.call(RLS, PFX + k) : _get.call(this, k); };
  SP.setItem = function (k, v) { return this === RLS ? _set.call(RLS, PFX + k, v) : _set.call(this, k, v); };
  SP.removeItem = function (k) { return this === RLS ? _rem.call(RLS, PFX + k) : _rem.call(this, k); };
  const idbOpen = IDBFactory.prototype.open;
  IDBFactory.prototype.open = function (name, ...a) { return idbOpen.call(this, 'dev-' + name, ...a); };
  const realIdbOpen = (name, v) => idbOpen.call(indexedDB, name, v);

  // ---------- Kein Service Worker, keine Mitteilungen ----------
  try { delete Navigator.prototype.serviceWorker; } catch (e) { /* egal */ }
  // Falls der Browser das nicht erlaubt: harmloser Ersatz, der nichts registriert
  try { if ('serviceWorker' in navigator) Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { controller: null, register: () => Promise.resolve(null), getRegistration: () => Promise.resolve(undefined), addEventListener() {}, removeEventListener() {} } }); } catch (e) { /* egal */ }
  try { delete window.Notification; } catch (e) { /* egal */ }

  // ---------- Uhr: Zeit vorspulen ----------
  const RD = Date;
  let fixed = null;   // während der Simulation: fester Zeitpunkt
  const off = () => +(rget('dev.off') || 0);
  const now = () => (fixed != null ? fixed : RD.now() + off());
  function D(...a) {
    if (!new.target) return new RD(now()).toString();
    return a.length ? new RD(...a) : new RD(now());
  }
  D.prototype = RD.prototype; D.now = now; D.parse = RD.parse; D.UTC = RD.UTC;
  Object.defineProperty(D, 'name', { value: 'Date' });
  window.Date = D;

  // ---------- Grunddaten für den ersten Start ohne Netz ----------
  const LSj = (k, d) => { try { const v = _get.call(RLS, PFX + 'hb.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
  const LSs = (k, v) => _set.call(RLS, PFX + 'hb.' + k, JSON.stringify(v));
  if (!LSj('cfg', null) || LSj('cfg', {}).me !== who) LSs('cfg', { me: who, url: 'dev', key: 'supabase' });
  if (!LSj('profiles', null)) { const o = {}; PERSONS.forEach(p => { o[p.id] = { id: p.id, name: p.name, buddy_id: p.buddy, friend: false }; }); LSs('profiles', o); }
  if (LSj('crew', undefined) === undefined) LSs('crew', { id: CREW_ID, name: 'Crew', owner: PERSONS[0].id, members: PERSONS.map(p => p.id) });
  if (!LSj('consents', null)) LSs('consents', { health: true, privacy: true });
  if (!LSj('access', null)) LSs('access', { access: true, required: false, admin: false });
  if (!LSj('acct.email', null)) LSs('acct.email', byId(who).key + '@dev.built');

  // ---------- Datenbank (IndexedDB „built-dev“, im Speicher gehalten) ----------
  const TABLES = ['profiles', 'friendships', 'crews', 'crew_members', 'crew_invites', 'events', 'library', 'messages', 'keys', 'vault', 'notes', 'spots', 'spot_recipients', 'consents', 'invites'];
  let DB = null;
  const emptyDB = () => { const o = { v: 1, seq: 0, t: {}, files: {}, sim: {}, pkeys: {} }; TABLES.forEach(t => { o.t[t] = []; }); return o; };
  const idb = () => new Promise((res, rej) => { const r = realIdbOpen('built-dev', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const loadDB = async () => {
    try { const db = await idb(); return await new Promise(res => { const q = db.transaction('kv').objectStore('kv').get('db'); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); }); } catch (e) { return null; }
  };
  let saveT = 0;
  const saveNow = async () => { try { const db = await idb(); await new Promise(res => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(DB, 'db'); t.oncomplete = res; t.onerror = res; }); } catch (e) { /* egal */ } };
  const save = () => { clearTimeout(saveT); saveT = setTimeout(saveNow, 250); };
  let openGate; const gate = new Promise(r => { openGate = r; });
  const loaded = loadDB().then(d => { DB = d && d.v === 1 ? d : emptyDB(); TABLES.forEach(t => { DB.t[t] = DB.t[t] || []; }); return DB; });

  // ---------- Sichtbarkeit (wie die Regeln in Supabase) ----------
  const myCrews = me => DB.t.crew_members.filter(m => m.user_id === me).map(m => m.crew_id);
  const mates = me => { const c = myCrews(me); return DB.t.crew_members.filter(m => c.includes(m.crew_id)).map(m => m.user_id); };
  const friends = me => DB.t.friendships.filter(f => f.status === 'accepted' && (f.a === me || f.b === me)).map(f => (f.a === me ? f.b : f.a));
  const circle = me => new Set([me, ...mates(me), ...friends(me)]);
  function visible(t, rows, me) {
    switch (t) {
      case 'events': { const c = circle(me); return rows.filter(r => r.user_id === me || (!r.private && c.has(r.user_id))); }
      case 'friendships': return rows.filter(r => r.a === me || r.b === me);
      case 'crew_members': { const c = myCrews(me); return rows.filter(r => c.includes(r.crew_id)); }
      case 'crew_invites': { const c = myCrews(me); return rows.filter(r => r.user_id === me || c.includes(r.crew_id)); }
      case 'vault': case 'consents': return rows.filter(r => r.user_id === me);
      case 'messages': { const c = myCrews(me); return rows.filter(r => r.sender === me || r.recipient === me || (r.crew_id && c.includes(r.crew_id))); }
      case 'notes': { const c = myCrews(me); return rows.filter(r => r.user_id === me || (r.scope === 'crew' && c.includes(r.crew_id))); }
      case 'library': { const c = myCrews(me); return rows.filter(r => !r.owner || r.owner === me || (r.crew_id && c.includes(r.crew_id))); }
      case 'spots': { const ok = new Set(DB.t.spot_recipients.filter(x => x.user_id === me).map(x => x.spot_id)); return rows.filter(r => r.owner === me || ok.has(r.id)); }
      default: return rows;
    }
  }
  const KEY = { friendships: ['a', 'b'], crew_members: ['crew_id', 'user_id'], crew_invites: ['crew_id', 'user_id'], keys: ['user_id', 'device_id'], vault: ['user_id', 'id'], spot_recipients: ['spot_id', 'user_id'] };
  const clone = o => (o == null ? o : JSON.parse(JSON.stringify(o)));
  function prep(t, row, me) {
    const r = { ...row };
    if (['events', 'notes', 'consents', 'vault', 'keys'].includes(t) && !r.user_id) r.user_id = me;
    if (t === 'messages') r.sender = me;
    if (t === 'spots') r.owner = me;
    if (t === 'library' && r.owner === undefined) r.owner = me;
    if (t === 'events') r.seq = ++DB.seq;
    if (!KEY[t] && !r.id) r.id = crypto.randomUUID();
    if (t === 'notes' && !r.ts) r.ts = new Date().toISOString();
    if (!r.created_at && ['consents', 'crew_members', 'crew_invites', 'friendships'].includes(t)) r.created_at = new Date().toISOString();
    return r;
  }
  const keyOf = (t, r, cols) => (cols || KEY[t] || ['id']).map(c => r[c]).join('|');
  const likeRe = p => new RegExp('^' + String(p).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.') + '$');

  const hooks = [];   // Nachbearbeitung, z. B. Auto-Antworten im Chat
  class Q {
    constructor(t) { this.t = t; this.op = 'select'; this.f = []; this.ord = []; this.lim = null; this.one = null; }
    select() { if (this.op !== 'select') this.ret = true; return this; }
    insert(rows, o) { this.op = 'insert'; this.rows = [].concat(rows); this.o = o || {}; return this; }
    upsert(rows, o) { this.op = 'upsert'; this.rows = [].concat(rows); this.o = o || {}; return this; }
    update(v) { this.op = 'update'; this.val = v; return this; }
    delete() { this.op = 'delete'; return this; }
    eq(c, v) { this.f.push(r => r[c] === v); return this; }
    neq(c, v) { this.f.push(r => r[c] !== v); return this; }
    in(c, a) { this.f.push(r => (a || []).includes(r[c])); return this; }
    gt(c, v) { this.f.push(r => r[c] > v); return this; }
    gte(c, v) { this.f.push(r => r[c] >= v); return this; }
    lt(c, v) { this.f.push(r => r[c] < v); return this; }
    lte(c, v) { this.f.push(r => r[c] <= v); return this; }
    is(c, v) { this.f.push(r => (r[c] === undefined ? null : r[c]) === v); return this; }
    like(c, p) { const re = likeRe(p); this.f.push(r => re.test(String(r[c] ?? ''))); return this; }
    not(c, op, v) { const re = op === 'like' ? likeRe(v) : null; this.f.push(r => (re ? !re.test(String(r[c] ?? '')) : op === 'is' ? (r[c] ?? null) !== v : r[c] !== v)); return this; }
    order(c, o = {}) { this.ord.push([c, o.ascending !== false]); return this; }
    limit(n) { this.lim = n; return this; }
    maybeSingle() { this.one = 'maybe'; return this; }
    single() { this.one = 'single'; return this; }
    then(res, rej) { return this.run().then(res, rej); }
    async run() {
      await gate;
      const me = DEV.me, t = this.t, all = DB.t[t] = DB.t[t] || [];
      const pick = () => visible(t, all, me).filter(r => this.f.every(f => f(r)));
      if (this.op === 'select') {
        let out = pick();
        this.ord.forEach(([c, asc]) => { out = out.slice().sort((a, b) => (a[c] > b[c] ? 1 : a[c] < b[c] ? -1 : 0) * (asc ? 1 : -1)); });
        if (this.lim != null) out = out.slice(0, this.lim);
        out = clone(out);
        if (this.one) return { data: out[0] || null, error: this.one === 'single' && !out[0] ? { message: 'not found' } : null };
        return { data: out, error: null };
      }
      if (this.op === 'insert' || this.op === 'upsert') {
        const cols = this.o.onConflict ? this.o.onConflict.split(',').map(s => s.trim()) : null, done = [];
        for (const row of this.rows) {
          const r = prep(t, row, me), k = keyOf(t, r, cols), i = all.findIndex(x => keyOf(t, x, cols) === k);
          if (i >= 0) {
            if (this.op === 'insert') { if (t === 'events') DB.seq--; return { data: null, error: { code: '23505', message: 'duplicate key value' } }; }
            if (t === 'events') DB.seq--;
            if (this.o.ignoreDuplicates) continue;
            const keep = t === 'events' ? { seq: all[i].seq } : {};
            all[i] = { ...all[i], ...row, ...keep }; done.push(all[i]);
          } else { all.push(r); done.push(r); }
        }
        save(); hooks.forEach(h => { try { h(t, this.op, done, me); } catch (e) { console.warn(e); } });
        return { data: this.ret ? clone(done) : null, error: null };
      }
      if (this.op === 'update') {
        const hit = pick(); hit.forEach(r => Object.assign(r, this.val)); save();
        hooks.forEach(h => { try { h(t, 'update', hit, me); } catch (e) { /* egal */ } });
        return { data: this.ret ? clone(hit) : null, error: null };
      }
      if (this.op === 'delete') {
        const hit = new Set(pick()); DB.t[t] = all.filter(r => !hit.has(r)); save();
        return { data: null, error: null };
      }
      return { data: null, error: null };
    }
  }

  // ---------- Funktionen (RPC) ----------
  const prof = id => DB.t.profiles.find(p => p.id === id);
  const pair = (x, y) => (x < y ? [x, y] : [y, x]);
  const RPC = {
    my_access: () => ({ access: true, required: false, admin: false }),
    list_invites: () => [], create_invite: () => ({ code: 'DEV0000', expires_at: new Date(Date.now() + 7 * 864e5).toISOString() }), delete_invite: () => null,
    set_invite_required: () => null, redeem_invite: () => ({ ok: true }),
    my_legacy_messages: () => [], drop_legacy_message: () => null,
    export_my_data: () => ({ hinweis: 'DEV BUILT: Testdaten' }), delete_health_data: () => null,
    request_account_deletion: () => null, cancel_account_deletion: () => null,
    set_week_goal: (a, me) => { const p = prof(me); if (p) p.week_goal = a.n; return true; },
    find_buddy: a => DB.t.profiles.filter(p => p.buddy_id === a.code).map(p => ({ id: p.id, name: p.name, buddy_id: p.buddy_id, avatar_path: p.avatar_path || null })),
    send_friend_request: (a, me) => { const [x, y] = pair(me, a.target); if (!DB.t.friendships.some(f => f.a === x && f.b === y)) DB.t.friendships.push({ a: x, b: y, status: 'pending', requested_by: me }); return null; },
    respond_friend_request: (a, me) => { const [x, y] = pair(me, a.other), f = DB.t.friendships.find(z => z.a === x && z.b === y); if (f) { if (a.accept) f.status = 'accepted'; else DB.t.friendships = DB.t.friendships.filter(z => z !== f); } return null; },
    block_user: (a, me) => { const [x, y] = pair(me, a.other); DB.t.friendships = DB.t.friendships.filter(z => !(z.a === x && z.b === y)); return null; },
    leave_crew: (a, me) => { DB.t.crew_members = DB.t.crew_members.filter(m => m.user_id !== me); return null; },
    remove_from_crew: a => { DB.t.crew_members = DB.t.crew_members.filter(m => m.user_id !== a.other); return null; },
    invite_to_crew: (a, me) => { const c = myCrews(me)[0]; if (c) DB.t.crew_invites.push({ crew_id: c, user_id: a.friend, invited_by: me, created_at: new Date().toISOString() }); return null; },
    join_crew: (a, me) => { DB.t.crew_invites = DB.t.crew_invites.filter(i => !(i.crew_id === a.crew && i.user_id === me)); DB.t.crew_members = DB.t.crew_members.filter(m => m.user_id !== me); DB.t.crew_members.push({ crew_id: a.crew, user_id: me, role: 'member', joined_at: new Date().toISOString() }); return null; },
    create_crew: (a, me) => { const id = crypto.randomUUID(); DB.t.crews.push({ id, name: a.crew_name, owner: me, created_at: new Date().toISOString() }); DB.t.crew_members = DB.t.crew_members.filter(m => m.user_id !== me); DB.t.crew_members.push({ crew_id: id, user_id: me, role: 'owner', joined_at: new Date().toISOString() }); return null; }
  };
  const user = () => ({ id: DEV.me, email: byId(DEV.me).key + '@dev.built' });
  const fail = () => Promise.resolve({ data: null, error: { message: 'In DEV BUILT nicht verfügbar' } });
  function createClient() {
    return {
      from: t => new Q(t),
      rpc: async (fn, args) => { await gate; const f = RPC[fn]; if (!f) return { data: null, error: null }; const data = f(args || {}, DEV.me); save(); return { data: data === undefined ? null : data, error: null }; },
      auth: {
        getSession: async () => ({ data: { session: { user: user(), access_token: 'dev' } }, error: null }),
        getUser: async () => ({ data: { user: user() }, error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
        startAutoRefresh() {}, stopAutoRefresh() {},
        signOut: async () => ({ error: null }),
        signInWithOtp: fail, verifyOtp: fail,
        passkey: { startRegistration: fail, verifyRegistration: fail, startAuthentication: fail, verifyAuthentication: fail }
      },
      storage: {
        from: () => ({
          upload: async (path, data) => { await gate; DB.files[path] = new Blob([data]); save(); return { data: { path }, error: null }; },
          download: async path => { await gate; const b = DB.files[path]; return b ? { data: b, error: null } : { data: null, error: { message: 'not found' } }; },
          remove: async paths => { await gate; (paths || []).forEach(p => { delete DB.files[p]; }); save(); return { data: null, error: null }; }
        })
      }
    };
  }
  window.supabase = { createClient };

  window.DEV = { SIZES, size: framed ? size : '',
    PERSONS, CREW_ID, byId, me: who, PFX, RD,
    get DB() { return DB; }, loaded, save, saveNow, hooks, open: () => openGate(), gate,
    clock: { now, off, setOff: ms => rset('dev.off', String(ms)), fix: t => { fixed = t; }, unfix: () => { fixed = null; } },
    raw: { get: rget, set: rset, rem: rrem, keys: () => { const out = []; for (let i = 0; i < RLS.length; i++) out.push(RLS.key(i)); return out; } },
    emptyDB, setDB: d => { DB = d; save(); }, idbOpen: realIdbOpen
  };
})();
