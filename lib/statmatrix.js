// Affiche › Statistique (nouveau) : tableau des entités (DXCC ou statistique Swisslog) par bande et par mode
//  bits d'une case : 1 = contacté (W), 2 = confirmé par carte (C), 4 = confirmé électroniquement LoTW / eQSL (L)
'use strict';

const SSB = new Set(['USB', 'LSB', 'SSB']);
const modeOf = (q) => { const m = String(q.mode || '').toUpperCase(); if (SSB.has(m)) return 'SSB'; return m; };
const subOf = (q, x) => String(x.submode || '').toUpperCase();
const yes = (v) => /^[YV]/i.test(String(v || ''));

// valeur d'un champ Swisslog (PQTH.P_DXCC, P_DIPL_10, C_SP14, CALL…) pour un QSO du carnet
function swlValue(q, x, name, dxKey) {
  const k = String(name || '').replace(/^.*\./, '').replace(/[\[\]"]/g, '').trim().toUpperCase();
  let m;
  if (k === 'P_DXCC' || k === 'DXCC' || k === 'L_DXCC') return dxKey(q);
  // champs du LOGBOOK de Swisslog utilisés par les contrôles SQL (DXCC-LOTW, DXCC-SSB, DIE…)
  const b = (v) => (yes(v) ? 1 : 0), bx = (v) => (/^(1|-1|y|yes|true|vrai|o)$/i.test(String(v ?? '').trim()) ? 1 : 0);
  if (k === 'L_DATE') return q.qso_date;
  if (k === 'L_LOTW_RECEIVED') return b(q.lotw_rcvd);
  if (k === 'L_EQSL_RECEIVED') return b(q.eqsl_rcvd);
  if (k === 'L_QSL_RECEIVED') return b(q.qsl_rcvd);
  if (k === 'L_MODEID') return modeId(q, x);
  if (k === 'L_SAT_MODE') return q.prop_mode || x.prop_mode || '';
  if (k === 'L_EQSLAG') return bx(x.app_swisslog_l_eqslag);
  if (k === 'L_SPEZ') return x.app_swisslog_l_spez ?? x.sig_info ?? '';
  if ((m = k.match(/^P_DIPL_(\d+)$/)) || (m = k.match(/^DIPL_(\d+)$/))) return x['app_swisslog_p_dipl_' + m[1]];
  if ((m = k.match(/^C_SP(\d+)$/)) || (m = k.match(/^SP(\d+)$/))) return x['app_swisslog_c_sp' + m[1]] ?? (swlValue.cb && (swlValue.cb.get(q.call) || {})['c_sp' + m[1]]);
  const map = { P_IOTA: q.iota, IOTA: q.iota, P_WAZ: q.cqz, WAZ: q.cqz, P_ITU: q.ituz, ITU: q.ituz, P_CONTINENT: q.cont, CONTINENT: q.cont, P_REGION: x.state, REGION: x.state, P_SUB_REGION: x.cnty,
    P_WAE: x.app_swisslog_p_wae, WAE: x.app_swisslog_p_wae, P_WPX: x.pfx || x.app_swisslog_p_wpx, WPX: x.pfx || x.app_swisslog_p_wpx, CALL: q.call, L_CALL: q.call, P_QTHLOCATOR: q.gridsquare, QTHLOCATOR: q.gridsquare, LOCATOR: q.gridsquare, WWFF: q.wwff };
  if (k in map) return map[k];
  return x['app_swisslog_' + k.toLowerCase()];
}
// conditions simples du « Contrôle SQL » de Swisslog : (((PQTH.P_DXCC = 'I')))  ou  … IN ('I','IS')
function parseCheck(sql) {
  const w = String(sql || '').split(/\bWHERE\b/i)[1]; if (!w) return [];
  const out = [];
  // « NOT IN » (US_COUNTIES : P_REGION NOT IN('DC', 'AE')) : sans ce cas, « NOT » était pris pour un nom de champ et plus aucun QSO ne passait
  for (const m of w.matchAll(/([\w.]+)\s*(=|<>|!=|NOT\s+IN\b|IN\b)\s*(\([^)]*\)|'[^']*'|"[^"]*"|-?\d+)/gi)) {
    if (/^(NOT|AND|OR)$/i.test(m[1])) continue;
    const op = m[2].toUpperCase().replace(/\s+/g, ' ');
    const vals = /IN$/.test(op) ? [...m[3].matchAll(/'([^']*)'|"([^"]*)"|(-?\d+)/g)].map((x) => x[1] ?? x[2] ?? x[3]) : [m[3].replace(/^['"]|['"]$/g, '')];
    out.push({ field: m[1], neg: op === '<>' || op === '!=' || op === 'NOT IN', vals: vals.map((v) => String(v).toUpperCase()) });
  }
  return out;
}

