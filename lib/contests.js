'use strict';
// Moteur de contests (façon N1MM) : définitions → champs d'échange, points, multiplicateurs, doublons, score, Cabrillo / EDI, import des .udc N1MM.
// Une définition est un objet de données (voir lib/contest-defs.js) ; rien n'est codé en dur par contest ici.

const SETS = {
  // pays de l'Union européenne (règlement UBA DX), préfixes tels que dans cty.dat
  EU27: ['5B', '9A', '9H', 'CT', 'CT3', 'CU', 'DL', 'EA', 'EA6', 'EA8', 'EI', 'ES', 'F', 'FG', 'FM', 'FR', 'FY', 'HA', 'I', 'IS', 'LX', 'LY', 'LZ', 'OE', 'OH', 'OH0', 'OJ0', 'OK', 'OM', 'OZ', 'PA', 'S5', 'SM', 'SP', 'SV', 'SV5', 'SV9', 'SV/A', 'TK', 'YL', 'YO'],
  RUBY: ['UA', 'UA2', 'UA9', 'EU'], // Russie, Kaliningrad, Russie d'Asie, Bélarus
  WVE: ['K', 'VE'], // 48 États + Canada (ARRL : KL7 / KH6 sont DX)
  WVEXE: ['K', 'VE', 'KL', 'KH6', 'XE'],
};
const LOWB = ['160m', '80m', '40m'];

// catégorie de mode : CW, PH (phonie), RY (RTTY), DG (numérique) ; code Cabrillo à part (FM)
function modeCat(m) {
  m = String(m || '').toUpperCase();
  if (m === 'CW') return 'CW';
  if (['SSB', 'USB', 'LSB', 'AM', 'FM', 'PH', 'DV', 'DIGITALVOICE', 'C4FM', 'DSTAR', 'DMR'].includes(m)) return 'PH';
  if (['RTTY', 'RY'].includes(m)) return 'RY';
  return 'DG';
}
const cabMode = (m) => { m = String(m || '').toUpperCase(); return m === 'FM' ? 'FM' : { CW: 'CW', PH: 'PH', RY: 'RY', DG: 'DG' }[modeCat(m)]; };

// ---------- locator → distance (centre du carré, km tronqués + 1 comme l'IARU R1)
function locLL(l) {
  l = String(l || '').toUpperCase().trim(); if (!/^[A-R]{2}\d{2}([A-X]{2})?/.test(l)) return null;
  let lon = (l.charCodeAt(0) - 65) * 20 - 180 + (+l[2]) * 2, lat = (l.charCodeAt(1) - 65) * 10 - 90 + (+l[3]);
  if (l.length >= 6 && /^[A-X]{2}$/.test(l.slice(4, 6))) { lon += (l.charCodeAt(4) - 65) / 12 + 1 / 24; lat += (l.charCodeAt(5) - 65) / 24 + 1 / 48; } else { lon += 1; lat += 0.5; }
  return { lat, lon };
}
function locKm(a, b) {
  const p = locLL(a), q = locLL(b); if (!p || !q) return null;
  const r = Math.PI / 180, d = Math.sin(p.lat * r) * Math.sin(q.lat * r) + Math.cos(p.lat * r) * Math.cos(q.lat * r) * Math.cos((p.lon - q.lon) * r);
  return 6371.291 * Math.acos(Math.min(1, Math.max(-1, d)));
}

// ---------- préfixe WPX (règle CQ WPX)
function wpx(call) {
  call = String(call || '').toUpperCase().trim().replace(/\/(P|M|MM|AM|QRP|QRPP|A|B|LH|R|T|J)$/, '');
  const parts = call.split('/').filter(Boolean);
  if (parts.length > 1) {
    const [a, b] = parts;
    if (/^\d$/.test(b)) return wpx(a).replace(/\d+$/, b);
    const pre = a.length <= b.length ? a : b;
    return /\d$/.test(pre) ? pre : pre + '0';
  }
  const m = call.match(/^([A-Z0-9]*?\d+)(?=[A-Z]+$)/);
  if (m) return m[1];
  return /^[A-Z]{2}/.test(call) ? call.slice(0, 2) + '0' : call;
}

const norm = (v) => String(v == null ? '' : v).toUpperCase().trim();
function inList(v, list) { for (const x of list || []) { if (String(x).startsWith('@')) { if ((SETS[x.slice(1)] || []).includes(v)) return true; } else if (x === v) return true; } return false; }

