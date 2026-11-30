#!/usr/bin/env node
// Import direct d'un carnet Swisslog 5 (converti de .mdb en SQLite avec mdbtools) vers ON6DP Log.
//
// Usage :
//   node tools/import-swisslog.js <carnet-swisslog.sqlite> [options]
// Options :
//   --carnet NOM      carnet de destination (défaut : ON6DP)
//   --ctry FICHIER    Swlctry.sqlite de Swisslog, pour les numéros DXCC ADIF
//   --data DOSSIER    dossier des données du logger (défaut : /opt/on6dp-log/data)
//   --remplace        vide le carnet de destination avant l'import (une copie de sécurité est faite)
//   --essai           lit et convertit tout, affiche 3 QSO, mais n'écrit rien
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { SCHEMA, FIELDS, parseCty, lookupIn } = require('../lib/common');

// ---------------------------------------------------------------- arguments
const args = process.argv.slice(2);
const opt = { carnet: 'ON6DP', data: '/opt/on6dp-log/data', ctry: null, remplace: false, essai: false, src: null };
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--carnet') opt.carnet = args[++i];
  else if (a === '--ctry') opt.ctry = args[++i];
  else if (a === '--data') opt.data = args[++i];
  else if (a === '--remplace') opt.remplace = true;
  else if (a === '--essai') opt.essai = true;
  else if (!a.startsWith('--')) opt.src = a;
  else { console.error('Option inconnue : ' + a); process.exit(2); }
}
if (!opt.src) { console.error('Usage : node tools/import-swisslog.js <on6dp.sqlite> [--carnet ON6DP] [--ctry Swlctry.sqlite] [--remplace] [--essai]'); process.exit(2); }
if (!/^[A-Za-z0-9_-]{1,40}$/.test(opt.carnet)) { console.error('Nom de carnet invalide : ' + opt.carnet); process.exit(2); }
const fmt = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const die = (m) => { console.error('ERREUR : ' + m); process.exit(1); };

// ---------------------------------------------------------------- source Swisslog
if (!fs.existsSync(opt.src)) die('fichier introuvable : ' + opt.src);
const src = new DatabaseSync(opt.src, { readOnly: true });
const tables = new Map(src.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => [r.name.toUpperCase(), r.name]));
const T = (n) => tables.get(n) || die(`table ${n} absente de ${opt.src} : est-ce bien un carnet Swisslog converti ?`);
const LOG = T('LOGBOOK'), PQTH = tables.get('PQTH'), BANDS = tables.get('BANDS'), MODES = tables.get('MODES'), MYQTH = tables.get('MYQTH');
const cols = (t) => new Set(src.prepare(`PRAGMA table_info([${t}])`).all().map((c) => c.name));
const logCols = cols(LOG);
for (const c of ['L_CALL', 'L_QSONR', 'L_DATE', 'L_TIME']) if (!logCols.has(c)) die(`colonne ${c} absente de LOGBOOK`);

const bands = new Map(BANDS ? src.prepare(`SELECT BANDID, BAND FROM [${BANDS}]`).all().map((r) => [r.BANDID, r.BAND]) : []);
const modes = new Map(MODES ? src.prepare(`SELECT MODEID, MODE FROM [${MODES}]`).all().map((r) => [r.MODEID, r.MODE]) : []);
const myqth = new Map(MYQTH ? src.prepare(`SELECT * FROM [${MYQTH}]`).all().map((r) => [r.MY_QTHID, r]) : []);
const firstMy = myqth.values().next().value || {};

// numéros DXCC ADIF depuis Swlctry (DXCC_ABBR -> DXCC_CODE)
const dxccCode = new Map();
if (opt.ctry) {
  if (!fs.existsSync(opt.ctry)) die('fichier introuvable : ' + opt.ctry);
  const c = new DatabaseSync(opt.ctry, { readOnly: true });
  try { for (const r of c.prepare('SELECT DXCC_ABBR, DXCC_CODE FROM DXCC_TAB').all()) if (r.DXCC_ABBR) dxccCode.set(String(r.DXCC_ABBR).toUpperCase(), +r.DXCC_CODE || null); }
  catch (e) { console.warn('Swlctry : table DXCC_TAB illisible (' + e.message + '), numéros DXCC ignorés'); }
  c.close();
}

