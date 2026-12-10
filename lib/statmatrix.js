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
  if ((m = k.match(/^P_DIPL_(\d+)$/)) || (m = k.match(/^DIPL_(\d+)$/))) return x['app_swisslog_p_dipl_' + m[1]];
  if ((m = k.match(/^C_SP(\d+)$/)) || (m = k.match(/^SP(\d+)$/))) return x['app_swisslog_c_sp' + m[1]] ?? (swlValue.cb && (swlValue.cb.get(q.call) || {})['c_sp' + m[1]]);
  const map = { P_IOTA: q.iota, IOTA: q.iota, P_WAZ: q.cqz, WAZ: q.cqz, P_ITU: q.ituz, ITU: q.ituz, P_CONTINENT: q.cont, CONTINENT: q.cont, P_REGION: x.state, REGION: x.state, P_SUB_REGION: x.cnty,
    P_WAE: x.app_swisslog_p_wae, WAE: x.app_swisslog_p_wae, P_WPX: x.pfx, WPX: x.pfx, CALL: q.call, L_CALL: q.call, P_QTHLOCATOR: q.gridsquare, QTHLOCATOR: q.gridsquare, LOCATOR: q.gridsquare, WWFF: q.wwff };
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
  let keyOf, checks = [];
  if (!stat || /^DXCC$/i.test(stat)) {
    if (swlctry.ok) for (const d of swlctry.list('')) if (deleted || d.deleted !== 'D') rows.set(d.abbr, { key: d.abbr, desc: d.name || '', deleted: d.deleted === 'D' });
    keyOf = (q) => dxKey(q);
  } else {
    const f = statdb.findDef(sdb, stat); if (!f) throw new Error('statistique inconnue : ' + stat);
    def = f.def;
    const ks = +def.KEYSTART || 0, kl = +def.KEYLENGTH || 0;
    keyOf = (q, x) => { let v = swlValue(q, x, def.FIELD, dxKey); if (v === null || v === undefined || String(v).trim() === '') return null; v = String(v).trim().toUpperCase(); if (ks > 0 || kl > 0) v = v.substr(Math.max(0, ks - 1), kl || undefined); return v; };
    checks = parseCheck(def.CHECKSQL);
    const t = def.DESCTABLE && statdb.realName(sdb, def.DESCTABLE);
    if (t) {
      const cs = statdb.columns(sdb, t), up = (n) => cs.find((c) => c.toUpperCase() === String(n || '').toUpperCase());
      const kc = up(def.DESCKEY) || cs[0], dc = up(def.DESCFIELD) || cs[1] || cs[0], delc = cs.find((c) => /^deleted$/i.test(c));
      for (const r of sdb.prepare(`SELECT * FROM "${t.replace(/"/g, '""')}"`).iterate()) {
        const k = String(r[kc] ?? '').trim().toUpperCase(); if (!k) continue;
        const del = delc ? /^(1|-1|y|d|true)$/i.test(String(r[delc] ?? '')) : false; if (del && !deleted) continue;
        if (!rows.has(k)) rows.set(k, { key: k, desc: String(r[dc] ?? ''), deleted: del });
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
  for (const q of db.prepare('SELECT id, call, qso_date, band, mode, qsl_rcvd, lotw_rcvd, eqsl_rcvd, cqz, ituz, iota, cont, gridsquare, wwff, dxcc, country, extra FROM qso').iterate()) {
    let x = {}; if (q.extra) { try { x = JSON.parse(q.extra); } catch (_) {} }
    const band = String(q.band || '').toLowerCase(), md = modeOf(q), sm = subOf(q, x);
    const idx = [...(colIdx.get(band + '|' + md) || []), ...(sm && sm !== md ? colIdx.get(band + '|' + sm) || [] : []), ...(colIdx.get(band + '|*') || [])];
    if (!idx.length) continue;
    if (checks.length && !checks.every((c) => { const v = String(swlValue(q, x, c.field, dxKey) ?? '').toUpperCase(); return c.neg ? !c.vals.includes(v) : c.vals.includes(v); })) continue;
    const k = keyOf(q, x); if (!k || (only && k !== only)) continue;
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
  const def = f.def, ks = +def.KEYSTART || 0, kl = +def.KEYLENGTH || 0;
  const keyOf = (q, x) => { let v = swlValue(q, x, def.FIELD, dxKey); if (v === null || v === undefined || String(v).trim() === '') return null; v = String(v).trim().toUpperCase(); if (ks > 0 || kl > 0) v = v.substr(Math.max(0, ks - 1), kl || undefined); return v; };
  const t = def.DESCTABLE && statdb.realName(sdb, def.DESCTABLE);
  if (t) { const cs = statdb.columns(sdb, t), up = (n) => cs.find((c) => c.toUpperCase() === String(n || '').toUpperCase()), kc = up(def.DESCKEY) || cs[0], dc = up(def.DESCFIELD) || cs[1] || cs[0];
    for (const r of sdb.prepare(`SELECT * FROM "${t.replace(/"/g, '""')}"`).iterate()) { const k = String(r[kc] ?? '').trim().toUpperCase(); if (k && !desc.has(k)) desc.set(k, String(r[dc] ?? '')); } }
  swlValue.cb = null;
  if (db && def && /^(C_)?SP\d+$/i.test(String(def.FIELD || '').replace(/^.*\./, ''))) { swlValue.cb = new Map(); for (const r of db.prepare('SELECT call, extra FROM callbook WHERE extra IS NOT NULL').iterate()) { try { swlValue.cb.set(r.call, JSON.parse(r.extra)); } catch (_) {} } }
  return { keyOf, checks: parseCheck(def.CHECKSQL), desc, name: def.NAME, field: def.FIELD };
}
// clé DXCC d'un QSO (abréviation Swisslog), pour les autres modules (Table de relations croisées)
function makeDxKey(swlctry, lookupCty) {
  const codeToAbbr = new Map();
  if (swlctry.ok) for (const d of swlctry.list('')) { if (d.code !== null && d.code !== undefined && (!codeToAbbr.has(d.code) || d.deleted !== 'D')) codeToAbbr.set(d.code, d.abbr); }
  return (q) => { if (q._dx !== undefined) return q._dx; let k = null;
    if (q.dxcc && codeToAbbr.has(+q.dxcc)) k = codeToAbbr.get(+q.dxcc); else if (swlctry.ok) { const e = swlctry.lookup(q.call, q.qso_date); k = e && e.dxcc; } else { const e = lookupCty(q.call); k = e && e.pfx; }
    q._dx = k; return k; };
}
module.exports = { compute, parseCheck, swlValue, makeDxKey, keyer, modeOf, subOf };
