// Affiche › Table de relations croisées (Ctrl+K) : définitions .PVT de Swisslog
//   FieldCount / Field1..n = champs des lignes, PivotField = champ des colonnes, CalcField + CalcFunction = valeur des cases,
//   SumCount / SumFieldN = « champ,fonction » (colonnes de totaux), Statistic / StatisticField, BandList = Band-ID de Swisslog
'use strict';
const { swlValue, makeDxKey } = require('./statmatrix');

// fonctions de calcul (CalcFunction) : 0 nombre, 1 premier, 2 dernier, 3 nombre de « oui » (QSL…) / maximum, 4 minimum, 5 somme, 6 nombre de valeurs différentes
const FUNCS = ['Nombre', 'Premier', 'Dernier', 'Nombre de « oui »', 'Minimum', 'Somme', 'Valeurs différentes'];
const FIELDS = [['BAND', 'Bande'], ['MODE', 'Mode'], ['DXCC', 'DXCC'], ['CALL', 'Indicatif'], ['L_DATE', 'Date'], ['YEAR', 'Année'], ['MONTH', 'Mois (AAAA-MM)'], ['CONTINENT', 'Continent'],
  ['COUNTRY', 'Pays'], ['IOTA', 'IOTA'], ['QTHLOCATOR', 'QTH-Locator'], ['WAZ', 'Zone WAZ'], ['ITU', 'Zone ITU'], ['WPX', 'Préfixe WPX'], ['QSLR', 'QSL reçue'], ['QSLS', 'QSL envoyée'], ['LOTWR', 'LoTW reçu'],
  ['EQSLR', 'eQSL reçue'], ['QSONR', 'N° de QSO'], ['NAME', 'Opérateur'], ['QTH', 'QTH'], ['STATION', 'Indicatif de la station'], ['SAT_NAME', 'Satellite'], ['PROP_MODE', 'Mode de propagation']];
const FLAG = new Set(['QSLR', 'QSLS', 'LOTWR', 'EQSLR']);
const norm = (n) => String(n || '').replace(/^.*\./, '').trim().toUpperCase().replace(/^L_(?=CALL|QSONR|BAND|MODE)/, '').replace(/^P_(?=CONTINENT|IOTA|WAZ|ITU|QTHLOCATOR|DXCC|WPX)/, '');

function parsePvt(txt) {
  const kv = {}; for (const l of String(txt).split(/\r?\n/)) { const i = l.indexOf('='); if (i > 0) kv[l.slice(0, i).trim()] = l.slice(i + 1).trim(); }
  const fields = []; for (let i = 1; i <= (+kv.FieldCount || 0); i++) if (kv['Field' + i]) fields.push(kv['Field' + i]);
  const sums = []; for (let i = 1; i <= (+kv.SumCount || 0); i++) if (kv['SumField' + i]) { const [f, fn] = kv['SumField' + i].split(','); sums.push([f.trim(), +fn || 0]); }
  return { fields: [...new Set(fields)], pivot: kv.PivotField || '', calc: kv.CalcField || '', func: +kv.CalcFunction || 0, sums, statistic: kv.Statistic || '', statField: kv.StatisticField || '',
    bandList: (kv.BandList || '').split(',').map((x) => x.trim()).filter(Boolean).map(Number), sel: (() => { try { return kv.SwlWebSelection ? JSON.parse(kv.SwlWebSelection) : null; } catch (_) { return null; } })() };
}
function writePvt(d) {
  const L = [`FieldCount=${d.fields.length}`, ...d.fields.map((f, i) => `Field${i + 1}=${f}`), `PivotField=${d.pivot}`, `CalcField=${d.calc}`, `CalcFunction=${+d.func || 0}`, `SumCount=${d.sums.length}`,
    ...d.sums.map(([f, fn], i) => `SumField${i + 1}=${f},${+fn || 0}`)];
  if (d.bandList && d.bandList.length) L.push('BandList=' + d.bandList.join(','));
  if (d.statistic) L.push('Statistic=' + d.statistic, 'StatisticField=' + (d.statField || d.statistic));
  if (d.sel && Object.keys(d.sel).length) L.push('SwlWebSelection=' + JSON.stringify(d.sel));
  return L.join('\r\n') + '\r\n';
}