// noms de pays depuis le cty.dat du logger
let cty = null;
const ctyFile = path.join(opt.data, 'cty.dat');
if (fs.existsSync(ctyFile)) { cty = parseCty(fs.readFileSync(ctyFile, 'latin1')); if (!cty.prefix.size) cty = null; }
const entByPfx = new Map(cty ? cty.entities.map((e) => [e.pfx.toUpperCase(), e]) : []);
if (!cty) console.warn('cty.dat absent : les noms de pays ne seront pas remplis (Fonctions › Rafraîchit… les complétera plus tard)');

// ---------------------------------------------------------------- conversion d'une ligne
const empty = (v) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
const s = (v) => (empty(v) ? null : String(v).trim());
const yes = (v) => v === 1 || v === '1' || v === true || v === -1 || v === '-1' || (typeof v === 'string' && /^(y|yes|true|oui)$/i.test(v.trim()));
const datePart = (v) => (empty(v) ? null : String(v).slice(0, 10));
const timePart = (v) => { if (empty(v)) return null; const m = String(v).match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/); return m ? `${m[1].padStart(2, '0')}:${m[2]}:${m[3] || '00'}` : null; };
const adifDate = (v) => { const d = datePart(v); return d && !d.startsWith('1899') && !d.startsWith('1900') ? d.replace(/-/g, '') : null; };
const rst = (str, num) => s(str) || (empty(num) || +num === 0 ? null : String(num));
const VIA = { BURO: 'B', BUREAU: 'B', DIRECT: 'D', ELECTRONIC: 'E', EQSL: 'E', LOTW: 'E', MANAGER: 'M' };
const UP = (v) => (empty(v) ? null : yes(v) ? 'Y' : String(v).trim() === '0' ? 'N' : String(v).trim());

// colonnes reprises dans les champs du logger (les autres partent dans « extra » sous app_swisslog_*)
const MAPPED = new Set(['L_CALL', 'L_QSONR', 'L_QSL_MGR', 'L_DATE', 'L_TIME', 'L_DURATION', 'L_OPERATOR', 'L_RSTS', 'L_RSTSNR', 'L_RSTR', 'L_RSTRNR',
  'L_BANDID', 'L_QRG', 'L_MODEID', 'L_QSL_RECEIVED', 'L_QSL_SEND', 'L_QSL_ACTION', 'L_NOTE', 'L_SAT_MODE', 'L_SAT_NAME', 'L_Incomplete',
  'L_QSL_Send_date', 'L_QSL_RECEIVED_date', 'L_LOTW_Status', 'L_LOTW_Send_date', 'L_LOTW_RECEIVED', 'L_LOTW_RECEIVED_date', 'L_LOTW_SENT',
  'L_eQSL_Status', 'L_eQSL_Send_date', 'L_eQSL_RECEIVED', 'L_eQSL_RECEIVED_date', 'L_eQSL_SENT', 'L_MyQTHID', 'L_RSTSSTR', 'L_RSTRSTR', 'L_SFI',
  'L_CLUBLOG_QSO_UPLOAD_DATE', 'L_CLUBLOG_QSO_UPLOAD_STATUS', 'L_HRDLOG_QSO_UPLOAD_DATE', 'L_HRDLOG_QSO_UPLOAD_STATUS',
  'L_QRZCOM_QSO_UPLOAD_DATE', 'L_QRZCOM_QSO_UPLOAD_STATUS', 'L_HAMQTH_QSO_UPLOAD_DATE', 'L_HAMQTH_QSO_UPLOAD_STATUS',
  'L_HAMLOG_QSO_UPLOAD_DATE', 'L_HAMLOG_QSO_UPLOAD_STATUS',
  // identifiants internes et valeurs recalculées
  'L_CALLID', 'L_QTHID', 'L_DISTANZ', 'L_AZIMUTH',
  'P_QTHID', 'P_CALLID', 'P_REGION', 'P_QTHNAME', 'P_CONTINENT', 'P_DXCC', 'P_WAZ', 'P_ITU', 'P_TIMEDIFF', 'P_LATITUDE', 'P_LONGITUDE',
  'P_QTHLOCATOR', 'P_SUB_REGION', 'P_IOTA', 'P_QTH']);