// condition « when » d'une règle : toutes les clés doivent être vraies
function match(w, c) {
  if (!w) return true;
  for (const [k, v] of Object.entries(w)) {
    switch (k) {
      case 'me_dxcc': if (!inList(c.me.pfx, v)) return false; break;
      case 'not_me_dxcc': if (inList(c.me.pfx, v)) return false; break;
      case 'him_dxcc': if (!inList(c.him.pfx, v)) return false; break;
      case 'not_him_dxcc': if (inList(c.him.pfx, v)) return false; break;
      case 'me_cont': if (!v.includes(c.me.cont)) return false; break;
      case 'him_cont': if (!v.includes(c.him.cont)) return false; break;
      case 'not_him_cont': if (v.includes(c.him.cont)) return false; break;
      case 'not_me_cont': if (v.includes(c.me.cont)) return false; break;
      case 'same_dxcc': if ((!!c.him.pfx && c.me.pfx === c.him.pfx) !== v) return false; break;
      case 'same_cont': if ((!!c.him.cont && c.me.cont === c.him.cont) !== v) return false; break;
      case 'band': if (!v.includes(c.band)) return false; break;
      case 'not_band': if (v.includes(c.band)) return false; break;
      case 'mode': if (!v.includes(c.mcat) && !v.includes(norm(c.mode))) return false; break;
      case 'same_field': if (!norm(c.s[v]) || norm(c.s[v]) !== norm(c.r[v])) return false; break;
      case 'him_field': for (const [f, re] of Object.entries(v)) if (!new RegExp(re, 'i').test(String(c.r[f] || ''))) return false; break;
      case 'him_call': if (!new RegExp(v, 'i').test(c.call)) return false; break;
      default: break;
    }
  }
  return true;
}

// liste des champs d'échange (envoyé ou reçu) selon les conditions
function fieldsFor(spec, c) {
  if (!spec) return [];
  if (spec.length === 0 || typeof spec[0] === 'string') return spec;
  for (const o of spec) if (match(o.when, c)) return o.f;
  return [];
}

// contexte d'un QSO : moi (indicatif du log) / lui (indicatif contacté)
// entités WAE seulement (cty.dat « * ») → entité DXCC parente ; « wae » garde l'entité WAE (CQ WW, WAE, HA DX…)
const WAE2DXCC = { IT9: 'I', 'GM/S': 'GM', '4U1V': 'OE', 'JW/B': 'JW', TA1: 'TA' };
function who(lookup, call) { const e = (call && lookup(call)) || {}, raw = norm(e.pfx); return { pfx: e.waedc ? (WAE2DXCC[raw] || raw) : raw, wae: raw, cont: e.cont || '', cqz: e.cqz || 0, ituz: e.ituz || 0, country: e.country || '' }; }
function ctx(def, cfg, q, lookup, meInfo) {
  const s = { ...(cfg.sent || {}), ...(q.snt || {}) }, r = q.rcv || {};
  if (!s.loc && cfg.loc) s.loc = cfg.loc; if (!s.grid && cfg.loc) s.grid = String(cfg.loc).slice(0, 4);
  return { call: norm(q.call), band: q.band || '', mode: q.mode || '', mcat: modeCat(q.mode), s, r, me: meInfo || who(lookup, cfg.mycall), him: who(lookup, q.call) };
}

function km(c) { const a = c.s.loc || c.s.grid, b = c.r.loc || c.r.grid; const d = locKm(a, b); return d == null ? null : d; }
function ptVal(p, c) {
  if (typeof p === 'number') return p;
  if (p === 'km') { const d = km(c); return d == null ? 0 : Math.floor(d) + 1; }
  if (p && typeof p === 'object') {
    if (p.per) { const d = km(c); return d == null ? (p.base || 0) : (p.base || 0) + Math.floor(d / p.per); }
    if (p.table) { const d = km(c); if (d == null) return 0; const t = p.table.find(([a, b]) => d >= a && d <= b); return t ? t[2] : 0; }
    if (p.field) { const n = parseFloat(c.r[p.field]); return Number.isFinite(n) ? n : 0; }
  }
  return 0;
}
function points(def, c) {
  if (def.valid && !def.valid.some((w) => match(w, c))) return { p: 0, invalid: true };
  let p = 0;
  for (const r of def.points || [{ p: 1 }]) if (match(r.when, c)) { p = ptVal(r.p, c); break; }
  if (def.pmode) { const f = def.pmode[norm(c.mode)] ?? def.pmode[c.mcat]; if (f != null) p *= f; }
  if (def.bonus) for (const b of def.bonus) if (match(b.when, c)) p += b.p;
  return { p };
}