function run({ db, swlctry, lookupCty, cfg, def, where }) {
  const dxKey = makeDxKey(swlctry, lookupCty), stat = norm(def.statistic), sf = norm(def.statField);
  const val = (q, x, name) => {
    const k = norm(name);
    if (k === 'BAND') return q.band; if (k === 'MODE') return q.mode; if (k === 'DXCC') return dxKey(q);
    if (k === 'L_DATE' || k === 'DATE' || k === 'QSODATE') return q.qso_date; if (k === 'YEAR') return String(q.qso_date || '').slice(0, 4); if (k === 'MONTH') return String(q.qso_date || '').slice(0, 7);
    if (k === 'QSLR' || k === 'QSL_RECEIVED' || k === 'L_QSL_RECEIVED') return q.qsl_rcvd === 'Y' ? 'Y' : 'N'; if (k === 'QSLS' || k === 'QSL_SEND' || k === 'L_QSL_SEND') return q.qsl_sent === 'Y' ? 'Y' : 'N';
    if (k === 'LOTWR' || k === 'LOTW_RECEIVED') return q.lotw_rcvd === 'Y' ? 'Y' : 'N'; if (k === 'EQSLR' || k === 'EQSL_RECEIVED') return q.eqsl_rcvd === 'Y' ? 'Y' : 'N';
    if (k === 'QSONR') return q.id; if (k === 'COUNTRY') return q.country; if (k === 'NAME' || k === 'OPERATOR') return q.name; if (k === 'QTH') return q.qth; if (k === 'STATION') return q.station_callsign;
    if (k === 'SAT_NAME') return q.sat_name; if (k === 'PROP_MODE' || k === 'SAT_MODE') return q.prop_mode;
    if (k === 'QTHLOCATOR' && (stat === 'GRIDSQUARE' || sf === 'QTHLOCATOR')) return String(q.gridsquare || '').slice(0, 4).toUpperCase() || null;
    return swlValue(q, x, k, dxKey);
  };
  // colonnes limitées aux bandes de BandList (Band-ID Swisslog)
  const bandIds = new Map(cfg.bands.filter((b) => b[3] !== undefined && b[3] !== null).map((b) => [+b[3], b[0]]));
  const onlyBands = def.bandList && def.bandList.length ? new Set(def.bandList.map((i) => bandIds.get(+i)).filter(Boolean)) : null;
  const pv = norm(def.pivot), fn = +def.func || 0, sums = def.sums || [];
  const rows = new Map(), colSet = new Map(); let n = 0;
  const agg = (st, v, f, q) => {
    if (f === 0) st.v = (st.v || 0) + 1;
    else if (f === 1) { const t = (q.qso_date || '') + (q.time_on || ''); if (st.t === undefined || t < st.t) { st.t = t; st.v = v; } }
    else if (f === 2) { const t = (q.qso_date || '') + (q.time_on || ''); if (st.t === undefined || t > st.t) { st.t = t; st.v = v; } }
    else if (f === 3) st.v = (st.v || 0) + (v === 'Y' || v === true ? 1 : 0);
    else if (f === 4) { if (v !== null && v !== undefined && v !== '' && (st.v === undefined || v < st.v)) st.v = v; }
    else if (f === 5) st.v = (st.v || 0) + (+v || 0);
    else if (f === 6) { (st.s ||= new Set()).add(v); st.v = st.s.size; }
  };
  // sélection des QSO (assistant : dates, QSL / LoTW / eQSL reçue ou envoyée, Mon QTH, Action QSL, modes, bandes)
  for (const q of db.prepare('SELECT * FROM qso ' + (where ? where.W : '')).iterate(where ? where.a : {})) {
    if (onlyBands && !onlyBands.has(q.band)) continue;
    let x = {}; if (q.extra) { try { x = JSON.parse(q.extra); } catch (_) {} }
    const keys = def.fields.map((f) => val(q, x, f)); if (keys.some((k) => k === null || k === undefined || k === '')) continue;
    const c = pv ? val(q, x, pv) : '(tout)'; if (c === null || c === undefined || c === '') continue;
    const rk = keys.join('\u0001'); let r = rows.get(rk); if (!r) { r = { keys, cells: new Map(), sums: sums.map(() => ({})) }; rows.set(rk, r); }
    if (!colSet.has(c)) { colSet.set(c, 1); if (colSet.size > 400) throw new Error(`Trop de colonnes (plus de 400 valeurs pour « ${def.pivot} ») : choisissez un autre champ de colonnes`); }
    let st = r.cells.get(c); if (!st) { st = {}; r.cells.set(c, st); } agg(st, val(q, x, def.calc), fn, q);
    sums.forEach(([f, sfn], i) => agg(r.sums[i], val(q, x, f), +sfn || 0, q));
    n++;
  }
  // ordre des colonnes : bandes dans l'ordre du plan de bandes, sinon alphabétique
  let cols = [...colSet.keys()];
  const bo = cfg.bands.map((b) => b[0]); if (pv === 'BAND') cols.sort((a, b) => (bo.indexOf(a) + 1 || 999) - (bo.indexOf(b) + 1 || 999)); else cols.sort((a, b) => String(a).localeCompare(String(b), 'fr', { numeric: true }));
  const out = [...rows.values()].sort((a, b) => { for (let i = 0; i < a.keys.length; i++) { const c = String(a.keys[i]).localeCompare(String(b.keys[i]), 'fr', { numeric: true }); if (c) return c; } return 0; })
    .map((r) => ({ keys: r.keys, cells: cols.map((c) => (r.cells.has(c) ? r.cells.get(c).v : null)), sums: r.sums.map((s) => (s.v === undefined ? null : s.v)) }));
  // description des entités DXCC
  let desc = null; if (def.fields.some((f) => norm(f) === 'DXCC') && swlctry.ok) { desc = {}; for (const d of swlctry.list('')) desc[d.abbr] = d.name; }
  return { cols, rows: out, qsos: n, desc, sumHeads: sums.map(([f, s]) => `${f} (${FUNCS[+s] || s})`) };
}
module.exports = { parsePvt, writePvt, run, FUNCS, FIELDS };