function convert(r) {
  const call = s(r.L_CALL); if (!call) return null;
  const date = datePart(r.L_DATE); if (!date) return null;
  const t0 = timePart(r.L_TIME);
  // Swisslog range l'heure de FIN dans L_DURATION (00:00:00 = pas d'heure de fin)
  const tEnd = timePart(r.L_DURATION);
  const my = myqth.get(r.L_MyQTHID) || firstMy;
  const pfx = s(r.P_DXCC) ? String(r.P_DXCC).toUpperCase() : null;
  const ent = (pfx && entByPfx.get(pfx)) || lookupIn(cty, call);
  // mode prop. / satellite : Swisslog garde la valeur par défaut de la fiche, même en HF ; on ne la garde qu'au-dessus de 144 MHz
  const qrg = empty(r.L_QRG) ? 0 : +r.L_QRG;
  const vhf = qrg >= 144000 || ['2m', '70cm', '23cm', '13cm', '9cm', '6cm', '3cm'].includes(String(bands.get(r.L_BANDID) || '').toLowerCase());
  const satRaw = s(r.L_SAT_NAME), propRaw = s(r.L_SAT_MODE);
  const sat = vhf ? satRaw : null;
  const prop = vhf ? (propRaw || (satRaw ? 'SAT' : null)) : (propRaw && propRaw.toUpperCase() !== 'SAT' ? propRaw : null);
  const pw = String(r.L_NOTE || '').match(/TX\s*Power\s*:?\s*(\d+(?:[.,]\d+)?)/i);
  const lotwSent = yes(r.L_LOTW_SENT) || /upload|sent|accept|confirm/i.test(r.L_LOTW_Status || '');
  const eqslSent = yes(r.L_eQSL_SENT) || /upload|sent|accept|confirm/i.test(r.L_eQSL_Status || '');
  const x = {
    stx: !empty(r.L_RSTSNR) && +r.L_RSTSNR > 0 ? String(r.L_RSTSNR) : null,
    srx: !empty(r.L_RSTRNR) && +r.L_RSTRNR > 0 ? String(r.L_RSTRNR) : null,
    state: s(r.P_REGION), cnty: s(r.P_SUB_REGION), tx_pwr: pw ? pw[1].replace(',', '.') : null,
    app_swisslog_l_sat_mode: propRaw, app_swisslog_l_sat_name: satRaw, sfi: !empty(r.L_SFI) && +r.L_SFI > 0 ? String(r.L_SFI) : null,
    qsl_sent_via: s(r.L_QSL_ACTION) ? VIA[String(r.L_QSL_ACTION).trim().toUpperCase()] || null : null,
    qslsdate: adifDate(r.L_QSL_Send_date), qslrdate: adifDate(r.L_QSL_RECEIVED_date),
    lotw_qslsdate: adifDate(r.L_LOTW_Send_date), lotw_qslrdate: adifDate(r.L_LOTW_RECEIVED_date),
    eqsl_qslsdate: adifDate(r.L_eQSL_Send_date), eqsl_qslrdate: adifDate(r.L_eQSL_RECEIVED_date),
    clublog_qso_upload_date: adifDate(r.L_CLUBLOG_QSO_UPLOAD_DATE), clublog_qso_upload_status: UP(r.L_CLUBLOG_QSO_UPLOAD_STATUS),
    hrdlog_qso_upload_date: adifDate(r.L_HRDLOG_QSO_UPLOAD_DATE), hrdlog_qso_upload_status: UP(r.L_HRDLOG_QSO_UPLOAD_STATUS),
    qrzcom_qso_upload_date: adifDate(r.L_QRZCOM_QSO_UPLOAD_DATE), qrzcom_qso_upload_status: UP(r.L_QRZCOM_QSO_UPLOAD_STATUS),
    hamqth_qso_upload_date: adifDate(r.L_HAMQTH_QSO_UPLOAD_DATE), hamqth_qso_upload_status: UP(r.L_HAMQTH_QSO_UPLOAD_STATUS),
    hamlogeu_qso_upload_date: adifDate(r.L_HAMLOG_QSO_UPLOAD_DATE), hamlogeu_qso_upload_status: UP(r.L_HAMLOG_QSO_UPLOAD_STATUS),
    app_on6dplog_incomplete: yes(r.L_Incomplete) ? 'Y' : null,
    app_swisslog_qsl_action: s(r.L_QSL_ACTION),
  };
  // toutes les autres colonnes non vides sont gardées telles quelles
  for (const [k, v] of Object.entries(r)) {
    if (MAPPED.has(k) || empty(v)) continue;
    if ((typeof v === 'number' || /^-?\d+(\.\d+)?$/.test(String(v))) && +v === 0) continue;
    x['app_swisslog_' + k.toLowerCase()] = String(v).trim();
  }
  for (const k of Object.keys(x)) if (x[k] === null || x[k] === undefined) delete x[k];
  return {
    id: +r.L_QSONR,
    qso_date: date, time_on: t0, time_off: tEnd && tEnd !== '00:00:00' ? tEnd : null,
    call: call.toUpperCase(), band: bands.get(r.L_BANDID) || null, freq: empty(r.L_QRG) || +r.L_QRG === 0 ? null : +r.L_QRG,
    mode: modes.has(r.L_MODEID) ? String(modes.get(r.L_MODEID)).toUpperCase() : null,
    rst_sent: rst(r.L_RSTSSTR, r.L_RSTS), rst_rcvd: rst(r.L_RSTRSTR, r.L_RSTR),
    name: s(r.L_OPERATOR), qth: s(r.P_QTH), gridsquare: s(r.P_QTHLOCATOR) ? String(r.P_QTHLOCATOR).trim().toUpperCase() : null,
    prop_mode: prop ? String(prop).toUpperCase() : null, sat_name: sat,
    cont: s(r.P_CONTINENT) || (ent ? ent.cont : null), dxcc: pfx ? dxccCode.get(pfx) || null : null,
    country: ent ? ent.country : null,
    cqz: !empty(r.P_WAZ) && +r.P_WAZ > 0 ? +r.P_WAZ : ent ? ent.cqz : null,
    ituz: !empty(r.P_ITU) && +r.P_ITU > 0 ? +r.P_ITU : ent ? ent.ituz : null,
    iota: s(r.P_IOTA), wwff: null,
    qsl_sent: yes(r.L_QSL_SEND) ? 'Y' : 'N', qsl_rcvd: yes(r.L_QSL_RECEIVED) ? 'Y' : 'N',
    lotw_sent: lotwSent ? 'Y' : 'N', lotw_rcvd: yes(r.L_LOTW_RECEIVED) ? 'Y' : 'N', lotw_status: s(r.L_LOTW_Status),
    eqsl_sent: eqslSent ? 'Y' : 'N', eqsl_rcvd: yes(r.L_eQSL_RECEIVED) ? 'Y' : 'N', eqsl_status: s(r.L_eQSL_Status),
    qsl_via: s(r.L_QSL_MGR), comment: s(r.L_NOTE),
    station_callsign: s(my.MY_CALL) ? String(my.MY_CALL).toUpperCase() : null, my_grid: s(my.MY_QTHLOCATOR),
    extra: Object.keys(x).length ? JSON.stringify(x) : null,
  };
}