function multKey(key, c) {
  if (key === 'dxcc') return c.him.pfx;
  if (key === 'wae') return c.him.wae;
  if (key === 'wpx') return wpx(c.call);
  if (key === 'cqz') return c.him.cqz || '';
  if (key === 'ituz') return c.him.ituz || '';
  if (key === 'cont') return c.him.cont;
  if (key === 'call') return c.call;
  const [t, f] = String(key).split(':'), v = norm(c.r[f]);
  if (t === 'f') return v;
  if (t === 'f1') return v.slice(0, 1);
  if (t === 'grid2') return v.slice(0, 2);
  if (t === 'grid4') return v.slice(0, 4);
  return '';
}
function multVals(def, c) {
  const out = [];
  (def.mults || []).forEach((m, i) => {
    if (!match(m.when, c)) return;
    const raw = String(m.key).includes(':') ? norm(c.r[String(m.key).split(':')[1]]) : '';
    if (raw && (m.exclude || []).includes(raw)) return;
    const v = norm(multKey(m.key, c)); if (!v || (m.exclude || []).includes(v)) return;
    const per = m.per || 'band', k = per === 'once' ? `${i}|${v}` : per === 'mode' ? `${i}|${v}|${c.mcat}` : per === 'bandmode' ? `${i}|${v}|${c.band}|${c.mcat}` : `${i}|${v}|${c.band}`;
    out.push({ i, v, k, w: (m.weight && m.weight[c.band]) || 1 });
  });
  return out;
}
const dupeKey = (def, c) => { const d = def.dupe || 'band'; if (d === 'none') return null; return d === 'once' ? c.call : d === 'bandmode' ? `${c.call}|${c.band}|${c.mcat}` : `${c.call}|${c.band}`; };

// score complet du log (QSO triés par heure) ; marque doublons, nouveaux multis et points
function score(def, cfg, qsos, lookup) {
  const me = who(lookup, cfg.mycall), dupes = new Set(), mset = new Map(), rows = [], bands = {}, byMult = (def.mults || []).map((m) => ({ name: m.name, n: 0 }));
  let pts = 0, nq = 0, multTot = 0;
  for (const q of [...qsos].sort((a, b) => String(a.ts).localeCompare(String(b.ts)) || a.id - b.id)) {
    const c = ctx(def, cfg, q, lookup, me), dk = dupeKey(def, c), b = (bands[c.band] ||= { qso: 0, pts: 0, mult: 0 });
    if (dk && dupes.has(dk)) { rows.push({ id: q.id, dupe: true, pts: 0, mults: [] }); continue; }
    if (dk) dupes.add(dk);
    const P = points(def, c), nm = [];
    for (const m of multVals(def, c)) if (!mset.has(m.k)) { mset.set(m.k, m); nm.push(`${def.mults[m.i].name} ${m.v}`); multTot += m.w; b.mult += m.w; byMult[m.i].n += 1; }
    nq++; pts += P.p; b.qso++; b.pts += P.p;
    rows.push({ id: q.id, pts: P.p, invalid: !!P.invalid, mults: nm });
  }
  const hasM = (def.mults || []).length > 0, total = def.score === 'sum' || !hasM ? pts : pts * multTot;
  return { rows, qso: nq, pts, mults: multTot, score: Math.round(total), bands, byMult };
}

// contrôle en direct dans la fenêtre de saisie : champs, doublon, nouveaux multis, points
function check(def, cfg, qsos, cand, lookup) {
  const me = who(lookup, cfg.mycall), c = ctx(def, cfg, cand, lookup, me), dk = dupeKey(def, c);
  let dupe = null; const mk = new Set();
  for (const q of qsos) {
    const cq = ctx(def, cfg, q, lookup, me);
    if (dk && dupeKey(def, cq) === dk) dupe = q;
    for (const m of multVals(def, cq)) mk.add(m.k);
  }
  const worked = qsos.filter((q) => norm(q.call) === c.call).map((q) => ({ band: q.band, mode: q.mode, ts: q.ts, rcv: q.rcv }));
  return {
    sent: fieldsFor(def.sent, c), rcvd: fieldsFor(def.rcvd, c), dupe: dupe ? { ts: dupe.ts, band: dupe.band, mode: dupe.mode } : null,
    pts: dupe ? 0 : points(def, c).p, newMults: dupe ? [] : multVals(def, c).filter((m) => !mk.has(m.k)).map((m) => `${def.mults[m.i].name} ${m.v}`),
    him: c.him, worked, last: worked.length ? worked[worked.length - 1].rcv : null, km: km(c),
  };
}

