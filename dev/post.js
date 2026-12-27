/* DEV BUILT – Testseite (läuft nach app.js)
   Legt beim ersten Start die Test-Crew an, simuliert Trainings mit der echten Steigerungslogik der App
   (planFor, nextDay, deloadState) und zeigt die Testleiste. */
(() => {
  'use strict';
  const { PERSONS, CREW_ID, byId } = DEV;
  const ME = DEV.me;
  const ALL = PERSONS.map(p => p.id);
  const P = k => PERSONS.find(p => p.key === k).id;
  const D0 = () => DEV.DB;
  const iso = t => new Date(t).toISOString();
  const at = (dayOff, h = 18, m = 0) => { const d = new DEV.RD(DEV.RD.now() + DEV.clock.off()); d.setDate(d.getDate() + dayOff); d.setHours(h, m, 0, 0); return d.getTime(); };
  const sleepMs = ms => new Promise(r => setTimeout(r, ms));

  // Zufall mit festem Startwert, damit Läufe nachvollziehbar sind
  const rngFor = s => { let a = 0; for (const c of String(s)) a = (a * 31 + c.charCodeAt(0)) | 0; return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

  // ---------- Schlüssel der Testpersonen (nur in DEV BUILT gespeichert) ----------
  const ECDH = { name: 'ECDH', namedCurve: 'P-256' };
  async function makeKeys() {
    const kp = await crypto.subtle.generateKey(ECDH, true, ['deriveBits']);
    return { jwk: await crypto.subtle.exportKey('jwk', kp.privateKey), pub: b64e(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey))), vraw: b64e(crypto.getRandomValues(new Uint8Array(20))) };
  }
  const shCache = {};
  async function sharedAs(from, pubB64) {
    const k = from + '|' + pubB64; if (shCache[k]) return shCache[k];
    const priv = await crypto.subtle.importKey('jwk', D0().pkeys[from].jwk, ECDH, false, ['deriveBits']);
    const pub = await crypto.subtle.importKey('raw', b64d(pubB64), ECDH, false, []);
    const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, priv, 256);
    const base = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
    return (shCache[k] = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new TextEncoder().encode('built-chat-v3'), info: new TextEncoder().encode('nachricht') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']));
  }
  // wie sealMsg in app.js, nur als andere Person
  async function wrapFor(from, mk, ids) {
    const keys = { _pk: D0().pkeys[from].pub };
    for (const id of new Set([...ids, from])) { const w = await encBytes(await sharedAs(from, D0().pkeys[id].pub), mk); keys[id] = w.iv + '.' + b64e(w.ct); }
    return keys;
  }
  async function sealAs(from, o, ids) {
    const mk = crypto.getRandomValues(new Uint8Array(32));
    const key = await crypto.subtle.importKey('raw', mk, 'AES-GCM', false, ['encrypt']);
    const enc = await encJSON(key, o);
    return { iv: enc.iv, ct: b64e(enc.ct), keys: await wrapFor(from, mk, ids) };
  }
  const crewOf = id => D0().t.crew_members.filter(m => m.crew_id === CREW_ID).map(m => m.user_id).includes(id);
  const crewIds = () => D0().t.crew_members.filter(m => m.crew_id === CREW_ID).map(m => m.user_id);
  async function putMsg(from, to, text, ts) {
    const crew = to === 'crew', ids = crew ? crewIds().filter(x => x !== from) : [to];
    const s = await sealAs(from, { text }, ids);
    D0().t.messages.push({ id: crypto.randomUUID(), sender: from, ...(crew ? { crew_id: CREW_ID, recipient: null } : { recipient: to, crew_id: null }), ts: iso(ts), expires_at: iso(ts + 30 * 864e5), ...s });
  }

  // ---------- Platzhalter-Spot ----------
  const TONE = { y: '#fff200', m: '#ec008c', c: '#00aeef', g: '#3fd16b', r: '#ff4d3d', v: '#9b7bff' };
  async function spotImage(p, word) {
    const c = document.createElement('canvas'); c.width = 720; c.height = 1280; const g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, 720, 1280); gr.addColorStop(0, '#111'); gr.addColorStop(1, TONE[p.tone]); g.fillStyle = gr; g.fillRect(0, 0, 720, 1280);
    g.fillStyle = 'rgba(255,255,255,.08)'; for (let i = 0; i < 14; i++) g.fillRect(0, i * 96, 720, 2);
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.font = '700 92px Unbounded, sans-serif'; g.fillText(word, 360, 640);
    g.font = '500 44px Geist, sans-serif'; g.fillText('Platzhalter · ' + p.name, 360, 720);
    const b = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.8)); return new Uint8Array(await b.arrayBuffer());
  }
  async function putSpot(from, ts, word) {
    const p = byId(from), id = crypto.randomUUID(), to = ALL.filter(x => x !== from && (crewOf(x) && crewOf(from)));
    const mk = crypto.getRandomValues(new Uint8Array(32)), key = await crypto.subtle.importKey('raw', mk, 'AES-GCM', false, ['encrypt']);
    const img = await encBytes(key, await spotImage(p, word));
    const path = `${from}/${id}`; D0().files[path] = new Blob([img.ct]);
    const meta = await encJSON(key, { meta: { kind: 'none', day: null }, iiv: img.iv, created: iso(ts) });
    D0().t.spots.push({ id, owner: from, created_at: iso(ts), expires_at: iso(ts + 30 * 864e5), iv: meta.iv, ct: b64e(meta.ct), keys: await wrapFor(from, mk, to), file_path: path });
    to.forEach(u => D0().t.spot_recipients.push({ spot_id: id, user_id: u }));
  }

  // ---------- Trainings simulieren (echte Logik der App) ----------
  // Muster je Person: Tage (0 = So), Kraftfaktor, Steigerung je Training, Reserve bis zum Stopp
  const PAT = {
    manu: { days: [1, 3, 5], f: 1, rate: 0.008, rir: 1.5 },
    robin: { days: [1, 2, 4, 6], f: 0.85, rate: 0.016, rir: 1 },
    sam: { days: [2, 4, 6], f: 1.1, rate: 0.007, rir: 1.5, stuck: 'bankdruecken' },
    alex: { days: [1, 3, 5], f: 1.2, rate: 0.007, rir: 2 },
    kim: { days: [2, 5], f: 0.7, rate: 0.006, rir: 2, pain: 0.3 },
    jo: { days: [1, 3, 6], f: 0.9, rate: 0.006, rir: 1, rosy: 0.6 }
  };
  const BASE = { bankdruecken: 60, schraegbank: 22, kabelflys: 15, 'ueberkopf-trizeps': 17.5, 'trizeps-seil': 25, 'lh-rudern': 55, kabelrudern: 50, facepulls: 20, 'sz-curls': 25, 'hammer-curls': 14, kniebeugen: 80, rdl: 70, beinpresse: 100, beinbeuger: 35, wadenheben: 50 };
  const model = (pid, x) => {
    const S = D0().sim[pid] = D0().sim[pid] || {}, k = PERSONS.find(p => p.id === pid).key, f = PAT[k].f;
    if (!S[x.id]) S[x.id] = x.type === 'kg' ? { E: (BASE[x.id] || 20) * f * 1.3 } : x.type === 'time' || x.type === 'tr' ? { S: Math.round(x.min + 10 * f) } : { R: Math.round(x.max * f) };
    return S[x.id];
  };
  const FEELS = ['lim', 'a1', 'a2', 'a4'];
  const feelOf = rir => (rir >= 4 ? 'a4' : rir >= 2 ? 'a2' : rir >= 1 ? 'a1' : 'lim');
  const rosy = (f, pat, rnd) => (pat.rosy && rnd() < pat.rosy ? FEELS[Math.min(3, FEELS.indexOf(f) + 1)] : f);

  function simEx(pid, x, deload, rnd, force) {
    const k = byId(pid).key, pat = PAT[k], m = model(pid, x), pl = planFor(x, pid);
    let n = Math.max(1, +x.sets || 1); if (deload) n = Math.ceil(n / 2);
    const en = { exId: x.id, name: x.name, type: x.type, sets: [], note: '', feel: '' };
    if (x.type === 'kg') {
      const step = stepOf(x), init = roundTo(m.E / (1 + (x.max + 1) / 30), step);
      const base = pl.base != null ? pl.base : init;
      for (let j = 0; j < n; j++) {
        const ps = pl.sets[j] || pl.sets[pl.sets.length - 1] || {};
        let w = deload ? roundTo(deloadW(base), step) : ps.w != null ? ps.w : ps.ph != null ? ps.ph : init;
        if (!(w > 0)) w = init;
        const cap = Math.floor(30 * (m.E / w - 1) - j * 0.6 + (rnd() - 0.5));
        let r = Math.max(1, Math.min(x.max + 2, Math.round(cap - pat.rir)));
        if (deload) r = Math.min(r, x.min);
        const s = { w, r, f: rosy(feelOf(cap - r), pat, rnd) };
        if (isPlated(x)) s.b = baseW(x);
        en.sets.push(s);
      }
      if (gearOf(x)) en.g = gearOf(x);
      if (usesEmpty(x)) en.e = 1;
    } else if (x.type === 'time' || x.type === 'tr') {
      const tgt = deload ? x.min : pl.tt || x.min; en.tt = force === 'top' ? x.max : tgt;
      for (let j = 0; j < n; j++) {
        let cap = m.S - j * 3 + Math.round((rnd() - 0.5) * 4);
        if (force === 'top') cap = Math.max(cap, x.max + 12); if (force === 'low') cap = Math.min(cap, x.min + 4);
        const t = force === 'top' ? x.max : force === 'low' ? Math.min(tgt, cap) : tgt;
        const r = Math.max(5, Math.min(t, cap)), left = cap - r;
        const f = r < t ? 'lim' : left >= 15 ? 'a4' : left >= 8 ? 'a2' : left >= 3 ? 'a1' : 'lim';
        en.sets.push(x.type === 'tr' ? { t: tgt, r: Math.max(1, Math.round(m.S / 6)), f } : { r, f: rosy(f, pat, rnd) });
      }
    } else {
      for (let j = 0; j < n; j++) {
        const ps = pl.sets[j] || {}, cap = Math.round(m.R - j * 0.8 + (rnd() - 0.5) * 2);
        let r = Math.max(1, Math.min(x.max + 2, Math.round(cap - pat.rir))); if (deload) r = Math.min(r, x.min);
        en.sets.push({ w: num(ps.w) || 0, r, f: rosy(feelOf(cap - r), pat, rnd) });
      }
    }
    if (pat.pain && en.sets.length > 1 && rnd() < pat.pain / 3) { en.sets.pop(); en.rm = ['schmerz']; }
    // Fortschritt für das nächste Mal
    const g = pat.rate * (0.7 + rnd() * 0.6) * (deload ? 0.3 : 1);
    if (m.E) m.E *= pat.stuck === x.id ? 1 + (rnd() - 0.55) * 0.004 : 1 + g;
    if (m.S) m.S += g * 150; if (m.R) m.R += g * 9;
    return en;
  }

  function trainsOn(pid, t, rnd) {
    const k = byId(pid).key, d = new Date(t);
    if (!PAT[k].days.includes(d.getDay())) return false;
    if (k === 'alex') { const ap = D0().sim.alexPause; if (ap && dateKey(t) >= ap.from && dateKey(t) <= ap.to) return false; }
    return rnd() > 0.08;
  }
  // nach längerer Lücke ist man schwächer (grob −0,4 % je Tag über 10 Tage)
  function detrain(pid, t) {
    const S = D0().sim[pid] = D0().sim[pid] || {}, last = S._last;
    if (last) { const gap = (t - last) / 864e5; if (gap > 10) Object.values(S).forEach(m => { if (m && typeof m === 'object') { const k = Math.max(0.8, 1 - 0.004 * (gap - 10)); if (m.E) m.E *= k; if (m.S) m.S *= k; if (m.R) m.R *= k; } }); }
    S._last = t;
  }

  const rowToEv = r => ({ seq: r.seq, id: r.id, ts: r.ts, person: r.user_id, type: r.type, summary: r.summary, data: JSON.parse(JSON.stringify(r.data || {})), private: !!r.private, crew: r.crew_id });
  function putEvent(pid, type, data, summary, ts, priv) {
    const DB = D0(), row = { id: crypto.randomUUID(), seq: ++DB.seq, user_id: pid, ts: iso(ts), type, summary, data, private: !!priv, crew_id: priv ? null : crewOf(pid) ? CREW_ID : null };
    DB.t.events.push(row); events.push(rowToEv(row)); invalidate(); return row;
  }
  function simWorkout(pid, t, opt = {}) {
    const k = crewOf(pid) ? 'crew' : 'mine', plan = planOf(pid, k), day = opt.day || nextDay(pid, k), pd = plan[day];
    if (!pd || !pd.exercises.length) return null;
    detrain(pid, t);
    const rnd = rngFor(pid + t), dls = deloadState(pid), deload = !!dls.active && !opt.noDeload;
    const entries = pd.exercises.map(x => simEx(pid, x, deload, rnd, opt.force && opt.force[x.id]));
    const n = entries.reduce((a, en) => a + en.sets.length, 0);
    const start = iso(t - (45 + Math.round(rnd() * 30)) * 60000), end = iso(t);
    return putEvent(pid, 'workout', { day, plan: k, date: dateKey(t), short: pd.short || DAY_SHORT[day], title: pd.title, start, end, deload, deloadSkipped: false, swaps: [], entries, pn: n, out: [], aim: aimOf(pid) },
      `${pd.short || DAY_SHORT[day]} ${pd.title}${deload ? ' (Deload)' : ''} · ${n} Sätze`, t);
  }
  function alexPauses(t) {
    const DB = D0(), ap = DB.sim.alexPause, alex = P('alex');
    const mk = (from, to) => { const pid = 'pz-' + crypto.randomUUID().slice(0, 12); DB.sim.alexPause = { from, to }; putEvent(alex, 'pause', { pid, from, to }, `Pause ${from} bis ${to}`, t, true); putEvent(alex, 'pause', { pid, from, to, mirror: true }, `Pause bis ${to}`, t); };
    if (!ap) return mk(dateKey(t), addDays(dateKey(t), 20));
    if (dateKey(t) > addDays(ap.to, 35)) mk(dateKey(t), addDays(dateKey(t), 20));
  }
  // Tage simulieren: alle Personen (außer skip), Uhr steht dabei auf dem jeweiligen Tag
  function simDays(fromOff, toOff, opt = {}) {
    const saveEv = events, saveP = PEOPLE; let made = 0;
    events = D0().t.events.slice().sort((a, b) => a.seq - b.seq).map(rowToEv); PEOPLE = ALL.slice(); invalidate();
    try {
      for (let d = fromOff; d <= toOff; d++) {
        const t = at(d, 18); DEV.clock.fix(t);
        if (opt.alex !== false) { const a = D0().sim.alexPause; if (!a || dateKey(t) > addDays(a.to, 35)) alexPauses(t); }
        for (const pid of ALL) {
          if (opt.only && !opt.only.includes(pid)) continue;
          if (opt.skip && opt.skip.includes(pid)) continue;
          if (!trainsOn(pid, t, rngFor(pid + 'd' + t))) continue;
          if (simWorkout(pid, t + ALL.indexOf(pid) * 600000)) made++;
          if (opt.until && opt.until()) return made;
        }
      }
    } finally { DEV.clock.unfix(); events = saveEv; PEOPLE = saveP; invalidate(); DEV.save(); }
    return made;
  }
  function withAll(fn) {
    const saveEv = events, saveP = PEOPLE;
    events = D0().t.events.slice().sort((a, b) => a.seq - b.seq).map(rowToEv); PEOPLE = ALL.slice(); invalidate();
    try { return fn(); } finally { DEV.clock.unfix(); events = saveEv; PEOPLE = saveP; invalidate(); DEV.save(); }
  }

  // ---------- Erster Start: Test-Crew anlegen ----------
  async function seed(note) {
    const DB = D0(), now = Date.now();
    note('Lege Test-Crew an …');
    PERSONS.forEach((p, i) => {
      DB.t.profiles.push({ id: p.id, buddy_id: p.buddy, name: p.name, avatar_path: null, share_weight: true, legacy_name: null, week_goal: [3, 4, 3, 3, 2, 3][i], week_goal_next: null, week_goal_from: null, deleted_at: null, flame: 0, flame_week: null, share_pause: true, kurz: null });
      DB.t.crew_members.push({ crew_id: CREW_ID, user_id: p.id, role: i ? 'member' : 'owner', joined_at: iso(now - (60 - i) * 864e5) });
      DB.t.consents.push({ id: crypto.randomUUID(), user_id: p.id, kind: 'privacy', version: '2', granted: true, created_at: iso(now - 60 * 864e5) });
      DB.t.consents.push({ id: crypto.randomUUID(), user_id: p.id, kind: 'health', version: '3.0', granted: true, created_at: iso(now - 60 * 864e5) });
    });
    DB.t.crews.push({ id: CREW_ID, name: 'Test-Crew', owner: PERSONS[0].id, avatar_path: null, created_at: iso(now - 60 * 864e5) });
    DB.t.friendships.push({ a: P('manu') < P('robin') ? P('manu') : P('robin'), b: P('manu') < P('robin') ? P('robin') : P('manu'), status: 'accepted', requested_by: P('manu') });
    for (const p of PERSONS) {
      const k = DB.pkeys[p.id] = await makeKeys();
      DB.t.keys.push({ user_id: p.id, device_id: 'konto', public_key: k.pub, revoked_at: null });
      const rk = await rawKeys(b64d(k.vraw)), enc = await encJSON(rk.dk, { jwk: k.jwk, pub: k.pub });
      DB.t.vault.push({ user_id: p.id, id: 'k-chat', created: iso(now), body: JSON.stringify({ id: 'k-chat', pub: k.pub, iv: enc.iv, ct: b64e(enc.ct) }) });
    }
    // Crew-Plan: Grundplan plus Seitstütz am Beintag (für Zeitübungen, Stufen und Crew-Sperre)
    const L = LIB_SEED.seitstuetz, C = clone(DEFAULT_PLAN.C);
    C.exercises.push({ id: 'seitstuetz', name: L.name, type: 'time', sets: 2, min: L.min, max: L.max, step: 0, cue: L.cue || '', warmup: false, muscles: { p: L.p.slice(), s: L.s.slice() } });
    withAll(() => { ALL.forEach((pid, i) => putEvent(pid, 'plan_change', { day: 'C', title: C.title, short: C.short, exercises: clone(C.exercises), changes: [], v2: true, adopt: true }, 'Crew-Plan übernommen: B&B', at(-50, 9, i))); });
    note('Simuliere 6 Wochen Training …');
    await sleepMs(30);
    // Alex: die letzten 3 Wochen Pause
    D0().sim.alexPause = null;
    withAll(() => { const t = at(-20, 9); const pid = 'pz-' + crypto.randomUUID().slice(0, 12), from = dateKey(t), to = dateKey(at(0, 9)); D0().sim.alexPause = { from, to }; });
    simDays(-42, -1, { alex: false });
    withAll(() => { const a = D0().sim.alexPause, pid = 'pz-' + crypto.randomUUID().slice(0, 12); putEvent(P('alex'), 'pause', { pid, from: a.from, to: a.to }, `Pause ${a.from} bis ${a.to}`, at(-20, 8), true); putEvent(P('alex'), 'pause', { pid, from: a.from, to: a.to, mirror: true }, `Pause bis ${a.to}`, at(-20, 8)); });
    note('Schreibe Chats und Spots …');
    const h = (n, m = 0) => now - n * 3600e3 - m * 60e3;
    await putMsg(P('robin'), P('manu'), 'Morgen 18 Uhr Beine?', h(26));
    await putMsg(P('manu'), P('robin'), 'Bin dabei 💪', h(25, 40));
    await putMsg(P('robin'), P('manu'), 'Hast du die neuen Seitstütz-Stufen gesehen?', h(2));
    await putMsg(P('alex'), P('manu'), 'Bin noch im Urlaub, ab nächster Woche wieder dabei.', h(50));
    await putMsg(P('sam'), 'crew', 'Bankdrücken klebt bei mir seit Wochen 😩', h(5));
    await putMsg(P('jo'), 'crew', 'Heute fühlte sich alles nach 4+ an 😎', h(3));
    await putMsg(P('kim'), 'crew', 'Schulter zwickt wieder, ich mach heute leichter.', h(1));
    await putSpot(P('robin'), h(3), 'GESCHAFFT');
    await putSpot(P('sam'), h(1, 20), 'PLATT');
    DB.seeded = iso(now);
    await DEV.saveNow();
  }

  // ---------- Chat: Auto-Antworten ----------
  const REPLY = {
    manu: ['Läuft bei mir 💪', 'Klingt gut!', 'Bin dabei.', 'Erzähl ich dir morgen im Gym.'],
    robin: ['Geht klar! 🔥', 'Heute wieder ein Kilo mehr 😄', 'Wann trainierst du als Nächstes?', 'Top, ich zieh mit.'],
    sam: ['Bankdrücken will einfach nicht … 😅', 'Ich versuch es mal mit Schrägbank.', 'Klingt gut, bis später.', 'Hab heute gar keine Lust, geh trotzdem.'],
    alex: ['Bin noch raus, melde mich bald.', 'Freu mich schon aufs Comeback.', 'Urlaub ist super, aber das Gym fehlt.'],
    kim: ['Mach heute langsam, die Schulter.', 'Danke dir! ❤️', 'Klingt gut, ich schau, wie es geht.'],
    jo: ['Easy, alles 4+ 😎', 'Ich hätte noch locker 5 mehr geschafft.', 'Let’s go!', 'Zu leicht heute 😄']
  };
  DEV.hooks.push((t, op, rows, me) => {
    if (t !== 'messages' || op !== 'insert' || !rows.length) return;
    rows.forEach(r => {
      if (r.sender !== me || r.react) return;
      const from = r.crew_id ? crewIds().filter(x => x !== me)[Math.floor(Math.random() * Math.max(1, crewIds().length - 1))] : r.recipient;
      if (!from || !byId(from) || !D0().pkeys[from]) return;
      const pool = REPLY[byId(from).key];
      setTimeout(async () => {
        try {
          await putMsg(from, r.crew_id ? 'crew' : me, pool[Math.floor(Math.random() * pool.length)], Date.now());
          DEV.save(); chatSync();
        } catch (e) { console.warn('DEV Antwort', e); }
      }, 2200 + Math.random() * 1800);
    });
  });

  // ---------- Start: Daten laden, ggf. anlegen, Schlüssel der Person bereitlegen ----------
  const boot = async () => {
    await DEV.loaded;
    if (!D0().seeded) {
      const veil = document.createElement('div'); veil.className = 'dv-veil norim'; veil.setAttribute('data-rim-skip', '');
      veil.innerHTML = '<div><b>DEV BUILT</b><span id="dv-veil-t">Starte …</span></div>'; document.body.appendChild(veil);
      try { await seed(t => { veil.querySelector('#dv-veil-t').textContent = t; }); } finally { veil.remove(); }
    }
    const k = D0().pkeys[ME];
    if (k) {
      const cur = LS.get('chat.key.' + ME, null);
      if (!cur || cur.pub !== k.pub) LS.set('chat.key.' + ME, { jwk: k.jwk, pub: k.pub, backed: true });
      if (!LS.get('vault.' + ME, null)) LS.set('vault.' + ME, await wrapMeta('0000', b64d(k.vraw), true));
      LS.set('age.ok.' + ME, true);
    }
    DEV.open();
    const after = DEV.raw.get('dev.after'); DEV.raw.rem('dev.after');
    if (after) {
      await sleepMs(300); if (syncing) await syncing; else await sync({ quiet: true });
      if (after === 'trainC' && !draft) { startTraining(false, 'C', crewOf(ME) ? 'crew' : 'mine'); }
      if (after === 'open') openSetsScenario();
      if (after === 'spot') location.hash = '#start';
    }
  };

  // ---------- Szenarien ----------
  const reload = (after) => { if (after) DEV.raw.set('dev.after', after); if (!after || after === 'spot') location.hash = '#start'; DEV.saveNow().then(() => location.reload()); };
  const SCN = {
    one: () => { withAll(() => { let t = Date.now(); if (st().workouts.some(w => w.person === ME && dateKey(w.ts) === dateKey(t))) { DEV.clock.setOff(DEV.clock.off() + 864e5); t += 864e5; } simWorkout(ME, t); }); reload(); },
    four: () => { simDays(1, 28); DEV.clock.setOff(DEV.clock.off() + 28 * 864e5); reload(); },
    deload: () => {
      let days = 0;
      for (let d = 1; d <= 70; d++) { simDays(d, d); days = d; if (withAll(() => deloadState(ME).active)) break; }
      DEV.clock.setOff(DEV.clock.off() + days * 864e5); reload();
    },
    reentry: () => {
      simDays(1, 49, { skip: [ME] });
      withAll(() => { const from = dateKey(at(1, 9)), to = dateKey(at(49, 9)), pid = 'pz-' + crypto.randomUUID().slice(0, 12); putEvent(ME, 'pause', { pid, from, to }, `Pause ${from} bis ${to}`, at(1, 9), true); putEvent(ME, 'pause', { pid, from, to, mirror: true }, `Pause bis ${to}`, at(1, 9)); });
      DEV.clock.setOff(DEV.clock.off() + 50 * 864e5); reload();
    },
    side: () => {
      withAll(() => {
        if (st().workouts.some(w => w.person === ME && dateKey(w.ts) === dateKey(Date.now()))) DEV.clock.setOff(DEV.clock.off() + 864e5);
        const t = at(-1, 18);
        simWorkout(ME, t, { day: 'C', noDeload: true, force: { seitstuetz: 'top' } });
        crewIds().filter(x => x !== ME).forEach((pid, i) => simWorkout(pid, t + (i + 1) * 600000, { day: 'C', noDeload: true, force: { seitstuetz: i ? 'low' : 'top' } }));
      });
      reload('trainC');
    },
    open: () => { if (draft) { toast('Es läuft schon ein Training.'); location.hash = '#training'; return; } reload('open'); },
    spot: async () => { const from = crewIds().filter(x => x !== ME)[Math.floor(Math.random() * Math.max(1, crewIds().length - 1))]; if (!from) { toast('Ohne Crew kommt kein Spot.'); return; } await putSpot(from, Date.now(), ['DURCHGEPUMPT', 'ERLEDIGT', 'ABGEHAKT'][Math.floor(Math.random() * 3)]); reload('spot'); }
  };
  function openSetsScenario() {
    if (draft) { location.hash = '#training'; return; }
    if (todayWorkout()) { DEV.clock.setOff(DEV.clock.off() + 864e5); DEV.raw.set('dev.after', 'open'); location.reload(); return; }
    startTraining(false, undefined, crewOf(ME) ? 'crew' : 'mine');
    if (!draft) return;
    draft.items.forEach((it, i) => it.sets.forEach((s, j) => {
      if (i > 1 || (i === 1 && j >= Math.ceil(it.sets.length / 2))) return;
      if (it.ex.type === 'kg' && !s.w) s.w = '20';
      s.r = String(it.ex.type === 'time' ? it.tt || it.ex.min : it.ex.min + 1); s.done = true; s.f = 'a2';
    }));
    saveDraft(); render();
  }

  // ---------- Testleiste ----------
  const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'dev/dev.css'; document.head.appendChild(css);
  const root = document.createElement('div'); root.id = 'dv'; root.className = 'norim'; root.setAttribute('data-rim-skip', ''); document.body.appendChild(root);
  let open = false, ask = null;
  const fmtD = t => new Date(t).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
  function draw() {
    const me = byId(ME), off = DEV.clock.off(), inCrew = D0() && D0().seeded ? crewOf(ME) : true;
    const daysOff = Math.round(off / 864e5);
    root.innerHTML = `<div class="dv-band"></div><button class="dv-tab" data-dv="toggle" aria-label="Testleiste">DEV</button>
      ${open ? `<div class="dv-bg" data-dv="toggle"></div><div class="dv-sheet" role="dialog" aria-label="Testleiste">
        <div class="dv-head"><div><div class="dv-eyebrow">DEV BUILT · Testleiste</div><div class="dv-date">${fmtD(Date.now())}${daysOff ? ` <span>· +${daysOff} ${daysOff === 1 ? 'Tag' : 'Tage'}</span>` : ''}</div></div><button class="dv-x" data-dv="toggle" aria-label="Schließen">×</button></div>
        <div class="dv-lab">Person · Blick in das Konto</div>
        <div class="dv-people">${PERSONS.map(p => `<button class="dv-p${p.id === ME ? ' on' : ''}" data-dv="who" data-id="${p.id}" style="--t:${TONE[p.tone]}"><i>${p.name[0]}</i><b>${p.name}</b><small>${p.note}</small></button>`).join('')}</div>
        <div class="dv-lab">Bildschirmgröße</div>
        <div class="dv-grid2 dv-size"><button data-dv="size" data-v="" aria-pressed="${!DEV.size}">Dieses Gerät<small>${DEV.size ? 'ohne Rahmen' : `${innerWidth} × ${innerHeight}`}</small></button>${Object.entries(DEV.SIZES).map(([k, z]) => `<button data-dv="size" data-v="${k}" aria-pressed="${DEV.size === k}">${z[0]}<small>${z[1]} × ${z[2]}</small></button>`).join('')}</div>
        <div class="dv-lab">Crew</div>
        <button class="dv-row" data-dv="crew"><span>${me.name} ist in der Test-Crew</span><span class="dv-sw${inCrew ? ' on' : ''}"><i></i></span></button>
        <div class="dv-lab">Zeit vorspulen</div>
        <div class="dv-grid4"><button data-dv="t" data-d="1">+1 Tag</button><button data-dv="t" data-d="7">+1 Woche</button><button data-dv="t" data-d="28">+4 Wochen</button><button data-dv="t0" ${off ? '' : 'disabled'}>Heute</button></div>
        <div class="dv-lab">Trainingsalltag</div>
        <div class="dv-grid2"><button data-dv="s" data-s="one">1 Training simulieren<small>${me.name}, nächster Tag im Plan</small></button><button data-dv="s" data-s="four">4 Wochen simulieren<small>Alle, mit echter Steigerung</small></button></div>
        <div class="dv-lab">Szenarien</div>
        <div class="dv-list">
          <button data-dv="s" data-s="side">Seitstütz an der Obergrenze, Crew nicht bereit</button>
          <button data-dv="s" data-s="deload">Deload fällig</button>
          <button data-dv="s" data-s="reentry">Wiedereinstieg nach 7 Wochen</button>
          <button data-dv="s" data-s="open">Training mit offenen Sätzen</button>
          <button data-dv="s" data-s="spot">Neuer Spot aus der Crew</button>
        </div>
        <div class="dv-note">Vault-Code: <b>0000</b>. Chats antworten nach ein paar Sekunden. Alles bleibt in diesem Browser, nichts geht an dein echtes Konto.</div>
        <button class="dv-reset${ask === 'reset' ? ' ask' : ''}" data-dv="reset">${ask === 'reset' ? 'Wirklich alles zurücksetzen? Nochmal tippen' : 'Zurücksetzen'}</button>
        <div class="dv-ver">DEV BUILT · App ${APP_VERSION}</div>
      </div>` : ''}`;
  }
  let busy = false;
  root.addEventListener('click', async e => {
    const b = e.target.closest('[data-dv]'); if (!b || busy) return;
    const a = b.dataset.dv;
    if (a === 'toggle') { open = !open; ask = null; draw(); return; }
    if (a === 'who') {
      const id = b.dataset.id; if (id === ME) return;
      if (draft) saveDraft();
      ['events', 'lastSeq', 'people.full'].forEach(k => localStorage.removeItem('hb.' + k));
      DEV.raw.set('dev.who', id); location.reload(); return;
    }
    if (a === 'size') {
      if (b.dataset.v === DEV.size) return;
      if (draft) saveDraft();
      busy = true; if (b.dataset.v) DEV.raw.set('dev.size', b.dataset.v); else DEV.raw.rem('dev.size');
      await DEV.loaded; await DEV.saveNow();
      window.top.location.hash = location.hash; window.top.location.reload(); return;
    }
    if (a === 'reset') {
      if (ask !== 'reset') { ask = 'reset'; draw(); return; }
      busy = true;
      DEV.raw.keys().filter(k => k.startsWith('dev.')).forEach(k => DEV.raw.rem(k));
      for (const n of ['built-dev', 'dev-hb-vault', 'dev-hb-spots']) await new Promise(r => { const q = indexedDB.deleteDatabase(n); q.onsuccess = q.onerror = q.onblocked = () => r(); });
      location.reload(); return;
    }
    await DEV.loaded; await DEV.gate;
    if (a === 'crew') {
      const DB = D0();
      if (crewOf(ME)) DB.t.crew_members = DB.t.crew_members.filter(m => m.user_id !== ME);
      else DB.t.crew_members.push({ crew_id: CREW_ID, user_id: ME, role: ME === PERSONS[0].id ? 'owner' : 'member', joined_at: new Date().toISOString() });
      DEV.save(); busy = true; b.querySelector('.dv-sw').classList.toggle('on');
      await sync({ quiet: true }); busy = false; render(); draw(); return;
    }
    if (a === 't') { DEV.clock.setOff(DEV.clock.off() + int(b.dataset.d) * 864e5); reload(); return; }
    if (a === 't0') { DEV.clock.setOff(0); reload(); return; }
    if (a === 's') {
      busy = true; b.classList.add('run'); b.insertAdjacentHTML('beforeend', '<em>läuft …</em>');
      await sleepMs(30);
      try { if (syncing) await syncing; await SCN[b.dataset.s](); } catch (err) { console.error(err); toast('Simulation fehlgeschlagen'); busy = false; draw(); }
    }
  });
  draw();
  boot().then(draw).catch(e => { console.error('DEV', e); DEV.open(); });
  window.DEVX = { simDays, simWorkout, withAll, SCN, seed, putEvent };
})();