// ---------------------------------------------------------------- lecture
const t0 = Date.now();
const total = src.prepare(`SELECT COUNT(*) n FROM [${LOG}]`).get().n;
console.log(`Carnet Swisslog : ${opt.src} — ${fmt(total)} QSO dans LOGBOOK, ${bands.size} bandes, ${modes.size} modes, ${myqth.size} QTH station${dxccCode.size ? `, ${dxccCode.size} numéros DXCC` : ''}`);
// les tables converties par mdbtools n'ont pas d'index : les QTH sont chargés en mémoire plutôt que joints
const pqth = new Map();
if (PQTH) for (const p of src.prepare(`SELECT * FROM [${PQTH}]`).iterate()) pqth.set(p.P_QTHID, p);
console.log(`${fmt(pqth.size)} QTH de correspondants chargés`);
const sql = `SELECT * FROM [${LOG}]`;
const rowsOf = function* () { for (const l of src.prepare(sql).iterate()) yield Object.assign({}, pqth.get(l.L_QTHID) || {}, l); };

if (opt.essai) {
  let n = 0, bad = 0, last = null; const sample = [];
  for (const r of rowsOf()) { const q = convert(r); if (!q) { bad++; continue; } n++; if (sample.length < 3) sample.push(q); last = q; if (n % 20000 === 0 && process.stdout.isTTY) process.stdout.write(`  ${fmt(n)} QSO…\r`); }
  console.log(`Essai : ${n} QSO convertis, ${bad} lignes ignorées (sans indicatif ou sans date). Exemples :`);
  for (const q of sample.concat(last ? [last] : [])) console.log(JSON.stringify(q, null, 1));
  process.exit(0);
}