// valeurs par défaut de l'échange envoyé (zone, locator…)
function sentDefaults(def, cfg, lookup) {
  const me = who(lookup, cfg.mycall), o = {};
  o.zone = def.zone === 'itu' ? me.ituz : me.cqz;
  if (cfg.loc) { o.loc = cfg.loc; o.grid = String(cfg.loc).slice(0, 4); }
  return o;
}
const RST = (mode) => (modeCat(mode) === 'CW' || modeCat(mode) === 'RY' ? '599' : modeCat(mode) === 'DG' ? '-10' : '59');

// ---------- Cabrillo 3.0
const VHFF = [[50000, 54000, '50'], [70000, 71000, '70'], [144000, 148000, '144'], [222000, 225000, '222'], [420000, 450000, '432'], [902000, 928000, '902'], [1240000, 1300000, '1.2G'], [2300000, 2450000, '2.3G'], [3300000, 3500000, '3.4G'], [5650000, 5925000, '5.7G'], [10000000, 10500000, '10G'], [24000000, 24250000, '24G']];
// fréquence absente (saisie sans CAT) : début de la bande, comme l'accepte Cabrillo (ex. 14000)
const BAND_KHZ = { '160m': 1800, '80m': 3500, '60m': 5350, '40m': 7000, '30m': 10100, '20m': 14000, '17m': 18068, '15m': 21000, '12m': 24890, '10m': 28000, '6m': 50000, '4m': 70000, '2m': 144000, '1.25m': 222000, '70cm': 432000, '33cm': 902000, '23cm': 1296000, '13cm': 2304000, '9cm': 3400000, '6cm': 5760000, '3cm': 10368000, '1.25cm': 24048000 };
function cabFreq(f, band) { f = +f || BAND_KHZ[String(band || '').toLowerCase()] || 0; if (f < 30000) return String(Math.round(f)); const v = VHFF.find(([a, b]) => f >= a && f <= b); return v ? v[2] : String(Math.round(f)); }
function cabrillo(def, cfg, qsos, sc, lookup, ver) {
  const C = (k, v) => (v != null && v !== '' ? `${k}: ${v}\n` : '');
  const bandsUsed = [...new Set(qsos.map((q) => q.band))];
  let t = 'START-OF-LOG: 3.0\n' + C('CONTEST', def.cab || def.id) + C('CALLSIGN', norm(cfg.mycall));
  t += C('CATEGORY-OPERATOR', cfg.op || 'SINGLE-OP') + C('CATEGORY-ASSISTED', cfg.assisted || 'NON-ASSISTED') + C('CATEGORY-BAND', cfg.band || (bandsUsed.length === 1 ? bandsUsed[0].toUpperCase() : 'ALL'));
  t += C('CATEGORY-MODE', cfg.mode || (def.modes && def.modes.length === 1 ? ({ SSB: 'SSB', CW: 'CW', RTTY: 'RTTY', FM: 'FM' }[def.modes[0]] || 'DIGI') : 'MIXED')) + C('CATEGORY-POWER', cfg.power || 'HIGH');
  t += C('CATEGORY-STATION', cfg.station || 'FIXED') + C('CATEGORY-TRANSMITTER', cfg.tx || 'ONE') + C('CATEGORY-OVERLAY', cfg.overlay) + C('CATEGORY-TIME', cfg.time) + C('CATEGORY', cfg.category);
  t += C('CLAIMED-SCORE', sc.score) + C('CLUB', cfg.club) + C('LOCATION', cfg.location) + C('GRID-LOCATOR', cfg.loc) + C('NAME', cfg.name) + C('EMAIL', cfg.email);
  for (const a of String(cfg.address || '').split(/\r?\n/).filter(Boolean).slice(0, 6)) t += C('ADDRESS', a);
  t += C('OPERATORS', cfg.operators || norm(cfg.mycall)) + C('SOAPBOX', cfg.soapbox) + C('CREATED-BY', `SWISSLOG Web ${ver || ''}`.trim());
  const me = who(lookup, cfg.mycall), W = { rst: 3, nr: 4 };
  for (const q of [...qsos].sort((a, b) => String(a.ts).localeCompare(String(b.ts)))) {
    const c = ctx(def, cfg, q, lookup, me), sf = def.cabS || fieldsFor(def.sent, c), rf = def.cabR || fieldsFor(def.rcvd, c);
    const val = (o, k) => (k === 'rst' ? norm(o.rst || RST(q.mode)) : k === 'nr' ? String(o.nr ?? '') : norm(o[k]));
    const sv = sf.map((k) => val({ ...c.s, nr: q.sn }, k).padEnd(W[k] || 6)).join(' '), rv = rf.map((k) => val(c.r, k).padEnd(W[k] || 6)).join(' ');
    const d = String(q.ts || ''), dt = d.slice(0, 10), tm = d.slice(11, 13) + d.slice(14, 16);
    t += `QSO: ${cabFreq(q.freq, q.band).padStart(5)} ${cabMode(q.mode)} ${dt} ${tm} ${norm(cfg.mycall).padEnd(13)} ${sv} ${c.call.padEnd(13)} ${rv}`.trimEnd() + '\n';
  }
  return t + 'END-OF-LOG:\n';
}