// références d'une table d'information sous d'autres formes : sans préfixe (DCI-AG001 ↔ AG001), ancienne référence (OLD_REF, ANTIGUA_REF :
// EA-001 ↔ EA-0001), sans tirets ni espaces ; un QSO saisi avec l'ancien format est ainsi compté sur la bonne ligne, avec son nom
const nz = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
function aliasAdd(al, k, r, cols) {
  const put = (a) => { a = nz(a); if (!a || a === nz(k)) return; if (al.has(a) && al.get(a) !== k) al.set(a, null); else al.set(a, k); };
  put(k); const m = String(k).match(/^[A-Z]{2,6}[- ](.+)$/i); if (m) put(m[1]);
  for (const c of cols) if (/^(OLD|ANTIGUA|ALT|PREV|ANCIEN)/i.test(c) && r[c] !== null && r[c] !== undefined && String(r[c]).trim()) put(r[c]);
}
// listes de membres (DIG, AGCW, 10-10…, DESCCALL renseigné) : un QSO sans numéro de membre enregistré prend celui de son indicatif
// dans la liste (aussi DL3JR/P → DL3JR), comme Swisslog après « Mettre à jour information de diplômes »
const baseCall = (c) => { c = String(c || '').toUpperCase().trim(); const p = c.split('/').filter((x) => /\d/.test(x) && /[A-Z]/.test(x)); return p.length ? p.sort((a, b) => b.length - a.length)[0] : c; };
function memberMap(sdb, statdb, t, def, cs, kc) {
  if (!def.DESCCALL || !/^(C_)?SP\d+$/i.test(String(def.FIELD || '').replace(/^.*\./, ''))) return null;
  const cc = cs.find((c) => c.toUpperCase() === String(def.DESCCALL).toUpperCase()); if (!cc) return null;
  const m = new Map(); for (const r of sdb.prepare(`SELECT "${kc.replace(/"/g, '""')}" k, "${cc.replace(/"/g, '""')}" c FROM "${t.replace(/"/g, '""')}"`).iterate()) { const c = String(r.c || '').toUpperCase().trim(), k = String(r.k ?? '').trim().toUpperCase(); if (c && k && !m.has(c)) m.set(c, k); }
  return m.size ? m : null;
}
const memberOf = (mm, call) => (mm ? mm.get(String(call || '').toUpperCase().trim()) || mm.get(baseCall(call)) || null : null);
// numéro de mode de Swisslog (table MODES d'origine) : AM 1, ATV 2, CW 3, FAX 4, FM 5, PACKET 6, RTTY 8, SSB 9, SSTV 10, modes numériques 11 et plus
function modeId(q, x) {
  if (x && x.app_swisslog_l_modeid !== undefined && x.app_swisslog_l_modeid !== '') return +x.app_swisslog_l_modeid;
  const m = modeOf(q);
  return { AM: 1, ATV: 2, CW: 3, FAX: 4, FM: 5, PKT: 6, PACKET: 6, RTTY: 8, SSB: 9, SSTV: 10 }[m] ?? (m ? 20 : 0);
}
// « Contrôle SQL » complet d'une statistique Swisslog : AND / OR / NOT, parenthèses, =, <>, <, >, <=, >=, IN, NOT IN, LIKE, NOT LIKE,
// BETWEEN, dates #MM/JJ/AAAA# ; renvoie (q, x, dxKey) => vrai/faux, ou null si le contrôle n'est pas compris (on garde alors parseCheck)
function checkFn(sql) {
  const w = String(sql || '').split(/\bWHERE\b/i).slice(1).join(' WHERE '); if (!w.trim()) return () => true;
  const toks = []; const re = /\s*(\(|\)|'[^']*'|"[^"]*"|#[^#]*#|<>|!=|>=|<=|=|<|>|,|-?\d+(?:\.\d+)?|[\w.\[\]]+)/gy; let m;
  while ((m = re.exec(w)) && m[1] !== undefined) toks.push(m[1]); if (w.slice(re.lastIndex).trim()) return null;
  let i = 0; const pk = () => toks[i], up = () => String(toks[i] || '').toUpperCase(), eat = (s) => { if (up() === s) { i++; return true; } return false; };
  const lit = (s) => { s = String(s); if (/^#.*#$/.test(s)) { const d = s.slice(1, -1).trim().split(/[\/.-]/); return d.length === 3 ? `${d[2].padStart(4, '20')}-${d[0].padStart(2, '0')}-${d[1].padStart(2, '0')}` : s; } if (/^['"].*['"]$/.test(s)) return s.slice(1, -1); return s; };
  const value = () => { const v = toks[i++]; if (v === undefined) throw 0; return lit(v); };
  const list = () => { if (!eat('(')) throw 0; const a = []; while (!eat(')')) { a.push(value()); eat(','); if (i > toks.length) throw 0; } return a; };
  const cmp = (a, b) => { const na = +a, nb = +b; if (a !== '' && b !== '' && Number.isFinite(na) && Number.isFinite(nb) && !/^\d{4}-/.test(a)) return na - nb; return String(a).toUpperCase() < String(b).toUpperCase() ? -1 : String(a).toUpperCase() > String(b).toUpperCase() ? 1 : 0; };
  const like = (pat) => new RegExp('^' + String(pat).toUpperCase().replace(/[.+^${}()|\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.').replace(/\*/g, '.*') + '$');
  const cond = () => {
    const f = toks[i++]; if (!f || /^[('"#]/.test(f)) throw 0; let neg = false; if (eat('NOT')) neg = true;
    const get = (q, x, dk) => { const v = swlValue(q, x, f, dk); return v === null || v === undefined ? '' : String(v).trim(); };
    let t;
    if (eat('IN')) { const a = list().map((v) => String(v).toUpperCase()); t = (q, x, dk) => a.includes(get(q, x, dk).toUpperCase()); }
    else if (eat('LIKE')) { const r = like(value()); t = (q, x, dk) => r.test(get(q, x, dk).toUpperCase()); }
    else if (eat('BETWEEN')) { const a = value(); if (!eat('AND')) throw 0; const b2 = value(); t = (q, x, dk) => { const v = get(q, x, dk); return v !== '' && cmp(v, a) >= 0 && cmp(v, b2) <= 0; }; }
    else if (eat('IS')) { const nn = eat('NOT'); if (!eat('NULL')) throw 0; t = (q, x, dk) => (get(q, x, dk) === '') !== nn; }
    else { if (neg) throw 0; const op = toks[i++]; if (!['=', '<>', '!=', '<', '>', '<=', '>='].includes(op)) throw 0; const v = value();
      t = (q, x, dk) => { const g = get(q, x, dk); if (/[<>]/.test(op) && op !== '<>' && g === '') return false; const c = cmp(g, v); return op === '=' ? c === 0 : op === '<>' || op === '!=' ? c !== 0 : op === '<' ? c < 0 : op === '>' ? c > 0 : op === '<=' ? c <= 0 : c >= 0; }; }
    return neg ? (q, x, dk) => !t(q, x, dk) : t;
  };
  const factor = () => { if (eat('NOT')) { const f = factor(); return (q, x, dk) => !f(q, x, dk); } if (eat('(')) { const e = expr(); if (!eat(')')) throw 0; return e; } return cond(); };
  const term = () => { const a = [factor()]; while (eat('AND')) a.push(factor()); return a.length === 1 ? a[0] : (q, x, dk) => a.every((f) => f(q, x, dk)); };
  const expr = () => { const a = [term()]; while (eat('OR')) a.push(term()); return a.length === 1 ? a[0] : (q, x, dk) => a.some((f) => f(q, x, dk)); };
  try { const e = expr(); if (i < toks.length) return null; return e; } catch (_) { return null; }
}
// contrôle d'une statistique : l'évaluateur complet, sinon les conditions simples (toutes vraies)
function checker(sql) {
  const f = checkFn(sql); if (f) return f;
  const cs = parseCheck(sql); return (q, x, dk) => cs.every((c) => { const v = String(swlValue(q, x, c.field, dk) ?? '').toUpperCase(); return c.neg ? !c.vals.includes(v) : c.vals.includes(v); });
}
function compute({ db, swlctry, statdb, sdb, lookupCty, stat, cols, deleted, only, collect }) {
  // entités (lignes) et clé d'un QSO
  const rows = new Map(); let def = null, warn = [];
  const codeToAbbr = new Map();
  if (swlctry.ok) for (const d of swlctry.list('')) { if (d.code !== null && d.code !== undefined && (!codeToAbbr.has(d.code) || d.deleted !== 'D')) codeToAbbr.set(d.code, d.abbr); }
  const dxKey = (q) => {
    if (q._dx !== undefined) return q._dx;
    let k = null;
    if (q.dxcc && codeToAbbr.has(+q.dxcc)) k = codeToAbbr.get(+q.dxcc);
    else if (swlctry.ok) { const e = swlctry.lookup(q.call, q.qso_date); k = e && e.dxcc; }
    else { const e = lookupCty(q.call); k = e && e.pfx; }
    q._dx = k; return k;
  };
  let keyOf, checks = [], chk = null, mm = null; const alias = new Map();
  if (!stat || /^DXCC$/i.test(stat)) {
    if (swlctry.ok) for (const d of swlctry.list('')) if (deleted || d.deleted !== 'D') rows.set(d.abbr, { key: d.abbr, desc: d.name || '', deleted: d.deleted === 'D' });
    keyOf = (q) => dxKey(q);
  } else {
    const f = statdb.findDef(sdb, stat); if (!f) throw new Error('statistique inconnue : ' + stat);
    def = f.def;
    const ks = +def.KEYSTART || 0, kl = +def.KEYLENGTH || 0;
    keyOf = (q, x) => { let v = swlValue(q, x, def.FIELD, dxKey); if (v === null || v === undefined || String(v).trim() === '') return memberOf(mm, q.call); v = String(v).trim().toUpperCase(); if (ks > 0 || kl > 0) v = v.substr(Math.max(0, ks - 1), kl || undefined); return v; };
    checks = parseCheck(def.CHECKSQL); chk = checker(def.CHECKSQL);
    const t = def.DESCTABLE && statdb.realName(sdb, def.DESCTABLE);
    if (t) {
      const cs = statdb.columns(sdb, t), up = (n) => cs.find((c) => c.toUpperCase() === String(n || '').toUpperCase());
      const kc = up(def.DESCKEY) || cs[0], dc = up(def.DESCFIELD) || cs[1] || cs[0], delc = cs.find((c) => /^deleted$/i.test(c));
      mm = memberMap(sdb, statdb, t, def, cs, kc);
      for (const r of sdb.prepare(`SELECT * FROM "${t.replace(/"/g, '""')}"`).iterate()) {
        const k = String(r[kc] ?? '').trim().toUpperCase(); if (!k) continue;
        const del = delc ? /^(1|-1|y|d|true)$/i.test(String(r[delc] ?? '')) : false; if (del && !deleted) continue;
        if (!rows.has(k)) rows.set(k, { key: k, desc: String(r[dc] ?? ''), deleted: del });
        aliasAdd(alias, k, r, cs);
      }
    } else warn.push('table d’information absente : seules les références contactées sont listées');
  }
  // fiches CALLBOOK (champs spéciaux C_SP1…) pour les statistiques de membres (AGCW, 30MDG…)
  swlValue.cb = null;
  if (def && /^(C_)?SP\d+$/i.test(String(def.FIELD || '').replace(/^.*\./, ''))) { swlValue.cb = new Map(); for (const r of db.prepare('SELECT call, extra FROM callbook WHERE extra IS NOT NULL').iterate()) { try { swlValue.cb.set(r.call, JSON.parse(r.extra)); } catch (_) {} } }
  const nC = cols.length;
  const cellsOf = (k) => { let r = rows.get(k); if (!r) { r = { key: k, desc: '', extra: true }; rows.set(k, r); } if (!r.cells) r.cells = new Uint8Array(nC); return r.cells; };
  // colonnes : bandes (ou groupes de bandes) × modes (ou groupes de modes)
  const colIdx = new Map();
  cols.forEach((c, i) => { for (const b of c.bands) for (const m of c.modes) { const k = b.toLowerCase() + '|' + m.toUpperCase(); if (!colIdx.has(k)) colIdx.set(k, []); colIdx.get(k).push(i); } });
  let n = 0, collectIds = null;
  for (const q of db.prepare('SELECT id, call, qso_date, band, mode, qsl_rcvd, lotw_rcvd, eqsl_rcvd, cqz, ituz, iota, cont, gridsquare, wwff, dxcc, country, prop_mode, extra FROM qso').iterate()) {
    let x = {}; if (q.extra) { try { x = JSON.parse(q.extra); } catch (_) {} }
    const band = String(q.band || '').toLowerCase(), md = modeOf(q), sm = subOf(q, x);
    const idx = [...(colIdx.get(band + '|' + md) || []), ...(sm && sm !== md ? colIdx.get(band + '|' + sm) || [] : []), ...(colIdx.get(band + '|*') || [])];
    if (!idx.length) continue;
    if (chk && !chk(q, x, dxKey)) continue;
    let k = keyOf(q, x); if (k && alias.size && !rows.has(k)) { const a = alias.get(nz(k)); if (a) k = a; } if (!k || (only && k !== only)) continue;
    const bits = 1 | (yes(q.qsl_rcvd) ? 2 : 0) | (yes(q.lotw_rcvd) || yes(q.eqsl_rcvd) ? 4 : 0);
    if (collect !== undefined) { if (idx.includes(collect)) (collectIds || (collectIds = [])).push(q.id); }
    const cl = cellsOf(k); for (const i of new Set(idx)) cl[i] |= bits;
    n++;
  }
  const out = [...rows.values()].map((r) => ({ key: r.key, desc: r.desc, deleted: !!r.deleted, extra: !!r.extra, cells: r.cells ? [...r.cells] : null }));
  out.sort((a, b) => a.key.localeCompare(b.key, 'fr', { numeric: true }));
  return { ids: collectIds || [], stat: stat || 'DXCC', def: def ? { name: def.NAME, description: def.DESCRIPTION } : { name: 'DXCC', description: 'DXCC' }, cols, rows: out, qsos: n, warn };
}
// clé d'un QSO pour une statistique (DXCC ou statistique Swisslog) + descriptions des clés : pour l'Administration des diplômes
function keyer({ db, swlctry, statdb, sdb, lookupCty, stat }) {
  const dxKey = makeDxKey(swlctry, lookupCty), desc = new Map();
  if (!stat || /^DXCC$/i.test(stat)) { if (swlctry.ok) for (const d of swlctry.list('')) if (!desc.has(d.abbr) || d.deleted !== 'D') desc.set(d.abbr, d.name || ''); return { keyOf: (q) => dxKey(q), checks: [], desc, name: 'DXCC' }; }
  const f = statdb.findDef(sdb, stat); if (!f) throw new Error('statistique inconnue : ' + stat);
  const def = f.def, ks = +def.KEYSTART || 0, kl = +def.KEYLENGTH || 0, kal = new Map(); let mm = null;
  const keyOf0 = (q, x) => { let v = swlValue(q, x, def.FIELD, dxKey); if (v === null || v === undefined || String(v).trim() === '') return memberOf(mm, q.call); v = String(v).trim().toUpperCase(); if (ks > 0 || kl > 0) v = v.substr(Math.max(0, ks - 1), kl || undefined); return v; };
  const t = def.DESCTABLE && statdb.realName(sdb, def.DESCTABLE);
  if (t) { const cs = statdb.columns(sdb, t), up = (n) => cs.find((c) => c.toUpperCase() === String(n || '').toUpperCase()), kc = up(def.DESCKEY) || cs[0], dc = up(def.DESCFIELD) || cs[1] || cs[0]; mm = memberMap(sdb, statdb, t, def, cs, kc);
    for (const r of sdb.prepare(`SELECT * FROM "${t.replace(/"/g, '""')}"`).iterate()) { const k = String(r[kc] ?? '').trim().toUpperCase(); if (k && !desc.has(k)) desc.set(k, String(r[dc] ?? '')); if (k) aliasAdd(kal, k, r, cs); } }
  swlValue.cb = null;
  if (db && def && /^(C_)?SP\d+$/i.test(String(def.FIELD || '').replace(/^.*\./, ''))) { swlValue.cb = new Map(); for (const r of db.prepare('SELECT call, extra FROM callbook WHERE extra IS NOT NULL').iterate()) { try { swlValue.cb.set(r.call, JSON.parse(r.extra)); } catch (_) {} } }
  const keyOf = (q, x) => { const k = keyOf0(q, x); if (!k || desc.has(k) || !kal.size) return k; return kal.get(nz(k)) || k; };
  return { keyOf, checks: parseCheck(def.CHECKSQL), check: checker(def.CHECKSQL), desc, name: def.NAME, field: def.FIELD };
}
// clé DXCC d'un QSO (abréviation Swisslog), pour les autres modules (Table de relations croisées)
function makeDxKey(swlctry, lookupCty) {
  const codeToAbbr = new Map();
  if (swlctry.ok) for (const d of swlctry.list('')) { if (d.code !== null && d.code !== undefined && (!codeToAbbr.has(d.code) || d.deleted !== 'D')) codeToAbbr.set(d.code, d.abbr); }
  return (q) => { if (q._dx !== undefined) return q._dx; let k = null;
    if (q.dxcc && codeToAbbr.has(+q.dxcc)) k = codeToAbbr.get(+q.dxcc); else if (swlctry.ok) { const e = swlctry.lookup(q.call, q.qso_date); k = e && e.dxcc; } else { const e = lookupCty(q.call); k = e && e.pfx; }
    q._dx = k; return k; };
}
module.exports = { compute, parseCheck, checker, swlValue, makeDxKey, keyer, modeOf, subOf };