// ---------------------------------------------------------------- écriture
fs.mkdirSync(opt.data, { recursive: true });
const dst = path.join(opt.data, opt.carnet + '.db');
const db = new DatabaseSync(dst);
db.exec(SCHEMA);
// station du carnet = QTH station Swisslog (MYQTH)
const meta = db.prepare('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v');
if (s(firstMy.MY_CALL)) meta.run('station_call', String(firstMy.MY_CALL).trim().toUpperCase());
if (s(firstMy.MY_QTHLOCATOR)) meta.run('station_grid', String(firstMy.MY_QTHLOCATOR).trim().toUpperCase());
const before = db.prepare('SELECT COUNT(*) n FROM qso').get().n;
if (before > 0 && !opt.remplace) die(`le carnet ${opt.carnet} contient déjà ${before} QSO. Relancez avec --remplace pour le vider (copie de sécurité automatique), ou choisissez un autre --carnet.`);
if (before > 0) {
  const bak = path.join(opt.data, `${opt.carnet}.db.avant-import-${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '')}`);
  db.exec(`VACUUM INTO '${bak.replace(/'/g, "''")}'`);
  console.log(`Copie de sécurité de l'ancien carnet (${before} QSO) : ${bak}`);
  db.exec('DELETE FROM qso');
}
const ins = db.prepare(`INSERT INTO qso (id, ${FIELDS.join(',')}) VALUES (:id, ${FIELDS.map((f) => ':' + f).join(',')})`);
let n = 0, bad = 0, dup = 0;
db.exec('BEGIN');
try {
  for (const r of rowsOf()) {
    const q = convert(r);
    if (!q) { bad++; continue; }
    const o = { id: q.id }; for (const f of FIELDS) o[f] = q[f] ?? null;
    try { ins.run(o); n++; } catch (e) { if (/UNIQUE|PRIMARY/.test(e.message)) { o.id = null; ins.run(o); dup++; n++; } else throw e; }
    if (n % 20000 === 0 && process.stdout.isTTY) process.stdout.write(`  ${fmt(n)} QSO…\r`);
  }
  db.exec('COMMIT');
} catch (e) { db.exec('ROLLBACK'); die(e.message); }
db.exec('ANALYZE');
const after = db.prepare('SELECT COUNT(*) n, MAX(id) m, COUNT(DISTINCT call) c, COUNT(country) k FROM qso').get();
db.close();
console.log(`Import terminé en ${((Date.now() - t0) / 1000).toFixed(1)} s : ${fmt(n)} QSO importés dans le carnet ${opt.carnet}` +
  `${bad ? `, ${bad} lignes ignorées (sans indicatif ou date)` : ''}${dup ? `, ${dup} numéros en double renumérotés` : ''}.`);
console.log(`Carnet ${opt.carnet} : ${fmt(after.n)} QSO, ${fmt(after.c)} indicatifs, dernier N° record ${after.m}, pays connus pour ${fmt(after.k)} QSO.`);
console.log(`Fichier : ${dst}`);
