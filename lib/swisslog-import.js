// Import d'un carnet Swisslog 5 (converti de .mdb en SQLite) vers un carnet ON6DP Log.
// Utilisé par tools/import-swisslog.js (ligne de commande) et par le serveur (Fichier › Importation QSO's › BD SWISSLOG).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { SCHEMA, FIELDS, parseCty, lookupIn } = require('./common');

const fmt = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');


// opt : { src, ctry, dxccMap, cty, data, carnet, remplace, mode: 'replace'|'add', essai }
function importSwisslog(opt, { log = () => {}, progress = () => {} } = {}) {
  const fail = (m) => { throw new Error(m); };
  // ---------------------------------------------------------------- source Swisslog
  if (!fs.existsSync(opt.src)) fail('fichier introuvable : ' + opt.src);
  const src = new DatabaseSync(opt.src, { readOnly: true });
  const tables = new Map(src.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => [r.name.toUpperCase(), r.name]));
  const T = (n) => tables.get(n) || fail(`table ${n} absente de ${opt.src} : est-ce bien un carnet Swisslog converti ?`);
  const LOG = T('LOGBOOK'), PQTH = tables.get('PQTH'), BANDS = tables.get('BANDS'), MODES = tables.get('MODES'), MYQTH = tables.get('MYQTH');
  const cols = (t) => new Set(src.prepare(`PRAGMA table_info([${t}])`).all().map((c) => c.name));
  const logCols = cols(LOG);
  for (const c of ['L_CALL', 'L_QSONR', 'L_DATE', 'L_TIME']) if (!logCols.has(c)) fail(`colonne ${c} absente de LOGBOOK`);

  const bands = new Map(BANDS ? src.prepare(`SELECT BANDID, BAND FROM [${BANDS}]`).all().map((r) => [r.BANDID, r.BAND]) : []);
  const modes = new Map(MODES ? src.prepare(`SELECT MODEID, MODE FROM [${MODES}]`).all().map((r) => [r.MODEID, r.MODE]) : []);
  const myqth = new Map(MYQTH ? src.prepare(`SELECT * FROM [${MYQTH}]`).all().map((r) => [r.MY_QTHID, r]) : []);
  const firstMy = myqth.values().next().value || {};

  // numéros DXCC ADIF depuis Swlctry (DXCC_ABBR -> DXCC_CODE)
  const dxccCode = new Map(opt.dxccMap || []);
  if (opt.ctry) {
    if (!fs.existsSync(opt.ctry)) fail('fichier introuvable : ' + opt.ctry);
    const c = new DatabaseSync(opt.ctry, { readOnly: true });
    try { for (const r of c.prepare('SELECT DXCC_ABBR, DXCC_CODE FROM DXCC_TAB').all()) if (r.DXCC_ABBR) dxccCode.set(String(r.DXCC_ABBR).toUpperCase(), +r.DXCC_CODE || null); }
    catch (e) { log('Swlctry : table DXCC_TAB illisible (' + e.message + '), numéros DXCC ignorés'); }
    c.close();
  }

  // noms de pays depuis le cty.dat du logger
  let cty = opt.cty || null;
  const ctyFile = path.join(opt.data, 'cty.dat');
  if (!cty && fs.existsSync(ctyFile)) { cty = parseCty(fs.readFileSync(ctyFile, 'latin1')); if (!cty.prefix.size) cty = null; }
  const entByPfx = new Map(cty ? cty.entities.map((e) => [e.pfx.toUpperCase(), e]) : []);
  if (!cty) log('cty.dat absent : les noms de pays ne seront pas remplis (Fonctions › Rafraîchit… les complétera plus tard)');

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
    // envoyé : case cochée, statut parlant, ou date d'envoi remplie (Swisslog la met après un envoi réussi)
    const SENT = /upload|sent|send|envoy|accept|confirm|signed|success|ok\b/i;
    const said = (v) => SENT.test(v || '') && !/\bnot\b|\bnon\b|\bpas\b|fail|err|reject|refus/i.test(v || '');
    const lotwSent = yes(r.L_LOTW_SENT) || said(r.L_LOTW_Status) || !!adifDate(r.L_LOTW_Send_date);
    const eqslSent = yes(r.L_eQSL_SENT) || said(r.L_eQSL_Status) || !!adifDate(r.L_eQSL_Send_date);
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
    if (opt.markExtra) Object.assign(x, opt.markExtra); // ex. QSO venus du PC (synchronisation) : pas renvoyés au PC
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
  log(`Carnet Swisslog : ${opt.src} — ${fmt(total)} QSO dans LOGBOOK, ${bands.size} bandes, ${modes.size} modes, ${myqth.size} QTH station${dxccCode.size ? `, ${dxccCode.size} numéros DXCC` : ''}`);
  // les tables converties par mdbtools n'ont pas d'index : les QTH sont chargés en mémoire plutôt que joints
  const pqth = new Map();
  if (PQTH) for (const p of src.prepare(`SELECT * FROM [${PQTH}]`).iterate()) pqth.set(p.P_QTHID, p);
  log(`${fmt(pqth.size)} QTH de correspondants chargés`);
  const sql = `SELECT * FROM [${LOG}]`;
  // filtre de sélection (fenêtre BD SWISSLOG) : période, bandes, modes, QTH station
  const F = opt.filter || {};
  const fBands = F.bands && F.bands.length ? new Set(F.bands.map((b) => String(b).toLowerCase())) : null;
  const fModes = F.modes && F.modes.length ? new Set(F.modes.map((m) => String(m).toUpperCase())) : null;
  const fMy = F.myqth && F.myqth.length ? new Set(F.myqth.map(String)) : null;
  const keep = (l) => {
    if (F.from || F.to) { const dt = (datePart(l.L_DATE) || '') + ' ' + (timePart(l.L_TIME) || '00:00:00'); if (F.from && dt < F.from) return false; if (F.to && dt > F.to) return false; }
    if (fBands && !fBands.has(String(bands.get(l.L_BANDID) || '').toLowerCase())) return false;
    if (fModes && !fModes.has(String(modes.get(l.L_MODEID) || '').toUpperCase())) return false;
    if (fMy && !fMy.has(String(l.L_MyQTHID))) return false;
    return true;
  };
  // noms de colonnes ramenés à l'écriture attendue (Access ne tient pas compte des majuscules : L_LoTW_Sent = L_LOTW_SENT)
  const CANON = new Map([...MAPPED].map((k) => [k.toLowerCase(), k]));
  const canon = (o) => { for (const k of Object.keys(o)) { const c = CANON.get(k.toLowerCase()); if (c && c !== k && o[c] === undefined) o[c] = o[k]; } return o; };
  const rowsOf = function* () { for (const l of src.prepare(sql).iterate()) if (keep(l)) yield canon(Object.assign({}, pqth.get(l.L_QTHID) || {}, l)); };
  const why = (r) => (!s(r.L_CALL) ? 'sans indicatif' : !datePart(r.L_DATE) ? 'sans date' : 'ligne illisible');
  const errOf = (r) => ({ nr: r.L_QSONR, call: s(r.L_CALL) || '', date: datePart(r.L_DATE) || '', time: timePart(r.L_TIME) || '', reason: why(r) });

  // ---------------------------------------------------------------- informations sur la source (bandes, modes, QTH, période)
  if (opt.info) {
    const cnt = (col) => new Map(src.prepare(`SELECT ${col} k, COUNT(*) n FROM [${LOG}] GROUP BY ${col}`).all().map((r) => [String(r.k), r.n]));
    const bc = cnt('L_BANDID'), mc = cnt('L_MODEID'), qc = logCols.has('L_MyQTHID') ? cnt('L_MyQTHID') : new Map();
    const range = src.prepare(`SELECT MIN(L_DATE) a, MAX(L_DATE) b FROM [${LOG}]`).get();
    const merge = (map, names) => { const o = {}; for (const [k, n] of map) { const nm = names.get(k) ?? names.get(+k) ?? '(?)'; o[nm] = (o[nm] || 0) + n; } return Object.entries(o).map(([name, n]) => ({ name, n })); };
    src.close();
    return { info: true, total, from: datePart(range.a), to: datePart(range.b),
      bands: merge(bc, bands).sort((a, b) => b.n - a.n), modes: merge(mc, modes).sort((a, b) => b.n - a.n),
      myqth: [...myqth.values()].map((m) => ({ id: String(m.MY_QTHID), station: s(m.MY_Station), call: s(m.MY_CALL), grid: s(m.MY_QTHLOCATOR), qth: s(m.MY_QTH), n: qc.get(String(m.MY_QTHID)) || 0 })) };
  }

  // contrôle des doublons « par exemplaire » contre le carnet de destination (comme l'import ADIF)
  const T6 = "(CASE WHEN length(time_on)=5 THEN time_on||':00' ELSE time_on END)";
  // comparaison souple (synchronisation du PC) : même indicatif, même date, même bande (sans tenir compte de la casse), heure à 2 minutes près,
  // mode ignoré (SSB/USB, PSK/PSK31…) — un QSO déjà présent n'est jamais recopié une 2e fois
  const looseChecker = (d) => {
    const have = new Map(), sec = (t) => { const m = /^(\d{1,2}):?(\d{2}):?(\d{2})?/.exec(String(t || '')); return m ? (+m[1]) * 3600 + (+m[2]) * 60 + (+(m[3] || 0)) : -1; };
    const key = (c, dt, b) => [String(c || '').toUpperCase().trim(), String(dt || '').slice(0, 10), String(b || '').toLowerCase().trim()].join('|');
    for (const r of d.prepare('SELECT id, call, qso_date, time_on, band, mode FROM qso').iterate()) { const k = key(r.call, r.qso_date, r.band); if (!have.has(k)) have.set(k, []); have.get(k).push({ s: sec(r.time_on), id: r.id, mode: r.mode || '' }); }
    return (q) => { const s0 = sec(q.time_on), l = have.get(key(q.call, q.qso_date, q.band)); if (!l) { have.set(key(q.call, q.qso_date, q.band), [{ s: s0 }]); return false; }
      let i = -1, bd = Infinity; l.forEach((x, j) => { const dd = x.s < 0 || s0 < 0 ? 0 : Math.abs(x.s - s0); if (dd <= 120 && dd < bd) { bd = dd; i = j; } });
      if (i >= 0) { const m = l.splice(i, 1)[0]; if (opt.onMatch && m.id) opt.onMatch(m, q); return true; } l.push({ s: s0 }); return false; };
  };
  const dupChecker = (d) => {
    // QSO déjà présents lus une fois en mémoire (clé indicatif|date|heure hh:mm:ss|bande|mode -> nombre)
    const have = new Map();
    for (const r of d.prepare(`SELECT call, qso_date, ${T6} t, IFNULL(band,'') b, IFNULL(mode,'') m, COUNT(*) n FROM qso GROUP BY 1,2,3,4,5`).iterate())
      have.set([r.call, r.qso_date, r.t || '', r.b, r.m].join('|'), r.n);
    const seen = new Map();
    return (q) => {
      const key = [q.call, q.qso_date, q.time_on || '', q.band || '', q.mode || ''].join('|');
      const k = (seen.get(key) || 0) + 1; seen.set(key, k);
      return (have.get(key) || 0) >= k; // le k-ième exemplaire est déjà là ?
    };
  };

  // ---------------------------------------------------------------- Lecture : ce qui serait importé, sans rien écrire
  if (opt.lecture) {
    const d = opt.dest && fs.existsSync(opt.dest) ? new DatabaseSync(opt.dest, { readOnly: true }) : null;
    const isDup = d ? dupChecker(d) : () => false;
    const N = opt.sample || 500;
    let selected = 0, toImport = 0, already = 0; const sampleSrc = [], sampleDst = [], errors = [];
    for (const r of rowsOf()) {
      selected++;
      const q = convert(r);
      if (!q) { if (errors.length < 5000) errors.push(errOf(r)); }
      else {
        if (sampleSrc.length < N) sampleSrc.push(q);
        if (isDup(q)) already++; else { toImport++; if (sampleDst.length < N) sampleDst.push(q); }
      }
      if (selected % 5000 === 0) progress(selected, total);
    }
    if (d) d.close(); src.close();
    return { lecture: true, total, selected, toImport, already, bad: errors.length, errors, sampleSrc, sampleDst };
  }

  if (opt.essai) {
    let n = 0, bad = 0, last = null; const sample = [];
    for (const r of rowsOf()) { const q = convert(r); if (!q) { bad++; continue; } n++; if (sample.length < 3) sample.push(q); last = q; if (n % 5000 === 0) progress(n, total); }
    src.close();
    return { essai: true, total, n, bad, sample: sample.concat(last ? [last] : []), dxccCode };
  }

  // ---------------------------------------------------------------- écriture
  // « Compléter les QSO existants » : rien n'est ajouté ; chaque QSO du carnet retrouvé dans la base Swisslog (indicatif, date, bande, heure à
  // 2 minutes près) reçoit les champs qui lui manquent (Région, S/Région, IOTA, références de diplômes P_DIPL…, dates QSL…) ; rien n'est écrasé
  const fills = [];
  if (opt.complete) Object.assign(opt, { mode: 'add', skipDup: true, looseDup: true, noInsert: true, onMatch: (m, q) => fills.push([m.id, q]) });
  fs.mkdirSync(opt.data, { recursive: true });
  const dst = path.join(opt.data, opt.carnet + '.db');
  const db = new DatabaseSync(dst);
  db.exec(SCHEMA);
  // station du carnet = QTH station Swisslog (MYQTH)
  const meta = db.prepare('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v');
  const hasStation = !!db.prepare("SELECT 1 FROM meta WHERE k='station_call'").get();
  if (!(opt.mode === 'add' && hasStation) && s(firstMy.MY_CALL)) meta.run('station_call', String(firstMy.MY_CALL).trim().toUpperCase());
  if (!(opt.mode === 'add' && hasStation) && s(firstMy.MY_QTHLOCATOR)) meta.run('station_grid', String(firstMy.MY_QTHLOCATOR).trim().toUpperCase());
  const before = db.prepare('SELECT COUNT(*) n FROM qso').get().n;
  if (opt.mode === 'new' && before > 0) fail(`le carnet ${opt.carnet} existe déjà`);
  if (before > 0 && !opt.remplace && opt.mode !== 'add') fail(`le carnet ${opt.carnet} contient déjà ${before} QSO. Relancez avec --remplace pour le vider (copie de sécurité automatique), ou choisissez un autre --carnet.`);
  if (before > 0 && opt.mode !== 'add') {
    const bak = path.join(opt.data, `${opt.carnet}.db.avant-import-${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '')}`);
    db.exec(`VACUUM INTO '${bak.replace(/'/g, "''")}'`);
    log(`Copie de sécurité de l'ancien carnet (${before} QSO) : ${bak}`);
    try { db.exec('INSERT INTO qso_del_mute VALUES (1)'); } catch (_) {} db.exec('DELETE FROM qso'); try { db.exec('DELETE FROM qso_del_mute'); } catch (_) {} // carnet remplacé : rien à supprimer ailleurs
  }
  const ins = db.prepare(`INSERT INTO qso (id, ${FIELDS.join(',')}) VALUES (:id, ${FIELDS.map((f) => ':' + f).join(',')})`);
  const isDup = opt.mode === 'add' && opt.skipDup !== false ? (opt.looseDup ? looseChecker(db) : dupChecker(db)) : () => false;
  let n = 0, bad = 0, dup = 0, skipped = 0; const errors = [];
  db.exec('BEGIN');
  try {
    for (const r of rowsOf()) {
      const q = convert(r);
      if (!q) { bad++; if (errors.length < 5000) errors.push(errOf(r)); continue; }
      if (isDup(q)) { skipped++; continue; }
      if (opt.noInsert) { skipped++; continue; } // synchronisation des statuts : on ne fait que comparer
      const o = { id: q.id }; for (const f of FIELDS) o[f] = q[f] ?? null;
      try { ins.run(o); n++; } catch (e) { if (/UNIQUE|PRIMARY/.test(e.message)) { o.id = null; ins.run(o); dup++; n++; } else throw e; }
      if (n % 5000 === 0) progress(n, total);
    }
    if (opt.complete) {
      const COLS = ['name', 'qth', 'gridsquare', 'iota', 'cqz', 'ituz', 'dxcc', 'cont', 'country', 'qsl_via', 'comment', 'prop_mode', 'sat_name', 'time_off', 'freq'];
      const get = db.prepare('SELECT * FROM qso WHERE id = ?'), E = (v) => v === null || v === undefined || String(v).trim() === '';
      const SKIP = /^(app_swl_|app_on6dplog_src$|app_on6dplog_incomplete$)/;
      let k = 0; const per = {};
      for (const [id, q] of fills) {
        const row = get.get(id); if (!row) continue; const set = {};
        for (const c of COLS) if (E(row[c]) && !E(q[c])) set[c] = q[c];
        let x = {}; try { x = row.extra ? JSON.parse(row.extra) : {}; } catch (_) { x = {}; } let qx = {}; try { qx = q.extra ? JSON.parse(q.extra) : {}; } catch (_) {}
        let xc = false; for (const [kk, v] of Object.entries(qx)) if (!SKIP.test(kk) && E(x[kk]) && !E(v)) { x[kk] = v; xc = true; per[kk] = (per[kk] || 0) + 1; }
        for (const c of Object.keys(set)) per[c] = (per[c] || 0) + 1;
        if (xc) set.extra = JSON.stringify(x);
        const ks = Object.keys(set); if (!ks.length) continue;
        db.prepare(`UPDATE qso SET ${ks.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...ks.map((c) => set[c]), id); k++;
        if (k % 5000 === 0) progress(k, fills.length);
      }
      opt.completed = { matched: fills.length, updated: k, per };
      log(`Compléter : ${fmt(fills.length)} QSO retrouvés dans la base Swisslog, ${fmt(k)} complétés.`);
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); fail(e.message); }
  db.exec('ANALYZE');
  const after = db.prepare('SELECT COUNT(*) n, MAX(id) m, COUNT(DISTINCT call) c, COUNT(country) k FROM qso').get();
  db.close();
  src.close();
  const result = { total, n, bad, dup, skipped, errors, before, after, file: dst, completed: opt.completed || null, seconds: (Date.now() - t0) / 1000, dxccCode, station: { call: s(firstMy.MY_CALL), grid: s(firstMy.MY_QTHLOCATOR) } };
  log(`Import terminé en ${((Date.now() - t0) / 1000).toFixed(1)} s : ${fmt(n)} QSO importés dans le carnet ${opt.carnet}` +
    `${bad ? `, ${bad} lignes ignorées (sans indicatif ou date)` : ''}${dup ? `, ${dup} numéros en double renumérotés` : ''}.`);
  log(`Carnet ${opt.carnet} : ${fmt(after.n)} QSO, ${fmt(after.c)} indicatifs, dernier N° record ${after.m}, pays connus pour ${fmt(after.k)} QSO.`);
  log(`Fichier : ${dst}`);
  return result;
}

module.exports = { importSwisslog };