// ---------- EDI (REG1TEST) pour les contests VHF/UHF de l'IARU Région 1
function edi(def, cfg, qsos, sc, lookup) {
  const me = who(lookup, cfg.mycall), d = qsos.map((q) => String(q.ts).slice(0, 10)).sort(), y = (s) => String(s || '').replace(/-/g, '').slice(2);
  const band = qsos[0] ? cabFreq(qsos[0].freq, qsos[0].band) : '';
  const bandTxt = { 50: '50 MHz', 70: '70 MHz', 144: '144 MHz', 432: '432 MHz', '1.2G': '1,3 GHz', '2.3G': '2,3 GHz', '3.4G': '3,4 GHz', '5.7G': '5,7 GHz', '10G': '10 GHz', '24G': '24 GHz' }[band] || band;
  const rows = new Map(sc.rows.map((r) => [r.id, r])), seenLoc = new Set(), seenDx = new Set();
  let t = `[REG1TEST;1]\nTName=${def.name}\nTDate=${y(d[0])};${y(d[d.length - 1])}\nPCall=${norm(cfg.mycall)}\nPWWLo=${norm(cfg.loc)}\nPExch=\nPAdr1=${String(cfg.address || '').split(/\r?\n/)[0] || ''}\nPSect=${cfg.op === 'MULTI-OP' ? 'MULTI' : 'SINGLE'}\nPBand=${bandTxt}\nRName=${cfg.name || ''}\nRCall=${norm(cfg.mycall)}\nRHBBS=${cfg.email || ''}\nSPowe=${cfg.watts || ''}\nSAntenna=${cfg.antenna || ''}\nCQSOs=${sc.qso};1\nCQSOP=${sc.pts}\nCToSc=${sc.score}\n[Remarks]\n${cfg.soapbox || ''}\n[QSORecords;${qsos.length}]\n`;
  for (const q of [...qsos].sort((a, b) => String(a.ts).localeCompare(String(b.ts)))) {
    const c = ctx(def, cfg, q, lookup, me), r = rows.get(q.id) || {}, ts = String(q.ts), loc = norm(c.r.loc), mc = { PH: q.mode === 'FM' ? 6 : 1, CW: 2 }[c.mcat] || 0;
    const nl = loc && !seenLoc.has(loc.slice(0, 4)) ? 'N' : '', nd = c.him.pfx && !seenDx.has(c.him.pfx) ? 'N' : ''; if (loc) seenLoc.add(loc.slice(0, 4)); if (c.him.pfx) seenDx.add(c.him.pfx);
    t += [y(ts.slice(0, 10)), ts.slice(11, 13) + ts.slice(14, 16), c.call, mc, norm(c.s.rst || RST(q.mode)), String(q.sn || '').padStart(3, '0'), norm(c.r.rst || RST(q.mode)), String(c.r.nr || '').padStart(3, '0'), '', loc, r.dupe ? 0 : r.pts || 0, '', nl, nd, r.dupe ? 'D' : ''].join(';') + '\n';
  }
  return t;
}

// ---------- import d'un fichier .udc de N1MM (au mieux : ce qui n'a pas d'équivalent est listé dans « notes »)
const BANDS_UDC = { 1: ['160m', '80m', '40m', '20m', '15m', '10m'], 2: ['160m', '80m', '60m', '40m', '30m', '20m', '17m', '15m', '12m', '10m'], 3: ['160m', '80m', '40m', '20m', '15m', '10m', '6m', '2m'], 4: ['6m', '4m', '2m', '70cm', '23cm', '13cm', '9cm', '6cm', '3cm'] };
function parseUdc(txt) {
  const o = {}; let sec = '';
  for (const raw of String(txt || '').split(/\r?\n/)) {
    const line = raw.trim(); if (!line || line.startsWith(';') || line.startsWith('#')) continue;
    const s = line.match(/^\[(.+)\]$/); if (s) { sec = s[1].trim().toLowerCase(); continue; }
    const m = line.match(/^([^=]+)=(.*)$/); if (m && (sec === 'contest' || sec === 'file' || sec === 'author')) o[m[1].trim().toLowerCase()] = m[2].trim();
  }
  if (!o.name && !o.displayname) throw new Error('fichier .udc invalide : section [Contest] sans Name');
  const notes = [], name = o.displayname || o.name, id = 'UDC-' + norm(o.name || name).replace(/[^A-Z0-9-]/g, '').slice(0, 30);
  const md = norm(o.mode), modes = md === 'CW' ? ['CW'] : md === 'SSB' ? ['SSB'] : md === 'RTTY' ? ['RTTY'] : md === 'BOTH' ? ['CW', 'SSB'] : md ? ['DIGI'] : ['CW'];
  const dupe = { 1: 'once', 2: 'band', 3: 'bandmode', 4: 'none' }[o.dupetype] || 'band';
  const bands = BANDS_UDC[o.multiplierbands] || BANDS_UDC[1];
  // échange : d'après CabrilloString (avant CallSign = envoyé, après = reçu), sinon RST + n° + champ
  const TOK = { snt: 'rst', sentnr: 'nr', sentexch: 'x1', sentexchpart1: 'x1', sentexchpart2: 'x2', sentexchpart3: 'x3', rcv: 'rst', rcvnr: 'nr', exchange1: 'ex1', gridsquare: 'loc', name: 'name', comment: 'cmt', misctext: 'ex1' };
  let sent = [], rcvd = [];
  if (o.cabrillostring) {
    const toks = o.cabrillostring.split(',').map((x) => x.trim()).filter((x, i) => i % 2 === 0);
    let after = false; for (const t of toks) { const k = t.toLowerCase(); if (k === 'callsign') { after = true; continue; } const f = TOK[k]; if (!f) continue; (after ? rcvd : sent).push(f); }
    // les parties envoyées « x1/x2 » sont reçues comme « ex1 »
    sent = sent.map((f) => (f === 'loc' ? 'loc' : f));
  }
  if (!sent.length) { const dce = String(o.defaultcontestexchange || '001'); sent = ['rst', ...(dce.startsWith('001') ? ['nr'] : []), ...(dce.split(/\s+/).length > 1 ? ['x2'] : [])]; }
  if (!rcvd.length) rcvd = ['rst', ...(sent.includes('nr') ? ['nr'] : []), ...(sent.some((f) => /^x/.test(f)) ? ['ex1'] : [])];
  const dceParts = String(o.defaultcontestexchange || '').split(/\s+/), sentDef = {}; if (dceParts.length > 1) sentDef.x2 = dceParts.slice(1).join(' '); if (dceParts[0] && !/^001$/.test(dceParts[0])) sentDef.x1 = dceParts[0];
  // points
  const points = [];
  const ppc = String(o.pointspercontact || '1').trim();
  if (/^\d+$/.test(ppc)) points.push({ p: +ppc });
  else if (/\d+\/\d+\/\d+/.test(ppc)) points.push({ p: { table: ppc.split(';').map((g) => g.trim().split('/').map(Number)).filter((g) => g.length === 3) } });
  else {
    const a = ppc.split(',').map((x) => x.trim()); let def1 = 1;
    for (let i = 0; i + 1 < a.length; i += 2) {
      const k = a[i], v = a[i + 1], n = parseFloat(String(v).replace('+', ''));
      if (/^exchange$|^exch$/i.test(k) && v === '*') points.push({ p: { field: 'ex1' } });
      else if (/^(160|80|60|40|30|20|17|15|12|10|6|4|2)m$/i.test(k)) points.push({ when: { band: [k.toLowerCase()] }, p: n });
      else if (/^(CW|SSB|USB|LSB|RTTY|PSK|DIGI|FM|AM)$/i.test(k)) points.push({ when: { mode: [k.toUpperCase()] }, p: n });
      else if (/^(EU|NA|SA|AS|AF|OC)$/i.test(k)) points.push({ when: { him_cont: [k.toUpperCase()] }, p: n });
      else if (/^[A-Z0-9/]{1,6}$/i.test(k) && Number.isFinite(n)) points.push({ when: { him_dxcc: [k.toUpperCase()] }, p: n });
      else notes.push(`PointsPerContact « ${k}, ${v} »`);
    }
    if (/^\d+$/.test(a[a.length - 1] || '') && a.length % 2 === 1) def1 = +a[a.length - 1];
    points.push({ p: def1 });
  }
  if (o.pointsmultbycontinent) {
    const a = o.pointsmultbycontinent.split(',').map((x) => x.trim()); const pc = [];
    for (let i = 0; i + 1 < a.length; i += 2) { const k = norm(a[i]), n = +a[i + 1]; if (k === 'MYCONTINENT') pc.push({ when: { same_cont: true }, p: n }); else if (k === 'OTHERCONTINENT') pc.push({ when: { same_cont: false }, p: n }); else pc.push({ when: { him_cont: [k] }, p: n }); }
    if (pc.length && points.length === 1 && typeof points[0].p === 'number') { const base = points[0].p; points.splice(0, 1, ...pc.map((r) => ({ ...r, p: r.p * base })), { p: base }); }
  }
  const pmode = {}; if (o.pointsmultbymode) { const a = o.pointsmultbymode.split(',').map((x) => x.trim()); for (let i = 0; i + 1 < a.length; i += 2) pmode[norm(a[i])] = +a[i + 1]; }
  // multiplicateurs
  const MK = { countryprefix: 'dxcc', wpxprefix: 'wpx', sect: 'f:ex1', zn: 'f:ex1', misctext: 'f:ex1', continent: 'cont', gridsquare: 'grid4:loc', comment: 'f:cmt', callsign: 'call', name: 'f:name', exchange1: 'f:ex1' };
  const PER = { 1: 'band', 2: 'mode', 3: 'bandmode', 4: 'once' }, mults = [];
  for (const n of [1, 2, 3]) {
    const nm = o['multiplier' + n + 'name']; if (!nm || /^n\/a$/i.test(nm)) continue;
    const key = MK[nm.toLowerCase()]; if (!key) { notes.push(`Multiplier${n}Name « ${nm} »`); continue; }
    const per = PER[o[`ismult${n}per`] || o.ismultper] || 'band'; if ((o[`ismult${n}per`] || o.ismultper) === '0') continue;
    mults.push({ name: nm, key, per });
  }
  const valid = []; const w = norm(o.isworkable);
  if (w === 'MYCOUNTRYONLY') valid.push({ same_dxcc: true }); else if (w === 'EXCEPTMYCOUNTRY') valid.push({ same_dxcc: false }); else if (w === 'MYCONTINENTONLY') valid.push({ same_cont: true });
  else if (/^(EU|NA|SA|ASIA|AF|OC)ONLY$/.test(w)) valid.push({ him_cont: [w.replace('ONLY', '').replace('ASIA', 'AS')] }); else if (w && w !== 'ANY') valid.push({ him_dxcc: w.split(',').map((x) => x.trim()) });
  for (const k of ['bonuspoints', 'bonuspoints2', 'pointsmultbycountry', 'pointsmultbycategory', 'multsqlstring', 'dupesqlstring']) if (o[k]) notes.push(`${k} non pris en charge`);
  return {
    id, name, cab: o.cabrilloname || o.name, sponsor: o.authorname || 'N1MM UDC', url: o.webaddress || '', period: '', modes, bands, cat: 'udc', udc: true,
    sent, rcvd, sentDef, dupe, points, pmode: Object.keys(pmode).length ? pmode : undefined, mults, valid: valid.length ? valid : undefined, score: mults.length ? 'mult' : 'sum',
    summary: o.description || o.specialinstructions || '', notes,
  };
}

module.exports = { SETS, modeCat, cabMode, locKm, locLL, wpx, match, fieldsFor, ctx, points, multVals, score, check, sentDefaults, cabrillo, edi, parseUdc, RST, LOWB };
