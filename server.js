// ON6DP Log — logger web
// Serveur sans dépendance externe : Node.js >= 22.5 (module node:sqlite intégré).
'use strict';
const http = require('node:http');
const zlib = require('node:zlib');
const { pipeline } = require('node:stream/promises');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const crypto = require('crypto');
const { SCHEMA, FIELDS, parseCty, lookupIn } = require('./lib/common');
const { zipFile, unzipFirst, zipBuffers } = require('./lib/zip');
const { importSwisslog } = require('./lib/swisslog-import');
const { spawn } = require('node:child_process');
const { mdbAvailable, convertMdb } = require('./lib/mdb');
const statdb = require('./lib/statdb');
const { SwlCtry } = require('./lib/swlctry');
const { Flex } = require('./lib/flex');
const flex = new Flex();
const { Callbook } = require('./lib/qrz');
const statMatrix = require('./lib/statmatrix');
const { Cluster } = require('./lib/cluster');
const { Wsjtx } = require('./lib/wsjtx');
const { UdpLog } = require('./lib/udplog');
const { OnlineLogs, clublogErr, qo100Record, QO_SQL, hleHead } = require('./lib/onlinelogs');
const { dxccOf } = require('./lib/clublog-api');
const { SwUpdates } = require('./lib/swupdates');
const { QslSync } = require('./lib/qslsync');
const REFD = require('./lib/refdata'), XOTA = require('./lib/xota');
const { I18N, LANGS, LANG_IX, trIx } = require('./public/i18n.js');
try { const { I18N_CA } = require('./public/i18n-ca.js'); for (const [k, v] of Object.entries(I18N_CA)) if (I18N[k]) I18N[k][6] = v; } catch (_) {}
// langue choisie (cookie « lang ») : page de connexion et messages
const reqLang = (req) => { const m = String(req.headers.cookie || '').match(/(?:^|;\s*)lang=([a-z]{2})/); return m && LANG_IX[m[1]] !== undefined ? m[1] : 'fr'; };
const tr = (lang, s) => (lang === 'fr' ? s : (trIx(I18N[s], LANG_IX[lang]) || s));
const pivot = require('./lib/pivot');
const { Auth, checkHash } = require('./lib/auth');
const { Tenants } = require('./lib/tenants');
const { Captcha } = require('./lib/captcha');
const { sendMail } = require('./lib/smtp');
const { confirmMail, welcomeMail } = require('./lib/mails');

const PORT = parseInt(process.env.PORT || '9100', 10);
const HOST = process.env.HOST || '127.0.0.1';
const DATA = process.env.DATA_DIR || path.join(__dirname, 'data');
const MY_CALL = process.env.MY_CALL || 'ON6DP';
const MY_GRID = process.env.MY_GRID || 'JO20SM';
const TENANT = process.env.SWL_TENANT || ''; // log d'un compte inscrit (processus lancé par le log principal)
const VERSION = '5.07'; // à augmenter à chaque mise à jour publiée
const VERSION_DATE = '2026-12-25'; // date de la version (Aide › Information…)
fs.mkdirSync(DATA, { recursive: true });

// ---------------------------------------------------------------- base de données (plusieurs carnets possibles)
const NAME_RE = /^[A-Za-z0-9_-]{1,40}$/;
const dbFile = (n) => path.join(DATA, n + '.db');
// fichier wsjtx_log.adi pour WSJT-X / JTDX : carnet ouvert, ou tous les carnets (o.all) ; un QSO sans indicatif de station reçoit celui
// de son carnet — JTDX (« Utiliser l'indicatif actuel ») ne compte que les QSO dont STATION_CALLSIGN est l'indicatif en cours
function wsjtAdif(o = {}) {
  const st = String(o.stcall || '').toUpperCase().trim(), ms = (o.modes || []).map((m) => String(m).toUpperCase().trim()).filter(Boolean), per = {};
  const { w, args } = buildWhere(ms.length ? { modes: ms.join(',') } : {});
  let txt = `Export SWISSLOG Web v${VERSION}\n<ADIF_VER:5>3.1.4 <PROGRAMID:12>SWISSLOG Web <PROGRAMVERSION:${VERSION.length}>${VERSION} <EOH>\n`, n = 0;
  const names = o.all ? listDbs().filter((x) => x.qsos !== null).map((x) => x.name) : [dbName];
  for (const name of names) { const own = !(name === dbName && db); let d = null;
    try { d = own ? new DatabaseSync(dbFile(name), { readOnly: true }) : db;
      const fb = (d.prepare("SELECT UPPER(station_callsign) c, COUNT(*) n FROM qso WHERE IFNULL(station_callsign, '') <> '' GROUP BY 1 ORDER BY 2 DESC LIMIT 1").get() || {}).c || (name === dbName ? stationCall() : '') || name.toUpperCase();
      let k = 0;
      for (const r of d.prepare(`SELECT * FROM qso ${w} ORDER BY qso_date, time_on, id`).iterate(args)) {
        const sc = String(r.station_callsign || '').toUpperCase().trim() || fb; if (st && sc !== st) continue;
        txt += rowToAdif(r.station_callsign ? r : { ...r, station_callsign: sc }, { swl: true }); n++; k++; }
      if (k) per[name] = k; }
    catch (_) {} finally { if (own && d) try { d.close(); } catch (_) {} } }
  return { txt, n, per };
}
const CURRENT = path.join(DATA, 'current.txt');
// Version Windows (PC) : aucun carnet ouvert au démarrage ni après avoir quitté — l'utilisateur ouvre celui qu'il veut (Fichier › Ouvre la base de données)
const WINPC = process.env.SWL_WINDOWS === '1';
const PENDING = path.join(DATA, 'qso-en-attente.adi'); // QSO reçus (JTDX, WSJT-X, API…) pendant qu'aucun carnet n'est ouvert
let db = null, dbName = null, insertStmt = null;

// colonnes du carnet gardées dans extra (envois aux carnets en ligne) : triables aussi (onglets du bas)
const XJ = (k) => `(CASE WHEN json_valid(extra) THEN json_extract(extra, '$.${k}') END)`;
const SORT_X = { clublog_sent: XJ('clublog_qso_upload_status'), clublog_rcvd: XJ('clublog_qsl_rcvd'), qrzcom_sent: XJ('qrzcom_qso_upload_status'), hamlogon_sent: XJ('hamlogonline_qso_upload_status'),
  hamlogeu_sent: XJ('hamlogeu_qso_upload_status'), hamqth_sent: XJ('hamqth_qso_upload_status'), hrdlog_sent: XJ('hrdlog_qso_upload_status'), qo100dx_sent: XJ('app_swl_qo100dx_qso_upload_status') };
const SORTABLE = new Set(['id', ...FIELDS, ...Object.keys(SORT_X)]);
const sortExpr = (k) => SORT_X[k] || k;
// tri : les QSO sans valeur (IOTA vide, pas envoyé…) toujours à la fin, pour voir d'abord ceux qui ont la donnée
const sortTerm = (k, d) => (['id', 'qso_date', 'time_on'].includes(k) ? `${k} ${d}` : `(${sortExpr(k)} IS NULL OR ${sortExpr(k)} = '') ASC, ${sortExpr(k)} ${d}`);

// ---------------------------------------------------------------- bandes
// bandes par défaut = table BANDS de Swisslog (ON6DP) : [nom, début kHz, fin kHz, Band-ID]
const BANDS = [['160m',1810,2000,1],['80m',3500,4000,2],['60m',5351,5367,32],['40m',7000,7300,3],['30m',10100,10150,4],
  ['20m',14000,14350,5],['17m',18068,18168,6],['15m',21000,21450,7],['12m',24890,24990,8],['10m',28000,29700,9],
  ['6m',50000,54000,10],['4m',69900,70200,30],['2m',144000,148000,11],['70cm',430000,450000,12],['13cm',2400000,2400500,33]];
// modes par défaut = table MODES de Swisslog (ON6DP) : [mode, RST envoyé, RST reçu, ID] ; JTTY ajouté (JTDX-ON)
const DEFAULT_MODES = [["AM", "59", "59", 1], ["ATV", "59", "59", 2], ["CW", "599", "599", 3], ["FM", "59", "59", 4], ["FAX", "599", "599", 5], ["PACKET", "599", "599", 6], ["PAC", "599", "599", 7], ["PAC2", "599", "599", 7], ["PAC3", "599", "599", 7], ["PAC4", "599", "599", 7], ["RTTY", "599", "599", 8], ["SSB", "59", "59", 9], ["SSTV", "595", "595", 10], ["AMTORFEC", "599", "599", 11], ["PSK31", "599", "599", 12], ["MT63", "599", "599", 13], ["HELL", "599", "599", 14], ["OLIVIA", "599", "599", 15], ["PSK63", "599", "599", 16], ["MFSK", "599", "599", 17], ["PSK125", "599", "599", 18], ["ROS", "599", "599", 19], ["PSK250", "599", "599", 20], ["PSK500", "599", "599", 21], ["QPSK31", "599", "599", 22], ["QPSK63", "599", "599", 23], ["QPSK125", "599", "599", 24], ["QPSK250", "599", "599", 25], ["QPSK500", "599", "599", 26], ["FT8", "-10", "-10", 28], ["FT8CALL", "-10", "-10", 29], ["FT2", "-10", "-10", 30], ["DOMINO", "599", "599", 104], ["FSK31", "599", "599", 105], ["FSK441", "599", "599", 106], ["HFSK", "599", "599", 109], ["JT4", "-10", "-10", 111], ["JT65", "-10", "-10", 112], ["JT6M", "-10", "-10", 113], ["JT9", "-10", "-10", 114], ["MFSK16", "599", "599", 115], ["MFSK8", "599", "599", 116], ["PSK10", "599", "599", 122], ["PSK2K", "599", "599", 124], ["RTTYM", "599", "599", 135], ["THOR", "599", "599", 136], ["THRBX", "599", "599", 137], ["WSPR", "-10", "-10", 140], ["FSQCALL", "599", "599", 141], ["IFKP", "599", "599", 142], ["8PSK", "599", "599", 143], ["PSKR", "599", "599", 144], ["SIM31", "599", "599", 145], ["SIM63", "599", "599", 146], ["ARDOP", "599", "599", 147], ["DIGITALVOICE", "59", "59", 148], ["DSTAR", "59", "59", 149], ["JT44", "-10", "-10", 150], ["MSK144", "-10", "-10", 151], ["QRA64", "-10", "-10", 152], ["V4", "599", "599", 153], ["T10", "-10", "-10", 154], ["PSK1000", "599", "599", 155], ["PSKAM10", "599", "599", 156], ["PSKAM31", "599", "599", 157], ["PSKAM50", "599", "599", 158], ["MFSK4", "599", "599", 159], ["MFSK11", "599", "599", 160], ["MFSK22", "599", "599", 161], ["MFSK31", "599", "599", 162], ["MFSK32", "599", "599", 163], ["MFSK64", "599", "599", 164], ["MFSK128", "599", "599", 165], ["FMHELL", "599", "599", 166], ["FSKHELL", "599", "599", 167], ["HELL80", "599", "599", 168], ["PSKHELL", "599", "599", 169], ["C4FM", "59", "59", 170], ["JS8", "-10", "-10", 171], ["FT4", "-10", "-10", 172], ["FST4", "-10", "-10", 173], ["Q65", "-10", "-10", 174], ["FST4W", "-10", "-10", 175], ["JTMS", "-10", "-10", 176], ["DMR", "59", "59", 177], ["VARA HF", "599", "599", 178], ["VARA SATELLITE", "599", "599", 179], ["VARA FM 1200", "599", "599", 180], ["VARA FM 9600", "599", "599", 181], ["FREEDV", "59", "59", 182], ["M17", "59", "59", 183], ["FSKH105", "599", "599", 184], ["FSKH245", "599", "599", 185], ["HELLX5", "599", "599", 186], ["HELLX9", "599", "599", 187], ["RIBBIT_PIX", "599", "599", 188], ["RIBBIT_SMS", "599", "599", 189], ["JTTY", "599", "599", 190]];
// plan de bande par défaut, comme celui de Swisslog (CW / RTTY / LSB / USB / FM)
const DEFAULT_PLAN = [
  ['160m',1810,1838,'CW'],['160m',1838,1843,'RTTY'],['160m',1843,2000,'LSB'],
  ['80m',3500,3580,'CW'],['80m',3580,3600,'RTTY'],['80m',3600,3800,'LSB'],
  ['60m',5352,5354,'CW'],['60m',5355,5366,'USB'],
  ['40m',7000,7040,'CW'],['40m',7040,7060,'RTTY'],['40m',7060,7200,'LSB'],
  ['30m',10100,10150,'CW'],['30m',10130,10150,'RTTY'],
  ['20m',14000,14070,'CW'],['20m',14070,14099,'RTTY'],['20m',14101,14350,'USB'],
  ['17m',18068,18095,'CW'],['17m',18095,18109,'RTTY'],['17m',18111,18168,'USB'],
  ['15m',21000,21070,'CW'],['15m',21070,21149,'RTTY'],['15m',21151,21450,'USB'],
  ['12m',24890,24915,'CW'],['12m',24915,24929,'RTTY'],['12m',24931,24990,'USB'],
  ['10m',28000,28070,'CW'],['10m',28070,28190,'RTTY'],['10m',28300,29700,'USB'],
  ['6m',50000,50100,'CW'],['6m',50100,50300,'USB'],['6m',50300,50400,'RTTY'],
  ['2m',144000,144150,'CW'],['2m',144150,144400,'USB'],['2m',144500,146000,'FM']];
// rapports de bandes (Edite › Bandes › Rapport de bandes) : listes de bandes utilisées par les statistiques
const DEFAULT_REPBANDS = [{"name": "5Band", "bands": ["80m", "40m", "20m", "15m", "10m"], "rule": "any"}, {"name": "Challenge", "bands": ["160m", "80m", "40m", "30m", "20m", "17m", "15m", "12m", "10m", "6m"], "rule": "any"}, {"name": "HF", "bands": ["160m", "80m", "40m", "30m", "20m", "17m", "15m", "12m", "10m", "6m", "60m"], "rule": "any"}, {"name": "SHF", "bands": [], "rule": "any"}, {"name": "UHF", "bands": ["70cm", "13cm"], "rule": "any"}, {"name": "VHF", "bands": ["6m", "2m", "4m"], "rule": "any"}, {"name": "ALLBands", "bands": ["160m", "80m", "40m", "30m", "20m", "17m", "15m", "12m", "10m", "6m", "2m", "70cm", "4m", "60m", "13cm"], "rule": "any"}];
// rapports de modes (Edite › Modes › Modes de rapport) : tables REPMNAME / REPMODE de Swisslog
const DEFAULT_REPMODES = [{"name": "DATA", "modes": ["PACKET", "PAC", "PAC2", "PAC3", "PAC4", "PACTOR", "RTTY", "AMTORFEC", "PSK31", "MT63", "HELL", "OLIVIA", "PSK63", "PSK125", "ROS", "PSK250", "PSK500", "QPSK31", "QPSK63", "QPSK125", "QPSK250", "QPSK500", "FT8", "FT2", "DOMINO", "FSK31", "FSK441", "HFSK", "JT4", "JT65", "JT6M", "JT9", "MFSK16", "MFSK8", "PSK10", "PSK2K", "RTTYM", "THOR", "THRBX", "WSPR", "FSQCALL", "IFKP", "8PSK", "PSKR", "SIM31", "SIM63", "ARDOP", "JT44", "MSK144", "QRA64", "V4", "T10", "PSK1000", "PSKAM10", "PSKAM31", "PSKAM50", "MFSK4", "MFSK11", "MFSK22", "MFSK31", "MFSK32", "MFSK64", "MFSK128", "FMHELL", "FSKHELL", "HELL80", "PSKHELL", "JS8", "FT4", "FST4", "Q65", "FST4W", "JTMS", "VARA HF", "VARA SATELLITE", "VARA FM 1200", "VARA FM 9600", "FSKH105", "FSKH245", "HELLX5", "HELLX9", "RIBBIT_PIX", "RIBBIT_SMS"], "rule": "any"}, {"name": "IMAGE", "modes": ["ATV", "FAX", "SSTV"], "rule": "any"}, {"name": "MIXED", "modes": ["AM", "CW", "FM", "SSB"], "rule": "any"}, {"name": "PHONE", "modes": ["AM", "FM", "SSB", "DIGITALVOICE", "DSTAR", "C4FM", "DMR"], "rule": "any"}, {"name": "ALLModes", "modes": ["AM", "ATV", "CW", "FM", "FAX", "PACKET", "PACTOR", "RTTY", "SSB", "SSTV", "AMTORFEC", "PSK31", "MT63", "HELL", "OLIVIA", "PSK63", "MFSK", "PSK125", "ROS", "PSK250", "PSK500", "QPSK31", "QPSK63", "QPSK125", "QPSK250", "QPSK500", "FT8", "FT8CALL", "FT2", "DOMINO", "FSK31", "FSK441", "HFSK", "JT4", "JT65", "JT6M", "JT9", "MFSK16", "MFSK8", "PSK10", "PSK2K", "RTTYM", "THOR", "THRBX", "WSPR", "FSQCALL", "IFKP", "8PSK", "PSKR", "SIM31", "SIM63", "ARDOP", "DIGITALVOICE", "DSTAR", "JT44", "MSK144", "QRA64", "V4", "T10", "PSK1000", "PSKAM10", "PSKAM31", "PSKAM50", "MFSK4", "MFSK11", "MFSK22", "MFSK31", "MFSK32", "MFSK64", "MFSK128", "FMHELL", "FSKHELL", "HELL80", "PSKHELL", "C4FM", "JS8", "FT4", "FST4", "Q65", "FST4W", "JTMS", "DMR", "VARA HF", "VARA SATELLITE", "VARA FM 1200", "VARA FM 9600", "FREEDV", "M17", "FSKH105", "FSKH245", "HELLX5", "HELLX9", "RIBBIT_PIX", "RIBBIT_SMS"], "rule": "any"}];
const CONFIG_FILE = path.join(DATA, 'config.json');
let config = { bands: BANDS, modes: DEFAULT_MODES, bandplan: DEFAULT_PLAN };
try { config = { ...config, ...JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) }; } catch (_) {}
// bandes, modes et plan de bande : propres à chaque carnet (table meta), comme dans Swisslog ; config.json = valeurs par défaut
// Edite › Editer les règles de tri : tri des QSL par DXCC (qsl : alpha | area | len ; mgr : first | alpha | last)
const DEFAULT_SORTRULES = [{ type: 'QSL', dxcc: 'W', qsl: 'alpha', mgr: 'alpha' }];
// Edite › Editer QSL Pse/Tnx : textes et coches imprimés sur les QSL selon que la QSL du correspondant est reçue ou non
const DEFAULT_QSLTEXT = { pse: { pse: 'X', tnx: '', text: 'PSE QSL' }, tnx: { pse: '', tnx: 'X', text: 'TNX QSL' } };
// Affiche › Statistique (nouveau) : rapports de statistique (table STATREP de Swisslog), par carnet
// rapports de statistique proposés d'office (un carnet sans rapports repris de Swisslog) : bandes et modes courants, dont QO-100 (13cm)
const SR = (name, desc, bands, modes) => ({ name, desc, bands, modes, order: 'bm', detail: true, total: true, description: true, wanted: false, deleted: true, wantedOnly: false });
const HFB = ['160m', '80m', '60m', '40m', '30m', '20m', '17m', '15m', '12m', '10m'];
const DEFAULT_STATREPS = [
  SR('5Band', 'Bands : 80m,40m,20m,15m,10m / Modes: CW,SSB,RTTY', ['80m', '40m', '20m', '15m', '10m'], ['RTTY', 'SSB', 'CW', 'PSK31', 'JT65', 'FT8']),
  SR('ALL', 'Toutes les bandes / tous les modes', ['ALLBands'], ['CW', 'SSB', 'AM', 'FM', 'RTTY', 'PSK31', 'FT8', 'FT4', 'JT65', 'DATA']),
  SR('HF', 'HF 160m-10m / CW, SSB, DATA', HFB, ['CW', 'SSB', 'DATA', 'FT8', 'FT4']),
  SR('WARC', 'WARC 30m, 17m, 12m', ['30m', '17m', '12m'], ['CW', 'SSB', 'DATA', 'FT8', 'FT4']),
  SR('VHF-UHF', '6m, 4m, 2m, 70cm', ['6m', '4m', '2m', '70cm'], ['CW', 'SSB', 'FM', 'DATA', 'FT8', 'FT4']),
  SR('QO-100', 'QO-100 (13cm) / CW, SSB, FT8, FT4, DATA', ['13cm'], ['CW', 'SSB', 'FT8', 'FT4', 'DATA']),
  SR('CW', 'CW toutes bandes', ['ALLBands'], ['CW']),
  SR('SSB', 'SSB toutes bandes', ['ALLBands'], ['SSB']),
  SR('DIGI', 'Modes numériques toutes bandes (FT8, FT4, RTTY, PSK…)', ['ALLBands'], ['FT8', 'FT4', 'RTTY', 'PSK31', 'JT65', 'DATA'])];
let cfgCache = null;
function cfg() {
  if (cfgCache && cfgCache.db === dbName) return cfgCache.v;
  const j = (k) => { try { const v = getMeta('cfg_' + k); return v ? JSON.parse(v) : null; } catch (_) { return null; } };
  const v = { bands: j('bands') || config.bands, modes: j('modes') || config.modes, bandplan: j('bandplan') || config.bandplan, repbands: j('repbands') || config.repbands || DEFAULT_REPBANDS, repmodes: j('repmodes') || config.repmodes || DEFAULT_REPMODES, sortrules: j('sortrules') || config.sortrules || DEFAULT_SORTRULES, qsltext: j('qsltext') || config.qsltext || DEFAULT_QSLTEXT, nets: j('nets') || [], agenda: j('agenda') || [], statreps: j('statreps') || DEFAULT_STATREPS, addopts: j('addopts') || {}, myqths: j('myqths') || [], myqth: j('myqth') || '', qslactions: j('qslactions') || ['Buro', 'Direct', 'eQSL', 'EURAO', 'LOTW', 'LOTW+eQSL', 'Non', 'OQRSBureau', 'Via'] };
  v.modes = swl7Modes(v.modes); // Swisslog 7 : PACTOR → PAC, PAC2 / PAC3 / PAC4 ; modes par ordre alphabétique
  v.statoff = j('statoff') || []; v.infmap = j('infmap') || {}; // Table Information › Attribue les tables d'information (champ → INF_…) // Options › Statistiques actives : statistiques désactivées
  cfgCache = { db: dbName, v }; return v;
}
// Swisslog 7 : PACTOR s'appelle PAC (ADIF), sous-modes PAC2 / PAC3 / PAC4 ; listes de modes triées par ordre alphabétique
function swl7Modes(list) {
  const l = (Array.isArray(list) ? list : []).map((r) => (Array.isArray(r) ? [...r] : [String(r)]));
  const has = (m) => l.some((r) => String(r[0]).toUpperCase() === m);
  const pt = l.find((r) => String(r[0]).toUpperCase() === 'PACTOR');
  if (pt && !has('PAC')) pt[0] = 'PAC';
  const base = l.find((r) => String(r[0]).toUpperCase() === 'PAC');
  if (base) for (const m of ['PAC2', 'PAC3', 'PAC4']) if (!has(m)) l.push([m, base[1] || '599', base[2] || '599', base[3]]);
  return l.sort((a, b) => String(a[0]).localeCompare(String(b[0]), 'fr', { numeric: true }));
}
const bandOf = (khz) => { for (const [b, lo, hi] of cfg().bands) if (khz >= lo && khz <= hi) return b; return ''; };

// ---------------------------------------------------------------- géographie
function gridToLatLon(g) {
  g = (g || '').trim().toUpperCase();
  if (!/^[A-R]{2}[0-9]{2}([A-X]{2})?/.test(g)) return null;
  let lon = (g.charCodeAt(0) - 65) * 20 - 180 + parseInt(g[2], 10) * 2;
  let lat = (g.charCodeAt(1) - 65) * 10 - 90 + parseInt(g[3], 10);
  if (g.length >= 6) { lon += (g.charCodeAt(4) - 65) / 12 + 1 / 24; lat += (g.charCodeAt(5) - 65) / 24 + 1 / 48; }
  else { lon += 1; lat += 0.5; }
  return { lat, lon };
}
function distAz(a, b) {
  const R = 6371, r = Math.PI / 180;
  const f1 = a.lat * r, f2 = b.lat * r, dl = (b.lon - a.lon) * r;
  const d = Math.acos(Math.min(1, Math.sin(f1) * Math.sin(f2) + Math.cos(f1) * Math.cos(f2) * Math.cos(dl))) * R;
  let az = Math.atan2(Math.sin(dl) * Math.cos(f2), Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl)) / r;
  az = (az + 360) % 360;
  return { km: Math.round(d), kmLp: Math.round(2 * Math.PI * R - d), az: +az.toFixed(1), azLp: +((az + 180) % 360).toFixed(1) };
}
const getMeta = (k) => { try { const r = db.prepare('SELECT v FROM meta WHERE k=?').get(k); return r ? r.v : null; } catch (_) { return null; } };
const setMeta = (d, k, v) => d.prepare('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, v);
const stationCall = () => getMeta('station_call') || MY_CALL;
const stationGrid = () => getMeta('station_grid') || MY_GRID;
// indicatifs d'un carnet : celui de la station (réglage du carnet) et le plus fréquent des QSO récents (STATION_CALLSIGN)
function carnetCalls(D) {
  let meta = '', top = '';
  try { const r = D.prepare("SELECT v FROM meta WHERE k='station_call'").get(); meta = r ? String(r.v || '').toUpperCase().trim() : ''; } catch (_) {}
  try { const r = D.prepare("SELECT UPPER(TRIM(station_callsign)) c, COUNT(*) n FROM (SELECT station_callsign FROM qso WHERE IFNULL(TRIM(station_callsign), '') <> '' ORDER BY id DESC LIMIT 2000) GROUP BY c ORDER BY n DESC LIMIT 1").get(); top = r ? r.c : ''; } catch (_) {}
  return { meta, top };
}
// indicatif « de base » : la partie la plus longue (ON6DP/P, F/ON6DP → ON6DP)
const baseCall = (c) => String(c || '').toUpperCase().trim().split('/').sort((x, y) => y.length - x.length)[0] || '';
const home = () => gridToLatLon(stationGrid());

// ---------------------------------------------------------------- cty.dat (table des pays, AD1C)
let cty = { exact: new Map(), prefix: new Map(), maxLen: 0, loaded: false, entities: [] };
function loadCty() {
  const f = path.join(DATA, 'cty.dat');
  if (!fs.existsSync(f)) { console.log('cty.dat absent : recherche de pays désactivée'); return; }
  const out = parseCty(fs.readFileSync(f, 'latin1'));
  if (!out.prefix.size) { console.log('cty.dat illisible : recherche de pays désactivée'); return; }
  cty = out;
  console.log(`cty.dat chargé : ${out.prefix.size} préfixes, ${out.exact.size} indicatifs exacts`);
}
const lookupCty = (call) => lookupIn(cty, call);
loadCty();

// ---------------------------------------------------------------- ADIF
function parseAdif(txt) {
  const recs = [];
  let i = txt.search(/<eoh>/i);
  i = i >= 0 ? i + 5 : 0;
  let cur = {};
  const re = /<([\w-]+)(?::(\d+)(?::\w)?)?>/g; // SUB-REGION (Swisslog 7) : nom de champ avec un tiret
  re.lastIndex = i;
  let m;
  while ((m = re.exec(txt))) {
    const tag = m[1].toLowerCase();
    if (tag === 'eor') { if (Object.keys(cur).length) recs.push(cur); cur = {}; continue; }
    if (tag === 'eoh') { cur = {}; continue; }
    const len = m[2] ? parseInt(m[2], 10) : 0;
    // le texte est lu en latin1 (longueurs ADIF en octets) ; on retente l'UTF-8 pour les accents
    const raw = txt.substr(re.lastIndex, len);
    let val = raw;
    if (/[\x80-\xff]/.test(raw)) { const u8 = Buffer.from(raw, 'latin1').toString('utf8'); if (!u8.includes('�')) val = u8; }
    cur[tag] = val;
    re.lastIndex += len;
  }
  return recs;
}
const hhmm = (t) => (t ? (t.slice(0, 2) + ':' + t.slice(2, 4) + (t.length >= 6 ? ':' + t.slice(4, 6) : '')) : null);
const ymd = (d) => (d && d.length === 8 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : d || null);
const yn = (v) => (v ? v.toUpperCase().slice(0, 1) : 'N');
// ---------------------------------------------------------------- concordance des champs propres aux autres logiciels → champs Swisslog (import ADIF automatique,
// sans la fenêtre « Attribue les champs-Import » de Swisslog). HRD Deluxe, N1MM Logger+, Logger32, DXLab DXKeeper, LoTW, Log4OM…
// Une valeur n'est reprise que si le champ Swisslog est encore vide ; le champ d'origine est retiré (sinon il reste tel quel dans les champs en plus).
const ADIF_STD = new Set(('address age a_index ant_az ant_el ant_path arrl_sect award_submitted award_granted band band_rx call check class clublog_qso_upload_date clublog_qso_upload_status cnty comment cont contacted_op contest_id country cqz '
  + 'credit_submitted credit_granted darc_dok distance dxcc email eq_call eqsl_qslrdate eqsl_qslsdate eqsl_qsl_rcvd eqsl_qsl_sent fists fists_cc force_init freq freq_rx gridsquare guest_op hrdlog_qso_upload_date hrdlog_qso_upload_status '
  + 'iota iota_island_id ituz k_index lat lon lotw_qslrdate lotw_qslsdate lotw_qsl_rcvd lotw_qsl_sent max_bursts mode ms_shower my_antenna my_city my_cnty my_country my_cq_zone my_dxcc my_fists my_gridsquare my_iota my_iota_island_id my_itu_zone '
  + 'my_lat my_lon my_name my_postal_code my_rig my_sig my_sig_info my_sota_ref my_state my_street my_pota_ref my_wwff_ref name notes nr_bursts nr_pings operator owner_callsign pfx pota_ref precedence prop_mode public_key qrzcom_qso_upload_date '
  + 'qrzcom_qso_upload_status qslmsg qslrdate qslsdate qsl_rcvd qsl_rcvd_via qsl_sent qsl_sent_via qsl_via qso_complete qso_date qso_date_off qso_random qth region rig rst_rcvd rst_sent rx_pwr sat_mode sat_name sfi sig sig_info silent_key '
  + 'skcc sota_ref srx srx_string state station_callsign stx stx_string submode swl ten_ten time_off time_on tx_pwr uksmg usaca_counties ve_prov vucc_grids web wwff_ref').split(' '));
const PROG_FIELDS = {
  // DXLab DXKeeper
  app_dxkeeper_dok: 'darc_dok', app_dxkeeper_region: 'region', app_dxkeeper_my_qthid: 'my_qth', app_dxkeeper_my_ant: 'my_antenna', app_dxkeeper_my_email: '-',
  app_dxkeeper_clublog_qsl_rcvd: 'clublog_qsl_rcvd', app_dxkeeper_clublog_qslrdate: 'clublog_qslrdate', app_dxkeeper_qrzcom_logid: 'app_swisslog_l_qrzlogid',
  app_dxkeeper_eqsl_qsl_sent: 'eqsl_qsl_sent', app_dxkeeper_eqsl_qsl_rcvd: 'eqsl_qsl_rcvd', app_dxkeeper_dxccprefix: '-', app_dxkeeper_dxcc_prefix: '-', app_dxkeeper_eqsl_member: '-', app_dxkeeper_lotw_member: '-',
  app_dxkeeper_select: '-', app_dxkeeper_temp: '-', app_dxkeeper_needed: '-',
  // N1MM Logger+
  app_n1mm_exchange1: 'srx_string', app_n1mm_misctext: 'notes', app_n1mm_continent: 'cont', app_n1mm_hq: '-', app_n1mm_id: '-', app_n1mm_radio_nr: '-', app_n1mm_run1run2: '-', app_n1mm_ismultiplier1: '-', app_n1mm_ismultiplier2: '-',
  app_n1mm_ismultiplier3: '-', app_n1mm_points: '-', app_n1mm_claimedqso: '-', app_n1mm_oldcall: '-', app_n1mm_isoriginal: '-', app_n1mm_isrunqso: '-', app_n1mm_netbiosname: '-', app_n1mm_contactreferral: '-',
  // Ham Radio Deluxe (HRD Logbook)
  app_hamradiodeluxe_island: 'iota_island_id', app_hrd_island: 'iota_island_id',
  // Logger32
  app_country: 'country', app_logger32_country: 'country', app_logger32_qso_number: '-',
  // LoTW, Log4OM
  app_lotw_owncall: 'station_callsign', app_lotw_mode: '-', app_lotw_qslmode: '-', app_lotw_2xqsl: '-', app_lotw_rxqsl: '-', app_lotw_rxqso: '-', app_lotw_npsunit: '-', app_lotw_dxcc_entity_status: '-', app_lotw_credit_granted: '-',
  app_log4om_manual_datetime: '-',
};
function mapProgFields(r, stats) {
  for (const k of Object.keys(r)) {
    if (!k.startsWith('app_') || k.startsWith('app_swisslog_') || k.startsWith('app_swl_')) continue;
    let to = PROG_FIELDS[k];
    // règle générale : APP_<LOGICIEL>_<champ ADIF officiel> (HRD, Logger32…) → le champ officiel
    if (!to) { const m = /^app_[a-z0-9]+_(.+)$/.exec(k); if (m && ADIF_STD.has(m[1])) to = m[1]; }
    if (!to) continue;
    const v = String(r[k] ?? '').trim();
    if (to === '-') continue; // information propre au logiciel (calculée par lui) : gardée telle quelle dans les champs en plus
    if (v && !String(r[to] ?? '').trim()) { r[to] = v; if (stats && typeof stats === 'object') { const t = `${k.toUpperCase()} → ${to.toUpperCase()}`; stats[t] = (stats[t] || 0) + 1; } }
    delete r[k];
  }
  return r;
}
function adifToRow(r, stats) {
  r = mapProgFields(r, stats);
  let khz = r.freq ? parseFloat(r.freq) * 1000 : null; if (khz >= 2400000) khz = Math.round(khz); // QO-100 : au kHz près, sans décimales (comme Swisslog)
  const known = new Set(['qso_date','time_on','time_off','call','band','freq','mode','submode','rst_sent','rst_rcvd','name','qth',
    'gridsquare','prop_mode','sat_name','cont','dxcc','country','cqz','ituz','iota','wwff_ref','qsl_sent','qsl_rcvd',
    'lotw_qsl_sent','lotw_qsl_rcvd','eqsl_qsl_sent','eqsl_qsl_rcvd','qsl_via','comment','station_callsign','my_gridsquare','operator']);
  const extra = {};
  for (const k of Object.keys(r)) if (!known.has(k)) extra[k] = r[k];
  // Swisslog 7 : REGION et SUB-REGION (région / sous-région du QSO), DARC_DOK (stations allemandes) → champs Région et S/Région
  const mv = (from, to) => { if (extra[from] === undefined) return; const v = String(extra[from]).trim(); if (v && !String(extra[to] || '').trim()) extra[to] = v; delete extra[from]; };
  mv('region', 'state'); mv('sub-region', 'cnty'); mv('sub_region', 'cnty'); mv('darc_dok', 'cnty');
  return {
    qso_date: ymd(r.qso_date), time_on: hhmm(r.time_on), time_off: hhmm(r.time_off),
    call: (r.call || '').toUpperCase(), band: (r.band || bandOf(khz) || '').toLowerCase(), freq: khz,
    mode: r.submode && /^(FT4|FT2|JS8|PSK31|PAC[234])$/i.test(r.submode) ? r.submode.toUpperCase() : (r.mode || '').toUpperCase(),
    rst_sent: r.rst_sent || null, rst_rcvd: r.rst_rcvd || null, name: r.name || null, qth: r.qth || null,
    gridsquare: (r.gridsquare || '').toUpperCase() || null, prop_mode: r.prop_mode || null, sat_name: r.sat_name || null,
    cont: r.cont || null, dxcc: r.dxcc ? +r.dxcc : null, country: r.country || null,
    cqz: r.cqz ? +r.cqz : null, ituz: r.ituz ? +r.ituz : null, iota: r.iota || null, wwff: r.wwff_ref || null,
    qsl_sent: yn(r.qsl_sent), qsl_rcvd: yn(r.qsl_rcvd), lotw_sent: yn(r.lotw_qsl_sent), lotw_rcvd: yn(r.lotw_qsl_rcvd),
    lotw_status: yn(r.lotw_qsl_rcvd) === 'Y' ? 'Accepted' : null,
    eqsl_sent: yn(r.eqsl_qsl_sent), eqsl_rcvd: yn(r.eqsl_qsl_rcvd), eqsl_status: null,
    qsl_via: r.qsl_via || null, comment: r.comment || null,
    station_callsign: (r.station_callsign || r.operator || stationCall()).toUpperCase(), my_grid: r.my_gridsquare || null,
    extra: Object.keys(extra).length ? JSON.stringify(extra) : null,
  };
}
function qslprintWhere(b) {
  const w = [], a = {}, X = (k) => `IFNULL(json_extract(CASE WHEN json_valid(extra) THEN extra END, '$.${k}'), '')`;
    const d = (x) => String(x || '').replace(/[^\d-]/g, '').slice(0, 10);
    if (d(b.from)) { w.push('qso_date >= :df'); a.df = d(b.from); } if (d(b.to)) { w.push('qso_date <= :dt'); a.dt = d(b.to); }
    for (const [k, col] of [['qslr', 'qsl_rcvd'], ['qsls', 'qsl_sent'], ['lotwr', 'lotw_rcvd'], ['eqslr', 'eqsl_rcvd']]) { const o = b[k] || {}; if (o.oui && !o.non) w.push(`${col} = 'Y'`); else if (o.non && !o.oui) w.push(`IFNULL(${col}, '') <> 'Y'`); }
    const inList = (expr, arr, pre) => { if (!Array.isArray(arr) || !arr.length) return; w.push(`${expr} IN (${arr.slice(0, 500).map((v, i) => { a[pre + i] = String(v); return ':' + pre + i; }).join(',')})`); };
    if (Array.isArray(b.myqth) && b.myqth.length) { const l = b.myqth.map(String); if (b.myqthDef && l.includes(b.myqthDef)) l.push(''); inList(X('my_qth'), l, 'mq'); }
    inList(X('app_swisslog_qsl_action'), b.action, 'ac'); inList("IFNULL(mode, '')", b.modes, 'mo'); inList("IFNULL(band, '')", b.bands, 'ba');
  return { W: w.length ? 'WHERE ' + w.join(' AND ') : '', a };
}
// ascii : texte sans accents ni caractères spéciaux (pour un service qui compte les longueurs en octets ou refuse l'UTF-8)
const toAscii = (v) => String(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[ßæœøÆŒØ]/g, (c) => ({ ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', Æ: 'AE', Œ: 'OE', Ø: 'O' })[c]).replace(/[^\x20-\x7E]/g, '');
// ADIF pour Swisslog 5 (export, synchronisation vers le PC) : champs propres à Swisslog nommés comme Swisslog les exporte lui-même
// (APP_SWISSLOG_<champ sans L_> ; P_DIPL_2 -> APP_SWISSLOG_DIPL2), dates AAAAMMJJ, champs internes de SWISSLOG Web laissés de côté
function swlAdifTag(k) { k = String(k || '').toLowerCase();
  if (/^app_(swl|on6dplog)_/.test(k) || /^app_swisslog_(qsonr|c_sp\d+|lotwstatus|eqslstatus|l_qrzlogid|p_sourceind|l_qsoseqnr|l_mycondid|l_myeventid|l_condid|l_eqsl_cfmtime|l_sat_mode|l_sat_name)$/.test(k) || ['qth_name', 'my_qth'].includes(k)) return '';
  let m; if ((m = /^app_swisslog_p_dipl_(\d+)$/.exec(k))) return 'APP_SWISSLOG_DIPL' + m[1];
  if ((m = /^app_swisslog_[lp]_(.+)$/.exec(k))) return 'APP_SWISSLOG_' + m[1].toUpperCase();
  if (k === 'qslsdate' || k === 'qslrdate' || /_qsl[sr]date$/.test(k)) return k.toUpperCase().replace(/^QSL([SR])DATE$/, 'QSL$1DATE');
  return k.toUpperCase(); }
// champs « en plus » gardés dans les fichiers pour Swisslog 5 : seulement ceux qu'il connaît (sinon fenêtre « Attribue les champs-Import » :
//  APP_…, HAMLOGONLINE_…, SAT_MODE, …_QSO_UPLOAD_…, DISTANCE… sont laissés de côté)
const SWL5_OK = new Set(['QSLSDATE', 'QSLRDATE', 'LOTW_QSLSDATE', 'LOTW_QSLRDATE', 'EQSL_QSLSDATE', 'EQSL_QSLRDATE', 'EMAIL', 'ADDRESS', 'STATE', 'CNTY', 'TX_PWR', 'OPERATOR', 'QSL_SENT_VIA', 'QSL_RCVD_VIA']);
const adifDay = (v) => { const x = String(v ?? '').replace(/\D/g, ''); return x.length >= 8 ? x.slice(0, 8) : String(v ?? ''); };
// envoi de tout le log à HamQTH (fichier limité à 20 Mo compressé) : des champs « en plus », seulement ceux que HamQTH garde
const HQ_KEEP = new Set(['QSLSDATE', 'QSLRDATE', 'LOTW_QSLSDATE', 'LOTW_QSLRDATE', 'EQSL_QSLSDATE', 'EQSL_QSLRDATE', 'TX_PWR', 'STATE', 'CNTY', 'QSO_DATE_OFF', 'MY_GRIDSQUARE', 'OPERATOR']);
function rowToAdif(q, opt = {}) {
  const f = (k, v) => { if (v === null || v === undefined || v === '' || !/^[A-Z][A-Z0-9_]*$/.test(k)) return ''; // nom de champ ADIF valide seulement
    v = typeof v === 'object' ? JSON.stringify(v) : String(v);
    if (opt.swl5) v = v.replace(/[^\x00-\xFF€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/gu, '?'); // fichier écrit en Windows-1252 : 1 caractère = 1 octet, sinon Swisslog 5 décale les champs
    if (opt.ascii) v = toAscii(v.replace(/[\r\n]+/g, ' ')).trim();
    return v === '' ? '' : `<${k}:${v.length}>${v} `; };
  const d = (q.qso_date || '').replace(/-/g, ''), t = (q.time_on || '').replace(/:/g, ''), te = (q.time_off || '').replace(/:/g, '');
  let s = f('CALL', q.call) + f('QSO_DATE', d) + f('TIME_ON', t) + f('TIME_OFF', te) + f('BAND', q.band) +
    f('FREQ', q.freq ? (q.freq / 1000).toFixed(6).replace(/0+$/, '').replace(/\.$/, '') : '') + f('MODE', ['FT4', 'FT2'].includes(q.mode) ? 'MFSK' : /^PAC[234]$/.test(q.mode || '') || q.mode === 'PACTOR' ? 'PAC' : q.mode) +
    f('SUBMODE', ['FT4', 'FT2'].includes(q.mode) || /^PAC[234]$/.test(q.mode || '') ? q.mode : '') + f('RST_SENT', q.rst_sent) + f('RST_RCVD', q.rst_rcvd) +
    f('NAME', q.name) + f('QTH', q.qth) + f('GRIDSQUARE', q.gridsquare) + f('PROP_MODE', q.prop_mode) + f('SAT_NAME', q.sat_name) +
    f('CONT', q.cont) + f('DXCC', q.dxcc) + f('COUNTRY', q.country) + f('CQZ', q.cqz) + f('ITUZ', q.ituz) + f('IOTA', q.iota) +
    f('WWFF_REF', q.wwff) + f('QSL_SENT', q.qsl_sent) + f('QSL_RCVD', q.qsl_rcvd) + f('LOTW_QSL_SENT', q.lotw_sent) +
    f('LOTW_QSL_RCVD', q.lotw_rcvd) + f('EQSL_QSL_SENT', q.eqsl_sent) + f('EQSL_QSL_RCVD', q.eqsl_rcvd) + f('QSL_VIA', q.qsl_via) +
    f('COMMENT', q.comment) + f('STATION_CALLSIGN', q.station_callsign) + f('MY_GRIDSQUARE', q.my_grid || stationGrid());
  // fichiers pour Swisslog 5 (synchro PC) : pas de APP_SWISSLOG_LOTW_STATUS / EQSL_STATUS, que Swisslog ne connaît pas (fenêtre « Attribue les champs-Import ») ; LOTW_QSL_SENT/RCVD suffisent
  //  ni les champs inconnus de Swisslog 5 : HAMLOGONLINE_*, HAMLOGEU_*, HAMQTH_* (statuts d'envoi aux logs en ligne) et APP_* d'autres programmes
  if (opt.swl) { if (!opt.swl5) s += f('APP_SWISSLOG_LOTW_STATUS', q.lotw_status) + f('APP_SWISSLOG_EQSL_STATUS', q.eqsl_status); if (q.extra) { try { for (const [k, v] of Object.entries(JSON.parse(q.extra))) { const t = swlAdifTag(k); if (t && (!opt.swl5 || SWL5_OK.has(t))) s += f(t, /DATE$/.test(t) ? adifDay(v) : v); } } catch (_) {} } }
  // Région « Main Land » (valeur par défaut, OZ, W, F…) : pas envoyée comme STATE aux autres programmes et logs en ligne (LoTW, QRZ… attendent un vrai état)
  else if (q.extra) { try { for (const [k, v] of Object.entries(JSON.parse(q.extra))) { const t = k.toUpperCase(); if (t === 'STATE' && String(v || '').trim() && isMainLand(q.dxcc, v)) continue; if (!opt.keep || opt.keep.has(t)) s += f(t, v); } } catch (_) {} }
  // Swisslog 7 : DOK des stations allemandes aussi dans DARC_DOK (champ ADIF officiel)
  if (!opt.swl5 && (!opt.keep || opt.keep.has('DARC_DOK')) && +q.dxcc === 230 && q.extra && !/<DARC_DOK:/i.test(s)) { try { const c = String(JSON.parse(q.extra).cnty || '').trim().toUpperCase(); if (/^[A-Z]\d{2}$|^[A-Z0-9]{2,6}$/.test(c)) s += f('DARC_DOK', c); } catch (_) {} }
  return s + '<EOR>\n';
}

// ---------------------------------------------------------------- enrichissement d'un QSO
function enrich(q) {
  const e = lookupCty(q.call);
  if (e) {
    q.country ??= e.country; q.cont ??= e.cont; q.cqz ??= e.cqz; q.ituz ??= e.ituz;
  }
  if (!q.band && q.freq) q.band = bandOf(q.freq);
  q.station_callsign ||= stationCall();
  q.my_grid ||= stationGrid();
  try { const x = frRegionFill(q); if (x !== undefined) q.extra = x; } catch (_) {}
  return q;
}
// Swisslog 7 : région française remplie d'office (champ Région) pour les stations F (et TK) quand le n° DDFM (département) est indiqué
const FR_REGIONS = [ // [abréviation, nom, départements]
  ['ARA', 'Auvergne-Rhône-Alpes', '01 03 07 15 26 38 42 43 63 69 73 74'], ['BFC', 'Bourgogne-Franche-Comté', '21 25 39 58 70 71 89 90'],
  ['BRE', 'Bretagne', '22 29 35 56'], ['CVL', 'Centre-Val de Loire', '18 28 36 37 41 45'], ['COR', 'Corse', '20 2A 2B'],
  ['GES', 'Grand Est', '08 10 51 52 54 55 57 67 68 88'], ['HDF', 'Hauts-de-France', '02 59 60 62 80'], ['IDF', 'Île-de-France', '75 77 78 91 92 93 94 95'],
  ['NOR', 'Normandie', '14 27 50 61 76'], ['NAQ', 'Nouvelle-Aquitaine', '16 17 19 23 24 33 40 47 64 79 86 87'], ['OCC', 'Occitanie', '09 11 12 30 31 32 34 46 48 65 66 81 82'],
  ['PDL', 'Pays de la Loire', '44 49 53 72 85'], ['PAC', 'Provence-Alpes-Côte d’Azur', '04 05 06 13 83 84']];
const FR_DEP = new Map(); for (const r of FR_REGIONS) for (const d of r[2].split(' ')) FR_DEP.set(d, r);
const frNorm = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/gi, '').toUpperCase();
let ddfmKey = null;
function ddfmField() { // champ du QSO qui contient le n° DDFM (définition de la statistique DDFM dans Swlstat)
  if (ddfmKey && Date.now() - ddfmKey.t < 600000) return ddfmKey.v;
  let v = null; try { const f = statdb.findDef(sdbOpen(), 'DDFM'); const F = f && String(f.def.FIELD || '').replace(/^.*\./, '').toUpperCase(); const m = F && F.match(/^P_DIPL_(\d+)$/);
    if (F) v = { k: m ? 'app_swisslog_p_dipl_' + m[1] : F === 'P_REGION' ? 'state' : F === 'P_SUB_REGION' ? 'cnty' : F.toLowerCase(), start: +f.def.KEYSTART || 0, len: +f.def.KEYLENGTH || 0 }; } catch (_) {}
  ddfmKey = { t: Date.now(), v }; return v;
}
// renvoie le nouvel extra (texte JSON) si la région a été remplie, sinon undefined
// la région vaut-elle « Main Land » (valeur par défaut du champ Région, la première de la liste du pays) ? Elle peut alors être remplacée par la vraie
function isMainLand(code, v) {
  v = String(v || '').trim(); if (!v) return true; if (/^main\s*land$/i.test(v)) return true;
  try { if (swlctry.ok && +code) { const g = swlctry.regionsOf(+code)[0]; return !!(g && g.abbr === v && /main\s*land/i.test(g.name || '')); } } catch (_) {}
  return false;
}
function frRegionFill(q) {
  const code = +q.dxcc || 0; let cty = code;
  if (!cty) { const e = lookupCty(q.call); if (!e || !/^(F|TK)$/.test(String(e.pfx || '').toUpperCase())) return undefined; cty = /^TK/.test(e.pfx) ? 214 : 227; }
  if (cty !== 227 && cty !== 214) return undefined;
  let x = {}; try { x = q.extra ? JSON.parse(q.extra) : {}; } catch (_) { return undefined; }
  const st = String((x && x.state) || '').trim(); // région déjà remplie : on n'y touche pas — sauf « Main Land » (F, TK : valeur par défaut)
  if (!x || typeof x !== 'object' || (st && !/^(F|TK|MAIN\s*LAND)$/i.test(st))) return undefined;
  const def = ddfmField(), raw = def ? String(x[def.k] ?? '') : String(x.cnty ?? '');
  let v = def && def.start ? raw.substr(def.start - 1, def.len || undefined) : raw;
  const m = String(v).toUpperCase().match(/(?:^|[^0-9A-Z])(2[AB]|\d{1,2})(?:[^0-9]|$)/) || String(v).toUpperCase().match(/^(2[AB]|\d{1,2})/);
  if (!m) return undefined;
  const dep = /^\d$/.test(m[1]) ? '0' + m[1] : m[1], r = cty === 214 ? FR_DEP.get('20') : FR_DEP.get(dep); if (!r) return undefined;
  let val = r[1];
  try { if (swlctry.ok) { const l = swlctry.regionsOf(cty), n = frNorm(r[1]); const hit = l.find((g) => frNorm(g.abbr) === r[0] || frNorm(g.name) === n) || l.find((g) => frNorm(g.name).startsWith(n.slice(0, 8))); if (hit) val = hit.abbr; } } catch (_) {}
  x.state = val; return JSON.stringify(x);
}
const cols = FIELDS.join(',');
function bindRow(q) { const o = {}; for (const f of FIELDS) o[f] = q[f] ?? null; return o; }
// qui a ouvert le carnet (navigateur, système, adresse) : montré aux autres pages dans l'avertissement « le carnet ouvert est maintenant… »
let OPEN_BY = null;
function whoReq(req) { const ua = String(req.headers['user-agent'] || ''), ip = String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim().replace(/^::ffff:/, '');
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'navigateur';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone / iPad' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  return { br, os, ip, local: !!WINPC && /^(127\.|::1$|localhost)/.test(ip) }; }
// DME (communes espagnoles) : code INE à 5 chiffres, avec ses zéros en tête (3456 → 03456), comme Swisslog 7 et la liste officielle (INF_DME).
// Champ de la statistique DME dans la base des statistiques (P_DIPL_4 d'habitude). Des déclencheurs SQLite corrigent chaque QSO enregistré
// (saisie, import ADIF, synchronisation, reprise d'une base Swisslog) ; les QSO déjà dans le carnet sont corrigés à l'ouverture.
let DME_KEY = null;
function dmeKey() { if (DME_KEY) return DME_KEY; let k = 'app_swisslog_p_dipl_4';
  try { const s = sdbOpen(); for (const t of ['PRIV_STAT', 'STD_STAT']) { let r = null; try { r = s.prepare(`SELECT FIELD FROM ${t} WHERE UPPER(DESCTABLE) = 'INF_DME'`).get(); } catch (_) {} const m = r && String(r.FIELD || '').replace(/^.*\./, '').toUpperCase().match(/^P_DIPL_(\d+)$/); if (m) { k = 'app_swisslog_p_dipl_' + m[1]; break; } } DME_KEY = k; } catch (_) {}
  return k; }
function dmeFix(d) {
  const k = dmeKey(), P = `'$.${k}'`, short = (e) => `json_valid(${e}) AND (json_type(${e}, ${P}) = 'integer' OR (json_type(${e}, ${P}) = 'text' AND length(json_extract(${e}, ${P})) BETWEEN 1 AND 4 AND json_extract(${e}, ${P}) NOT GLOB '*[^0-9]*'))`;
  const set = `json_set(extra, ${P}, substr('00000' || json_extract(extra, ${P}), -5))`;
  d.exec(`DROP TRIGGER IF EXISTS qso_dme_ins; DROP TRIGGER IF EXISTS qso_dme_upd;
    CREATE TRIGGER qso_dme_ins AFTER INSERT ON qso WHEN ${short('NEW.extra')} BEGIN UPDATE qso SET extra = ${set} WHERE id = NEW.id; END;
    CREATE TRIGGER qso_dme_upd AFTER UPDATE OF extra ON qso WHEN ${short('NEW.extra')} BEGIN UPDATE qso SET extra = ${set} WHERE id = NEW.id; END;`);
  const n = d.prepare(`UPDATE qso SET extra = ${set} WHERE ${short('extra')}`).run().changes; if (n) console.log(`DME : ${n} QSO corrigé(s) (zéros en tête, 5 chiffres)`);
  return n;
}
function openDb(name) {
  if (!NAME_RE.test(name)) throw new Error('Nom de carnet invalide (lettres, chiffres, - et _ seulement)');
  const d = new DatabaseSync(dbFile(name));
  d.exec(SCHEMA);
  if (db) try { db.close(); } catch (_) {}
  db = d; dbName = name; cfgCache = null;
  // QSO déjà dans le carnet : QO-100 par défaut (QRG ≥ 2 400 000 kHz, SAT_MODE / SAT_NAME vides)
  try { const n = db.prepare("UPDATE qso SET prop_mode = COALESCE(NULLIF(prop_mode, ''), 'SAT'), sat_name = COALESCE(NULLIF(sat_name, ''), 'QO-100') WHERE freq >= 2400000 AND (IFNULL(prop_mode, '') = '' OR IFNULL(sat_name, '') = '')").run().changes; if (n) console.log(`QO-100 : ${n} QSO complétés (SAT / QO-100)`); } catch (e) { console.log('QO-100 : ' + e.message); }
  insertStmt = db.prepare(`INSERT INTO qso (${cols}) VALUES (${FIELDS.map((f) => ':' + f).join(',')})`);
  try { ensureUids(db); } catch (e) { console.log('identifiants des QSO : ' + e.message); }
  setTimeout(() => { if (dbName === name) try { dxccUpperFix(db); } catch (_) {} }, 0);
  setTimeout(() => { if (dbName === name) try { dmeFix(db); } catch (e) { console.log('DME : ' + e.message); } }, 0);
  setTimeout(() => { if (dbName === name) try { convert5118(db); } catch (e) { console.log('Swisslog 5.118 (DEE / LLOTA) : ' + e.message); } }, 0); // après le démarrage (base des statistiques prête)
  fs.writeFileSync(CURRENT, name);
  try { sse('carnet', { name, pending: pendingCount(), by: OPEN_BY, at: new Date().toISOString() }); } catch (_) {} OPEN_BY = null; // toutes les pages ouvertes (autres onglets, autres appareils) suivent le changement de carnet
}
// aucun carnet ouvert : base vide en mémoire (rien n'y est gardé), nom de carnet vide ; les QSO reçus vont dans qso-en-attente.adi
function closeDb() {
  if (db) try { db.close(); } catch (_) {}
  db = new DatabaseSync(':memory:'); db.exec(SCHEMA); dbName = ''; cfgCache = null;
  insertStmt = db.prepare(`INSERT INTO qso (${cols}) VALUES (${FIELDS.map((f) => ':' + f).join(',')})`);
  try { fs.writeFileSync(CURRENT, ''); } catch (_) {}
  try { sse('carnet', { name: '' }); } catch (_) {}
}
function pendingCount() { try { return (fs.readFileSync(PENDING, 'utf8').match(/<eor>/gi) || []).length; } catch (_) { return 0; } }
function listDbs() {
  return fs.readdirSync(DATA).filter((f) => f.endsWith('.db') && NAME_RE.test(f.slice(0, -3)))
    .map((f) => {
      const st = fs.statSync(path.join(DATA, f)), name = f.slice(0, -3);
      let qsos = null, call = null;
      try { if (name === dbName && db) { qsos = db.prepare('SELECT COUNT(*) n FROM qso').get().n; call = stationCall(); } else { const t = new DatabaseSync(path.join(DATA, f), { readOnly: true }); try { qsos = t.prepare('SELECT COUNT(*) n FROM qso').get().n; try { const r = t.prepare("SELECT v FROM meta WHERE k='station_call'").get(); call = r ? r.v : MY_CALL; } catch (_) {} } finally { t.close(); } } } catch (_) {}
      return { name, size: st.size, mtime: st.mtime, qsos, call, file: path.join(DATA, f) };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}
// ---------------------------------------------------------------- sauvegardes compressées (dossier data/sauvegardes)
const BACKUP_DIR = path.join(DATA, 'sauvegardes');
fs.mkdirSync(BACKUP_DIR, { recursive: true });
const BK_RE = /^[\w.-]{1,120}$/;
const jobs = new Map();
function backupFiles(base) {
  if (fs.existsSync(path.join(BACKUP_DIR, base))) return [base];
  return fs.readdirSync(BACKUP_DIR).filter((x) => x.startsWith(base + '.') && /\.\d{3}$/.test(x) && x.slice(0, -4) === base).sort();
}
const backupExists = (base) => backupFiles(base).length > 0;
function listBackups() {
  const names = new Set();
  for (const x of fs.readdirSync(BACKUP_DIR)) {
    if (x.startsWith('.') || x.endsWith('.json') || x.endsWith('.part')) continue;
    names.add(/\.\d{3}$/.test(x) ? x.slice(0, -4) : x);
  }
  return [...names].map((base) => {
    const files = backupFiles(base);
    let meta = {}; try { meta = JSON.parse(fs.readFileSync(path.join(BACKUP_DIR, base + '.json'), 'utf8')); } catch (_) {}
    const st = files.map((f) => fs.statSync(path.join(BACKUP_DIR, f)));
    return { name: base, files, size: st.reduce((a, b) => a + b.size, 0), mtime: st.length ? st[0].mtime : null, ...meta };
  }).sort((a, b) => String(b.mtime).localeCompare(String(a.mtime)));
}
async function runBackup(job, { carnet, name, format, description, segMo }) {
  const tmp = path.join(DATA, `.bk-${job.id}.db`);
  // 1. copie cohérente du carnet (même pendant l'utilisation)
  const src = carnet === dbName ? db : new DatabaseSync(dbFile(carnet));
  try { src.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`); } finally { if (src !== db) src.close(); }
  const t = new DatabaseSync(tmp, { readOnly: true }); const qsos = t.prepare('SELECT COUNT(*) n FROM qso').get().n; t.close();
  // 2. compression gzip avec progression
  job.phase = 'compression'; job.pct = 10;
  const total = fs.statSync(tmp).size; let done = 0;
  const target = path.join(BACKUP_DIR, name);
  for (const f of backupFiles(name)) fs.rmSync(path.join(BACKUP_DIR, f), { force: true });
  if (format === 'zip') {
    // ZIP : s'ouvre d'un double-clic sous Windows comme sous Linux ; contient <carnet>.db tel quel
    await zipFile(tmp, target + '.part', carnet + '.db', (r, tot) => { job.pct = 10 + Math.round((r / tot) * 85); });
  } else {
    const rd = fs.createReadStream(tmp, { highWaterMark: 1 << 20 });
    rd.on('data', (c) => { done += c.length; job.pct = 10 + Math.round((done / total) * 85); });
    await pipeline(rd, zlib.createGzip({ level: 6 }), fs.createWriteStream(target + '.part'));
  }
  fs.rmSync(tmp, { force: true });
  fs.renameSync(target + '.part', target);
  // 3. découpage éventuel en segments
  let files = [name];
  if (segMo) {
    job.phase = 'découpage';
    const buf = fs.readFileSync(target), seg = segMo * 1048576;
    if (buf.length > seg) {
      files = [];
      for (let i = 0, k = 1; i < buf.length; i += seg, k++) { const fn = `${name}.${String(k).padStart(3, '0')}`; fs.writeFileSync(path.join(BACKUP_DIR, fn), buf.subarray(i, i + seg)); files.push(fn); }
      fs.rmSync(target);
    }
  }
  const meta = { carnet, description, format, created: new Date().toISOString(), qsos, dbSize: total, segmented: files.length > 1 };
  fs.writeFileSync(path.join(BACKUP_DIR, name + '.json'), JSON.stringify(meta, null, 1));
  Object.assign(job, { phase: 'terminé', pct: 100, files, qsos, size: files.reduce((a, f) => a + fs.statSync(path.join(BACKUP_DIR, f)).size, 0), dbSize: total });
  setTimeout(() => jobs.delete(job.id), 3600e3);
}
// ---------------------------------------------------------------- import d'une base Swisslog (Fichier › Importation QSO's › BD SWISSLOG)
const DXCC_JSON = path.join(DATA, 'dxcc-swisslog.json');
// bases Access (.mdb) : lues avec mdbtools, présent sur le serveur Linux du log en ligne mais pas sur la version PC
const MDB_MSG = WINPC ? 'Version PC : les bases Access (.mdb) de Swisslog ne peuvent pas être lues ici. Faites cette opération dans le log en ligne : le résultat (QSO, base des statistiques, informations des diplômes) arrive ensuite sur ce PC par la synchronisation.'
  : 'mdbtools absent du serveur : sudo apt install -y mdbtools sqlite3';
const fileKind = (f) => {
  const b = Buffer.alloc(32); const fd = fs.openSync(f, 'r'); fs.readSync(fd, b, 0, 32, 0); fs.closeSync(fd);
  if (b.toString('latin1', 0, 16) === 'SQLite format 3\0') return 'sqlite';
  if (b.toString('latin1', 4, 19) === 'Standard Jet DB' || b.toString('latin1', 4, 19) === 'Standard ACE DB') return 'mdb';
  return null;
};
// enregistre le corps de la requête directement dans un fichier (bases de plusieurs centaines de Mo)
function saveBody(req, file, limit = 2 * 1024 ** 3) {
  return new Promise((ok, ko) => {
    const w = fs.createWriteStream(file); let n = 0;
    req.on('data', (c) => { n += c.length; if (n > limit) { ko(new Error('fichier trop gros')); req.destroy(); w.destroy(); } });
    req.pipe(w); w.on('finish', () => ok(n)); w.on('error', ko); req.on('error', ko);
  });
}
// une seule source Swisslog à la fois (fenêtre BD SWISSLOG) ; tâches : chargement, lecture, import
const { Worker } = require('node:worker_threads');
let swl = null; // { dir, name, kind, file (sqlite), info, job }
const SWL_TABLES = ['LOGBOOK', 'PQTH', 'BANDS', 'MODES', 'MYQTH'];
function swlClear() { if (swl) fs.rm(swl.dir, { recursive: true, force: true }, () => {}); swl = null; }
const swlBusy = () => !!(swl && swl.job && !['terminé', 'erreur'].includes(swl.job.phase));
function swlWorker(job, data) {
  return new Promise((ok, ko) => {
    const w = new Worker(path.join(__dirname, 'lib', 'swl-worker.js'), { workerData: data });
    w.on('message', (m) => {
      if (m.type === 'progress') { job.n = m.n; job.total = m.total; job.pct = Math.round((m.n / Math.max(1, m.total)) * 100); }
      else if (m.type === 'log') job.log.push(m.m);
      else if (m.type === 'done') ok(m.r);
      else if (m.type === 'error') ko(new Error(m.m));
    });
    w.on('error', ko);
    w.on('exit', (c) => { if (c !== 0) ko(new Error('tâche interrompue')); });
  });
}
function swlData(extra) {
  let dxccMap = null; try { dxccMap = Object.entries(JSON.parse(fs.readFileSync(DXCC_JSON, 'utf8'))); } catch (_) {}
  return { src: swl.file, data: DATA, dxccMap, ...extra };
}
// ---------------------------------------------------------------- import de lignes déjà découpées (CSV, Cabrillo, dBase, table Access)
// session : le contrôle des doublons « par exemplaire » se fait sur tout le fichier, même envoyé en plusieurs morceaux
const rowSessions = new Map();
const T6Q = "(CASE WHEN length(time_on)=5 THEN time_on||':00' ELSE time_on END)";
function normRow(r) {
  const q = {}, x = {};
  for (const [k0, v0] of Object.entries(r || {})) {
    if (v0 === null || v0 === undefined || String(v0).trim() === '') continue;
    const k = String(k0).toLowerCase().trim(), v = typeof v0 === 'string' ? v0.trim() : v0;
    if (k === 'id' || k === 'extra') continue;
    if (FIELDS.includes(k)) q[k] = v; else if (/^[a-z0-9_]{1,40}$/.test(k)) x[k] = String(v);
  }
  if (q.call) q.call = String(q.call).toUpperCase().replace(/\s+/g, '');
  if (q.mode) q.mode = String(q.mode).toUpperCase();
  if (q.band) q.band = String(q.band).toLowerCase().replace(/\s+/g, '');
  if (q.gridsquare) q.gridsquare = String(q.gridsquare).toUpperCase();
  if (q.freq !== undefined) { q.freq = parseFloat(String(q.freq).replace(',', '.')); if (!Number.isFinite(q.freq)) delete q.freq; }
  for (const k of ['cqz', 'ituz', 'dxcc']) if (q[k] !== undefined) { q[k] = parseInt(q[k], 10); if (!Number.isFinite(q[k])) delete q[k]; }
  for (const k of ['qsl_sent', 'qsl_rcvd', 'lotw_sent', 'lotw_rcvd', 'eqsl_sent', 'eqsl_rcvd']) if (q[k] !== undefined) {
    const v = String(q[k]).trim().toUpperCase(); q[k] = /^(Y|YES|O|OUI|1|-1|TRUE|VRAI|X)$/.test(v) ? 'Y' : /^[RQIV]$/.test(v) ? v : 'N';
  }
  if (!q.band && q.freq) q.band = bandOf(q.freq);
  if (Object.keys(x).length) q.extra = JSON.stringify(x);
  return q;
}
const fileSize = (f) => { try { return fs.statSync(f).size; } catch (_) { return 0; } };
const dbSize = (n) => fileSize(dbFile(n)) + fileSize(dbFile(n) + '-wal');
{
  for (const ext of ['', '-wal', '-shm']) { try { fs.rmSync(dbFile('') + ext, { force: true }); } catch (_) {} } // « .db » sans nom : jamais un vrai carnet (créé par erreur pendant qu'aucun carnet n'était ouvert)
  let start = fs.existsSync(CURRENT) ? fs.readFileSync(CURRENT, 'utf8').trim() : '';
  if (!start) {
    // 1er démarrage de la v0.2 : l'ancien log.db devient le carnet de l'indicatif
    start = MY_CALL;
    if (fs.existsSync(dbFile('log')) && !fs.existsSync(dbFile(start)))
      for (const ext of ['', '-wal', '-shm']) if (fs.existsSync(dbFile('log') + ext)) fs.renameSync(dbFile('log') + ext, dbFile(start) + ext);
  }
  // version PC : aucun carnet au démarrage, sauf juste après une mise à jour automatique (on rouvre le carnet qui était ouvert)
  let reopen = null; try { let r = null; try { r = JSON.parse(fs.readFileSync(path.join(DATA, 'reopen.json'), 'utf8')); } catch (_) {} fs.rmSync(path.join(DATA, 'reopen.json'), { force: true }); if (r && r.carnet && NAME_RE.test(r.carnet) && Date.now() - (+r.at || 0) < 20 * 60e3 && fs.existsSync(dbFile(r.carnet))) reopen = r.carnet; } catch (_) {}
  if (WINPC) { if (reopen) openDb(reopen); else closeDb(); } else openDb(NAME_RE.test(start) ? start : MY_CALL);
}


// ---------------------------------------------------------------- base des statistiques (Swlstat) : DATA/swlstat.db
const STATDB = path.join(DATA, 'swlstat.db');
const STAT_OFFICIAL = path.join(DATA, '.swlstat-official.sqlite');
let sdb = null, statJob = null;
const sdbOpen = () => (sdb || (sdb = statdb.open(STATDB)));
const sdbClose = () => { if (sdb) { try { sdb.close(); } catch (_) {} sdb = null; } };
// charge une base Swlstat (.mdb ou SQLite) : STD_STAT remplacée (statistiques privées gardées) ou PRIV_STAT reprise
function loadStatSource(dir, raw, kind, name, after) {
  const job = statJob = { phase: kind === 'mdb' ? 'conversion' : 'copie', pct: 0, text: '', warnings: [], name };
      (async () => {
        let src = raw;
        if (kind === 'mdb') { src = path.join(dir, 'source.sqlite'); await convertMdb(raw, src, null, (t, i, n) => { job.pct = Math.round(((i - 1) / n) * 100); job.text = `Conversion de la table ${t} (${i}/${n})…`; }, job.warnings); }
        job.phase = 'copie'; job.text = 'Enregistrement de la base des statistiques…';
        const { DatabaseSync } = require('node:sqlite');
        const t = new DatabaseSync(src); const hasStd = statdb.tableExists(t, 'STD_STAT'), hasPriv = statdb.tableExists(t, 'PRIV_STAT'); t.close();
        if (hasStd) {
          const tmp = STATDB + '.nouveau';
          sdbClose();
          const old = fs.existsSync(STATDB) ? STATDB + '.avant-' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) : null;
          if (old) fs.renameSync(STATDB, old);
          try { const r = statdb.buildFrom(src, tmp, old); fs.renameSync(tmp, STATDB); job.result = `Base des statistiques chargée : ${r.tables} tables` + (r.priv ? `, ${r.priv} statistiques privées gardées` : '');
            if (name === 'Swlstat.zip') try { fs.copyFileSync(src, STAT_OFFICIAL); } catch (_) {} } // copie officielle : sert à mettre à jour les logs des inscrits
          catch (e) { if (old) fs.renameSync(old, STATDB); throw e; }
        } else if (hasPriv) {
          const r = statdb.mergePrivate(sdbOpen(), src); job.result = `${r.stats} statistiques privées reprises` + (r.tables ? ` (${r.tables} tables d’information)` : '');
        } else throw new Error('ni STD_STAT (Swlstat.mdb) ni PRIV_STAT (carnet Swisslog) dans cette base');
        Object.assign(job, { phase: 'terminé', pct: 100, text: '' });
      })().catch((e) => { job.phase = 'erreur'; job.error = e.message; }).finally(() => { fs.rm(dir, { recursive: true, force: true }, () => {}); if (after) after(job); });
  return job;
}
// Outils › Mise à jour de la base de données statistiques : Swlstat.zip du site de Swisslog (comme Swisslog)
const STATV_FILE = path.join(DATA, 'swlstat-version.json');
const statVersion = () => { try { return JSON.parse(fs.readFileSync(STATV_FILE, 'utf8')); } catch (_) { return {}; } };
// version PC : base des statistiques, table des pays et listes reprises tout de suite du log en ligne (pas de lecture des .mdb sur le PC)
async function pcRefPull() {
  const c = mirrorConf(); if (!c.url || !c.key) throw new Error('La synchronisation avec le log en ligne n’est pas réglée (Fichier › Synchronisation) : sur la version PC, ces données viennent du log en ligne.');
  const st = {}; await mirrorFiles(c, st); mirrorSave({ ...mirrorConf(), filesAt: new Date().toISOString() }); return st.files || [];
}
async function statUpdateOnline() {
  if (statJob && statJob.phase !== 'terminé' && statJob.phase !== 'erreur') throw new Error('Un chargement est déjà en cours');
  if (WINPC) { const job = statJob = { phase: 'téléchargement', pct: 30, text: 'Reprise de la base des statistiques du log en ligne…', warnings: [], name: 'log en ligne' };
    pcRefPull().then((f) => Object.assign(job, { phase: 'terminé', pct: 100, result: f.length ? `Reçu du log en ligne : ${f.join(', ')}` : 'Déjà à jour : même base des statistiques que le log en ligne (pour une base plus récente, mettez-la d’abord à jour dans le log en ligne)' }))
      .catch((e) => Object.assign(job, { phase: 'erreur', error: e.message })); return; }
  if (!mdbAvailable()) throw new Error(MDB_MSG);
  const job0 = statJob = { phase: 'téléchargement', pct: 0, text: 'Téléchargement de Swlstat.zip…', warnings: [], name: 'Swlstat.zip' };
  (async () => {
    const r = await fetch('https://www.swisslogforwindows.com/Download/Swlstat.zip', { signal: AbortSignal.timeout(600000) }); if (!r.ok) throw new Error('swisslogforwindows.com : HTTP ' + r.status);
    const lm = r.headers.get('last-modified'), buf = Buffer.from(await r.arrayBuffer()); job0.pct = 20;
    const z = unzipFirst(buf, /\.mdb$/i); if (!/\.mdb$/i.test(z.name || '')) throw new Error('Swlstat.mdb absent de Swlstat.zip');
    const dir = path.join(DATA, '.stat-' + Date.now().toString(36)); fs.mkdirSync(dir, { recursive: true }); const raw = path.join(dir, 'source'); fs.writeFileSync(raw, z.data);
    loadStatSource(dir, raw, 'mdb', 'Swlstat.zip', (j) => { if (j.phase === 'terminé') fs.writeFileSync(STATV_FILE, JSON.stringify({ date: lm ? new Date(lm).toISOString() : new Date().toISOString(), loaded: new Date().toISOString() })); });
  })().catch((e) => { job0.phase = 'erreur'; job0.error = e.message; });
}
function statInfo() {
  const d = sdbOpen(); const l = statdb.list(d);
  return { version: statVersion(), file: STATDB, std: l.filter((x) => x.type === 'S').length, priv: l.filter((x) => x.type === 'P').length, stats: l, job: statJob, mdbtools: mdbAvailable() };
}

// ---------------------------------------------------------------- mise à jour automatique des données Swisslog (chaque nuit)
// table des pays (Swlctry.zip) et base des statistiques avec les listes de membres / références (Swlstat.zip) : rechargées quand
// swisslogforwindows.com en publie une nouvelle (date « Last-Modified »), puis e-mail à l'administrateur. Logs des inscrits : à leur ouverture.
const AUTOUPD_FILE = path.join(DATA, 'autoupdate.json');
const autoConf = () => { try { return { enabled: true, ...JSON.parse(fs.readFileSync(AUTOUPD_FILE, 'utf8')) }; } catch (_) { return { enabled: true }; } };
const autoSave = (c) => fs.writeFileSync(AUTOUPD_FILE, JSON.stringify(c, null, 1));
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return {}; } };
async function remoteDate(url) { const r = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(60000) }); if (!r.ok) throw new Error(`${url.split('/').pop()} : HTTP ${r.status}`); const lm = r.headers.get('last-modified'); return lm ? new Date(lm) : null; }
let autoRunning = null;
function autoUpdate(why = 'nuit') {
  if (autoRunning) return autoRunning;
  autoRunning = (async () => {
    const done = [], errors = [], c = autoConf();
    if (WINPC) c.note = 'version PC : table des pays, statistiques et listes de membres reçues du log en ligne par la synchronisation (une fois par jour)';
    else if (!mdbAvailable()) errors.push('mdbtools absent du serveur');
    else {
      try { const d = await remoteDate('https://www.swisslogforwindows.com/Download/Swlctry.zip'), cur = readJson(CTRYV_FILE).date;
        if (d && (!cur || d > new Date(cur)) && !(ctryJob && !ctryJob.done)) { await ctryUpdateOnline().promise; done.push(`table des pays (${d.toISOString().slice(0, 10)})`); } }
      catch (e) { errors.push('table des pays : ' + e.message); }
      try { const d = await remoteDate('https://www.swisslogforwindows.com/Download/Swlstat.zip'), cur = statVersion().date;
        if (d && (!cur || d > new Date(cur))) {
          await statUpdateOnline(); for (let i = 0; i < 1800 && !['terminé', 'erreur'].includes(statJob.phase); i++) await new Promise((r) => setTimeout(r, 1000));
          if (statJob.phase !== 'terminé') throw new Error(statJob.error || 'délai dépassé');
          const dates = readJson(AWINFO_FILE); for (const x of awinfoList()) if (x.present) dates[x.table] = new Date().toISOString(); fs.writeFileSync(AWINFO_FILE, JSON.stringify(dates));
          done.push(`base des statistiques et listes de membres / références (${d.toISOString().slice(0, 10)})`);
          const names = memberDefsAll().filter((x) => x.present).map((x) => x.name); if (names.length) { const mj = memberUpdate(names); for (let i = 0; i < 3600 && !mj.done; i++) await new Promise((r) => setTimeout(r, 1000)); done.push(`numéros de membre / références recopiés dans les QSO et le Callbook (${names.length} statistiques)`); } } }
      catch (e) { errors.push('base des statistiques : ' + e.message); }
    }
    Object.assign(c, { last: new Date().toISOString(), why, done, errors }); autoSave(c);
    if ((done.length || (errors.length && why === 'nuit')) && tenants && smtpOk() && tenants.conf().adminEmail) // au lancement : e-mail seulement si quelque chose a été mis à jour
      mailTo(tenants.conf().adminEmail, `SWISSLOG Web : mise à jour automatique des données${errors.length ? ' (erreur)' : ''}`,
        `Mise à jour automatique des données Swisslog (${baseUrlConf() || 'SWISSLOG Web'}) :\n\n` + (done.length ? 'Mis à jour :\n- ' + done.join('\n- ') + '\n\n' : 'Rien de nouveau.\n\n') + (errors.length ? 'Erreurs :\n- ' + errors.join('\n- ') + '\n\n' : '') +
        'Les logs des inscrits reçoivent ces données à leur prochaine ouverture.\n73\n').catch(() => {});
    return c;
  })().finally(() => { autoRunning = null; });
  return autoRunning;
}
const baseUrlConf = () => readJson(AUTOUPD_FILE).url || '';
// chaque nuit vers 03:30 (heure de Bruxelles), une fois par jour ; seulement dans le log du propriétaire
if (!TENANT) setInterval(() => { const c = autoConf(); if (!c.enabled) return;
  const now = new Date(), be = new Date(now.toLocaleString('en-US', { timeZone: 'Europe/Brussels' })), day = be.toISOString().slice(0, 10);
  if (be.getHours() === 3 && be.getMinutes() >= 30 && (c.last ? new Date(new Date(c.last).toLocaleString('en-US', { timeZone: 'Europe/Brussels' })).toISOString().slice(0, 10) : '') !== day) autoUpdate('nuit').catch(() => {}); }, 5 * 60e3).unref();
// ---------------------------------------------------------------- DX NEWS : expéditions annoncées (NG3K, Announced DX Operations, flux RSS), pour le bandeau défilant
const DXNEWS_FILE = path.join(DATA, 'dxnews.json'), MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const xmlText = (s) => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/\s+/g, ' ').trim();
function parseAdxo(xml) {
  const out = [];
  for (const it of String(xml).match(/<item>[\s\S]*?<\/item>/gi) || []) {
    const tag = (t) => { const m = it.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`, 'i')); return m ? xmlText(m[1]) : ''; };
    const title = tag('title'), link = tag('link'), desc = tag('description');
    // dates « Oct 25, 2026 - Dec 20, 2026 » (année parfois absente au début)
    const ds = [...(title + ' ' + desc).matchAll(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})(?:,?\s*(\d{4}))?/g)].slice(0, 2);
    if (ds.length < 1) continue;
    const yEnd = +(ds[1] && ds[1][3]) || +ds[0][3] || new Date().getUTCFullYear();
    const mk = (m, y) => new Date(Date.UTC(y, MON[m[1].slice(0, 3).toLowerCase()], +m[2]));
    const end = mk(ds[1] || ds[0], yEnd); let start = mk(ds[0], +ds[0][3] || yEnd); if (start > end) start = mk(ds[0], yEnd - 1);
    let call = (link.match(/\/db\/([A-Z0-9/]+)/i) || [])[1] || ((title.match(/--\s*([A-Z0-9]+[0-9][A-Z0-9/]*)/i) || [])[1]) || '';
    const country = (title.split(/:|--/)[0] || '').trim(), qsl = (title.match(/QSL\s*via:?\s*(.+?)\s*(?:--|$)/i) || [])[1] || '';
    if (!call) continue;
    out.push({ call: call.toUpperCase(), country, start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10), qsl: qsl.trim(), info: desc.slice(0, 300) });
  }
  return out;
}
let dxnewsBusy = null;
async function dxnewsGet() {
  const c = readJson(DXNEWS_FILE);
  if (c.at && Date.now() - Date.parse(c.at) < 6 * 3600e3 && Array.isArray(c.items)) return c;
  if (!dxnewsBusy) dxnewsBusy = (async () => {
    try { const r = await fetch('https://www.ng3k.com/adxo.xml', { signal: AbortSignal.timeout(30000), headers: { 'User-Agent': `SWISSLOG-Web/${VERSION}` } }); if (!r.ok) throw new Error('HTTP ' + r.status);
      const items = parseAdxo(await r.text()); if (!items.length) throw new Error('flux vide'); const o = { at: new Date().toISOString(), items }; fs.writeFileSync(DXNEWS_FILE, JSON.stringify(o)); return o; }
    catch (e) { console.error('DX News (NG3K) :', e.message); return { ...c, error: e.message }; }
  })().finally(() => { dxnewsBusy = null; });
  return dxnewsBusy;
}
// au lancement de SWISSLOG Web (démarrage du serveur, puis ouverture du programme dans le navigateur, au plus une fois par heure) :
// y a-t-il une base des statistiques / table des pays plus récente ? Log en ligne : Swlstat.zip / Swlctry.zip du site de Swisslog (date « Last-Modified »).
// Version PC : fichiers du log en ligne plus récents que ceux du PC. Rien n'est retéléchargé si c'est déjà à jour.
let refCheckAt = 0, refCheckRun = null;
function refCheck(why) {
  if (TENANT || refCheckRun || Date.now() - refCheckAt < 3600e3) return refCheckRun;
  refCheckAt = Date.now();
  refCheckRun = (async () => {
    if (WINPC) { const c = mirrorConf(); if (!c.url || !c.key) return; const f = await pcRefPull(); if (f.length) console.log(`Données de référence reçues du log en ligne (${why}) : ${f.join(', ')}`); return; }
    if (!autoConf().enabled) return;
    const r = await autoUpdate(why); if (r && r.done && r.done.length) sse('refdata', { files: r.done });
  })().catch((e) => console.error('vérification des mises à jour (' + why + ') :', e.message)).finally(() => { refCheckRun = null; });
  return refCheckRun;
}
setTimeout(() => refCheck('démarrage'), +(process.env.SWL_REFCHECK_DELAY || 45e3)).unref();
// logs des inscrits : à l'ouverture, reprise des données plus récentes du log principal (les statistiques privées de l'inscrit sont gardées)
function tenantSync(dir) {
  try { const mine = readJson(CTRYV_FILE), theirs = readJson(path.join(dir, 'swlctry-version.json'));
    if (fs.existsSync(CTRYDB) && mine.date && (!theirs.date || new Date(mine.date) > new Date(theirs.date))) { fs.copyFileSync(CTRYDB, path.join(dir, 'swlctry.db')); fs.writeFileSync(path.join(dir, 'swlctry-version.json'), JSON.stringify(mine)); } } catch (e) { console.error('tenantSync pays :', e.message); }
  try { const mine = statVersion(), tf = path.join(dir, 'swlstat-version.json'), theirs = readJson(tf), tdb = path.join(dir, 'swlstat.db');
    if (fs.existsSync(STAT_OFFICIAL) && mine.date && fs.existsSync(tdb) && theirs.date && new Date(mine.date) > new Date(theirs.date)) {
      const tmp = tdb + '.nouveau'; statdb.buildFrom(STAT_OFFICIAL, tmp, tdb); fs.renameSync(tdb, tdb + '.avant'); fs.renameSync(tmp, tdb); fs.rmSync(tdb + '.avant', { force: true });
      fs.writeFileSync(tf, JSON.stringify(mine)); try { fs.copyFileSync(AWINFO_FILE, path.join(dir, 'awinfo.json')); } catch (_) {} } } catch (e) { console.error('tenantSync statistiques :', e.message); }
  try { const a = path.join(DATA, 'cty.dat'), b = path.join(dir, 'cty.dat'); if (fs.existsSync(a) && (!fs.existsSync(b) || fs.statSync(a).mtimeMs > fs.statSync(b).mtimeMs)) fs.copyFileSync(a, b); } catch (_) {}
}

// ---------------------------------------------------------------- rapports (Fichier › Prévisualise) : DATA/reports
const REPORTS = path.join(DATA, 'reports');
const QUERIES = path.join(DATA, 'queries');
function ensureReports() {
  fs.mkdirSync(REPORTS, { recursive: true });
  const def = path.join(REPORTS, 'default.spq'), src = path.join(__dirname, 'reports', 'default.spq');
  if (!fs.existsSync(def) && fs.existsSync(src)) fs.copyFileSync(src, def);
}
ensureReports();
// recherches livrées avec SWISSLOG Web (dossier queries du dépôt, ex. QTH-Locator de Swisslog 7) : ajoutées une seule fois à
// Affiche › Visualisation du log, sans jamais écraser ni remettre un fichier que l'utilisateur a modifié ou supprimé
function ensureBundledQueries() {
  const src = path.join(__dirname, 'queries'); if (!fs.existsSync(src)) return;
  const markF = path.join(QUERIES, '.livrees.json'); let done = []; try { done = JSON.parse(fs.readFileSync(markF, 'utf8')); } catch (_) {}
  const seen = new Set(done), added = [];
  const walk = (a, rel) => { for (const e of fs.readdirSync(a, { withFileTypes: true })) { if (e.name.startsWith('.')) continue; const x = path.join(a, e.name), r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) walk(x, r); else if (/\.spq$/i.test(e.name) && !seen.has(r)) { const y = path.join(QUERIES, ...r.split('/'));
      try { if (!fs.existsSync(y)) { fs.mkdirSync(path.dirname(y), { recursive: true }); fs.copyFileSync(x, y); added.push(r); } seen.add(r); } catch (_) {} } } };
  try { fs.mkdirSync(QUERIES, { recursive: true }); walk(src, ''); fs.writeFileSync(markF, JSON.stringify([...seen])); if (added.length) console.log(`Recherches ajoutées : ${added.join(', ')}`); } catch (e) { console.log('recherches livrées : ' + e.message); }
}
// exemples de tables de relations croisées de Swisslog (dossier Reports\\Pivot Tables, .PVT) livrés dans pivots/ : copiés une fois dans DATA/pivots,
// sans jamais écraser ; un exemple supprimé par l'utilisateur ne revient pas (liste dans DATA/pivots/.livrees.json)
function ensureBundledPivots() {
  const src = path.join(__dirname, 'pivots'), dst = path.join(DATA, 'pivots'); if (!fs.existsSync(src)) return;
  const markF = path.join(dst, '.livrees.json'); let done = []; try { done = JSON.parse(fs.readFileSync(markF, 'utf8')); } catch (_) {}
  const seen = new Set(done), added = [];
  try { fs.mkdirSync(dst, { recursive: true });
    for (const n of fs.readdirSync(src)) { if (!/\.pvt$/i.test(n) || seen.has(n)) continue; const y = path.join(dst, n);
      try { if (!fs.readdirSync(dst).some((x) => x.toLowerCase() === n.toLowerCase())) { fs.copyFileSync(path.join(src, n), y); added.push(n); } seen.add(n); } catch (_) {} }
    fs.writeFileSync(markF, JSON.stringify([...seen])); if (added.length) console.log(`Tables de relations croisées ajoutées : ${added.join(', ')}`); } catch (e) { console.log('Exemples .PVT : ' + e.message); }
}
// log d'un inscrit : à la première ouverture, reprendre comme modèles les recherches (.spq, Affiche › Visualisation du log)
// et les rapports de l'administrateur — sauf les fichiers qui portent son indicatif — sans jamais écraser un fichier de l'inscrit
function seedModels() {
  const main = process.env.SWL_TENANT && process.env.SWL_MAIN_DATA; if (!main) return;
  const adm = String(process.env.SWL_ADMIN_CALL || '').toUpperCase();
  for (const [sub, dest, re] of [['queries', QUERIES, /\.spq$/i], ['reports', REPORTS, /\.(spq|rpt|rtm)$/i]]) {
    const mark = path.join(dest, '.modeles-repris'), src = path.join(main, sub);
    try {
      fs.mkdirSync(dest, { recursive: true });
      if (fs.existsSync(mark) || !fs.existsSync(src) || path.resolve(src) === path.resolve(dest)) continue;
      let n = 0;
      const copy = (a, b) => { for (const e of fs.readdirSync(a, { withFileTypes: true })) {
        if (e.name.startsWith('.') || (adm && e.name.toUpperCase().includes(adm))) continue;
        const x = path.join(a, e.name), y = path.join(b, e.name);
        if (e.isDirectory()) { fs.mkdirSync(y, { recursive: true }); copy(x, y); }
        else if (e.isFile() && re.test(e.name) && !fs.existsSync(y)) { fs.copyFileSync(x, y); n++; } } };
      copy(src, dest); fs.writeFileSync(mark, new Date().toISOString() + ' : ' + n + ' fichiers repris de ' + src + '\n');
    } catch (e) { console.error('modèles ' + sub + ' :', e.message); }
  }
}
seedModels();
ensureBundledQueries(); // après la reprise des modèles (log d’un inscrit)
ensureBundledPivots();
// noms permis : ceux de Windows (sans \\ / : * ? " < > | ni caractères de contrôle), pas de nom commençant par un point
const REP_RE = /^[^\\/:*?"<>|\x00-\x1f]+\.(spq|rpt|rtm)$/i;
const SEG_RE = /^[^\\/:*?"<>|\x00-\x1f]{1,120}$/;
function repPath(rel, file = true) {
  let root = REPORTS, parts = String(rel || '').split(/[\\/]+/).filter(Boolean);
  if (parts[0] === '@queries') { root = QUERIES; parts = parts.slice(1); fs.mkdirSync(QUERIES, { recursive: true }); }
  if (parts.length > 8 || parts.some((x) => x === '..' || x.startsWith('.') || !SEG_RE.test(x) || x.trim() !== x)) throw new Error('chemin interdit');
  if (file && !REP_RE.test(parts[parts.length - 1] || '')) throw new Error('nom de rapport invalide (.spq, .rpt ou .rtm)');
  return path.join(root, ...parts);
}
function reportTree(dir = REPORTS, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (b.isDirectory() - a.isDirectory()) || a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }))) {
    if (e.name.startsWith('.')) continue;
    const r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) out.push({ name: e.name, path: r, dir: true, kids: reportTree(path.join(dir, e.name), r) });
    else if (REP_RE.test(e.name)) out.push({ name: e.name, path: r, size: fs.statSync(path.join(dir, e.name)).size });
  }
  return out;
}
// fichiers Delphi (ANSI Windows) ou UTF-8
const decodeAnsi = (b) => { const u = b.toString('utf8'); return u.includes('�') ? new TextDecoder('windows-1252').decode(b) : u.replace(/^﻿/, ''); };

// ---------------------------------------------------------------- table des pays de Swisslog (Swlctry) : DATA/swlctry.db
const CTRYDB = path.join(DATA, 'swlctry.db');
const CTRYV_FILE = path.join(DATA, 'swlctry-version.json'); let ctryJob = null, rsJob = null;
// Outils › Mise à jour de la table des pays : Swlctry.zip du site de Swisslog ; renvoie une promesse (fin de la mise à jour)
function ctryUpdateOnline() {
  const job = ctryJob = { pct: 5, text: 'Téléchargement de Swlctry.zip…', done: false };
  job.promise = (async () => {
    const r = await fetch('https://www.swisslogforwindows.com/Download/Swlctry.zip', { signal: AbortSignal.timeout(600000) }); if (!r.ok) throw new Error('swisslogforwindows.com : HTTP ' + r.status);
    const lm = r.headers.get('last-modified'), z = unzipFirst(Buffer.from(await r.arrayBuffer()), /\.mdb$/i); if (!/\.mdb$/i.test(z.name || '')) throw new Error('Swlctry.mdb absent de Swlctry.zip');
    job.pct = 25; job.text = 'Conversion de Swlctry.mdb…';
    const dir = path.join(DATA, '.ctry-' + Date.now().toString(36)); fs.mkdirSync(dir, { recursive: true });
    try {
      const raw = path.join(dir, 'source'), src = path.join(dir, 'c.sqlite'); fs.writeFileSync(raw, z.data);
      await convertMdb(raw, src, null, (t, i, n) => { job.pct = 25 + Math.round((i / n) * 65); job.text = `Conversion de la table ${t} (${i}/${n})…`; });
      const { DatabaseSync } = require('node:sqlite'); const t = new DatabaseSync(src); const ok = statdb.tableExists(t, 'DXCC_TAB') && statdb.tableExists(t, 'DXCC_PREFIX_TAB'); t.close(); if (!ok) throw new Error('DXCC_TAB absente : ce n’est pas Swlctry.mdb');
      swlctry.close(); if (fs.existsSync(CTRYDB)) fs.renameSync(CTRYDB, CTRYDB + '.avant-' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19));
      fs.copyFileSync(src, CTRYDB); fs.writeFileSync(CTRYV_FILE, JSON.stringify({ date: lm ? new Date(lm).toISOString() : new Date().toISOString(), loaded: new Date().toISOString() }));
      Object.assign(job, { pct: 100, text: 'Table des pays mise à jour', done: true });
    } finally { fs.rm(dir, { recursive: true, force: true }, () => {}); }
  })().catch((e) => { Object.assign(job, { done: true, error: e.message }); throw e; });
  job.promise.catch(() => {});
  return job;
}
const swlctry = new SwlCtry(CTRYDB);

// ---------------------------------------------------------------- DX-Cluster (Affiche › Messages DX-Cluster)
const CLUSTER_FILE = path.join(DATA, 'cluster.json');
// liste des serveurs (Fenêtre de contrôle Telnet › Serveurs disponibles) : [type, nom, host, description, port]
// liste des DX-Clusters actifs de l'annuaire dxcluster.info (lib/dxclusters.json, rafraîchie avec « ↻ dxcluster.info ») ; OP0P en tête, en Départ autom.
const dxclusters = require('./lib/dxclusters');
const DXC_LIST = dxclusters.builtin();
const CLUSTER_SERVERS = [{ type: 'DXC', name: 'OP0P', host: 'op0p.no-ip.org', desc: 'Neupre (CC Cluster)', port: 8000 }, ...DXC_LIST.servers.filter((s) => s.name !== 'OP0P')]
  .map(({ type, name, host, desc, port }) => ({ type, auto: name === 'OP0P', name, host, desc, port, alt: '' }));
const CLUSTER_DEFAULT = { enabled: false, host: 'op0p.no-ip.org', port: 8000, call: '', commands: '', maxRows: 300, sound: false, ccModes: true, servers: CLUSTER_SERVERS, listDate: DXC_LIST.date };
const clusterConf = () => { try { return { ...CLUSTER_DEFAULT, ...JSON.parse(fs.readFileSync(CLUSTER_FILE, 'utf8')) }; } catch (_) { return { ...CLUSTER_DEFAULT }; } };
const cluster = new Cluster();
// spot après un QSO (Options › Carnets de trafic en ligne › DX CLUSTER) : par la connexion du programme si c'est le même cluster et le même indicatif
OnlineLogs.clusterIs = (host, port, call) => { const c = cluster.conf || {}, base = (x) => String(x || '').toUpperCase().split('/').reduce((a, b) => (b.length > a.length ? b : a), '');
  return !!(cluster.logged && cluster.sock && !cluster.sock.destroyed && String(c.host || '').toLowerCase() === String(host).toLowerCase() && (+c.port || 7300) === +port && base(c.call) === base(call)); };
OnlineLogs.clusterWrite = (host, port, call, line) => { const c = cluster.conf || {}, base = (x) => String(x || '').toUpperCase().split('/').reduce((a, b) => (b.length > a.length ? b : a), '');
  if (!cluster.logged || !cluster.sock || cluster.sock.destroyed || String(c.host || '').toLowerCase() !== String(host).toLowerCase() || (+c.port || 7300) !== +port || base(c.call) !== base(call)) return false;
  return cluster.write(line); };
// une liste enregistrée avant cette liste-ci reçoit une fois les serveurs ajoutés depuis (ceux que l'utilisateur a supprimés ne reviennent pas)
try { if (fs.existsSync(CLUSTER_FILE)) { const c = JSON.parse(fs.readFileSync(CLUSTER_FILE, 'utf8'));
  if (Array.isArray(c.servers) && DXC_LIST.date && (c.listDate || '') < DXC_LIST.date) { const m = dxclusters.merge(c.servers, DXC_LIST.servers, c.removed || []);
    Object.assign(c, { servers: m.servers, listDate: DXC_LIST.date }); { const s = c.servers.find((r) => r.auto); if (s) Object.assign(c, { host: s.host, port: s.port }); } fs.writeFileSync(CLUSTER_FILE, JSON.stringify(c, null, 1)); if (m.added || m.updated) console.log(`DX-Clusters : ${m.added} serveurs ajoutés, ${m.updated} mis à jour (dxcluster.info ${DXC_LIST.date})`); } } }
catch (e) { console.log('liste des DX-Clusters : ' + e.message); }
const sseClients = new Set(); let autoClose = null;
const sse = (ev, data) => { const s = `event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`; for (const r of sseClients) r.write(s); };
// listes des utilisateurs LoTW et eQSL (AG), rechargées chaque jour
const userLists = { lotw: new Set(), eqsl: new Set(), when: {} };
const LISTS = { lotw: ['https://lotw.arrl.org/lotw-user-activity.csv', 'lotw-users.csv'], eqsl: ['https://www.eqsl.cc/qslcard/DownloadedFiles/AGMemberList.txt', 'eqsl-ag.txt'] };
function loadList(k) {
  const f = path.join(DATA, LISTS[k][1]); if (!fs.existsSync(f)) return;
  const s = new Set(); for (const l of fs.readFileSync(f, 'latin1').split(/\r?\n/)) { const c = l.split(',')[0].trim().toUpperCase(); if (/^[A-Z0-9/]{3,}$/.test(c)) s.add(c); }
  userLists[k] = s; userLists.when[k] = fs.statSync(f).mtimeMs;
}
async function refreshLists(force) {
  for (const k of Object.keys(LISTS)) {
    const f = path.join(DATA, LISTS[k][1]);
    if (!force && fs.existsSync(f) && Date.now() - fs.statSync(f).mtimeMs < 24 * 3600e3) { if (!userLists[k].size) loadList(k); continue; }
    try { const r = await fetch(LISTS[k][0], { signal: AbortSignal.timeout(60000) }); if (!r.ok) throw new Error('HTTP ' + r.status); fs.writeFileSync(f, Buffer.from(await r.arrayBuffer())); loadList(k); }
    catch (e) { console.log(`liste ${k} : ${e.message}`); loadList(k); }
  }
}
const MODES_RX = /\b(FT8|FT4|FT2|JTTY|CW|RTTY|PSK31|PSK63|PSK|JT65|JT9|MSK144|Q65|JS8|SSTV|OLIVIA|FM|AM|SSB|USB|LSB|DIGI|WSPR|FST4)\b/i;
// mode d'un spot : celui écrit dans le commentaire, sinon les fréquences FT8 / FT4 habituelles, sinon le plan de bande du carnet (CW, SSB, FM)
const FT8_QRG = [1840, 3573, 5357, 7074, 10136, 14074, 18100, 21074, 24915, 28074, 50313, 50323, 70154, 144174], FT4_QRG = [3575.5, 7047.5, 10140, 14080, 18104, 21140, 24919, 28180, 50318, 144170];
function spotMode(sp) {
  const m = MODES_RX.exec(sp.comment); if (m) { const x = m[1].toUpperCase(); return x === 'USB' || x === 'LSB' ? 'SSB' : x; }
  if (FT8_QRG.some((f) => Math.abs(sp.qrg - f) < 3)) return 'FT8';
  if (FT4_QRG.some((f) => Math.abs(sp.qrg - f) < 2)) return 'FT4';
  try { const p = (cfg().bandplan || []).find((r) => sp.qrg >= r[1] && sp.qrg < r[2]); const md = p && String(p[3]).toUpperCase();
    if (md === 'CW' || md === 'FM') return md; if (md === 'LSB' || md === 'USB' || md === 'SSB') return 'SSB'; } catch (_) {}
  return '';
}
// état DXCC par bande : N = nouveau DXCC, B = nouvelle bande, W = contacté, C = confirmé
let dxState = { at: 0, sig: '', map: new Map(), bands: [] };
function dxStatus() {
  const sig = (() => { try { const r = db.prepare('SELECT COUNT(*) n, MAX(id) m FROM qso').get(); return r.n + ':' + r.m; } catch (_) { return ''; } })();
  if (dxState.sig === sig && Date.now() - dxState.at < 30 * 60e3) return dxState;
  const bands = cfg().bands.map((b) => b[0]);
  try {
    const m = statMatrix.compute({ db, swlctry, statdb, sdb: sdbOpen(), lookupCty, stat: 'DXCC', cols: bands.map((b) => ({ band: b, mode: '*', bands: [b], modes: ['*'] })), deleted: true });
    const map = new Map(); for (const r of m.rows || []) if (r.cells) map.set(r.key, r.cells);
    dxState = { at: Date.now(), sig, map, bands };
  } catch (e) { console.log('dxStatus : ' + e.message); dxState = { at: Date.now(), sig, map: dxState.map, bands }; }
  return dxState;
}
function enrichSpot(sp) {
  const band = bandOf(sp.qrg); const o = { ...sp, band, mode: spotMode(sp), lotw: userLists.lotw.has(sp.call) || userLists.lotw.has(sp.call.split('/').sort((a, b) => b.length - a.length)[0]), eqsl: userLists.eqsl.has(sp.call) };
  try {
    const c = swlctry.ok ? swlctry.lookup(sp.call, new Date().toISOString().slice(0, 10)) : null;
    if (c) { o.dxcc = c.abbr || c.dxcc || ''; o.country = c.name || ''; o.cont = c.cont || ''; o.cqz = c.waz || ''; o.ituz = c.itu || ''; }
    if (o.dxcc) { const st = dxStatus(), cells = st.map.get(o.dxcc), i = st.bands.indexOf(band);
      // colonne DXCC (comme Swisslog) : C vert = DXCC confirmé, W = contacté non confirmé, rouge = nouveau DXCC ; bst = état sur la bande du spot
      if (!cells || !cells.some((x) => x)) o.st = 'N'; else o.st = cells.some((x) => x & 6) ? 'C' : 'W';
      if (cells && i >= 0) { const b = cells[i] || 0; o.bst = b & 6 ? 'C' : b ? 'W' : 'N'; } }
  } catch (_) {}
  return o;
}
cluster.on('spot', (sp) => sse('spot', enrichSpot(sp)));
// ---------------------------------------------------------------- WSJT-X / JTDX / JTDX-ON / MSHV (UDP) : Carte de bande WSJTX/JTDX/MSHV
const WSJTX_FILE = path.join(DATA, 'wsjtx.json');
const WSJTX_DEF = { enabled: false, ip: '', port: 2237, redirect: false, rip: '', rport: 2333, prog: '', auto: false, slots: Array.from({ length: 5 }, () => ({ on: false, ip: '', port: 0, tcp: false, prog: '', auto: false })) };
const wsjtxConf = () => { let c = {}; try { c = JSON.parse(fs.readFileSync(WSJTX_FILE, 'utf8')); } catch (_) {} const o = { ...WSJTX_DEF, ...c }; o.slots = WSJTX_DEF.slots.map((d, i) => ({ ...d, ...((c.slots || [])[i] || {}) })); return o; };
const N1MM_FILE = path.join(DATA, 'n1mm.json');
const n1mmConf = () => { try { return { enabled: false, port: 12060, ...JSON.parse(fs.readFileSync(N1MM_FILE, 'utf8')) }; } catch (_) { return { enabled: false, port: 12060 }; } };
// ports utilisés par l'enregistrement en temps réel (5 emplacements « mise en log » + DM780 / N1MM)
// nouvelle version de SWISSLOG Web (dépôt GitHub on6dp/Web-Swisslog), vérifiée au démarrage puis toutes les 10 minutes :
// version PC → dernier installateur Windows publié (win-v…) ; log en ligne → version de server.js sur la branche main
let upd = { latest: null, url: null, at: null }, updJob = null;
const verNum = (v) => String(v || '').split('.').map((n) => parseInt(n, 10) || 0).concat([0, 0, 0]).slice(0, 3).reduce((a, n) => a * 1000 + n, 0);
async function updCheck() {
  const at = new Date().toISOString(), H = { 'User-Agent': 'SWISSLOG-Web/' + VERSION, Accept: 'application/vnd.github+json' };
  try {
    if (WINPC) {
      const j = await (await fetch('https://api.github.com/repos/on6dp/Web-Swisslog/releases?per_page=15', { headers: H, signal: AbortSignal.timeout(20000) })).json();
      const rel = (Array.isArray(j) ? j : []).filter((x) => /^win-v[\d.]+/.test(x.tag_name || '') && (x.assets || []).some((a) => /\.exe$/i.test(a.name))).sort((a, b) => verNum(b.tag_name.slice(5)) - verNum(a.tag_name.slice(5)))[0];
      if (rel) upd = { latest: rel.tag_name.match(/^win-v([\d.]+)/)[1].replace(/\.$/, ''), url: rel.assets.find((a) => /\.exe$/i.test(a.name)).browser_download_url, at };
    } else {
      const m = (await (await fetch('https://raw.githubusercontent.com/on6dp/Web-Swisslog/main/server.js', { headers: H, signal: AbortSignal.timeout(20000) })).text()).match(/const VERSION = '([\d.]+)'/);
      if (m) upd = { latest: m[1], url: 'https://github.com/on6dp/Web-Swisslog', at };
    }
  } catch (_) {}
}
const updInfo = () => (upd.latest && verNum(upd.latest) > verNum(VERSION) ? { version: upd.latest, url: upd.url } : null);
setTimeout(updCheck, 15000).unref?.(); setInterval(updCheck, 10 * 60e3).unref(); // toutes les 10 minutes
const swup = new SwUpdates(path.join(DATA, 'swisslog-releases.json')); swup.start(); // nouvelles versions de Swisslog (Aide › Nouveautés)
// Comptes des carnets de trafic en ligne (LoTW, Club Log, eQSL, HRDLOG, HAMLOG, QRZ, HamQTH…) : un jeu de réglages PAR CARNET.
// Le carnet principal (celui de MY_CALL, sinon celui ouvert lors du passage à la 2.84) garde onlinelogs.json ; les autres ont onlinelogs-<CARNET>.json.
// Un carnet sans réglages n'envoie rien (jamais les QSO d'OP0P avec les comptes d'ON6DP).
function olMainIn(dir, guess) { const f = path.join(dir, 'onlinelogs-main.json'), j = readJson(f) || {}; if (j.carnet) return j.carnet;
  if (!guess) return null; try { fs.writeFileSync(f, JSON.stringify({ carnet: guess }), { mode: 0o600 }); } catch (_) {} return guess; }
const olMain = () => olMainIn(DATA, fs.existsSync(dbFile(MY_CALL)) ? MY_CALL : dbName);
const olFileIn = (dir, n, main) => path.join(dir, !n || !main || n === main ? 'onlinelogs.json' : `onlinelogs-${n}.json`);
const olFile = (n) => olFileIn(DATA, n, olMain());
const OLS = new Map();
// carnet d'un indicatif (STATION_CALLSIGN d'un QSO venu d'un programme) : carnet du même nom, sinon celui dont l'indicatif de station est le même — '' = le carnet ouvert
let CALLMAP = { at: 0, m: new Map() };
function carnetForCall(call) {
  const b = baseCall(call); if (!b) return '';
  if (dbName && baseCall(stationCall()) === b) return '';
  if (Date.now() - CALLMAP.at > 60000) { const m = new Map(), metas = [];
    try { for (const f of fs.readdirSync(DATA)) { if (!f.endsWith('.db')) continue; const n = f.slice(0, -3); if (!NAME_RE.test(n) || /^swl(ctry|stat)$/i.test(n)) continue;
      m.set(n.toUpperCase(), n); try { const d = new DatabaseSync(path.join(DATA, f), { readOnly: true }); try { const r = d.prepare("SELECT v FROM meta WHERE k='station_call'").get(); if (r && r.v) metas.push([baseCall(r.v), n]); } finally { d.close(); } } catch (_) {} } } catch (_) {}
    for (const [c, n] of metas) if (c && !m.has(c)) m.set(c, n); CALLMAP = { at: Date.now(), m }; }
  const n = CALLMAP.m.get(b); return n && n !== dbName ? n : '';
}
function carnetCall(n) { if (n === dbName) return stationCall(); try { const d = new DatabaseSync(dbFile(n), { readOnly: true }); try { const r = d.prepare("SELECT v FROM meta WHERE k='station_call'").get(); return (r && r.v) || MY_CALL; } finally { d.close(); } } catch (_) { return MY_CALL; } }
function OL(n = dbName) { const f = olFile(n); let o = OLS.get(f); if (!o) { o = new OnlineLogs(f); o.product = `SWISSLOG-Web/${VERSION}`; OLS.set(f, o); } o.carnet = n; o.mirrored = (() => { try { return !!WINPC && (mirrorConf().pairs || []).some((x) => x.local === n); } catch (_) { return false; } })(); o.myCall = carnetCall(n); o.myGrid = stationGrid(); return o; }
// « olog » = les réglages du carnet ouvert (les fenêtres et outils travaillent sur le carnet ouvert)
// réglages repris d'ailleurs (autre carnet, serveur en ligne) : envois automatiques décochés, dates de dernier passage effacées
function olQuiet(c) { for (const k of Object.keys(c || {})) if (c[k] && typeof c[k] === 'object') { if ('auto' in c[k]) c[k].auto = false; if ('autoGet' in c[k]) c[k].autoGet = false; if ('pcSign' in c[k]) c[k].pcSign = false; if ('autoSend' in c[k]) c[k].autoSend = false; for (const f of ['last', 'lastsync', 'lastAuto', 'from', 'sendAuto', 'sendLast']) delete c[k][f]; } return c; }
// partage des réglages avec un SWISSLOG Web du PC : autorisé seulement 10 minutes après un clic sur le log en ligne (olshare.json)
const OLSHARE = () => path.join(DATA, 'olshare.json'), olShareUntil = () => { const j = readJson(OLSHARE()) || {}; return +j.until || 0; };
const olog = new Proxy({}, { get: (_, k) => { const o = OL(); const v = o[k]; return typeof v === 'function' ? v.bind(o) : v; }, set: (_, k, v) => { OL()[k] = v; return true; } });
// Outils › Synchronisation LOTW / eQSL
const refs = new REFD.RefData(path.join(DATA, 'refdata'), (m) => console.log(m)), xota = new XOTA.Xota({ version: VERSION, log: (m) => console.log(m) });
const qsync = new QslSync({ db: () => db, dataDir: DATA, conf: () => olog.conf(), saveConf: (c) => olog.writeRaw(c), parseAdif, rowToAdif, bandOf: (khz) => bandOf(khz), sse: (e, d) => sse(e, d) });
// LoTW automatique : confirmations téléchargées et importées toutes les X heures (Outils › Synchronisation LOTW › Configuration)
setInterval(() => { try { const c = olog.conf(), L = c.lotw; if (!L.autoGet || !L.user || !L.password || qsync.running('lotw')) return;
  if (L.lastAuto && Date.now() - Date.parse(L.lastAuto) < Math.max(1, +L.autoHours || 6) * 3600e3) return;
  c.lotw.lastAuto = new Date().toISOString(); olog.writeRaw(c); const j = qsync.start('lotw', ['get', 'import'], {});
  // échec (LoTW occupé, réseau…) : nouvel essai dans 30 minutes au lieu d'attendre X heures
  const w = setInterval(() => { if (!j.done) return; clearInterval(w); if (j.errors.some((e) => !e.call)) { const c2 = olog.conf(); c2.lotw.lastAuto = new Date(Date.now() - Math.max(1, +c2.lotw.autoHours || 6) * 3600e3 + 30 * 60e3).toISOString(); olog.writeRaw(c2); } }, 30000); w.unref();
  } catch (_) {} }, 10 * 60e3).unref();
// LoTW automatique (envoi) : toutes les 30 minutes, pour chaque carnet dont la case « Signer et envoyer les nouveaux QSO à LoTW automatiquement » est cochée
// (Outils › Synchronisation LOTW › Configuration), les QSO pas encore « LOTW envoyé » (à partir de la date choisie) sont signés par TQSL et envoyés,
// carnet ouvert ou non. Pas si « TQSL de mon PC » est coché (le PC le fait) ni sur un PC relié au log en ligne. Échec : nouvel essai 6 h plus tard, message gardé.
let LOTW_AUTO_BUSY = false;
setInterval(() => { if (LOTW_AUTO_BUSY || qsync.running('lotw')) return; try {
  const names = fs.readdirSync(DATA).filter((f) => f.endsWith('.db')).map((f) => f.slice(0, -3)).filter((n) => NAME_RE.test(n) && !/^swl(ctry|stat)$/i.test(n));
  for (const n of names) { const O = OL(n); if (O.mirrored) continue; const c = O.conf(), L = c.lotw || {}; if (!L.autoSend || L.pcSign) continue;
    if (L.sendAuto && Date.now() - Date.parse(L.sendAuto) < 30 * 60e3) continue;
    const own = n !== dbName, D = own ? new DatabaseSync(dbFile(n)) : db; if (own) D.exec('PRAGMA busy_timeout = 10000');
    let pend = 0; try { pend = D.prepare("SELECT COUNT(*) n FROM qso WHERE IFNULL(lotw_sent, '') <> 'Y'" + (L.from ? ' AND qso_date >= ?' : '')).get(...(L.from ? [String(L.from).slice(0, 10)] : [])).n; } catch (_) {}
    c.lotw.sendAuto = new Date().toISOString(); O.writeRaw(c);
    if (!pend) { if (own) try { D.close(); } catch (_) {} continue; }
    LOTW_AUTO_BUSY = true; const Q = new QslSync({ db: () => D, dataDir: DATA, conf: () => OL(n).conf(), saveConf: (x) => OL(n).writeRaw(x), parseAdif, rowToAdif, bandOf: (khz) => bandOf(khz), sse: () => {} });
    const j = Q.start('lotw', ['export', 'sign', 'upload', 'status'], { from: L.from || '' });
    const w = setInterval(() => { if (!j.done) return; clearInterval(w); LOTW_AUTO_BUSY = false; if (own) try { D.close(); } catch (_) {}
      const c2 = OL(n).conf(), err = j.errors.find((e) => !e.call), sent = j.log.filter((l) => /marqué\(s\) « LOTW envoyé »/.test(l)).pop();
      c2.lotw.sendLast = { t: new Date().toISOString(), ok: !err, msg: err ? err.msg : (sent ? sent.replace(/^\d\d:\d\d:\d\d\s+/, '') : 'rien de nouveau') };
      if (err) c2.lotw.sendAuto = new Date(Date.now() + 5.5 * 3600e3).toISOString(); OL(n).writeRaw(c2);
      console.log(`LoTW automatique (${n}) : ${c2.lotw.sendLast.msg}`); if (!own) S_LOAD_HINT(); }, 5000); w.unref();
    return; } } catch (e) { LOTW_AUTO_BUSY = false; console.error('LoTW automatique :', e.message); } }, 5 * 60e3).unref();
function S_LOAD_HINT() { try { sse('qslsync', { kind: 'lotw', done: true, auto: true }); } catch (_) {} }
// Club Log automatique : une fois par jour, pour chaque carnet dont la case « Reprendre les confirmations automatiquement » est cochée (onglet CLUBLOG),
// les nouvelles confirmations sont reprises (CLUBLOG_RX). Un carnet à la fois ; sur un PC relié au log en ligne, c'est le log en ligne qui le fait (la synchronisation recopie les cases).
setInterval(() => { try { if (qsync.running('clmatch')) return;
  const names = fs.readdirSync(DATA).filter((f) => f.endsWith('.db')).map((f) => f.slice(0, -3)).filter((n) => NAME_RE.test(n) && !/^swl(ctry|stat)$/i.test(n));
  for (const n of names) { const O = OL(n); if (O.mirrored) continue; const c = O.conf(), C = c.clublog || {}; if (!C.autoGet || !C.token) continue;
    if (C.lastAuto && Date.now() - Date.parse(C.lastAuto) < 24 * 3600e3) continue;
    c.clublog.lastAuto = new Date().toISOString(); O.writeRaw(c); let j; try { j = clublogMatches({ carnet: n }); } catch (e) { console.error('Club Log automatique (' + n + ') :', e.message); continue; }
    // échec (Club Log injoignable…) : nouvel essai dans une heure au lieu du lendemain
    const w = setInterval(() => { if (!j.done) return; clearInterval(w); if (j.errors.some((e) => !e.call)) { const c2 = OL(n).conf(); c2.clublog.lastAuto = new Date(Date.now() - 23 * 3600e3).toISOString(); OL(n).writeRaw(c2); } else console.log(`Club Log automatique (${n}) : ${j.result || 'terminé'}`.replace(/\n/g, ' ')); }, 30000); w.unref();
    return; } } catch (e) { console.error('Club Log automatique :', e.message); } }, 15 * 60e3).unref();
// Carnets de trafic en ligne : chaque nouveau QSO est envoyé (Club Log, eQSL, HamQTH, HRDLOG, QRZ, UDP) ; résultat aux navigateurs
const UPKEY = { 'Club Log': 'clublog', HamQTH: 'hamqth', HRDLOG: 'hrdlog', 'QRZ Logbook': 'qrzcom', HAMLOG: 'hamlogeu', 'HAMLOG.ONLINE': 'hamlogonline', 'QO-100 Dx Club': 'app_swl_qo100dx', 'DX Cluster': 'app_swl_dxspot' };
// QSO envoyé à un carnet en ligne : <service>_qso_upload_status = Y et date (champs ADIF, comme Swisslog)
function markUploaded(id, results, D = db) {
  const ok = results.filter((r) => r.ok && UPKEY[r.svc]), eq = results.some((r) => r.ok && r.svc === 'eQSL'); if (!ok.length && !eq) return;
  const q = D.prepare('SELECT extra, eqsl_sent FROM qso WHERE id=?').get(id); if (!q) return; let x = {}; try { x = JSON.parse(q.extra || '{}') || {}; } catch (_) {}
  const d = new Date().toISOString().slice(0, 10); for (const r of ok) { x[UPKEY[r.svc] + '_qso_upload_status'] = 'Y'; x[UPKEY[r.svc] + '_qso_upload_date'] = d; }
  if (eq && q.eqsl_sent !== 'Y') { x.eqsl_qslsdate = d.replace(/-/g, ''); D.prepare("UPDATE qso SET extra=?, eqsl_sent='Y' WHERE id=?").run(JSON.stringify(x), id); return; } // eQSL : case « eQSL envoyé » cochée, comme après la synchronisation eQSL
  D.prepare('UPDATE qso SET extra=? WHERE id=?').run(JSON.stringify(x), id);
}
// journal des envois automatiques (Options › Carnets de trafic en ligne › 📜) : les 400 derniers résultats, par service, avec la raison d'un échec
const OLJ_FILE = () => path.join(DATA, 'olog-journal.json'); let OLJ = null, oljT = null;
function oljAdd(carnet, q, results, tries) { try { if (!Array.isArray(OLJ)) { OLJ = readJson(OLJ_FILE()); if (!Array.isArray(OLJ)) OLJ = []; } const at = new Date().toISOString();
  for (const r of results) OLJ.push({ at, carnet, id: q.id, call: q.call, date: q.qso_date, time: q.time_on, svc: r.svc, ok: !!r.ok, off: !!r.off, msg: String(r.msg || '').slice(0, 200), retry: !r.ok && !r.off && r.transient && tries < OL_RETRY.length ? OL_RETRY[tries] : 0 });
  if (OLJ.length > 400) OLJ = OLJ.slice(-400); clearTimeout(oljT); oljT = setTimeout(() => { try { fs.writeFileSync(OLJ_FILE(), JSON.stringify(OLJ)); } catch (_) {} }, 2000); oljT.unref?.(); } catch (_) {} }
// travail sur un carnet quelconque : le carnet ouvert, ou une connexion à part, refermée aussitôt
function withCarnet(n, fn) { if (!n || n === dbName) return fn(db); const d = new DatabaseSync(dbFile(n)); try { d.exec('PRAGMA busy_timeout = 10000'); return fn(d); } finally { d.close(); } }
// envoi d'un nouveau QSO aux carnets en ligne ; un service injoignable ou trop lent (eQSL…) est réessayé seul après 2, 10 puis 30 minutes,
// et l'avertissement n'apparaît qu'après le dernier essai manqué
const OL_RETRY = [2, 10, 30];
// carnet : celui où le QSO a été enregistré (ses propres comptes), même s'il n'est pas — ou plus — le carnet ouvert
function onlineUpload(id, only, tries = 0, carnet = dbName, skipDone = false) { // skipDone : QSO venu d'un SWISSLOG Web du PC — pas renvoyé là où le PC l'a déjà envoyé
  try { if (carnet !== dbName && !fs.existsSync(dbFile(carnet))) return; const q = withCarnet(carnet, (D) => D.prepare('SELECT * FROM qso WHERE id=?').get(id)); if (!q) return;
    if (!String(q.station_callsign || '').trim()) q.station_callsign = carnetCall(carnet); // indicatif de CE carnet (OP0P), pas celui du carnet ouvert
    OL(carnet).upload(q, rowToAdif(q), only, skipDone).then((r) => { oljAdd(carnet, q, r, tries); r = r.filter((x) => !x.off); try { withCarnet(carnet, (D) => markUploaded(id, r, D)); } catch (_) {}
      const later = r.filter((x) => !x.ok && x.transient && x.key && tries < OL_RETRY.length);
      for (const x of later) setTimeout(() => onlineUpload(id, x.key, tries + 1, carnet, skipDone), OL_RETRY[tries] * 60000).unref?.();
      const show = r.filter((x) => !later.includes(x)).map((x) => (tries && x.ok ? { ...x, msg: x.msg + ` (${tries + 1}e essai)` } : !x.ok && tries ? { ...x, msg: x.msg + ` — ${tries + 1} essais` } : x));
      if (show.length) sse('olog', { id, call: q.call, carnet, results: show }); }).catch(() => {}); } catch (_) {} }
// Outils › Club Log › Définir le DXCC à partir de Club Log : DXCC, pays, continent, zone CQ de chaque QSO selon Club Log (API dxcc, clé API requise)
// DXCC du QSO d'après le log (numéro ADIF s'il est là, sinon la base des pays de Swisslog à la date du QSO) et nom anglais d'un DXCC (« Belgium », pas « BELGIUM »)
function dxccLocal(q) { if (+q.dxcc) return +q.dxcc; try { const r = swlctry.ok ? swlctry.lookup(q.call, q.qso_date) : null; return (r && +r.code) || 0; } catch (_) { return 0; } }
function dxccName(code, fb) { try { if (swlctry.ok) { const r = swlctry.db().prepare('SELECT s.STR name FROM DXCC_TAB d JOIN CTRY_STR_TAB s ON s.STRID = d.DXCC_NAME AND s.LANGUAGEID = 2 WHERE d.DXCC_CODE = ? ORDER BY d.DELETED LIMIT 1').get(+code); if (r && r.name) return r.name; } } catch (_) {}
  return String(fb || '').toLowerCase().replace(/(^|[\s(&/-])([a-z])/g, (m, a, b) => a + b.toUpperCase()); }
// nom de pays comparable entre cty.dat (« Fed. Rep. of Germany », « Asiatic Russia »), Swisslog (« Russia AS ») et Club Log (« FEDERAL REPUBLIC OF GERMANY »)
const CTRY_ALIAS = { asiaticrussia: 'russiaas', europeanrussia: 'russiaeu', kaliningrad: 'russiakaliningrad', usa: 'unitedstates', unitedstatesamerica: 'unitedstates', england: 'england', bosniaherzegovina: 'bosniaandherzegovina' };
// nom QTH par défaut d'une station : TF/DL7MDX → « TF » (opère depuis l'Islande, pas de chez lui), DL7AAA/EA8 → « EA8 », /P → Portable, /M → Mobile, /MM → Maritime, sinon HomeQTH
function qthDefName(call) { const p = String(call || '').toUpperCase().split('/').filter(Boolean); if (p.length < 2) return 'HomeQTH'; const base = p.slice().sort((a, b) => b.length - a.length)[0], bi = p.indexOf(base);
  if (bi > 0) return p[0]; const s = p.slice(bi + 1), cty = s.find((x) => /\d/.test(x) && !/^\d$/.test(x) && (x.length <= 3 || /\d$/.test(x))); if (cty) return cty;
  if (s.includes('MM')) return 'Maritime'; if (s.includes('AM')) return 'Aeronautical'; if (s.includes('M')) return 'Mobile'; if (s.includes('P')) return 'Portable'; return 'HomeQTH'; }
// numéro DXCC d'un nom de pays (noms de Swisslog dans toutes les langues, noms de cty.dat : « Fed. Rep. of Germany » = « Fed. Rep. Germany »)
let CTRYCODE = null;
function ctryCode(name) { const n = (t) => String(t || '').replace(/\([^)]*\)/g, ' ').toLowerCase().replace(/\bof\b|\bthe\b|[^a-z0-9]/g, ''), k = n(name); if (!k) return 0;
  if (!CTRYCODE) { CTRYCODE = new Map(); try { for (const r of swlctry.db().prepare("SELECT d.DXCC_CODE code, s.STR name FROM DXCC_TAB d JOIN CTRY_STR_TAB s ON s.STRID IN (d.DXCC_NAME, d.COUNTRY_NAME) WHERE IFNULL(d.DXCC_CODE, 0) > 0 ORDER BY d.DELETED = 'D'").all()) { const x = n(r.name); if (x && !CTRYCODE.has(x)) CTRYCODE.set(x, +r.code); } } catch (_) {} }
  return CTRYCODE.get(k) || 0; }
function ctryNorm(s) { let t = String(s || '').replace(/\([^)]*\)/g, ' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' and ')
    .replace(/\b(islands?|isl?|the|of|republic|rep|fed|federal|federation|dem|democratic|peoples?)\b\.?/g, ' ').replace(/\bst\b\.?/g, 'saint').replace(/[^a-z]/g, '');
  return CTRY_ALIAS[t] || t; }
// réparation (3.84) : les pays écrits en MAJUSCULES par « Définir le DXCC à partir de Club Log » reprennent leur nom habituel
function dxccUpperFix(D) { try { const rows = D.prepare("SELECT id, dxcc, country FROM qso WHERE dxcc > 0 AND country <> '' AND country = UPPER(country) AND country GLOB '*[A-Z][A-Z][A-Z]*' AND json_extract(CASE WHEN json_valid(extra) THEN extra END, '$.app_on6dplog_clublog_dxcc') = 'Y'").all();
  if (!rows.length) return 0; const up = D.prepare('UPDATE qso SET country = ? WHERE id = ?'); let n = 0; D.exec('BEGIN'); try { for (const r of rows) { const nm = dxccName(r.dxcc, r.country); if (nm && nm !== r.country) { up.run(nm, r.id); n++; } } D.exec('COMMIT'); } catch (e) { D.exec('ROLLBACK'); throw e; }
  if (n) console.log(`${n} pays remis en minuscules (DXCC Club Log)`); return n; } catch (_) { return 0; } }
function clublogDxcc(o) {
  return qsync.run('cldxcc', async (j) => {
    const c = olog.conf().clublog; if (!c.apikey && !c.token) throw new Error('Club Log : collez votre Token (cl_…) dans Options › Carnets de trafic en ligne › CLUBLOG (à créer dans Club Log › Settings › API)');
    const w = [], a = {}; if (o.mode === 'never') w.push("IFNULL(json_extract(CASE WHEN json_valid(extra) THEN extra END, '$.app_on6dplog_clublog_dxcc'), '') = ''");
    if (o.mode === 'range') { if (o.from) { w.push('qso_date >= :f'); a.f = o.from; } if (o.to) { w.push('qso_date <= :t'); a.t = o.to; } }
    const rows = db.prepare(`SELECT id, call, qso_date, time_on, dxcc, country, cont, cqz, extra FROM qso ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY qso_date, time_on`).all(a);
    j.say(`${rows.length} QSO à vérifier auprès de Club Log…`); j.fixed = []; j.filled = 0; let fails = 0; dxccUpperFix(db);
    const up = db.prepare('UPDATE qso SET dxcc=?, country=?, cont=?, cqz=?, extra=? WHERE id=?'), mark = db.prepare('UPDATE qso SET extra=? WHERE id=?'), fill = db.prepare('UPDATE qso SET dxcc=?, extra=? WHERE id=?');
    // vrai changement de DXCC seulement : un QSO sans numéro DXCC mais du bon pays reçoit juste le numéro (son nom de pays ne change pas)
    const apply = (q, x, code, name, cont, cqz) => { const loc = dxccLocal(q), same = ctryNorm(q.country) && [name, dxccName(code, name)].some((n) => ctryNorm(n) === ctryNorm(q.country));
      if (code === loc || same) { if (+q.dxcc !== code) { fill.run(code, JSON.stringify(x), q.id); j.filled++; } else mark.run(JSON.stringify(x), q.id); return null; } // bon pays : seul le numéro DXCC est (re)mis
      const nm = dxccName(code, name); up.run(code, nm, cont || q.cont, cqz || q.cqz, JSON.stringify(x), q.id);
      return `${q.call}  ${q.qso_date}  ${q.country || '?'} (${loc || '-'})  →  ${nm} (${code})`; };
    if (c.token) { // API moderne : 100 indicatifs d'une même date par requête (500 requêtes / jour = 50 000 QSO / jour au plus)
      const api = olog.clublogApi(c), byDate = new Map(); for (const q of rows) { const k = String(q.qso_date || ''); if (!byDate.has(k)) byDate.set(k, []); byDate.get(k).push(q); }
      const chunks = []; for (const [d, l] of byDate) for (let i = 0; i < l.length; i += 100) chunks.push([d, l.slice(i, i + 100)]);
      let done = 0;
      for (const [d, part] of chunks) {
        if (j.stop) break;
        // date de la recherche : seulement une date plausible (Club Log ne connaît les préfixes qu'à partir de 1945)
        const dt = /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= '1945-01-01' && d <= new Date().toISOString().slice(0, 10) ? d + 'T12:00:00Z' : undefined;
        const ask = async (calls) => { try { return await api.dxccBatch(calls, dt); }
          catch (e) { if (e.status === 429 && e.retryAfter && e.retryAfter <= 120) { j.say(`Club Log : quota de la minute atteint, attente ${e.retryAfter} s…`); await new Promise((r) => setTimeout(r, e.retryAfter * 1000)); return api.dxccBatch(calls, dt); } throw e; } };
        let res;
        try { res = await ask(part.map((q) => q.call)); fails = 0; }
        catch (e) {
          if (e.status === 429) j.say(e.message + ' — relancez plus tard avec « QSOs jamais traités » : les QSO déjà vérifiés ne sont pas refaits.');
          if (e.status < 500) throw e;
          // HTTP 500 : peut-être un seul indicatif ou une date que Club Log n'avale pas ; on coupe le lot en deux jusqu'à le trouver (quelques requêtes de plus)
          j.say(`Club Log : HTTP ${e.status} sur ${part.length} indicatif(s) du ${d}${e.reqId ? ' (réf. ' + e.reqId + ')' : ''} — recherche de l’indicatif en cause…`);
          // d'abord un indicatif sûr (le vôtre) : s'il échoue aussi, c'est une panne de Club Log — on arrête sans user le quota (500 recherches / jour)
          try { await new Promise((z) => setTimeout(z, 1100)); await api.dxccBatch([stationCall() || 'G7VJR'], dt); }
          catch (e3) { if (e3.status >= 500) throw Object.assign(new Error(`Club Log : HTTP ${e3.status} — ${String(e3.message).replace(/^Club Log : HTTP \d+ — /, '')} Même la recherche de votre propre indicatif échoue : l’API de Club Log est en panne (de leur côté, pas chez vous). Réessayez plus tard${e3.reqId ? ' (réf. ' + e3.reqId + ')' : ''}.`), { status: e3.status }); throw e3; }
          res = new Array(part.length).fill(null); let ok = 0;
          const split = async (lo, hi) => { if (j.stop) return; try { const r = await ask(part.slice(lo, hi).map((q) => q.call)); r.forEach((x, k) => (res[lo + k] = x)); ok++; await new Promise((z) => setTimeout(z, 1100)); }
            catch (e2) { if (e2.status < 500) throw e2; await new Promise((z) => setTimeout(z, 1100)); if (hi - lo <= 1) { j.errors.push({ call: part[lo].call, date: part[lo].qso_date, msg: 'Club Log : HTTP ' + e2.status + ' pour cet indicatif' }); j.say(`Club Log refuse : ${part[lo].call} (${part[lo].qso_date})`); return; }
              const m = (lo + hi) >> 1; await split(lo, m); await split(m, hi); } };
          await split(0, part.length);
          // aucun sous-lot accepté : c'est Club Log qui ne répond plus du tout
          if (!ok) { if (++fails >= 2) throw Object.assign(new Error(`Club Log : HTTP ${e.status} — ${String(e.message).replace(/^Club Log : HTTP \d+ — /, '')} pour toutes les demandes : l’API de Club Log est en panne (de leur côté), réessayez plus tard${e.reqId ? ' (réf. ' + e.reqId + ')' : ''}`), { status: e.status }); }
          else fails = 0;
        }
        part.forEach((q, k) => { if (!res[k]) return; const r = dxccOf(res[k]); let x = {}; try { x = JSON.parse(q.extra || '{}') || {}; } catch (_) {}
          if (!r.dxcc) { j.errors.push({ call: q.call, date: q.qso_date, msg: r.status || 'indicatif non reconnu par Club Log' }); return; } x.app_on6dplog_clublog_dxcc = 'Y';
          const t = apply(q, x, +r.dxcc, r.name, r.cont, r.cqz); if (t) { j.fixed.push(t); j.qsl.push({ id: q.id, call: q.call, date: q.qso_date, band: '', mode: '', qsl: '' }); j.say('Corrigé : ' + t); } });
        done += part.length; j.pct = Math.round(done / rows.length * 100); await new Promise((r) => setTimeout(r, 1100));
      }
      j.say(`Terminé : ${j.fixed.length} QSO corrigé(s) (vrai changement de pays)${j.filled ? `, ${j.filled} numéro(s) DXCC ajouté(s) ou rectifié(s) sans changer le pays` : ''}.`); return;
    }
    for (let i = 0; i < rows.length && !j.stop; i++) {
      const q = rows[i], dt = `${q.qso_date}T${String(q.time_on || '00:00:00').padEnd(8, ':00').slice(0, 8)}Z`;
      try {
        const r = await fetch('https://clublog.org/dxcc?' + new URLSearchParams({ call: q.call, date: dt, api: c.apikey, full: '1' }), { signal: AbortSignal.timeout((+c.timeout || 15) * 1000) });
        if (r.status === 403) throw Object.assign(new Error(clublogErr(403, '')), { fatal: true }); // pas d'autres essais : Club Log bloquerait l'adresse du serveur
        if (!r.ok) throw new Error('HTTP ' + r.status); const d = await r.json(); fails = 0;
        let x = {}; try { x = JSON.parse(q.extra || '{}') || {}; } catch (_) {} x.app_on6dplog_clublog_dxcc = 'Y';
        const t = d && +d.DXCC ? apply(q, x, +d.DXCC, d.Name, d.Continent, +d.CQZ) : (mark.run(JSON.stringify(x), q.id), null);
        if (t) { j.fixed.push(t); j.qsl.push({ id: q.id, call: q.call, date: q.qso_date, band: '', mode: '', qsl: '' }); j.say('Corrigé : ' + t); }
      } catch (e) { if (e.fatal) throw e; j.errors.push({ call: q.call, date: q.qso_date, msg: e.message }); if (++fails >= 5) { j.say('Arrêt : Club Log ne répond pas (' + e.message + ').'); break; } }
      j.pct = Math.round(((i + 1) / rows.length) * 100); await new Promise((ok) => setTimeout(ok, 250));
    }
    j.say(`Terminé : ${j.fixed.length} QSO corrigé(s) (vrai changement de pays)${j.filled ? `, ${j.filled} numéro(s) DXCC ajouté(s) ou rectifié(s) sans changer le pays` : ''}.`);
  });
}
// Outils › Club Log › Obtenir les confirmations Club Log : QSO trouvés aussi dans le log du correspondant (GET /logs/{call}/matches, paginé)
// → case CLUBLOG_RX (extra clublog_qsl_rcvd = Y, clublog_qslrdate). Une page = 1 requête générale (500 / jour).
function clublogMatches(o = {}) {
  // o.carnet : un carnet précis (reprise automatique quotidienne), sinon le carnet ouvert
  const CN = o.carnet || dbName; if (!CN) throw new Error('Ouvrez d’abord un carnet');
  const O = OL(CN), c = O.conf().clublog; if (!c.token) throw new Error('Club Log : collez votre Token (cl_…) dans Options › Carnets de trafic en ligne › CLUBLOG');
  return qsync.run('clmatch', async (j) => {
    const own = CN !== dbName, clDb = own ? new DatabaseSync(dbFile(CN)) : db; if (own) clDb.exec('PRAGMA busy_timeout = 10000');
    try {
    const api = O.clublogApi(c), owner = String(c.call || carnetCall(CN) || MY_CALL).toUpperCase(), g = (o, re) => { for (const [k, v] of Object.entries(o || {})) if (re.test(k) && v !== null && v !== '' && typeof v !== 'object') return v; for (const v of Object.values(o || {})) if (v && typeof v === 'object' && !Array.isArray(v)) { const r = g(v, re); if (r !== null && r !== undefined) return r; } return null; };
    const bandOfCl = (b) => { b = String(b || '').toLowerCase().trim(); if (!b) return ''; if (/^\d+(\.\d+)?$/.test(b)) return ['70', '23', '13', '9', '6', '3'].includes(b) ? b + 'cm' : b + 'm'; return b; };
    const secs = (t) => { const d = String(t || '').replace(/\D/g, '').padEnd(6, '0'); return +d.slice(0, 2) * 3600 + +d.slice(2, 4) * 60 + +d.slice(4, 6); };
    const st = clDb.prepare("SELECT id, time_on, extra FROM qso WHERE call = ? AND REPLACE(qso_date, '-', '') = ? AND (? = '' OR LOWER(IFNULL(band, '')) = ?)"), up = clDb.prepare('UPDATE qso SET extra = ? WHERE id = ?');
    let cursor = '', page = 0, seen = 0, ok = 0, already = 0, lost = 0; j.qsl = []; j.say(`Obtenir les confirmations Club Log pour ${owner} (QSO trouvés aussi dans le log du correspondant)…`);
    let legacy = false, lim = 500, again = false, cut = false;
    const SF = path.join(DATA, 'clublog-matches.json'), sinceAll = (() => { try { return JSON.parse(fs.readFileSync(SF, 'utf8')); } catch (_) { return {}; } })();
    let since = o.all ? '2000-01-01' : sinceAll[owner] || '2000-01-01'; if (o.all) j.say('Tout l’historique est redemandé à Club Log (depuis 2000).');
    if (since !== '2000-01-01') j.say(`Correspondances trouvées par Club Log depuis le ${since} (dernier passage réussi).`);
    const take = (items) => {
      clDb.exec('BEGIN');
      try { for (const it of items) { seen++;
        // indicatif du correspondant : champs essayés dans cet ordre, jamais l'indicatif du propriétaire du log (certains champs « callsign » sont le sien)
        const ownB = baseCall(owner), call = (() => { for (const re of [/^(dx_?call|worked_?call|their_?call|call_?worked|contacted_?call|other_?call|worked)$/i, /^call$/i, /^callsign$/i]) { for (const [k, v] of Object.entries(it || {})) if (re.test(k) && v && typeof v !== 'object' && baseCall(v) !== ownB) return String(v); } return String(g(it, /^(call|dxcall)$/i) || ''); })().toUpperCase(), dt = String(g(it, /^(datetime|qso_?datetime|timestamp|date_?time|time_on|time)$/i) || ''), dd = String(g(it, /^(date|qso_?date)$/i) || dt).replace(/\D/g, '').slice(0, 8);
        const tt = /T(\d\d):?(\d\d):?(\d\d)?/.exec(dt) ? /T(\d\d):?(\d\d):?(\d\d)?/.exec(dt).slice(1).map((x) => x || '00').join('') : String(g(it, /^(time_?on|time)$/i) || '').replace(/\D/g, ''), band = bandOfCl(g(it, /^band$/i));
        if (!call || dd.length !== 8) { lost++; continue; }
        let best = null, bd = 1e9; for (const q of st.all(call, dd, band, band)) { const d = Math.abs(secs(q.time_on) - secs(tt)); if (d < bd) { bd = d; best = q; } }
        if (!best || (tt && bd > 1800)) { lost++; if (j.errors.length < 2000) j.errors.push({ call, date: dd, time: tt, band, msg: 'QSO introuvable dans le carnet' }); continue; }
        let x = {}; try { x = JSON.parse(best.extra || '{}') || {}; } catch (_) {}
        if (x.clublog_qsl_rcvd === 'Y') { already++; continue; }
        x.clublog_qsl_rcvd = 'Y'; x.clublog_qslrdate = new Date().toISOString().slice(0, 10).replace(/-/g, ''); up.run(JSON.stringify(x), best.id); ok++; j.qsl.push({ id: best.id, call, date: dd, band, mode: String(g(it, /^mode$/i) || ''), qsl: '' });
      } clDb.exec('COMMIT'); } catch (e) { clDb.exec('ROLLBACK'); throw e; }
    };
    do {
      let r; again = false;
      try { // since = date à laquelle Club Log a trouvé la correspondance (2000-01-01 = tout l'historique ; ensuite, depuis le dernier passage réussi)
        const qs = new URLSearchParams({ since, limit: String(lim) }); if (cursor) qs.set('cursor', cursor);
        try { r = await api.req('GET', `/logs/${encodeURIComponent(owner)}/matches?` + qs); }
        catch (e) { if (!(e.status >= 500) || lim <= 100) throw e; lim = 100; j.say(`Club Log : HTTP ${e.status}, nouvel essai avec des pages de 100…`); await new Promise((res) => setTimeout(res, 2000)); qs.set('limit', '100'); r = await api.req('GET', `/logs/${encodeURIComponent(owner)}/matches?` + qs); } }
      catch (e) { if (page || !(e.status >= 500 || e.status === 404)) throw e;
        // HTTP 500 sur tout l'historique (gros log) : on demande une période plus courte (1 an, puis 60 jours) avant de conclure à une panne
        const shorter = e.status >= 500 && [365, 60].map((n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10)).find((d) => d > since);
        if (shorter) { j.say(`Club Log : HTTP ${e.status} pour les correspondances depuis le ${since} — nouvel essai depuis le ${shorter}…`); since = shorter; lim = 100; again = cut = true; await new Promise((res) => setTimeout(res, 2000)); continue; }
        // l'API moderne des confirmations ne répond pas (HTTP 500 chez Club Log) : ancienne méthode getmatches.php si e-mail + mot de passe d'application + clé API sont enregistrés
        if (!(c.email && c.password && c.apikey)) throw new Error(`Club Log : le service des confirmations de la nouvelle API ne répond pas (HTTP ${e.status} — panne chez Club Log, pas chez vous). Réessayez plus tard ; ou bien, dans Options › Carnets de trafic en ligne › CLUBLOG, remplissez aussi l’e-mail, le mot de passe d’application Club Log (pas le mot de passe de connexion) et la clé API : l’ancienne méthode sera alors utilisée.`);
        j.say(`Nouvelle API indisponible (HTTP ${e.status}) : ancienne méthode getmatches.php…`); legacy = true;
        const u = 'https://clublog.org/getmatches.php?' + new URLSearchParams({ api: c.apikey, email: c.email, password: c.password, callsign: owner });
        const rr = await fetch(u, { signal: AbortSignal.timeout(120000) }), tx = await rr.text();
        if (!rr.ok) throw new Error('Club Log (ancienne méthode) : ' + clublogErr(rr.status, tx));
        let arr; try { arr = JSON.parse(tx); } catch (_) { throw new Error('Club Log (ancienne méthode) : réponse illisible — ' + tx.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 160)); }
        r = (Array.isArray(arr) ? arr : []).map((x) => ({ call: x[0], date: String(x[2] || '').slice(0, 10), time: String(x[2] || '').slice(11), band: x[3], mode: x[4] === 'false' ? '' : x[4] })); }
      const items = (r && (r.matches || r.results || r.qsos || r.data || r.items)) || (Array.isArray(r) ? r : []);
      if (!page && items.length && !legacy) { j.say('Champs reçus : ' + Object.keys(items[0]).join(', ')); j.say('Exemple reçu : ' + JSON.stringify(items[0]).slice(0, 300)); }
      if (!page && !items.length) j.say(`Club Log n’a renvoyé aucune correspondance depuis le ${since}.`);
      take(items);
      cursor = legacy ? '' : (r && (r.next_cursor || (r.meta && r.meta.next_cursor) || (r.pagination && r.pagination.next_cursor))) || ''; page++;
      j.say(`Page ${page} : ${seen} confirmations lues — ${ok} nouvelles, ${already} déjà cochées, ${lost} introuvables`);
      if (cursor) await new Promise((res) => setTimeout(res, 1100));
    } while ((again || cursor) && page < 300 && !j.stop);
    if (cut) j.say(`Remarque : Club Log n’a répondu que pour les correspondances depuis le ${since} ; les plus anciennes seront redemandées au prochain passage.`);
    // la date « depuis » n'avance que si le passage a retrouvé des QSO : un passage où tout est « introuvable » sera refait en entier la prochaine fois
    if (!j.stop && !cut && (ok + already > 0 || !lost)) { const d = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10); sinceAll[owner] = d; try { fs.writeFileSync(SF, JSON.stringify(sinceAll)); } catch (_) {} }
    else if (lost && !(ok + already)) j.say('Aucune confirmation n’a été retrouvée dans le carnet : le prochain passage redemandera tout.');
    j.say(`Terminé : ${ok} QSO cochés CLUBLOG_RX.`);
    j.result = `Club Log (${owner}, carnet ${CN}) — correspondances depuis le ${since.split('-').reverse().join('/')} :\n${seen} lues, ${ok} QSO cochés CLUBLOG_RX, ${already} déjà cochés, ${lost} introuvables dans le carnet.` + (lost && !(ok + already) ? '\nAucune n’a été retrouvée : vérifiez que le carnet ouvert est bien celui de ' + owner + ' (le prochain passage redemandera tout).' : '');
    j.errors = j.errors.filter((e) => !e.call); // les QSO introuvables ne sont pas des erreurs de la tâche (voir Journal complet)
    j.lost = lost; if (o.onDone) o.onDone(ok);
    } finally { if (own) try { clDb.close(); } catch (_) {} }
  });
}
// Outils › Mise à jour des QSO's basés sur la statistique du call : statistiques dont l'information vient d'une table INF_… (membres AGCW, DIG, HSC…)
function memberDefsAll() {
  const s = sdbOpen(), out = [], seen = new Set(), tabs = new Set(s.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name.toUpperCase()));
  for (const t of ['PRIV_STAT', 'STD_STAT']) { let rows = []; try { rows = s.prepare(`SELECT * FROM ${t}`).all(); } catch (_) {}
    for (const r of rows) { const tab = String(r.DESCTABLE || '').trim(), f = String(r.FIELD || '').replace(/^.*\./, '').trim().toUpperCase();
      if (!/^INF_/i.test(tab) || !r.DESCCALL || !/^(C_SP\d+|P_DIPL_\d+)$/.test(f) || seen.has(r.NAME)) continue; seen.add(r.NAME);
      out.push({ name: r.NAME, table: tab, field: f, key: r.DESCKEY || '', call: r.DESCCALL || 'CALL', present: tabs.has(tab.toUpperCase()) }); } }
  return out;
}
// Outils › Mettre à jour information de diplômes (internet) : listes de membres / références (tables INF_…)
// Swisslog lit chaque liste sur le site du club (liens du fichier SWISSLV5.INI, [URL-list]) ; ici on reprend les listes publiées
// dans la dernière base des statistiques de Swisslog (Swlstat.zip, mise à jour à chaque version : 30MDG, AGCW, ARLHS, FT8DMC, HSC…)
const AWINFO_FILE = path.join(DATA, 'awinfo.json');
const awinfoDates = () => { try { return JSON.parse(fs.readFileSync(AWINFO_FILE, 'utf8')); } catch (_) { return {}; } };
function awinfoList() {
  const s = sdbOpen(), tabs = new Set(s.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name.toUpperCase())), byTab = new Map(), dates = awinfoDates();
  for (const t of ['STD_STAT', 'PRIV_STAT']) { let rows = []; try { rows = s.prepare(`SELECT NAME, DESCTABLE FROM ${t}`).all(); } catch (_) {}
    for (const r of rows) { const tab = String(r.DESCTABLE || '').trim().toUpperCase(); if (!/^INF_/.test(tab)) continue; const n = String(r.NAME || '').trim(); if (!byTab.has(tab)) byTab.set(tab, { table: tab, names: [], std: t === 'STD_STAT' }); if (n && !byTab.get(tab).names.includes(n)) byTab.get(tab).names.push(n); } }
  return [...byTab.values()].filter((x) => x.std).map((x) => ({ ...x, name: x.table.slice(4), present: tabs.has(x.table), last: dates[x.table] || null })).sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true }));
}
let swlstatCache = null; // { file, t } : Swlstat.mdb téléchargé, gardé 12 h
async function swlstatMdb(j) {
  if (swlstatCache && Date.now() - swlstatCache.t < 12 * 3600e3 && fs.existsSync(swlstatCache.file)) return swlstatCache.file;
  j.say('Téléchargement de Swlstat.zip (swisslogforwindows.com)…');
  const r = await fetch('https://www.swisslogforwindows.com/Download/Swlstat.zip', { signal: AbortSignal.timeout(600000) }); if (!r.ok) throw new Error('swisslogforwindows.com : HTTP ' + r.status);
  const z = unzipFirst(Buffer.from(await r.arrayBuffer()), /\.mdb$/i); if (!/\.mdb$/i.test(z.name || '')) throw new Error('Swlstat.mdb absent de Swlstat.zip');
  const file = path.join(DATA, '.swlstat-cache.mdb'); fs.writeFileSync(file, z.data); swlstatCache = { file, t: Date.now() }; return file;
}
function awinfoUpdate(tables) {
  // version PC : pas de lecture de Swlstat.mdb ; on reprend tout de suite du log en ligne la base des statistiques et les listes (membres, références)
  if (WINPC) return qsync.run('awinfo', async (j) => {
    j.title = 'Listes des membres / références : reprise du log en ligne';
    j.say('Version PC : les listes sont mises à jour dans le log en ligne ; reprise de sa base des statistiques et de ses listes…');
    const st = { files: await pcRefPull() };
    j.say(st.files && st.files.length ? `Reçu du log en ligne : ${st.files.join(', ')}.` : 'Déjà à jour : ce PC a les mêmes listes que le log en ligne.');
    j.say('Pour des listes plus récentes, lancez d’abord cette mise à jour dans le log en ligne, puis ici.');
  });
  if (!mdbAvailable()) throw new Error(MDB_MSG);
  const want = [...new Set(tables.map((t) => String(t).toUpperCase()).filter((t) => /^INF_[A-Z0-9_]+$/.test(t)))]; if (!want.length) throw new Error('Aucune liste choisie');
  return qsync.run('awinfo', async (j) => {
    j.title = 'Mettre à jour information de diplômes (internet)';
    const mdb = await swlstatMdb(j), tmp = path.join(DATA, '.awinfo-' + Date.now().toString(36) + '.sqlite'), done = [], miss = [];
    try {
      j.say('Lecture des listes dans Swlstat.mdb…'); const got = await convertMdb(mdb, tmp, want, (t) => { j.title = `Lecture de la liste ${t.replace(/^INF_/i, '')}`; });
      const gotU = new Set(got.map((t) => t.toUpperCase())); for (const t of want) if (!gotU.has(t)) miss.push(t.slice(4));
      const { DatabaseSync } = require('node:sqlite'), src = new DatabaseSync(tmp, { readOnly: true }), s = sdbOpen(), dates = awinfoDates();
      for (const T of got) { if (j.stop) break; const TU = T.toUpperCase(), q = (x) => '"' + String(x).replace(/"/g, '""') + '"';
        const cols = src.prepare(`PRAGMA table_info(${q(T)})`).all().map((c) => c.name), rows = src.prepare(`SELECT * FROM ${q(T)}`).all();
        j.title = `Importation de la liste des membres ${TU.slice(4)} vers la base`; j.cnt = 0; j.total = rows.length;
        const old = s.prepare("SELECT name FROM sqlite_master WHERE type='table' AND UPPER(name)=?").get(TU), name = old ? old.name : T;
        s.exec('BEGIN');
        try { if (old) s.exec(`DROP TABLE ${q(name)}`); s.exec(`CREATE TABLE ${q(name)} (${cols.map(q).join(', ')})`);
          const ins = s.prepare(`INSERT INTO ${q(name)} (${cols.map(q).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
          for (let i = 0; i < rows.length; i++) { ins.run(...cols.map((c) => (rows[i][c] === undefined ? null : rows[i][c]))); if (i % 500 === 0) { j.cnt = i; j.pct = Math.round(((done.length + i / Math.max(1, rows.length)) / got.length) * 100); await new Promise((r) => setImmediate(r)); } }
          s.exec('COMMIT'); } catch (e) { s.exec('ROLLBACK'); throw e; }
        j.cnt = rows.length; dates[TU] = new Date().toISOString(); done.push(`${TU.slice(4)} (${rows.length})`); j.say(`${TU.slice(4)} : ${rows.length} membres / références importés.`); }
      src.close(); fs.writeFileSync(AWINFO_FILE, JSON.stringify(dates));
      j.result = `Listes mises à jour : ${done.join(', ') || 'aucune'}.` + (miss.length ? ` Absentes de Swlstat.mdb : ${miss.join(', ')}.` : '');
      // numéros de membre recopiés ensuite dans les QSO et les fiches Callbook (comme « Mise à jour des QSO's basés sur la statistique du call »)
      const gotSet = new Set(got.map((t) => t.toUpperCase())), names = memberDefsAll().filter((d) => d.present && gotSet.has(String(d.table).toUpperCase())).map((d) => d.name);
      if (names.length) { try { memberUpdate(names); j.result += ` Numéros de membre recopiés dans les QSO et le Callbook (${names.join(', ')}) : en cours.`; } catch (_) {} }
    } finally { fs.rm(tmp, { force: true }, () => {}); }
  });
}
// numéros de membre (C_SPn) et références (P_DIPL_n) d'un indicatif, d'après les tables d'information des statistiques de membres (INF_AGCW, INF_EPC…)
let memDefsCache = { t: 0, defs: [] };
function memberDefsCached() { if (Date.now() - memDefsCache.t > 60000) { let defs = []; try { defs = memberDefsAll().filter((d) => d.present); } catch (_) {} memDefsCache = { t: Date.now(), defs }; } return memDefsCache.defs; }
function memberValues(call) {
  const C = String(call || '').toUpperCase().trim(), out = {}; if (C.length < 3) return out;
  const parts = C.split('/'), base = parts.length === 1 ? C : parts.reduce((a, b) => (b.length > a.length ? b : a), '');
  let s; try { s = sdbOpen(); } catch (_) { return out; }
  for (const d of memberDefsCached()) {
    try { const r = s.prepare(`SELECT ${d.key ? `"${d.key.replace(/"/g, '')}"` : "'Y'"} AS v FROM "${d.table.replace(/"/g, '')}" WHERE UPPER(TRIM("${d.call.replace(/"/g, '')}")) IN (?, ?) LIMIT 1`).get(C, base);
      if (r) out[d.field.startsWith('C_SP') ? 'app_swisslog_c_sp' + d.field.slice(4) : 'app_swisslog_p_dipl_' + d.field.slice(7)] = String(r.v ?? 'Y').trim() || 'Y'; } catch (_) {}
  }
  return out;
}
// nouveau QSO / QSO sauvé : numéros de membre ajoutés au QSO (champs vides) et à la fiche Callbook de la station (C_SPn)
// Options › Ajout de QSO › Règles QSL › « Action QSL par défaut » de CE carnet : posée sur tout QSO qui n'a pas d'action QSL (saisie, JTDX/MSDP, API…)
function qslDefaultFill(q) { let o = {}; try { o = JSON.parse(getMeta('cfg_addopts') || '{}') || {}; } catch (_) {} const v = String(o.qslDefault || '').trim(); if (!v || !q) return q;
  let x = {}; try { x = typeof q.extra === 'string' ? JSON.parse(q.extra || '{}') || {} : { ...(q.extra || {}) }; } catch (_) { x = {}; }
  if (!String(x.app_swisslog_qsl_action || '').trim()) { x.app_swisslog_qsl_action = v; q.extra = typeof q.extra === 'string' || q.extra == null ? JSON.stringify(x) : x; } return q; }
function memberFill(q) {
  if (!q || !q.call) return q;
  const m = memberValues(q.call); if (!Object.keys(m).length) return q;
  let x = {}; try { x = typeof q.extra === 'string' ? JSON.parse(q.extra || '{}') || {} : { ...(q.extra || {}) }; } catch (_) { x = {}; }
  let ch = false; for (const [k, v] of Object.entries(m)) if (!x[k]) { x[k] = v; ch = true; }
  if (ch) q.extra = JSON.stringify(x);
  try { const call = String(q.call).toUpperCase(), row = db.prepare('SELECT extra FROM callbook WHERE call = ?').get(call); let cx = {}; try { cx = JSON.parse((row || {}).extra || '{}') || {}; } catch (_) {}
    let cc = false; for (const [k, v] of Object.entries(m)) if (k.startsWith('app_swisslog_c_sp')) { const ck = 'c_sp' + k.slice(17); if (!cx[ck]) { cx[ck] = v; cc = true; } }
    if (cc) db.prepare('INSERT INTO callbook(call, extra) VALUES(?, ?) ON CONFLICT(call) DO UPDATE SET extra=excluded.extra').run(call, JSON.stringify(cx)); } catch (_) {}
  return q;
}
function memberUpdate(names) {
  return qsync.run('member', async (j) => {
    const defs = memberDefsAll().filter((d) => names.includes(d.name) && d.present), s = sdbOpen();
    if (!defs.length) throw new Error('Aucune statistique choisie (ou table d\u2019information absente : Fichier › Importe Statistiques)');
    const qs = db.prepare('SELECT id, call, extra FROM qso').all(), upQ = db.prepare('UPDATE qso SET extra=? WHERE id=?');
    const cbGet = db.prepare('SELECT extra FROM callbook WHERE call=?'), cbUp = db.prepare('INSERT INTO callbook(call, extra) VALUES(?, ?) ON CONFLICT(call) DO UPDATE SET extra=excluded.extra');
    const base = (c) => { const p = String(c).toUpperCase().split('/'); return p.length === 1 ? p[0] : p.reduce((a, b) => (b.length > a.length ? b : a), ''); };
    for (let k = 0; k < defs.length && !j.stop; k++) {
      const d = defs[k], map = new Map(); let rows = [];
      try { rows = s.prepare(`SELECT "${d.call.replace(/"/g, '')}" AS c${d.key ? `, "${d.key.replace(/"/g, '')}" AS v` : ''} FROM "${d.table.replace(/"/g, '')}"`).all(); } catch (e) { j.say(`${d.name} : ${e.message}`); continue; }
      for (const r of rows) { const c = String(r.c || '').trim().toUpperCase(); if (c) map.set(c, String(r.v ?? 'Y').trim() || 'Y'); }
      const xk = d.field.startsWith('C_SP') ? 'app_swisslog_c_sp' + d.field.slice(4) : 'app_swisslog_p_dipl_' + d.field.slice(7), ck = 'c_sp' + d.field.slice(4);
      let n = 0, cbn = 0; const cbDone = new Set();
      db.exec('BEGIN');
      try {
        for (const q of qs) { const val = map.get(String(q.call).toUpperCase()) ?? map.get(base(q.call)); let x = {}; try { x = JSON.parse(q.extra || '{}') || {}; } catch (_) {}
          if ((x[xk] || '') === (val || '')) continue; if (val) x[xk] = val; else delete x[xk]; q.extra = JSON.stringify(x); upQ.run(q.extra, q.id); n++;
          if (d.field.startsWith('C_SP') && val && !cbDone.has(q.call)) { cbDone.add(q.call); let cx = {}; try { cx = JSON.parse((cbGet.get(q.call) || {}).extra || '{}') || {}; } catch (_) {} if (cx[ck] !== val) { cx[ck] = val; cbUp.run(q.call, JSON.stringify(cx)); cbn++; } } }
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      j.pct = Math.round(((k + 1) / defs.length) * 100); j.say(`${d.name} (${d.table} → ${d.field}) : ${map.size} membres, ${n} QSO mis à jour${cbn ? `, ${cbn} fiche(s) Callbook` : ''}.`);
    }
    j.say('Terminé.');
  });
}
// Outils › Diplômes des Châteaux : références WCA ↔ références nationales (DCE, DCI, DCFP, DFCF, DMHP, BCA) avec la table INF_WCA (WCA, HOME_REF)
function castleSync(toNational) {
  return qsync.run('castle', async (j) => {
    const s = sdbOpen(), defs = {}; for (const t of ['PRIV_STAT', 'STD_STAT']) { let rows = []; try { rows = s.prepare(`SELECT NAME, FIELD, DESCTABLE, DESCKEY FROM ${t}`).all(); } catch (_) {} for (const r of rows) if (!defs[String(r.NAME).toUpperCase()]) defs[String(r.NAME).toUpperCase()] = r; }
    const fk = (n) => { const d = defs[n]; const m = d && String(d.FIELD || '').replace(/^.*\./, '').toUpperCase().match(/^P_DIPL_(\d+)$/); return m ? 'app_swisslog_p_dipl_' + m[1] : null; };
    const wk = fk('WCA'); if (!wk) throw new Error('Statistique WCA introuvable (champ P_DIPL) dans la base des statistiques');
    const wca = s.prepare('SELECT WCA, HOME_REF FROM INF_WCA').all(); if (!wca.length) throw new Error('Table INF_WCA vide ou absente');
    const NAT = ['DCE', 'DCI', 'DCFP', 'DFCF', 'DMHP', 'BCA'].filter((n) => fk(n) && defs[n].DESCTABLE);
    const natSet = {}; for (const n of NAT) { try { natSet[n] = new Set(s.prepare(`SELECT "${String(defs[n].DESCKEY || 'REF').replace(/"/g, '')}" AS k FROM "${String(defs[n].DESCTABLE).replace(/"/g, '')}"`).all().map((r) => String(r.k || '').trim().toUpperCase())); } catch (_) { natSet[n] = new Set(); } }
    j.say(`INF_WCA : ${wca.length} châteaux ; listes nationales : ${NAT.map((n) => `${n} (${natSet[n].size})`).join(', ') || 'aucune'}.`);
    const w2h = new Map(), h2w = new Map(); for (const r of wca) { const w = String(r.WCA || '').trim().toUpperCase(), h = String(r.HOME_REF || '').trim().toUpperCase(); if (w && h) { w2h.set(w, h); h2w.set(h, w); } }
    const qs = db.prepare('SELECT id, call, extra FROM qso WHERE extra IS NOT NULL').all(), up = db.prepare('UPDATE qso SET extra=? WHERE id=?'); let n = 0;
    db.exec('BEGIN');
    try {
      for (const q of qs) { let x; try { x = JSON.parse(q.extra || '{}') || {}; } catch (_) { continue; } let ch = false;
        if (toNational) { const w = String(x[wk] || '').trim().toUpperCase(), h = w && w2h.get(w); if (h) for (const nm of NAT) if (natSet[nm].has(h) && x[fk(nm)] !== h) { x[fk(nm)] = h; ch = true; j.say(`${q.call} : ${w} → ${nm} ${h}`); } }
        else if (!x[wk]) for (const nm of NAT) { const h = String(x[fk(nm)] || '').trim().toUpperCase(), w = h && h2w.get(h); if (w) { x[wk] = w; ch = true; j.say(`${q.call} : ${nm} ${h} → WCA ${w}`); break; } }
        if (ch) { up.run(JSON.stringify(x), q.id); n++; } }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    j.say(`Terminé : ${n} QSO mis à jour.`);
  });
}
// ---------------------------------------------------------------- Outils › Administration des diplômes (STATREP / STD_STATREP + AWARD_CTRL)
const AW_5B = ['80m', '40m', '20m', '15m', '10m'], AW_PHONE = new Set(['SSB', 'USB', 'LSB', 'FM', 'AM', 'DIGITALVOICE', 'PHONE']);
function awardList() {
  const priv = (cfg().statreps || []).filter((r) => r.repid && r.statid).map((r) => ({ repid: r.repid, name: r.name, desc: r.desc, statid: r.statid, bands: r.bands, modes: r.modes, type: 'P' }));
  let std = []; try { std = sdbOpen().prepare('SELECT REPID, NAME, DESCRIPTION, StatID, Bands, Modes FROM STD_STATREP ORDER BY NAME').all().map((r) => ({ repid: +r.REPID, name: String(r.NAME || '').trim(), desc: r.DESCRIPTION || '', statid: +r.StatID || 0,
    bands: [...String(r.Bands || '').matchAll(/"([^"]*)"/g)].map((m) => m[1]), modes: [...String(r.Modes || '').matchAll(/"([^"]*)"/g)].map((m) => m[1]), type: 'S' })); } catch (_) {}
  return { priv: priv.sort((a, b) => a.name.localeCompare(b.name)), std };
}
function statNameById(id) { if (!id) return 'DXCC'; const s = sdbOpen(); for (const t of ['STD_STAT', 'PRIV_STAT']) { try { const r = s.prepare(`SELECT NAME FROM ${t} WHERE STATID=?`).get(id); if (r) return r.NAME; } catch (_) {} } return 'DXCC'; }
// entrées « bande » et « mode » d'un diplôme → test d'un QSO
function awBand(e, b) { e = String(e).toLowerCase(); if (e === '5band') return AW_5B.includes(b); if (e === 'allbands' || e === 'challenge') return !!b; return e === b; }
function awMode(e, m, sm) { e = String(e).toUpperCase(); if (e === 'MIXED' || e === 'ALLMODES') return true; if (e === 'PHONE') return AW_PHONE.has(m); if (e === 'DATA') return !!m && m !== 'CW' && !AW_PHONE.has(m); return e === m || (sm && e === sm) || (e === 'SSB' && AW_PHONE.has(m) && m !== 'FM' && m !== 'AM'); }
function awardData(repid, o = {}) {
  const A = awardList(), aw = [...A.priv, ...A.std].find((x) => x.repid === +repid); if (!aw) throw new Error('diplôme inconnu');
  const stat = statNameById(aw.statid), K = statMatrix.keyer({ db, swlctry, statdb, sdb: sdbOpen(), lookupCty, stat });
  const ctrl = new Map(db.prepare('SELECT qso, status, submit, credit FROM award_ctrl WHERE repid=?').all(+repid).map((r) => [r.qso, r]));
  const bands = aw.bands.length ? aw.bands : ['ALLBands'], modes = aw.modes.length ? aw.modes : ['Mixed'], rows = [], keysDone = new Map();
  const awDx = statMatrix.makeDxKey(swlctry, lookupCty);
  for (const q of db.prepare('SELECT id, call, qso_date, band, mode, qsl_rcvd, lotw_rcvd, eqsl_rcvd, cqz, ituz, iota, cont, gridsquare, wwff, dxcc, country, prop_mode, extra FROM qso').iterate()) {
    let x = {}; if (q.extra) { try { x = JSON.parse(q.extra); } catch (_) {} }
    const b = String(q.band || '').toLowerCase(), m = statMatrix.modeOf(q), sm = statMatrix.subOf(q, x);
    const qb = bands.map((e) => awBand(e, b)), qm = modes.map((e) => awMode(e, m, sm)); if (!qb.some(Boolean) || !qm.some(Boolean)) continue;
    if (K.check && !K.check(q, x, awDx)) continue;
    const k = K.keyOf(q, x); if (!k) continue;
    const c = ctrl.get(q.id), card = q.qsl_rcvd === 'Y', lotw = q.lotw_rcvd === 'Y';
    if (c && c.status >= 10 && c.status <= 12) keysDone.set(k, Math.max(keysDone.get(k) || 0, c.status));
    rows.push({ id: q.id, key: k, call: q.call, date: q.qso_date, band: q.band, mode: q.mode, card, lotw, eqsl: q.eqsl_rcvd === 'Y', cardnr: x.app_swisslog_qsl_cardnr || '', status: c ? c.status : 0, submit: c ? c.submit : null, credit: c ? c.credit : null, qb, qm });
  }
  for (const r of rows) { r.desc = K.desc.get(r.key) || ''; r.needed = !keysDone.has(r.key); }
  rows.sort((a, b) => a.key.localeCompare(b.key, 'fr', { numeric: true }) || String(a.date).localeCompare(String(b.date)));
  return { award: { ...aw, stat }, bands, modes, rows, keys: [...K.desc].map(([k, dsc]) => ({ key: k, desc: dsc })) };
}
// Outils › Définir DME de DCE, DEE, DEFE, DMVE, DMVEA, DVGE et EA PUENTES / Définir TPEA et Région de DME (tables d'information espagnoles)
function spainSync(kind) {
  return qsync.run('spain', async (j) => {
    const s = sdbOpen(), defs = []; for (const t of ['PRIV_STAT', 'STD_STAT']) { try { defs.push(...s.prepare(`SELECT NAME, FIELD, DESCTABLE, DESCKEY FROM ${t}`).all()); } catch (_) {} }
    const byTab = (tab) => defs.find((d) => String(d.DESCTABLE || '').toUpperCase() === tab);
    const xkey = (f) => { f = String(f || '').replace(/^.*\./, '').toUpperCase(); const m = f.match(/^P_DIPL_(\d+)$/); return m ? 'app_swisslog_p_dipl_' + m[1] : f === 'P_REGION' ? 'state' : f === 'P_SUB_REGION' ? 'cnty' : null; };
    const cols = (t) => { try { return s.prepare(`PRAGMA table_info("${t}")`).all().map((c) => c.name); } catch (_) { return []; } };
    const dmeDef = byTab('INF_DME'), dk = dmeDef && xkey(dmeDef.FIELD);
    if (!dk) throw new Error('Statistique DME (table INF_DME) introuvable dans la base des statistiques');
    const qs = db.prepare("SELECT id, call, extra FROM qso WHERE extra IS NOT NULL AND extra <> ''").all(), up = db.prepare('UPDATE qso SET extra=? WHERE id=?'); let n = 0, seen = 0;
    if (kind === 'dme') {
      const src = ['INF_DCE', 'INF_DEE', 'INF_DEFE', 'INF_DMVE', 'INF_DMVEA', 'INF_DVGE', 'INF_PUENTES'].map((t) => { const d = byTab(t), c = cols(t), k = d && xkey(d.FIELD); if (!d || !k || !c.includes('DME')) return null;
        const kc = c.find((x) => x.toUpperCase() === String(d.DESCKEY || '').toUpperCase()) || c[0]; const m = new Map(s.prepare(`SELECT "${kc}" AS k, DME FROM "${t}"`).all().map((r) => [String(r.k || '').trim().toUpperCase(), String(r.DME || '').trim()]));
        return { name: d.NAME, key: k, map: m }; }).filter(Boolean);
      j.say('Listes utilisées : ' + src.map((x) => `${x.name} (${x.map.size})`).join(', '));
      const todo = qs.map((q) => { let x; try { x = JSON.parse(q.extra) || {}; } catch (_) { return null; } return src.some((sr) => x[sr.key]) ? [q, x] : null; }).filter(Boolean);
      j.say(`Définition du DME dans ${todo.length} QSOs`);
      db.exec('BEGIN'); try { todo.forEach(([q, x], i) => { j.pct = Math.round(((i + 1) / todo.length) * 100); for (const sr of src) { const ref = String(x[sr.key] || '').trim().toUpperCase(), dme = ref && sr.map.get(ref); if (dme) { if (x[dk] !== dme) { x[dk] = dme; up.run(JSON.stringify(x), q.id); n++; j.say(`${q.call} : ${sr.name} ${ref} → DME ${dme}`); } break; } } }); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
      seen = todo.length;
    } else {
      const c = cols('INF_DME'); if (!c.length) throw new Error('Table INF_DME absente');
      const m = new Map(s.prepare('SELECT * FROM INF_DME').all().map((r) => [String(r.REFERENCIA || r[c[0]] || '').trim(), r]));
      const todo = qs.map((q) => { let x; try { x = JSON.parse(q.extra) || {}; } catch (_) { return null; } return x[dk] ? [q, x] : null; }).filter(Boolean);
      j.say(`Définition du TPEA et Région de DME dans ${todo.length} QSOs`);
      db.exec('BEGIN'); try { todo.forEach(([q, x], i) => { j.pct = Math.round(((i + 1) / todo.length) * 100); const r = m.get(String(x[dk]).trim()); if (!r) return;
        let ch = false; if (r.TPEA && x.state !== r.TPEA) { x.state = String(r.TPEA); ch = true; } if (r.PROVINCIA && x.cnty !== r.PROVINCIA) { x.cnty = String(r.PROVINCIA); ch = true; }
        if (ch) { up.run(JSON.stringify(x), q.id); n++; j.say(`${q.call} : DME ${x[dk]} → TPEA ${r.TPEA || '-'}, ${r.PROVINCIA || ''}`); } }); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
      seen = todo.length;
    }
    j.say(`Terminé : ${n} QSO mis à jour sur ${seen}.`);
  });
}
// Outils › Club Log / HAMLOG / HAMQTH / HRDLOG / QRZ › Télécharger le log : QSO pas encore envoyés (fourchette de dates, indicatif)
function bulkUpload(svc, o) {
  const key = { clublog: 'clublog', hamlog: 'hamlogeu', hamlogon: 'hamlogonline', hamqth: 'hamqth', hrdlog: 'hrdlog', qrz: 'qrzcom', qo100: 'app_swl_qo100dx' }[svc]; if (!key) throw new Error('service inconnu');
  // o.carnet : un carnet précis (envoi demandé par un PC relié au log en ligne), sinon le carnet ouvert
  const CN = o.carnet && o.carnet !== dbName ? o.carnet : dbName; if (!CN) throw new Error('Ouvrez d’abord un carnet');
  const O = OL(CN);
  return qsync.run('up_' + svc, async (j) => {
    const own = CN !== dbName, D = own ? new DatabaseSync(dbFile(CN)) : db; if (own) D.exec('PRAGMA busy_timeout = 10000');
    try {
    const w = o.all ? ['1'] : [`IFNULL(json_extract(CASE WHEN json_valid(extra) THEN extra END, '$.${key}_qso_upload_status'), '') <> 'Y'`], a = {};
    if (o.range && o.from) { w.push('qso_date >= :f'); a.f = o.from; } if (o.range && o.to) { w.push('qso_date <= :t'); a.t = o.to; }
    if (o.call) { w.push("UPPER(IFNULL(station_callsign, '')) IN (:c, '')"); a.c = String(o.call).toUpperCase(); }
    if (svc === 'qo100') w.push(QO_SQL); // QO-100 Dx Club : seulement les QSO via QO-100
    if (svc === 'hamqth' && o.all && !o.range) { // HamQTH : tout le log en un seul fichier (remplace le log sur HamQTH) au lieu de QSO par QSO
      // gros carnets (165 000 QSO) : QSO lus un par un et fichier ADIF gardé hors de la mémoire JavaScript (sinon « heap out of memory », service arrêté)
      const n = D.prepare(`SELECT count(*) AS n FROM qso WHERE ${w.join(' AND ')}`).get(a).n;
      j.say(`${n} QSO à envoyer${o.call ? ' pour ' + o.call : ''} (tous, même ceux déjà envoyés).`); if (!n) return;
      j.say('HamQTH : préparation du fichier de tout le log (il remplacera le log présent sur HamQTH)…');
      const chunks = [Buffer.from(`Export SWISSLOG Web v${VERSION}\n<ADIF_VER:5>3.1.4 <EOH>\n`)], ids = []; let buf = '';
      for (const q of D.prepare(`SELECT * FROM qso WHERE ${w.join(' AND ')} ORDER BY qso_date, time_on`).iterate(a)) { buf += rowToAdif(q, { keep: HQ_KEEP }); ids.push(q.id); if (buf.length > 1 << 20) { chunks.push(Buffer.from(buf)); buf = ''; } }
      chunks.push(Buffer.from(buf)); buf = '';
      const st = await O.hamqthFullUpload(Buffer.concat(chunks), o.call, (m) => j.say(m), () => j.stop); chunks.length = 0;
      const rj = st.rejected && typeof st.rejected === 'object' && !Array.isArray(st.rejected) ? st.rejected : { total: Array.isArray(st.rejected) ? st.rejected.length : +st.rejected || 0, records: Array.isArray(st.rejected) ? st.rejected : [] };
      const skip = new Set((rj.records || []).map((r) => +(r && r.record)).filter((x) => x > 0)); // n° d'enregistrement dans le fichier (1 = premier QSO)
      let marked = 0; D.exec('BEGIN'); try { ids.forEach((id, i) => { if (!skip.has(i + 1)) { markUploaded(id, [{ svc: 'HamQTH', ok: true }], D); marked++; } }); D.exec('COMMIT'); } catch (e) { D.exec('ROLLBACK'); throw e; } j.pct = 100;
      j.say(`Terminé : HamQTH a importé ${st.qsoCount ?? '?'} QSO` + (rj.total ? `, ${rj.total} refusés` : '') + (st.warnings && st.warnings.length ? `, ${st.warnings.length} avertissement(s)` : '') + `. ${marked} QSO marqués « envoyés à HamQTH ».`);
      for (const w2 of (st.warnings || []).slice(0, 10)) j.say('  ⚠ ' + (w2.message || w2.type || JSON.stringify(w2)).slice(0, 160) + (w2.count ? ` (${w2.count})` : ''));
      for (const r of (rj.records || []).slice(0, 30)) j.say('  ✖ ' + (typeof r === 'string' ? r : [r.reason, r.message, typeof r.record === 'string' ? r.record.slice(0, 80) : r.record].filter(Boolean).join(' — ')).slice(0, 200));
      return;
    }
    const rows = D.prepare(`SELECT * FROM qso WHERE ${w.join(' AND ')} ORDER BY qso_date, time_on`).all(a);
    j.say(`${rows.length} QSO à envoyer${o.call ? ' pour ' + o.call : ''}${o.all ? ' (tous, même ceux déjà envoyés)' : ''}.`); if (!rows.length) return;
    if (svc === 'clublog') j.say(O.conf().clublog.token ? 'Club Log : envoi avec le Token (nouvelle API).' : 'Club Log : pas de Token enregistré — ancienne méthode (e-mail, mot de passe, clé API).');
    if (svc === 'clublog' && O.conf().clublog.token) { // Club Log, API moderne : paquets de 100 QSO (1 requête par paquet), 1 paquet par seconde au plus
      const c = O.conf().clublog, api = O.clublogApi(c); let ok = 0, dup = 0, bad = 0;
      for (let i = 0; i < rows.length && !j.stop; i += 100) {
        const part = rows.slice(i, i + 100), items = part.map((q) => ({ call: String(o.call || q.station_callsign || c.call || MY_CALL).toUpperCase(), adif: rowToAdif(q) }));
        let res; try { res = await api.batch(items); }
        catch (e) { if (e.status === 429 && e.retryAfter && e.retryAfter <= 300 && !j.stop) { j.say(`Club Log : quota de la minute atteint, attente ${e.retryAfter} s…`); await new Promise((r) => setTimeout(r, e.retryAfter * 1000)); res = await api.batch(items); } else throw e; }
        part.forEach((q, k) => { const r = res[k] || {}, st = String(r.status || ''); if (/created|duplicate|updated/i.test(st)) { markUploaded(q.id, [{ svc: 'Club Log', ok: true }], D); if (/duplicate/i.test(st)) dup++; else ok++; } else { bad++; j.errors.push({ call: q.call, date: q.qso_date, time: q.time_on, band: q.band, mode: q.mode, msg: (r.message || (r.error && r.error.message) || st || 'refusé') }); } });
        j.pct = Math.round(Math.min(rows.length, i + 100) / rows.length * 100); j.say(`Club Log : ${Math.min(rows.length, i + 100)} / ${rows.length} — ${ok} envoyés, ${dup} déjà présents, ${bad} refusés`);
        if (i + 100 < rows.length) await new Promise((r) => setTimeout(r, 1100));
      }
      j.say(`Terminé : ${ok + dup} QSO marqués « envoyés à Club Log »${bad ? `, ${bad} refusé(s) :` : '.'}`);
      for (const e of j.errors.slice(0, 50)) j.say(`  ✖ ${e.call || '?'} — ${e.date || ''} ${String(e.time || '').slice(0, 5)} ${e.band || ''} ${e.mode || ''} : ${e.msg || 'refusé'}`);
      if (bad) j.say('Ces QSO ne sont pas marqués « envoyés » : corrigez-les dans le carnet, puis relancez TÉLÉCHARGER (sans « Renvoyer aussi… ») pour n’envoyer qu’eux.');
      return;
    }
    if (svc === 'clublog') { // Club Log : tout le fichier en une fois (putlogs.php)
      const c = O.conf().clublog; if (!c.email || !c.password || !c.apikey) throw new Error('Club Log : e-mail, mot de passe ou clé API manquant (Options › Carnets de trafic en ligne)');
      const fd = new FormData(); fd.append('email', c.email); fd.append('password', c.password); fd.append('callsign', o.call || rows[0].station_callsign || ''); fd.append('api', c.apikey); fd.append('clear', '0');
      fd.append('file', new Blob(['<ADIF_VER:5>3.1.0 <EOH>\n' + rows.map((q) => rowToAdif(q)).join('\n')], { type: 'text/plain' }), 'log.adi');
      const r = await fetch('https://clublog.org/putlogs.php', { method: 'POST', body: fd, signal: AbortSignal.timeout((+o.timeout || 60) * 1000) }), t = await r.text();
      if (!r.ok) throw new Error('Aucun Token Club Log enregistré : ancienne méthode utilisée. ' + clublogErr(r.status, t) + ' — Le plus simple : collez un Token (cl_…) dans Options › Carnets de trafic en ligne › CLUBLOG › « Token Club Log », puis OK.'); j.say('Club Log : ' + (t.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300) || 'OK'));
      for (const q of rows) markUploaded(q.id, [{ svc: 'Club Log', ok: true }], D); j.say(`${rows.length} QSO marqués « envoyés à Club Log ».`); return;
    }
    if (svc === 'hamlogon') { // HAMLOG.ONLINE : par indicatif ; plus de 500 QSO → fichier ADIF importé en arrière-plan, sinon paquets de 50 QSO
      const s = O.conf().hamlogon, def = String(s.station || (O.hloStatus().calls || [])[0] || stationCall()).toUpperCase(), groups = new Map();
      for (const q of rows) { const st = String(o.call || q.station_callsign || def).toUpperCase(); if (!groups.has(st)) groups.set(st, []); groups.get(st).push(q); }
      let ok = 0, bad = 0, done = 0; const tm = Math.max(20, +o.timeout || 20);
      for (const [st, list] of groups) { if (j.stop) break;
        if (list.length > 500) {
          // HAMLOG.ONLINE accepte au plus 50 Mio par fichier : le log est découpé en fichiers de 40 Mio au plus, importés l'un après l'autre
          const head = `Export SWISSLOG Web v${VERSION}\n<ADIF_VER:5>3.1.4 <EOH>\n`, MAX = 40 * 1048576, parts = []; let cur = [], size = 0;
          for (const q of list) { const a = rowToAdif(q), n = Buffer.byteLength(a); if (cur.length && size + n > MAX) { parts.push(cur); cur = []; size = 0; } cur.push([q, a]); size += n; }
          if (cur.length) parts.push(cur);
          j.say(`HAMLOG.ONLINE : ${list.length} QSO de ${st} envoyés en ${parts.length} fichier(s) ADIF (import en arrière-plan chez HAMLOG.ONLINE)…`);
          const tot = { added: 0, updated: 0, duplicates: 0, rejected: 0, total: 0 };
          for (let f = 0; f < parts.length && !j.stop; f++) { const part = parts[f];
            if (parts.length > 1) j.say(`HAMLOG.ONLINE (${st}) : fichier ${f + 1} / ${parts.length} — ${part.length} QSO (${part[0][0].qso_date} → ${part[part.length - 1][0].qso_date})`);
            const r = await O.hloImport(st, head + part.map((x) => x[1]).join(''), (m) => j.say(m), () => j.stop), c = r.counts || {};
            D.exec('BEGIN'); try { for (const [q] of part) markUploaded(q.id, [{ svc: 'HAMLOG.ONLINE', ok: true }], D); D.exec('COMMIT'); } catch (e) { D.exec('ROLLBACK'); throw e; }
            for (const k of Object.keys(tot)) tot[k] += +c[k] || 0; ok += part.length; done += part.length; j.pct = Math.round(done / rows.length * 100);
            j.say(`HAMLOG.ONLINE (${st}) fichier ${f + 1} : ${c.added ?? '?'} ajoutés, ${c.updated ?? 0} complétés, ${c.duplicates ?? 0} déjà présents, ${c.rejected ?? 0} refusés (sur ${c.total ?? part.length}).`); }
          if (parts.length > 1) j.say(`HAMLOG.ONLINE (${st}) total : ${tot.added} ajoutés, ${tot.updated} complétés, ${tot.duplicates} déjà présents, ${tot.rejected} refusés (sur ${tot.total}).`);
          if (tot.rejected) j.say('  Les QSO refusés sont ceux hors des périodes de vos indicatifs sur HAMLOG.ONLINE ou incomplets ; HAMLOG.ONLINE ne dit pas lesquels.');
          if (j.stop) j.say('Arrêté : les fichiers déjà importés sont marqués « envoyés » ; relancez TÉLÉCHARGER (sans « Renvoyer aussi… ») pour envoyer le reste.');
          continue;
        }
        for (let i = 0; i < list.length && !j.stop; i += 50) {
          const part = list.slice(i, i + 50); let r = null;
          // HAMLOG.ONLINE refuse tout le paquet dès qu'un QSO contient un accent (é, ö, ł…) : ces QSO-là partent directement sans accents
          const ad = part.map((q) => { const a0 = rowToAdif(q); return /[^\x00-\x7F]/.test(a0) ? [rowToAdif(q, { ascii: true }), true] : [a0, false]; });
          for (let k = 0; k < 4; k++) { r = await O.hloSend(st, ad.map((x) => x[0]), tm); if ((r.status === 429 || r.status === 503) && !(r.j.results || []).length && !j.stop) { const w = Math.min(120, r.retry || 10 * (k + 1)); j.say(`HAMLOG.ONLINE occupé (HTTP ${r.status}), attente ${w} s…`); await new Promise((x) => setTimeout(x, w * 1000)); continue; } break; }
          let res = r.j.results || [];
          if (!res.length && r.status >= 400 && r.status < 500 && r.status !== 401 && r.status !== 403) {
            // paquet refusé en bloc (ex. HTTP 422 « Malformed ADIF ») : QSO par QSO, puis en texte sans accents, pour envoyer les bons et nommer le fautif
            j.say(`HAMLOG.ONLINE (${st}) : paquet ${i + 1}–${i + part.length} refusé (${O.hloErr(r)}) → envoi QSO par QSO…`);
            res = [];
            for (let k = 0; k < part.length && !j.stop; k++) { const a0 = rowToAdif(part[k]), a1 = rowToAdif(part[k], { ascii: true });
              let x = await O.hloSend(st, [a0], tm), e = (x.j.results || [])[0];
              if (!e || e.status !== 'saved') { await new Promise((w) => setTimeout(w, 1500)); // second essai (sans accents s'il y en a), après une pause
                const y = await O.hloSend(st, [a1], tm), e2 = (y.j.results || [])[0];
                if (e2 && e2.status === 'saved') e = { ...e2, note: a1 !== a0 ? 'envoyé sans accents' : '' }; else e = e2 || e || { status: 'refusé', message: O.hloErr(y) }; }
              res.push({ ...e, record: k + 1 }); await new Promise((w) => setTimeout(w, 300)); }
          }
          if (!res.length) throw new Error(O.hloErr(r));
          part.forEach((q, k) => { const e = res.find((x) => +x.record === k + 1) || {}; if (e.status === 'saved' && ad[k][1] && !e.note) e.note = 'envoyé sans accents'; if (e.status === 'saved') { ok++; markUploaded(q.id, [{ svc: 'HAMLOG.ONLINE', ok: true }], D); if (e.note) (j.noAcc ||= []).push(q.call); }
            else { bad++; j.errors.push({ call: q.call, date: q.qso_date, time: q.time_on, band: q.band, mode: q.mode, msg: `${e.message || e.status || 'pas de réponse'}${e.http_status ? ' (HTTP ' + e.http_status + ')' : ''}${e.retryable ? ' — à réessayer' : ''}` }); } });
          done += part.length; j.pct = Math.round(done / rows.length * 100); j.say(`HAMLOG.ONLINE (${st}) : ${done} / ${rows.length} — ${ok} enregistrés, ${bad} refusés`);
          if (i + 50 < list.length) await new Promise((x) => setTimeout(x, 500));
        }
      }
      if (j.noAcc && j.noAcc.length) j.say(`${j.noAcc.length} QSO envoyés sans accents (HAMLOG.ONLINE refuse les accents ; votre log les garde) : ${j.noAcc.slice(0, 40).join(', ')}${j.noAcc.length > 40 ? '…' : ''}`); j.say(`Terminé : ${ok} QSO marqués « envoyés à HAMLOG.ONLINE »${bad ? `, ${bad} refusé(s) :` : '.'} (HAMLOG.ONLINE reconnaît les doublons : renvoyer ne crée pas de second QSO.)`);
      for (const e of j.errors.slice(0, 50)) j.say(`  ✖ ${e.call || '?'} — ${e.date || ''} ${String(e.time || '').slice(0, 5)} ${e.band || ''} ${e.mode || ''} : ${e.msg}`);
      return;
    }
    if (svc === 'hamlog') { // HAMLOG.EU : un compte par indicatif ; fichiers ADIF de 5 000 QSO au plus (le site accepte 20 000 QSO / 10 Mo par fichier)
      const s = O.conf().hamlog, groups = new Map(), tm = Math.max(30, +o.timeout || 30); let ok = 0, done = 0;
      for (const q of rows) { const st = String(o.call || q.station_callsign || stationCall()).toUpperCase(); if (!groups.has(st)) groups.set(st, []); groups.get(st).push(q); }
      for (const [st, list] of groups) { if (j.stop) break;
        const row = (s.rows || []).find((x) => x.call === st);
        if (!row || !row.key) { j.say(`✖ ${st} : aucun mot de passe HAMLOG.EU pour cet indicatif (Options › Carnets de trafic en ligne › HAMLOG.EU) — ${list.length} QSO non envoyés.`); continue; }
        const parts = []; let cur = [], size = 0;
        for (const q of list) { const a = rowToAdif(q), n = Buffer.byteLength(a); if (cur.length && (cur.length >= 5000 || size + n > 8 * 1048576)) { parts.push(cur); cur = []; size = 0; } cur.push([q, a]); size += n; }
        if (cur.length) parts.push(cur);
        j.say(`HAMLOG.EU : ${list.length} QSO de ${st} en ${parts.length} fichier(s)…`);
        for (let f = 0; f < parts.length && !j.stop; f++) { const part = parts[f];
          const r = await O.hleUpload(row, hleHead() + part.map((x) => x[1]).join(''), tm);
          if (!r.ok) { j.errors.push({ call: st, msg: r.msg }); j.say(`✖ ${st} fichier ${f + 1} : ${r.msg}`); if (/connexion|mot de passe/i.test(r.msg)) break; continue; }
          D.exec('BEGIN'); try { for (const [q] of part) markUploaded(q.id, [{ svc: 'HAMLOG', ok: true }], D); D.exec('COMMIT'); } catch (e) { D.exec('ROLLBACK'); throw e; }
          ok += part.length; done += part.length; j.pct = Math.round(done / rows.length * 100);
          j.say(`HAMLOG.EU (${st}) fichier ${f + 1} / ${parts.length} : ${part.length} QSO envoyés (${part[0][0].qso_date} → ${part[part.length - 1][0].qso_date})${r.msg ? ' — réponse : ' + r.msg : ''}`); }
      }
      j.say(`Terminé : ${ok} QSO marqués « envoyés à HAMLOG.EU ». Les QSO refusés par HAMLOG.EU sont dans sa page ERROR LOG.`);
      return;
    }
    if (svc === 'qo100') { // QO-100 Dx Club : UN QSO PAR REQUÊTE (l'API n'enregistre que le premier enregistrement d'un envoi groupé), ~4 par seconde
      const s = { ...O.conf().qo100, timeout: Math.max(20, +o.timeout || 20) }, def = { myGrid: stationGrid(), call: o.call || stationCall() }; let ok = 0, bad = 0;
      if (!s.apikey) throw new Error('QO-100 Dx Club : collez votre clé API dans Options › Carnets de trafic en ligne › QO-100 DX CLUB (à créer sur qo100dx.club › votre profil)');
      for (let i = 0; i < rows.length && !j.stop; i++) { const q = rows[i];
        try { await O.qo100Send(s, [qo100Record(q, def)]); markUploaded(q.id, [{ svc: 'QO-100 Dx Club', ok: true }], D); ok++; }
        catch (e) { if (e.status !== 400) { if (e.status === 429 && !j.stop) { j.say('QO-100 Dx Club occupé (HTTP 429), attente 30 s…'); await new Promise((r) => setTimeout(r, 30000)); i--; continue; } throw e; }
          bad++; j.errors.push({ call: q.call, date: q.qso_date, time: q.time_on, band: q.band, mode: q.mode, msg: e.message.replace(/^QO-100 Dx Club : /, '') }); }
        j.pct = Math.round(((i + 1) / rows.length) * 100); if ((i + 1) % 25 === 0 || i + 1 === rows.length) j.say(`QO-100 Dx Club : ${i + 1} / ${rows.length} — ${ok} acceptés, ${bad} refusés`);
        await new Promise((r) => setTimeout(r, 250));
      }
      j.say(`Terminé : ${ok} QSO marqués « envoyés à QO-100 Dx Club »${bad ? `, ${bad} refusé(s) :` : '.'}`);
      for (const e of j.errors.slice(0, 50)) j.say(`  ✖ ${e.call || '?'} — ${e.date || ''} ${String(e.time || '').slice(0, 5)} ${e.mode || ''} : ${e.msg}`);
      if (bad) j.say('Ces QSO ne sont pas marqués « envoyés » : corrigez-les (locator, mode…), puis relancez TÉLÉCHARGER pour n’envoyer qu’eux.');
      return;
    }
    const only = { hamlog: 'hamlog', hamqth: 'hamqth', hrdlog: 'hrdlog', qrz: 'qrz' }[svc]; let ok = 0, dup = 0; j.fails = 0;
    for (let i = 0; i < rows.length && !j.stop; i++) {
      const q = rows[i], r = (await O.upload(o.call ? { ...q, station_callsign: q.station_callsign || o.call } : q, rowToAdif(q), only))[0];
      j.pct = Math.round(((i + 1) / rows.length) * 100);
      if (r && r.ok) { ok++; if (/^déjà/i.test(r.msg || '')) dup++; markUploaded(q.id, [r], D); if (ok % 50 === 0) j.say(`${ok} QSO traités (${dup} déjà présents)…`); }
      else { j.errors.push({ call: q.call, date: q.qso_date, time: q.time_on, band: q.band, mode: q.mode, msg: r ? r.msg : 'erreur' }); j.say(`${q.call} ${q.qso_date} : ${r ? r.msg : 'erreur'}`);
        if (/manquant|non configur|pas encore pris en charge|incorrect|invalid|aucune clé/i.test(r ? r.msg : '') || (++j.fails >= 5 && !ok)) { j.say('Arrêt : vérifiez la connexion et les identifiants (Options › Carnets de trafic en ligne).'); break; } }
    }
    j.say(`Terminé : ${ok - dup} QSO envoyés, ${dup} déjà présents, ${j.errors.length} erreur(s).`);
    } finally { if (own) try { D.close(); } catch (_) {} }
  });
}
const udplog = new UdpLog();
const udplogApply = () => { const c = wsjtxConf(), n = n1mmConf(), l = c.slots.map((s, i) => ({ key: 'slot' + (i + 1), port: s.port, tcp: s.tcp, on: s.on })).filter((s) => s.on);
  if (n.enabled) l.push({ key: 'n1mm', port: n.port }); udplog.configure(l); };
// enregistrement en temps réel : doublon = même indicatif, date et bande à 2 minutes près
// o.noUpload : pas d'envoi aux carnets en ligne ni de CallBook (QSO recopié d'un autre SWISSLOG Web) ; o.mark : origine notée dans extra (app_swl_src) ; o.quiet : pas d'avis à la page
// références d'un QSO (châteaux WCA/DCE… = statistiques Swisslog P_DIPL, POTA, SOTA, WWFF, IOTA, SIG) : activation de plusieurs références à la fois =
// le même QSO noté une fois par référence, même heure → ce ne sont PAS des doublons. Une seule des deux fiches sans référence : même QSO.
const REF_RE = /^(app_swisslog_p_dipl_\d+|(my_)?(sig|sig_info|pota_ref|sota_ref|wwff_ref|iota|wca))$/i;
function refSig(r) { let x = r.extra; if (typeof x === 'string') { try { x = JSON.parse(x); } catch (_) { x = {}; } } x = x || {}; const out = [];
  for (const [k, v] of Object.entries(x)) if (REF_RE.test(k) && String(v ?? '').trim()) out.push(k.toLowerCase() + '=' + String(v).trim().toUpperCase());
  if (r.iota && String(r.iota).trim()) out.push('iota=' + String(r.iota).trim().toUpperCase()); return [...new Set(out)].sort().join('|'); }
const sameRefs = (a, b) => { const x = refSig(a), y = refSig(b); return !x || !y || x === y; };
// synchronisation : « par exemplaire » (comme l'import ADIF) — chaque QSO transmis porte son rang parmi les QSO semblables
// (même indicatif, date, bande, mode, à 2 minutes près) de son carnet : le 2e d'une activation de 2 châteaux arrive même si rien ne les distingue
const tsec = (x) => { x = String(x || '').replace(/:/g, '').padEnd(6, '0'); return +x.slice(0, 2) * 3600 + +x.slice(2, 4) * 60 + +x.slice(4, 6); };
function occOf(D, q) { return D.prepare("SELECT time_on, mode FROM qso WHERE call=? AND qso_date=? AND IFNULL(band,'')=? AND id<=?").all(q.call, q.qso_date, q.band || '', q.id).filter((r) => Math.abs(tsec(r.time_on) - tsec(q.time_on)) <= 120 && sameMode(r.mode, q.mode)).length || 1; }
const withOcc = (adif, n) => String(adif).replace(/<EOR>/i, `<APP_SWL_OCC:${String(n).length}>${n}<EOR>`);
const takeOcc = (r) => { const n = parseInt(r.app_swl_occ, 10); delete r.app_swl_occ; return n > 0 ? n : 0; };
// ---------- synchronisation des modifications : « la modification la plus récente gagne », confirmations jamais retirées
// identifiant des QSO déjà présents avant la 3.00 : calculé de la même façon partout (indicatif, date, heure, bande, mode, rang) → le même QSO a le même identifiant en ligne et sur chaque PC
function uidKey(r) { return [String(r.call || '').toUpperCase().trim(), String(r.qso_date || '').replace(/\D/g, ''), String(r.time_on || '').replace(/\D/g, '').padEnd(6, '0').slice(0, 6), String(r.band || '').toLowerCase().trim(), String(r.mode || '').toUpperCase().trim()].join('|'); }
function ensureUids(D) {
  try { const m = D.prepare("SELECT v FROM meta WHERE k='uid_v'").get(); if (m && m.v === '1') return; } catch (_) {}
  const rows = D.prepare("SELECT id, call, qso_date, time_on, band, mode, extra FROM qso WHERE (CASE WHEN json_valid(extra) THEN json_extract(extra, '$.app_swl_uid') END) IS NULL ORDER BY id").all();
  if (rows.length) { const seen = new Map(), up = D.prepare("UPDATE qso SET extra = json_set(CASE WHEN json_valid(extra) THEN extra ELSE '{}' END, '$.app_swl_uid', ?) WHERE id = ?");
    D.exec('BEGIN'); try { for (const r of rows) { const k = uidKey(r), n = (seen.get(k) || 0) + 1; seen.set(k, n); up.run(crypto.createHash('sha1').update(k + '#' + n).digest('hex').slice(0, 32), r.id); } D.exec('COMMIT'); } catch (e) { D.exec('ROLLBACK'); throw e; } }
  setMeta(D, 'uid_v', '1');
}
// Swisslog 5.118 : références DEE à 4 chiffres (EB-001 → EB-0001) et LLOTA préfixées LL (ES-0001 → LLES-0001), converties une fois par carnet
function convert5118(D) {
  try { const m = D.prepare("SELECT v FROM meta WHERE k='conv5118'").get(); if (m) return 0; } catch (_) { return 0; }
  if (!fs.existsSync(STATDB)) return 0; let s; try { s = sdbOpen(); } catch (_) { return 0; }
  const keyOf = (name) => { for (const tb of ['PRIV_STAT', 'STD_STAT']) { try { const r = s.prepare(`SELECT FIELD FROM ${tb} WHERE UPPER(NAME) = ?`).get(name); const mm = r && String(r.FIELD || '').replace(/^.*\./, '').toUpperCase().match(/^P_DIPL_(\d+)$/); if (mm) return 'app_swisslog_p_dipl_' + mm[1]; } catch (_) {} } return null; };
  const dee = keyOf('DEE'), llota = [keyOf('LLOTA'), 'app_on6dplog_llota'].filter(Boolean);
  const fixDee = (v) => String(v).replace(/^([A-Z]{1,3})-(\d{1,3})$/i, (_, a, n) => `${a.toUpperCase()}-${n.padStart(4, '0')}`);
  const fixLl = (v) => (/^LL/i.test(v) ? v : /^[A-Z0-9]{1,3}-\d+$/i.test(v) ? 'LL' + String(v).toUpperCase() : v);
  const keys = [...(dee ? [dee] : []), ...llota]; let n = 0;
  if (keys.length) {
    const rows = D.prepare(`SELECT id, extra FROM qso WHERE ${keys.map(() => 'extra LIKE ?').join(' OR ')}`).all(...keys.map((k) => `%"${k}"%`)), up = D.prepare('UPDATE qso SET extra = ? WHERE id = ?');
    D.exec('BEGIN'); try { for (const r of rows) { let x; try { x = JSON.parse(r.extra || '{}') || {}; } catch (_) { continue; } let ch = false;
        if (dee && x[dee]) { const v = String(x[dee]).split(/[,;]\s*/).map(fixDee).join(', '); if (v !== String(x[dee])) { x[dee] = v; ch = true; } }
        for (const k of llota) if (x[k]) { const v = String(x[k]).split(/[,;]\s*/).map(fixLl).join(', '); if (v !== String(x[k])) { x[k] = v; ch = true; } }
        if (ch) { up.run(JSON.stringify(x), r.id); n++; } } D.exec('COMMIT'); } catch (e) { D.exec('ROLLBACK'); throw e; } }
  setMeta(D, 'conv5118', String(n)); if (n) console.log(`Swisslog 5.118 : ${n} QSO avec références DEE / LLOTA converties au nouveau format`); return n;
}
const CONF_RE = /(^|_)(qsl_rcvd|qsl_sent|lotw_rcvd|lotw_sent|eqsl_rcvd|eqsl_sent|upload_status)$/i, YES = (v) => /^[YV]$/i.test(String(v ?? '').trim());
const DATE_RE = /(qslrdate|qslsdate|qsl_rdate|qsl_sdate|upload_date)$/i;
const pX = (e) => { if (!e) return {}; if (typeof e === 'object') return e; try { return JSON.parse(e) || {}; } catch (_) { return {}; } };
// QSO modifié tel qu'il voyage : identifiant, date de modification, champs
function chgOut(q) { const x = pX(q.extra), row = {}; for (const f of FIELDS) if (f !== 'extra') row[f] = q[f] ?? null; const ex = { ...x }; delete ex.app_swl_src; delete ex.app_swl_from; row.extra = ex; return { uid: x.app_swl_uid, mod: x.app_swl_mod || '', row }; }
// applique une modification reçue si elle est plus récente que la fiche d'ici ; les confirmations / envois déjà cochés ici sont gardés
function applyChange(D, rec) {
  if (!rec || !rec.uid || !rec.mod || !rec.row) return 'bad';
  let cur = D.prepare("SELECT * FROM qso WHERE (CASE WHEN json_valid(extra) THEN json_extract(extra, '$.app_swl_uid') END) = ? LIMIT 1").get(rec.uid);
  if (!cur) { // identifiant inconnu ici : le même QSO à 2 minutes près, s'il n'y en a qu'un
    const R = rec.row, c = D.prepare("SELECT * FROM qso WHERE call=? AND qso_date=? AND IFNULL(band,'')=?").all(R.call, R.qso_date, R.band || '').filter((r) => Math.abs(tsec(r.time_on) - tsec(R.time_on)) <= 120 && sameMode(r.mode, R.mode));
    if (c.length !== 1) return 'unknown'; cur = c[0]; }
  const lx = pX(cur.extra); if (lx.app_swl_mod && String(rec.mod) <= String(lx.app_swl_mod)) return 'older';
  const R = rec.row, nx = { ...pX(R.extra) }, set = {}; let kept = false; // kept : une confirmation d'ici a été gardée → la fiche fusionnée doit repartir vers l'expéditeur
  for (const f of FIELDS) { if (f === 'extra') continue; let v = R[f] === undefined ? cur[f] : R[f]; if (CONF_RE.test(f) && YES(cur[f]) && !YES(v)) { v = cur[f]; kept = true; } set[f] = v; }
  for (const [k, v] of Object.entries(lx)) { if (CONF_RE.test(k) && YES(v) && !YES(nx[k])) { nx[k] = v; kept = true; } else if (DATE_RE.test(k) && v && !nx[k]) nx[k] = v; }
  for (const k of ['app_swl_src', 'app_swl_from']) { if (lx[k] !== undefined) nx[k] = lx[k]; else delete nx[k]; }
  nx.app_swl_uid = rec.uid; nx.app_swl_mod = kept ? new Date(Date.parse(rec.mod) + 1).toISOString() : String(rec.mod); // +1 ms : un peu plus récente que celle reçue, elle repart
  const cols = Object.keys(set); D.prepare(`UPDATE qso SET ${cols.map((c) => `"${c}" = ?`).join(', ')}, extra = ? WHERE id = ?`).run(...cols.map((c) => set[c]), JSON.stringify(nx), cur.id);
  return 'applied';
}
const sameMode = (a, b) => { a = String(a || '').toUpperCase().trim(); b = String(b || '').toUpperCase().trim(); return !a || !b || a === 'MFSK' || b === 'MFSK' || a === b; };
// QO-100 avec transverter : fréquence IF notée par le programme (432 540 kHz) → fréquence montante (2 400 040 kHz) ; réglage de ce serveur (Outils › QO-100 : fréquence IF…)
// ---------------------------------------------------------------- CONTESTS (comme N1MM : un log séparé par contest, base contests.db de cette installation)
const contestLib = require('./lib/contests'), CONTEST_DEFS = [...require('./lib/contest-defs'), ...require('./lib/contest-n1mm')]; // fiches détaillées puis liste N1MM (fiches simplifiées)
const UDC_DIR = path.join(DATA, 'contests-udc');
let cdb = null;
function cdbOpen() {
  if (cdb) return cdb;
  cdb = new DatabaseSync(path.join(DATA, 'contests.db'));
  cdb.exec(`CREATE TABLE IF NOT EXISTS clog (id INTEGER PRIMARY KEY AUTOINCREMENT, contest TEXT NOT NULL, name TEXT, created TEXT, cfg TEXT);
    CREATE TABLE IF NOT EXISTS cqso (id INTEGER PRIMARY KEY AUTOINCREMENT, log INTEGER NOT NULL, ts TEXT NOT NULL, call TEXT NOT NULL, band TEXT, mode TEXT, freq REAL, sn INTEGER, snt TEXT, rcv TEXT, op TEXT, copied INTEGER DEFAULT 0);
    CREATE INDEX IF NOT EXISTS i_cqso_log ON cqso(log, ts);`);
  return cdb;
}
function contestDefs() {
  const out = [...CONTEST_DEFS];
  try { for (const f of fs.readdirSync(UDC_DIR)) if (f.endsWith('.json')) { try { out.push(JSON.parse(fs.readFileSync(path.join(UDC_DIR, f), 'utf8'))); } catch (_) {} } } catch (_) {}
  return out;
}
const contestDef = (id) => contestDefs().find((d) => d.id === id);
const cLookup = (call) => lookupCty(call);
function clogGet(id) { const r = cdbOpen().prepare('SELECT * FROM clog WHERE id = ?').get(+id); if (!r) return null; let cfg = {}; try { cfg = JSON.parse(r.cfg || '{}'); } catch (_) {} return { ...r, cfg }; }
function cqsoRows(log) { return cdbOpen().prepare('SELECT * FROM cqso WHERE log = ? ORDER BY ts, id').all(+log).map((q) => { let snt = {}, rcv = {}; try { snt = JSON.parse(q.snt || '{}'); rcv = JSON.parse(q.rcv || '{}'); } catch (_) {} return { ...q, snt, rcv }; }); }
// QSO de contest → carnet de trafic ouvert (CONTEST_ID, SRX/STX, échange, locator, zone, IOTA)
function cqsoToCarnet(L, def, q) {
  const r = q.rcv || {}, sn = q.snt || {}, ts = String(q.ts), x = { contest_id: def.cab || def.id };
  if (r.nr) x.srx = String(r.nr); if (q.sn) x.stx = String(q.sn);
  const rs = Object.entries(r).filter(([k]) => !['rst', 'nr'].includes(k)).map(([, v]) => v).filter(Boolean).join(' '); if (rs) x.srx_string = rs;
  const ss = Object.entries({ ...(L.cfg.sent || {}), ...sn }).filter(([k]) => !['rst', 'nr', 'loc', 'grid', 'zone'].includes(k) && (def.sent || []).flat().length).map(([, v]) => v).filter(Boolean).join(' '); if (ss) x.stx_string = ss;
  if (r.state) x.state = String(r.state).toUpperCase();
  const row = { qso_date: ts.slice(0, 10), time_on: ts.slice(11, 19), call: q.call, band: q.band, freq: q.freq || null, mode: q.mode, rst_sent: sn.rst || contestLib.RST(q.mode), rst_rcvd: r.rst || contestLib.RST(q.mode),
    gridsquare: (r.loc || r.grid || '') ? String(r.loc || r.grid).toUpperCase() : null, iota: r.iota ? String(r.iota).toUpperCase() : null, station_callsign: String(L.cfg.mycall || '').toUpperCase() || null, my_grid: L.cfg.loc || null, extra: JSON.stringify(x) };
  if (r.zone && /^\d+$/.test(r.zone)) { if (def.zone === 'itu') row.ituz = +r.zone; else if (def.zone === 'cq') row.cqz = +r.zone; }
  return row;
}
const QOIF_FILE = path.join(DATA, 'qo100if.json');
// une ligne par bande IF : [nom, active, IF de, IF à (kHz), décalage (kHz)] — 144 540 → 2 400 040, 432 540 → 2 400 040, 1 296 540 → 2 400 040
const QOIF_DEF = [{ name: '2m', on: false, from: 144500, to: 145000, off: 2255500 }, { name: '70cm', on: false, from: 432500, to: 433000, off: 1967500 }, { name: '23cm', on: false, from: 1296500, to: 1297000, off: 1103500 }];
let qoIfCache = null;
function qoIfConf() { if (qoIfCache) return qoIfCache; let c = {}; try { c = JSON.parse(fs.readFileSync(QOIF_FILE, 'utf8')) || {}; } catch (_) {}
  let rules = Array.isArray(c.rules) ? c.rules : null;
  if (!rules) { rules = QOIF_DEF.map((r) => ({ ...r })); if (c.from) rules[1] = { name: '70cm', on: !!c.on, from: +c.from, to: +c.to, off: +c.off }; } // ancien réglage (3.40) : une seule plage, en 70cm
  for (const r of rules) if (r.name === '2m' && r.from === 145500 && r.to === 146000 && r.off === 2254500) Object.assign(r, { from: 144500, to: 145000, off: 2255500 }); // 3.41 : IF 2m 145,540 au lieu de 144,540
  return (qoIfCache = { rules }); }
const qoIfRule = (f) => qoIfConf().rules.find((r) => r.on && f >= r.from && f <= r.to);
function qoIfFix(q) { const f = +q.freq, r = f && qoIfRule(f); if (!r) return false;
  q.freq = Math.round(f + r.off); q.band = bandOf(q.freq) || '13cm'; q.prop_mode = 'SAT'; q.sat_name ||= 'QO-100'; return true; }
function logRealtime(q, src, o = {}) {
  try {
    if (!q || !q.call || !q.qso_date) return { error: 'CALL ou QSO_DATE manquant' }; q.call = String(q.call).toUpperCase(); if (q.freq) q.freq = Math.round(+q.freq * 1e4) / 1e4; if (src !== 'mirror') { qoIfFix(q); memberFill(q); qslDefaultFill(q); } enrich(q);
    const s = (t) => { t = String(t || '').replace(/:/g, '').padEnd(6, '0'); return +t.slice(0, 2) * 3600 + +t.slice(2, 4) * 60 + +t.slice(4, 6); };
    if (!o.d && !dbName) { fs.appendFileSync(PENDING, rowToAdif(q) + '\n'); sse('pending', { n: pendingCount(), call: q.call }); return { pending: true }; } // aucun carnet ouvert : mis en attente
    const D = o.d || db, ins = o.ins || insertStmt; // o.d / o.ins : un autre carnet que celui qui est ouvert (synchronisation)
    // doublon : même indicatif, date, bande ET mode (FT8 puis FT4 à la même minute = 2 QSO), à 2 minutes près ; MFSK ou mode vide = n'importe quel mode
    const near = D.prepare("SELECT id, time_on, time_off, mode, extra, iota, rst_sent, rst_rcvd, gridsquare FROM qso WHERE call=? AND qso_date=? AND IFNULL(band,'')=?").all(q.call, q.qso_date, q.band || '').filter((r) => Math.abs(s(String(r.time_on || '').replace(/:/g, '')) - s(q.time_on)) <= 120 && sameMode(r.mode, q.mode));
    const dup = o.occ ? near.length >= o.occ : near.some((r) => sameRefs(r, q)); // o.occ : rang « par exemplaire » transmis par la synchronisation
    if (dup) { const upd = (src !== 'mirror' && src !== 'attente' && src !== 'contest' && !o.mark && !o.occ) ? progMerge(D, q, near, s) : 0;
      if (upd && !o.quiet && D === db) sse('udplog', { id: upd, call: q.call, src: 'update' }); return { dup: true, updated: upd || undefined }; }
    // marques de la synchronisation posées dès l'insertion (une mise à jour juste après compterait comme une « modification » à recopier)
    if (o.mark || o.from) { let x = {}; try { x = q.extra ? (typeof q.extra === 'string' ? JSON.parse(q.extra) : q.extra) || {} : {}; } catch (_) { x = {}; }
      if (o.mark) x.app_swl_src = o.mark; if (o.from) x.app_swl_from = o.from; else if (o.mark) delete x.app_swl_from; q.extra = JSON.stringify(x); } // app_swl_from : clé (PC) qui a envoyé ce QSO
    const r = ins.run(bindRow(q)), id = Number(r.lastInsertRowid);
    if (!o.quiet) sse('udplog', { id, call: q.call, src }); if (src !== 'mirror' && !o.mark) mirrorKick('qso');
    // avertissement : QSO fait avec un autre indicatif que celui du carnet (ex. QSO d'OR0L arrivé dans le carnet ON6DP) — /P, /M… ignorés
    if (src !== 'mirror' && !o.mark) { try { const base = (c) => String(c || '').toUpperCase().trim().split('/').reduce((a, b) => (b.length > a.length ? b : a), ''), cn = o.carnet || dbName;
      const sc = base(q.station_callsign), cb = base(D === db ? stationCall() : carnetCall(cn));
      if (sc && cb && sc !== cb) sse('callmismatch', { id, call: q.call, station: String(q.station_callsign).toUpperCase(), carnet: cn, carnetCall: cb, to: sc !== cn.toUpperCase() && NAME_RE.test(sc) && fs.existsSync(dbFile(sc)) ? sc : '' }); } catch (_) {} } if (!o.noUpload && D === db) { onlineUpload(id, undefined, 0, dbName, src === 'mirror'); cbFillLater(id); } else if (!o.noUpload && o.carnet) setImmediate(() => { onlineUpload(id, undefined, 0, o.carnet, src === 'mirror'); cbFillLater(id, o.carnet); }); // après la fin de la transaction de l'appelant
    return { id };
  } catch (e) { console.error('enregistrement temps réel :', e.message); return { error: e.message }; }
}
// QSO d'un programme (WSJT-X, JTDX-ON, MSHV, N1MM…) déjà dans le carnet : en général sauvé 10 s après le RR73 par la fenêtre Ajout de QSOs,
// avec les reports par défaut du mode (-10 / -10) parce que le programme n'avait pas encore enregistré le QSO (il le fait au 73 reçu).
// Les vrais reports du programme remplacent alors ces valeurs par défaut (ou vides) ; un locator plus précis et l'heure de fin vide sont complétés.
// La modification part ensuite vers le PC par la synchronisation (déclencheur t_qso_mod).
const RST_DEF = new Set(['', '-10', '-15', '59', '599', '595', '5NN']);
function progMerge(D, q, near, s) {
  try {
    const r = near.filter((x) => sameMode(x.mode, q.mode)).sort((x, y) => Math.abs(s(String(x.time_on || '')) - s(q.time_on)) - Math.abs(s(String(y.time_on || '')) - s(q.time_on)))[0]; if (!r || !r.id) return 0;
    const set = {}, v = (x) => String(x ?? '').trim();
    for (const k of ['rst_sent', 'rst_rcvd']) if (v(q[k]) && v(q[k]) !== v(r[k]) && RST_DEF.has(v(r[k]).toUpperCase())) set[k] = v(q[k]);
    const g = v(q.gridsquare).toUpperCase(), cur = v(r.gridsquare).toUpperCase();
    if (/^[A-R]{2}\d{2}/.test(g) && (!cur || (g.length > cur.length && g.startsWith(cur)))) set.gridsquare = g;
    if (v(q.time_off) && !v(r.time_off)) set.time_off = v(q.time_off);
    const ks = Object.keys(set); if (!ks.length) return 0;
    D.prepare(`UPDATE qso SET ${ks.map((k) => k + ' = ?').join(', ')} WHERE id = ?`).run(...ks.map((k) => set[k]), r.id);
    return r.id;
  } catch (e) { console.error('QSO du programme (mise à jour) :', e.message); return 0; }
}
// QSO venu d'un programme (WSJT-X, JTDX, N1MM, Ultimate Remote, API) : comme la copie automatique de la fenêtre Ajout de QSO, la fiche du CallBook
// (QRZ.com, QRZCQ ou HamQTH) remplit les champs VIDES choisis dans Options › Callbook (Instruction de copie des champs) : nom, QTH, état, comté, IOTA, QSL-Manager.
// Le locator transmis n'est remplacé que par un locator plus précis qui le prolonge (KO84 → KO84UF). Un indicatif à la fois (file d'attente), sans bloquer l'enregistrement.
const cbQueue = []; let cbBusy = false;
// carnet : celui où le QSO a été enregistré (un QSO d'OP0P arrive dans le carnet OP0P même si ON6DP est ouvert)
function cbFillLater(id, carnet) { if (!id || !qrz.ok) return; const C = qrz.conf().copy || {}; if (!C.auto) return; cbQueue.push({ id, carnet: carnet || dbName }); if (cbQueue.length > 500) cbQueue.shift(); if (!cbBusy) cbRun(); }
async function cbRun() {
  cbBusy = true;
  try {
    while (cbQueue.length) {
      const it = cbQueue.shift(), id = it.id, open = it.carnet === dbName; let D = db;
      if (!open) { if (!it.carnet || !fs.existsSync(dbFile(it.carnet))) continue; try { D = new DatabaseSync(dbFile(it.carnet)); D.exec('PRAGMA busy_timeout = 10000'); } catch (e) { console.error('CallBook (carnet ' + it.carnet + ') :', e.message); continue; } }
      try {
      const q = D.prepare('SELECT id, call, dxcc, name, qth, iota, qsl_via, gridsquare, extra FROM qso WHERE id = ?').get(id); if (!q) continue;
      let c = null; try { c = await qrz.lookup(String(q.call).split('/').sort((a, b) => b.length - a.length)[0]); } catch (e) { console.error('CallBook (QSO ' + id + ') :', e.message); continue; }
      if (!c) continue;
      // carnet fermé ou changé pendant la recherche : on rouvre son fichier
      if (open && D !== db) { try { D = new DatabaseSync(dbFile(it.carnet)); D.exec('PRAGMA busy_timeout = 10000'); } catch (_) { continue; } }
      const C = qrz.conf().copy || {}, emp = (v) => v === null || v === undefined || String(v).trim() === '';
      let x = {}; try { x = q.extra ? JSON.parse(q.extra) : {}; } catch (_) { x = {}; }
      const before = JSON.stringify([q.name, q.qth, q.iota, q.qsl_via, q.gridsquare, x]);
      // locator : celui du programme (4 caractères en FT8) est remplacé par celui du CallBook s'il le prolonge (KO84 → KO84UF), ou rempli s'il manque
      const g = String(c.grid || '').toUpperCase().trim(), cur = String(q.gridsquare || '').toUpperCase().trim();
      if (C.geo !== false && /^[A-R]{2}\d{2}([A-X]{2}(\d{2})?)?$/.test(g) && (!cur || (g.length > cur.length && g.startsWith(cur)))) q.gridsquare = g;
      if (C.first && emp(q.name) && (c.nick || c.first)) q.name = c.nick || c.first;
      if (C.qth && emp(q.qth) && c.qth) q.qth = c.qth;
      if (C.state && c.state && (emp(x.state) || isMainLand(q.dxcc, x.state))) x.state = c.state; // « Main Land » par défaut : remplacé par la région QRZ
      if (C.county && emp(x.cnty) && c.county) x.cnty = c.county;
      if (C.iota && emp(q.iota) && c.iota) q.iota = c.iota;
      if (C.qslmgr && emp(q.qsl_via) && c.qslmgr && c.qslmgr.length <= 15 && /^[A-Z0-9/]+$/i.test(c.qslmgr)) q.qsl_via = c.qslmgr.toUpperCase();
      if (JSON.stringify([q.name, q.qth, q.iota, q.qsl_via, q.gridsquare, x]) === before) continue;
      D.prepare('UPDATE qso SET name = ?, qth = ?, iota = ?, qsl_via = ?, gridsquare = ?, extra = ? WHERE id = ?').run(q.name ?? null, q.qth ?? null, q.iota ?? null, q.qsl_via ?? null, q.gridsquare || null, Object.keys(x).length ? JSON.stringify(x) : null, id);
      if (open && it.carnet === dbName) sse('udplog', { id, call: q.call, src: 'callbook' });
      } finally { if (D !== db) try { D.close(); } catch (_) {} }
    }
  } finally { cbBusy = false; }
}
udplog.on('adif', (t, k) => { for (const r of parseAdif(t)) logRealtime(adifToRow(r), k); });
udplog.on('row', (q, k) => logRealtime(adifToRow(q), k));
const wsjtx = new Wsjtx();
const enrichDecode = (d) => { const o = enrichSpot({ call: d.call, qrg: (d.dial + d.df) / 1000, comment: d.mode, de: '', time: '', id: 0 }); return { ...d, st: o.st, bst: o.bst, lotw: o.lotw, eqsl: o.eqsl, country: o.country, dxcc: o.dxcc, band: o.band }; };
// début et fin de QSO dans WSJT-X / JTDX / JTDX-ON / MSHV (comme Swisslog 5) : la fenêtre Ajout de QSOs s'ouvre avec la station appelée (wsjtxqso),
// et la fin du QSO (RR73 / 73 reçu de lui, ou notre 73 / RR73 émis) est signalée (wsjtxend) pour sauver le QSO si le programme ne l'a pas enregistré lui-même
const WQ = new Map();   // instance → { call, end }
const wqBase = (c) => String(c || '').toUpperCase().replace(/[<>]/g, '').split('/').reduce((a, b) => (b.length > a.length ? b : a), '');
function wqEnd(I, call, how) { const q = WQ.get(I.id); if (!q || q.call !== call || q.end) return; q.end = how; sse('wsjtxend', { id: I.id, call, how }); }
// QRG en kHz comme dans le carnet : FI QO-100 (432,540…) ou descente 10 489,5 MHz → montée 2400,xxx MHz
const wqFreq = (dial, txDf) => { let fk = dial ? (+dial + (+txDf || 0)) / 1000 : 0; if (fk >= 10489500 && fk <= 10490000) fk -= 8089500; else if (fk) { const qq = { freq: fk }; if (qoIfFix(qq)) fk = qq.freq; } return Math.round(fk * 100) / 100; };
// événements « en direct » (début de QSO de JTDX-ON par Internet) : aussi relayés au SWISSLOG Web du PC qui attend sur /api/ext/wait
const LIVE = { seq: 0, list: [] };
function liveEv(ev, d) { sse(ev, d); LIVE.list.push({ seq: ++LIVE.seq, t: Date.now(), ev, d }); if (LIVE.list.length > 30) LIVE.list.shift(); }
// indicatif de trafic du programme qui appartient à un AUTRE carnet (OP0P alors que ON6DP est ouvert) : rien n'est envoyé à la fenêtre Ajout de QSOs du carnet ouvert
//  (le QSO, lui, est enregistré dans le carnet de cet indicatif) ; une fenêtre déjà remplie pour ce programme est vidée
const wqOther = (de) => { try { return de ? carnetForCall(de) : ''; } catch (_) { return ''; } };
wsjtx.on('status', (I) => { try { if (wqOther(I.deCall)) { const q0 = WQ.get(I.id); if (q0) { WQ.delete(I.id); if (!q0.end) sse('wsjtxdxclr', { id: I.id, call: q0.call }); } return; }
  const call = String(I.dxCall || '').toUpperCase().trim(), q = WQ.get(I.id);
  if (call && (!q || q.call !== call)) { WQ.set(I.id, { call, end: '' });
    sse('wsjtxqso', { id: I.id, call, grid: String(I.dxGrid || '').toUpperCase(), dial: I.dial, txDf: I.txDf, freq: wqFreq(I.dial, I.txDf), mode: I.mode, report: I.report || '' }); }
  else if (!call && q) { WQ.delete(I.id); if (!q.end) sse('wsjtxdxclr', { id: I.id, call: q.call }); } // « Effacer » dans le programme : fenêtre Ajout de QSOs vidée
  // notre dernier message émis : « DXCALL MYCALL 73 » ou « … RR73 »
  const t = String(I.txMsg || '').toUpperCase().trim().split(/\s+/); if (call && t.length >= 3 && wqBase(t[0]) === wqBase(call) && /^(73|RR73)$/.test(t[t.length - 1])) wqEnd(I, call, 'tx ' + t[t.length - 1]); } catch (_) {} });
wsjtx.on('decode', (d) => { try { const I = wsjtx.inst.get(d.id), q = I && WQ.get(d.id); if (!q || !I) return; const w = String(d.msg || '').toUpperCase().trim().split(/\s+/);
  if (w.length >= 3 && wqBase(w[1]) === wqBase(q.call) && (!I.deCall || wqBase(w[0]) === wqBase(I.deCall)) && /^(RR73|RRR|73)$/.test(w[w.length - 1])) wqEnd(I, q.call, 'rx ' + w[w.length - 1]); } catch (_) {} });
wsjtx.on('decode', (d) => sse('wsjtx', enrichDecode(d)));
// programme (WSJT-X, JTDX-ON, MSHV…) qui trafique avec l'indicatif d'un AUTRE carnet (OP0P alors que ON6DP est ouvert) : son indicatif DX n'est pas
//  envoyé aux fenêtres du carnet ouvert (Ajout de QSOs, etc.) — dxCall vide, otherLog = carnet de cet indicatif, dxCallOther = l'indicatif DX
function wsList() { return wsjtx.list().map((i) => { let o = ''; try { o = i.deCall ? carnetForCall(i.deCall) : ''; } catch (_) {}
  return o ? { ...i, otherLog: o, dxCallOther: i.dxCall, dxCall: '', dxGrid: '' } : i; }); }
wsjtx.on('status', () => sse('wsjtxst', wsList()));
wsjtx.on('clear', (i) => sse('wsjtxclr', i.id));
wsjtx.on('adif', (t) => { for (const r of parseAdif(t)) logRealtime(adifToRow(r), 'wsjtx'); });
wsjtx.on('row', (q) => logRealtime(adifToRow(q), 'wsjtx'));
wsjtx.on('state', () => sse('wsjtxst', wsList()));
cluster.on('line', (l) => sse('line', l));
cluster.on('state', (s) => sse('state', s));

const qrz = new Callbook(path.join(DATA, 'callbook.json')); // QRZ, QRZCQ ou HAMQTH (Options › Callbook CD / Bases de données Internet)
// stations américaines (USA, Alaska, Hawaï) : comté au format de Swisslog « XX-COMTE » (état en 2 lettres, comme la statistique US_COUNTIES : CA-ALAMEDA, MO-ST. CHARLES)
let usCtyMap = null, usCtyAt = '';
function usCountyKeys() {
  const v = (() => { try { return statVersion().date || ''; } catch (_) { return ''; } })(); if (usCtyMap && usCtyAt === v) return usCtyMap;
  usCtyMap = new Map(); usCtyAt = v; const nk = (s) => String(s).toUpperCase().replace(/^(\w\w)-SAINTE?\b\.?/, '$1-ST').replace(/\bSAINTE?\b|\bST\b\.?/g, 'ST').replace(/\s+(COUNTY|PARISH|BOROUGH|CENSUS AREA|MUNICIPALITY|CITY AND BOROUGH)$/, '').replace(/[^A-Z0-9-]/g, '');
  try { const s = sdbOpen(); for (const tb of ['PRIV_STAT', 'STD_STAT']) { let d; try { d = s.prepare(`SELECT DESCTABLE, DESCKEY FROM ${tb} WHERE UPPER(NAME) = 'US_COUNTIES'`).get(); } catch (_) {} if (!d || !/^INF_\w+$/.test(d.DESCTABLE || '')) continue;
      const col = s.prepare(`PRAGMA table_info("${d.DESCTABLE}")`).all().map((c) => c.name).find((c) => c.toUpperCase() === String(d.DESCKEY || '').toUpperCase()); if (!col) continue;
      for (const r of s.prepare(`SELECT "${col}" k FROM "${d.DESCTABLE}"`).all()) if (r.k) usCtyMap.set(nk(r.k), String(r.k).trim()); break; } } catch (_) {}
  usCtyMap.nk = nk; return usCtyMap;
}
function usCounty(c) {
  if (!c || !c.county) return c; const st = String(c.state || '').trim().toUpperCase();
  const us = [291, 6, 110].includes(c.dxccnr) || /^(United States|USA|Alaska|Hawaii)/i.test(c.country || c.land || '');
  if (!us || !/^[A-Z]{2}$/.test(st)) return c;
  let name = String(c.county).trim().replace(/^[A-Z]{2}\s*[-,]\s*/i, ''); if (!name) return c;
  const want = `${st}-${name.toUpperCase()}`, m = usCountyKeys(), hit = m.get(m.nk ? m.nk(want) : want);
  return { ...c, countyRaw: c.county, county: hit || want };
}
{ const lk = qrz.lookup.bind(qrz); qrz.lookup = async (call) => usCounty(await lk(call)); }

// ---------------------------------------------------------------- QSL-Manager : fichiers texte « INDICATIF MANAGER » (RACB, DF6EX…)
let qslIdx = {};
const qslMgrConf = () => { try { return { dbs: [{ id: 'qrz', on: true }, { id: 'ik3qar', on: false }], ...JSON.parse(fs.readFileSync(path.join(DATA, 'qslmgr.json'), 'utf8')) }; } catch (_) { return { none: false, racb: false, df6ex: false, internet: true, proxy: '', port: '', dbs: [{ id: 'qrz', on: true }, { id: 'ik3qar', on: false }] }; } };
function qslFileInfo(k) { const f = path.join(DATA, 'qslmgr', k + '.txt'); if (!fs.existsSync(f)) return null; let name = ''; try { name = fs.readFileSync(path.join(DATA, 'qslmgr', k + '.name'), 'utf8'); } catch (_) {} return { name, size: fs.statSync(f).size }; }
function qslFileLookup(k, call) {
  if (!qslIdx[k]) {
    const m = new Map(), f = path.join(DATA, 'qslmgr', k + '.txt');
    if (fs.existsSync(f)) for (const line of decodeAnsi(fs.readFileSync(f)).split(/\r?\n/)) {
      const t = line.trim().toUpperCase().split(/[\s;,\t|]+/).filter(Boolean);
      if (t.length >= 2 && /^[A-Z0-9/]{3,15}$/.test(t[0]) && /\d/.test(t[0])) { const rest = t.slice(1).filter((x) => x !== 'VIA' && x !== 'QSL'); if (rest.length && !m.has(t[0])) m.set(t[0], rest.join(' ')); }
    }
    qslIdx[k] = m;
  }
  return qslIdx[k].get(call) || null;
}
// ---------------------------------------------------------------- Fonctions › Rafraîchit les QSOs (table des pays)
let refreshJob = null;
const locToLatLon = (g) => {
  g = String(g || '').trim().toUpperCase(); if (!/^[A-R]{2}\d{2}([A-X]{2})?/.test(g)) return null;
  let lon = (g.charCodeAt(0) - 65) * 20 - 180 + (+g[2]) * 2, lat = (g.charCodeAt(1) - 65) * 10 - 90 + (+g[3]);
  if (/^[A-R]{2}\d{2}[A-X]{2}/.test(g)) { lon += (g.charCodeAt(4) - 65) / 12 + 1 / 24; lat += (g.charCodeAt(5) - 65) / 24 + 1 / 48; } else { lon += 1; lat += 0.5; }
  return { lat, lon };
};
const distKm = (a, b) => { const r = Math.PI / 180, x = Math.sin(a.lat * r) * Math.sin(b.lat * r) + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lon - a.lon) * r); return Math.round(6371 * Math.acos(Math.min(1, Math.max(-1, x)))); };
const adifLat = (v) => { const a = Math.abs(v), d = Math.floor(a); return `${v < 0 ? 'S' : 'N'}${String(d).padStart(3, '0')} ${((a - d) * 60).toFixed(3).padStart(6, '0')}`; };
const adifLon = (v) => { const a = Math.abs(v), d = Math.floor(a); return `${v < 0 ? 'W' : 'E'}${String(d).padStart(3, '0')} ${((a - d) * 60).toFixed(3).padStart(6, '0')}`; };
// préfixe WPX : ce qui précède le dernier groupe de lettres (ON6DP -> ON6, 2E0ABC -> 2E0) ; EA8/ON6DP -> EA8 ; sans chiffre : + 0
function wpxPrefix(call) {
  const parts = String(call || '').toUpperCase().split('/').filter(Boolean), SUF = new Set(['P', 'M', 'MM', 'AM', 'QRP', 'A', 'B', 'LH', 'R', 'T']);
  const main = parts.filter((p) => !SUF.has(p)).sort((a, b) => b.length - a.length)[0] || parts[0] || '';
  const other = parts.find((p) => p !== main && !SUF.has(p) && !/^\d$/.test(p));
  if (other && other.length < main.length) return /\d/.test(other) ? other : other + '0';
  const m = main.match(/^(.*\d)[A-Z]+$/); let pfx = m ? m[1] : (main.match(/^[A-Z]+/) || [''])[0].slice(0, 2) + '0';
  const dg = parts.find((p) => /^\d$/.test(p)); if (dg) pfx = pfx.replace(/\d+$/, dg);
  return pfx;
}
async function runRefresh(job, ids, F, CB = {}) {
  const my0 = locToLatLon(stationGrid());
  const up = db.prepare('UPDATE qso SET cont=:cont, country=:country, dxcc=:dxcc, cqz=:cqz, ituz=:ituz, extra=:extra WHERE id=:id');
  const get = db.prepare('SELECT id, call, qso_date, gridsquare, my_grid, cont, country, dxcc, cqz, ituz, name, qth, iota, qsl_via, extra FROM qso WHERE id = ?');
  const up2 = db.prepare('UPDATE qso SET name=:name, qth=:qth, iota=:iota, qsl_via=:qsl_via, cqz=:cqz, ituz=:ituz, extra=:extra WHERE id=:id');
  const useCb = Object.keys(CB).length > 0, useCt = Object.keys(F).length > 0;
  const emp = (v) => v === null || v === undefined || String(v).trim() === '' || (typeof v === 'number' && v === 0);
  for (let i = 0; i < ids.length; i += 2000) {
    db.exec('BEGIN');
    try {
      for (const id of ids.slice(i, i + 2000)) {
        const q = get.get(id); if (!q) continue;
        let e = null;
        if (!useCt) { job.done++; continue; }
        if (swlctry.ok) e = swlctry.lookup(q.call, q.qso_date);
        else { const c = lookupCty(q.call); e = c && { dxcc: c.pfx, name: c.country, code: null, region: null, cont: c.cont, itu: c.ituz, waz: c.cqz, wae: null, lat: c.lat, lon: c.lon, utc: c.utc }; }
        job.done++;
        if (!e) { job.notFound++; continue; }
        let x = {}; try { x = q.extra ? JSON.parse(q.extra) : {}; } catch (_) { x = {}; }
        const before = JSON.stringify([q.cont, q.country, q.dxcc, q.cqz, q.ituz, x]);
        const put = (k, cur, val, setter) => { if (val === null || val === undefined || val === '') return; if (F[k] === 'replace' || emp(cur)) setter(val); };
        if (F.cont) put('cont', q.cont, e.cont, (v) => { q.cont = v; });
        if (F.dxcc) { put('dxcc', q.country, e.name, (v) => { q.country = v; }); put('dxcc', q.dxcc, e.code, (v) => { q.dxcc = +v; }); }
        if (F.itu) put('itu', q.ituz, e.itu, (v) => { q.ituz = +v; });
        if (F.waz) put('waz', q.cqz, e.waz, (v) => { q.cqz = +v; });
        // Région : « Main Land » par défaut, seulement si le champ est vide — ou, en mode remplacer, si la valeur actuelle n'est pas une région de ce pays ;
        //  une vraie région (QRZ, opérateur) n'est jamais écrasée par Main Land
        if (F.region && e.region) { let bad = false; if (F.region === 'replace' && !emp(x.state) && e.code) { try { bad = !swlctry.regionsOf(e.code).some((g) => g.abbr === String(x.state).trim()); } catch (_) {} }
          if (emp(x.state) || bad) x.state = e.region; }
        if (F.tz) put('tz', x.app_swisslog_p_timediff, e.utc, (v) => { x.app_swisslog_p_timediff = String(v); });
        if (F.wae) put('wae', x.app_swisslog_p_wae, e.wae, (v) => { x.app_swisslog_p_wae = v; });
        if (F.wpx) put('wpx', x.pfx, wpxPrefix(q.call), (v) => { x.pfx = v; });
        if (F.coord && Number.isFinite(e.lat) && Number.isFinite(e.lon)) put('coord', x.lat, adifLat(e.lat), () => { x.lat = adifLat(e.lat); x.lon = adifLon(e.lon); });
        if (F.dist) {
          const me = locToLatLon(q.my_grid) || my0, him = locToLatLon(q.gridsquare) || (Number.isFinite(e.lat) && Number.isFinite(e.lon) ? { lat: e.lat, lon: e.lon } : null);
          if (me && him) put('dist', x.distance, String(distKm(me, him)), (v) => { x.distance = v; });
        }
        if (JSON.stringify([q.cont, q.country, q.dxcc, q.cqz, q.ituz, x]) !== before) {
          up.run({ id: q.id, cont: q.cont ?? null, country: q.country ?? null, dxcc: q.dxcc ?? null, cqz: q.cqz ?? null, ituz: q.ituz ?? null, extra: Object.keys(x).length ? JSON.stringify(x) : null });
          job.changed++;
        }
      }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    await new Promise((r) => setImmediate(r));
  }
  // CallBook QRZ.com : un appel par indicatif (mémorisé), après la table des pays
  if (useCb) {
    job.phase = 'en cours'; job.step = 'CallBook'; job.done = 0;
    const emp = (v) => v === null || v === undefined || String(v).trim() === '' || v === 0;
    for (const id of ids) {
      if (job.cancel) break;
      const q = get.get(id); job.done++; if (!q) continue;
      let c;
      try { c = await qrz.lookup(q.call.split('/').sort((a, b) => b.length - a.length)[0]); } catch (e) { job.cbErrors++; job.lastError = e.message; if (/configur|refus|password|username/i.test(e.message)) throw e; continue; }
      if (!c) { job.cbNotFound++; continue; }
      let x = {}; try { x = q.extra ? JSON.parse(q.extra) : {}; } catch (_) { x = {}; }
      const before = JSON.stringify([q.name, q.qth, q.iota, q.qsl_via, q.cqz, q.ituz, x]);
      const put = (k, cur, val, set) => { if (val === null || val === undefined || val === '') return; if (CB[k] === 'replace' || emp(cur)) set(val); };
      if (CB.first || CB.middle || CB.last) {
        const nm = [CB.first ? c.first : '', CB.middle ? c.middle : '', CB.last ? c.last : ''].filter(Boolean).join(' ');
        if (nm && (CB.nameReplace || emp(q.name))) q.name = nm;
      }
      put('qth', q.qth, c.qth, (v) => { q.qth = v; }); put('state', isMainLand(q.dxcc, x.state) ? '' : x.state, c.state, (v) => { x.state = v; }); put('cnty', x.cnty, c.county, (v) => { x.cnty = v; });
      put('tz', x.app_swisslog_p_timediff, c.utc === null ? null : String(c.utc), (v) => { x.app_swisslog_p_timediff = v; });
      if (CB.coord && Number.isFinite(c.lat) && Number.isFinite(c.lon)) put('coord', x.lat, adifLat(c.lat), () => { x.lat = adifLat(c.lat); x.lon = adifLon(c.lon); });
      put('waz', q.cqz, c.cqz, (v) => { q.cqz = v; }); put('itu', q.ituz, c.ituz, (v) => { q.ituz = v; }); put('iota', q.iota, c.iota, (v) => { q.iota = v; }); put('via', q.qsl_via, c.qslmgr, (v) => { q.qsl_via = v; });
      if (JSON.stringify([q.name, q.qth, q.iota, q.qsl_via, q.cqz, q.ituz, x]) !== before) {
        up2.run({ id: q.id, name: q.name ?? null, qth: q.qth ?? null, iota: q.iota ?? null, qsl_via: q.qsl_via ?? null, cqz: q.cqz ?? null, ituz: q.ituz ?? null, extra: Object.keys(x).length ? JSON.stringify(x) : null });
        job.changed++;
      }
    }
  }
  job.phase = 'terminé';
}

// ---------------------------------------------------------------- relire un mot de passe / une clé enregistré(e) (bouton 👁 sur un champ vide)
// seulement après le mot de passe de connexion à SWISSLOG Web (vérifié par le processus principal, avant le passage au log d'un compte inscrit)
const REVEAL = { qo100: ['apikey'], clublog: ['password', 'apikey', 'token'], eqsl: ['password'], hamqth: ['password'], hrdlog: ['code'], lotw: ['password', 'tqslPass'] };
function readSecret(dir, svc, field, carnet) {
  svc = String(svc || ''); field = String(field || '');
  if (svc === 'callbook') { const c = readJson(path.join(dir, 'callbook.json')) || {}; if (!['qrz', 'qrzcq', 'hamqth', 'hamcall'].includes(field)) return null;
    return (c[field] || {}).password || (field === 'qrz' && c.password) || ''; }
  if (!REVEAL[svc] || !REVEAL[svc].includes(field)) return null;
  const n = NAME_RE.test(String(carnet || '')) ? carnet : '', c = readJson(olFileIn(dir, n, olMainIn(dir))) || {}; return (c[svc] || {})[field] || '';
}
const revealFails = new Map();
function revealSecret(b, dir, check) {
  const v = readSecret(dir, b.svc, b.field, b.carnet); if (v === null) return [400, { error: 'champ inconnu' }];
  if (check) { const r = check(String(b.password || '')); if (r !== true) return [403, r]; }
  if (!v) return [200, { value: '', empty: true }];
  return [200, { value: v }];
}

// ---------------------------------------------------------------- synchronisation avec un autre SWISSLOG Web (ex. ce PC ↔ swisslog.on6dp.be)
// Fichier › Synchroniser avec un SWISSLOG Web en ligne : adresse + clé « Programmes externes (API) » du log en ligne. Toutes les minutes :
//  - relève : QSO en ligne de n° > pullAfter (sans ceux envoyés d'ici) → ajoutés ici, marqués « mirror » (pas renvoyés, pas envoyés aux carnets en ligne d'ici)
//  - envoi : QSO faits ici (n° > pushAfter, pas « mirror ») → POST /api/ext/qso (le log en ligne les envoie ensuite à LoTW, eQSL… selon ses réglages)
// Doublons ignorés des deux côtés (même indicatif, date, bande à 2 min). Modifications, suppressions et confirmations ultérieures : pas relayées.
const MIRROR_FILE = path.join(DATA, 'mirror.json');
// tables de référence recopiées du log en ligne (statistiques et listes de membres, table des pays de Swisslog, cty.dat…)
const MIRROR_SHARED = ['swlstat.db', 'swlstat-version.json', 'swlctry.db', 'swlctry-version.json', 'cty.dat', 'dxcc-swisslog.json', 'awinfo.json'];
async function mirrorFiles(c, st) {
  const L = await mirrorFetch(c, '/api/ext/files'); if (!Array.isArray(L.files)) return; const seen = { ...(c.files || {}) };
  for (const f of L.files) {
    if (!MIRROR_SHARED.includes(f.name)) continue; const loc = path.join(DATA, f.name);
    if (fs.existsSync(loc) && seen[f.name] && seen[f.name] >= f.mtime) continue;
    const r = await fetch(String(c.url).replace(/\/+$/, '') + '/api/ext/file?name=' + encodeURIComponent(f.name), { headers: { Authorization: 'Bearer ' + c.key }, signal: AbortSignal.timeout(900000) });
    if (!r.ok) throw new Error(`${f.name} : HTTP ${r.status}`);
    const tmp = loc + '.recu'; fs.writeFileSync(tmp, Buffer.from(await r.arrayBuffer()));
    if (f.name === 'swlstat.db') sdbClose(); if (f.name === 'swlctry.db') swlctry.close();
    for (let k = 0; ; k++) { try { fs.rmSync(loc, { force: true }); fs.renameSync(tmp, loc); break; } catch (e) { if (k >= 5) { fs.rmSync(tmp, { force: true }); throw new Error(`${f.name} : fichier occupé (${e.code || e.message})`); } await new Promise((z) => setTimeout(z, 1000)); } }
    if (f.name === 'cty.dat') loadCty();
    seen[f.name] = f.mtime; (st.files = st.files || []).push(f.name); mirrorSave({ ...mirrorConf(), files: seen });
  }
  if (st.files && st.files.length) sse('refdata', { files: st.files });
}
// identifiant de cette installation : empêche de synchroniser un log avec lui-même
const INSTANCE_ID = (() => { const f = path.join(DATA, 'instance.json'); let j = readJson(f); if (!j.id) { j = { id: crypto.randomBytes(8).toString('hex') }; try { fs.writeFileSync(f, JSON.stringify(j)); } catch (_) {} } return j.id; })();
// plusieurs carnets : pairs = [{ local, remote, pullAfter, pushAfter, last, lastError, pulledTotal, pushedTotal }] (ancien format : un seul « carnet »)
const mirrorConf = () => { const c = readJson(MIRROR_FILE);
  if (!Array.isArray(c.pairs)) { c.pairs = c.carnet && NAME_RE.test(c.carnet) ? [{ local: c.carnet, remote: c.carnet, pullAfter: c.pullAfter, pushAfter: c.pushAfter, pulledTotal: c.pulledTotal || 0, pushedTotal: c.pushedTotal || 0 }] : []; }
  delete c.carnet; delete c.pullAfter; delete c.pushAfter; return c; };
const mirrorPairSave = (local, patch) => { const c = mirrorConf(); c.pairs = c.pairs.map((x) => (x.local === local ? { ...x, ...patch } : x)); mirrorSave(c); };
// nouveau carnet vide (indicatif tiré du nom s'il en a la forme : OP0P, ON6DP-contest → ON6DP)
function newCarnet(name) {
  const nd = new DatabaseSync(dbFile(name)); try { nd.exec(SCHEMA); const fromName = String(name).split(/[-_]/)[0];
    setMeta(nd, 'station_call', (/^[A-Z0-9]{1,3}\d[A-Z0-9]{1,4}$/i.test(fromName) ? fromName : stationCall()).toUpperCase()); setMeta(nd, 'station_grid', stationGrid());
    setMeta(nd, 'created', new Date().toISOString()); setMeta(nd, 'created_from', 'synchronisation'); } finally { nd.close(); }
}
const mirrorSave = (c) => fs.writeFileSync(MIRROR_FILE, JSON.stringify(c, null, 1), { mode: 0o600 });
let mirrorBusy = false, mirrorTimer = null;
async function mirrorFetch(c, pathq, opt = {}) {
  const r = await fetch(String(c.url).replace(/\/+$/, '') + pathq, { ...opt, headers: { Authorization: 'Bearer ' + c.key, 'User-Agent': `SWISSLOG-Web/${VERSION} (synchronisation)`, ...(opt.headers || {}) }, signal: AbortSignal.timeout(120000) });
  const t = await r.text(); let j = {}; try { j = JSON.parse(t); } catch (_) {}
  if (r.status === 401) throw new Error('clé refusée par le log en ligne (Fichier › Programmes externes (API) › Créer la clé, sur le log en ligne)');
  if (!r.ok && r.status !== 422) throw new Error(`HTTP ${r.status} ${j.error || t.slice(0, 120)}`);
  return j;
}
async function mirrorRun(why) {
  const c = mirrorConf(); if (!c.url || !c.key || mirrorBusy) return null; mirrorBusy = true;
  const st = { at: new Date().toISOString(), pulled: 0, pushed: 0, dups: 0, why, pairs: [] };
  try {
    const ping = await mirrorFetch(c, '/api/ext/ping'); if (ping.instance && ping.instance === INSTANCE_ID) throw new Error('cette adresse est ce log-ci : la synchronisation se règle dans le SWISSLOG Web du PC (http://localhost:9100), pas sur le log en ligne');
    // tables de référence : au premier passage puis une fois par jour
    if (!c.filesAt || Date.now() - Date.parse(c.filesAt) > 86400e3 || MIRROR_SHARED.slice(0, 3).some((n) => n !== 'swlstat-version.json' && !fs.existsSync(path.join(DATA, n)))) { try { await mirrorFiles(c, st); mirrorSave({ ...mirrorConf(), filesAt: new Date().toISOString() }); } catch (e) { st.filesError = e.message; } }
    // jamais le carnet ouvert « par défaut » : seulement les carnets choisis (sinon un nouveau carnet OP0P se remplirait avec le log ON6DP)
    const pairs = c.pairs.filter((x) => NAME_RE.test(x.local || '') && NAME_RE.test(x.remote || ''));
    if (!pairs.length) { const e = new Error('choisissez le carnet à synchroniser (Carnet :)'); e.code = 'nocarnet'; throw e; }
    for (const P of pairs) { const r = await mirrorPair(c, P); st.pairs.push(r); st.pulled += r.pulled; st.pushed += r.pushed; st.dups += r.dups; }
    const errs = st.pairs.filter((x) => x.error);
    const cur = mirrorConf(); mirrorSave({ ...cur, last: st, lastOk: errs.length < st.pairs.length ? st.at : cur.lastOk, lastError: null });
    return st;
  } catch (e) { const cur = mirrorConf(); mirrorSave({ ...cur, lastError: { at: st.at, msg: e.name === 'TimeoutError' ? 'délai dépassé' : e.message, code: e.code }, last: st }); return { ...st, error: e.message, code: e.code }; }
  finally { mirrorBusy = false; }
}
// un carnet du PC (P.local) ↔ un carnet du log en ligne (P.remote, créé là-bas s'il n'existe pas) ; en-tête X-SWL-Carnet sur chaque requête
async function mirrorPair(c, P) {
  const at = new Date().toISOString(), st = { at, local: P.local, remote: P.remote, pulled: 0, pushed: 0, dups: 0 };
  if (!fs.existsSync(dbFile(P.local))) { st.error = `carnet ${P.local} introuvable`; mirrorPairSave(P.local, { lastError: { at, msg: st.error } }); return st; }
  // toujours une connexion à part (même pour le carnet ouvert) : ouvrir un autre carnet pendant la synchronisation ne la casse plus
  const D = new DatabaseSync(dbFile(P.local)); D.exec('PRAGMA busy_timeout = 10000'); D.exec(SCHEMA); try { ensureUids(D); } catch (_) {} const ins = D.prepare(`INSERT INTO qso (${cols}) VALUES (${FIELDS.map((f) => ':' + f).join(',')})`);
  const H = { 'X-SWL-Carnet': P.remote }, F = (q, o = {}) => mirrorFetch(c, q, { ...o, headers: { ...H, ...(o.headers || {}) } });
  let pullAfter = P.pullAfter, pushAfter = P.pushAfter;
  try {
    const ping = await F('/api/ext/ping', { headers: { 'X-SWL-Create': '1' } });
    if (ping.carnet !== P.remote) { const e = new Error(`le log en ligne a répondu avec son carnet ${ping.carnet || '?'} au lieu de ${P.remote} : mettez à jour le log en ligne (version 2.81 ou plus)`); e.code = 'old'; e.info = { remote: P.remote, got: ping.carnet || '?' }; throw e; }
    // garde-fou : l'indicatif du carnet local doit être celui du carnet en ligne (ON6DP ↔ ON6DP, pas OP0P ↔ ON6DP)
    // indicatif de la station du carnet OU indicatif de ses QSO (ex. carnet OP0P importé de Swisslog mais réglé ON6DP) ; le réglage est corrigé d'après les QSO
    const LC = carnetCalls(D), RC = (Array.isArray(ping.calls) ? ping.calls : [ping.call]).filter(Boolean).map(baseCall), localCall = LC.meta || LC.top;
    const lm = LC.meta && RC.includes(baseCall(LC.meta)), lt = LC.top && RC.includes(baseCall(LC.top));
    if (!lm && lt) setMeta(D, 'station_call', LC.top);
    if (RC.length && (LC.meta || LC.top) && !lm && !lt) { const e = new Error(`le carnet ${P.local} est celui de ${localCall.toUpperCase()}, le carnet en ligne ${P.remote} est celui de ${String(ping.call).toUpperCase()} : choisissez le bon carnet`); e.code = 'call'; e.info = { carnet: P.local, local: localCall.toUpperCase(), remote: String(ping.call).toUpperCase() }; throw e; }
    // log en ligne 2.94+ (QSO des autres PC transmis) : une fois, tout relire depuis le début pour récupérer les QSO des autres PC jusque-là retenus (doublons ignorés)
    // (2.96 : doublons comparés aussi sur le mode → une relecture de plus pour récupérer les QSO jusque-là pris pour des doublons)
    if (!P.pull298 && verNum(ping.version) >= verNum('2.98')) { pullAfter = 0; mirrorPairSave(P.local, { pull294: true, pull296: true, pull297: true, pull298: true, pullAfter: 0 }); } // 2.98 : doublons « par exemplaire » (rang transmis par le log en ligne)
    // le log en ligne a été séquencé à nouveau (Outils › Séquencer à nouveau les QSOs) : ses numéros ont changé → tout relire une fois (doublons ignorés)
    if (ping.reseq && ping.reseq !== P.reseqSeen) { if (P.reseqSeen !== undefined || pullAfter >= 0) pullAfter = 0; mirrorPairSave(P.local, { reseqSeen: ping.reseq, pullAfter: pullAfter >= 0 ? pullAfter : undefined }); }
    if (!(pullAfter >= 0)) { const j = await F('/api/ext/qso?after=-1'); pullAfter = c.pullAll ? 0 : j.max; }
    if (!(pushAfter >= 0)) pushAfter = c.pushExisting ? 0 : D.prepare('SELECT IFNULL(MAX(id), 0) m FROM qso').get().m;
    // relève (au plus 25 × 2000 QSO par passage : le premier passage d'un gros log prend quelques minutes)
    for (let page = 0; page < 25; page++) {
      const j = await F(`/api/ext/qso?mirror=1&limit=2000&after=${pullAfter}`), recs = parseAdif(j.adif || '');
      if (recs.length) { D.exec('BEGIN'); try { for (const r of recs) { const occ = takeOcc(r), x = logRealtime(adifToRow(r), 'mirror', { noUpload: true, mark: 'mirror', quiet: true, d: D, ins, occ }); if (x && x.id) st.pulled++; else if (x && x.dup) st.dups++; } } finally { D.exec('COMMIT'); } }
      const before = pullAfter; pullAfter = Math.max(pullAfter, +j.upto || 0); mirrorPairSave(P.local, { pullAfter, progress: { at: new Date().toISOString(), pulled: st.pulled, dups: st.dups, upto: pullAfter, max: +j.max || 0 } }); // avancement visible dans la fenêtre
      if (!recs.length || pullAfter === before) break;
    }
    // envoi des QSO faits ici
    const myCall = (lt && !lm ? LC.top : localCall) || stationCall();
    for (let page = 0; page < 25; page++) {
      const rows = D.prepare("SELECT * FROM qso WHERE id > ? AND (extra IS NULL OR NOT json_valid(extra) OR json_extract(extra, '$.app_swl_src') IS NOT 'mirror') ORDER BY id LIMIT 1000").all(pushAfter);
      if (!rows.length) { pushAfter = Math.max(pushAfter, D.prepare('SELECT IFNULL(MAX(id), 0) m FROM qso').get().m); break; }
      const j = await F('/api/ext/qso', { method: 'POST', headers: { 'Content-Type': 'text/plain', 'X-SWL-Mirror': '1' }, body: rows.map((q) => withOcc(rowToAdif({ ...q, station_callsign: String(q.station_callsign || myCall).toUpperCase().trim() }), occOf(D, q))).join('') });
      st.pushed += +j.added || 0; st.dups += +j.duplicates || 0; pushAfter = rows[rows.length - 1].id; mirrorPairSave(P.local, { pushAfter });
    }
    // rapports de statistique : un carnet du PC sans rapports à lui reprend une fois ceux du carnet en ligne (ex. repris de Swisslog)
    if (!P.repsDone && verNum(ping.version) >= verNum('3.08')) { try { const has = D.prepare("SELECT v FROM meta WHERE k='cfg_statreps'").get();
      if (!has) { const j = await F('/api/ext/statreps'); if (Array.isArray(j.statreps) && j.statreps.length) { setMeta(D, 'cfg_statreps', JSON.stringify(j.statreps)); if (P.local === dbName) cfgCache = null; st.reps = j.statreps.length; } }
      mirrorPairSave(P.local, { repsDone: true }); } catch (_) {} }
    // modifications (log en ligne 3.00+) : celles d'en ligne d'abord, puis celles d'ici ; la plus récente gagne, confirmations jamais retirées
    st.modIn = 0; st.modOut = 0;
    if (verNum(ping.version) >= verNum('3.00')) {
      let cPull = P.chgPull, cPush = P.chgPush;
      if (!(cPull >= 0)) { cPull = (await F('/api/ext/changes?after=-1')).max || 0; mirrorPairSave(P.local, { chgPull: cPull }); }
      if (!(cPush >= 0)) { cPush = D.prepare('SELECT IFNULL(MAX(seq), 0) m FROM qso_chg').get().m; mirrorPairSave(P.local, { chgPush: cPush }); }
      for (let page = 0; page < 20; page++) {
        const j = await F(`/api/ext/changes?after=${cPull}&limit=500`); if (!j.rows || !j.rows.length) { cPull = Math.max(cPull, +j.max || 0); break; }
        D.exec('BEGIN'); try { for (const rec of j.rows) if (applyChange(D, rec) === 'applied') st.modIn++; D.exec('COMMIT'); } catch (e) { D.exec('ROLLBACK'); throw e; }
        cPull = +j.upto || cPull; mirrorPairSave(P.local, { chgPull: cPull });
      }
      for (let page = 0; page < 20; page++) {
        const rows = D.prepare('SELECT c.seq, q.* FROM qso_chg c JOIN qso q ON q.id = c.id WHERE c.seq > ? ORDER BY c.seq LIMIT 500').all(cPush); if (!rows.length) break;
        const j = await F('/api/ext/changes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rows: rows.map(chgOut) }) });
        st.modOut += +j.applied || 0; cPush = rows[rows.length - 1].seq; mirrorPairSave(P.local, { chgPush: cPush });
      }
      // ce que l'on vient d'appliquer ici repart vers le log en ligne au passage suivant, où il est reconnu comme « pas plus récent » : sans effet
    }
    // suppressions (log en ligne 4.05+) : un QSO supprimé (ou déplacé vers un autre carnet) disparaît aussi ailleurs ; plus de 100 d'un coup : en attente d'un accord
    st.delIn = 0; st.delOut = 0;
    if (verNum(ping.version) >= verNum('4.05')) {
      const DMAX = 100, cur0 = (mirrorConf().pairs.find((x) => x.local === P.local)) || {}; let dPull = cur0.delPull, dPush = cur0.delPush, hold = null;
      const localMax = () => D.prepare('SELECT IFNULL(MAX(seq), 0) m FROM qso_del').get().m;
      if (!(dPull >= 0) || cur0.delSkipIn) { dPull = (await F('/api/ext/deleted?after=-1')).max || 0; mirrorPairSave(P.local, { delPull: dPull, delSkipIn: false }); } // au départ : les suppressions d'avant ne comptent pas
      if (!(dPush >= 0) || cur0.delSkipOut) { dPush = localMax(); mirrorPairSave(P.local, { delPush: dPush, delSkipOut: false }); }
      const delLocal = D.prepare("DELETE FROM qso WHERE (CASE WHEN json_valid(extra) THEN json_extract(extra, '$.app_swl_uid') END) = ?");
      for (let page = 0; page < 10; page++) {
        const j = await F(`/api/ext/deleted?after=${dPull}&limit=1000`); if (!j.items || !j.items.length) break;
        if (+j.count > DMAX && !cur0.delOkIn) { hold = { ...(hold || {}), in: +j.count, inEx: j.items.slice(0, 5).map((x) => x.call).join(', ') }; break; }
        D.exec('BEGIN'); try { D.exec('INSERT INTO qso_del_mute VALUES (1)'); for (const x of j.items) st.delIn += Number(delLocal.run(String(x.uid)).changes); D.exec('DELETE FROM qso_del_mute'); D.exec('COMMIT'); } catch (e) { D.exec('ROLLBACK'); throw e; }
        dPull = +j.upto || dPull; mirrorPairSave(P.local, { delPull: dPull });
      }
      const pend = D.prepare('SELECT COUNT(*) n FROM qso_del WHERE seq > ?').get(dPush).n;
      if (pend > DMAX && !cur0.delOkOut) hold = { ...(hold || {}), out: pend, outEx: D.prepare('SELECT call FROM qso_del WHERE seq > ? ORDER BY seq LIMIT 5').all(dPush).map((x) => x.call).join(', ') };
      else for (let page = 0; page < 10; page++) {
        const rows = D.prepare('SELECT seq, uid FROM qso_del WHERE seq > ? ORDER BY seq LIMIT 1000').all(dPush); if (!rows.length) break;
        const j = await F('/api/ext/deleted', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uids: rows.map((x) => x.uid) }) });
        st.delOut += +j.deleted || 0; dPush = rows[rows.length - 1].seq; mirrorPairSave(P.local, { delPush: dPush });
      }
      mirrorPairSave(P.local, { delHold: hold, ...(hold && hold.in ? {} : { delOkIn: false }), ...(hold && hold.out ? {} : { delOkOut: false }) });
      if (st.delIn && P.local === dbName) sse('udplog', { call: `${st.delIn} QSO supprimés (log en ligne)`, src: 'mirror' });
    }
    const cur = (mirrorConf().pairs.find((x) => x.local === P.local)) || {};
    mirrorPairSave(P.local, { progress: null, pullAfter, pushAfter, last: st, lastOk: at, lastError: null, pulledTotal: (cur.pulledTotal || 0) + st.pulled, pushedTotal: (cur.pushedTotal || 0) + st.pushed });
    if (st.pulled && P.local === dbName) sse('udplog', { call: `${st.pulled} QSO venus du log en ligne`, src: 'mirror' });
  } catch (e) { st.error = e.name === 'TimeoutError' ? 'délai dépassé' : e.message; st.code = e.code; if (e.info) st.info = e.info; mirrorPairSave(P.local, { progress: null, last: st, lastError: { at, msg: st.error, code: e.code, ...(e.info || {}) } }); }
  finally { try { D.close(); } catch (_) {} }
  return st;
}
// PC relié au log en ligne : une association HAMLOG.ONLINE recopiée du serveur (3.91 à 4.02) est mise de côté — renouvelée ici, elle révoquait celle du log en ligne
setTimeout(() => { try { if (!WINPC) return; for (const pr of mirrorConf().pairs || []) { if (!NAME_RE.test(pr.local || '')) continue; const f = OL(pr.local).hloFile();
  if (fs.existsSync(f)) { fs.renameSync(f, f + '.copie-du-serveur'); console.log('HAMLOG.ONLINE : association du PC mise de côté pour', pr.local); } } } catch (e) { console.error('HAMLOG.ONLINE (PC) :', e.message); } }, 5000).unref?.();
// PC Windows relié au log en ligne : envoi LoTW « TQSL de mon PC » fait par ce SWISSLOG Web (plus besoin du programme de synchronisation PowerShell).
//  Toutes les 30 min, pour chaque carnet synchronisé dont le log en ligne a « Signer et envoyer automatiquement » + « TQSL de mon PC » cochés :
//  QSO préparés par le log en ligne → signés avec TQSL et les certificats de ce PC → accusé (le log en ligne les marque « LOTW envoyé », la synchro recopie).
let LOTWPC_BUSY = false;
async function lotwPcAgent(why) {
  if (!WINPC || LOTWPC_BUSY) return; const c = mirrorConf(); if (!c.active || !c.url || !c.key || !c.pairs.length) return; LOTWPC_BUSY = true;
  const st = readJson(path.join(DATA, 'lotw-pcagent.json')) || {}; st.at = new Date().toISOString(); st.why = why; st.carnets = st.carnets || {};
  try {
    for (const pr of c.pairs) {
      const H = { headers: { 'X-SWL-Carnet': pr.remote } }; let r;
      try { r = await mirrorFetch(c, '/api/ext/lotw', H); } catch (e) { st.carnets[pr.remote] = { t: st.at, ok: false, msg: e.message }; continue; }
      if (r.off) { st.carnets[pr.remote] = { t: st.at, ok: true, msg: 'envoi automatique LoTW pas coché (ou « TQSL de mon PC » pas coché) sur le log en ligne' }; continue; }
      if (!r.files || !r.files.length) { st.carnets[pr.remote] = { t: st.at, ok: true, msg: r.msg || 'rien de nouveau à envoyer' }; continue; }
      const lc = (OL(pr.local).conf().lotw) || {}, Q = new QslSync({ db: () => db, dataDir: DATA, conf: () => OL(pr.local).conf(), saveConf: () => {}, parseAdif, rowToAdif, bandOf: (k) => bandOf(k), sse: () => {} });
      const dir = path.join(DATA, 'qslsync', 'pc-lotw'); fs.mkdirSync(dir, { recursive: true }); const msgs = []; let marked = 0, bad = false;
      for (const f of r.files) {
        const file = path.join(dir, `lotw-${String(f.station || pr.remote).replace(/[^\w-]/g, '_')}-${Date.now()}.adi`); fs.writeFileSync(file, f.adif);
        const { code, out } = await Q.signFile(file, f.station, lc), txt = { 0: 'envoi réussi', 8: 'tous déjà envoyés', 9: 'une partie déjà envoyée' }[code] || `TQSL code ${code}${out ? ' — ' + out : ''}`;
        let a = {}; try { a = await mirrorFetch(c, '/api/ext/lotw/ack', { method: 'POST', headers: { ...H.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ token: f.token, code, msg: txt }) }); } catch (e) { msgs.push('accusé : ' + e.message); }
        if ([0, 8, 9].includes(code)) try { fs.unlinkSync(file); } catch (_) {} // fichier gardé seulement en cas d'échec (pour voir ce qui n'a pas passé)
        marked += +a.marked || 0; if (![0, 8, 9].includes(code)) bad = true; msgs.push(`${f.n} QSO (${f.station || 'lieu par défaut'}) : ${txt}`);
      }
      st.carnets[pr.remote] = { t: st.at, ok: !bad, msg: msgs.join(' ; ') + (marked ? ` — ${marked} QSO marqués « LOTW envoyé »` : ''), marked };
      console.log(`LoTW (TQSL de ce PC, ${pr.remote}) : ${st.carnets[pr.remote].msg}`);
    }
  } catch (e) { st.err = e.message; } finally { LOTWPC_BUSY = false; try { fs.writeFileSync(path.join(DATA, 'lotw-pcagent.json'), JSON.stringify(st, null, 1)); } catch (_) {} }
  return st;
}
if (WINPC) { setTimeout(() => lotwPcAgent('démarrage').catch(() => {}), 3 * 60e3).unref(); setInterval(() => lotwPcAgent('auto').catch(() => {}), 30 * 60e3).unref(); }
function mirrorSchedule() { clearInterval(mirrorTimer); const c = mirrorConf(); if (c.active && c.url && c.key) { mirrorTimer = setInterval(() => mirrorRun('auto'), Math.max(1, +c.minutes || 1) * 60000); mirrorTimer.unref?.(); setTimeout(() => mirrorRun('start'), 5000).unref?.(); } mirrorWatch(); }
// synchronisation en direct : un QSO arrivé dans le log en ligne (JTDX-ON, autre PC…) est relevé dans les secondes qui suivent, un QSO fait ici est envoyé aussitôt
var mirrorKickT = null, mirrorWatchGen = 0;
function mirrorKick(why) { const c = mirrorConf(); if (!c.active || !c.url || !c.key) return; clearTimeout(mirrorKickT); mirrorKickT = setTimeout(() => { if (mirrorBusy) return mirrorKick(why); mirrorRun(why).catch(() => {}); }, 1500); mirrorKickT.unref?.(); }
function mirrorWatch() {
  const gen = ++mirrorWatchGen, c = mirrorConf(); if (!c.active || !c.url || !c.key) return;
  const wait = (ms) => new Promise((z) => { const t = setTimeout(z, ms); t.unref?.(); });
  for (const P of (c.pairs || []).filter((x) => NAME_RE.test(x.local || '') && NAME_RE.test(x.remote || ''))) (async () => {
    let sig = '', ls = '';
    while (gen === mirrorWatchGen) {
      try { const j = await mirrorFetch(mirrorConf(), `/api/ext/wait?sig=${encodeURIComponent(sig)}&ls=${ls}`, { headers: { 'X-SWL-Carnet': P.remote } });
        if (!j.sig) { await wait(600000); continue; } // log en ligne trop ancien : la synchronisation reste celle des X minutes
        // début de QSO de JTDX-ON (envoyé au log en ligne) → aussi la fenêtre « Ajout de QSOs » de ce PC
        if (ls !== '' && Array.isArray(j.live)) for (const e of j.live) if (e && (e.ev === 'wsjtxqso' || e.ev === 'wsjtxdxclr') && P.local === dbName) sse(e.ev, e.d);
        if (j.lseq !== undefined) ls = String(j.lseq);
        if (sig && j.sig !== sig) mirrorKick('direct'); sig = j.sig; }
      catch (e) { await wait(/HTTP 404/.test(e.message) ? 600000 : 30000); }
    }
  })();
}
if (!TENANT) mirrorSchedule();

// ---------------------------------------------------------------- HTTP
function send(res, code, body, type = 'application/json; charset=utf-8', extra = {}) {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', ...extra });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function readBody(req, limit = 300 * 1024 * 1024) {
  return new Promise((ok, ko) => {
    const chunks = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > limit) { ko(new Error('trop gros')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => ok(Buffer.concat(chunks)));
    req.on('error', ko);
  });
}
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

// filtres communs au carnet, à l'export et aux traitements par lot ; p = objet {clé: valeur}
const LIKE_FIELDS = ['call', 'band', 'mode', 'cont', 'gridsquare', 'country', 'station_callsign', 'name', 'qth'];
const FLAG_F = new Set(['qsl_sent', 'qsl_rcvd', 'lotw_sent', 'lotw_rcvd', 'eqsl_sent', 'eqsl_rcvd']);
function spqFieldSql(f, fn) {
  let col;
  if (f === 'id' || FIELDS.includes(f)) col = f;
  else if (f === 'mhz') col = '(freq / 1000.0)';
  else if (/^x:[a-z0-9_]{1,60}$/i.test(f)) col = `json_extract(extra, '$.${f.slice(2)}')`;
  else return null;
  if (fn === 'year') return `CAST(strftime('%Y', qso_date) AS INTEGER)`;
  if (fn === 'month') return `CAST(strftime('%m', qso_date) AS INTEGER)`;
  if (fn === 'day') return `CAST(strftime('%d', qso_date) AS INTEGER)`;
  return col;
}
function spqWhere(qf, args) {
  let n = 0; const rows = new Map();
  for (const c of Array.isArray(qf) ? qf : []) {
    const col = spqFieldSql(String(c.field || ''), c.fn); if (!col) continue;
    const flag = FLAG_F.has(c.field), isDate = c.field === 'qso_date' && !c.fn;
    const parts = [];
    for (let raw of String(c.value ?? '').split('|').map((x) => x.trim()).filter((x) => x !== '')) {
      let op = { spqFilterNotEqual: '<>', spqFilterGT: '>', spqFilterGE: '>=', spqFilterLT: '<', spqFilterLE: '<=', spqFilterLike: 'LIKE' }[c.op] || '=';
      const m = raw.match(/^(<>|>=|<=|=|>|<)\s*(.*)$/); if (m) { op = m[1]; raw = m[2]; }
      raw = raw.replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1');
      if (/^blank$/i.test(raw)) { parts.push(op === '<>' ? `(${col} IS NOT NULL AND ${col} <> '')` : `(${col} IS NULL OR ${col} = '')`); continue; }
      const dm = raw.match(/^date\(\)\s*([+-])\s*(\d+)$/i), k = 'qf' + n++;
      if (dm) { parts.push(`${col} ${op === 'LIKE' ? '=' : op} date('now', '${dm[1]}${+dm[2]} days')`); continue; }
      if (/^date\(\)$/i.test(raw)) { parts.push(`${col} ${op === 'LIKE' ? '=' : op} date('now')`); continue; }
      if (flag) {
        const yes = /^(1|-1|y|yes|true|oui)$/i.test(raw);
        parts.push((op === '<>') !== !yes ? `IFNULL(${col}, 'N') <> 'Y'` : `${col} = 'Y'`); continue;
      }
      let val = raw;
      if (isDate) { const d = raw.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/); if (d) val = `${d[3]}-${d[2].padStart(2, '0')}-${d[1].padStart(2, '0')}`; }
      if (op === '=' && /[%*?]/.test(val)) op = 'LIKE';
      if (op === 'LIKE') { val = val.replace(/\*/g, '%').replace(/\?/g, '_'); parts.push(`${col} LIKE :${k}`); }
      else parts.push(/^-?\d+(\.\d+)?$/.test(val) && !isDate ? `${col} ${op} CAST(:${k} AS REAL)` : `${col} ${op} :${k}`);
      args[k] = val;
    }
    if (!parts.length) continue;
    const r = +c.row || 1; if (!rows.has(r)) rows.set(r, []);
    rows.get(r).push(parts.length > 1 ? `(${parts.join(c.op === 'spqFilterNotEqual' ? ' AND ' : ' OR ')})` : parts[0]);
  }
  const ors = [...rows.values()].map((a) => `(${a.join(' AND ')})`);
  return ors.length ? `(${ors.join(' OR ')})` : '';
}
// Autofiltre personnalisé (comme Swisslog / Excel) : valeur « ~{"c":[[op,val],[op,val]],"j":"and"|"or"} » sur n'importe quelle colonne
// op : eq ne gt ge lt le bw nbw ew new ct nct ; ? = un caractère, * = une suite de caractères (dans égal / différent)
const CF_OPS = new Set(['eq', 'ne', 'gt', 'ge', 'lt', 'le', 'bw', 'nbw', 'ew', 'new', 'ct', 'nct']);
let QCOLTYPES = null;
function customWhere(key, raw, args, n) {
  let o; try { o = JSON.parse(String(raw).slice(1)); } catch (_) { return null; }
  const isCol = FIELDS.includes(key) || key === 'id'; if (!isCol && !SORT_X[key]) return null;
  if (!QCOLTYPES) { try { QCOLTYPES = Object.fromEntries(db.prepare("SELECT name, type FROM pragma_table_info('qso')").all().map((r) => [r.name, String(r.type || '').toUpperCase()])); } catch (_) { QCOLTYPES = {}; } }
  const num = isCol && /INT|REAL|NUM/.test(QCOLTYPES[key] || ''), col = key === 'time_on' ? "REPLACE(IFNULL(time_on, ''), ':', '')" : isCol ? key : SORT_X[key];
  const txt = `UPPER(CAST(IFNULL(${col}, '') AS TEXT))`, like = (v) => String(v).toUpperCase().replace(/[%_\\]/g, (c) => '\\' + c).replace(/\*/g, '%').replace(/\?/g, '_');
  const parts = [];
  (Array.isArray(o.c) ? o.c : []).slice(0, 2).forEach(([op, v], i) => {
    if (!CF_OPS.has(op)) return; v = String(v ?? '').trim(); if (key === 'time_on') v = v.replace(/:/g, '');
    const a = `cf${n}_${i}`, wild = /[*?]/.test(v);
    if (['gt', 'ge', 'lt', 'le'].includes(op)) { const sym = { gt: '>', ge: '>=', lt: '<', le: '<=' }[op];
      if (num && v !== '' && Number.isFinite(+v.replace(',', '.'))) { args[a] = +v.replace(',', '.'); parts.push(`${col} ${sym} :${a}`); } else { args[a] = v.toUpperCase(); parts.push(`${txt} ${sym} :${a}`); } return; }
    if ((op === 'eq' || op === 'ne') && !wild) { if (num && v !== '' && Number.isFinite(+v.replace(',', '.'))) { args[a] = +v.replace(',', '.'); parts.push(op === 'eq' ? `${col} = :${a}` : `IFNULL(${col}, '') <> :${a}`); }
      else { args[a] = v.toUpperCase(); parts.push(`${txt} ${op === 'eq' ? '=' : '<>'} :${a}`); } return; }
    const pat = { eq: like(v), ne: like(v), bw: like(v) + '%', nbw: like(v) + '%', ew: '%' + like(v), new: '%' + like(v), ct: '%' + like(v) + '%', nct: '%' + like(v) + '%' }[op];
    args[a] = pat; parts.push(`${txt} ${['ne', 'nbw', 'new', 'nct'].includes(op) ? 'NOT LIKE' : 'LIKE'} :${a} ESCAPE '\\'`);
  });
  return parts.length ? '(' + parts.join(o.j === 'or' ? ' OR ' : ' AND ') + ')' : null;
}
function buildWhere(p = {}) {
  const where = []; const args = {};
  // autofiltres personnalisés : traités ici, puis retirés pour que les filtres simples de la colonne ne s'en mêlent pas
  { let n = 0; const q = {}; for (const [k, v] of Object.entries(p)) { if (typeof v === 'string' && v.startsWith('~{')) { const w = customWhere(k, v, args, n++); if (w) where.push(w); } else q[k] = v; } p = q; }
  if (p.qf) { let qf = p.qf; if (typeof qf === 'string') { try { qf = JSON.parse(qf); } catch (_) { qf = null; } } const s = spqWhere(qf, args); if (s) where.push(s); }
  if (p.callx) { where.push('call = :callx'); args.callx = String(p.callx).toUpperCase(); }
  // Export de log vers WSJT-X/JTDX : liste de modes et indicatif de la station
  if (p.modes) { const l = String(p.modes).split(',').map((s) => s.trim().toUpperCase()).filter(Boolean).slice(0, 100); if (l.length) where.push(`UPPER(IFNULL(mode, '')) IN (${l.map((m, i) => { args['md' + i] = m; return ':md' + i; }).join(',')})`); }
  if (p.stcall) { where.push("UPPER(IFNULL(station_callsign, '')) IN (:stc, '')"); args.stc = String(p.stcall).toUpperCase(); }
  for (const f of LIKE_FIELDS) {
    const v = p[f]; if (!v) continue;
    if (v.startsWith('=')) { where.push(`${f} = :${f}`); args[f] = f === 'call' ? v.slice(1).toUpperCase() : v.slice(1); continue; } // valeur choisie dans la liste du filtre
    where.push(`${f} LIKE :${f}`); args[f] = v.includes('*') ? v.replace(/\*/g, '%') : v + '%';
  }
  // filtre de la colonne Frequ (kHz) : valeur choisie (=…), début / motif avec *, ou plage 432000..433000
  if (p.freq) { const v = String(p.freq).replace(/,/g, '.').trim(), m = /^([\d.]*)\.\.([\d.]*)$/.exec(v);
    if (v.startsWith('=')) { where.push('freq = :fq'); args.fq = +v.slice(1); }
    else if (m) { if (m[1]) { where.push('freq >= :fq1'); args.fq1 = +m[1]; } if (m[2]) { where.push('freq <= :fq2'); args.fq2 = +m[2]; } }
    else { where.push('CAST(freq AS TEXT) LIKE :fq'); args.fq = v.replace(/\*/g, '%') + (v.includes('*') ? '' : '%'); } }
  // filtre de la colonne Heure : début (17, 17:28, 1728…) ou plage 17:00..18:30
  if (p.time_on) { const dg = (x) => String(x).replace(/\D/g, '').slice(0, 6), v = String(p.time_on).trim(), m = /^(.*)\.\.(.*)$/.exec(v);
    if (m) { if (dg(m[1])) { where.push("REPLACE(time_on, ':', '') >= :tq1"); args.tq1 = dg(m[1]).padEnd(6, '0'); } if (dg(m[2])) { where.push("REPLACE(time_on, ':', '') <= :tq2"); args.tq2 = dg(m[2]).padEnd(6, '9'); } }
    else if (dg(v)) { where.push("REPLACE(time_on, ':', '') LIKE :tq"); args.tq = dg(v) + '%'; } }
  for (const f of ['qsl_sent', 'qsl_rcvd', 'lotw_sent', 'lotw_rcvd', 'eqsl_sent', 'eqsl_rcvd']) if (p[f]) { where.push(`${f} = :${f}`); args[f] = p[f]; }
  // filtre de la colonne Date : jour (AAAA-MM-JJ), mois (AAAA-MM), année (AAAA) ou période (AAAA-MM-JJ..AAAA-MM-JJ)
  if (p.qso_date) { const d = String(p.qso_date), m = /^(\d{4}-\d{2}-\d{2})?\.\.(\d{4}-\d{2}-\d{2})?$/.exec(d);
    if (m) { if (m[1]) { where.push('qso_date >= :qd1'); args.qd1 = m[1]; } if (m[2]) { where.push('qso_date <= :qd2'); args.qd2 = m[2]; } }
    else if (/^\d{4}(-\d{2}(-\d{2})?)?$/.test(d)) { where.push('qso_date LIKE :qd'); args.qd = d + '%'; } }
  if (p.from) { where.push('qso_date >= :from'); args.from = p.from; }
  if (p.to) { where.push('qso_date <= :to'); args.to = p.to; }
  if (p.grp !== undefined && p.grp !== '' && Number.isFinite(+p.grp)) { where.push('id IN (SELECT qso FROM qso_grp_qso WHERE grp = :grp)'); args.grp = +p.grp; }
  if (typeof p.ids === 'string') p.ids = p.ids.split(',').filter(Boolean);
  if (Array.isArray(p.ids) && p.ids.length) { where.push(`id IN (${p.ids.map((x) => +x).filter(Number.isFinite).join(',') || 0})`); }
  return { w: where.length ? 'WHERE ' + where.join(' AND ') : '', args };
}
const paramsObj = (u) => Object.fromEntries(u.searchParams.entries());
// valeurs distinctes d'une colonne pour la liste du filtre (comme Swisslog), dans la sélection en cours (sans le filtre de cette colonne)
const DISTINCT_FIELDS = new Set([...LIKE_FIELDS, 'qso_date', 'freq', 'time_on']);
function listQso(u) {
  const p = u.searchParams;
  const limit = Math.min(5000, Math.max(1, parseInt(p.get('limit') || '200', 10)));
  const offset = Math.max(0, parseInt(p.get('offset') || '0', 10));
  // tri sur un ou plusieurs champs : sort=call,qsl_via & dir=asc,desc (rapports Swisslog)
  const sorts = String(p.get('sort') || 'id').split(',').map((x) => x.trim()).filter((x) => SORTABLE.has(x)).slice(0, 6);
  if (!sorts.length) sorts.push('id');
  const dirs = String(p.get('dir') || 'desc').split(',').map((x) => (x.trim() === 'asc' ? 'ASC' : 'DESC'));
  const dir = dirs[0];
  const { w, args } = buildWhere(paramsObj(u));
  const total = db.prepare(`SELECT COUNT(*) n FROM qso ${w}`).get(args).n;
  // tri par date : à date égale, par heure (un QSO fait plus tôt dans la journée est plus bas en tri décroissant), puis par n°
  if (sorts[sorts.length - 1] === 'qso_date' && !sorts.includes('time_on')) { sorts.push('time_on'); dirs[sorts.length - 1] = dirs[sorts.indexOf('qso_date')] || dir; }
  const order = [...sorts.map((f, i) => sortTerm(f, dirs[i] || dir)), ...(sorts.includes('id') ? [] : [`id ${dir}`])].join(', ');
  const rows = db.prepare(`SELECT * FROM qso ${w} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`).all(args);
  // le correspondant utilise-t-il LoTW / eQSL (AG) ? listes officielles (lotw-user-activity.csv, AGMemberList.txt) ; rien si la liste n'est pas chargée
  const lu = userLists.lotw.size > 1000, eu = userLists.eqsl.size > 1000;
  if (lu || eu) for (const q of rows) { const c = String(q.call || '').toUpperCase(), b = c.split('/').reduce((a, x) => (x.length > a.length ? x : a), '');
    if (lu) q._lu = userLists.lotw.has(c) || userLists.lotw.has(b) ? 1 : 0; if (eu) q._eu = userLists.eqsl.has(c) || userLists.eqsl.has(b) ? 1 : 0; }
  return { total, rows };
}

// ---------------------------------------------------------------- synchronisation avec Swisslog sur le PC (programme Windows, clé « Bearer »)
// DATA/sync.json : { hash (sha256 de la clé), created, carnet, lastPullId, lastPush, lastPull, pushed, pulled } ; clé = <owner|INDICATIF>.<secret>
const SYNC_FILE = path.join(DATA, 'sync.json');
const syncConf = (dir = DATA) => readJson(path.join(dir, 'sync.json'));
const syncSave = (c) => fs.writeFileSync(SYNC_FILE, JSON.stringify(c, null, 1), { mode: 0o600 });
// synchronisation avec Swisslog (PC) : une clé par carnet (sync-<CARNET>.json) ; l'ancien sync.json reste celui de son carnet jusqu'au premier enregistrement
const syncLegacyCarnet = () => { const L = readJson(SYNC_FILE); return L && (L.hash || L.carnet) ? (L.carnet && NAME_RE.test(L.carnet) ? L.carnet : dbName) : ''; };
const syncFileOf = (n) => path.join(DATA, `sync-${n}.json`);
function syncConfOf(n) { if (!n || !NAME_RE.test(n)) return {}; const f = syncFileOf(n); if (fs.existsSync(f)) return readJson(f) || {};
  return syncLegacyCarnet() === n ? { ...(readJson(SYNC_FILE) || {}), carnet: n } : {}; }
function syncSaveOf(n, c) { if (!n || !NAME_RE.test(n)) return; fs.writeFileSync(syncFileOf(n), JSON.stringify({ ...c, carnet: n }, null, 1), { mode: 0o600 });
  if (syncLegacyCarnet() === n) { try { const pc = path.join(DATA, 'pc-confirms.json'), pn = pcConfFile(n); if (fs.existsSync(pc) && !fs.existsSync(pn)) fs.renameSync(pc, pn); fs.unlinkSync(SYNC_FILE); } catch (_) {} } }
const pcConfFile = (n) => path.join(DATA, `pc-confirms-${n}.json`);
const pcConfRead = (n) => { for (const f of [pcConfFile(n), ...(syncLegacyCarnet() === n ? [path.join(DATA, 'pc-confirms.json')] : [])]) { try { return JSON.parse(fs.readFileSync(f, 'utf8')) || {}; } catch (_) {} } return {}; };
const syncCarnets = () => { const out = new Set(); try { for (const f of fs.readdirSync(DATA)) { const m = /^sync-(.+)\.json$/.exec(f); if (m && NAME_RE.test(m[1])) out.add(m[1]); } } catch (_) {} const L = syncLegacyCarnet(); if (L) out.add(L); return [...out]; };
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const syncPrefix = () => TENANT || 'owner';
// à qui appartient une clé : 'self' (ce log) ou { tenant } (log d'un inscrit, relayé par le log principal)
function syncWho(tok) {
  const m = /^([A-Za-z0-9/_-]{1,20})\.([a-f0-9]{48})$/.exec(String(tok || '')); if (!m) return null;
  const eq = (h) => h && h.length === 64 && crypto.timingSafeEqual(Buffer.from(h), Buffer.from(sha(tok)));
  if (m[1] === syncPrefix()) { for (const n of syncCarnets()) if (eq(syncConfOf(n).hash)) return { self: true, carnet: n }; return null; }
  if (!TENANT && typeof tenants !== 'undefined' && tenants) { const u = tenants.get(m[1]); if (u && u.status === 'active' && eq(syncConf(tenants.dirOf(u.call)).hash)) return { tenant: u.call }; }
  return null;
}
function syncDb(c) { const n = c.carnet && NAME_RE.test(c.carnet) ? c.carnet : dbName; return n === dbName ? { d: db, n, own: false } : { d: new DatabaseSync(dbFile(n)), n, own: true }; }
const PC_MARK = '%"app_on6dplog_src":"pc"%';
// ---------------------------------------------------------------- Ultimate Remote (pilotage à distance de la station, même VPS ou ailleurs)
// relève les QSO de ce log qu'il n'a pas encore (« QSO après le n° N », son propre curseur : celui de la synchro du PC n'est pas touché)
// DATA/link.json : { hash (sha256 de la clé), created, carnet, lastPull, pulled } ; clé = <owner|INDICATIF>.<secret>, autre clé que celle du PC
const LINK_FILE = path.join(DATA, 'link.json');
const linkConf = (dir = DATA) => readJson(path.join(dir, 'link.json'));
const linkSave = (c) => fs.writeFileSync(LINK_FILE, JSON.stringify(c, null, 1), { mode: 0o600 });
function linkWho(tok) {
  const m = /^([A-Za-z0-9/_-]{1,20})\.([a-f0-9]{48})$/.exec(String(tok || '')); if (!m) return null;
  const eq = (h) => h && h.length === 64 && crypto.timingSafeEqual(Buffer.from(h), Buffer.from(sha(tok)));
  if (m[1] === syncPrefix()) return eq(linkConf().hash) ? 'self' : null;
  if (!TENANT && typeof tenants !== 'undefined' && tenants) { const u = tenants.get(m[1]); if (u && u.status === 'active' && eq(linkConf(tenants.dirOf(u.call)).hash)) return { tenant: u.call }; }
  return null;
}
// ---------------------------------------------------------------- programmes externes (logiciels de trafic, scripts) : envoi de QSO en ADIF par HTTPS
// DATA/ext.json : { hash (sha256 de la clé), created, lastUse, added } ; clé = <owner|INDICATIF>.<secret>, en-tête « Authorization: Bearer <clé> »
const EXT_FILE = path.join(DATA, 'ext.json');
const extConf = (dir = DATA) => readJson(path.join(dir, 'ext.json'));
const extSave = (c) => fs.writeFileSync(EXT_FILE, JSON.stringify(c, null, 1), { mode: 0o600 });
// plusieurs clés (une par programme : JTDX-ON, SWISSLOG Web du PC…) ; ancien format (une seule clé « hash ») repris comme première clé
function extKeys(c) {
  if (Array.isArray(c.keys)) return c.keys;
  return c.hash ? [{ id: 'k1', name: c.lastFrom ? String(c.lastFrom).split(/[\s/(]/)[0].slice(0, 30) || 'Clé 1' : 'Clé 1', hash: c.hash, created: c.created, lastUse: c.lastUse, added: c.added || 0, lastFrom: c.lastFrom }] : [];
}
function extKeyOf(c, tok) { const h = sha(tok); return extKeys(c).find((k) => k.hash && k.hash.length === 64 && crypto.timingSafeEqual(Buffer.from(k.hash), Buffer.from(h))) || null; }
function extTouch(tok, add, from) { const c = extConf(), keys = extKeys(c), k = extKeyOf({ keys }, tok); if (!k) return; k.lastUse = new Date().toISOString(); k.lastFrom = String(from || '').slice(0, 80); k.added = (k.added || 0) + (add || 0); extSave({ keys }); }
function extWho(tok) {
  const m = /^([A-Za-z0-9/_-]{1,20})\.([a-f0-9]{48})$/.exec(String(tok || '')); if (!m) return null;
  if (m[1] === syncPrefix()) return extKeyOf(extConf(), tok) ? 'self' : null;
  if (!TENANT && typeof tenants !== 'undefined' && tenants) { const u = tenants.get(m[1]); if (u && u.status === 'active' && extKeyOf(extConf(tenants.dirOf(u.call)), tok)) return { tenant: u.call }; }
  return null;
}
// statuts venus de Swisslog (PC) pour des QSO déjà en ligne : on ne fait qu'ajouter (une case cochée sur le PC se coche en ligne ; on ne décoche jamais,
// car le log en ligne a pu recevoir lui-même une confirmation LoTW / eQSL) ; dates et statuts d'envoi aux carnets en ligne repris s'ils manquent
function applyPcStatus(d, list) {
  if (!list.length) return 0;
  const FL = ['qsl_sent', 'qsl_rcvd', 'lotw_sent', 'lotw_rcvd', 'eqsl_sent', 'eqsl_rcvd'];
  const XK = ['qslsdate', 'qslrdate', 'lotw_qslsdate', 'lotw_qslrdate', 'eqsl_qslsdate', 'eqsl_qslrdate', 'qsl_sent_via', 'app_swisslog_qsl_action',
    ...['clublog', 'hrdlog', 'qrzcom', 'hamqth', 'hamlogeu', 'hamlogonline', 'app_swl_qo100dx'].flatMap((k) => [k + '_qso_upload_status', k + '_qso_upload_date'])];
  const get = d.prepare('SELECT qsl_sent, qsl_rcvd, lotw_sent, lotw_rcvd, eqsl_sent, eqsl_rcvd, lotw_status, eqsl_status, extra FROM qso WHERE id = ?');
  const up = d.prepare('UPDATE qso SET qsl_sent = :qsl_sent, qsl_rcvd = :qsl_rcvd, lotw_sent = :lotw_sent, lotw_rcvd = :lotw_rcvd, eqsl_sent = :eqsl_sent, eqsl_rcvd = :eqsl_rcvd, lotw_status = :lotw_status, eqsl_status = :eqsl_status, extra = :extra WHERE id = :id');
  let n = 0; d.exec('BEGIN');
  try {
    for (const [id, q] of list) {
      const cur = get.get(id); if (!cur) continue; const o = { ...cur, id }; let ch = false;
      for (const f of FL) if (q[f] === 'Y' && cur[f] !== 'Y') { o[f] = 'Y'; ch = true; }
      for (const f of ['lotw_status', 'eqsl_status']) { const v = q[f] || (f === 'lotw_status' && o.lotw_sent === 'Y' ? (o.lotw_rcvd === 'Y' ? 'Confirmed' : 'Uploaded') : f === 'eqsl_status' && o.eqsl_sent === 'Y' ? (o.eqsl_rcvd === 'Y' ? 'Confirmed' : 'Uploaded') : null);
        if (v && v !== cur[f] && !/^confirmed$/i.test(cur[f] || '')) { o[f] = v; ch = true; } }
      let cx = {}, qx = {}; try { cx = JSON.parse(cur.extra || '{}') || {}; } catch (_) {} try { qx = JSON.parse(q.extra || '{}') || {}; } catch (_) {}
      for (const k of XK) if (qx[k] && qx[k] !== 'N' && !cx[k]) { cx[k] = qx[k]; ch = true; }
      if (ch) { o.extra = JSON.stringify(cx); up.run(o); n++; }
    }
    d.exec('COMMIT');
  } catch (e) { d.exec('ROLLBACK'); throw e; }
  return n;
}
// LoTW signé par TQSL du PC : QSO remis au programme du PC (en attente de son accusé), dernier résultat, échecs
const LOTWPC_FILE = path.join(DATA, 'lotw-pc.json');
// un état par carnet (ON6DP et OP0P ont chacun leur compte LoTW) : lotw-pc.json pour le carnet principal, lotw-pc-<CARNET>.json pour les autres
const lotwPcFile = (n = dbName) => (!n || n === olMain() ? LOTWPC_FILE : path.join(DATA, `lotw-pc-${n}.json`));
const lotwPc = (n) => { try { return { pending: {}, fails: 0, ...JSON.parse(fs.readFileSync(lotwPcFile(n), 'utf8')) }; } catch (_) { return { pending: {}, fails: 0 }; } };
const lotwPcSave = (o, n) => fs.writeFileSync(lotwPcFile(n), JSON.stringify(o));
const syncCarnet = (c) => (c.carnet && NAME_RE.test(c.carnet) ? c.carnet : dbName);
const agentVersion = () => { try { return (fs.readFileSync(path.join(__dirname, 'pc-sync', 'SWISSLOG-Web-Sync.ps1'), 'utf8').match(/\$AGENT = '(\d+)'/) || [])[1] || '1'; } catch (_) { return '1'; } };
// QSO à envoyer à LoTW (pas encore « LOTW envoyé », à partir de la date choisie), par lieu de station (indicatif avant « _ »)
function lotwPcFiles(c) {
  const n = syncCarnet(c), L = OL(n).conf().lotw; if (!L.pcSign) return { files: [] }; // réglages LoTW du carnet de la clé (OP0P), pas du carnet ouvert
  if (!/^\d{4}-\d{2}-\d{2}$/.test(L.from || '')) return { files: [], msg: 'choisissez « Envoyer les QSO à partir du » dans Outils › Synchronisation LOTW › Configuration' };
  const st = lotwPc(n), now = Date.now();
  for (const [k, v] of Object.entries(st.pending)) if (now - v.t > 2 * 3600e3) delete st.pending[k]; // pas d'accusé depuis 2 h : redonné
  if (st.fails >= 3 && now < (st.nextTry || 0)) return { files: [], msg: `3 échecs de suite (${(st.last || {}).msg || ''}) : nouvel essai après ${new Date(st.nextTry).toLocaleTimeString('fr-BE', { timeZone: 'Europe/Brussels' })}` };
  const busy = new Set(Object.values(st.pending).flatMap((v) => v.ids)), stations = String(L.stations || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  const { d, own } = syncDb(c), files = [];
  try {
    for (const name of stations.length ? stations : ['']) {
      const call = name.includes('_') ? name.split('_')[0].toUpperCase() : '', a = { f: L.from.replace(/-/g, '') };
      const rows = d.prepare(`SELECT * FROM qso WHERE IFNULL(lotw_sent, '') <> 'Y' AND REPLACE(qso_date, '-', '') >= :f${call ? " AND UPPER(IFNULL(station_callsign, '')) IN (:sc, '')" : ''} ORDER BY qso_date, time_on LIMIT 2000`).all(call ? { ...a, sc: call } : a).filter((q) => !busy.has(q.id));
      if (!rows.length) continue;
      const token = crypto.randomBytes(9).toString('hex'); st.pending[token] = { station: name, ids: rows.map((q) => q.id), t: now };
      files.push({ token, station: name, n: rows.length, adif: `SWISSLOG Web ${VERSION} — LoTW\n<ADIF_VER:5>3.1.4 <PROGRAMID:12>SWISSLOG Web <EOH>\n` + rows.map((q) => rowToAdif({ ...q, extra: null })).join('') });
    }
  } finally { if (own) d.close(); }
  lotwPcSave(st, n); return { files };
}
function lotwPcAck(c, b) {
  const n = syncCarnet(c), st = lotwPc(n), p = st.pending[String(b.token || '')]; if (!p) return { ok: false, marked: 0 };
  delete st.pending[String(b.token)]; const code = +b.code, ok = [0, 8, 9].includes(code), msg = String(b.msg || '').slice(0, 200); let marked = 0;
  if (ok) {
    const { d, own } = syncDb(c), today = new Date().toISOString().slice(0, 10);
    try { const get = d.prepare('SELECT extra FROM qso WHERE id = ?'), up = d.prepare("UPDATE qso SET lotw_sent = 'Y', lotw_status = CASE WHEN lotw_rcvd = 'Y' THEN 'Confirmed' ELSE 'Uploaded' END, extra = ? WHERE id = ?");
      d.exec('BEGIN'); for (const id of p.ids) { const r = get.get(id); if (!r) continue; let x = {}; try { x = JSON.parse(r.extra || '{}') || {}; } catch (_) {} x.lotw_qslsdate = today; up.run(JSON.stringify(x), id); marked++; } d.exec('COMMIT');
    } finally { if (own) d.close(); }
    st.fails = 0; st.nextTry = 0; st.sent = (st.sent || 0) + marked;
  } else { st.fails = (st.fails || 0) + 1; if (st.fails >= 3) st.nextTry = Date.now() + 6 * 3600e3; }
  st.last = { t: new Date().toISOString(), station: p.station, n: p.ids.length, code, ok, msg, marked };
  lotwPcSave(st, n); if (marked && n === dbName) sse('qslsync', { kind: 'lotwpc', done: true, marked }); return { ok, marked };
}
let dupPlan = null; // dernière recherche de doublons : modes à reprendre de Swisslog avant suppression
const auth = new Auth(DATA);
// ---------------------------------------------------------------- comptes inscrits (SWISSLOG Web) : un log séparé par inscrit
// le processus d'un inscrit reçoit SWL_TENANT=<indicatif> : pas de gestion des comptes chez lui
const tenants = TENANT ? null : new Tenants({ dataDir: DATA, serverFile: __filename,
  sync: (dir) => tenantSync(dir),
  shared: ['cty.dat', 'swlctry.db', 'swlctry-version.json', 'swlstat.db', 'swlstat-version.json', 'dxcc-swisslog.json', 'swisslog-releases.json', 'awinfo.json'],
  // compte suspendu pour inactivité : sessions fermées, e-mail à l'inscrit et à l'administrateur
  onSuspend: (u, days) => { auth.dropUser(u.call); if (!smtpOk()) return; const c = tenants.conf();
    mailTo(u.email, 'SWISSLOG Web : compte suspendu / account suspended', `Bonjour ${u.name},\n\nVotre compte SWISSLOG Web ${u.call} n’a eu aucune activité depuis ${days} jours : il est suspendu. Votre log est conservé ; pour le réactiver, répondez à cet e-mail ou contactez l’administrateur.\n\nYour SWISSLOG Web account ${u.call} has had no activity for ${days} days and has been suspended. Your log is kept; contact the administrator to reactivate it.\n73\n`).catch(() => {});
    if (c.adminEmail) mailTo(c.adminEmail, `SWISSLOG Web : compte ${u.call} suspendu (inactif)`, `Le compte ${u.call} (${u.name}, ${u.email}) n’a eu aucune activité depuis ${days} jours : il est suspendu.\nPour le réactiver : Options › Comptes des utilisateurs (inscriptions) › Réactiver.\n`).catch(() => {}); } });
const captcha = new Captcha(), regHits = new Map();
const smtpOk = () => { const s = tenants ? tenants.conf().smtp : {}; return !!(s.host && (s.from || s.user)); };
const baseUrl = (req) => `${req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost').split(',')[0].trim()}`;
const mailTo = (to, subject, text) => sendMail(tenants.conf().smtp, { to, subject, text });
const tenantLogin = (call, pw) => { if (!tenants) return null; const r = tenants.verify(call, pw);
  if (r.user) { tenants.touch(call, true); return { ok: true }; } if (r.error === 'bad') return null;
  return { error: { email: 'Confirmez d’abord votre adresse e-mail (lien reçu par e-mail)', admin: 'Votre inscription attend l’accord de l’administrateur', refused: 'Inscription refusée', disabled: 'Compte désactivé', suspended: 'Compte suspendu (aucune activité depuis 1 mois) : demandez à l’administrateur de le réactiver' }[r.error] || 'Compte inactif' }; };
// e-mail de bienvenue (compte actif), dans la langue de l'inscription : lien de connexion, guide, premiers pas
const sendWelcome = (u, req, byAdmin) => { const m = welcomeMail(u.lang || 'fr', { name: u.name, call: u.call, base: baseUrl(req), byAdmin }); return mailTo(u.email, m.subject, m.text).then(() => true).catch((e) => { console.error('e-mail bienvenue :', e.message); return false; }); };
async function notifyAdmin(u, req) { const c = tenants.conf(); if (!smtpOk()) return;
  // e-mail aussi aux co-administrateurs (adresse de leur compte)
  const to = [c.adminEmail, ...c.admins.map((a) => (tenants.get(a) || {}).email)].filter((x, i, l) => x && l.indexOf(x) === i); if (!to.length) return;
  for (const dest of to) await mailTo(dest, `SWISSLOG Web : nouvelle inscription ${u.call}`, `Nouvelle inscription sur SWISSLOG Web (${baseUrl(req)}) :\n\nIndicatif : ${u.call}\nNom : ${u.name}\nE-mail : ${u.email}\nLocator : ${u.grid || '-'}\n\n` +
    (u.status === 'admin' ? 'Le compte attend votre accord : connectez-vous à SWISSLOG Web (compte administrateur), puis Options › Comptes des utilisateurs (inscriptions) › Accepter.' : u.status === 'email' ? 'L’inscrit doit encore confirmer son adresse e-mail.' : 'Le compte est actif.')).catch((e) => console.error('e-mail admin :', e.message)); }
// page « adresse confirmée » (lien de l'e-mail)
function msgPage(title, text, lang) { const T = (s) => tr(lang, s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  return `<!DOCTYPE html><html lang="${lang}" translate="no"><head><meta charset="utf-8"><meta name="google" content="notranslate"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SWISSLOG Web</title><style>body{background:#a4c4eb;font-family:Arial,Helvetica,sans-serif;color:#00007f;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0}
.b{background:#cfe0f5;border:1px solid #6f93c7;border-radius:14px;padding:22px 26px;max-width:460px;text-align:center;box-shadow:0 4px 14px rgba(0,0,60,.15)}h1{font-size:24px;margin:0 0 10px}p{font-weight:700}a{font:800 15px Arial;color:#fff;background:#00007f;border-radius:10px;padding:8px 16px;text-decoration:none;display:inline-block;margin-top:8px}</style></head>
<body><div class="b"><h1>${T(title)}</h1><p>${T(text)}</p><a href="/">${T('Page de connexion')}</a></div></body></html>`; }
// page de connexion : comme l'écran de démarrage de Swisslog, la connexion sous l'image (version du log web à jour)
// page publique du guide vidéo : lecteur dans la langue demandée + liens vers les autres langues et téléchargement
function videoPage(lang) {
  const V = { fr: ['Français', 'Guide vidéo complet', 'Télécharger', 'Autres langues', 'Guide écrit'], en: ['English', 'Complete video guide', 'Download', 'Other languages', 'Written guide'],
    de: ['Deutsch', 'Vollständige Video-Anleitung', 'Herunterladen', 'Andere Sprachen', 'Schriftliche Anleitung'], es: ['Español', 'Guía en vídeo completa', 'Descargar', 'Otros idiomas', 'Guía escrita'],
    nl: ['Nederlands', 'Volledige videohandleiding', 'Downloaden', 'Andere talen', 'Geschreven handleiding'], it: ['Italiano', 'Guida video completa', 'Scarica', 'Altre lingue', 'Guida scritta'] };
  const L = V[lang] ? lang : lang === 'pt' ? 'en' : 'fr', t = V[L];
  const others = Object.keys(V).filter((k) => k !== L).map((k) => `<a href="/video?lang=${k}">${V[k][0]}</a>`).join(' · ');
  return `<!DOCTYPE html><html lang="${L}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SWISSLOG Web — ${t[1]}</title>
<style>body{margin:0;background:#a9c6ea;font:bold 16px system-ui,Segoe UI,sans-serif;color:#0f172a}main{max-width:1100px;margin:0 auto;padding:18px}h1{color:#0b2f8a;margin:6px 0 14px}
video{width:100%;border-radius:12px;background:#000;box-shadow:0 8px 30px rgba(0,0,0,.3)}.bar{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin:14px 0}
a{color:#0b2f8a}.btn{background:#0b2f8a;color:#fff;text-decoration:none;padding:9px 16px;border-radius:10px}.box{background:#fff;border-radius:12px;padding:10px 14px}</style></head>
<body><main><h1>SWISSLOG Web — ${t[1]}</h1><video controls preload="metadata" src="/videos/guide-${L}.mp4"></video>
<div class="bar"><a class="btn" href="/videos/guide-${L}.mp4?dl=1">⬇ ${t[2]} (MP4)</a><span class="box">${t[3]} : ${others}</span><a class="box" href="/guide?lang=${L}">📖 ${t[4]}</a></div></main></body></html>`;
}
function loginPage(lang = 'fr') {
  const reg = !!(tenants && auth.enabled && tenants.conf().open);
  const y = new Date().getFullYear(), T = (s) => tr(lang, s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  return `<!DOCTYPE html><html lang="${lang}" translate="no"><head><meta charset="utf-8"><meta name="google" content="notranslate"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${T('SWISSLOG Web')}</title><style>
html,body{margin:0;min-height:100%}body{background:#a4c4eb;font-family:Arial,Helvetica,sans-serif;color:#00007f;display:flex;align-items:flex-start;justify-content:center;min-height:100vh}.sp{margin:auto}form[hidden]{display:none}
.sp{text-align:center;padding:16px}h1{font-size:34px;margin:0;font-weight:900;letter-spacing:.5px}.v{font-size:21px;font-weight:900;margin:2px 0 10px}.c{font-size:15px;font-weight:700;margin:2px 0}
img{width:300px;max-width:70vw;margin:14px auto 10px;display:block}
form{display:flex;flex-direction:column;gap:8px;width:300px;margin:0 auto;padding:14px 16px;background:#cfe0f5;border:1px solid #6f93c7;border-radius:14px;text-align:left;box-shadow:0 4px 14px rgba(0,0,60,.15)}
label{font-weight:800;font-size:14px;display:flex;flex-direction:column;gap:3px}input[type=text],input[type=password]{font:700 15px Arial;padding:7px 10px;border:1px solid #6f93c7;border-radius:9px;background:#f4f9ff;color:#00007f}
.k{flex-direction:row;align-items:center;gap:6px;font-size:13px}button{font:800 15px Arial;padding:8px;border-radius:10px;border:1px solid #00007f;background:#00007f;color:#fff;cursor:pointer}button:hover{background:#1e3a8a}
.e{color:#c00;font-weight:800;font-size:13px;min-height:16px}.ok{color:#064e3b;font-weight:800;font-size:13px}
.tb{display:flex;gap:6px;justify-content:center;margin:0 auto 8px}.tb button{background:#cfe0f5;color:#00007f;border:1px solid #6f93c7;padding:6px 16px}.tb button.on{background:#00007f;color:#fff}
.h{font-weight:700;font-size:13px}.hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}input[type=email]{font:700 15px Arial;padding:7px 10px;border:1px solid #6f93c7;border-radius:9px;background:#f4f9ff;color:#00007f}
.cap{display:flex;align-items:center;gap:8px}.cap img{display:block;width:200px;height:64px;max-width:none;margin:0;border:1px solid #6f93c7;border-radius:10px}.cap button{padding:4px 10px;font-size:18px}
.gd{margin-top:12px}.gd a{font:800 14px Arial;color:#00007f}
.lg{display:flex;gap:6px;justify-content:center;flex-wrap:wrap;margin:0 auto 12px;max-width:560px}.lg a{font:800 13px Arial;color:#00007f;background:#cfe0f5;border:1px solid #6f93c7;border-radius:9px;padding:4px 9px;text-decoration:none}.lg a.on{background:#00007f;color:#fff}#u,#rc{text-transform:uppercase}.cs{font:600 11px Arial;color:#475569}</style></head><body><div class="sp">
<h1>${T('SWISSLOG Web')}</h1><div class="v">${T('Version')} ${VERSION}</div>
<div class="c">© Copyright 1987-${y} Walter Baur, HB9BJS</div><div class="c">${T('Développeur actuel')}: Jordi Quintero, EA3GCV</div><div class="c">${T('Version Web')} : ON6DP</div>
<img src="/splash.png?v=${VERSION}" alt="SWISSLOG Web">
<div class="lg" role="group" aria-label="${T('Langue :')}">${LANGS.map(([c, n]) => `<a href="#" data-l="${c}" class="${c === lang ? 'on' : ''}" lang="${c}">${n}</a>`).join('')}</div>
${reg ? `<div class="tb" role="tablist"><button type="button" class="on" id="t1" role="tab">${T('Se connecter')}</button><button type="button" id="t2" role="tab">${T('S’inscrire')}</button></div>` : ''}
<form id="f"><label>${T('Indicatif')} <span class="cs">${T('(en majuscules, ex. ON6DP)')}</span><input type="text" id="u" autocomplete="username" autocapitalize="characters" spellcheck="false" required></label>
<label>${T('Mot de passe')} <span class="cs">${T('(majuscules et minuscules comptent)')}</span><input type="password" id="p" autocomplete="current-password" required autofocus></label>
<label class="k"><input type="checkbox" id="k" checked> ${T('Rester connecté 30 jours sur cet appareil')}</label>
<button type="submit">${T('Connexion')}</button><div class="e" id="e" role="alert"></div></form>
${reg ? `<form id="r" hidden><div class="h">${T('Inscription : vous recevrez votre propre log SWISSLOG Web, séparé des autres.')}</div>
<label>${T('Indicatif')} <span class="cs">${T('(en majuscules, ex. ON6DP)')}</span><input type="text" id="rc" autocomplete="username" autocapitalize="characters" spellcheck="false" maxlength="12" required></label>
<label>${T('Nom et prénom')}<input type="text" id="rn" autocomplete="name" maxlength="80" required></label>
<label>${T('Adresse e-mail')}<input type="email" id="re" autocomplete="email" maxlength="120" required></label>
<label>${T('Locator (facultatif)')}<input type="text" id="rg" autocapitalize="characters" maxlength="6" placeholder="JO20SM"></label>
<label>${T('Mot de passe (8 caractères minimum)')}<input type="password" id="rp" autocomplete="new-password" minlength="8" required></label>
<label>${T('Confirmez le mot de passe')}<input type="password" id="rp2" autocomplete="new-password" minlength="8" required></label>
<label class="hp" aria-hidden="true">Website<input type="text" id="rw" tabindex="-1" autocomplete="off"></label>
<label>${T('Recopiez les caractères de l’image')}<span class="cap"><span id="ci"></span><button type="button" id="cr" title="${T('Autre image')}" aria-label="${T('Autre image')}">↻</button></span><input type="text" id="ca" autocapitalize="characters" autocomplete="off" maxlength="8" required></label>
<button type="submit">${T('S’inscrire')}</button><div class="e" id="re2" role="alert"></div><div class="ok" id="ro" role="status"></div></form>` : ''}
<div class="gd"><a href="/guide?lang=${lang}" target="_blank" rel="noopener">📖 ${T('Guide de l’utilisateur')}</a> · <a href="/presentation?lang=${lang}" target="_blank" rel="noopener">✨ ${T('Présentation de SWISSLOG Web')}</a></div></div>
<script>document.querySelectorAll('#u,#rc').forEach((i)=>i.addEventListener('input',()=>{const a=i.selectionStart,b=i.selectionEnd;i.value=i.value.toUpperCase();try{i.setSelectionRange(a,b);}catch(_){}}));
document.querySelectorAll('.lg a').forEach((a)=>a.onclick=(ev)=>{ev.preventDefault();document.cookie='lang='+a.dataset.l+'; path=/; max-age=315360000; SameSite=Lax';location.reload();});
const $=(i)=>document.getElementById(i);
if($('t1')){const sw=(r)=>{$('t1').classList.toggle('on',!r);$('t2').classList.toggle('on',r);$('f').hidden=r;$('r').hidden=!r;if(r&&!$('ci').firstChild)cap();(r?$('rc'):$('u')).focus();};$('t1').onclick=()=>sw(false);$('t2').onclick=()=>sw(true);
let cid='';const cap=async()=>{try{const j=await (await fetch('/api/captcha')).json();cid=j.id;$('ci').innerHTML='<img alt="captcha" src="'+j.img+'">';$('ca').value='';}catch(_){}};$('cr').onclick=cap;
$('r').onsubmit=async(ev)=>{ev.preventDefault();const e=$('re2'),o=$('ro');e.textContent='';o.textContent='';
if($('rp').value!==$('rp2').value){e.textContent=${JSON.stringify(tr(lang, 'Les deux mots de passe sont différents'))};return;}
try{const r=await fetch('/api/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({call:$('rc').value,name:$('rn').value,email:$('re').value,grid:$('rg').value,password:$('rp').value,website:$('rw').value,captchaId:cid,captcha:$('ca').value})});
const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||r.statusText);o.textContent=j.message;$('r').querySelectorAll('input,button[type=submit]').forEach((x)=>x.disabled=true);}catch(x){e.textContent=x.message;cap();}};}
document.getElementById('f').onsubmit=async(ev)=>{ev.preventDefault();const e=document.getElementById('e');e.textContent='';
try{const r=await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({user:document.getElementById('u').value,password:document.getElementById('p').value,keep:document.getElementById('k').checked})});
const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||r.statusText);location.reload();}catch(x){e.textContent=x.message;document.getElementById('p').select();}};</script></body></html>`;
}
// répertoire tapé dans l'export WSJT-X/JTDX → répertoires existants ; « C:\Users\…\ » ou « %LOCALAPPDATA% » = chaque utilisateur de ce PC
function wsjtResolve(raw) {
  let s = String(raw || '').trim().replace(/[\\/]+$/, ''); if (!s) return [];
  const users = () => { try { return fs.readdirSync('C:\\Users').filter((u) => !/^(Public|Default|Default User|All Users|desktop\.ini)$/i.test(u)).map((u) => 'C:\\Users\\' + u); } catch (_) { return []; } };
  let cands = [s];
  if (/%LOCALAPPDATA%/i.test(s)) cands = users().map((u) => s.replace(/%LOCALAPPDATA%/i, u + '\\AppData\\Local'));
  else if (/^C:\\Users\\(…|\.\.\.|<[^>]*>)\\/i.test(s)) cands = users().map((u) => s.replace(/^C:\\Users\\(…|\.\.\.|<[^>]*>)/i, u));
  return cands.filter((d) => { try { return fs.statSync(d).isDirectory(); } catch (_) { return false; } });
}
// références de diplômes reprises d'une base Swisslog 5 ou d'un autre carnet (Outils › Reprendre DOK / JCC / JCG) :
// champ du carnet, champ Swisslog (PQTH), liste officielle (base de statistiques) et pays concernés
const REFK = {
  dok: { label: 'DOK', x: 'cnty', mdb: 'P_SUB_REGION', inf: ['INF_DOK', 'DOK'], dxcc: [230], pfx: ['DL'], re: /german/i, bad: /^(DL|NM|0|-|\?)$/ },
  jcc: { label: 'JCC', x: 'cnty', mdb: 'P_SUB_REGION', inf: ['INF_JCC', 'JCC'], dxcc: [339], pfx: ['JA'], re: /^japan/i, bad: /^(JA|0|-|\?)$/ },
  jcg: { label: 'JCG', x: 'app_swisslog_p_dipl_2', mdb: 'P_DIPL_2', inf: ['INF_JCG', 'JCG'], dxcc: [339, 192, 177], pfx: ['JA', 'JD1/O', 'JD1/M', 'JD/O', 'JD/M'], re: /^japan|ogasawara|minami/i, bad: /^(JA|0|-|\?)$/ },
  // DME : code INE à 5 chiffres de la commune espagnole ; par indicatif seulement pour une station fixe (sans « / »), un /P ou /M peut changer de commune
  dme: { label: 'DME', x: 'app_swisslog_p_dipl_4', mdb: 'P_DIPL_4', inf: ['INF_DME', 'REFERENCIA'], dxcc: [281, 21, 29, 32], pfx: ['EA', 'EA6', 'EA8', 'EA9'], re: /^spain|balearic|canary|ceuta/i, bad: /^(EA|0|-|\?)$/, fixe: true },
  // références d'activation (château, phare…) : propres à chaque QSO — reprises seulement pour le même QSO (indicatif + jour), jamais « par indicatif »
  dci: { label: 'DCI', x: 'app_swisslog_p_dipl_2', mdb: 'P_DIPL_2', inf: ['INF_DCI', 'DCI'], dxcc: [248, 225], pfx: ['I', 'IS'], re: /^italy|sardinia/i, bad: /^(I|IS|0|-|\?)$/, qso: true },
  dli: { label: 'DLI', x: 'app_swisslog_p_dipl_13', mdb: 'P_DIPL_13', dxcc: [248], pfx: ['I'], re: /^italy/i, bad: /^(I|0|-|\?)$/, qso: true },
  dfcf: { label: 'DFCF', x: 'app_swisslog_p_dipl_2', mdb: 'P_DIPL_2', inf: ['INF_DFCF', 'DFCF'], dxcc: [227, 63, 79, 214], pfx: ['F', 'FY', 'FG', 'TK'], re: /^france|french guiana|guadeloupe|corsica/i, bad: /^(F|0|-|\?)$/, qso: true },
  arlhs: { label: 'ARLHS', x: 'app_swisslog_p_dipl_11', mdb: 'P_DIPL_11', inf: ['INF_ARLHS', 'ARLHSreference'], any: true, bad: /^(0|-|\?)$/, qso: true },
};
const REFMDB = new Map(), REFSET = new Map();
function refOk(k, v) { const K = REFK[k]; v = String(v || '').trim().toUpperCase(); if (k === 'dme' && /^\d{1,4}$/.test(v)) v = v.padStart(5, '0'); if (!v || K.bad.test(v)) return '';
  if (K.qso) return /^[A-Z0-9][A-Z0-9 /._-]{0,29}$/.test(v) ? v : ''; // valeur du même QSO : recopiée telle quelle
  if (!/^[A-Z0-9]{1,10}$/.test(v)) return '';
  let c = REFSET.get(k); if (!c || Date.now() - c.at > 3600e3) { c = { at: Date.now(), set: null }; try { const t = sdbOpen().prepare(`SELECT [${K.inf[1]}] v FROM [${K.inf[0]}]`).all(); if (t.length > 100) c.set = new Set(t.map((r) => String(r.v || '').trim().toUpperCase())); } catch (_) {} REFSET.set(k, c); }
  return !c.set || c.set.has(v) ? v : ''; }
function refCountry(k, q) { const K = REFK[k]; if (K.any) return true; if (q.dxcc && K.dxcc.includes(+q.dxcc)) return true; if (q.dxcc) return false; if (K.re.test(q.country || '')) return true; const e = lookupCty(q.call); return !!(e && K.pfx.includes(e.pfx)); }
const PRES = require('./lib/presentation'); let PRES_DL = null, QO100SK = { at: 0, list: [] };
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname;
  try {
    // le guide de l'utilisateur est public : https://swisslog.on6dp.be/guide (lien sur la page de connexion)
    // dans la langue choisie : ?lang=xx, sinon le cookie « lang » de la page de connexion (guide-en.html, guide-nl.html… ; français = guide.html)
    // guide vidéo (public, sans connexion) : page /video?lang=xx et fichiers /videos/guide-xx.mp4 (fr, en, de, es, nl, it) (lecture par morceaux : Range)
    // version Windows (installateur) : vidéos non comprises, on renvoie vers celles du site
    if ((p === '/video' || p.startsWith('/videos/')) && !fs.existsSync(path.join(__dirname, 'public', 'videos'))) { res.writeHead(302, { Location: 'https://swisslog.on6dp.be' + req.url }); return res.end(); }
    if (p === '/video') return send(res, 200, videoPage(u.searchParams.get('lang') || (String(req.headers.cookie || '').match(/(?:^|;\s*)lang=([a-z]{2})/) || [])[1] || 'fr'), 'text/html; charset=utf-8');
    if (/^\/videos\/guide-(fr|en|de|es|nl|it)\.mp4$/.test(p)) {
      const f = path.join(__dirname, 'public', p); if (!fs.existsSync(f)) return send(res, 404, 'introuvable', 'text/plain');
      const size = fs.statSync(f).size, rg = String(req.headers.range || '').match(/^bytes=(\d*)-(\d*)$/), H = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=86400' };
      if (u.searchParams.get('dl')) H['Content-Disposition'] = `attachment; filename="SWISSLOG-Web-${path.basename(p)}"`;
      if (rg && (rg[1] || rg[2])) { let a = rg[1] ? +rg[1] : size - +rg[2], b = rg[1] && rg[2] ? Math.min(+rg[2], size - 1) : size - 1; if (a >= size || a > b) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
        res.writeHead(206, { ...H, 'Content-Range': `bytes ${a}-${b}/${size}`, 'Content-Length': b - a + 1 }); if (req.method === 'HEAD') return res.end(); return fs.createReadStream(f, { start: a, end: b }).pipe(res); }
      res.writeHead(200, { ...H, 'Content-Length': size }); if (req.method === 'HEAD') return res.end(); return fs.createReadStream(f).pipe(res);
    }
    // page de présentation publique (sans connexion) : /presentation?lang=xx, ses captures et le lien vers le dernier installateur Windows
    if (p === '/presentation' || p === '/presentation/') { const ck = String(req.headers.cookie || '').match(/(?:^|;\s*)lang=([a-z]{2})/), al = String(req.headers['accept-language'] || '').slice(0, 2).toLowerCase();
      const lg = u.searchParams.get('lang') || (ck && ck[1]) || (PRES.LANGS[al] ? al : 'fr');
      return send(res, 200, PRES.page(PRES.LANGS[lg] ? lg : 'fr', VERSION, WINPC ? 'https://swisslog.on6dp.be' : baseUrl(req)), 'text/html; charset=utf-8', { 'Cache-Control': 'public, max-age=600' }); }
    if (/^\/presentation\/[a-z]+-[a-z]{2}\.jpg$/.test(p)) { const f = path.join(__dirname, 'public', p); if (!fs.existsSync(f)) { if (WINPC) { res.writeHead(302, { Location: 'https://swisslog.on6dp.be' + p }); return res.end(); } return send(res, 404, 'introuvable', 'text/plain'); }
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400' }); return fs.createReadStream(f).pipe(res); }
    if (p === '/presentation/windows') { let to = 'https://github.com/on6dp/Web-Swisslog/releases/latest';
      try { if (!PRES_DL || Date.now() - PRES_DL.at > 3600e3) { const r = await fetch('https://api.github.com/repos/on6dp/Web-Swisslog/releases?per_page=5', { headers: { 'User-Agent': 'SWISSLOG-Web' }, signal: AbortSignal.timeout(8000) });
        const j = r.ok ? await r.json() : []; const a = (j || []).flatMap((x) => x.assets || []).find((x) => /SWISSLOG-Web-Setup-.*\.exe$/.test(x.name)); if (a) PRES_DL = { at: Date.now(), url: a.browser_download_url }; }
        if (PRES_DL) to = PRES_DL.url; } catch (_) {}
      res.writeHead(302, { Location: to }); return res.end(); }
    if (p === '/guide' || /^\/guide(-[a-z]{2})?\.html$/.test(p)) {
      const m = p.match(/^\/guide-([a-z]{2})\.html$/), ck = String(req.headers.cookie || '').match(/(?:^|;\s*)lang=([a-z]{2})/);
      const lg = (m && m[1]) || u.searchParams.get('lang') || (ck && ck[1]) || 'fr';
      const f = path.join(__dirname, 'public', /^(en|de|es|it|pt|nl|ca)$/.test(lg) ? `guide-${lg === 'ca' ? 'es' : lg}.html` : 'guide.html');
      return send(res, 200, fs.readFileSync(fs.existsSync(f) ? f : path.join(__dirname, 'public', 'guide.html')), 'text/html; charset=utf-8'); }
    if (auth.enabled) {
      const ip = String(req.headers['x-real-ip'] || req.socket.remoteAddress || '');
      const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      if (p === '/api/login' && req.method === 'POST') {
        const b = JSON.parse((await readBody(req, 10000)).toString('utf8') || '{}'), r = auth.login(b.user, b.password, ip, !!b.keep, tenantLogin);
        if (r.error) { await new Promise((ok) => setTimeout(ok, 800)); return send(res, 401, { error: tr(reqLang(req), r.error) }); }
        return send(res, 200, { ok: true }, undefined, { 'Set-Cookie': `sid=${r.tok}; Path=/; HttpOnly; SameSite=Strict${secure}${r.maxAge ? '; Max-Age=' + r.maxAge : ''}` });
      }
      // inscription (page de connexion) : captcha, formulaire, lien de confirmation de l'e-mail
      if (tenants && p === '/api/captcha' && req.method === 'GET') return send(res, 200, captcha.make(), undefined, { 'Cache-Control': 'no-store' });
      if (tenants && p === '/api/register' && req.method === 'POST') {
        const L = reqLang(req), E = (m, c = 400) => send(res, c, { error: tr(L, m) });
        if (!tenants.conf().open) return E('Les inscriptions sont fermées', 403);
        const h = regHits.get(ip) || []; const recent = h.filter((t) => Date.now() - t < 3600e3); if (recent.length >= 5) return E('Trop d’inscriptions depuis cette adresse : réessayez dans une heure', 429);
        const b = JSON.parse((await readBody(req, 10000)).toString('utf8') || '{}');
        if (b.website) return send(res, 200, { ok: true, message: tr(L, 'Inscription enregistrée.') }); // piège à robots
        if (!captcha.check(b.captchaId, b.captcha)) { await new Promise((ok) => setTimeout(ok, 600)); return E('Caractères de l’image incorrects : recopiez la nouvelle image'); }
        recent.push(Date.now()); regHits.set(ip, recent);
        let u; try { u = tenants.register({ ...b, lang: L }, { reserved: [...auth.users().keys()], emailPossible: smtpOk() }); } catch (e) { return E(e.message); }
        if (u.status === 'email') {
          const link = `${baseUrl(req)}/register/confirm?t=${u.token}`;
          try { const m = confirmMail(u.lang || L, { name: u.name, call: u.call, base: baseUrl(req), link, approval: tenants.conf().approval }); await mailTo(u.email, m.subject, m.text); }
          catch (e) { tenants.remove(u.call); console.error('e-mail inscription :', e.message); return E('L’e-mail de confirmation n’a pas pu être envoyé : réessayez plus tard', 502); }
          return send(res, 200, { ok: true, message: tr(L, 'Inscription enregistrée. Un e-mail de confirmation vient d’être envoyé : cliquez sur le lien qu’il contient (vérifiez aussi le dossier des courriers indésirables).') });
        }
        notifyAdmin(u, req);
        return send(res, 200, { ok: true, message: tr(L, u.status === 'active' ? 'Inscription enregistrée : vous pouvez vous connecter.' : 'Inscription enregistrée : votre compte sera actif dès que l’administrateur l’aura accepté.') });
      }
      if (tenants && p === '/register/confirm' && req.method === 'GET') {
        const L = reqLang(req), cu = tenants.confirm(u.searchParams.get('t'));
        if (!cu) return send(res, 400, msgPage('Lien invalide', 'Ce lien de confirmation est invalide ou a expiré (48 heures). Inscrivez-vous à nouveau.', L), 'text/html; charset=utf-8');
        notifyAdmin(cu, req); if (cu.status === 'active' && smtpOk()) sendWelcome(cu, req);
        return send(res, 200, msgPage('Adresse e-mail confirmée', cu.status === 'active' ? 'Votre compte est actif : vous pouvez vous connecter.' : 'Votre compte sera actif dès que l’administrateur l’aura accepté. Vous recevrez un e-mail.', L), 'text/html; charset=utf-8');
      }
      if (p === '/api/logout') { auth.logout(req); return send(res, 200, { ok: true }, undefined, { 'Set-Cookie': `sid=; Path=/; HttpOnly; SameSite=Strict${secure}; Max-Age=0` }); }
      // programme de synchronisation du PC : clé « Bearer » au lieu de la session
      let bearerOk = false;
      if ((p.startsWith('/api/sync/') || p.startsWith('/api/link/') || p.startsWith('/api/ext/')) && /^Bearer /i.test(String(req.headers.authorization || ''))) {
        const tok = String(req.headers.authorization).slice(7).trim(), who = p.startsWith('/api/link/') ? linkWho(tok) : p.startsWith('/api/ext/') ? extWho(tok) : syncWho(tok);
        if (!who) { await new Promise((ok) => setTimeout(ok, 500)); return send(res, 401, { error: p.startsWith('/api/ext/') ? 'Clé API invalide' : 'Clé de synchronisation invalide' }); }
        if (who.tenant) return tenants.proxy(req, res, who.tenant);
        bearerOk = true;
      }
      const sess = bearerOk ? { user: 'sync' } : auth.check(req);
      if (p === '/api/secret/reveal' && req.method === 'POST' && sess && !bearerOk) {
        const b = JSON.parse((await readBody(req, 4000)).toString('utf8') || '{}'), key = sess.user + '|' + ip, f = revealFails.get(key) || { n: 0, t: 0 };
        if (f.n >= 5 && Date.now() - f.t < 15 * 60e3) return send(res, 403, { error: 'Trop d’essais : réessayez dans 15 minutes', need: 'password' });
        const dir = sess.tenant && tenants ? tenants.dirOf(sess.user) : DATA;
        const [code, body] = revealSecret(b, dir, (pw) => {
          if (!pw) return { need: 'password', error: 'Mot de passe de connexion à SWISSLOG Web requis' };
          const ok = sess.tenant ? !!(tenants && tenants.verify(sess.user, pw).user) : (() => { const h = auth.users().get(String(sess.user).toUpperCase()); return !!h && checkHash(pw, h); })();
          if (ok) { revealFails.delete(key); return true; }
          if (Date.now() - f.t > 15 * 60e3) f.n = 0; f.n++; f.t = Date.now(); revealFails.set(key, f); return { need: 'password', error: 'Mot de passe de connexion incorrect' }; });
        if (code === 403 && body.error === 'Mot de passe de connexion incorrect') await new Promise((ok) => setTimeout(ok, 800));
        return send(res, code, body);
      }
      // compte inscrit : tout passe à son propre log (processus séparé)
      delete req.headers['x-swl-coadmin']; // posé seulement ici, jamais accepté du navigateur
      if (sess && sess.tenant && tenants) { const tu = tenants.get(sess.user);
        if (!tu || tu.status !== 'active') { auth.dropUser(sess.user); return p.startsWith('/api/') ? send(res, 401, { error: 'Connexion requise', login: true }) : send(res, 200, loginPage(reqLang(req)), 'text/html; charset=utf-8'); }
        // co-administrateur : la gestion des comptes est traitée ici (processus principal) ; son log reste le sien
        if (tenants.isAdmin(sess.user)) { if (p.startsWith('/api/users')) req._coadmin = sess.user; else req.headers['x-swl-coadmin'] = '1'; }
        if (!req._coadmin) return tenants.proxy(req, res, sess.user); }
      if (!sess) {
        if (p === '/splash.png') return send(res, 200, fs.readFileSync(path.join(__dirname, 'public', 'splash.png')), 'image/png');
        if (p.startsWith('/api/')) return send(res, 401, { error: 'Connexion requise', login: true });
        return send(res, 200, loginPage(reqLang(req)), 'text/html; charset=utf-8');
      }
    }
    if (p === '/api/info' && req.method === 'GET') {
      const all = db.prepare('SELECT COUNT(*) n, COUNT(DISTINCT call) c FROM qso').get();
      return send(res, 200, { winpc: WINPC, pending: pendingCount(), update: updInfo(), tenant: TENANT || null, accounts: !!(tenants && auth.enabled) || (!!TENANT && req.headers['x-swl-coadmin'] === '1'), coadmin: !!TENANT && req.headers['x-swl-coadmin'] === '1', myCall: stationCall(), myGrid: stationGrid(), defaultCall: MY_CALL, defaultGrid: MY_GRID, qsos: all.n, calls: all.c, cty: cty.loaded, ctyVersion: cty.version || null, db: dbName, dbFile: dbName ? dbFile(dbName) : '—', version: VERSION, versionDate: VERSION_DATE });
    }
    // Fonctions › Rechercher les QSO en double : même indicatif, date, bande (et mode), heures proches ; on garde un exemplaire par groupe
    // (de préférence celui qui n'a pas été ajouté par la synchronisation du PC, puis le plus ancien N°) ; groupes de QSO « QSO en double » / « … à supprimer »
    if (p === '/api/dupes' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req)).toString('utf8')), tol = Math.max(0, Math.min(60, parseInt(b.tol, 10) || 0)), noMode = !!b.ignoreMode;
      const secs = (t) => { const m = /^(\d{1,2}):?(\d{2}):?(\d{2})?/.exec(String(t || '')); return m ? (+m[1]) * 3600 + (+m[2]) * 60 + (+(m[3] || 0)) : -1; };
      // une activation de plusieurs références (châteaux…) : un QSO par référence, à la même heure — pas des doublons (références comparées)
      const rows = db.prepare(`SELECT id, call, qso_date, time_on, IFNULL(band,'') band, IFNULL(mode,'') mode, extra, iota, CASE WHEN extra LIKE ? THEN 1 ELSE 0 END pc FROM qso ORDER BY call, qso_date, band${noMode ? '' : ', mode'}, time_on, id`).all(PC_MARK);
      for (const r of rows) { r.refs = refSig(r); delete r.extra; }
      rows.sort((a, b) => (a.call < b.call ? -1 : a.call > b.call ? 1 : 0) || (a.qso_date < b.qso_date ? -1 : a.qso_date > b.qso_date ? 1 : 0) || (a.band < b.band ? -1 : a.band > b.band ? 1 : 0) || (noMode ? 0 : a.mode < b.mode ? -1 : a.mode > b.mode ? 1 : 0) || (a.refs < b.refs ? -1 : a.refs > b.refs ? 1 : 0) || (String(a.time_on) < String(b.time_on) ? -1 : String(a.time_on) > String(b.time_on) ? 1 : 0) || a.id - b.id);
      const groups = []; let cur = null;
      for (const r of rows) {
        const k = [r.call, r.qso_date, r.band, noMode ? '' : r.mode, r.refs].join('|'), s = secs(r.time_on);
        if (cur && cur.k === k && s >= 0 && cur.last >= 0 && (tol ? s - cur.last <= tol * 60 : r.time_on === cur.rows[cur.rows.length - 1].time_on)) { cur.rows.push(r); cur.last = s; continue; }
        if (cur && cur.rows.length > 1) groups.push(cur); cur = { k, last: s, rows: [r] };
      }
      if (cur && cur.rows.length > 1) groups.push(cur);
      const all = [], extra = [], list = [], fixes = new Map(); const onlyPc = !!b.onlyPc, fixMode = b.fixMode !== false;
      // mode précis de Swisslog (PSK63, PSK125…) quand l'original en ligne n'a qu'un mode général (PSK) ou rien
      const finer = (o, n) => !!n && n !== o && (!o || n.toUpperCase().startsWith(o.toUpperCase()));
      if (onlyPc) {
        // copies faites par la synchronisation : chaque copie est appariée au QSO d'origine le plus proche (même indicatif, date, bande ; heure dans la tolérance)
        const byKey = new Map(); for (const r of rows) { const k = [r.call, r.qso_date, String(r.band).toLowerCase()].join('|'); if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(r); }
        let nPairs = 0;
        for (const l of byKey.values()) { const pcs = l.filter((r) => r.pc), orig = l.filter((r) => !r.pc); if (!pcs.length || !orig.length) continue; const used = new Set();
          for (const c of pcs) { const sc = secs(c.time_on); let best = null, bd = Infinity;
            for (const o of orig) { if (used.has(o.id) || (!noMode && o.mode !== c.mode && !finer(o.mode, c.mode)) || (o.refs && c.refs && o.refs !== c.refs)) continue; const so = secs(o.time_on), d = so < 0 || sc < 0 ? 0 : Math.abs(so - sc); if (d <= tol * 60 && d < bd) { best = o; bd = d; } }
            if (!best) continue; used.add(best.id); nPairs++; all.push(best.id, c.id); extra.push(c.id);
            const fx = fixMode && finer(best.mode, c.mode) ? c.mode : null; if (fx) fixes.set(best.id, fx);
            if (list.length < 1000) list.push({ keep: best.id, fix: fx, rows: [best, c].map((r) => ({ id: r.id, call: r.call, date: r.qso_date, time: r.time_on, band: r.band, mode: r.mode, pc: !!r.pc, del: r === c })) }); } }
        groups.length = 0; groups.push(...Array(nPairs));
      } else for (const g of groups) {
        const keep = [...g.rows].sort((x, y) => x.pc - y.pc || x.id - y.id)[0]; for (const r of g.rows) { all.push(r.id); if (r !== keep) extra.push(r.id); }
        if (list.length < 1000) list.push({ keep: keep.id, rows: g.rows.map((r) => ({ id: r.id, call: r.call, date: r.qso_date, time: r.time_on, band: r.band, mode: r.mode, pc: !!r.pc, del: r !== keep })) }); }
      dupPlan = { fixes };
      const fill = (gid, name, ids) => { db.prepare('INSERT OR REPLACE INTO qso_grp (id, name, description, created) VALUES (?, ?, ?, ?)').run(gid, name, 'Fonctions › Rechercher les QSO en double', new Date().toISOString().slice(0, 10));
        db.prepare('DELETE FROM qso_grp_qso WHERE grp = ?').run(gid); const ins = db.prepare('INSERT OR IGNORE INTO qso_grp_qso (grp, qso) VALUES (?, ?)'); for (const id of ids) ins.run(gid, id); };
      const gidOf = (name) => (db.prepare('SELECT id FROM qso_grp WHERE name = ? AND id > 0').get(name) || {}).id || db.prepare('SELECT IFNULL(MAX(id), 0) + 1 n FROM qso_grp').get().n;
      db.exec('BEGIN'); let g1, g2;
      try { g1 = gidOf('QSO en double'); fill(g1, 'QSO en double', all); g2 = gidOf('QSO en double à supprimer'); fill(g2, 'QSO en double à supprimer', extra); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
      dupPlan.grp = g2;
      return send(res, 200, { total: rows.length, groups: groups.length, fixes: fixes.size, dupes: extra.length, fromPc: rows.filter((r) => r.pc).length, grpAll: g1, grpExtra: g2, list });
    }
    if (p === '/api/dupes/delete' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req)).toString('utf8')), gid = +b.grp; const g = db.prepare('SELECT name FROM qso_grp WHERE id = ?').get(gid);
      if (!g || g.name !== 'QSO en double à supprimer') return send(res, 400, { error: 'Relancez d’abord la recherche des QSO en double' });
      let n = 0, nf = 0; db.exec('BEGIN');
      try { if (dupPlan && dupPlan.grp === gid) { const up = db.prepare('UPDATE qso SET mode = ? WHERE id = ?'); for (const [id, m] of dupPlan.fixes) nf += Number(up.run(m, id).changes); }
        n = Number(db.prepare('DELETE FROM qso WHERE id IN (SELECT qso FROM qso_grp_qso WHERE grp = ?)').run(gid).changes); try { db.prepare('DELETE FROM award_ctrl WHERE qso NOT IN (SELECT id FROM qso)').run(); } catch (_) {}
        db.prepare('DELETE FROM qso_grp_qso WHERE qso NOT IN (SELECT id FROM qso)').run(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
      dupPlan = null;
      return send(res, 200, { n, nf });
    }
    // Fichier › Programmes externes (API) : un logiciel envoie ses QSO en ADIF (POST /api/ext/qso, clé « Bearer »)
    if (p.startsWith('/api/ext/')) {
      const isBearer = /^Bearer /i.test(String(req.headers.authorization || ''));
      if (isBearer && extWho(String(req.headers.authorization).slice(7).trim()) !== 'self') return send(res, 401, { error: 'Clé API invalide' });
      const c = extConf();
      const pubKeys = () => extKeys(extConf()).map(({ hash, ...k }) => k);
      if (p === '/api/ext/status' && req.method === 'GET' && !isBearer) { const keys = pubKeys(); return send(res, 200, { keys, hasKey: keys.length > 0, carnet: dbName, carnets: listDbs().filter((x) => x.qsos !== null).map((x) => x.name) }); }
      if (p === '/api/ext/key' && req.method === 'POST' && !isBearer) { // nouvelle clé, nommée (les autres restent valables)
        let b = {}; try { b = JSON.parse((await readBody(req, 2000)).toString('utf8') || '{}'); } catch (_) {}
        const keys = extKeys(extConf()); if (keys.length >= 20) return send(res, 400, { error: 'Au plus 20 clés' });
        const name = String(b.name || '').trim().slice(0, 30) || `Clé ${keys.length + 1}`, tok = `${syncPrefix()}.${crypto.randomBytes(24).toString('hex')}`;
        const kc = b.carnet && NAME_RE.test(b.carnet) && fs.existsSync(dbFile(b.carnet)) ? b.carnet : undefined;
        keys.push({ id: 'k' + crypto.randomBytes(4).toString('hex'), name, hash: sha(tok), created: new Date().toISOString(), added: 0, ...(kc ? { carnet: kc } : {}) }); extSave({ keys });
        return send(res, 200, { key: tok, name, keys: pubKeys() });
      }
      if (p === '/api/ext/key' && req.method === 'DELETE' && !isBearer) { const id = u.searchParams.get('id'); extSave({ keys: id ? extKeys(extConf()).filter((k) => k.id !== id) : [] }); return send(res, 200, { ok: true, keys: pubKeys() }); }
      if (p === '/api/ext/key' && req.method === 'PUT' && !isBearer) { const b = JSON.parse((await readBody(req, 2000)).toString('utf8') || '{}'), keys = extKeys(extConf()), k = keys.find((x) => x.id === b.id); if (!k) return send(res, 404, { error: 'clé inconnue' });
        if (b.name !== undefined) k.name = String(b.name || '').trim().slice(0, 30) || k.name;
        if (b.carnet !== undefined) { if (b.carnet && (!NAME_RE.test(b.carnet) || !fs.existsSync(dbFile(b.carnet)))) return send(res, 404, { error: 'Carnet introuvable' }); if (b.carnet) k.carnet = b.carnet; else delete k.carnet; }
        extSave({ keys }); return send(res, 200, { ok: true, keys: pubKeys() }); }
      const tokNow = isBearer ? String(req.headers.authorization).slice(7).trim() : '', ua = String(req.headers['user-agent'] || '');
      if (!isBearer) return send(res, 403, { error: 'clé requise (en-tête Authorization: Bearer <clé>)' });
      // carnet visé : en-tête X-SWL-Carnet (synchronisation d'un SWISSLOG Web du PC), sinon celui lié à la clé, sinon le carnet ouvert
      const kNow = extKeyOf(extConf(), tokNow); let want = String(req.headers['x-swl-carnet'] || '').trim() || (kNow && kNow.carnet) || '';
      if (want && !NAME_RE.test(want)) return send(res, 400, { error: 'nom de carnet invalide' });
      // le carnet est choisi au moment de s'en servir (après la lecture du corps pour un envoi) : changer de carnet ouvert entre-temps ne ferme plus celui-ci sous la requête
      let XD = db, XI = insertStmt, XN = dbName, Xown = false;
      const openX = () => { if (Xown) return true; XD = db; XI = insertStmt; XN = dbName; if (!want || want === dbName) return true;
        if (!fs.existsSync(dbFile(want))) { if (req.headers['x-swl-create'] !== '1') { send(res, 404, { error: `carnet ${want} introuvable` }); return false; } newCarnet(want); }
        XD = new DatabaseSync(dbFile(want)); XD.exec('PRAGMA busy_timeout = 10000'); XD.exec(SCHEMA); try { ensureUids(XD); } catch (_) {} XI = XD.prepare(`INSERT INTO qso (${cols}) VALUES (${FIELDS.map((f) => ':' + f).join(',')})`); XN = want; Xown = true; return true; };
      if ((p === '/api/ext/ping' || (p === '/api/ext/qso' && req.method === 'GET') || (p === '/api/ext/changes' && req.method === 'GET') || (p === '/api/ext/deleted' && req.method === 'GET') || p === '/api/ext/statreps' || p === '/api/ext/wait') && !openX()) return;
      const XCall = () => { if (!Xown) return stationCall(); try { const r = XD.prepare("SELECT v FROM meta WHERE k='station_call'").get(); return (r && r.v) || stationCall(); } catch (_) { return stationCall(); } };
      try {
      // tables de référence pour un autre SWISSLOG Web (Fichier › Synchroniser avec un SWISSLOG Web en ligne) : liste, puis fichier (copie cohérente des bases SQLite)
      if (p === '/api/ext/files' && req.method === 'GET') return send(res, 200, { files: MIRROR_SHARED.map((n) => { const f = path.join(DATA, n); if (!fs.existsSync(f)) return null; const st = fs.statSync(f); return { name: n, size: st.size, mtime: st.mtimeMs }; }).filter(Boolean) });
      if (p === '/api/ext/file' && req.method === 'GET') {
        const n = String(u.searchParams.get('name') || ''), f = path.join(DATA, n); if (!MIRROR_SHARED.includes(n) || !fs.existsSync(f)) return send(res, 404, { error: 'inconnu' });
        let src = f, tmp = null;
        if (/\.db$/.test(n)) { tmp = path.join(DATA, '.envoi-' + Date.now().toString(36) + '.db'); const { DatabaseSync } = require('node:sqlite'); const d = new DatabaseSync(f, { readOnly: true }); try { d.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`); } finally { d.close(); } src = tmp; }
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': fs.statSync(src).size });
        const rs = fs.createReadStream(src); rs.pipe(res); rs.on('close', () => { if (tmp) fs.rm(tmp, { force: true }, () => {}); }); return;
      }
      // synchronisation en direct : un PC attend ici (45 s au plus) qu'un QSO soit ajouté, modifié ou effacé dans ce carnet, puis lance tout de suite un passage
      if (p === '/api/ext/wait' && req.method === 'GET') {
        const sig = () => { const r = XD.prepare('SELECT IFNULL(MAX(id), 0) a, (SELECT IFNULL(MAX(seq), 0) FROM qso_chg) b, COUNT(*) c FROM qso').get(); return `${r.a}.${r.b}.${r.c}`; };
        const want = String(u.searchParams.get('sig') || ''), t0 = Date.now(), lw = u.searchParams.has('ls') && u.searchParams.get('ls') !== '' ? +u.searchParams.get('ls') : null; let s = sig();
        while (want && s === want && !(lw !== null && LIVE.seq > lw) && Date.now() - t0 < 45000 && !req.destroyed && !res.destroyed) { await new Promise((z) => setTimeout(z, 500)); try { s = sig(); } catch (_) { break; } }
        return send(res, 200, { sig: s, changed: !!want && s !== want, lseq: LIVE.seq, live: lw === null ? [] : LIVE.list.filter((e) => e.seq > lw && Date.now() - e.t < 60000).map(({ ev, d }) => ({ ev, d })) });
      }
      if (p === '/api/ext/ping' && req.method === 'GET') return send(res, 200, { ok: true, call: XCall(), calls: (({ meta, top }) => [...new Set([Xown ? meta : stationCall(), top].filter(Boolean))])(carnetCalls(XD)), carnet: XN, open: dbName, carnets: true, version: VERSION, instance: INSTANCE_ID, reseq: (() => { try { const r = XD.prepare("SELECT v FROM meta WHERE k='reseq_at'").get(); return r ? r.v : null; } catch (_) { return null; } })() });
      // corps : texte ADIF (1 à 1000 enregistrements terminés par <EOR>, en-tête facultatif) ou JSON { "adif": "…" } ; doublon = même indicatif, date et bande à 2 min près
      // relève par un autre SWISSLOG Web : QSO de n° > after (2000 au plus), en ADIF ; mirror=1 : sans ceux qu'il a lui-même envoyés ; after < 0 : seulement le n° le plus grand
      if (p === '/api/ext/qso' && req.method === 'GET') {
        const after = parseInt(u.searchParams.get('after'), 10), lim = Math.max(1, Math.min(2000, parseInt(u.searchParams.get('limit'), 10) || 500)), max = XD.prepare('SELECT IFNULL(MAX(id), 0) m FROM qso').get().m;
        if (!(after >= 0)) return send(res, 200, { n: 0, upto: max, max, carnet: XN, version: VERSION });
        // synchronisation de plusieurs PC : on ne renvoie pas à un PC les QSO que CE PC (cette clé) a envoyés ; ceux des autres PC lui sont transmis
        // (anciens QSO « mirror » sans clé connue : transmis à tous, le PC d'origine les reconnaît comme doublons)
        const kid = (kNow && kNow.id) || '', mirQ = u.searchParams.get('mirror') === '1';
        const rows = XD.prepare(`SELECT * FROM qso WHERE id > ? ${mirQ ? "AND (extra IS NULL OR NOT json_valid(extra) OR json_extract(extra, '$.app_swl_from') IS NOT ?)" : ''} ORDER BY id LIMIT ?`).all(...(mirQ ? [after, kid || '-', lim] : [after, lim]));
        const upto = rows.length === lim ? rows[rows.length - 1].id : Math.max(after, rows.length ? rows[rows.length - 1].id : after, max);
        extTouch(tokNow, 0, ua);
        const xc = XCall(); return send(res, 200, { n: rows.length, upto, max, carnet: XN, version: VERSION, adif: rows.map((q) => { const a = rowToAdif({ ...q, station_callsign: String(q.station_callsign || xc).toUpperCase().trim() }); return mirQ ? withOcc(a, occOf(XD, q)) : a; }).join('') });
      }
      // modifications : QSO modifiés depuis le n° d'ordre « after » (GET) ; modifications envoyées par un PC (POST), appliquées si plus récentes
      if (p === '/api/ext/onlinelogs' && req.method === 'GET') { // réglages des carnets en ligne d'un carnet, pour un SWISSLOG Web du PC — seulement dans les 10 minutes autorisées
        if (Date.now() > olShareUntil()) return send(res, 403, { error: 'non autorisé : Options › Carnets de trafic en ligne › « Autoriser le PC (10 min) » sur le log en ligne' });
        const n = want || dbName; if (!n || !fs.existsSync(dbFile(n))) return send(res, 404, { error: `carnet ${n} introuvable` });
        const f = olFile(n); if (!fs.existsSync(f)) return send(res, 404, { error: `le carnet ${n} n’a pas de réglages de carnets en ligne sur le log en ligne` });
        const hlo = null; // association HAMLOG.ONLINE : plus jamais copiée sur un PC (4.03) — un même jeton renouvelé à deux endroits révoque celui du log en ligne
        return send(res, 200, { conf: readJson(f) || {}, carnet: n, hlo }); }
      // LoTW « TQSL de mon PC » : le SWISSLOG Web du PC relié à ce log en ligne prend les QSO à signer (comme le programme de synchronisation PowerShell), puis accuse réception
      if (p === '/api/ext/lotw' && req.method === 'GET') { const n = want || dbName; if (!n || !fs.existsSync(dbFile(n))) return send(res, 404, { error: `carnet ${n} introuvable` });
        const L = OL(n).conf().lotw || {}; if (!L.pcSign || !L.autoSend) return send(res, 200, { files: [], off: true, carnet: n }); return send(res, 200, { ...lotwPcFiles({ carnet: n }), carnet: n }); }
      if (p === '/api/ext/lotw/ack' && req.method === 'POST') { const n = want || dbName; if (!n || !fs.existsSync(dbFile(n))) return send(res, 404, { error: `carnet ${n} introuvable` });
        return send(res, 200, lotwPcAck({ carnet: n }, JSON.parse((await readBody(req, 10000)).toString('utf8') || '{}'))); }
      if (p === '/api/ext/statreps' && req.method === 'GET') { if (!openX()) return; let v = null; try { const r = XD.prepare("SELECT v FROM meta WHERE k='cfg_statreps'").get(); v = r ? JSON.parse(r.v) : null; } catch (_) {} return send(res, 200, { statreps: v }); }
      // suppressions (4.05) : identifiants des QSO supprimés ici, et suppressions venues d'un PC
      // PC relié au log en ligne : Outils › HAMLOG.ONLINE › Télécharger le log → c'est le log en ligne qui envoie (son association), pour le carnet de la clé
      if (p === '/api/ext/upload-log' && req.method === 'POST') { const b = JSON.parse((await readBody(req, 20000)).toString('utf8') || '{}'); const n = want || dbName;
        if (!n || !fs.existsSync(dbFile(n))) return send(res, 404, { error: `carnet ${n} introuvable sur le log en ligne` }); if (b.svc !== 'hamlogon') return send(res, 400, { error: 'service non pris en charge' });
        try { return send(res, 200, { id: bulkUpload('hamlogon', { call: b.call, range: !!b.range, from: b.from, to: b.to, timeout: b.timeout, all: !!b.all, carnet: n }).id, carnet: n }); } catch (e) { return send(res, 409, { error: e.message }); } }
      { const mj = p.match(/^\/api\/ext\/job\/(\w+)$/); if (mj && req.method === 'GET') { const j = qsync.job(mj[1]); if (!j || !/^up_/.test(j.kind || '')) return send(res, 404, { error: 'tâche inconnue' });
        return send(res, 200, { done: j.done, pct: j.pct, log: j.log, errors: j.errors.slice(0, 500) }); } }
      if (p === '/api/ext/deleted' && req.method === 'GET') {
        const after = parseInt(u.searchParams.get('after'), 10), lim = Math.max(1, Math.min(1000, parseInt(u.searchParams.get('limit'), 10) || 1000)), max = XD.prepare('SELECT IFNULL(MAX(seq), 0) m FROM qso_del').get().m;
        if (!(after >= 0)) return send(res, 200, { max, items: [], count: 0 });
        const items = XD.prepare('SELECT seq, uid, call, qso_date FROM qso_del WHERE seq > ? ORDER BY seq LIMIT ?').all(after, lim), count = XD.prepare('SELECT COUNT(*) n FROM qso_del WHERE seq > ?').get(after).n;
        return send(res, 200, { max, count, upto: items.length ? items[items.length - 1].seq : max, items });
      }
      if (p === '/api/ext/deleted' && req.method === 'POST') {
        const b = JSON.parse((await readBody(req, 2 * 1024 * 1024)).toString('utf8') || '{}'); if (!openX()) return;
        const del = XD.prepare("DELETE FROM qso WHERE (CASE WHEN json_valid(extra) THEN json_extract(extra, '$.app_swl_uid') END) = ?"); let n = 0; XD.exec('BEGIN');
        try { for (const id of (Array.isArray(b.uids) ? b.uids : []).slice(0, 1000)) if (/^[0-9a-f]{8,64}$/i.test(String(id))) n += Number(del.run(String(id)).changes); XD.exec('COMMIT'); } catch (e) { XD.exec('ROLLBACK'); throw e; }
        if (n && !Xown) sse('udplog', { call: `${n} QSO supprimés depuis SWISSLOG Web (PC)`, src: 'mirror' });
        return send(res, 200, { deleted: n });
      }
      if (p === '/api/ext/changes' && req.method === 'GET') {
        const after = parseInt(u.searchParams.get('after'), 10), lim = Math.max(1, Math.min(1000, parseInt(u.searchParams.get('limit'), 10) || 500)), max = XD.prepare('SELECT IFNULL(MAX(seq), 0) m FROM qso_chg').get().m;
        if (!(after >= 0)) return send(res, 200, { max, rows: [] });
        const rows = XD.prepare('SELECT c.seq, q.* FROM qso_chg c JOIN qso q ON q.id = c.id WHERE c.seq > ? ORDER BY c.seq LIMIT ?').all(after, lim);
        return send(res, 200, { max, upto: rows.length ? rows[rows.length - 1].seq : max, rows: rows.map(chgOut) });
      }
      if (p === '/api/ext/changes' && req.method === 'POST') {
        const b = JSON.parse((await readBody(req, 20 * 1024 * 1024)).toString('utf8') || '{}'); if (!openX()) return;
        const out = { applied: 0, older: 0, unknown: 0 }; XD.exec('BEGIN');
        try { for (const rec of (Array.isArray(b.rows) ? b.rows : []).slice(0, 2000)) { const r = applyChange(XD, rec); if (out[r] !== undefined) out[r]++; } XD.exec('COMMIT'); } catch (e) { XD.exec('ROLLBACK'); throw e; }
        if (out.applied && !Xown) sse('udplog', { call: `${out.applied} QSO modifiés depuis SWISSLOG Web (PC)`, src: 'mirror' });
        return send(res, 200, out);
      }
      // JTDX-ON (ou un autre programme) : un indicatif choisi pour un QSO → fenêtre « Ajout de QSOs » remplie, comme par UDP (WSJT-X) ou dans Swisslog 5
      if (p === '/api/ext/wsjt-start' && req.method === 'POST') { let b = {}; try { b = JSON.parse((await readBody(req, 4000)).toString('utf8') || '{}'); } catch (_) {}
        const call = String(b.call || '').toUpperCase().replace(/[<>]/g, '').trim(), id = String(b.id || ua.split('/')[0] || 'prog').slice(0, 30);
        if (!call) { const q = WQ.get(id); WQ.delete(id); if (q && !q.end) liveEv('wsjtxdxclr', { id, call: q.call }); return send(res, 200, { ok: true, cleared: !!q }); } // « Effacer » dans JTDX-ON
        if (!/^[A-Z0-9/]{3,20}$/.test(call)) return send(res, 400, { error: 'indicatif invalide' });
        { const de = String(b.de || '').toUpperCase().replace(/[^A-Z0-9/]/g, '').slice(0, 20); if (de && wqOther(de)) { const q0 = WQ.get(id); if (q0) { WQ.delete(id); if (!q0.end) liveEv('wsjtxdxclr', { id, call: q0.call }); } return send(res, 200, { ok: true, otherLog: wqOther(de) }); } }
        WQ.set(id, { call, end: '' });
        liveEv('wsjtxqso', { id, call, grid: String(b.grid || '').toUpperCase().slice(0, 8), dial: +b.dial || 0, txDf: +b.txDf || 0, freq: wqFreq(b.dial, b.txDf), mode: String(b.mode || '').slice(0, 10), report: String(b.report || '').slice(0, 6) });
        return send(res, 200, { ok: true }); }
      if (p === '/api/ext/qso' && req.method === 'POST') {
        const raw = (await readBody(req, 5 * 1024 * 1024)).toString('utf8'); let text = raw; if (!openX()) return;
        if (/json/i.test(String(req.headers['content-type'] || '')) || /^\s*\{/.test(raw)) { try { text = String(JSON.parse(raw).adif || ''); } catch (_) { return send(res, 400, { error: 'JSON invalide : attendu { "adif": "<CALL:…>…<EOR>" }' }); } }
        const recs = parseAdif(text); if (!recs.length) return send(res, 400, { error: 'aucun enregistrement ADIF (<CALL:…>…<EOR>) trouvé' });
        if (recs.length > 1000) return send(res, 413, { error: 'au plus 1000 QSO par envoi' });
        const out = { added: 0, duplicates: 0, rejected: 0, results: [] };
        // envoi d'un autre SWISSLOG Web (Fichier › Synchroniser avec un SWISSLOG Web) : marqué, pour ne pas lui être renvoyé ; envoyé ensuite aux carnets en ligne d'ici
        // carnet qui n'est pas ouvert ici : enregistré sans envoi automatique (LoTW, eQSL…), ces réglages étant ceux du carnet ouvert
        const mir = req.headers['x-swl-mirror'] === '1';
        // QSO d'un programme (MSDP, JTDX-ON, WSJT-X…) avec une clé non liée à un carnet : chacun va dans le carnet de son indicatif (STATION_CALLSIGN),
        // et pas dans celui qui est ouvert à ce moment-là (un QSO d'ON6DP n'arrive plus dans OR0L parce qu'OR0L était ouvert dans le navigateur)
        const groups = new Map(), auto = !mir && !want;
        recs.forEach((r, i) => { const c = auto ? carnetForCall(r.station_callsign || r.operator) : want; if (!groups.has(c)) groups.set(c, []); groups.get(c).push([r, i]); });
        const carnets = [];
        for (const [gc, grp] of groups) {
        if (Xown) { try { XD.close(); } catch (_) {} Xown = false; } want = gc; if (!openX()) return; carnets.push(XN);
        const bulk = mir || Xown; if (bulk) XD.exec('BEGIN');
        try { grp.forEach(([r, i]) => { const occ = mir ? takeOcc(r) : 0; const q = adifToRow(r); if (Xown && !r.station_callsign && !r.operator) q.station_callsign = String(XCall()).toUpperCase(); const x = logRealtime(q, mir ? 'mirror' : 'api', { ...(mir ? { mark: 'mirror', from: (kNow && kNow.id) || '', quiet: recs.length > 20, occ } : {}), ...(mir && recs.length > 20 && !(String(q.qso_date || '').slice(0, 10) >= new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10)) ? { noUpload: true } : {}), ...(Xown ? { d: XD, ins: XI, quiet: true, carnet: XN } : {}) }), e = { record: i + 1, call: q && q.call ? String(q.call).toUpperCase() : '' };
          if (x && x.id) { out.added++; e.status = 'added'; e.id = x.id; } else if (x && x.pending) { out.pending = (out.pending || 0) + 1; e.status = 'pending'; } else if (x && x.dup) { out.duplicates++; e.status = 'duplicate'; } else { out.rejected++; e.status = 'rejected'; e.error = (x && x.error) || 'illisible'; }
          e.carnet = XN; out.results.push(e); }); } finally { if (bulk) XD.exec('COMMIT'); }
        }
        out.results.sort((x, y) => x.record - y.record); out.carnet = carnets.join(', ');
        if (mir && !Xown && out.added > 20) sse('udplog', { call: `${out.added} QSO venus de SWISSLOG Web (PC)`, src: 'mirror' });
        extTouch(tokNow, out.added, ua);
        return send(res, out.added || out.duplicates || out.pending ? 200 : 422, out);
      }
      return send(res, 404, { error: 'inconnu' });
      } finally { if (Xown) try { XD.close(); } catch (_) {} }
    }
    // Fichier › Synchroniser avec un SWISSLOG Web en ligne (réglages ; la clé n'est jamais renvoyée au navigateur)
    if (p === '/api/mirror/delok' && req.method === 'POST') { const b = JSON.parse((await readBody(req, 2000)).toString('utf8') || '{}'); if (!NAME_RE.test(b.local || '')) return send(res, 400, { error: 'carnet ?' });
      const io = b.dir === 'out' ? 'Out' : 'In'; mirrorPairSave(b.local, b.action === 'skip' ? { ['delSkip' + io]: true, ['delOk' + io]: false, delHold: null } : { ['delOk' + io]: true }); mirrorKick('delok'); return send(res, 200, { ok: true }); }
    if (p === '/api/mirror/status' && req.method === 'GET') { const { key, ...pub } = mirrorConf();
      const count = (n) => { try { if (n === dbName) return db.prepare('SELECT COUNT(*) n FROM qso').get().n; if (!fs.existsSync(dbFile(n))) return null; const d = new DatabaseSync(dbFile(n), { readOnly: true }); try { return d.prepare('SELECT COUNT(*) n FROM qso').get().n; } finally { d.close(); } } catch (_) { return null; } };
      pub.pairs = pub.pairs.map((x) => ({ ...x, count: count(x.local) }));
      return send(res, 200, { ...pub, hasKey: !!key, busy: mirrorBusy, carnets: listDbs().filter((x) => x.qsos !== null).map((x) => x.name) }); }
    if (p === '/api/mirror/conf' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req, 20000)).toString('utf8')), c = mirrorConf(), url = String(b.url || '').trim().replace(/\/+$/, '');
      if (url && !/^https?:\/\/[^\s/]+/.test(url)) return send(res, 400, { error: 'Adresse invalide (ex. https://swisslog.on6dp.be)' });
      const key = String(b.key || '').trim(); if (key && !/^[A-Za-z0-9/_-]{1,20}\.[a-f0-9]{48}$/.test(key)) return send(res, 400, { error: 'Clé invalide : copiez la clé de Fichier › Programmes externes (API) du log en ligne' });
      // carnets : [{ local, remote }] ; un même carnet du PC une seule fois ; carnet en ligne = même nom par défaut
      const pairs = [], seen = new Set();
      for (const x of Array.isArray(b.pairs) ? b.pairs.slice(0, 30) : []) {
        const local = String(x.local || '').trim(), remote = String(x.remote || '').trim() || local; if (!local) continue;
        if (!NAME_RE.test(local) || !fs.existsSync(dbFile(local))) return send(res, 400, { error: `Carnet ${local} introuvable` });
        if (!NAME_RE.test(remote)) return send(res, 400, { error: `Nom de carnet en ligne invalide : ${remote}`, code: 'remote' });
        if (seen.has(local)) return send(res, 400, { error: `Carnet ${local} choisi deux fois`, code: 'twice', carnet: local }); seen.add(local);
        const old = c.pairs.find((y) => y.local === local && y.remote === remote); pairs.push(old && !b.restart && url === c.url && (!key || key === c.key) ? old : { local, remote, pulledTotal: old ? old.pulledTotal : 0, pushedTotal: old ? old.pushedTotal : 0 });
      }
      if (!pairs.length && b.active) return send(res, 400, { error: 'Choisissez le carnet à synchroniser (Carnet :)', code: 'nocarnet' });
      const n = { ...c, url, pairs, active: !!b.active, pullAll: !!b.pullAll, pushExisting: !!b.pushExisting, minutes: Math.max(1, Math.min(60, +b.minutes || 1)) };
      if (key) n.key = key; if (url !== c.url || (key && key !== c.key)) delete n.lastError;
      mirrorSave(n); mirrorSchedule(); const { key: _k, ...pub } = n; return send(res, 200, { ...pub, hasKey: !!n.key });
    }
    if (p === '/api/mirror/run' && req.method === 'POST') { // un passage automatique en cours : on attend sa fin (5 min au plus), puis « maintenant » repasse normalement
      for (let i = 0; mirrorBusy && i < 600; i++) await new Promise((ok) => setTimeout(ok, 500));
      if (mirrorBusy) return send(res, 409, { error: 'Un passage automatique est en cours : il se termine tout seul, inutile de relancer.' }); const r = await mirrorRun('manuel'); return r ? send(res, 200, r) : send(res, 400, { error: 'Adresse ou clé manquante' }); }
    if (p === '/api/mirror/test' && req.method === 'POST') { const c = mirrorConf(); if (!c.url || !c.key) return send(res, 400, { error: 'Adresse ou clé manquante' });
      try { const j = await mirrorFetch(c, '/api/ext/ping'); if (j.instance && j.instance === INSTANCE_ID) return send(res, 200, { error: 'Cette adresse est ce log-ci : la synchronisation se règle dans le SWISSLOG Web du PC (http://localhost:9100), pas sur le log en ligne.' });
        // chaque carnet : existe-t-il en ligne (sinon il sera créé au premier passage) ?
        j.pairs = []; for (const P of c.pairs) { const r = { local: P.local, remote: P.remote };
          try { const k = await mirrorFetch(c, '/api/ext/ping', { headers: { 'X-SWL-Carnet': P.remote } }); r.call = k.call; r.ok = k.carnet === P.remote; if (!r.ok) r.old = true; } catch (e) { if (/introuvable/.test(e.message)) r.missing = true; else r.error = e.message; }
          j.pairs.push(r); }
        return send(res, 200, j); } catch (e) { return send(res, 200, { error: e.name === 'TimeoutError' ? 'délai dépassé' : e.message }); } }
    // Fichier › Synchroniser avec Ultimate Remote : clé (fenêtre) et relève des QSO par Ultimate Remote (clé « Bearer »)
    if (p.startsWith('/api/link/')) {
      const isBearer = /^Bearer /i.test(String(req.headers.authorization || ''));
      if (isBearer && linkWho(String(req.headers.authorization).slice(7).trim()) !== 'self') return send(res, 401, { error: 'Clé Ultimate Remote invalide' });
      let c = linkConf();
      if (p === '/api/link/status' && req.method === 'GET' && !isBearer) { const { hash, ...pub } = c; return send(res, 200, { ...pub, hasKey: !!hash, carnet: c.carnet || dbName, port: PORT }); }
      if (p === '/api/link/key' && req.method === 'POST' && !isBearer) {
        const tok = `${syncPrefix()}.${crypto.randomBytes(24).toString('hex')}`;
        linkSave({ ...c, hash: sha(tok), created: new Date().toISOString(), carnet: dbName }); return send(res, 200, { key: tok, carnet: dbName });
      }
      if (p === '/api/link/key' && req.method === 'DELETE' && !isBearer) { delete c.hash; linkSave(c); return send(res, 200, { ok: true }); }
      if (!isBearer) return send(res, 403, { error: 'clé requise' });
      // QSO dont le n° est plus grand que « after » (ordre des n°, 2000 au plus) en ADIF ; after < 0 : seulement le n° le plus grand
      // (Ultimate Remote démarre alors « à partir de maintenant »). Modifications et suppressions ne sont pas relayées. STATION_CALLSIGN toujours
      // rempli (l'indicatif qui a fait le QSO ; à défaut celui du log) : Ultimate Remote range chaque QSO sous cet indicatif.
      // carnets de ce SWISSLOG Web (Ultimate Remote peut relever d'autres carnets que celui de la clé : OP0P, OR0L…)
      // QSO faits sur Ultimate Remote (liaison SWISSLOG Web de l'opérateur) : chacun dans le carnet de son indicatif (STATION_CALLSIGN),
      //  doublons ignorés ; pas renvoyés aux carnets en ligne (Ultimate Remote s'en charge déjà pour ses QSO)
      if (p === '/api/link/qso' && req.method === 'POST') {
        const raw = (await readBody(req, 5 * 1024 * 1024)).toString('utf8'); let text = raw;
        if (/^\s*\{/.test(raw)) { try { text = String(JSON.parse(raw).adif || ''); } catch (_) { return send(res, 400, { error: 'JSON invalide' }); } }
        const recs = parseAdif(text); if (!recs.length) return send(res, 400, { error: 'aucun QSO ADIF' }); if (recs.length > 1000) return send(res, 413, { error: 'au plus 1000 QSO par envoi' });
        const out = { added: 0, duplicates: 0, rejected: 0, carnets: [] }, open = new Map();
        try {
          for (const r of recs) {
            let n = carnetForCall(r.station_callsign || r.operator) || dbName || ''; if (n && !fs.existsSync(dbFile(n))) n = dbName;
            let o = {}; if (n && n !== dbName) { if (!open.has(n)) { const D = new DatabaseSync(dbFile(n)); D.exec('PRAGMA busy_timeout = 10000'); D.exec(SCHEMA); open.set(n, { d: D, ins: D.prepare(`INSERT INTO qso (${cols}) VALUES (${FIELDS.map((f) => ':' + f).join(',')})`) }); } o = { ...open.get(n), quiet: true, carnet: n }; }
            const x = logRealtime(adifToRow(r), 'api', { ...o, noUpload: true });
            if (x && x.id) out.added++; else if (x && x.dup) out.duplicates++; else if (x && x.pending) out.pending = (out.pending || 0) + 1; else out.rejected++;
            if (n && !out.carnets.includes(n)) out.carnets.push(n);
          }
        } finally { for (const v of open.values()) try { v.d.close(); } catch (_) {} }
        linkSave({ ...linkConf(), lastPush: new Date().toISOString(), pushed: (linkConf().pushed || 0) + out.added });
        return send(res, 200, out); }
      if (p === '/api/link/carnets' && req.method === 'GET') return send(res, 200, { carnets: listDbs().filter((x) => x.qsos !== null).map((x) => ({ name: x.name, call: x.call || '', n: x.qsos })), main: c.carnet || dbName, version: VERSION });
      if (p === '/api/link/qso' && req.method === 'GET') {
        const want = String(u.searchParams.get('carnet') || '').trim(); if (want && (!NAME_RE.test(want) || !fs.existsSync(dbFile(want)))) return send(res, 404, { error: `carnet ${want} introuvable dans SWISSLOG Web` });
        if (want) c = { ...c, carnet: want };
        const { d, own } = syncDb(c), after = parseInt(u.searchParams.get('after'), 10), lim = Math.max(1, Math.min(2000, parseInt(u.searchParams.get('limit'), 10) || 500));
        try {
          const max = d.prepare('SELECT IFNULL(MAX(id), 0) m FROM qso').get().m;
          if (!(after >= 0)) { linkSave({ ...linkConf(), lastPull: new Date().toISOString() }); return send(res, 200, { n: 0, upto: max, max, carnet: c.carnet || dbName, version: VERSION }); }
          const rows = d.prepare('SELECT * FROM qso WHERE id > ? ORDER BY id LIMIT ?').all(after, lim), upto = rows.length ? rows[rows.length - 1].id : after;
          let dcall = ''; if (own) { try { const r = d.prepare("SELECT v FROM meta WHERE k='station_call'").get(); dcall = (r && r.v) || ''; } catch (_) {} } // indicatif du carnet relevé (OP0P…)
          const adif = rows.map((q) => rowToAdif({ ...q, station_callsign: String(q.station_callsign || dcall || stationCall()).toUpperCase().trim() })).join(''); // chaque QSO sous l'indicatif qui l'a fait
          if (!want) linkSave({ ...c, lastPull: new Date().toISOString(), pulled: (c.pulled || 0) + rows.length }); else linkSave({ ...linkConf(), lastPull: new Date().toISOString() });
          return send(res, 200, { n: rows.length, upto, max, carnet: c.carnet || dbName, version: VERSION, adif });
        } finally { if (own) d.close(); }
      }
      return send(res, 404, { error: 'inconnu' });
    }
    // Fichier › Synchroniser avec Swisslog (PC)
    if (p === '/api/rotor/net' && req.method === 'POST') { // rotors réseau (rotctld, PstRotator, N1MM Rotor) : adresses locales seulement
      let b = {}; try { b = JSON.parse((await readBody(req, 4000)).toString('utf8') || '{}'); } catch (_) {}
      try { return send(res, 200, await require('./lib/rotnet').rotNet(b)); } catch (e) { return send(res, 400, { error: e.message }); } }
    if (p === '/api/lotw-pcagent' && !/^Bearer /i.test(String(req.headers.authorization || ''))) { if (!WINPC) return send(res, 200, { pc: false });
        if (req.method === 'POST') { const r = await lotwPcAgent('manuel'); return send(res, 200, { pc: true, ...(r || readJson(path.join(DATA, 'lotw-pcagent.json')) || {}) }); }
        return send(res, 200, { pc: true, mirror: !!(mirrorConf().active), ...(readJson(path.join(DATA, 'lotw-pcagent.json')) || {}) }); }
    if (p.startsWith('/api/sync/')) {
      const isBearer = /^Bearer /i.test(String(req.headers.authorization || ''));
      const sw = isBearer ? syncWho(String(req.headers.authorization).slice(7).trim()) : null;
      if (isBearer && !(sw && sw.self)) return send(res, 401, { error: 'Clé de synchronisation invalide' });
      const SC = isBearer ? sw.carnet : dbName, c = syncConfOf(SC), syncConf = () => syncConfOf(SC), syncSave = (x) => syncSaveOf(SC, x); // carnet de la clé (PC) ou carnet ouvert (navigateur)
      if (p === '/api/sync/status' && req.method === 'GET' && !isBearer) { const { hash, ...pub } = c; let pcq = pcConfRead(SC);
        const getq = db.prepare('SELECT call, qso_date, time_on, band FROM qso WHERE id = ?'), missSample = (pcq.missingList || []).slice(0, 30).map((x) => { const r = getq.get(x.id) || {}; return { ...x, call: r.call, date: r.qso_date, time: r.time_on, band: r.band }; });
        return send(res, 200, { ...pub, confirmsWaiting: (pcq.list || []).length, confirmsMissingSample: missSample, hasKey: !!hash, carnet: SC, others: syncCarnets().filter((n) => n !== SC && syncConfOf(n).hash) }); }
      if (p === '/api/sync/key' && req.method === 'POST' && !isBearer) {
        const tok = `${syncPrefix()}.${crypto.randomBytes(24).toString('hex')}`, mx = db.prepare('SELECT IFNULL(MAX(id), 0) m FROM qso').get().m;
        syncSave({ ...c, hash: sha(tok), created: new Date().toISOString(), carnet: dbName, lastPullId: c.lastPullId ? c.lastPullId : mx }); return send(res, 200, { key: tok, carnet: dbName });
      }
      if (p === '/api/sync/key' && req.method === 'DELETE' && !isBearer) { delete c.hash; syncSave(c); return send(res, 200, { ok: true }); }
      if (p === '/api/sync/agent' && req.method === 'POST' && !isBearer) { // paquet du programme pour le PC (config.json rempli)
        const b = JSON.parse((await readBody(req, 20000)).toString('utf8')); if (!c.hash || sha(b.key || '') !== c.hash) return send(res, 400, { error: 'Clé inconnue : créez une nouvelle clé' });
        const dir = path.join(__dirname, 'pc-sync'), rd = (f) => fs.readFileSync(path.join(dir, f));
        const conf = { serveur: baseUrl(req), cle: b.key, baseSwisslog: String(b.mdb || 'C:\\Swisslog5\\ON6DP.mdb').slice(0, 300), dossierImport: String(b.dir || 'C:\\Swisslog5\\A-importer-de-SWISSLOG-Web').slice(0, 300), intervalleMinutes: Math.max(1, Math.min(1440, parseInt(b.every, 10) || 5)), motDePasseBase: '', tqsl: '', tqslMotDePasse: '', ecrireConfirmations: true };
        const lis = '\ufeff' + fs.readFileSync(path.join(dir, 'LISEZMOI.txt'), 'utf8').replace(/\r?\n/g, '\r\n');
        const fold = `SWISSLOG-Web-Sync-${SC}`; // un dossier par carnet : plusieurs synchros (ON6DP, OP0P, ON5VL…) côte à côte sur le même PC
        const zip = zipBuffers([{ name: fold + '/LISEZMOI.txt', data: lis }, { name: fold + '/config.json', data: JSON.stringify(conf, null, 2) },
          ...['SWISSLOG-Web-Sync.ps1', 'Synchroniser-maintenant.cmd', 'Installer-synchro-automatique.cmd', 'Desinstaller-synchro.cmd'].map((f) => ({ name: fold + '/' + f, data: rd(f) }))]);
        return send(res, 200, zip, 'application/zip', { 'Content-Disposition': `attachment; filename="${fold}.zip"` });
      }
      if (p === '/api/sync/lotwpc' && req.method === 'GET' && !isBearer) { const st = lotwPc(); return send(res, 200, { last: st.last || null, fails: st.fails || 0, nextTry: st.nextTry || 0, pending: Object.values(st.pending).reduce((n, v) => n + v.ids.length, 0), sent: st.sent || 0, agent: agentVersion() }); }
      if (p === '/api/sync/lotwpc/reset' && req.method === 'POST' && !isBearer) { const st = lotwPc(); st.fails = 0; st.nextTry = 0; st.pending = {}; lotwPcSave(st); return send(res, 200, { ok: true }); }
      // programme seul (sans config.json : la clé et les réglages du PC sont gardés) pour remplacer une ancienne version
      if (p === '/api/sync/program' && req.method === 'GET' && !isBearer) {
        const dir = path.join(__dirname, 'pc-sync'), rd = (f) => fs.readFileSync(path.join(dir, f)), lis = '\ufeff' + fs.readFileSync(path.join(dir, 'LISEZMOI.txt'), 'utf8').replace(/\r?\n/g, '\r\n');
        const zip = zipBuffers([{ name: 'SWISSLOG-Web-Sync/LISEZMOI.txt', data: lis }, ...['SWISSLOG-Web-Sync.ps1', 'Synchroniser-maintenant.cmd', 'Installer-synchro-automatique.cmd', 'Desinstaller-synchro.cmd'].map((f) => ({ name: 'SWISSLOG-Web-Sync/' + f, data: rd(f) }))]);
        return send(res, 200, zip, 'application/zip', { 'Content-Disposition': 'attachment; filename="SWISSLOG-Web-Sync-programme.zip"' });
      }
      if (!isBearer) return send(res, 403, { error: 'clé requise' });
      // PC -> en ligne : lignes LOGBOOK (+ PQTH, BANDS, MODES, MYQTH) de la base Swisslog, converties comme « BD SWISSLOG »
      // /api/sync/status : mêmes lignes, mais seulement pour reprendre les statuts QSL / LoTW / eQSL / Club Log des QSO déjà en ligne (rien n'est ajouté)
      if ((p === '/api/sync/push' || p === '/api/sync/status') && req.method === 'POST') { const stMode = p === '/api/sync/status';
        const b = JSON.parse((await readBody(req, 100 * 1024 * 1024)).toString('utf8')), carnet = c.carnet && NAME_RE.test(c.carnet) ? c.carnet : dbName;
        const tmp = path.join(DATA, '.sync-' + Date.now().toString(36) + '.sqlite'), t = new DatabaseSync(tmp);
        try {
          const put = (name, rows) => { rows = Array.isArray(rows) ? rows : []; const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((k) => /^[A-Za-z0-9_]{1,60}$/.test(k));
            if (!cols.length) { t.exec(`CREATE TABLE ${name} (${name === 'LOGBOOK' ? 'L_CALL, L_QSONR, L_DATE, L_TIME' : name === 'PQTH' ? 'P_QTHID' : name === 'BANDS' ? 'BANDID, BAND' : name === 'MODES' ? 'MODEID, MODE' : 'MY_QTHID'})`); return; }
            t.exec(`CREATE TABLE ${name} (${cols.map((x) => `"${x}"`).join(', ')})`); const ins = t.prepare(`INSERT INTO ${name} VALUES (${cols.map(() => '?').join(', ')})`);
            t.exec('BEGIN'); for (const r of rows) ins.run(...cols.map((x) => { const val = r[x]; return val === undefined || val === null ? null : typeof val === 'object' ? JSON.stringify(val) : val; })); t.exec('COMMIT'); };
          // statuts : les 5 derniers QSO reçus, champs LoTW / eQSL bruts (affichés dans Fichier › Synchroniser avec Swisslog, pour vérifier)
          const sample = stMode && Array.isArray(b.logbook) ? [...b.logbook].sort((x, y) => (+y.L_QSONR || 0) - (+x.L_QSONR || 0)).slice(0, 5).map((r) => Object.fromEntries(Object.entries(r).filter(([k, v]) => /^(L_QSONR|L_CALL|L_DATE)$|lotw|eqsl/i.test(k) && v !== null && v !== '').map(([k, v]) => [k, String(v).slice(0, 40)]))) : null;
          put('LOGBOOK', b.logbook); put('PQTH', b.pqth); put('BANDS', b.bands); put('MODES', b.modes); put('MYQTH', b.myqth); t.close();
          // QSO déjà présent : si Swisslog a un mode plus précis (PSK → PSK63…), il est repris dans le QSO en ligne (après l'import)
          const modeFix = []; const finer = (a, b) => !!b && b !== a && (!a || b.toUpperCase().startsWith(String(a).toUpperCase()));
          const stFix = [];
          const r = importSwisslog({ src: tmp, ctry: fs.existsSync(CTRYDB) ? CTRYDB : null, data: DATA, carnet, mode: 'add', skipDup: true, looseDup: true, markExtra: { app_on6dplog_src: 'pc' }, noInsert: stMode,
            onMatch: (m, q) => { if (finer(m.mode, q.mode)) modeFix.push([q.mode, m.id]); if (stMode) stFix.push([m.id, q]); } });
          if (stMode) { const { d, own } = syncDb(c); let updated = 0;
            try { updated = applyPcStatus(d, stFix); if (modeFix.length) { const up = d.prepare('UPDATE qso SET mode = ? WHERE id = ?'); d.exec('BEGIN'); for (const [m, id] of modeFix) up.run(m, id); d.exec('COMMIT'); } } finally { if (own) d.close(); }
            syncSave({ ...syncConf(), lastStatus: new Date().toISOString(), statusUpdated: (c.statusUpdated || 0) + updated, statusSample: sample, statusLast: { compared: stFix.length, updated, unknown: r.skipped - stFix.length } });
            if (updated && carnet === dbName) sse('qslsync', { kind: 'pcstatus', done: true, marked: updated });
            return send(res, 200, { compared: stFix.length, updated, unknown: r.skipped - stFix.length }); }
          if (modeFix.length) { const { d, own } = syncDb(c); try { const up = d.prepare('UPDATE qso SET mode = ? WHERE id = ?'); d.exec('BEGIN'); for (const [m, id] of modeFix) up.run(m, id); d.exec('COMMIT'); } finally { if (own) d.close(); } }
          syncSave({ ...syncConf(), lastPush: new Date().toISOString(), pushed: (c.pushed || 0) + r.n });
          if (r.n && carnet === dbName) sse('udplog', { call: `${r.n} QSO venus de Swisslog (PC)`, src: 'pc' });
          return send(res, 200, { added: r.n, skipped: r.skipped, bad: r.bad, modes: modeFix.length });
        } catch (e) { try { t.close(); } catch (_) {} return send(res, 400, { error: e.message }); } finally { fs.rm(tmp, { force: true }, () => {}); }
      }
      // en ligne -> PC : QSO faits dans le log en ligne depuis la dernière synchronisation (ADIF), confirmés ensuite par /ack
      if (p === '/api/sync/pull' && req.method === 'GET') {
        const { d, own } = syncDb(c);
        try { const rows = d.prepare(`SELECT * FROM qso WHERE id > ? AND (extra IS NULL OR extra NOT LIKE ?) ORDER BY id LIMIT 5000`).all(c.lastPullId || 0, PC_MARK);
          const upto = rows.length ? rows[rows.length - 1].id : (c.lastPullId || 0);
          const adif = rows.length ? `SWISSLOG Web ${VERSION} — synchronisation\n<ADIF_VER:5>3.1.4 <PROGRAMID:12>SWISSLOG Web <EOH>\n` + rows.map((q) => rowToAdif(q, { swl: true, swl5: true })).join('') : ''; // tous les champs, au format de Swisslog 5
          syncSave({ ...syncConf(), lastPull: new Date().toISOString() });
          return send(res, 200, { n: rows.length, upto, adif, agent: agentVersion() }); } finally { if (own) d.close(); }
      }
      // en ligne -> PC : confirmations LoTW / eQSL reçues par ce log, à cocher aussi dans la base Swisslog (le programme du PC les écrit, puis accuse réception)
      // la 1re fois : les confirmations des 60 derniers jours (le programme ne coche que celles qui ne le sont pas encore sur le PC)
      if (p === '/api/sync/confirms' && req.method === 'GET') {
        const f = pcConfFile(SC); let q = pcConfRead(SC);
        const { d, own } = syncDb(c);
        try {
          if (!q.seeded || q.v !== 14) { if (q.seeded) q.list = [...(q.list || []), ...(q.missingList || []).map(({ id, kind }) => ({ id, kind }))]; q.missingList = [];
            const since = new Date(Date.now() - 60 * 86400e3).toISOString().slice(0, 10), l = Array.isArray(q.list) ? q.list : [], have = new Set(l.map((x) => x.kind + x.id));
            for (const [k, col, dt] of [['lotw', 'lotw_rcvd', 'lotw_qslrdate'], ['eqsl', 'eqsl_rcvd', 'eqsl_qslrdate']])
              for (const r of d.prepare(`SELECT id FROM qso WHERE ${col} = 'Y' AND json_extract(extra, '$.${dt}') >= ?`).all(since)) if (!have.has(k + r.id)) l.push({ id: r.id, kind: k });
            q = { list: l, seeded: new Date().toISOString(), v: 14, missingList: [] }; fs.writeFileSync(f, JSON.stringify(q)); }
          const get = d.prepare('SELECT id, call, qso_date, time_on, band, mode, station_callsign, extra FROM qso WHERE id = ?'), list = [];
          q.list = (q.list || []).sort((a, b) => b.id - a.id); // les plus récents d'abord
          for (const x of q.list.slice(0, 200)) { const r = get.get(x.id); if (!r) { list.push({ id: x.id, kind: x.kind, gone: true }); continue; }
            let e = {}; try { e = JSON.parse(r.extra || '{}'); } catch (_) {}
            list.push({ id: r.id, kind: x.kind, call: r.call, date: String(r.qso_date || '').slice(0, 10), time: String(r.time_on || '').replace(/:/g, '').padEnd(6, '0').slice(0, 6), band: String(r.band || '').toLowerCase(), mode: r.mode || '',
              qslrdate: (() => { const v = String((x.kind === 'eqsl' ? e.eqsl_qslrdate : e.lotw_qslrdate) || '').replace(/\D/g, ''); return v.length >= 8 ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}` : new Date().toISOString().slice(0, 10); })() }); } // date toujours AAAA-MM-JJ (elle est parfois gardée en AAAAMMJJ)
          return send(res, 200, { list, waiting: (q.list || []).length });
        } finally { if (own) d.close(); }
      }
      if (p === '/api/sync/confirms/ack' && req.method === 'POST') {
        const b = JSON.parse((await readBody(req, 200000)).toString('utf8')), f = pcConfFile(SC); let q = pcConfRead(SC);
        const miss = (Array.isArray(b.missing) ? b.missing : []).filter((x) => x && x.id).map((x) => ({ id: +x.id, kind: String(x.kind), why: String(x.why || '').slice(0, 400) }));
        const done = new Set([...(Array.isArray(b.done) ? b.done : []), ...miss].map((x) => x.kind + x.id)); q.list = (q.list || []).filter((x) => !done.has(x.kind + x.id));
        q.missingList = [...(q.missingList || []).filter((x) => !done.has(x.kind + x.id)), ...miss].slice(-5000); fs.writeFileSync(f, JSON.stringify(q));
        const nm = Array.isArray(b.missing) ? b.missing.length : +b.missing || 0;
        syncSave({ ...syncConf(), lastConfirms: new Date().toISOString(), confirmsSet: (c.confirmsSet || 0) + (+b.set || 0), confirmsLast: { set: +b.set || 0, already: +b.already || 0, missing: nm }, confirmsMissing: q.missingList.length });
        return send(res, 200, { ok: true, waiting: q.list.length });
      }
      if (p === '/api/sync/ack' && req.method === 'POST') {
        const b = JSON.parse((await readBody(req, 10000)).toString('utf8')), up = +b.upto || 0, cur = syncConf();
        if (up > (cur.lastPullId || 0)) { const { d, own } = syncDb(cur); try { const n = d.prepare('SELECT COUNT(*) n FROM qso WHERE id > ? AND id <= ? AND (extra IS NULL OR extra NOT LIKE ?)').get(cur.lastPullId || 0, up, PC_MARK).n; syncSave({ ...cur, lastPullId: up, pulled: (cur.pulled || 0) + n }); } finally { if (own) d.close(); } }
        return send(res, 200, { ok: true });
      }
      // LoTW : QSO à signer et envoyer avec TQSL du PC, puis accusé (QSO marqués « LOTW envoyé »)
      if (p === '/api/sync/lotw' && req.method === 'GET') return send(res, 200, lotwPcFiles(c));
      if (p === '/api/sync/lotw/ack' && req.method === 'POST') return send(res, 200, lotwPcAck(c, JSON.parse((await readBody(req, 10000)).toString('utf8'))));
      // mise à jour automatique du programme du PC
      if (p === '/api/sync/agentfile' && req.method === 'GET') return send(res, 200, fs.readFileSync(path.join(__dirname, 'pc-sync', 'SWISSLOG-Web-Sync.ps1'), 'utf8').replace(/^\ufeff/, ''), 'text/plain; charset=utf-8');
      return send(res, 404, { error: 'inconnu' });
    }
    // Options › Comptes des utilisateurs (inscriptions) : propriétaire seulement
    if (p.startsWith('/api/users')) {
      if (!tenants || !auth.enabled) return send(res, 403, { error: 'Gestion des comptes indisponible ici' });
      const co = req._coadmin || null; // null = propriétaire (ON6DP)
      if (p === '/api/users' && req.method === 'GET') return send(res, 200, { users: tenants.list(), conf: tenants.publicConf(), smtp: smtpOk() });
      if (p === '/api/users/conf' && req.method === 'PUT') { const b = JSON.parse((await readBody(req)).toString('utf8')); delete b.admins; tenants.setConf(b); return send(res, 200, { conf: tenants.publicConf(), smtp: smtpOk() }); }
      if (p === '/api/users/testmail' && req.method === 'POST') { const b = JSON.parse((await readBody(req)).toString('utf8')), to = String(b.to || tenants.conf().adminEmail || '').trim();
        // essai : l'e-mail de bienvenue tel que le reçoit un nouvel inscrit (langue de l'interface), pour le relire
        const wm = welcomeMail(String(b.lang || 'fr'), { name: 'ON6DP', call: 'ON6DP', base: baseUrl(req) });
        try { const r = await mailTo(to, '[Essai] ' + wm.subject, `Ceci est un e-mail d’essai envoyé par SWISSLOG Web le ${new Date().toLocaleString('fr-BE', { timeZone: 'Europe/Brussels' })}, avec le texte de bienvenue reçu par chaque nouvel inscrit (dans sa langue).\n\n----------------------------------------\n\n` + wm.text); return send(res, 200, { ok: true, to, reply: r }); }
        catch (e) { return send(res, 502, { error: e.message }); } }
      // compte créé par l'administrateur : actif tout de suite, e-mail de bienvenue si demandé
      if (p === '/api/users/add' && req.method === 'POST') { const b = JSON.parse((await readBody(req, 10000)).toString('utf8') || '{}');
        let nu; try { nu = tenants.register({ call: b.call, name: b.name, email: b.email, grid: b.grid, password: b.password, lang: b.lang }, { reserved: [...auth.users().keys()], emailPossible: false }); } catch (e) { return send(res, 400, { error: e.message }); }
        tenants.setStatus(nu.call, 'active'); let mailed = false;
        if (b.welcome && smtpOk()) mailed = await sendWelcome(nu, req, true);
        return send(res, 200, { users: tenants.list(), call: nu.call, mailed }); }
      if (p === '/api/users/action' && req.method === 'POST') {
        const b = JSON.parse((await readBody(req)).toString('utf8')), call = String(b.call || '').toUpperCase(), uu = tenants.get(call); if (!uu) return send(res, 404, { error: 'compte inconnu' });
        const act = String(b.action || '');
        if ((act === 'admin' || act === 'unadmin') && co) return send(res, 403, { error: 'Seul le propriétaire du site peut nommer les co-administrateurs' });
        if (co && (call === co || tenants.conf().admins.includes(call))) return send(res, 403, { error: 'Un co-administrateur ne peut pas modifier son propre compte ni celui d’un autre administrateur' });
        if (act === 'admin' || act === 'unadmin') { if (act === 'admin' && uu.status !== 'active') return send(res, 400, { error: 'Le compte doit d’abord être actif' }); tenants.setAdmin(call, act === 'admin'); return send(res, 200, { users: tenants.list() }); }
        if (act === 'approve' || act === 'enable') { const was = uu.status; tenants.setStatus(call, 'active');
          if (was !== 'active' && smtpOk()) sendWelcome(uu, req); }
        else if (act === 'refuse') { tenants.setStatus(call, 'refused'); auth.dropUser(call); }
        else if (act === 'disable') { tenants.setStatus(call, 'disabled'); auth.dropUser(call); }
        else if (act === 'delete' || act === 'deleteData') { tenants.remove(call, act === 'deleteData'); auth.dropUser(call); }
        else if (act === 'password') { try { tenants.setPassword(call, b.password); } catch (e) { return send(res, 400, { error: e.message }); } auth.dropUser(call); }
        else return send(res, 400, { error: 'action inconnue' });
        return send(res, 200, { users: tenants.list() });
      }
      return send(res, 404, { error: 'inconnu' });
    }
    // page restée sur un autre carnet (ex. OP0P ouvert depuis un autre appareil ou onglet) : on n'écrit rien dans le mauvais carnet
    if (!dbName && req.method !== 'GET' && /^\/api\/(qso|import|onlinelogs|qslsync|config|station|groups|clublog|lotw|eqsl|upload|reseq|statreps|stats|backup|restore|replace|delete|bulk)/.test(p)) return send(res, 409, { error: 'Aucun carnet ouvert : Fichier › Ouvre la base de données', code: 'nodb' });
    { const want = String(req.headers['x-swl-db'] || ''); if (want && req.method !== 'GET' && want !== dbName && !/^\/api\/(dbs\/|login|logout|reconnect)/.test(p)) return send(res, 409, { error: `Le carnet ouvert est maintenant ${dbName} (ouvert depuis un autre appareil ou onglet) : rien n’a été enregistré.`, code: 'carnet', carnet: dbName }); }
    if (p === '/api/qso' && req.method === 'GET') return send(res, 200, listQso(u));
    if (p === '/api/distinct' && req.method === 'GET') {
      // toutes les colonnes du carnet (et les cases « envoyé » des carnets en ligne) ont leur liste de valeurs
      const prm = paramsObj(u), fld = String(prm.field || ''); if (!DISTINCT_FIELDS.has(fld) && !FIELDS.includes(fld) && !SORT_X[fld]) return send(res, 400, { error: 'champ inconnu' });
      const q = String(prm.q || '').trim(); delete prm[fld]; delete prm.field; delete prm.q;
      const { w, args } = buildWhere(prm), base = SORT_X[fld] || fld; const cond = [w ? w.slice(6) : '', `IFNULL(${base}, '') <> ''`];
      // Heure : une ligne par heure (17 → 17:00–17:59) ; Frequ : recherche sur le texte de la valeur en kHz
      const ex = fld === 'time_on' ? "SUBSTR(REPLACE(time_on, ':', ''), 1, 2)" : base, lk = fld === 'time_on' ? "REPLACE(time_on, ':', '')" : `CAST(${base} AS TEXT)`;
      if (q) { cond.push(`${lk} LIKE :dq`); args.dq = (fld === 'call' ? q.toUpperCase() : fld === 'time_on' ? q.replace(/\D/g, '') : fld === 'freq' ? q.replace(/,/g, '.') : q).replace(/\*/g, '%') + '%'; }
      const lim = Math.min(1000, +(prm.limit || 400));
      const rows = db.prepare(`SELECT ${ex} v, COUNT(*) n FROM qso WHERE ${cond.filter(Boolean).join(' AND ')} GROUP BY ${ex} ORDER BY ${ex} ${fld === 'qso_date' ? 'DESC' : 'ASC'} LIMIT ${lim}`).all(args);
      return send(res, 200, { rows });
    }
    // Outils › Enregistre les cartes QSL : QSL reçue / envoyée (+ dates), Action QSL, N° de carte et champs du QSO pour un ou plusieurs QSO
    if (p === '/api/qslrec' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req)).toString('utf8')), ids = (Array.isArray(b.ids) ? b.ids : []).map(Number).filter(Boolean).slice(0, 5000);
      if (!ids.length) return send(res, 400, { error: 'aucun QSO choisi' });
      const today = new Date().toISOString().slice(0, 10), FL = ['name', 'qth', 'iota', 'qsl_via', 'rst_sent', 'rst_rcvd'], XK = ['state', 'cnty', 'my_qth', 'app_swisslog_qsl_action', 'app_swisslog_qsl_cardnr'];
      const get = db.prepare('SELECT id, qsl_sent, qsl_rcvd, extra FROM qso WHERE id=?');
      let n = 0;
      db.exec('BEGIN');
      try {
        for (const id of ids) {
          const q = get.get(id); if (!q) continue; const set = {};
          let x = {}; try { x = JSON.parse(q.extra || '{}') || {}; } catch (_) {} let xc = false;
          if (b.rcvd) { set.qsl_rcvd = 'Y'; x.qslrdate = b.rcvdDate || (b.keepDate && x.qslrdate) || today; xc = true; }
          if (b.sent && (q.qsl_sent !== 'Y' || b.sentForce)) { set.qsl_sent = 'Y'; x.qslsdate = b.sentDate || today; xc = true; }
          if (b.unrcvd) { set.qsl_rcvd = 'N'; delete x.qslrdate; xc = true; } if (b.unsent) { set.qsl_sent = 'N'; delete x.qslsdate; xc = true; }
          const f = id === +b.main ? (b.fields || {}) : {}; for (const k of FL) if (f[k] !== undefined) set[k] = String(f[k]).trim() || null;
          const xs = { ...(b.extraAll || {}), ...(id === +b.main ? b.extra || {} : {}) };
          for (const k of XK) if (xs[k] !== undefined) { const val = String(xs[k]).trim(); if (val) x[k] = val; else delete x[k]; xc = true; }
          if (xc) set.extra = JSON.stringify(x);
          const ks = Object.keys(set); if (!ks.length) continue;
          db.prepare(`UPDATE qso SET ${ks.map((k) => `${k}=:${k}`).join(',')} WHERE id=:id`).run({ ...set, id }); n++;
        }
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      return send(res, 200, { n });
    }
    // Assistance › Imprime les Cartes QSL : sélection des QSO (dates, QSL reçue/envoyée, LoTW, eQSL, Mon QTH, Action QSL, modes, bandes)
    // Aide impression QSL, page 2 : groupe interne « QSL Print intern » (-3, comme Swisslog) = QSO choisis en page 1 ; -4 = QSO sélectionnés à droite
    if (p === '/api/qslprint/clear' && req.method === 'POST') { db.prepare('DELETE FROM qso_grp_qso WHERE grp IN (-3, -4)').run(); return send(res, 200, { ok: true }); }
    if (p === '/api/qslprint/group' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req)).toString('utf8')), gid = b.ids ? -4 : -3, nm = gid === -3 ? 'QSL Print intern' : 'QSL Print intern (sélection)';
      let W = '', a = {}; if (!b.ids) ({ W, a } = qslprintWhere(b));
      db.exec('BEGIN');
      try { db.prepare('DELETE FROM qso_grp_qso WHERE grp = ?').run(gid); db.prepare('INSERT OR REPLACE INTO qso_grp (id, name, description, created) VALUES (?, ?, ?, ?)').run(gid, nm, 'interne', new Date().toISOString().slice(0, 10));
        if (b.ids) { const ins = db.prepare('INSERT OR IGNORE INTO qso_grp_qso (grp, qso) VALUES (?, ?)'); for (const x of (Array.isArray(b.ids) ? b.ids : []).slice(0, 100000)) ins.run(gid, +x); }
        else db.prepare(`INSERT OR IGNORE INTO qso_grp_qso (grp, qso) SELECT ${gid}, id FROM qso ${W}`).run(a);
        db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
      return send(res, 200, { grp: gid, n: db.prepare('SELECT COUNT(*) n FROM qso_grp_qso WHERE grp = ?').get(gid).n });
    }
    if (p === '/api/qslprint/select' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req)).toString('utf8')), w = [], a = {}, X = (k) => `IFNULL(json_extract(CASE WHEN json_valid(extra) THEN extra END, '$.${k}'), '')`;
      const d = (x) => String(x || '').replace(/[^\d-]/g, '').slice(0, 10);
      if (d(b.from)) { w.push('qso_date >= :df'); a.df = d(b.from); } if (d(b.to)) { w.push('qso_date <= :dt'); a.dt = d(b.to); }
      for (const [k, col] of [['qslr', 'qsl_rcvd'], ['qsls', 'qsl_sent'], ['lotwr', 'lotw_rcvd'], ['eqslr', 'eqsl_rcvd']]) { const o = b[k] || {}; if (o.oui && !o.non) w.push(`${col} = 'Y'`); else if (o.non && !o.oui) w.push(`IFNULL(${col}, '') <> 'Y'`); }
      const inList = (expr, arr, pre) => { if (!Array.isArray(arr) || !arr.length) return; w.push(`${expr} IN (${arr.slice(0, 500).map((v, i) => { a[pre + i] = String(v); return ':' + pre + i; }).join(',')})`); };
      if (Array.isArray(b.myqth) && b.myqth.length) { const l = b.myqth.map(String); if (b.myqthDef && l.includes(b.myqthDef)) l.push(''); inList(X('my_qth'), l, 'mq'); }
      inList(X('app_swisslog_qsl_action'), b.action, 'ac'); inList("IFNULL(mode, '')", b.modes, 'mo'); inList("IFNULL(band, '')", b.bands, 'ba');
      const W = w.length ? 'WHERE ' + w.join(' AND ') : '';
      const n = db.prepare(`SELECT COUNT(*) n FROM qso ${W}`).get(a).n;
      const rows = db.prepare(`SELECT id, call, qso_date, time_on, band, mode, freq, rst_sent, rst_rcvd, name, qsl_via, qsl_sent, qsl_rcvd, lotw_rcvd, eqsl_rcvd, prop_mode, sat_name, ${X('app_swisslog_qsl_action')} action, ${X('my_qth')} my_qth FROM qso ${W} ORDER BY call, qso_date, time_on LIMIT 5000`).all(a);
      return send(res, 200, { n, rows });
    }
    if (p === '/api/qso' && req.method === 'POST') {
      const q = enrich(JSON.parse((await readBody(req)).toString('utf8')));
      if (!q.call || !q.qso_date) return send(res, 400, { error: 'Indicatif et date obligatoires' });
      q.call = q.call.toUpperCase();
      memberFill(q); qslDefaultFill(q);
      const r = insertStmt.run(bindRow(q)); onlineUpload(Number(r.lastInsertRowid));
      mirrorKick('qso'); return send(res, 200, { id: Number(r.lastInsertRowid) });
    }
    // Fonctions › Supprime › Déplacer les QSO sélectionnés vers un autre carnet (ex. QSO d'ON6DP arrivés dans OP0P) : copiés dans le carnet choisi
    // (sauf s'ils y sont déjà : même indicatif, date et bande à 2 minutes près), puis retirés de celui-ci
    if (p === '/api/qso/move' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req, 200000)).toString('utf8') || '{}'), ids = (Array.isArray(b.ids) ? b.ids : []).map(Number).filter((n) => n > 0).slice(0, 5000);
      if (!NAME_RE.test(b.to || '') || !fs.existsSync(dbFile(b.to))) return send(res, 404, { error: 'Carnet introuvable' });
      if (b.to === dbName) return send(res, 400, { error: 'C’est déjà le carnet ouvert' });
      if (!ids.length) return send(res, 400, { error: 'Aucun QSO sélectionné' });
      const T = new DatabaseSync(dbFile(b.to)); let moved = 0, dups = 0;
      try { T.exec('PRAGMA busy_timeout = 10000'); T.exec(SCHEMA);
        const s = (x) => { x = String(x || '').replace(/:/g, '').padEnd(6, '0'); return +x.slice(0, 2) * 3600 + +x.slice(2, 4) * 60 + +x.slice(4, 6); };
        const C = T.prepare('PRAGMA table_info(qso)').all().map((c) => c.name).filter((c) => c !== 'id'); const Q = (c) => '"' + c.replace(/"/g, '') + '"';
        const ins = T.prepare(`INSERT INTO qso (${C.map(Q).join(',')}) VALUES (${C.map(() => '?').join(',')})`), dupQ = T.prepare("SELECT time_on, mode, extra, iota FROM qso WHERE call=? AND qso_date=? AND IFNULL(band,'')=?");
        const get = db.prepare('SELECT * FROM qso WHERE id=?'), del = db.prepare('DELETE FROM qso WHERE id=?');
        T.exec('BEGIN'); db.exec('BEGIN');
        try { for (const id of ids) { const q = get.get(id); if (!q) continue;
            const isDup = dupQ.all(q.call, q.qso_date, q.band || '').some((r) => Math.abs(s(r.time_on) - s(q.time_on)) <= 120 && sameMode(r.mode, q.mode) && sameRefs(r, q));
            // dans le nouveau carnet, c'est un nouveau QSO fait ici : sans les marques de la synchronisation (sinon il ne repartirait pas vers le log en ligne / les autres PC)
            if (!isDup) { const x = pX(q.extra); for (const k of ['app_swl_src', 'app_swl_from', 'app_swl_uid', 'app_swl_mod']) delete x[k]; q.extra = Object.keys(x).length ? JSON.stringify(x) : null; }
            if (isDup) dups++; else { ins.run(...C.map((c) => (q[c] === undefined ? null : q[c]))); moved++; }
            del.run(id); }
          T.exec('COMMIT'); db.exec('COMMIT');
        } catch (e) { try { T.exec('ROLLBACK'); } catch (_) {} try { db.exec('ROLLBACK'); } catch (_) {} throw e; }
      } finally { T.close(); }
      mirrorKick('qso'); return send(res, 200, { moved, dups, to: b.to });
    }
    let m = p.match(/^\/api\/qso\/(\d+)$/);
    if (m && req.method === 'GET') return send(res, 200, db.prepare('SELECT * FROM qso WHERE id=?').get(+m[1]) || {});
    if (m && req.method === 'PUT') {
      const q = JSON.parse((await readBody(req)).toString('utf8'));
      // Sauve : numéros de membre des clubs ajoutés s'ils manquent (listes de membres chargées)
      if ('extra' in q || 'call' in q) { const cur = db.prepare('SELECT call, extra, dxcc FROM qso WHERE id = ?').get(+m[1]); if (cur) { const ex0 = 'extra' in q ? q.extra : cur.extra, t = memberFill({ call: q.call || cur.call, extra: ex0 }); if (t.extra !== ex0) q.extra = t.extra;
        try { const fx = frRegionFill({ call: q.call || cur.call, dxcc: 'dxcc' in q ? q.dxcc : cur.dxcc, extra: 'extra' in q ? q.extra : cur.extra }); if (fx !== undefined) q.extra = fx; } catch (_) {} } } // Swisslog 7 : région française d'après le n° DDFM
      const set = FIELDS.filter((f) => f in q);
      if (!set.length) return send(res, 400, { error: 'rien à modifier' });
      const o = { id: +m[1] }; for (const f of set) o[f] = q[f] === '' ? null : q[f];
      db.prepare(`UPDATE qso SET ${set.map((f) => `${f}=:${f}`).join(',')} WHERE id=:id`).run(o);
      mirrorKick('qso'); return send(res, 200, { ok: true });
    }
    if (m && req.method === 'DELETE') { db.prepare('DELETE FROM qso WHERE id=?').run(+m[1]); mirrorKick('qso'); return send(res, 200, { ok: true }); }

    if (p === '/api/lookup' && req.method === 'GET') {
      const call = (u.searchParams.get('call') || '').toUpperCase();
      const grid = u.searchParams.get('grid');
      const e = lookupCty(call);
      // régions du DXCC (table des pays de Swisslog) pour la liste du champ Région, et la région probable d'après l'indicatif
      let regions = [], region = null; try { if (swlctry.ok) { const sw = swlctry.lookup(call, u.searchParams.get('date') || ''); if (sw && sw.code) { regions = swlctry.regionsOf(sw.code); region = sw.region || null; } } } catch (_) {}
      const prev = db.prepare('SELECT id,qso_date,time_on,band,freq,mode,rst_sent,rst_rcvd,name,qth,gridsquare,qsl_rcvd,lotw_rcvd,eqsl_rcvd,json_extract(CASE WHEN json_valid(extra) THEN extra END, \'$.qth_name\') qth_name FROM qso WHERE call=? ORDER BY qso_date DESC, time_on DESC LIMIT 50').all(call);
      const last = prev.find((x) => x.name || x.qth || x.gridsquare) || {};
      // Information QSL pour l'indicatif : par bande et mode, QSL envoyée (S) / reçue (R) / électronique (L)
      const qslInfo = db.prepare("SELECT band, mode, MAX(qsl_sent = 'Y') s, MAX(qsl_rcvd = 'Y') r, MAX(lotw_rcvd = 'Y') l, MAX(eqsl_rcvd = 'Y') e FROM qso WHERE call = ? GROUP BY band, mode").all(call);
      let geo = null;
      const pos = gridToLatLon(grid || last.gridsquare) || (e ? { lat: e.lat, lon: e.lon } : null);
      const HOME = home();
      if (pos && HOME) geo = { ...distAz(HOME, pos), lat: +pos.lat.toFixed(3), lon: +pos.lon.toFixed(3) };
      let worked = null;
      if (e) {
        const w = db.prepare('SELECT band, mode, COUNT(*) n FROM qso WHERE country=? GROUP BY band, mode').all(e.country);
        worked = { qsos: w.reduce((a, b) => a + b.n, 0), bands: [...new Set(w.map((x) => x.band))], modes: [...new Set(w.map((x) => x.mode))] };
      }
      return send(res, 200, { call, entity: e, geo, qslInfo, regions, region, prev, last: { name: last.name, qth: last.qth, gridsquare: last.gridsquare }, worked });
    }

    if (p === '/api/import-rows' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req, 200 * 1024 * 1024)).toString('utf8'));
      const sid = String(b.session || ''); if (!/^[\w-]{4,40}$/.test(sid)) return send(res, 400, { error: 'session invalide' });
      let ses = rowSessions.get(sid);
      if (!ses) {
        ses = { have: new Map(), seen: new Map(), added: 0, dup: 0, bad: 0, multi: 0, errors: [], carnet: dbName, t: Date.now() };
        if (b.skipDup !== false) for (const r of db.prepare(`SELECT call, qso_date, ${T6Q} t, IFNULL(band,'') b, IFNULL(mode,'') m, COUNT(*) n FROM qso GROUP BY 1,2,3,4,5`).iterate())
          ses.have.set([r.call, r.qso_date, r.t || '', r.b, r.m].join('|'), r.n);
        rowSessions.set(sid, ses);
        for (const [k, v] of rowSessions) if (Date.now() - v.t > 3600e3) rowSessions.delete(k);
      }
      if (ses.carnet !== dbName) return send(res, 409, { error: 'Le carnet ouvert a changé pendant l’import' });
      db.exec('BEGIN');
      try {
        for (const [i, r] of (b.rows || []).entries()) {
          const q = normRow(r);
          if (!q.call || !q.qso_date || !/^\d{4}-\d{2}-\d{2}$/.test(q.qso_date)) { ses.bad++; if (ses.errors.length < 2000) ses.errors.push({ line: (b.offset || 0) + i + 1, call: q.call || '', date: q.qso_date || '', reason: !q.call ? 'sans indicatif' : 'date illisible' }); continue; }
          if (b.skipDup !== false) {
            const t6 = q.time_on ? (q.time_on.length === 5 ? q.time_on + ':00' : q.time_on) : '';
            const key = [q.call, q.qso_date, t6, q.band || '', q.mode || ''].join('|');
            const k = (ses.seen.get(key) || 0) + 1; ses.seen.set(key, k); if (k > 1) ses.multi++;
            if ((ses.have.get(key) || 0) >= k) { ses.dup++; continue; }
          }
          insertStmt.run(bindRow(enrich(q))); ses.added++;
        }
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      const out = { added: ses.added, dup: ses.dup, bad: ses.bad, multi: ses.multi, errors: b.final ? ses.errors : undefined };
      if (b.final) rowSessions.delete(sid);
      return send(res, 200, out);
    }
    // ---------- tables d'une base Access quelconque (Importe fichiers Access/DBase/Paradox)
    if (p === '/api/mdb/open' && req.method === 'POST') {
      if (!mdbAvailable()) return send(res, 400, { error: MDB_MSG });
      const token = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      const dir = path.join(DATA, '.mdb-' + token); fs.mkdirSync(dir, { recursive: true });
      const f = path.join(dir, 'source.mdb');
      try { await saveBody(req, f); } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); return send(res, 400, { error: e.message }); }
      if (fileKind(f) !== 'mdb') { fs.rmSync(dir, { recursive: true, force: true }); return send(res, 400, { error: "Ce fichier n'est pas une base Access (.mdb)" }); }
      setTimeout(() => fs.rm(dir, { recursive: true, force: true }, () => {}), 3600e3);
      const { spawnSync } = require('node:child_process');
      const tl = spawnSync('mdb-tables', ['-1', f], { encoding: 'utf8' });
      const tables = tl.stdout.split('\n').map((x) => x.trim()).filter(Boolean);
      return send(res, 200, { token, tables });
    }
    if (p === '/api/mdb/table' && req.method === 'GET') {
      const token = u.searchParams.get('token') || '', name = u.searchParams.get('name') || '';
      if (!/^[a-z0-9]{6,30}$/.test(token)) return send(res, 400, { error: 'jeton invalide' });
      const f = path.join(DATA, '.mdb-' + token, 'source.mdb');
      if (!fs.existsSync(f)) return send(res, 404, { error: 'base expirée : choisissez à nouveau le fichier' });
      const { spawnSync } = require('node:child_process');
      // dates au format AAAA-MM-JJ ; repli sans -T pour les versions de mdbtools qui ne le connaissent pas
      let r = spawnSync('mdb-export', ['-b', 'strip', '-D', '%Y-%m-%d %H:%M:%S', '-T', '%Y-%m-%d %H:%M:%S', f, name], { maxBuffer: 1024 ** 3 });
      if (r.status !== 0) r = spawnSync('mdb-export', ['-b', 'strip', '-D', '%Y-%m-%d %H:%M:%S', f, name], { maxBuffer: 1024 ** 3 });
      if (r.status !== 0) return send(res, 400, { error: 'lecture de la table impossible : ' + String(r.stderr || '').trim().split('\n').pop() });
      return send(res, 200, r.stdout, 'text/csv; charset=utf-8');
    }
    if (p === '/api/import-adif' && req.method === 'POST') {
      const txt = (await readBody(req)).toString('latin1');
      const recs = parseAdif(txt);
      // contrôle des doublons « par exemplaire » : un QSO présent N fois dans le fichier (activations de plusieurs
      // références à la même heure, par exemple) est gardé N fois ; seuls les exemplaires déjà dans le carnet sont sautés
      const skipDup = u.searchParams.get('dup') !== 'keep';
      const T6 = "(CASE WHEN length(time_on)=5 THEN time_on||':00' ELSE time_on END)";
      const have = new Map();
      if (skipDup) for (const r of db.prepare(`SELECT call, qso_date, ${T6} t, IFNULL(band,'') b, IFNULL(mode,'') m, COUNT(*) n FROM qso GROUP BY 1,2,3,4,5`).iterate())
        have.set([r.call, r.qso_date, r.t || '', r.b, r.m].join('|'), r.n);
      const seen = new Map();
      let nAdded = 0, nDup = 0, nBad = 0, nMulti = 0;
      // ordre chronologique : le QSO le plus ancien reçoit le plus petit numéro, quel que soit l'ordre du fichier
      const T = (q) => `${q.qso_date || ''} ${q.time_on ? (q.time_on.length === 5 ? q.time_on + ':00' : q.time_on) : ''}`;
      const mapped = {}; const rows = recs.map((r) => adifToRow(r, mapped)).map((q, i) => ({ q, i, k: T(q) })).sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : a.i - b.i)).map((x) => x.q);
      db.exec('BEGIN');
      try {
        for (const q of rows) {
          if (!q.call || !q.qso_date) { nBad++; continue; }
          if (skipDup) {
            const t6 = q.time_on ? (q.time_on.length === 5 ? q.time_on + ':00' : q.time_on) : '';
            const key = [q.call, q.qso_date, t6, q.band || '', q.mode || ''].join('|');
            const k = (seen.get(key) || 0) + 1; seen.set(key, k);
            if (k > 1) nMulti++;
            if ((have.get(key) || 0) >= k) { nDup++; continue; }
          }
          insertStmt.run(bindRow(enrich(q))); nAdded++;
        }
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      return send(res, 200, { read: recs.length, added: nAdded, skipped: nDup + nBad, dup: nDup, bad: nBad, multi: nMulti, mapped });
    }
    // ---------- Fichier › Importation QSO's › BD SWISSLOG
    if (p === '/api/swl' && req.method === 'GET') {
      let dx = 0; try { dx = Object.keys(JSON.parse(fs.readFileSync(DXCC_JSON, 'utf8'))).length; } catch (_) {}
      return send(res, 200, { mdbtools: mdbAvailable(), dxcc: dx, source: swl ? { name: swl.name, kind: swl.kind, info: swl.info } : null, job: swl && swl.job ? swl.job : null, dest: { carnet: dbName, file: dbFile(dbName) } });
    }
    if (p === '/api/swl/source' && req.method === 'POST') {
      if (swlBusy()) return send(res, 409, { error: 'Une tâche est en cours' });
      swlClear();
      const dir = path.join(DATA, '.swl-' + Date.now().toString(36)); fs.mkdirSync(dir, { recursive: true });
      const raw = path.join(dir, 'source');
      try { await saveBody(req, raw); } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); return send(res, 400, { error: e.message }); }
      const kind = fileKind(raw);
      if (!kind) { fs.rmSync(dir, { recursive: true, force: true }); return send(res, 400, { error: "Ce fichier n'est ni une base Swisslog (.mdb) ni une base convertie (.sqlite)" }); }
      if (kind === 'mdb' && !mdbAvailable()) { fs.rmSync(dir, { recursive: true, force: true }); return send(res, 400, { error: MDB_MSG }); }
      swl = { dir, name: String(u.searchParams.get('name') || 'source').slice(0, 200), kind, file: kind === 'sqlite' ? raw : path.join(dir, 'carnet.sqlite'), info: null };
      const job = swl.job = { action: 'chargement', phase: kind === 'mdb' ? 'conversion' : 'analyse', pct: 0, text: '', log: [], warnings: [] };
      (async () => {
        if (kind === 'mdb') await convertMdb(raw, swl.file, SWL_TABLES, (t, i, n) => { job.pct = Math.round(((i - 1) / n) * 100); job.text = `Conversion de la table ${t} (${i}/${n})…`; }, job.warnings);
        job.phase = 'analyse'; job.text = 'Analyse de la base…';
        swl.info = await swlWorker(job, swlData({ info: true }));
        Object.assign(job, { phase: 'terminé', pct: 100, text: '' });
      })().catch((e) => { job.phase = 'erreur'; job.error = e.message; });
      return send(res, 200, { ok: true });
    }
    if (p === '/api/swl/source' && req.method === 'DELETE') { if (swlBusy()) return send(res, 409, { error: 'Une tâche est en cours' }); swlClear(); return send(res, 200, { ok: true }); }
    if ((p === '/api/swl/read' || p === '/api/swl/import' || p === '/api/swl/complete') && req.method === 'POST') {
      if (!swl || !swl.info) return send(res, 400, { error: 'Choisissez d’abord la base source' });
      if (swlBusy()) return send(res, 409, { error: 'Une tâche est en cours' });
      const { filter = {}, sample } = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      const reading = p === '/api/swl/read', complete = p === '/api/swl/complete';
      const job = swl.job = { action: reading ? 'lecture' : complete ? 'compléter' : 'import', phase: reading ? 'lecture' : 'import', pct: 0, log: [], carnet: dbName };
      const carnet = dbName;
      (async () => {
        const r = await swlWorker(job, swlData(reading ? { lecture: true, dest: dbFile(carnet), filter, sample: Math.min(+sample || 500, 5000) } : complete ? { carnet, complete: true, filter } : { carnet, mode: 'add', filter }));
        job.result = r;
        if (!reading && dbName === carnet) openDb(carnet);
        Object.assign(job, { phase: 'terminé', pct: 100 });
      })().catch((e) => { job.phase = 'erreur'; job.error = e.message; });
      return send(res, 200, { ok: true });
    }
    if (p === '/api/import-swisslog/dxcc' && req.method === 'POST') {
      // Swlctry.mdb (ou .sqlite) : numéros DXCC officiels (ADIF) gardés pour les imports suivants
      const dir = path.join(DATA, '.dxcc-' + Date.now().toString(36)); fs.mkdirSync(dir, { recursive: true });
      try {
        const src = path.join(dir, 'source'); await saveBody(req, src, 200 * 1024 ** 2);
        const kind = fileKind(src);
        let file = src;
        if (kind === 'mdb') { if (!mdbAvailable()) throw new Error(MDB_MSG); file = path.join(dir, 'ctry.sqlite'); await convertMdb(src, file, ['DXCC_TAB']); }
        else if (kind !== 'sqlite') throw new Error("Ce fichier n'est pas Swlctry.mdb");
        const c = new DatabaseSync(file, { readOnly: true }); const map = {};
        for (const r of c.prepare('SELECT DXCC_ABBR, DXCC_CODE FROM DXCC_TAB').all()) if (r.DXCC_ABBR && +r.DXCC_CODE) map[String(r.DXCC_ABBR).toUpperCase()] = +r.DXCC_CODE;
        c.close();
        if (Object.keys(map).length < 100) throw new Error('table DXCC_TAB absente ou incomplète');
        fs.writeFileSync(DXCC_JSON, JSON.stringify(map));
        return send(res, 200, { dxcc: Object.keys(map).length });
      } catch (e) { return send(res, 400, { error: e.message }); }
      finally { fs.rm(dir, { recursive: true, force: true }, () => {}); }
    }

    // ---------- index de navigation (barre 0... 9... et A..Z)
    if (p === '/api/seek' && req.method === 'GET') {
      const sp = paramsObj(u);
      const key = SORTABLE.has(sp.sort) ? sp.sort : 'id', col = sortExpr(key), plain = ['id', 'qso_date', 'time_on'].includes(key);
      const asc = sp.dir === 'asc';
      const { w, args } = buildWhere(sp);
      const and = w ? w + ' AND ' : 'WHERE ';
      const ord = key === 'id' ? `id ${asc ? 'ASC' : 'DESC'}` : `${sortTerm(key, asc ? 'ASC' : 'DESC')}, id ${asc ? 'ASC' : 'DESC'}`;
      const hit = db.prepare(`SELECT id, ${col} v FROM qso ${and} CAST(${col} AS TEXT) LIKE :px ORDER BY ${ord} LIMIT 1`).get({ ...args, px: (sp.prefix || '') + '%' });
      if (!hit) return send(res, 200, { offset: -1 });
      const cmp = asc ? '<' : '>';
      const before = key === 'id'
        ? db.prepare(`SELECT COUNT(*) n FROM qso ${and} id ${cmp} :hid`).get({ ...args, hid: hit.id }).n
        : plain ? db.prepare(`SELECT COUNT(*) n FROM qso ${and} (${col} ${cmp} :hv OR (${col} = :hv AND id ${cmp} :hid)${asc ? ` OR ${col} IS NULL` : ''})`).get({ ...args, hv: hit.v, hid: hit.id }).n
        : db.prepare(`SELECT COUNT(*) n FROM qso ${and} NOT (${col} IS NULL OR ${col} = '') AND (${col} ${cmp} :hv OR (${col} = :hv AND id ${cmp} :hid))`).get({ ...args, hv: hit.v, hid: hit.id }).n;
      return send(res, 200, { offset: before });
    }

    // ---------- carnets (Fichier)
    if (p === '/api/dbs' && req.method === 'GET') return send(res, 200, { current: dbName, dir: DATA, list: listDbs().filter((x) => x.qsos !== null) });
    // supprime un carnet (pas celui qui est ouvert) : le fichier est mis de côté dans data/sauvegardes/carnets-supprimes (récupérable)
    if (p === '/api/dbs/delete' && req.method === 'POST') {
      const { name } = JSON.parse((await readBody(req, 2000)).toString('utf8') || '{}');
      if (!NAME_RE.test(name || '') || !fs.existsSync(dbFile(name))) return send(res, 404, { error: 'Carnet introuvable' });
      if (name === dbName) return send(res, 400, { error: 'Ouvrez d’abord un autre carnet : on ne supprime pas le carnet ouvert' });
      const dir = path.join(BACKUP_DIR, 'carnets-supprimes'); fs.mkdirSync(dir, { recursive: true });
      const dest = path.join(dir, `${name}-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.db`);
      try { const t = new DatabaseSync(dbFile(name)); t.exec('PRAGMA wal_checkpoint(TRUNCATE)'); t.close(); } catch (_) {}
      fs.renameSync(dbFile(name), dest); for (const x of ['-wal', '-shm']) fs.rmSync(dbFile(name) + x, { force: true });
      const mc = mirrorConf(); if (mc.pairs.some((x) => x.local === name)) { mc.pairs = mc.pairs.filter((x) => x.local !== name); if (!mc.pairs.length) mc.active = false; mirrorSave(mc); mirrorSchedule(); }
      return send(res, 200, { ok: true, moved: dest, list: listDbs().filter((x) => x.qsos !== null) });
    }
    // Fichier › Ouvre la base de données : indicatif de la station d'un carnet (✎)
    if (p === '/api/dbs/station' && req.method === 'POST') {
      const { name, call } = JSON.parse((await readBody(req, 2000)).toString('utf8') || '{}');
      if (!NAME_RE.test(name || '') || !fs.existsSync(dbFile(name))) return send(res, 404, { error: 'Carnet introuvable' });
      if (!/^[A-Z0-9/]{3,15}$/i.test(String(call || '').trim())) return send(res, 400, { error: 'Indicatif de la station invalide' });
      if (name === dbName) setMeta(db, 'station_call', String(call).trim().toUpperCase()); else { const d = new DatabaseSync(dbFile(name)); try { d.exec(SCHEMA); setMeta(d, 'station_call', String(call).trim().toUpperCase()); } finally { d.close(); } }
      const mc = mirrorConf(); if (mc.pairs.some((x) => x.local === name)) mirrorPairSave(name, { lastError: null });
      return send(res, 200, { ok: true, list: listDbs().filter((x) => x.qsos !== null) });
    }
    if (p === '/api/station' && req.method === 'PUT') {
      const { call, grid } = JSON.parse((await readBody(req)).toString('utf8'));
      if (call) setMeta(db, 'station_call', String(call).toUpperCase());
      if (grid) setMeta(db, 'station_grid', String(grid).toUpperCase());
      return send(res, 200, { call: stationCall(), grid: stationGrid() });
    }
    // Quitter (version PC) : le carnet est fermé ; au retour, l'utilisateur rouvre celui qu'il veut
    if (p === '/api/dbs/close' && req.method === 'POST') { closeDb(); return send(res, 200, { ok: true, closed: true }); } // Ferme : le carnet est vraiment fermé (PC et serveur) ; les QSO reçus vont en attente
    // QSO reçus pendant qu'aucun carnet n'était ouvert : nombre, mise dans le carnet ouvert, ou mise de côté
    // version PC : mise à jour automatique — l'installateur est téléchargé ici puis lancé en silence (par une tâche planifiée Windows, indépendante
    // du service) : il arrête SWISSLOG Web, remplace les fichiers, le redémarre ; le carnet ouvert est rouvert, la page se recharge toute seule
    if (p === '/api/update/install' && req.method === 'POST') {
      if (!WINPC) return send(res, 400, { error: 'Mise à jour automatique : version PC seulement' });
      const U = updInfo(); if (!U || !/^https:\/\/github\.com\/on6dp\/Web-Swisslog\/releases\/download\/[^\s"]+\.exe$/.test(U.url || '')) return send(res, 400, { error: 'Aucune nouvelle version à installer' });
      if (updJob && updJob.state === 'download') return send(res, 200, updJob);
      updJob = { state: 'download', version: U.version, at: new Date().toISOString() }; send(res, 200, updJob);
      (async () => {
        try {
          const dir = path.join(process.env.ProgramData || 'C:\\ProgramData', 'SWISSLOGWebUpdate'); fs.mkdirSync(dir, { recursive: true });
          const f = path.join(dir, `Setup-${U.version}.exe`), r = await fetch(U.url, { signal: AbortSignal.timeout(10 * 60e3) }); if (!r.ok) throw new Error('téléchargement : HTTP ' + r.status);
          const buf = Buffer.from(await r.arrayBuffer()); if (buf.length < 5e6 || buf[0] !== 0x4d || buf[1] !== 0x5a) throw new Error('fichier téléchargé invalide');
          fs.writeFileSync(f, buf); fs.writeFileSync(path.join(DATA, 'reopen.json'), JSON.stringify({ carnet: dbName, at: Date.now() }));
          updJob = { ...updJob, state: 'install' };
          const cmd = `${f} /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /LOG=${path.join(dir, 'install.log')}`;
          try { const { execFileSync } = require('node:child_process');
            execFileSync('schtasks', ['/Create', '/TN', 'SWISSLOG Web mise a jour', '/TR', cmd, '/SC', 'ONCE', '/ST', '23:59', '/RU', 'SYSTEM', '/RL', 'HIGHEST', '/F'], { windowsHide: true, stdio: 'ignore' });
            execFileSync('schtasks', ['/Run', '/TN', 'SWISSLOG Web mise a jour'], { windowsHide: true, stdio: 'ignore' });
          } catch (_) { const c = spawn('cmd.exe', ['/c', 'start', '""', f, '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-'], { detached: true, stdio: 'ignore', windowsHide: true }); c.on('error', (e) => { updJob = { ...updJob, state: 'error', msg: e.message }; try { fs.rmSync(path.join(DATA, 'reopen.json'), { force: true }); } catch (_) {} }); c.unref(); }
        } catch (e) { updJob = { ...updJob, state: 'error', msg: e.message }; try { fs.rmSync(path.join(DATA, 'reopen.json'), { force: true }); } catch (_) {} }
      })();
      return;
    }
    if (p === '/api/update/install' && req.method === 'GET') return send(res, 200, updJob || { state: 'none' });
    if (p === '/api/update' && req.method === 'GET') { if (u.searchParams.get('refresh')) await updCheck(); return send(res, 200, { current: VERSION, update: updInfo(), checked: upd.at }); }
    if (p === '/api/pending' && req.method === 'GET') return send(res, 200, { n: pendingCount(), carnet: dbName });
    if (p === '/api/pending' && req.method === 'POST') {
      if (!dbName) return send(res, 409, { error: 'Ouvrez d’abord un carnet (Fichier › Ouvre la base de données)', code: 'nodb' });
      let txt = ''; try { txt = fs.readFileSync(PENDING, 'utf8'); } catch (_) {} const recs = parseAdif(txt); let added = 0, dups = 0;
      for (const r of recs) { const x = logRealtime(adifToRow(r), 'attente'); if (x && x.id) added++; else if (x && x.dup) dups++; }
      try { fs.mkdirSync(BACKUP_DIR, { recursive: true }); fs.renameSync(PENDING, path.join(BACKUP_DIR, `qso-en-attente-${new Date().toISOString().replace(/[:.]/g, '-')}-dans-${dbName}.adi`)); } catch (_) {}
      return send(res, 200, { added, dups, carnet: dbName });
    }
    if (p === '/api/pending' && req.method === 'DELETE') { try { fs.mkdirSync(BACKUP_DIR, { recursive: true }); fs.renameSync(PENDING, path.join(BACKUP_DIR, `qso-en-attente-${new Date().toISOString().replace(/[:.]/g, '-')}-non-repris.adi`)); } catch (_) {} return send(res, 200, { ok: true }); }
    if (p === '/api/dbs/open' && req.method === 'POST') {
      const { name } = JSON.parse((await readBody(req)).toString('utf8'));
      if (!NAME_RE.test(name || '') || !fs.existsSync(dbFile(name))) return send(res, 404, { error: 'Carnet introuvable' });
      OPEN_BY = whoReq(req); openDb(name); return send(res, 200, { ok: true, current: dbName });
    }
    if (p === '/api/dbs/create' && req.method === 'POST') {
      // assistant « Crée une nouvelle base de données » : copie au choix des éléments du carnet ouvert
      const { name, call, grid, open, copy = {} } = JSON.parse((await readBody(req)).toString('utf8'));
      if (!NAME_RE.test(name || '')) return send(res, 400, { error: 'Nom invalide : lettres, chiffres, - et _ seulement (40 max.)' });
      if (call && !/^[A-Z0-9/]{3,15}$/i.test(call)) return send(res, 400, { error: 'Indicatif de la station invalide' });
      if (grid && !/^[A-R]{2}[0-9]{2}([A-X]{2}([0-9]{2})?)?$/i.test(grid)) return send(res, 400, { error: 'Locator invalide (ex. JO20SM)' });
      if (fs.existsSync(dbFile(name))) return send(res, 400, { error: 'Un carnet de ce nom existe déjà' });
      const nd = new DatabaseSync(dbFile(name)); nd.exec(SCHEMA);
      const copied = [];
      try {
        const c = cfg();
        if (copy.bands) { setMeta(nd, 'cfg_bands', JSON.stringify(c.bands)); copied.push('bandes'); }
        if (copy.bandplan) { setMeta(nd, 'cfg_bandplan', JSON.stringify(c.bandplan)); copied.push('plan de bande'); }
        if (copy.modes) { setMeta(nd, 'cfg_modes', JSON.stringify(c.modes)); copied.push('modes'); }
        if (copy.station) { setMeta(nd, 'station_call', stationCall()); setMeta(nd, 'station_grid', stationGrid()); copied.push('station'); }
        // sans indicatif donné : celui du nom du carnet s'il en a la forme (OP0P, ON6DP-contest → ON6DP), sinon celui par défaut
        else { const fromName = String(name).split(/[-_]/)[0]; setMeta(nd, 'station_call', String(call || (/^[A-Z0-9]{1,3}\d[A-Z0-9]{1,4}$/i.test(fromName) ? fromName : MY_CALL)).toUpperCase()); setMeta(nd, 'station_grid', String(grid || MY_GRID).toUpperCase()); }
        if (copy.qso) {
          db.exec('PRAGMA wal_checkpoint(PASSIVE)');
          nd.exec(`ATTACH '${dbFile(dbName).replace(/'/g, "''")}' AS src`);
          nd.exec('BEGIN'); nd.exec(`INSERT INTO qso SELECT * FROM src.qso`); nd.exec('COMMIT');
          nd.exec('DETACH src');
          copied.push(nd.prepare('SELECT COUNT(*) n FROM qso').get().n + ' QSO');
        }
        setMeta(nd, 'created', new Date().toISOString()); setMeta(nd, 'created_from', dbName);
      } catch (e) { nd.close(); fs.rmSync(dbFile(name), { force: true }); for (const x of ['-wal', '-shm']) fs.rmSync(dbFile(name) + x, { force: true }); throw e; }
      nd.close();
      if (open !== false) openDb(name);
      return send(res, 200, { ok: true, current: dbName, file: dbFile(name), copied });
    }
    // ---------- sauvegardes (Fichier > Sauvegarde... / Restaure...)
    if (p === '/api/backups' && req.method === 'GET') return send(res, 200, { dir: BACKUP_DIR, list: listBackups() });
    if (p === '/api/backups' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req)).toString('utf8'));
      const carnet = b.carnet || dbName;
      if (!NAME_RE.test(carnet) || !fs.existsSync(dbFile(carnet))) return send(res, 404, { error: 'Carnet introuvable' });
      const format = b.format === 'gz' ? 'gz' : 'zip';
      let name = String(b.name || '').trim().replace(/\.(db\.gz|gz|zip|db|lzh)$/i, '') + (format === 'zip' ? '.zip' : '.db.gz');
      if (!BK_RE.test(name) || name.startsWith('.')) return send(res, 400, { error: 'Nom de fichier invalide (lettres, chiffres, point, tiret et soulignement)' });
      if (backupExists(name) && !b.overwrite) return send(res, 409, { error: `Le fichier ${name} existe déjà`, exists: true });
      const segMo = b.segmented ? Math.max(1, Math.min(2000, +b.segMo || 25)) : 0;
      const job = { id: String(Date.now()) + Math.random().toString(36).slice(2, 6), phase: 'copie', pct: 0, name };
      jobs.set(job.id, job);
      runBackup(job, { carnet, name, format, description: String(b.description || '').slice(0, 2000), segMo }).catch((e) => { job.phase = 'erreur'; job.error = e.message; console.error(e); });
      return send(res, 200, { job: job.id, name });
    }
    let jm = p.match(/^\/api\/backups\/job\/(\w+)$/);
    if (jm && req.method === 'GET') { const j = jobs.get(jm[1]); return j ? send(res, 200, j) : send(res, 404, { error: 'Tâche inconnue' }); }
    jm = p.match(/^\/api\/backups\/file\/([^/]+)$/);
    if (jm) {
      const f = decodeURIComponent(jm[1]);
      if (!BK_RE.test(f) || f.startsWith('.') || f.endsWith('.json')) return send(res, 400, { error: 'Nom invalide' });
      const full = path.join(BACKUP_DIR, f);
      if (req.method === 'GET') {
        if (!fs.existsSync(full)) return send(res, 404, { error: 'Fichier introuvable' });
        res.writeHead(200, { 'Content-Type': f.endsWith('.zip') ? 'application/zip' : 'application/octet-stream', 'Content-Length': fs.statSync(full).size, 'Content-Disposition': `attachment; filename="${f}"` });
        return fs.createReadStream(full).pipe(res);
      }
      if (req.method === 'DELETE') {
        const base = f.replace(/\.\d{3}$/, '');
        for (const x of fs.readdirSync(BACKUP_DIR)) if (x === base || x === base + '.json' || x.startsWith(base + '.') && /\.\d{3}$/.test(x)) fs.rmSync(path.join(BACKUP_DIR, x), { force: true });
        return send(res, 200, { ok: true });
      }
    }
    if (p === '/api/restore' && req.method === 'POST') {
      const name = u.searchParams.get('name') || dbName;
      if (!NAME_RE.test(name)) return send(res, 400, { error: 'Nom de carnet invalide' });
      let buf;
      const srvFile = u.searchParams.get('file');
      if (srvFile) {
        const base = srvFile.replace(/\.\d{3}$/, '');
        if (!BK_RE.test(base) || base.startsWith('.')) return send(res, 400, { error: 'Nom de sauvegarde invalide' });
        const parts = backupFiles(base);
        if (!parts.length) return send(res, 404, { error: 'Sauvegarde introuvable' });
        buf = Buffer.concat(parts.map((x) => fs.readFileSync(path.join(BACKUP_DIR, x))));
      } else buf = await readBody(req);
      if (buf.length > 4 && buf.readUInt32LE(0) === 0x04034b50) {
        try { buf = unzipFirst(buf).data; } catch (e) { return send(res, 400, { error: 'Sauvegarde ZIP illisible : ' + e.message }); }
      } else if (buf[0] === 0x1f && buf[1] === 0x8b) {
        try { buf = zlib.gunzipSync(buf); } catch (e) { return send(res, 400, { error: 'Sauvegarde compressée abîmée ou incomplète : ' + e.message }); }
      }
      if (buf.subarray(0, 16).toString('latin1') !== 'SQLite format 3\0') return send(res, 400, { error: "Ce fichier n'est pas une sauvegarde de carnet (.zip, .db.gz ou .db)" });
      const tmp = path.join(DATA, `.restore-${Date.now()}.db`);
      fs.writeFileSync(tmp, buf);
      let n;
      try { const t = new DatabaseSync(tmp, { readOnly: true }); n = t.prepare('SELECT COUNT(*) n FROM qso').get().n; t.close(); }
      catch (e) { fs.rmSync(tmp, { force: true }); return send(res, 400, { error: 'Sauvegarde illisible : ' + e.message }); }
      let kept = null;
      if (fs.existsSync(dbFile(name))) {
        if (name === dbName) { db.close(); db = null; }
        kept = `${name}.db.avant-restauration-${Date.now()}`;
        fs.renameSync(dbFile(name), path.join(DATA, kept));
        for (const ext of ['-wal', '-shm']) fs.rmSync(dbFile(name) + ext, { force: true });
      }
      fs.renameSync(tmp, dbFile(name));
      openDb(name);
      return send(res, 200, { ok: true, qsos: n, current: dbName, kept });
    }
    if (p === '/api/compact' && req.method === 'POST') {
      const before = dbSize(dbName);
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); db.exec('VACUUM'); db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      return send(res, 200, { before, after: dbSize(dbName) });
    }
    // Outils › Rafraîchit la connexion de la base de données : rouvre le carnet, la base des statistiques et la table des pays (après une modification faite en dehors du log : import, outil, sqlite3…)
    if (p === '/api/reconnect' && req.method === 'POST') { openDb(dbName); cfgCache = null; sdbClose(); try { swlctry.close(); } catch (_) {} const n = db.prepare('SELECT COUNT(*) n FROM qso').get().n; return send(res, 200, { ok: true, n }); }

    // ---------- export (Fonctions > Exporte les données, Outils > Export vers WSJT-X/JTDX)
    // Outils › Export de log vers WSJT-X/JTDX, application Windows : le programme (sur ce PC) écrit lui-même wsjtx_log.adi dans les répertoires tapés,
    // sans boîte « Enregistrer sous » (le navigateur, lui, ne peut pas écrire dans AppData). « C:\Users\…\ » = le dossier de chaque utilisateur du PC.
    if (p === '/api/wsjt-dirs' && req.method === 'GET') {
      const local = WINPC && /^(::1|127\.|::ffff:127\.)/.test(String(req.socket.remoteAddress || '')) && !req.headers['x-real-ip'];
      if (!local) return send(res, 200, { local: false });
      const found = []; for (const n of ['WSJT-X', 'JTDX', 'JTDX-ON']) for (const d of wsjtResolve('C:\\Users\\…\\AppData\\Local\\' + n + '\\')) found.push(d);
      return send(res, 200, { local: true, found }); }
    if (p === '/api/wsjt-write' && req.method === 'POST') {
      const local = WINPC && /^(::1|127\.|::ffff:127\.)/.test(String(req.socket.remoteAddress || '')) && !req.headers['x-real-ip'];
      if (!local) return send(res, 403, { error: 'Écriture directe possible seulement dans l’application Windows, sur ce PC' });
      const b = JSON.parse((await readBody(req, 20000)).toString('utf8') || '{}'), out = [];
      // fichier fait ici même, sur le carnet ouvert de CETTE application (pas d'appel HTTP à 127.0.0.1 : un autre programme pouvait y répondre)
      if (!db && !b.all) return send(res, 409, { error: 'Aucun carnet ouvert dans l’application du PC : ouvrez-le (Fichier › Ouvre la base de données) puis recommencez.' });
      const { txt, n, per } = wsjtAdif(b);
      if (!n) return send(res, 409, { error: `Aucun QSO à exporter (${b.all ? 'tous les carnets' : 'carnet ' + dbName}) pour ${b.stcall || 'tous les indicatifs'} en ${(b.modes || []).join(', ') || 'tous modes'} : wsjtx_log.adi n’a pas été modifié.` });
      for (const raw of (b.dirs || []).map((x) => String(x || '').trim()).filter(Boolean)) {
        const ds = wsjtResolve(raw); if (!ds.length) { out.push({ ok: false, dir: raw, msg: 'répertoire introuvable' }); continue; }
        for (const d of ds) { try { const f = path.join(d, 'wsjtx_log.adi');
          // l'ancien journal est gardé une fois à côté (wsjtx_log_avant-swisslog.adi), au cas où
          if (fs.existsSync(f)) fs.copyFileSync(f, path.join(d, 'wsjtx_log_avant-swisslog.adi'));
          fs.writeFileSync(f + '.tmp', txt); fs.renameSync(f + '.tmp', f); out.push({ ok: true, dir: d }); } catch (e) { out.push({ ok: false, dir: d, msg: e.message }); } } }
      return send(res, 200, { n, out, per }); }
    // Export de log vers WSJT-X/JTDX depuis le site : même fichier (tous les carnets si demandé), téléchargé ou écrit par le navigateur
    if (p === '/api/wsjt-adif' && req.method === 'GET') {
      const { txt, n, per } = wsjtAdif({ modes: String(u.searchParams.get('modes') || '').split(',').filter(Boolean), stcall: u.searchParams.get('stcall') || '', all: u.searchParams.get('all') === '1' });
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': 'attachment; filename="wsjtx_log.adi"', 'X-SWL-Count': String(n), 'X-SWL-Per': encodeURIComponent(JSON.stringify(per)) }); return res.end(txt); }
    if ((p === '/api/export' || p === '/api/export-adif') && req.method === 'GET') {
      const fmt = u.searchParams.get('fmt') || 'adif';
      const { w, args } = buildWhere(paramsObj(u));
      const fname = (u.searchParams.get('filename') || `${dbName}.${fmt === 'csv' ? 'csv' : 'adi'}`).replace(/[^\w.-]/g, '_');
      const it = db.prepare(`SELECT * FROM qso ${w} ORDER BY qso_date, time_on, id`).iterate(args);
      res.writeHead(200, { 'Content-Type': (fmt === 'csv' ? 'text/csv' : 'text/plain') + '; charset=utf-8', 'Content-Disposition': `attachment; filename="${fname}"` });
      const cols = ['id', ...FIELDS.filter((f) => f !== 'extra')];
      if (fmt === 'csv') {
        var esc = (v) => (v === null || v === undefined ? '' : /[;"\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
        res.write('﻿' + cols.join(';') + '\n');
      } else res.write(`Export SWISSLOG Web v${VERSION}\n<ADIF_VER:5>3.1.4 <PROGRAMID:12>SWISSLOG Web <PROGRAMVERSION:${VERSION.length}>${VERSION} <EOH>\n`);
      // envoi par paquets de 500 QSO, en laissant partir les données au fur et à mesure (fenêtre de progression du navigateur)
      let buf = [], gone = false; res.on('close', () => { gone = true; });
      for (const q of it) { buf.push(fmt === 'csv' ? cols.map((c) => esc(q[c])).join(';') + '\n' : rowToAdif(q, { swl: true }));
        if (buf.length >= 500) { const okw = res.write(buf.join('')); buf = []; if (gone) break; await new Promise((r) => (okw ? setImmediate(r) : res.once('drain', r))); } }
      if (buf.length && !gone) res.write(buf.join(''));
      return res.end();
    }

    // ---------- traitements par lot
    if (p === '/api/bulk' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req)).toString('utf8'));
      const { w, args } = buildWhere(b.filters || {});
      if (!w && !b.all && b.action !== 'distinct-extra') return send(res, 400, { error: 'Aucune sélection' });
      if (b.action === 'count') return send(res, 200, { n: db.prepare(`SELECT COUNT(*) n FROM qso ${w}`).get(args).n });
      if (b.action === 'delete') { if (!w) return send(res, 400, { error: 'Suppression totale refusée' }); return send(res, 200, { n: Number(db.prepare(`DELETE FROM qso ${w}`).run(args).changes) }); }
      if (b.action === 'set') {
        const set = Object.keys(b.set || {}).filter((f) => FIELDS.includes(f) && f !== 'extra');
        // champs supplémentaires (extra JSON) : ex. app_swisslog_qsl_action = Action QSL de Swisslog
        const ex = Object.keys(b.extra || {}).filter((k) => /^[a-z0-9_]{1,60}$/i.test(k));
        if (!set.length && !ex.length) return send(res, 400, { error: 'rien à modifier' });
        const o = { ...args }; set.forEach((f, i) => { o['s' + i] = b.set[f]; }); ex.forEach((k, i) => { o['e' + i] = b.extra[k] === '' ? null : b.extra[k]; });
        const parts = set.map((f, i) => `${f}=:s${i}`);
        if (ex.length) parts.push('extra=' + ex.reduce((acc, k, i) => `(CASE WHEN :e${i} IS NULL THEN json_remove(${acc}, '$.${k}') ELSE json_set(${acc}, '$.${k}', :e${i}) END)`, "COALESCE(NULLIF(extra,''),'{}')"));
        return send(res, 200, { n: Number(db.prepare(`UPDATE qso SET ${parts.join(',')} ${w}`).run(o).changes) });
      }
      // Fonctions › Place l'indicateur « envoyé » des carnets en ligne : QSO déjà envoyés autrefois (par Swisslog, à la main…) marqués sans rien renvoyer ;
      // une case déjà cochée garde sa date ; QO-100 Dx Club seulement pour les QSO QO-100
      if (b.action === 'markup') {
        const SV = { clublog: 'clublog', qrz: 'qrzcom', hrdlog: 'hrdlog', hamlog: 'hamlogeu', hamlogon: 'hamlogonline', hamqth: 'hamqth', qo100: 'app_swl_qo100dx' };
        const svc = (Array.isArray(b.services) ? b.services : []).filter((k) => SV[k] || k === 'eqsl' || k === 'lotw'); if (!svc.length) return send(res, 400, { error: 'aucun carnet en ligne choisi' });
        const upto = /^\d{4}-\d{2}-\d{2}$/.test(b.upto || '') ? b.upto : null, today = new Date().toISOString().slice(0, 10);
        const rows = db.prepare(`SELECT id, qso_date, freq, sat_name, eqsl_sent, lotw_sent, extra FROM qso ${w}`).all(args), n = Object.fromEntries(svc.map((k) => [k, 0]));
        const upX = db.prepare('UPDATE qso SET extra = ? WHERE id = ?'), upE = db.prepare("UPDATE qso SET eqsl_sent = 'Y', extra = ? WHERE id = ?"), upL = db.prepare("UPDATE qso SET lotw_sent = 'Y', extra = ? WHERE id = ?");
        db.exec('BEGIN'); try { for (const q of rows) { const qd = String(q.qso_date || '').slice(0, 10); if (upto && qd > upto) continue;
          const d = b.date === 'qso' && /^\d{4}-\d{2}-\d{2}$/.test(qd) ? qd : today; let x = {}; try { x = JSON.parse(q.extra || '{}') || {}; } catch (_) {} let chX = false, e = false, l = false;
          for (const k of svc) { if (k === 'eqsl') { if (q.eqsl_sent !== 'Y') { e = true; x.eqsl_qslsdate = d.replace(/-/g, ''); n[k]++; } continue; } if (k === 'lotw') { if (q.lotw_sent !== 'Y') { l = true; x.lotw_qslsdate = d.replace(/-/g, ''); n[k]++; } continue; }
            if (k === 'qo100' && !((+q.freq >= 2400000 && +q.freq <= 2460000) || /^QO-?100$/i.test(q.sat_name || ''))) continue;
            if (x[SV[k] + '_qso_upload_status'] !== 'Y') { x[SV[k] + '_qso_upload_status'] = 'Y'; x[SV[k] + '_qso_upload_date'] = d; chX = true; n[k]++; } }
          if (e) upE.run(JSON.stringify(x), q.id); if (l) upL.run(JSON.stringify(x), q.id); if (chX && !e && !l) upX.run(JSON.stringify(x), q.id); }
          db.exec('COMMIT'); } catch (err) { db.exec('ROLLBACK'); throw err; }
        return send(res, 200, { n, total: rows.length }); }
      if (b.action === 'distinct-extra') {
        const k = String(b.key || ''); if (!/^[a-z0-9_]{1,60}$/i.test(k)) return send(res, 400, { error: 'clé invalide' });
        return send(res, 200, db.prepare(`SELECT DISTINCT json_extract(extra, '$.${k}') v FROM qso WHERE extra IS NOT NULL AND json_valid(extra) AND json_extract(extra, '$.${k}') IS NOT NULL ORDER BY 1 LIMIT 200`).all().map((r) => r.v));
      }
      if (b.action === 'refresh-cty') {
        if (!cty.loaded) return send(res, 400, { error: 'Table des pays absente' });
        const up = db.prepare('UPDATE qso SET country=?, cont=?, cqz=?, ituz=? WHERE id=?');
        let n = 0;
        db.exec('BEGIN');
        try {
          for (const q of db.prepare(`SELECT id, call FROM qso ${w}`).all(args)) { const e = lookupCty(q.call); if (e) { up.run(e.country, e.cont, e.cqz, e.ituz, q.id); n++; } }
          db.exec('COMMIT');
        } catch (e) { db.exec('ROLLBACK'); throw e; }
        return send(res, 200, { n });
      }
      if (b.action === 'refresh-ctry') {
        // Fonctions › Rafraîchit les QSOs : champs choisis, depuis la table des pays de Swisslog (Swlctry) ou à défaut cty.dat
        if (refreshJob && refreshJob.phase === 'en cours') return send(res, 409, { error: 'Un rafraîchissement est déjà en cours' });
        const F = b.fields || {}; if (!Object.keys(F).length && !Object.keys(b.callbook || {}).length) return send(res, 400, { error: 'Cochez au moins un champ' });
        const CB = b.callbook || {}; if (Object.keys(CB).length && !qrz.ok) return send(res, 400, { error: 'Configurez d’abord votre accès QRZ.com (bouton « Paramètres QRZ.com »)' });
        const ids = db.prepare(`SELECT id FROM qso ${w} ORDER BY id`).all(args).map((r) => r.id);
        const job = refreshJob = { id: Date.now().toString(36), phase: 'en cours', done: 0, total: ids.length, changed: 0, notFound: 0, cbNotFound: 0, cbErrors: 0, source: swlctry.ok ? 'Swlctry' : 'cty.dat', callbook: Object.keys(CB).length > 0 };
        setImmediate(() => runRefresh(job, ids, F, CB).catch((e) => { job.phase = 'erreur'; job.error = e.message; }));
        return send(res, 200, job);
      }
      return send(res, 400, { error: 'action inconnue' });
    }
    if (p === '/api/refresh-job' && req.method === 'GET') return send(res, 200, refreshJob || {});
    if (p === '/api/refresh-job' && req.method === 'DELETE') { if (refreshJob) refreshJob.cancel = true; return send(res, 200, { ok: true }); }
    // ---------- Affiche › QSL Manager : « Définitions QSL-Manager » (fichiers RACB / DF6EX et bases Internet, dans l'ordre choisi)
    if (p === '/api/qslmgr/conf' && req.method === 'GET') { const c = qslMgrConf(); return send(res, 200, { ...c, files: { racb: qslFileInfo('racb'), df6ex: qslFileInfo('df6ex') } }); }
    if (p === '/api/qslmgr/conf' && req.method === 'PUT') {
      const b = JSON.parse((await readBody(req)).toString('utf8'));
      const c = { none: !!b.none, racb: !!b.racb, df6ex: !!b.df6ex, internet: !!b.internet, proxy: String(b.proxy || '').slice(0, 200), port: String(b.port || '').replace(/\D/g, '').slice(0, 5),
        dbs: (Array.isArray(b.dbs) ? b.dbs : []).filter((d) => ['qrz', 'ik3qar'].includes(d.id)).map((d) => ({ id: d.id, on: !!d.on })) };
      fs.writeFileSync(path.join(DATA, 'qslmgr.json'), JSON.stringify(c)); qslIdx = {};
      return send(res, 200, c);
    }
    const mqf = p.match(/^\/api\/qslmgr\/file\/(racb|df6ex)$/);
    if (mqf && req.method === 'POST') { fs.mkdirSync(path.join(DATA, 'qslmgr'), { recursive: true }); await saveBody(req, path.join(DATA, 'qslmgr', mqf[1] + '.txt')); delete qslIdx[mqf[1]];
      fs.writeFileSync(path.join(DATA, 'qslmgr', mqf[1] + '.name'), String(u.searchParams.get('name') || '').slice(0, 200)); return send(res, 200, qslFileInfo(mqf[1])); }
    if (p === '/api/qslmgr' && req.method === 'GET') {
      const call = String(u.searchParams.get('call') || '').toUpperCase().trim(), c = qslMgrConf(), out = [];
      if (!call || c.none) return send(res, 200, { call, results: out });
      for (const k of ['racb', 'df6ex']) if (c[k]) { const m = qslFileLookup(k, call); if (m) out.push({ source: k === 'racb' ? 'Fichier QSL-Manager du RACB' : 'DF6EX - QSL-Manager', manager: m }); }
      if (c.internet) for (const d of c.dbs.filter((x) => x.on)) {
        if (d.id === 'qrz' && qrz.ok) { try { const r = await qrz.lookup(call); if (r && r.qslmgr) out.push({ source: 'QRZ.COM', manager: r.qslmgr }); } catch (e) { out.push({ source: 'QRZ.COM', error: e.message }); } }
        if (d.id === 'ik3qar') out.push({ source: 'IK3QAR', link: 'https://www.ik3qar.it/manager/man_result.php?call=' + encodeURIComponent(call) });
      }
      return send(res, 200, { call, results: out });
    }
    // ---------- CallBook QRZ.com : identifiant (le mot de passe reste sur le serveur), test d'un indicatif
    if (p === '/api/callbook' && req.method === 'GET') return send(res, 200, qrz.info());
    if (p === '/api/callbook' && req.method === 'PUT') { const b = JSON.parse((await readBody(req)).toString('utf8')); if (b.settings) qrz.saveAll(b.settings); else qrz.save(b.user, b.password); return send(res, 200, qrz.info()); }
    if (p === '/api/callbook/lookup' && req.method === 'GET') { try { const r = await qrz.lookup(u.searchParams.get('call') || ''); return send(res, 200, r ? { found: true, ...r } : { found: false }); } catch (e) { return send(res, 400, { error: e.message }); } }

    // ---------- groupes de QSO (Fonctions › Créer un groupe de QSO's, Source des QSO's › Groupe) : tables GRPNAME / QSOGRP de Swisslog
    if (p === '/api/groups' && req.method === 'GET')
      return send(res, 200, db.prepare('SELECT g.id, g.name, g.description, g.created, (SELECT COUNT(*) FROM qso_grp_qso q WHERE q.grp = g.id) n FROM qso_grp g WHERE g.id > 0 ORDER BY g.id').all());
    if (p === '/api/groups' && req.method === 'POST') {
      // nouveau groupe avec les QSO affichés (filtres de la fenêtre du carnet)
      const b = JSON.parse((await readBody(req)).toString('utf8'));
      const name = String(b.name || '').trim().slice(0, 60); if (!name) return send(res, 400, { error: 'Donnez un nom au groupe' });
      const { w, args } = buildWhere(b.filters || {});
      db.exec('BEGIN');
      try {
        const id = db.prepare('SELECT IFNULL(MAX(id), 0) + 1 n FROM qso_grp').get().n;
        db.prepare('INSERT INTO qso_grp (id, name, description, created) VALUES (?, ?, ?, ?)').run(id, name, String(b.description || '').trim().slice(0, 200), new Date().toISOString().slice(0, 10));
        const n = b.empty ? 0 : Number(db.prepare(`INSERT OR IGNORE INTO qso_grp_qso (grp, qso) SELECT ${id}, id FROM qso ${w}`).run(args).changes);
        db.exec('COMMIT');
        return send(res, 200, { id, n });
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    }
    const mgq = p.match(/^\/api\/groups\/(\d+)\/qso$/);
    if (mgq && req.method === 'POST') {
      // ajoute (ou retire) des QSO au groupe : ids = QSO sélectionnés, sinon filtres = QSO affichés
      const b = JSON.parse((await readBody(req)).toString('utf8')), g = +mgq[1];
      if (!db.prepare('SELECT 1 FROM qso_grp WHERE id = ?').get(g)) return send(res, 404, { error: 'groupe inconnu' });
      const { w, args } = buildWhere(Array.isArray(b.ids) && b.ids.length ? { ids: b.ids } : b.filters || {});
      const n = b.action === 'remove'
        ? Number(db.prepare(`DELETE FROM qso_grp_qso WHERE grp = ${g} AND qso IN (SELECT id FROM qso ${w})`).run(args).changes)
        : Number(db.prepare(`INSERT OR IGNORE INTO qso_grp_qso (grp, qso) SELECT ${g}, id FROM qso ${w}`).run(args).changes);
      return send(res, 200, { n, total: db.prepare('SELECT COUNT(*) n FROM qso_grp_qso WHERE grp = ?').get(g).n });
    }
    const mg = p.match(/^\/api\/groups\/(\d+)$/);
    if (mg && req.method === 'PUT') {
      const b = JSON.parse((await readBody(req)).toString('utf8'));
      const name = String(b.name || '').trim().slice(0, 60); if (!name) return send(res, 400, { error: 'Donnez un nom au groupe' });
      db.prepare('UPDATE qso_grp SET name = ?, description = ? WHERE id = ?').run(name, String(b.description || '').trim().slice(0, 200), +mg[1]);
      return send(res, 200, { ok: true });
    }
    if (mg && req.method === 'DELETE') {
      db.exec('BEGIN'); db.prepare('DELETE FROM qso_grp_qso WHERE grp = ?').run(+mg[1]); db.prepare('DELETE FROM qso_grp WHERE id = ?').run(+mg[1]); db.exec('COMMIT');
      return send(res, 200, { ok: true });
    }
    // reprise des groupes d'un carnet Swisslog (.mdb ou .sqlite converti) : GRPNAME + QSOGRP, QSO retrouvés par indicatif, date et heure
    if (p === '/api/groups/import' && req.method === 'POST') {
      const dir = path.join(DATA, '.grp-' + Date.now().toString(36)); fs.mkdirSync(dir, { recursive: true });
      const raw = path.join(dir, 'source');
      try {
        await saveBody(req, raw);
        const kind = fileKind(raw); if (!kind) throw new Error("ce fichier n'est ni un carnet Swisslog (.mdb) ni une base convertie (.sqlite)");
        let src = raw;
        if (kind === 'mdb') { if (!mdbAvailable()) throw new Error('mdbtools absent : sudo apt install -y mdbtools sqlite3'); src = path.join(dir, 'g.sqlite'); await convertMdb(raw, src, ['GRPNAME', 'QSOGRP', 'LOGBOOK']); }
        const s = new DatabaseSync(src);
        const has = (t) => !!s.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=? COLLATE NOCASE").get(t);
        if (!has('GRPNAME') || !has('QSOGRP') || !has('LOGBOOK')) { s.close(); throw new Error('tables GRPNAME, QSOGRP ou LOGBOOK absentes : ce n’est pas un carnet Swisslog'); }
        const groups = s.prepare('SELECT GRPID id, NAME name, DESCRIPTION description, substr(CREATED, 1, 10) created FROM GRPNAME WHERE GRPID > 0 ORDER BY GRPID').all();
        const find = db.prepare("SELECT id FROM qso WHERE call = ? AND qso_date = ? AND substr(IFNULL(time_on, ''), 1, 5) = ? ORDER BY id LIMIT 1");
        const res2 = { groups: 0, qsos: 0, missing: 0 };
        db.exec('BEGIN');
        try {
          for (const g of groups) {
            db.prepare('DELETE FROM qso_grp_qso WHERE grp = ?').run(g.id);
            db.prepare('INSERT INTO qso_grp (id, name, description, created) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description, created = excluded.created')
              .run(g.id, String(g.name || 'Groupe ' + g.id), g.description || '', g.created || '');
            res2.groups++;
            for (const r of s.prepare('SELECT l.L_CALL c, substr(l.L_DATE, 1, 10) d, substr(l.L_TIME, 12, 5) t FROM QSOGRP q JOIN LOGBOOK l ON l.L_QSONR = q.GQSONR WHERE q.QGRPID = ?').iterate(g.id)) {
              const x = find.get(String(r.c || '').toUpperCase(), r.d, r.t);
              if (x) { db.prepare('INSERT OR IGNORE INTO qso_grp_qso (grp, qso) VALUES (?, ?)').run(g.id, x.id); res2.qsos++; } else res2.missing++;
            }
          }
          db.exec('COMMIT');
        } catch (e) { db.exec('ROLLBACK'); throw e; } finally { s.close(); }
        return send(res, 200, res2);
      } catch (e) { return send(res, 400, { error: e.message }); } finally { fs.rm(dir, { recursive: true, force: true }, () => {}); }
    }

    // ---------- réglages (Edite > Bandes, Modes, Plan de bande)
    if (p === '/api/config' && req.method === 'GET') return send(res, 200, { ...cfg(), carnet: dbName });
    if (p === '/api/config' && req.method === 'PUT') {
      const b = JSON.parse((await readBody(req)).toString('utf8'));
      const next = { ...cfg() };
      // bande : [nom, début kHz, fin kHz, Band-ID Swisslog]
      if (Array.isArray(b.bands)) next.bands = b.bands.filter((r) => r[0] && +r[1] < +r[2]).map((r) => { const x = [String(r[0]).trim(), +r[1], +r[2]]; if (r[3] !== undefined && r[3] !== null && r[3] !== '' && Number.isFinite(+r[3])) x.push(+r[3]); return x; });
      // mode : [nom, RST envoyé par défaut, RST reçu par défaut, ID Swisslog]
      if (Array.isArray(b.modes)) next.modes = b.modes.filter((r) => r[0]).map((r) => { const x = [String(r[0]).trim().toUpperCase(), String(r[1] || ''), String(r[2] || '')]; if (r[3] !== undefined && r[3] !== null && r[3] !== '' && Number.isFinite(+r[3])) x.push(+r[3]); return x; });
      // plan de bande : [bande (déduite de la fréquence), début kHz, fin kHz, mode]
      if (Array.isArray(b.bandplan)) next.bandplan = b.bandplan.filter((r) => (r[0] || r[3]) && +r[1] < +r[2]).map((r) => [String(r[0] || bandOf((+r[1] + +r[2]) / 2) || '').trim(), +r[1], +r[2], String(r[3] || '').trim().toUpperCase()]);
      if (Array.isArray(b.repbands)) next.repbands = b.repbands.filter((r) => r && String(r.name || '').trim()).map((r) => ({ name: String(r.name).trim().slice(0, 40), bands: (Array.isArray(r.bands) ? r.bands : []).map(String), rule: r.rule === 'all' ? 'all' : 'any' }));
      if (Array.isArray(b.repmodes)) next.repmodes = b.repmodes.filter((r) => r && String(r.name || '').trim()).map((r) => ({ name: String(r.name).trim().slice(0, 40), modes: (Array.isArray(r.modes) ? r.modes : []).map(String), rule: r.rule === 'all' ? 'all' : 'any' }));
      if (Array.isArray(b.sortrules)) {
        const seen = new Set();
        next.sortrules = b.sortrules.map((r) => ({ type: String(r.type || 'QSL').trim().toUpperCase().slice(0, 20) || 'QSL', dxcc: String(r.dxcc || '').trim().toUpperCase().slice(0, 12),
          qsl: ['alpha', 'area', 'len'].includes(r.qsl) ? r.qsl : 'alpha', mgr: ['first', 'alpha', 'last'].includes(r.mgr) ? r.mgr : 'alpha' }))
          .filter((r) => r.dxcc && !seen.has(r.type + '|' + r.dxcc) && seen.add(r.type + '|' + r.dxcc));
      }
      for (const k of ['bands', 'modes', 'bandplan', 'repbands', 'repmodes', 'sortrules']) if (Array.isArray(b[k])) setMeta(db, 'cfg_' + k, JSON.stringify(next[k]));
      // Options pour l'ajout de QSO's (onglets Ajout de QSO's, Règles QSL, Séquence d'entrée, Panneau Membership) et liste des Actions QSL
      if (b.addopts && typeof b.addopts === 'object' && !Array.isArray(b.addopts)) { const t = JSON.stringify(b.addopts); if (t.length < 20000) { next.addopts = b.addopts; setMeta(db, 'cfg_addopts', t); } }
      // Mon QTH : QTH de votre station (Abréviation QTH, Indicatif, Nom opérateur, Indicatif de l'opérateur, QTH, Locator, Longitude, Latitude, Diff. heure UTC, Station LOTW, eQSL Nick)
      if (Array.isArray(b.myqths)) { const s = (x, n) => String(x ?? '').trim().slice(0, n);
        next.myqths = b.myqths.slice(0, 50).map((r) => ({ abbr: s(r.abbr, 40), call: s(r.call, 20).toUpperCase(), opname: s(r.opname, 60), opcall: s(r.opcall, 20).toUpperCase(), qth: s(r.qth, 80), grid: s(r.grid, 10).toUpperCase(),
          lon: s(r.lon, 12), lat: s(r.lat, 12), utc: s(r.utc, 6), lotw: s(r.lotw, 60), eqsl: s(r.eqsl, 60) })).filter((r) => r.abbr);
        setMeta(db, 'cfg_myqths', JSON.stringify(next.myqths)); }
      if (typeof b.myqth === 'string') { next.myqth = b.myqth.slice(0, 40); setMeta(db, 'cfg_myqth', JSON.stringify(next.myqth)); }
      if (Array.isArray(b.qslactions)) { next.qslactions = [...new Set(b.qslactions.map((x) => String(x || '').trim().slice(0, 30)).filter(Boolean))].slice(0, 100); setMeta(db, 'cfg_qslactions', JSON.stringify(next.qslactions)); }
      if (b.infmap && typeof b.infmap === 'object') { next.infmap = Object.fromEntries(Object.entries(b.infmap).filter(([k, t]) => /^(C_SP\d{1,2}|L_SPEZ|P_DIPL_\d{1,2})$/.test(k) && /^INF_[A-Za-z0-9_]{1,60}$/.test(String(t || '')))); setMeta(db, 'cfg_infmap', JSON.stringify(next.infmap)); }
      if (Array.isArray(b.statoff)) { next.statoff = [...new Set(b.statoff.map((x) => String(x || '').trim().slice(0, 60)).filter(Boolean))].slice(0, 2000); setMeta(db, 'cfg_statoff', JSON.stringify(next.statoff)); }
      if (Array.isArray(b.statreps)) {
        next.statreps = b.statreps.filter((r) => r && String(r.name || '').trim()).slice(0, 200).map((r) => ({ name: String(r.name).trim().slice(0, 60), desc: String(r.desc || '').slice(0, 200),
          bands: (r.bands || []).map(String).slice(0, 60), modes: (r.modes || []).map(String).slice(0, 120), order: r.order === 'mb' ? 'mb' : 'bm',
          detail: r.detail !== false, total: r.total !== false, description: r.description !== false, wanted: !!r.wanted, deleted: !!r.deleted, wantedOnly: !!r.wantedOnly, ...(r.repid ? { repid: +r.repid, statid: +r.statid || 0, reptype: String(r.reptype || '').slice(0, 4) } : {}), ...(Array.isArray(r.myqths) ? { myqths: r.myqths.map(String).slice(0, 50) } : {}) }));
        setMeta(db, 'cfg_statreps', JSON.stringify(next.statreps));
      }
      if (Array.isArray(b.agenda)) {
        const s = (x, n) => String(x ?? '').slice(0, n);
        next.agenda = b.agenda.slice(0, 2000).map((r) => ({ call: s(r.call, 20).toUpperCase().trim(), start: s(r.start, 16), end: s(r.end, 16), status: s(r.status, 40), alert: !!r.alert, desc: s(r.desc, 200), comment: s(r.comment, 4000) }))
          .filter((r) => r.call || r.desc);
        setMeta(db, 'cfg_agenda', JSON.stringify(next.agenda));
      }
      if (Array.isArray(b.nets)) {
        next.nets = b.nets.filter((n) => n && String(n.name || '').trim()).slice(0, 100).map((n) => ({ name: String(n.name).trim().slice(0, 60),
          members: (Array.isArray(n.members) ? n.members : []).filter((m) => m && String(m.call || '').trim()).slice(0, 500).map((m) => ({ on: !!m.on, call: String(m.call).trim().toUpperCase().slice(0, 20), name: String(m.name || '').trim().slice(0, 60) })) }));
        setMeta(db, 'cfg_nets', JSON.stringify(next.nets));
      }
      if (b.qsltext && typeof b.qsltext === 'object') {
        const one = (x) => ({ pse: String((x && x.pse) || '').slice(0, 10), tnx: String((x && x.tnx) || '').slice(0, 10), text: String((x && x.text) || '').slice(0, 80) });
        next.qsltext = { pse: one(b.qsltext.pse), tnx: one(b.qsltext.tnx) };
        setMeta(db, 'cfg_qsltext', JSON.stringify(next.qsltext));
      }
      cfgCache = null;
      return send(res, 200, { ...cfg(), carnet: dbName });
    }

    // ---------- table des pays
    if (p === '/api/cty' && req.method === 'GET') {
      const q = (u.searchParams.get('q') || '').toUpperCase();
      const list = cty.entities.filter((e) => !q || e.country.toUpperCase().includes(q) || e.pfx.toUpperCase().startsWith(q));
      return send(res, 200, { loaded: cty.loaded, version: cty.version || null, total: cty.entities.length, prefixes: cty.prefix.size, exact: cty.exact.size, list: list.slice(0, 500) });
    }
    if (p === '/api/cty' && req.method === 'POST') {
      const txt = (await readBody(req, 5 * 1024 * 1024)).toString('latin1');
      const out = parseCty(txt);
      if (out.entities.length < 100) return send(res, 400, { error: "Ce fichier n'est pas un cty.dat valide (page web ou autre format ?)" });
      fs.writeFileSync(path.join(DATA, 'cty.dat'), txt, 'latin1');
      cty = out;
      return send(res, 200, { ok: true, entities: out.entities.length, prefixes: out.prefix.size, exact: out.exact.size, version: out.version });
    }

    if (p === '/api/stats' && req.method === 'GET') {
      const byBand = db.prepare('SELECT band, COUNT(*) n, COUNT(DISTINCT country) dxcc FROM qso GROUP BY band ORDER BY n DESC').all();
      const byMode = db.prepare('SELECT mode, COUNT(*) n, COUNT(DISTINCT country) dxcc FROM qso GROUP BY mode ORDER BY n DESC').all();
      const dxcc = db.prepare("SELECT COUNT(DISTINCT country) n FROM qso WHERE country IS NOT NULL AND country<>''").get().n;
      const dxccLotw = db.prepare("SELECT COUNT(DISTINCT country) n FROM qso WHERE lotw_rcvd='Y'").get().n;
      return send(res, 200, { byBand, byMode, dxcc, dxccLotw });
    }

    // reprise des rapports de statistique d'un carnet Swisslog (table STATREP) ; LAYOUT : 1 Détail, 2 Mode/Bande, 4 Total, 8 Description, 16 Supprimé, 32 Désiré, 64 Désirés seulement
    // rapports de statistique d'un autre carnet (ex. ceux repris de Swisslog dans ON6DP) : ajoutés à ceux d'ici (même nom : remplacé)
    if (p === '/api/statreps/copy' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req, 2000)).toString('utf8') || '{}'); if (!NAME_RE.test(b.from || '') || b.from === dbName || !fs.existsSync(dbFile(b.from))) return send(res, 404, { error: 'Carnet introuvable' });
      let got = []; const d = new DatabaseSync(dbFile(b.from), { readOnly: true }); try { const r = d.prepare("SELECT v FROM meta WHERE k='cfg_statreps'").get(); got = r ? JSON.parse(r.v) || [] : []; } catch (_) {} finally { d.close(); }
      if (!got.length) return send(res, 404, { error: 'Ce carnet n’a pas de rapports à reprendre' });
      const names = new Set(got.map((r) => String(r.name).toLowerCase())), next = [...(cfg().statreps || []).filter((r) => !names.has(String(r.name).toLowerCase())), ...got];
      setMeta(db, 'cfg_statreps', JSON.stringify(next)); cfgCache = null; return send(res, 200, { n: got.length, total: next.length });
    }
    if (p === '/api/statreps/import' && req.method === 'POST') {
      const dir = path.join(DATA, '.srep-' + Date.now().toString(36)); fs.mkdirSync(dir, { recursive: true });
      const raw = path.join(dir, 'source');
      try {
        await saveBody(req, raw);
        const kind = fileKind(raw); if (!kind) throw new Error("ce fichier n'est ni un carnet Swisslog (.mdb) ni une base convertie (.sqlite)");
        let src = raw;
        if (kind === 'mdb') { if (!mdbAvailable()) throw new Error('mdbtools absent : sudo apt install -y mdbtools sqlite3'); src = path.join(dir, 's.sqlite'); await convertMdb(raw, src, ['STATREP']); }
        const s = new DatabaseSync(src);
        const t = s.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('STATREP','STD_STATREP') COLLATE NOCASE ORDER BY name = 'STATREP' DESC").get();
        if (!t) { s.close(); throw new Error('table STATREP absente'); }
        const list = (x) => [...String(x || '').matchAll(/"([^"]*)"|([^,"\s][^,]*)/g)].map((m) => (m[1] ?? m[2]).trim()).filter(Boolean);
        const got = s.prepare(`SELECT * FROM "${t.name}"`).all().map((r) => { const L = +r.LAYOUT || 0; return { name: String(r.NAME || '').trim().slice(0, 60), desc: String(r.DESCRIPTION || '').slice(0, 200), bands: list(r.Bands ?? r.BANDS), modes: list(r.Modes ?? r.MODES),
          order: L & 2 ? 'mb' : 'bm', detail: !!(L & 1), total: !!(L & 4), description: !!(L & 8), deleted: !!(L & 16), wanted: !!(L & 32), wantedOnly: !!(L & 64), repid: +r.REPID || 0, statid: +r.StatID || 0, reptype: String(r.RepType || '') }; }).filter((r) => r.name);
        s.close();
        const cur = cfg().statreps || [], names = new Set(got.map((r) => r.name.toLowerCase()));
        const next = [...cur.filter((r) => !names.has(r.name.toLowerCase())), ...got];
        setMeta(db, 'cfg_statreps', JSON.stringify(next)); cfgCache = null;
        return send(res, 200, { n: got.length, total: next.length });
      } catch (e) { return send(res, 400, { error: e.message }); } finally { fs.rm(dir, { recursive: true, force: true }, () => {}); }
    }
    // ---------- Outils › QSO QO-100 : QRG ≥ 2 400 000 kHz → SAT_MODE = SAT, SAT_NAME = QO-100
    // ---------- Outils › QO-100 : fréquence IF → fréquence montante (réglage + correction des QSO du carnet ouvert)
    // ---------- Contests (fenêtres Contest › …)
    if (p.startsWith('/api/contest/')) {
      const D = cdbOpen(), J = async () => JSON.parse((await readBody(req)).toString('utf8') || '{}');
      if (p === '/api/contest/defs' && req.method === 'GET') return send(res, 200, { defs: contestDefs(), my: { call: stationCall(), loc: stationGrid() } });
      if (p === '/api/contest/sent' && req.method === 'GET') { const def = contestDef(u.searchParams.get('def')); if (!def) return send(res, 400, { error: 'contest inconnu' });
        const cfg = { mycall: String(u.searchParams.get('call') || stationCall() || '').toUpperCase(), loc: u.searchParams.get('loc') || stationGrid() || '' }, c = contestLib.ctx(def, cfg, { call: cfg.mycall, rcv: {} }, cLookup);
        return send(res, 200, { fields: contestLib.fieldsFor(def.sent, { ...c, him: c.me }), defaults: { ...contestLib.sentDefaults(def, cfg, cLookup), ...(def.sentDef || {}) }, me: c.me }); }
      if (p === '/api/contest/udc' && req.method === 'POST') {
        const b = await J(); let def; try { def = contestLib.parseUdc(b.text); } catch (e) { return send(res, 400, { error: e.message }); }
        fs.mkdirSync(UDC_DIR, { recursive: true }); fs.writeFileSync(path.join(UDC_DIR, def.id + '.json'), JSON.stringify(def, null, 1)); return send(res, 200, { def });
      }
      let m = p.match(/^\/api\/contest\/udc\/([\w-]+)$/);
      if (m && req.method === 'DELETE') { try { fs.unlinkSync(path.join(UDC_DIR, m[1] + '.json')); } catch (_) {} return send(res, 200, { ok: true }); }
      if (p === '/api/contest/logs' && req.method === 'GET') return send(res, 200, { logs: D.prepare('SELECT l.*, (SELECT COUNT(*) FROM cqso q WHERE q.log = l.id) n, (SELECT MAX(ts) FROM cqso q WHERE q.log = l.id) last FROM clog l ORDER BY l.id DESC').all().map((l) => ({ ...l, cfg: JSON.parse(l.cfg || '{}') })) });
      if (p === '/api/contest/logs' && req.method === 'POST') {
        const b = await J(), def = contestDef(b.contest); if (!def) return send(res, 400, { error: 'contest inconnu' });
        const cfg = { ...(b.cfg || {}) }; cfg.mycall = String(cfg.mycall || stationCall() || '').toUpperCase(); cfg.loc ||= stationGrid() || '';
        cfg.sent = { ...contestLib.sentDefaults(def, cfg, cLookup), ...(def.sentDef || {}), ...(cfg.sent || {}) };
        const r = D.prepare('INSERT INTO clog (contest, name, created, cfg) VALUES (?, ?, ?, ?)').run(def.id, b.name || `${def.name} ${new Date().getUTCFullYear()}`, new Date().toISOString(), JSON.stringify(cfg));
        return send(res, 200, { id: Number(r.lastInsertRowid) });
      }
      m = p.match(/^\/api\/contest\/logs\/(\d+)(?:\/(\w+))?$/);
      if (m) {
        const L = clogGet(m[1]); if (!L) return send(res, 404, { error: 'log de contest introuvable' });
        const def = contestDef(L.contest); if (!def) return send(res, 400, { error: `définition « ${L.contest} » absente (fichier .udc supprimé ?)` });
        const act = m[2] || '';
        if (!act && req.method === 'GET') { const qs = cqsoRows(L.id), sc = contestLib.score(def, L.cfg, qs, cLookup), rr = new Map(sc.rows.map((r) => [r.id, r]));
          return send(res, 200, { log: L, def, qsos: qs.map((q) => ({ ...q, ...(rr.get(q.id) || {}) })), score: { qso: sc.qso, pts: sc.pts, mults: sc.mults, score: sc.score, bands: sc.bands, byMult: sc.byMult }, next: (qs.reduce((a, q) => Math.max(a, q.sn || 0), 0)) + 1 }); }
        if (!act && req.method === 'PUT') { const b = await J(); const cfg = { ...L.cfg, ...(b.cfg || {}) }; cfg.mycall = String(cfg.mycall || '').toUpperCase(); D.prepare('UPDATE clog SET cfg = ?, name = COALESCE(?, name) WHERE id = ?').run(JSON.stringify(cfg), b.name || null, L.id); return send(res, 200, { ok: true }); }
        if (!act && req.method === 'DELETE') { D.prepare('DELETE FROM cqso WHERE log = ?').run(L.id); D.prepare('DELETE FROM clog WHERE id = ?').run(L.id); return send(res, 200, { ok: true }); }
        if (act === 'check' && req.method === 'POST') { const b = await J(); return send(res, 200, contestLib.check(def, L.cfg, cqsoRows(L.id), { call: b.call, band: b.band, mode: b.mode, rcv: b.rcv || {}, snt: b.snt || {} }, cLookup)); }
        if (act === 'qso' && req.method === 'POST') {
          const b = await J(), call = String(b.call || '').toUpperCase().trim(); if (!/^[A-Z0-9/]{3,}$/.test(call)) return send(res, 400, { error: 'indicatif invalide' });
          const ts = b.ts && /^\d{4}-\d\d-\d\d \d\d:\d\d(:\d\d)?$/.test(b.ts) ? (b.ts.length === 16 ? b.ts + ':00' : b.ts) : new Date().toISOString().slice(0, 19).replace('T', ' ');
          const sn = +b.sn || (D.prepare('SELECT MAX(sn) m FROM cqso WHERE log = ?').get(L.id).m || 0) + 1;
          const r = D.prepare('INSERT INTO cqso (log, ts, call, band, mode, freq, sn, snt, rcv, op) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(L.id, ts, call, b.band || bandOf(+b.freq || 0) || '', b.mode || '', +b.freq || null, sn, JSON.stringify(b.snt || {}), JSON.stringify(b.rcv || {}), b.op || null);
          const id = Number(r.lastInsertRowid); let copied = null;
          if (L.cfg.autoCopy && dbName) { const q = cqsoRows(L.id).find((x) => x.id === id); const rr = logRealtime(cqsoToCarnet(L, def, q), 'contest'); if (rr.id || rr.dup) { D.prepare('UPDATE cqso SET copied = 1 WHERE id = ?').run(id); copied = rr.id || 'dup'; } }
          sse('contest', { log: L.id }); return send(res, 200, { id, sn, copied });
        }
        if (act === 'cabrillo' && req.method === 'GET') {
          const qs = cqsoRows(L.id), sc = contestLib.score(def, L.cfg, qs, cLookup), useEdi = u.searchParams.get('edi') === '1';
          const txt = useEdi ? contestLib.edi(def, L.cfg, qs, sc, cLookup) : contestLib.cabrillo(def, L.cfg, qs, sc, cLookup, VERSION);
          const fn = `${String(L.cfg.mycall || 'LOG').replace(/\//g, '-')}-${def.id}.${useEdi ? 'edi' : 'log'}`;
          return send(res, 200, useEdi ? Buffer.from(txt, 'latin1') : txt, 'text/plain; charset=' + (useEdi ? 'iso-8859-1' : 'utf-8'), { 'Content-Disposition': `attachment; filename="${fn}"` });
        }
        if (act === 'copy' && req.method === 'POST') {
          if (!dbName) return send(res, 400, { error: 'aucun carnet de trafic ouvert' });
          const qs = cqsoRows(L.id).filter((q) => !q.copied); let n = 0, d = 0;
          for (const q of qs) { const r = logRealtime(cqsoToCarnet(L, def, q), 'contest', { quiet: true }); if (r.id) n++; else if (r.dup) d++; else continue; D.prepare('UPDATE cqso SET copied = 1 WHERE id = ?').run(q.id); }
          if (n) sse('udplog', { id: 0, call: '', src: 'contest' }); return send(res, 200, { copied: n, dups: d, carnet: dbName });
        }
      }
      m = p.match(/^\/api\/contest\/qso\/(\d+)$/);
      if (m && (req.method === 'PUT' || req.method === 'DELETE')) {
        const q = D.prepare('SELECT * FROM cqso WHERE id = ?').get(+m[1]); if (!q) return send(res, 404, { error: 'QSO introuvable' });
        if (req.method === 'DELETE') D.prepare('DELETE FROM cqso WHERE id = ?').run(q.id);
        else { const b = await J(); D.prepare('UPDATE cqso SET ts = COALESCE(?, ts), call = COALESCE(?, call), band = COALESCE(?, band), mode = COALESCE(?, mode), freq = COALESCE(?, freq), sn = COALESCE(?, sn), snt = COALESCE(?, snt), rcv = COALESCE(?, rcv) WHERE id = ?')
          .run(b.ts || null, b.call ? String(b.call).toUpperCase() : null, b.band || null, b.mode || null, b.freq != null ? +b.freq : null, b.sn != null ? +b.sn : null, b.snt ? JSON.stringify(b.snt) : null, b.rcv ? JSON.stringify(b.rcv) : null, q.id); }
        sse('contest', { log: q.log }); return send(res, 200, { ok: true });
      }
      return send(res, 404, { error: 'route contest inconnue' });
    }
    if (p === '/api/qo100if' && (req.method === 'GET' || req.method === 'PUT' || req.method === 'POST')) {
      let c = qoIfConf();
      if (req.method !== 'GET') { const b = JSON.parse((await readBody(req)).toString('utf8') || '{}'), num = (v) => (Number.isFinite(+v) && +v > 0 ? +v : 0);
        const rules = (Array.isArray(b.rules) ? b.rules : []).slice(0, 10).map((r, i) => ({ name: String(r.name || (QOIF_DEF[i] || {}).name || '').slice(0, 20), on: !!r.on, from: num(r.from), to: num(r.to), off: num(r.off) }));
        if (rules.some((r) => r.on && (!r.from || !r.off || r.from >= r.to))) return send(res, 400, { error: 'plage IF invalide' });
        c = { rules }; fs.writeFileSync(QOIF_FILE, JSON.stringify(c)); qoIfCache = null; }
      const act = c.rules.filter((r) => r.on), rows = act.length ? db.prepare(`SELECT id, call, qso_date, time_on, freq FROM qso WHERE ${act.map((r, i) => `(freq >= ${+r.from} AND freq <= ${+r.to})`).join(' OR ')} ORDER BY qso_date, time_on`).all() : [];
      // QSO déjà présent en QO-100 (même indicatif, date, à 2 minutes près) : laissé tel quel (doublon à supprimer)
      const sec = (t) => { t = String(t || '').replace(/:/g, '').padEnd(6, '0'); return +t.slice(0, 2) * 3600 + +t.slice(2, 4) * 60 + +t.slice(4, 6); }, tw = db.prepare('SELECT time_on FROM qso WHERE call = ? AND qso_date = ? AND freq >= 2400000');
      const dups = [], todo = [];
      for (const r of rows) (tw.all(r.call, r.qso_date).some((x) => Math.abs(sec(x.time_on) - sec(r.time_on)) <= 120) ? dups : todo).push(r);
      if (req.method === 'POST') { const up = db.prepare("UPDATE qso SET freq = :f, band = :b, prop_mode = 'SAT', sat_name = COALESCE(NULLIF(sat_name, ''), 'QO-100'), lotw_sent = 'N', eqsl_sent = 'N' WHERE id = :id");
        db.exec('BEGIN'); try { for (const r of todo) { const f = Math.round(r.freq + act.find((x) => r.freq >= x.from && r.freq <= x.to).off); up.run({ f, b: bandOf(f) || '13cm', id: r.id }); } db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
        if (todo.length) mirrorKick('qso'); }
      return send(res, 200, { conf: c, n: req.method === 'POST' ? 0 : todo.length, fixed: req.method === 'POST' ? todo.length : 0, dups: dups.map((r) => ({ id: r.id, call: r.call, date: r.qso_date, time: r.time_on, freq: r.freq })) });
    }
    // Outils › Corriger le pays des indicatifs avec préfixe : MM/DL7AAA = Écosse, M/LX1NO = Angleterre, DL7AAA/EA8 = Canaries…
    //  seulement les QSO qui avaient reçu le pays de l'indicatif de base (DL7AAA) ; pas les /1…/9, /P, /A
    if (p === '/api/fix-prefix-dxcc' && req.method === 'POST') { if (!db) return send(res, 409, { error: 'Ouvrez d’abord un carnet' }); if (!swlctry.ok) return send(res, 409, { error: 'table des pays de Swisslog absente' });
      const b = JSON.parse((await readBody(req, 2000)).toString('utf8') || '{}'), todo = [];
      for (const q of db.prepare("SELECT id, call, qso_date, country, dxcc FROM qso WHERE call LIKE '%/%'").all()) {
        const parts = String(q.call).toUpperCase().split('/').filter(Boolean), base = parts.slice().sort((a, c) => c.length - a.length)[0], bi = parts.indexOf(base);
        const pre = bi > 0, sufp = parts.some((x, i) => i > bi && /\d/.test(x) && !/^\d$/.test(x) && (x.length <= 3 || /\d$/.test(x))); if (!pre && !sufp) continue;
        const sw = swlctry.lookup(q.call, q.qso_date), bc = swlctry.lookup(base, q.qso_date); if (!sw || !bc || +sw.code === +bc.code) continue;
        const cur = +q.dxcc || ctryCode(q.country); if (cur !== +bc.code) continue;
        todo.push({ id: q.id, call: q.call, date: q.qso_date, from: q.country, to: dxccName(sw.code, sw.name) || sw.name, code: +sw.code, cont: sw.cont || null, cqz: sw.waz || null, ituz: sw.itu || null }); }
      if (!b.dry && todo.length) { const up = db.prepare('UPDATE qso SET country = :to, dxcc = :code, cont = COALESCE(:cont, cont), cqz = COALESCE(:cqz, cqz), ituz = COALESCE(:ituz, ituz) WHERE id = :id'); db.exec('BEGIN');
        try { for (const t of todo) up.run({ id: t.id, to: t.to, code: t.code, cont: t.cont, cqz: t.cqz, ituz: t.ituz }); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); return send(res, 500, { error: e.message }); } mirrorKick('qso'); }
      return send(res, 200, { carnet: dbName, n: todo.length, done: !b.dry, list: todo.slice(0, 200).map((t) => `${t.call} ${t.date} : ${t.from || '?'} → ${t.to}`) }); }
    // liste des pays DXCC (noms anglais de Swisslog, comme dans les carnets) : listes Pays et DXCC de la fenêtre QSO
    if (p === '/api/ctry-names' && req.method === 'GET') { if (!swlctry.ok) return send(res, 200, []);
      return send(res, 200, swlctry.db().prepare("SELECT d.DXCC_ABBR abbr, s.STR name, d.DXCC_CODE code, d.DELETED del FROM DXCC_TAB d LEFT JOIN CTRY_STR_TAB s ON s.STRID = d.DXCC_NAME AND s.LANGUAGEID = 2 WHERE IFNULL(d.DXCC_CODE, 0) > 0 ORDER BY d.DELETED = 'D', d.DXCC_ABBR").all().map((r) => ({ abbr: r.abbr, name: r.name || '', code: r.code, del: r.del === 'D' }))); }
    if (p === '/api/fix-qo100' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      const W = "WHERE freq >= 2400000 AND (IFNULL(prop_mode, '') <> 'SAT' OR IFNULL(sat_name, '') <> 'QO-100')";
      const n = db.prepare(`SELECT COUNT(*) n FROM qso ${W}`).get().n, all = db.prepare('SELECT COUNT(*) n FROM qso WHERE freq >= 2400000').get().n;
      if (b.dry) return send(res, 200, { n, all });
      return send(res, 200, { n: Number(db.prepare(`UPDATE qso SET prop_mode = 'SAT', sat_name = 'QO-100' ${W}`).run().changes), all });
    }
    // ---------- QTH d'une station (Nom QTH) : déménagement, opération portable… (comme Swisslog : « nouveau QTH ? »)
    if (p === '/api/callqth' && req.method === 'GET') {
      const call = String(u.searchParams.get('call') || '').trim().toUpperCase(), ex = +(u.searchParams.get('exclude') || 0);
      if (!call) return send(res, 400, { error: 'indicatif manquant' });
      const rows = db.prepare('SELECT name, qth, grid, updated FROM call_qth WHERE call = ? ORDER BY updated DESC').all(call);
      // QTH du dernier QSO (nom QTH enregistré dans le QSO, sinon HomeQTH)
      const lq = db.prepare("SELECT qth, gridsquare grid, json_extract(CASE WHEN json_valid(extra) THEN extra END, '$.qth_name') qn FROM qso WHERE call = ? AND id <> ? AND (IFNULL(qth, '') <> '' OR IFNULL(gridsquare, '') <> '') ORDER BY qso_date DESC, time_on DESC LIMIT 1").get(call, ex);
      if (!rows.length && lq) rows.push({ name: lq.qn || qthDefName(call), qth: lq.qth, grid: lq.grid, virtual: true });
      return send(res, 200, { rows, last: lq ? lq.qn || (rows[0] && rows[0].name) : null });
    }
    if (p === '/api/callqth' && req.method === 'PUT') {
      const b = JSON.parse((await readBody(req)).toString('utf8')), call = String(b.call || '').trim().toUpperCase(), name = String(b.name || '').trim().slice(0, 40);
      if (!call || !name) return send(res, 400, { error: 'indicatif et nom QTH obligatoires' });
      const s = (x) => { x = String(x ?? '').trim(); return x ? x.slice(0, 120) : null; };
      db.prepare('INSERT INTO call_qth (call, name, qth, grid, updated) VALUES (?, ?, ?, ?, ?) ON CONFLICT(call, name) DO UPDATE SET qth = excluded.qth, grid = excluded.grid, updated = excluded.updated')
        .run(call, name, s(b.qth), s(b.grid) && s(b.grid).toUpperCase(), new Date().toISOString());
      return send(res, 200, { ok: true });
    }
    // ---------- Affiche › Vue du Callbook : « Indicatifs dans la table Callbook » (indicatifs du carnet + fiches CALLBOOK de Swisslog)
    if (p === '/api/cbtable' && req.method === 'GET') {
      const q = u.searchParams, lim = Math.min(1000, +(q.get('limit') || 200)), off = Math.max(0, +(q.get('offset') || 0));
      const F = { call: 'a.call', operator: 'IFNULL(cb.operator, (SELECT name FROM qso WHERE call = a.call AND name IS NOT NULL ORDER BY qso_date DESC LIMIT 1))', name: 'cb.name', street: 'cb.street', zip: 'cb.zip', city: 'cb.city', region: 'cb.region', country: 'cb.country' };
      const where = [], args = {};
      for (const [k, col] of Object.entries(F)) { const val = q.get('f_' + k); if (val) { where.push(`${col} LIKE :${k}`); args[k] = val.includes('*') ? val.replace(/\*/g, '%') : val + '%'; } }
      const mg = q.get('f_qslmgr'); if (mg === 'Yes') where.push('IFNULL(cb.qslmgr, 0) <> 0'); if (mg === 'No') where.push('IFNULL(cb.qslmgr, 0) = 0');
      const base = `FROM (SELECT DISTINCT call FROM qso UNION SELECT call FROM callbook) a LEFT JOIN callbook cb ON cb.call = a.call ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`;
      const total = db.prepare(`SELECT COUNT(*) n ${base}`).get(args).n;
      const rows = db.prepare(`SELECT a.call, IFNULL(cb.qslmgr, 0) qslmgr, ${F.operator} operator, cb.name, cb.street, cb.zip, cb.city, cb.region, cb.country, cb.extra, (cb.call IS NOT NULL) inCb ${base} ORDER BY ${(q.get('group') === '1' ? 'IFNULL(cb.qslmgr, 0) DESC, ' : '') + (q.get('sort') === 'qslmgr' ? 'IFNULL(cb.qslmgr, 0)' : (F[q.get('sort')] || 'a.call')) + (q.get('dir') === 'desc' ? ' DESC' : '') + ' NULLS LAST'}${q.get('sort') && q.get('sort') !== 'call' ? ', a.call' : ''} LIMIT ${lim} OFFSET ${off}`).all(args)
        .map((r) => { let dx = null; try { const e = swlctry.ok ? swlctry.lookup(r.call) : lookupCty(r.call); dx = e ? e.dxcc || e.pfx : null; } catch (_) {} return { ...r, dxcc: dx }; });
      return send(res, 200, { total, rows });
    }
    const mcb = p.match(/^\/api\/cbtable\/(.+)$/);
    if (mcb && req.method === 'GET') {
      const call = decodeURIComponent(mcb[1]).toUpperCase().trim(), r = db.prepare('SELECT * FROM callbook WHERE call = ?').get(call) || null;
      const base = call.split('/').sort((a, b) => b.length - a.length)[0];
      return send(res, 200, { call, row: r, lotw: userLists.lotw.has(call) || userLists.lotw.has(base), eqsl: userLists.eqsl.has(call) || userLists.eqsl.has(base) });
    }
    if (mcb && req.method === 'PUT') {
      const call = decodeURIComponent(mcb[1]).toUpperCase().trim(), b = JSON.parse((await readBody(req)).toString('utf8')), s = (x) => (x === undefined || x === null || String(x).trim() === '' ? null : String(x).trim().slice(0, 200));
      const old = db.prepare('SELECT extra FROM callbook WHERE call = ?').get(call); let x = {}; try { x = old && old.extra ? JSON.parse(old.extra) : {}; } catch (_) {}
      // champs spéciaux des statistiques de membres (C_SP1…) : onglet Station de la fenêtre QSO
      if (b.sp && typeof b.sp === 'object') for (const [k, val] of Object.entries(b.sp)) { if (!/^c_sp\d{1,3}$/i.test(k)) continue; const t = s(val); if (t) x[k.toLowerCase()] = t; else delete x[k.toLowerCase()]; }
      for (const k of ['qslvia', 'comment', 'homedxcc', 'homeqth']) { if (b[k] === undefined) continue; const val = k === 'comment' ? String(b[k] || '').slice(0, 4000) : s(b[k]); if (val) x[k] = val; else delete x[k]; }
      db.prepare('INSERT INTO callbook (call, qslmgr, operator, name, street, zip, city, region, country, extra) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(call) DO UPDATE SET qslmgr = excluded.qslmgr, operator = excluded.operator, name = excluded.name, street = excluded.street, zip = excluded.zip, city = excluded.city, region = excluded.region, country = excluded.country, extra = excluded.extra')
        .run(call, b.qslmgr ? 1 : 0, s(b.operator), s(b.name), s(b.street), s(b.zip), s(b.city), s(b.region), s(b.country), Object.keys(x).length ? JSON.stringify(x) : null);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/cbtable-import' && req.method === 'POST') {
      // table CALLBOOK d'un carnet Swisslog : colonnes reconnues par leur nom, les autres (C_SP1…, e-mail…) gardées dans extra
      const dir = path.join(DATA, '.cb-' + Date.now().toString(36)); fs.mkdirSync(dir, { recursive: true }); const raw = path.join(dir, 'source');
      try {
        await saveBody(req, raw);
        const kind = fileKind(raw); if (!kind) throw new Error("ce fichier n'est ni un carnet Swisslog (.mdb) ni une base convertie (.sqlite)");
        let src = raw; if (kind === 'mdb') { if (!mdbAvailable()) throw new Error('mdbtools absent : sudo apt install -y mdbtools sqlite3'); src = path.join(dir, 'c.sqlite'); await convertMdb(raw, src, ['CALLBOOK']); }
        const s = new DatabaseSync(src); const t = s.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name = 'CALLBOOK' COLLATE NOCASE").get();
        if (!t) { s.close(); throw new Error('table CALLBOOK absente'); }
        const cols = s.prepare(`PRAGMA table_info("${t.name}")`).all().map((c) => c.name);
        const pick = (re, not) => cols.find((c) => re.test(c) && !(not && not.test(c)));
        const M = { call: pick(/CALL$/i, /ID$/i) || pick(/CALL/i, /ID$/i), qslmgr: pick(/IS_?QSL_?MGR|QSLMGR$/i), operator: pick(/OPERATOR|FIRST|VORNAME/i), name: pick(/(^|_)NAME$/i), street: pick(/STREET|STRASSE|ADDR/i), zip: pick(/ZIP|PLZ|POSTCODE|_CP$/i), city: pick(/CITY|ORT$|TOWN/i), region: pick(/REGION|STATE/i), country: pick(/COUNTRY|LAND$/i) };
        if (!M.call) { s.close(); throw new Error('colonne de l’indicatif introuvable dans CALLBOOK'); }
        const used = new Set(Object.values(M).filter(Boolean)), rest = cols.filter((c) => !used.has(c) && !/ID$/i.test(c));
        const up = db.prepare('INSERT INTO callbook (call, qslmgr, operator, name, street, zip, city, region, country, extra) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(call) DO UPDATE SET qslmgr = excluded.qslmgr, operator = IFNULL(excluded.operator, operator), name = IFNULL(excluded.name, name), street = IFNULL(excluded.street, street), zip = IFNULL(excluded.zip, zip), city = IFNULL(excluded.city, city), region = IFNULL(excluded.region, region), country = IFNULL(excluded.country, country), extra = IFNULL(excluded.extra, extra)');
        const val = (r, k) => (M[k] && r[M[k]] !== null && String(r[M[k]]).trim() !== '' ? String(r[M[k]]).trim() : null);
        let n = 0; db.exec('BEGIN');
        try {
          for (const r of s.prepare(`SELECT * FROM "${t.name}"`).iterate()) {
            const call = val(r, 'call'); if (!call) continue;
            const x = {}; for (const c of rest) if (r[c] !== null && String(r[c]).trim() !== '' && String(r[c]) !== '0') x[c.toLowerCase()] = String(r[c]).trim();
            up.run(call.toUpperCase(), /^(1|-1|y|yes|true)$/i.test(String(val(r, 'qslmgr') || '')) ? 1 : 0, val(r, 'operator'), val(r, 'name'), val(r, 'street'), val(r, 'zip'), val(r, 'city'), val(r, 'region'), val(r, 'country'), Object.keys(x).length ? JSON.stringify(x) : null); n++;
          }
          db.exec('COMMIT');
        } catch (e) { db.exec('ROLLBACK'); throw e; } finally { s.close(); }
        return send(res, 200, { n, columns: M });
      } catch (e) { return send(res, 400, { error: e.message }); } finally { fs.rm(dir, { recursive: true, force: true }, () => {}); }
    }
    // ---------- Affiche › Prédiction de propagation : flux solaire et nombre de taches (NOAA SWPC), gardés 3 h ; à défaut, les valeurs des paramètres
    if (p === '/api/solar' && req.method === 'GET') {
      const f = path.join(DATA, 'solar.json'); let c = {}; try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}
      if (!c.at || Date.now() - c.at > 3 * 3600e3 || u.searchParams.get('force')) {
        try {
          const j = async (url) => (await fetch(url, { signal: AbortSignal.timeout(10000) })).json();
          const fl = await j('https://services.swpc.noaa.gov/json/f107_cm_flux.json'); const last = Array.isArray(fl) ? fl.filter((x) => x.flux).sort((a, b) => String(b.time_tag).localeCompare(String(a.time_tag)))[0] : null;
          let ssn = null; try { const s = await j('https://services.swpc.noaa.gov/json/solar-cycle/observed-solar-cycle-indices.json'); const l = s[s.length - 1]; ssn = l && (l['smoothed_ssn'] > 0 ? l['smoothed_ssn'] : l.ssn); } catch (_) {}
          if (last) { c = { at: Date.now(), flux: Math.round(+last.flux), ssn: ssn !== null ? Math.round(+ssn) : Math.max(0, Math.round((Math.sqrt(93918.4 + 1123.6 * (+last.flux - 63.7)) - 406.37) / 0.5618)), source: 'NOAA SWPC', time: last.time_tag }; fs.writeFileSync(f, JSON.stringify(c)); }
        } catch (e) { c.error = e.message; }
      }
      return send(res, 200, c);
    }
    // ---------- Affiche › Infos statistique rapide : pays, régions, zones et situation DXCC par bande d'un indicatif
    // ---------- DX-Cluster
    if (p === '/api/cluster/stream' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
      res.write(`event: state\ndata: ${JSON.stringify(cluster.state)}\n\n`); res.write(`event: carnet\ndata: ${JSON.stringify({ name: dbName, hello: true })}\n\n`); sseClients.add(res); clearTimeout(autoClose);
      const ping = setInterval(() => res.write(': ping\n\n'), 25000);
      // version PC : plus aucune page ouverte pendant 2 minutes (fenêtre fermée) = programme quitté → carnet fermé
      req.on('close', () => { clearInterval(ping); sseClients.delete(res); if (WINPC && !sseClients.size) { clearTimeout(autoClose); autoClose = setTimeout(() => { if (!sseClients.size && dbName) closeDb(); }, 120e3); autoClose.unref?.(); } }); return;
    }
    // fenêtre Messages DX DXCluster, bouton « 🛰 QO-100 » : spots du skimmer QO-100 de OK1CDJ (qo100.ok1cdj.com, FT8 / FT4 / CW décodés sur le transpondeur),
    // lus par le serveur (une fois par 30 s au plus, quel que soit le nombre de fenêtres) ; QRG = montée en kHz (descente − 8 089 500 kHz), comme dans le carnet
    // Options › Synchronisation listes : état des listes de références, mise à jour à la demande ; recherche d'une référence (nom, lieu)
    if (p === '/api/refdata' && req.method === 'GET') return send(res, 200, { lists: refs.summary(), names: Object.fromEntries(REFD.PROGRAMS.map((k) => [k, REFD.SOURCES[k].name])) });
    if (p === '/api/refdata' && req.method === 'POST') { refs.refresh(true).catch(() => {}); await new Promise((ok) => setTimeout(ok, 300)); return send(res, 200, { lists: refs.summary() }); }
    if (p === '/api/refdata/search' && req.method === 'GET') { const pr = String(u.searchParams.get('prog') || '').toUpperCase(); if (!REFD.SOURCES[pr]) return send(res, 400, { error: 'programme inconnu' });
      return send(res, 200, { list: refs.search(pr, String(u.searchParams.get('q') || ''), String(u.searchParams.get('hint') || ''), Math.min(500, +u.searchParams.get('n') || 100)) }); }
    // Options › Recherche des activateurs (POTA, WWFF, SOTA, LLOTA, BOTA…) : activations en cours lues chez les programmes (et Spothole), seulement pendant qu'une fenêtre les demande
    if (p === '/api/xota/spots' && req.method === 'GET') { xota.want(); return send(res, 200, { spots: xota.list().map((x) => ({ call: x.call, prog: x.prog, ref: x.ref, rn: x.rn, f: x.f, m: x.m, at: x.at })), status: xota.status() }); }
    if (p === '/api/qo100/spots' && req.method === 'GET') {
      try { if (!QO100SK.at || Date.now() - QO100SK.at > 30000) {
          const r = await fetch('https://qo100.ok1cdj.com/api/spots?limit=250', { headers: { 'User-Agent': `SWISSLOG-Web/${VERSION} (ON6DP)`, Accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
          if (!r.ok) throw new Error('qo100.ok1cdj.com : HTTP ' + r.status); const j = await r.json(); if (!Array.isArray(j)) throw new Error('qo100.ok1cdj.com : réponse inattendue');
          // la même station est décodée toutes les 15 s : on garde son dernier décodage par mode
          const seen = new Set(), out = []; for (const x of j.sort((a, b) => (b.ts || 0) - (a.ts || 0))) { if (!x || !x.call) continue; const k = x.call + '|' + x.mode; if (seen.has(k)) continue; seen.add(k); out.push(x); }
          QO100SK = { at: Date.now(), list: out.reverse() }; }
        let n = 0; const spots = QO100SK.list.map((x) => { const d = new Date(x.ts || Date.now()), up = (Number(x.rfHz) || 10489540000) / 1000 - 8089500, snr = Number(x.snr);
          return enrichSpot({ id: 900000000 + (++n), de: 'QO-100 SK', qrg: Math.round(up * 100) / 100, call: String(x.call).toUpperCase(), comment: `${x.mode || ''} ${isFinite(snr) ? (snr >= 0 ? '+' : '') + snr + ' dB' : ''}  ${x.msg || ''}`.replace(/\s+$/, ''),
            time: d.toISOString().slice(11, 13) + d.toISOString().slice(14, 16), grid: x.grid || '' }); });
        return send(res, 200, { at: QO100SK.at, spots, source: 'qo100.ok1cdj.com' }); }
      catch (e) { return send(res, 502, { error: e.message }); } }
    if (p === '/api/cluster/spots' && req.method === 'GET') { const n = Math.min(2000, +(u.searchParams.get('n') || 300)); return send(res, 200, { state: cluster.state, spots: cluster.spots.slice(-n).map(enrichSpot), lists: { lotw: userLists.lotw.size, eqsl: userLists.eqsl.size } }); }
    if (p === '/api/cluster/lines' && req.method === 'GET') return send(res, 200, { state: cluster.state, lines: cluster.lines.slice(-500) });
    // FlexRadio (SmartSDR) : connexion TCP du serveur à la radio du réseau local ; le navigateur lit l'état et envoie les réglages (Interface Transceiver)
    if (p === '/api/flex/connect' && req.method === 'POST') { const b = JSON.parse((await readBody(req, 2000)).toString('utf8') || '{}'); const ok = flex.connect(b.host, b.port); return send(res, ok ? 200 : 400, ok ? { ok: true } : { error: flex.err }); }
    if (p === '/api/flex/state' && req.method === 'GET') return send(res, 200, flex.state());
    if (p === '/api/flex/set' && req.method === 'POST') { const b = JSON.parse((await readBody(req, 2000)).toString('utf8') || '{}'); const v = +b.v ? 1 : 0;
      if (+b.hz > 0) flex.tune(v, +b.hz); if (b.mode) flex.mode(v, b.mode); if (b.tx !== undefined) flex.tx(+b.tx ? 1 : 0); return send(res, 200, flex.state()); }
    if (p === '/api/flex/disconnect' && req.method === 'POST') { flex.close(); return send(res, 200, { ok: true }); }
    if (p === '/api/wsjtx' && req.method === 'GET') {
      const since = Date.now() - 5 * 60e3;
      return send(res, 200, { conf: wsjtxConf(), port: wsjtx.port, error: wsjtx.error, logState: udplog.state, n1mm: n1mmConf(), instances: wsList(), decodes: [...wsjtx.inst.values()].flatMap((i) => i.decodes.filter((d) => d.at > since)).map(enrichDecode) });
    }
    if (p === '/api/wsjtx/conf' && req.method === 'PUT') {
      const b = JSON.parse((await readBody(req)).toString('utf8')), o = wsjtxConf(), pt = (x, d) => Math.max(1024, Math.min(65535, +x || d)), s = (x) => String(x ?? '').trim().slice(0, 200);
      const c = { ...o, enabled: !!b.enabled, port: pt(b.port, 2237) };
      for (const k of ['ip', 'rip', 'prog']) if (b[k] !== undefined) c[k] = s(b[k]); for (const k of ['redirect', 'auto']) if (b[k] !== undefined) c[k] = !!b[k]; if (b.rport !== undefined) c.rport = pt(b.rport, 2333);
      if (Array.isArray(b.slots)) c.slots = o.slots.map((d, i) => { const x = b.slots[i] || {}; return { on: !!x.on, ip: s(x.ip), port: +x.port ? pt(x.port, 0) : 0, tcp: i === 0 && !!x.tcp, prog: s(x.prog), auto: !!x.auto }; });
      fs.writeFileSync(WSJTX_FILE, JSON.stringify(c)); wsjtx.configure(c); udplogApply(); await new Promise((ok) => setTimeout(ok, 250)); return send(res, 200, { conf: c, port: wsjtx.port, error: wsjtx.error, logState: udplog.state });
    }
    if (p === '/api/swisslog-releases' && req.method === 'GET') return send(res, 200, u.searchParams.get('refresh') ? await swup.check() : swup.info());
    if (p === '/api/swisslog-releases' && req.method === 'PUT') { const b = JSON.parse((await readBody(req)).toString('utf8')); return send(res, 200, swup.setBase(b.base)); }
    if (p === '/api/qslsync/start' && req.method === 'POST') { const b = JSON.parse((await readBody(req)).toString('utf8')), kind = b.kind === 'eqsl' ? 'eqsl' : 'lotw';
      const ok = { lotw: ['get', 'import', 'export', 'sign', 'upload', 'status'], eqsl: ['get', 'wait', 'upload', 'import', 'end'] }[kind], steps = (b.steps || []).filter((s) => ok.includes(s));
      try { const j = qsync.start(kind, steps.length ? steps : ok, b.opts || {}); return send(res, 200, { id: j.id }); } catch (e) { return send(res, 409, { error: e.message, job: e.job }); } }
    // synchronisation LoTW / eQSL déjà en cours (fenêtre rouverte) : la fenêtre se raccroche à son journal
    if (p === '/api/qslsync/running' && req.method === 'GET') { const k = u.searchParams.get('kind') === 'eqsl' ? 'eqsl' : 'lotw', j = qsync.running(k), l = j ? null : qsync.lastDone(k); return send(res, 200, j ? { id: j.id, step: j.step } : l ? { last: l.id } : {}); }
    m = p.match(/^\/api\/qslsync\/job\/(\w+)$/);
    if (m) { const j = qsync.job(m[1]); if (!j) return send(res, 404, { error: 'tâche inconnue' }); if (req.method === 'DELETE') { if (!j.done) j.abort(); return send(res, 200, { ok: true }); }
      return send(res, 200, { kind: j.kind, step: j.step, done: j.done, pct: j.pct, log: j.log, cnt: j.cnt, total: j.total, result: j.result, title: j.title, errors: j.errors.slice(0, 2000), fixed: (j.fixed || []).slice(-5000), qsl: j.qsl.slice(-2000), files: j.files, manual: !!j.manual, exported: (j.exported || []).map((e) => ({ name: e.name, station: e.station, n: e.ids.length, sent: !!e.sent })) }); }
    // Outils › Table Information › Création / Supprime : tables INF_… de la base des statistiques
    if (p === '/api/inftable') {
      const s = sdbOpen(), name = String(u.searchParams.get('name') || '').trim(); if (!/^INF_[A-Za-z0-9_]{1,60}$/.test(name)) return send(res, 400, { error: 'Nom de table invalide (INF_…)' });
      const real = (s.prepare("SELECT name FROM sqlite_master WHERE type='table' AND UPPER(name)=UPPER(?)").get(name) || {}).name;
      if (req.method === 'GET') { if (!real) return send(res, 200, { exists: false, columns: [] }); return send(res, 200, { exists: true, name: real, columns: s.prepare(`PRAGMA table_info("${real}")`).all().map((c) => ({ name: c.name, type: c.type })), count: s.prepare(`SELECT COUNT(*) n FROM "${real}"`).get().n }); }
      if (req.method === 'DELETE') { if (!real) return send(res, 404, { error: 'table introuvable' }); s.exec(`DROP TABLE "${real}"`); return send(res, 200, { ok: true }); }
    }
    // Outils › Table Information › Export / Import / Edition : lignes d'une table INF_… (édition, export CSV, import)
    if (p.startsWith('/api/inftable/') && p !== '/api/inftable/create') {
      const s = sdbOpen(), name = String(u.searchParams.get('name') || ''), real = (s.prepare("SELECT name FROM sqlite_master WHERE type='table' AND UPPER(name)=UPPER(?) AND name LIKE 'INF\\_%' ESCAPE '\\'").get(name) || {}).name;
      if (!real) return send(res, 404, { error: 'table d’information introuvable' });
      const cols = s.prepare(`PRAGMA table_info("${real}")`).all().map((c) => c.name), Q = (c) => '"' + c.replace(/"/g, '') + '"';
      if (p === '/api/inftable/rows' && req.method === 'GET') {
        const lim = Math.min(5000, +u.searchParams.get('limit') || 1000), off = Math.max(0, +u.searchParams.get('offset') || 0), f = String(u.searchParams.get('q') || '').trim();
        const w = f ? `WHERE ${cols.map((c) => `CAST(${Q(c)} AS TEXT) LIKE :f`).join(' OR ')}` : '', a = f ? { f: '%' + f + '%' } : {};
        return send(res, 200, { name: real, columns: cols, total: s.prepare(`SELECT COUNT(*) n FROM ${Q(real)} ${w}`).get(a).n, rows: s.prepare(`SELECT rowid AS _rid, * FROM ${Q(real)} ${w} ORDER BY ${Q(cols[0])}, rowid LIMIT ${lim} OFFSET ${off}`).all(a).map((r) => [r._rid, ...cols.map((c) => r[c])]) });
      }
      if (p === '/api/inftable/row') {
        const b = req.method === 'DELETE' ? {} : JSON.parse((await readBody(req)).toString('utf8')), rid = +u.searchParams.get('rowid');
        if (req.method === 'DELETE') { s.prepare(`DELETE FROM ${Q(real)} WHERE rowid=?`).run(rid); return send(res, 200, { ok: true }); }
        const vals = cols.map((c) => (b[c] === '' || b[c] === undefined ? null : b[c]));
        if (req.method === 'PUT') { s.prepare(`UPDATE ${Q(real)} SET ${cols.map((c) => Q(c) + '=?').join(',')} WHERE rowid=?`).run(...vals, rid); return send(res, 200, { ok: true }); }
        if (req.method === 'POST') { const r = s.prepare(`INSERT INTO ${Q(real)} (${cols.map(Q).join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...vals); return send(res, 200, { rowid: Number(r.lastInsertRowid) }); }
      }
      if (p === '/api/inftable/export' && req.method === 'GET') {
        const esc = (x) => { x = x == null ? '' : String(x); return /[;"\r\n]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x; };
        const body = [cols.join(';'), ...s.prepare(`SELECT * FROM ${Q(real)}`).all().map((r) => cols.map((c) => esc(r[c])).join(';'))].join('\r\n') + '\r\n';
        return send(res, 200, Buffer.from('﻿' + body, 'utf8'), 'text/csv; charset=utf-8', { 'Content-Disposition': `attachment; filename="${real}.csv"` });
      }
      if (p === '/api/inftable/import' && req.method === 'POST') {
        const b = JSON.parse((await readBody(req, 60e6)).toString('utf8')), lines = String(b.text || '').replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
        const d = lines[0] && lines[0].includes('\t') ? '\t' : lines[0] && lines[0].split(';').length >= lines[0].split(',').length ? ';' : ',';
        const split = (l) => { const o = []; let c = '', q = false; for (let i = 0; i < l.length; i++) { const ch = l[i]; if (ch === '"') { if (q && l[i + 1] === '"') { c += '"'; i++; } else q = !q; } else if (ch === d && !q) { o.push(c); c = ''; } else c += ch; } o.push(c); return o.map((x) => x.trim()); };
        const head = lines.length ? split(lines[0]).map((x) => x.toUpperCase()) : [], hasHead = cols.every((c) => head.includes(c.toUpperCase()));
        const idx = hasHead ? cols.map((c) => head.indexOf(c.toUpperCase())) : cols.map((_, i) => i);
        const ins = s.prepare(`INSERT INTO ${Q(real)} (${cols.map(Q).join(',')}) VALUES (${cols.map(() => '?').join(',')})`); let n = 0;
        s.exec('BEGIN'); try { if (b.replace !== false) s.exec(`DELETE FROM ${Q(real)}`); for (const l of lines.slice(hasHead ? 1 : 0)) { const c = split(l); ins.run(...idx.map((k) => (c[k] === undefined || c[k] === '' ? null : c[k]))); n++; } s.exec('COMMIT'); }
        catch (e) { s.exec('ROLLBACK'); return send(res, 400, { error: e.message }); }
        return send(res, 200, { n, header: hasHead });
      }
    }
    if (p === '/api/inftable/create' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req, 60e6)).toString('utf8')), s = sdbOpen(), name = String(b.name || '').trim().toUpperCase();
      if (!/^INF_[A-Z0-9_]{1,60}$/.test(name)) return send(res, 400, { error: 'Nom de table invalide : il doit commencer par INF_' });
      const fields = (b.fields || []).filter((f) => f && /^[A-Za-z_][A-Za-z0-9_]{0,60}$/.test(String(f.name || '').trim())).slice(0, 200);
      if (!fields.length) return send(res, 400, { error: 'Aucun champ défini (Développe propose les champs de la source)' });
      const T = { Texte: 'TEXT', Entier: 'INTEGER', Décimal: 'REAL', Date: 'TEXT', Logique: 'INTEGER' };
      const real = (s.prepare("SELECT name FROM sqlite_master WHERE type='table' AND UPPER(name)=UPPER(?)").get(name) || {}).name;
      if (real && !b.replace) return send(res, 409, { error: `La table ${real} existe déjà`, exists: true });
      const delim = b.delimiter === 'tab' ? '\t' : String(b.delimiter || ';').slice(0, 1), lines = String(b.text || '').split(/\r?\n/).filter((l) => l.trim());
      const split = (l) => { const out = []; let cur = '', qq = false; for (const ch of l) { if (ch === '"') qq = !qq; else if (ch === delim && !qq) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out.map((x) => x.trim()); };
      const head = lines.length ? split(lines[0]).map((x) => x.toUpperCase()) : [], skip = fields.every((f, i) => head[i] === String(f.name).toUpperCase()) ? 1 : 0;
      const errors = []; let n = 0;
      s.exec('BEGIN');
      try {
        if (real) s.exec(`DROP TABLE "${real}"`);
        s.exec(`CREATE TABLE "${name}" (${fields.map((f) => `"${f.name}" ${T[f.type] || 'TEXT'}`).join(', ')})`);
        if (b.key && fields.some((f) => f.name.toUpperCase() === String(b.key).toUpperCase())) s.exec(`CREATE INDEX "I_${name}_KEY" ON "${name}"("${b.key}")`);
        const ins = s.prepare(`INSERT INTO "${name}" VALUES (${fields.map(() => '?').join(',')})`);
        lines.slice(skip).forEach((l, i) => { const c = split(l); if (c.length < fields.length && errors.length < 500) errors.push({ line: i + 1 + skip, msg: `${c.length} valeur(s) au lieu de ${fields.length}` });
          ins.run(...fields.map((f, k) => { const x = c[k] ?? ''; if (x === '') return null; if (f.type === 'Entier' || f.type === 'Logique') return Number.isFinite(+x) ? Math.trunc(+x) : null; if (f.type === 'Décimal') return Number.isFinite(+x.replace(',', '.')) ? +x.replace(',', '.') : null; return f.len ? x.slice(0, +f.len) : x; })); n++; });
        s.exec('COMMIT');
      } catch (e) { s.exec('ROLLBACK'); return send(res, 400, { error: e.message }); }
      return send(res, 200, { name, n, errors });
    }
    // Aide › Nouveautés de la version : mise à jour automatique des données Swisslog
    if (p === '/api/autoupdate') {
      if (TENANT) return send(res, 403, { error: 'réservé à l’administrateur' });
      if (req.method === 'PUT') { const b = JSON.parse((await readBody(req)).toString('utf8')), c = autoConf(); c.enabled = !!b.enabled; autoSave(c); return send(res, 200, { ...c, running: !!autoRunning }); }
      if (req.method === 'POST') { const c = autoConf(); c.url = baseUrl(req); autoSave(c); autoUpdate('manuel').catch(() => {}); return send(res, 200, { ...c, running: true }); }
      return send(res, 200, { ...autoConf(), running: !!autoRunning });
    }
    if (p === '/api/awinfo' && req.method === 'GET') { try { return send(res, 200, awinfoList()); } catch (e) { return send(res, 200, []); } }
    if (p === '/api/awinfo' && req.method === 'POST') { const b = JSON.parse((await readBody(req)).toString('utf8')); try { const l = b.all ? awinfoList().map((x) => x.table) : (b.tables || []); return send(res, 200, { id: awinfoUpdate(l).id }); } catch (e) { return send(res, 409, { error: e.message }); } }
    if (p === '/api/memberstats' && req.method === 'GET') { try { return send(res, 200, memberDefsAll()); } catch (e) { return send(res, 200, []); } }
    if (p === '/api/memberstats' && req.method === 'POST') { const b = JSON.parse((await readBody(req)).toString('utf8')); try { return send(res, 200, { id: memberUpdate((b.names || []).map(String)).id }); } catch (e) { return send(res, 409, { error: e.message }); } }
    if (p === '/api/awards' && req.method === 'GET') return send(res, 200, awardList());
    if (p === '/api/award' && req.method === 'GET') { try { return send(res, 200, awardData(u.searchParams.get('repid'))); } catch (e) { return send(res, 400, { error: e.message }); } }
    if (p === '/api/award/status' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req)).toString('utf8')), repid = +b.repid, ids = (b.ids || []).map(Number).filter(Boolean), today = new Date().toISOString().slice(0, 10);
      if (!repid || !ids.length) return send(res, 400, { error: 'aucun QSO' });
      const up = db.prepare('INSERT INTO award_ctrl(repid, qso, status, submit, credit) VALUES(?,?,?,?,?) ON CONFLICT(repid, qso) DO UPDATE SET status=excluded.status, submit=COALESCE(excluded.submit, award_ctrl.submit), credit=COALESCE(excluded.credit, award_ctrl.credit)'), del = db.prepare('DELETE FROM award_ctrl WHERE repid=? AND qso=?');
      const st = { select: 10, submit: 11, credit: 12, reject: 13 }[b.action];
      db.exec('BEGIN'); try { for (const id of ids) { if (b.action === 'delete') del.run(repid, id); else if (st) up.run(repid, id, st, st >= 11 ? b.date || today : null, st === 12 ? b.date || today : null); } db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
      return send(res, 200, { n: ids.length });
    }
    if (p === '/api/spain' && req.method === 'POST') { const b = JSON.parse((await readBody(req)).toString('utf8')); try { return send(res, 200, { id: spainSync(b.kind === 'tpea' ? 'tpea' : 'dme').id }); } catch (e) { return send(res, 409, { error: e.message }); } }
    if (p === '/api/castle' && req.method === 'POST') { const b = JSON.parse((await readBody(req)).toString('utf8')); try { return send(res, 200, { id: castleSync(!!b.toNational).id }); } catch (e) { return send(res, 409, { error: e.message }); } }
    // Options › Carnets de trafic en ligne › CLUBLOG › « Tester le Token » : 3 petites lectures, pour savoir si c'est le token ou Club Log
    if (p === '/api/hamlogon/status' && req.method === 'GET') return send(res, 200, olog.hloStatus());
    if (p === '/api/hamlogon/link' && req.method === 'POST') { try { return send(res, 200, await olog.hloLink(`${stationCall()} — SWISSLOG Web`)); } catch (e) { return send(res, 502, { error: e.message }); } }
    if (p === '/api/hamlogon/test' && req.method === 'POST') { try { return send(res, 200, { lines: await olog.hloTest() }); } catch (e) { return send(res, 200, { lines: ['✖ ' + e.message] }); } }
    if (p === '/api/hamlogon/unlink' && req.method === 'POST') return send(res, 200, { msg: await olog.hloUnlink() });
    if (p === '/api/qrz/test' && req.method === 'POST') return send(res, 200, { lines: await olog.qrzTest() });
    if (p === '/api/hamlog/test' && req.method === 'POST') return send(res, 200, { lines: await olog.hleTest() });
    if (p === '/api/secret/reveal' && req.method === 'POST') { // seulement sans page de connexion (installation locale) ; sinon traité plus haut, avec le mot de passe
      if (TENANT || auth.enabled) return send(res, 403, { error: 'Mot de passe de connexion à SWISSLOG Web requis', need: 'password' });
      const [code, body] = revealSecret(JSON.parse((await readBody(req, 4000)).toString('utf8') || '{}'), DATA, null); return send(res, code, body); }
    if (p === '/api/qo100dx/test' && req.method === 'POST') return send(res, 200, { lines: await olog.qo100Test() });
    // fichier .adi déjà converti pour QO-100 Dx Club (à charger soi-même sur qo100dx.club › Upload Log) : QSO QO-100, tous ou pas encore envoyés, fourchette de dates
    if (p === '/api/qo100dx/adif' && req.method === 'GET') {
      const w = [QO_SQL], a = {}; if (u.searchParams.get('new') === '1') w.push("IFNULL(json_extract(CASE WHEN json_valid(extra) THEN extra END, '$.app_swl_qo100dx_qso_upload_status'), '') <> 'Y'");
      if (u.searchParams.get('from')) { w.push('qso_date >= :f'); a.f = u.searchParams.get('from'); } if (u.searchParams.get('to')) { w.push('qso_date <= :t'); a.t = u.searchParams.get('to'); }
      const rows = db.prepare(`SELECT * FROM qso WHERE ${w.join(' AND ')} ORDER BY qso_date, time_on`).all(a), def = { myGrid: stationGrid(), call: stationCall() };
      const body = `QO-100 Dx Club - SWISSLOG Web v${VERSION} - ${rows.length} QSO\n<ADIF_VER:5>3.1.4 <PROGRAMID:13>SWISSLOG Web <EOH>\n` + rows.map((q) => qo100Record(q, def)).join('');
      return send(res, 200, body, 'text/plain; charset=us-ascii', { 'Content-Disposition': `attachment; filename="qo100dx-${stationCall()}-${new Date().toISOString().slice(0, 10)}.adi"`, 'X-Count': String(rows.length) });
    }
    if (p === '/api/hamqth/test' && req.method === 'POST') { let b = {}; try { b = JSON.parse((await readBody(req, 2000)).toString('utf8') || '{}'); } catch (_) {} return send(res, 200, { lines: await olog.hamqthTest(b) }); }
    if (p === '/api/clublog/test' && req.method === 'POST') {
      const c = olog.conf().clublog; if (!c.token) return send(res, 200, { lines: ['✖ Aucun Token enregistré (collez-le, puis OK, puis refaites le test).'] });
      const api = olog.clublogApi(c), owner = String(c.call || MY_CALL).toUpperCase(), lines = [`Indicatif du compte : ${owner}`];
      const t = async (label, fn) => { try { const r = await fn(); lines.push('✔ ' + label + (r ? ' — ' + r : '')); } catch (e) { lines.push(`✖ ${label} — HTTP ${e.status || '?'} : ${e.message}` + (e.reqId ? ` [request id ${e.reqId}]` : '') + (e.raw ? `\n     réponse brute : ${e.raw.replace(/\s+/g, ' ').slice(0, 300)}` : '')); } };
      lines.push(`Heure du test : ${new Date().toISOString().replace('T', ' ').slice(0, 19)} UTC — programme ${olog.product || 'SWISSLOG-Web'}`);
      await t('Token reconnu (GET /me/usage)', async () => { const u = await api.req('GET', '/me/usage'); const s = JSON.stringify(u || {}); return s.length > 160 ? s.slice(0, 160) + '…' : s; });
      await t('Recherche DXCC (GET /dxcc/lookup?call=G7VJR)', async () => { const r = await api.req('GET', '/dxcc/lookup?call=G7VJR'); return JSON.stringify(r || {}).slice(0, 120); });
      await t(`Confirmations de ${owner} (GET /logs/${owner}/matches, 1 ligne)`, async () => { const r = await api.req('GET', `/logs/${encodeURIComponent(owner)}/matches?` + new URLSearchParams({ since: new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10), limit: '1' })); return 'réponse reçue'; });
      lines.push(lines.some((l) => l.startsWith('✖') && /HTTP 5\d\d/.test(l)) ? '→ Une erreur « HTTP 5xx » vient du serveur de Club Log (panne de leur côté) : signalez-la à leur helpdesk avec ces lignes.' : lines.some((l) => /HTTP 40[13]/.test(l)) ? '→ Token refusé, ou indicatif pas rattaché à ce compte Club Log.' : '→ Tout répond.');
      return send(res, 200, { lines });
    }
    // Outils › Club Log › Traiter le fichier ADIF OQRS (comme Swisslog 7) : téléchargement du fichier OQRS (getadif.php, type=dxqsl) et traitement.
    //  QSL_SENT = Q : QSL demandée pas encore envoyée → Action QSL = OQRSBureau (QSL_SENT_VIA contient B) ou OQRSDirect (D) ; QSL_SENT = Y : « QSL envoyée » cochée
    if (p === '/api/clublog/oqrs/download' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req, 2000)).toString('utf8') || '{}'), call = String(b.call || '').toUpperCase().trim();
      if (!/^[A-Z0-9/]{3,15}$/.test(call)) return send(res, 400, { error: 'Choisissez l’indicatif' });
      if (!dbName) return send(res, 400, { error: 'Ouvrez d’abord un carnet' });
      const c = OL(dbName).conf().clublog || {};
      if (!c.email || !c.password) return send(res, 400, { error: 'Club Log : pour télécharger le fichier OQRS, remplissez l’e-mail et le mot de passe d’application Club Log dans Options › Carnets de trafic en ligne › CLUBLOG (ou chargez le fichier OQRS téléchargé depuis Club Log).' });
      const body = new URLSearchParams({ email: c.email, password: c.password, call, type: 'dxqsl', adifmode: '0' }); if (c.apikey) body.set('api', c.apikey);
      let r, tx; try { r = await fetch('https://clublog.org/getadif.php', { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': `SWISSLOG-Web/${VERSION}` }, signal: AbortSignal.timeout(60000) }); tx = await r.text(); }
      catch (e) { return send(res, 502, { error: 'Club Log : ' + e.message }); }
      if (!r.ok || !/<eoh>|<eor>/i.test(tx)) return send(res, 502, { error: 'Club Log : ' + (r.ok ? (tx.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) || 'aucune donnée') : clublogErr(r.status, tx)) });
      const dir = path.join(DATA, 'clublog'); fs.mkdirSync(dir, { recursive: true });
      const n = `${call.replace(/\//g, '-')}_OQRSQSL_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}.adi`; fs.writeFileSync(path.join(dir, n), tx);
      return send(res, 200, { name: n, n: (tx.match(/<eor>/gi) || []).length });
    }
    if (p === '/api/clublog/oqrs/process' && req.method === 'POST') {
      if (!db) return send(res, 400, { error: 'Ouvrez d’abord un carnet' });
      const b = JSON.parse((await readBody(req, 30e6)).toString('utf8') || '{}');
      let txt = String(b.text || ''); if (!txt && b.name) { const f = path.join(DATA, 'clublog', path.basename(String(b.name))); if (!fs.existsSync(f)) return send(res, 404, { error: 'fichier introuvable' }); txt = fs.readFileSync(f, 'utf8'); }
      const recs = parseAdif(txt); if (!recs.length) return send(res, 400, { error: 'Aucun QSO dans ce fichier : est-ce bien un fichier ADIF OQRS de Club Log ?' });
      const secs = (t) => { const d = String(t || '').replace(/\D/g, '').padEnd(6, '0'); return +d.slice(0, 2) * 3600 + +d.slice(2, 4) * 60 + +d.slice(4, 6); };
      const st = db.prepare("SELECT id, call, qso_date, time_on, band, mode, qsl_sent, extra FROM qso WHERE call = ? AND REPLACE(qso_date, '-', '') = ?");
      const today = new Date().toISOString().slice(0, 10), rows = [], lost = [];
      db.exec('BEGIN');
      try {
        for (const r of recs) {
          const call = String(r.call || '').toUpperCase(), dd = String(r.qso_date || '').replace(/\D/g, '').slice(0, 8), band = String(r.band || '').toLowerCase(), tt = String(r.time_on || '');
          let best = null, bd = 1e9; for (const q of st.all(call, dd)) { if (band && String(q.band || '').toLowerCase() !== band) continue; const d = Math.abs(secs(q.time_on) - secs(tt)); if (d < bd) { bd = d; best = q; } }
          const sent = String(r.qsl_sent || '').toUpperCase(), via = String(r.qsl_sent_via || '').toUpperCase();
          if (!best || (tt && bd > 1800)) { lost.push({ call, date: dd, time: tt, band, mode: r.mode || '' }); continue; }
          let x = {}; try { x = JSON.parse(best.extra || '{}') || {}; } catch (_) {}
          const old = x.app_swisslog_qsl_action || '', row = { id: best.id, call, date: best.qso_date, time: best.time_on, band: best.band, mode: best.mode, old, action: old, sentOld: best.qsl_sent || '', sent: best.qsl_sent || '' };
          if (sent === 'Q') { const act = via.includes('D') ? 'OQRSDirect' : via.includes('B') ? 'OQRSBureau' : old; if (act && act !== old) { x.app_swisslog_qsl_action = act; db.prepare('UPDATE qso SET extra = ? WHERE id = ?').run(JSON.stringify(x), best.id); row.action = act; rows.push(row); } }
          else if (sent === 'Y' && best.qsl_sent !== 'Y') { x.qslsdate = x.qslsdate || today; db.prepare("UPDATE qso SET qsl_sent = 'Y', extra = ? WHERE id = ?").run(JSON.stringify(x), best.id); row.sent = 'Y'; rows.push(row); }
        }
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      return send(res, 200, { read: recs.length, changed: rows, lost });
    }
    if (p === '/api/clublog-matches' && req.method === 'POST') { let b = {}; try { b = JSON.parse((await readBody(req, 2000)).toString('utf8') || '{}'); } catch (_) {} try { return send(res, 200, { id: clublogMatches({ all: !!b.all }).id }); } catch (e) { return send(res, 409, { error: e.message }); } }
    if (p === '/api/clublog-dxcc' && req.method === 'POST') { const b = JSON.parse((await readBody(req)).toString('utf8')); try { return send(res, 200, { id: clublogDxcc(b).id }); } catch (e) { return send(res, 409, { error: e.message }); } }
    if (p === '/api/upload-log' && req.method === 'POST') { const b = JSON.parse((await readBody(req)).toString('utf8'));
      // HAMLOG.ONLINE d'un carnet relié au log en ligne : le log en ligne fait l'envoi (une seule association par compte) ; on suit sa tâche ici
      if (WINPC && b.svc === 'hamlogon' && dbName) { const c = mirrorConf(), P = c.url && c.key ? (c.pairs || []).find((x) => x.local === dbName) : null;
        if (P) { try { return send(res, 200, { id: qsync.run('up_hamlogon', async (j) => {
            const F = (q, o = {}) => mirrorFetch(c, q, { ...o, headers: { 'X-SWL-Carnet': P.remote, ...(o.headers || {}) } });
            j.say(`Carnet relié au log en ligne : c’est le log en ligne (${String(c.url).replace(/^https?:\/\//, '').replace(/\/+$/, '')}, carnet ${P.remote}) qui envoie à HAMLOG.ONLINE…`);
            const r = await F('/api/ext/upload-log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ svc: 'hamlogon', call: b.call, range: b.range, from: b.from, to: b.to, timeout: b.timeout, all: b.all }) });
            if (!r.id) throw new Error(r.error || 'le log en ligne n’a pas lancé l’envoi (mettez-le à jour en 4.15 au moins)');
            let n0 = 0; for (let k = 0; k < 7200 && !j.stop; k++) { await new Promise((ok) => setTimeout(ok, 1500)); let x; try { x = await F('/api/ext/job/' + r.id); } catch (e) { if (k > 5) throw e; continue; }
              for (const l of (x.log || []).slice(n0)) j.say('[log en ligne] ' + String(l).replace(/^\d\d:\d\d:\d\d\s+/, '')); n0 = (x.log || []).length; j.pct = x.pct || 0;
              if (x.done) { for (const e of (x.errors || []).filter((e) => !e.call)) j.errors.push(e); break; } }
            if (j.log.some((l) => /associ/i.test(l) && /ERREUR/.test(l))) j.say(`→ Faites l’association sur le log en ligne : ouvrez ${String(c.url).replace(/\/+$/, '')} dans le navigateur, carnet ${P.remote}, Options › Carnets de trafic en ligne › HAMLOG.ONLINE › 🔗 Associer.`);
            else j.say('Les cases « envoyé à HAMLOG.ONLINE » arrivent sur ce PC avec la synchronisation.'); setTimeout(() => { try { mirrorRun('hamlog.online'); } catch (_) {} }, 2000);
          }).id }); } catch (e) { return send(res, 409, { error: e.message }); } } }
      try { return send(res, 200, { id: bulkUpload(String(b.svc || ''), b).id }); } catch (e) { return send(res, 409, { error: e.message }); } }
    if (p === '/api/qslsync/files' && req.method === 'GET') { const d = qsync.dir(); return send(res, 200, fs.readdirSync(d).filter((f) => /\.adi$/i.test(f)).map((f) => { const st = fs.statSync(path.join(d, f)); return { name: f, size: st.size, date: st.mtime.toISOString() }; }).sort((x, y) => y.date.localeCompare(x.date))); }
    m = p.match(/^\/api\/qslsync\/file\/([\w.-]+\.adi)$/i);
    if (m && req.method === 'GET') { const f = path.join(qsync.dir(), m[1]); if (!fs.existsSync(f)) return send(res, 404, { error: 'fichier introuvable' }); return send(res, 200, fs.readFileSync(f), 'application/octet-stream', { 'Content-Disposition': `attachment; filename="${m[1]}"` }); }
    if (m && req.method === 'POST') { try { return send(res, 200, { n: qsync.markFile(m[1]) }); } catch (e) { return send(res, 400, { error: e.message }); } }
    if (p === '/api/onlinelogs' && req.method === 'GET') { const others = listDbs().filter((x) => x.qsos !== null && x.name !== dbName).map((x) => ({ name: x.name, set: fs.existsSync(olFile(x.name)) }));
      const mc = mirrorConf(), pr = (mc.pairs || []).find((x) => x.local === dbName);
      return send(res, 200, { ...olog.info(), _carnet: dbName, _call: stationCall(), _main: olMain(), _set: fs.existsSync(olFile(dbName)), _others: others,
        _mirror: mc.url && mc.key && pr ? { host: String(mc.url).replace(/^https?:\/\//, '').replace(/\/.*$/, ''), remote: pr.remote || dbName } : null, _share: Math.max(0, olShareUntil() - Date.now()) }); }
    // log en ligne : autoriser pendant 10 minutes un SWISSLOG Web du PC (relié par sa clé) à reprendre les réglages des carnets en ligne
    if (p === '/api/onlinelogs/share' && req.method === 'POST') { const b = JSON.parse((await readBody(req, 200)).toString('utf8') || '{}'), until = b.off ? 0 : Date.now() + 10 * 60000;
      fs.writeFileSync(OLSHARE(), JSON.stringify({ until }), { mode: 0o600 }); return send(res, 200, { share: Math.max(0, until - Date.now()) }); }
    // PC : reprendre les réglages du même carnet sur le log en ligne (mots de passe compris, de serveur à serveur ; jamais montrés au navigateur)
    if (p === '/api/dxspot/test' && req.method === 'POST') { const b = JSON.parse((await readBody(req, 2000)).toString('utf8') || '{}'), o = OL(), s0 = o.conf().dxspot;
      const s1 = { ...s0, host: String(b.host || s0.host || '').trim(), port: +b.port || s0.port, call: String(b.call ?? s0.call ?? '').trim() };
      try { return send(res, 200, { ok: true, msg: await o.dxSpot(s1, {}, o.myCall, true) }); } catch (e) { return send(res, 200, { ok: false, msg: e.message }); } }
    if (p === '/api/onlinelogs/journal' && req.method === 'GET') { if (!Array.isArray(OLJ)) { OLJ = readJson(OLJ_FILE()); if (!Array.isArray(OLJ)) OLJ = []; } const c = u.searchParams.get('carnet'); return send(res, 200, { winpc: WINPC, items: OLJ.filter((x) => !c || x.carnet === c).slice(-300).reverse() }); }
    if (p === '/api/onlinelogs/fromserver' && req.method === 'POST') {
      if (!dbName) return send(res, 409, { error: 'Ouvrez d’abord un carnet' });
      const mc = mirrorConf(), pr = (mc.pairs || []).find((x) => x.local === dbName);
      if (!mc.url || !mc.key || !pr) return send(res, 400, { error: `le carnet ${dbName} n’est pas relié au log en ligne (Fichier › Synchroniser avec le log en ligne)` });
      try { const j = await mirrorFetch(mc, '/api/ext/onlinelogs', { headers: { 'X-SWL-Carnet': pr.remote || dbName } });
        if (j.error || !j.conf || typeof j.conf !== 'object') return send(res, 400, { error: j.error || 'réponse inattendue du log en ligne' });
        const c = olQuiet(j.conf), cur = readJson(olFile(dbName)) || {};
        if (cur.lotw && cur.lotw.tqsl) { c.lotw = c.lotw || {}; c.lotw.tqsl = cur.lotw.tqsl; } else if (c.lotw && !/^[A-Z]:\\/i.test(String(c.lotw.tqsl || ''))) delete c.lotw.tqsl; // chemin de TQSL : celui du PC
        olMain(); OL().writeRaw(c); const hlo = false; // HAMLOG.ONLINE : c'est le log en ligne qui envoie ; son association n'est pas copiée (jeton partagé = révoqué)
        return send(res, 200, { ok: true, from: pr.remote || dbName, n: Object.keys(c).length, hlo }); }
      catch (e) { return send(res, 400, { error: /HTTP 403/.test(e.message) ? 'le log en ligne refuse : cliquez d’abord sur « 🔓 Autoriser le PC (10 min) » dans Options › Carnets de trafic en ligne, sur le log en ligne' : e.message }); } }
    // reprendre les réglages d'un autre carnet (mots de passe compris, côté serveur) — envois automatiques décochés : à recocher après avoir adapté indicatif, pseudo, clé…
    if (p === '/api/onlinelogs/copy' && req.method === 'POST') { const b = JSON.parse((await readBody(req, 2000)).toString('utf8') || '{}');
      if (!NAME_RE.test(b.from || '') || b.from === dbName || !fs.existsSync(olFile(b.from))) return send(res, 404, { error: 'Ce carnet n’a pas de réglages à reprendre' });
      const c = olQuiet(readJson(olFile(b.from)) || {});
      OL().writeRaw(c); return send(res, 200, { ok: true }); }
    if (p === '/api/onlinelogs' && req.method === 'PUT') { olMain(); olog.save(JSON.parse((await readBody(req)).toString('utf8'))); return send(res, 200, olog.info()); }
    if (p === '/api/onlinelogs/onair' && req.method === 'POST') { const b = JSON.parse((await readBody(req)).toString('utf8')); try { return send(res, 200, await olog.onAir(b)); } catch (e) { return send(res, 200, { error: e.message }); } }
    if (p === '/api/n1mm' && req.method === 'PUT') {
      const b = JSON.parse((await readBody(req)).toString('utf8')), c = { enabled: !!b.enabled, port: Math.max(1024, Math.min(65535, +b.port || 12060)) };
      fs.writeFileSync(N1MM_FILE, JSON.stringify(c)); udplogApply(); await new Promise((ok) => setTimeout(ok, 250)); return send(res, 200, { conf: c, logState: udplog.state });
    }
    if (p === '/api/cluster/conf' && req.method === 'GET') return send(res, 200, clusterConf());
    if (p === '/api/cluster/conf' && req.method === 'PUT') {
      const b = JSON.parse((await readBody(req)).toString('utf8')), c = { ...clusterConf() };
      if (b.enabled !== undefined) c.enabled = !!b.enabled;
      if (b.host !== undefined) c.host = String(b.host).trim().replace(/[^\w.\-]/g, '').slice(0, 120);
      if (b.port !== undefined) c.port = Math.max(1, Math.min(65535, +b.port || 7300));
      if (b.call !== undefined) c.call = String(b.call).trim().toUpperCase().replace(/[^A-Z0-9/\-]/g, '').slice(0, 20);
      if (b.commands !== undefined) c.commands = String(b.commands).slice(0, 2000);
      if (b.maxRows !== undefined) c.maxRows = Math.max(50, Math.min(2000, +b.maxRows || 300));
      if (b.sound !== undefined) c.sound = !!b.sound;
      if (b.ccModes !== undefined) c.ccModes = !!b.ccModes;
      if (Array.isArray(b.servers)) { const s = (x, n) => String(x ?? '').trim().slice(0, n), before = (c.servers || []).map((r) => String(r.name).toUpperCase());
        c.servers = b.servers.slice(0, 3000).map((r) => ({ type: s(r.type, 10) || 'DXC', auto: !!r.auto, name: s(r.name, 30), host: s(r.host, 120).replace(/[^\w.\-]/g, ''), desc: s(r.desc, 100), port: Math.max(1, Math.min(65535, +r.port || 7300)), alt: s(r.alt, 120).replace(/[^\w.\-]/g, '') })).filter((r) => r.host);
        // « Départ autom. » : ce serveur devient la connexion du log
        const a = c.servers.find((r) => r.auto); if (a && b.host === undefined) { c.host = a.host; c.port = a.port; }
        // serveurs supprimés : retenus pour qu'une mise à jour de la liste ne les remette pas
        const now = new Set(c.servers.map((r) => String(r.name).toUpperCase())); c.removed = [...new Set([...(c.removed || []).filter((n) => !now.has(n)), ...before.filter((n) => n && !now.has(n))])].slice(-2000); }
      fs.writeFileSync(CLUSTER_FILE, JSON.stringify(c, null, 1)); cluster.configure(c); return send(res, 200, c);
    }
    // « ↻ dxcluster.info » : reprend la liste actuelle des DX-Clusters actifs de l'annuaire
    if (p === '/api/cluster/servers/refresh' && req.method === 'POST') {
      try { const l = await dxclusters.fetchList(), c = { ...clusterConf() }, m = dxclusters.merge(c.servers || [], l, c.removed || []);
        Object.assign(c, { servers: m.servers, listDate: new Date().toISOString().slice(0, 10) }); const s = c.servers.find((r) => r.auto); if (s) Object.assign(c, { host: s.host, port: s.port });
        fs.writeFileSync(CLUSTER_FILE, JSON.stringify(c, null, 1)); if (s) cluster.configure(c);
        return send(res, 200, { ...c, added: m.added, updated: m.updated, found: l.length }); }
      catch (e) { return send(res, 502, { error: e.message }); } }
    if (p === '/api/cluster/send' && req.method === 'POST') { const b = JSON.parse((await readBody(req)).toString('utf8')); return send(res, cluster.write(String(b.text || '').slice(0, 250)) ? 200 : 409, { ok: true, state: cluster.state }); }
    if (p === '/api/cluster/lists' && req.method === 'POST') { await refreshLists(true); return send(res, 200, { lotw: userLists.lotw.size, eqsl: userLists.eqsl.size }); }
    // ---------- Affiche › Carte du Monde : entités DXCC (position, état contacté / confirmé), carrés locator contactés, QTH
    if (p === '/api/worldmap' && req.method === 'GET') {
      const band = u.searchParams.get('band') || '', mode = u.searchParams.get('mode') || '', bands = cfg().bands.map((b) => b[0]);
      let ents = [];
      if (swlctry.ok) {
        const D = swlctry.db(), ll = D.prepare('SELECT LONGITUDE lon, LATITUDE lat FROM CTRY_INFO_TAB WHERE CTRYINFOID = ?');
        ents = swlctry.list('').filter((d) => d.deleted !== 'D').map((d) => { const i = ll.get(d.ctryinfoid) || {}; return { abbr: d.abbr, name: d.name, lat: i.lat, lon: i.lon, st: 0 }; }).filter((e) => Number.isFinite(e.lat) && Number.isFinite(e.lon));
        if (u.searchParams.get('dxcc') !== '0') {
          try { const m = statMatrix.compute({ db, swlctry, statdb, sdb: sdbOpen(), lookupCty, stat: 'DXCC', cols: [{ band: band || 'all', mode: mode || '*', bands: band ? [band] : bands, modes: [mode || '*'] }], deleted: false });
            const st = new Map((m.rows || []).map((r) => [r.key, r.cells ? r.cells[0] : 0])); for (const e of ents) e.st = st.get(e.abbr) || 0; } catch (_) {}
        }
      }
      const W = ["IFNULL(gridsquare, '') <> ''"], A = {}; if (band) { W.push('band = :b'); A.b = band; } if (mode) { W.push('mode = :m'); A.m = mode; }
      const grids = db.prepare(`SELECT upper(substr(gridsquare, 1, 4)) g, COUNT(*) n, MAX(qsl_rcvd = 'Y') c, MAX(lotw_rcvd = 'Y' OR eqsl_rcvd = 'Y') l FROM qso WHERE ${W.join(' AND ')} GROUP BY g`).all(A).filter((r) => /^[A-R]{2}\d{2}$/.test(r.g));
      return send(res, 200, { home: home(), myGrid: stationGrid(), ents, grids, bands, modes: cfg().modes.map((x) => x[0]) });
    }
    // ---------- Affiche › Table de relations croisées (définitions .PVT de Swisslog)
    if (p === '/api/pivots' && req.method === 'GET') {
      const dir = path.join(DATA, 'pivots'); fs.mkdirSync(dir, { recursive: true });
      const list = fs.readdirSync(dir).filter((f) => /\.pvt$/i.test(f)).sort((a, b) => a.localeCompare(b, 'fr'));
      return send(res, 200, { list, funcs: pivot.FUNCS, fields: pivot.FIELDS, bands: cfg().bands });
    }
    if (p === '/api/pivot' && req.method === 'GET') {
      const n = path.basename(String(u.searchParams.get('name') || '')); const f = path.join(DATA, 'pivots', n);
      if (!/\.pvt$/i.test(n) || !fs.existsSync(f)) return send(res, 404, { error: 'définition introuvable' });
      return send(res, 200, { name: n, def: pivot.parsePvt(fs.readFileSync(f, 'latin1')) });
    }
    if (p === '/api/pivot' && (req.method === 'PUT' || req.method === 'DELETE')) {
      const b = req.method === 'PUT' ? JSON.parse((await readBody(req)).toString('utf8')) : { name: u.searchParams.get('name') };
      let n = path.basename(String(b.name || '').trim()).replace(/[^\w .()+\-]/g, '_'); if (!n) return send(res, 400, { error: 'nom manquant' }); if (!/\.pvt$/i.test(n)) n += '.PVT';
      const dir = path.join(DATA, 'pivots'); fs.mkdirSync(dir, { recursive: true }); const f = path.join(dir, n);
      if (req.method === 'DELETE') { try { fs.unlinkSync(f); } catch (_) {} return send(res, 200, { ok: true }); }
      fs.writeFileSync(f, b.text !== undefined ? String(b.text).slice(0, 20000) : pivot.writePvt(b.def), 'latin1'); return send(res, 200, { name: n });
    }
    // Assistant Table de relations croisées › Définit la sélection d'un QSO : listes Mon QTH, Action QSL, modes, bandes (comme Swisslog 7)
    // fichier .PVT tel quel (téléchargement, pour le reprendre dans Swisslog sur le PC)
    if (p === '/api/pivot/file' && req.method === 'GET') {
      const n = path.basename(String(u.searchParams.get('name') || '')), f = path.join(DATA, 'pivots', n);
      if (!/\.pvt$/i.test(n) || !fs.existsSync(f)) return send(res, 404, { error: 'définition introuvable' });
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(n)}` }); return res.end(fs.readFileSync(f));
    }
    if (p === '/api/pivot/selopts' && req.method === 'GET') {
      const X = (k) => `IFNULL(json_extract(CASE WHEN json_valid(extra) THEN extra END, '$.${k}'), '')`, dist = (e) => db.prepare(`SELECT DISTINCT ${e} v FROM qso`).all().map((r) => String(r.v || '')).filter(Boolean);
      const STD = ['Buro', 'Direct', 'Electronic', 'eQSL', 'EURAO', 'LOTW', 'LOTW+eQSL', 'OQRSBureau', 'OQRSDirect', 'Via'];
      return send(res, 200, { myqth: [...new Set(dist(X('my_qth')))].sort((a, b) => a.localeCompare(b, 'fr')), actions: ['', ...[...new Set([...STD, ...dist(X('app_swisslog_qsl_action'))])].sort((a, b) => a.localeCompare(b, 'fr'))],
        modes: cfg().modes.map((m) => m[0]), bands: cfg().bands.map((b) => b[0]) });
    }
    if (p === '/api/pivot/run' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req)).toString('utf8')), d = b.def || {};
      if (!Array.isArray(d.fields) || !d.fields.length) return send(res, 400, { error: 'choisissez au moins un champ pour les lignes' });
      try { return send(res, 200, pivot.run({ db, swlctry, lookupCty, cfg: cfg(), def: { fields: d.fields.slice(0, 4).map(String), pivot: String(d.pivot || ''), calc: String(d.calc || 'CALL'), func: +d.func || 0,
        sums: (d.sums || []).slice(0, 8).map((s) => [String(s[0]), +s[1] || 0]), statistic: String(d.statistic || ''), statField: String(d.statField || ''), bandList: (d.bandList || []).map(Number) }, where: d.sel && typeof d.sel === 'object' ? qslprintWhere(d.sel) : null })); }
      catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (p === '/api/quickinfo' && req.method === 'GET') {
      const call = String(u.searchParams.get('call') || '').toUpperCase().trim(); if (!call) return send(res, 400, { error: 'indicatif manquant' });
      const t = swlctry.ok ? swlctry.test(call, new Date().toISOString().slice(0, 10)) : null;
      const bands = cfg().bands.map((b) => b[0]);
      let dx = null;
      if (t && t.found) {
        const m = statMatrix.compute({ db, swlctry, statdb, sdb: sdbOpen(), lookupCty, stat: 'DXCC', cols: bands.map((b) => ({ band: b, mode: '*', bands: [b], modes: ['*'] })), deleted: true, only: t.dxcc.abbr });
        const r = m.rows.find((x) => x.key === t.dxcc.abbr); dx = r && r.cells ? r.cells : bands.map(() => 0);
      }
      const last = db.prepare("SELECT gridsquare FROM qso WHERE call = ? AND gridsquare IS NOT NULL AND gridsquare <> '' ORDER BY qso_date DESC LIMIT 1").get(call);
      return send(res, 200, { call, found: !!(t && t.found), dxcc: t && t.found ? t.dxcc : null, regions: t && t.found ? t.regions : [], info: t && t.found ? t.info : null, pfx: wpxPrefix(call), bands, dxBands: dx, grid: last ? last.gridsquare : null, myGrid: stationGrid() });
    }
    // ---------- Affiche › Statistique (nouveau) : tableau par bande / mode
    if (p === '/api/stat-matrix' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req)).toString('utf8'));
      const cols = (Array.isArray(b.cols) ? b.cols : []).slice(0, 400).map((c) => ({ band: String(c.band || ''), mode: String(c.mode || ''), bands: (c.bands || []).map(String), modes: (c.modes || []).map(String) })).filter((c) => c.bands.length && c.modes.length);
      if (!cols.length) return send(res, 400, { error: 'Choisissez au moins une bande et un mode' });
      try { return send(res, 200, statMatrix.compute({ db, swlctry, statdb, sdb: sdbOpen(), lookupCty, stat: b.stat, cols, deleted: !!b.deleted })); } catch (e) { return send(res, 400, { error: e.message }); }
    }
    // ---------- Statistique : clic sur une case → les QSO de cette référence pour cette bande / ce mode
    if (p === '/api/stat-qsos' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req)).toString('utf8')), c = b.col || {};
      const col = { band: String(c.band || ''), mode: String(c.mode || ''), bands: (c.bands || []).map(String), modes: (c.modes || []).map(String) };
      if (!b.key || !col.bands.length || !col.modes.length) return send(res, 400, { error: 'case inconnue' });
      try {
        const m = statMatrix.compute({ db, swlctry, statdb, sdb: sdbOpen(), lookupCty, stat: b.stat, cols: [col], deleted: true, only: String(b.key).toUpperCase(), collect: 0 });
        const ids = m.ids.slice(0, 5000), rows = [];
        const st = db.prepare('SELECT * FROM qso WHERE id = ?');
        for (const id of ids) { const q = st.get(id); if (q) rows.push(q); }
        rows.sort((x, y) => (x.qso_date + x.time_on).localeCompare(y.qso_date + y.time_on));
        return send(res, 200, { rows, eqslAg: rows.map((q) => userLists.eqsl.has(String(q.call).toUpperCase())) });
      } catch (e) { return send(res, 400, { error: e.message }); }
    }
    // ---------- Edite › Définit les Statistiques (Crée / Modifie définition des statistiques)
    if (p === '/api/statdef' && req.method === 'GET') {
      const d = sdbOpen(), type = u.searchParams.get('type') === 'S' ? 'S' : 'P';
      const fields = [...new Set([...statdb.defRows(d, 'S'), ...statdb.defRows(d, 'P')].map((r) => r.FIELD).filter(Boolean))].sort();
      return send(res, 200, { type, rows: statdb.defRows(d, type), tables: statdb.infoTables(d), fields });
    }
    if (p === '/api/statdef' && req.method === 'PUT') {
      try { const b = JSON.parse((await readBody(req)).toString('utf8')); return send(res, 200, statdb.saveDefRow(sdbOpen(), b.type === 'S' ? 'S' : 'P', b.row || {}, b.oldId)); }
      catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (p === '/api/statdef' && req.method === 'DELETE') { statdb.deleteDef(sdbOpen(), u.searchParams.get('type') === 'S' ? 'S' : 'P', u.searchParams.get('statid')); return send(res, 200, { ok: true }); }
    if (p === '/api/statdef/table' && req.method === 'GET') return send(res, 200, statdb.tableRows(sdbOpen(), u.searchParams.get('name') || '', +(u.searchParams.get('limit') ?? 5000)));

    // ---------- statistiques : Fichier › Importe / Exporte Statistiques
    if (p === '/api/statdb' && req.method === 'GET') return send(res, 200, statInfo());
    if (p === '/api/dxnews' && req.method === 'GET') { const c = await dxnewsGet(), today = new Date().toISOString().slice(0, 10), lim = new Date(Date.now() + 45 * 86400e3).toISOString().slice(0, 10);
      // en cours, puis à venir dans les 45 jours
      const items = (c.items || []).filter((x) => x.end >= today && x.start <= lim).map((x) => ({ ...x, active: x.start <= today })).sort((a, b) => (b.active - a.active) || a.start.localeCompare(b.start));
      return send(res, 200, { items, at: c.at || null, error: c.error || null, source: 'NG3K', url: 'https://www.ng3k.com/Misc/adxo.html' }); }
    if (p === '/api/refcheck' && req.method === 'POST') { refCheck('ouverture'); return send(res, 200, { ok: true }); }
    if (p === '/api/statdb/update-online' && req.method === 'POST') { try { await statUpdateOnline(); return send(res, 200, { ok: true }); } catch (e) { return send(res, 409, { error: e.message }); } }
    if (p === '/api/statdb/version' && req.method === 'GET') return send(res, 200, statVersion());
    if (p === '/api/statdb/def' && req.method === 'GET') return send(res, 200, statdb.describe(sdbOpen(), u.searchParams.get('name') || '', u.searchParams.get('type') || undefined));
    if (p === '/api/statdb/import' && req.method === 'POST') {
      if (statJob && statJob.phase !== 'terminé' && statJob.phase !== 'erreur') return send(res, 409, { error: 'Chargement de la base des statistiques en cours' });
      const b = JSON.parse((await readBody(req, 800 * 1024 * 1024)).toString('utf8'));
      return send(res, 200, statdb.importStat(sdbOpen(), b));
    }
    if (p === '/api/statdb/export' && req.method === 'GET') {
      const name = u.searchParams.get('name') || '', what = u.searchParams.get('what') || 'ins';
      const f = statdb.findDef(sdbOpen(), name, u.searchParams.get('type') || undefined);
      if (!f) return send(res, 404, { error: 'statistique inconnue : ' + name });
      const fname = String(u.searchParams.get('file') || (f.def.NAME + (what === 'info' ? '.txt' : '.INS'))).replace(/[^\w.\- ]/g, '_');
      const disp = { 'Content-Disposition': `attachment; filename="${fname}"` };
      if (what === 'ins') return send(res, 200, statdb.toIns(f, u.searchParams.get('type') || f.type), 'text/plain; charset=utf-8', disp);
      const t = statdb.describe(sdbOpen(), f.def.NAME, f.type).table;
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...disp });
      for (const line of statdb.infoLines(sdbOpen(), t)) if (!res.write(line)) await new Promise((ok) => res.once('drain', ok));
      return res.end();
    }
    // charge Swlstat.mdb (base des statistiques de Swisslog) ou un carnet Swisslog .mdb pour ses statistiques privées
    if (p === '/api/statdb/source' && req.method === 'POST') {
      if (statJob && statJob.phase !== 'terminé' && statJob.phase !== 'erreur') return send(res, 409, { error: 'Un chargement est déjà en cours' });
      const dir = path.join(DATA, '.stat-' + Date.now().toString(36)); fs.mkdirSync(dir, { recursive: true });
      const raw = path.join(dir, 'source');
      try { await saveBody(req, raw); } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); return send(res, 400, { error: e.message }); }
      const kind = fileKind(raw);
      if (!kind) { fs.rmSync(dir, { recursive: true, force: true }); return send(res, 400, { error: "Ce fichier n'est ni une base Access (.mdb) ni une base SQLite" }); }
      if (kind === 'mdb' && !mdbAvailable()) { fs.rmSync(dir, { recursive: true, force: true }); return send(res, 400, { error: MDB_MSG }); }
      loadStatSource(dir, raw, kind, String(u.searchParams.get('name') || '').slice(0, 200));
      return send(res, 200, { ok: true });
    }

    // ---------- Outils › Séquencer à nouveau les QSOs : n° 1 = le plus ancien (sauvegarde automatique avant)
    // Outils › Pour experts seulement › Exécuter le script SQL (carnet ouvert ; copie de sécurité conseillée)
    if (p === '/api/sqlscript' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req, 5e6)).toString('utf8')), sql = String(b.sql || '').trim(); if (!sql) return send(res, 400, { error: 'script vide' });
      try {
        if (/^\s*(select|with|pragma)\b/i.test(sql) && !/;\s*\S/.test(sql.replace(/;\s*$/, ''))) { const st = db.prepare(sql.replace(/;\s*$/, '')), rows = []; for (const r of st.iterate()) { rows.push(r); if (rows.length >= 2000) break; } return send(res, 200, { rows, columns: rows[0] ? Object.keys(rows[0]) : [] }); }
        const before = db.prepare('SELECT total_changes() n').get().n; db.exec('BEGIN'); try { db.exec(sql); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
        cfgCache = null; return send(res, 200, { changes: db.prepare('SELECT total_changes() n').get().n - before });
      } catch (e) { return send(res, 400, { error: e.message }); }
    }
    // Outils › Pour experts seulement › Définir DXCC dans le Callbook / Ajouter les entrées QSL Manager
    if (p === '/api/cb-dxcc' && req.method === 'POST') {
      try { const j = qsync.run('cbdxcc', async (job) => {
        const rows = db.prepare('SELECT call, country, extra FROM callbook').all(), up = db.prepare('UPDATE callbook SET country=?, extra=? WHERE call=?'), today = new Date().toISOString().slice(0, 10); let n = 0;
        job.total = rows.length; job.cnt = 0;
        for (let i = 0; i < rows.length && !job.stop; i += 500) {
          db.exec('BEGIN'); try { for (const r of rows.slice(i, i + 500)) { job.cnt++; let x = {}; try { x = JSON.parse(r.extra || '{}') || {}; } catch (_) {}
            const e = swlctry.ok ? swlctry.lookup(r.call, today) : null, c = e ? { abbr: e.dxcc, name: e.name } : (() => { const k = lookupCty(r.call); return k ? { abbr: k.pfx, name: k.name } : null; })(); if (!c || !c.abbr) continue;
            if (x.homedxcc !== c.abbr || !r.country) { x.homedxcc = c.abbr; up.run(r.country || c.name || null, JSON.stringify(x), r.call); n++; } } db.exec('COMMIT'); } catch (er) { db.exec('ROLLBACK'); throw er; }
          job.pct = Math.round((job.cnt / Math.max(1, rows.length)) * 100); await new Promise((ok) => setImmediate(ok));
        }
        job.say(`${n} fiche(s) Callbook mise(s) à jour sur ${rows.length}.`); job.result = `${n} fiche(s) Callbook mise(s) à jour sur ${rows.length.toLocaleString('fr-BE')}.`;
      }); return send(res, 200, { id: j.id }); } catch (e) { return send(res, 409, { error: e.message }); }
    }
    // Outils › Compléter nom et QTH par le CallBook : QSO récents du carnet ouvert sans nom ou sans QTH, mis dans la file du complément automatique
    // Outils › Reprendre DOK / JCC / JCG : QSO (allemands ou japonais) du carnet ouvert sans cette référence ← valeur connue pour le même indicatif
    // dans un autre carnet, dans ce carnet, ou dans une base Swisslog 5 (.mdb) envoyée (au même jour si possible) ; dry = compte seulement
    if (p === '/api/ref-fill' && req.method === 'POST') { if (!db) return send(res, 409, { error: 'Ouvrez d’abord un carnet' });
      const b = JSON.parse((await readBody(req, 2000)).toString('utf8') || '{}'), k = REFK[b.kind] ? b.kind : 'dok', K = REFK[k], J = `$.${K.x}`;
      let src;
      if (b.mdb) { const m = REFMDB.get(String(b.mdb)); if (!m) return send(res, 404, { error: 'base Swisslog expirée : renvoyez le fichier .mdb' }); src = { name: m.name, call: m.call[k], exact: m.exact[k] }; }
      else { const from = String(b.from || dbName); if (!NAME_RE.test(from) || !fs.existsSync(dbFile(from))) return send(res, 404, { error: 'carnet introuvable : ' + from });
        const S = from === dbName ? db : new DatabaseSync(dbFile(from), { readOnly: true }), call = new Map(), exact = new Map();
        try { for (const r of S.prepare(`SELECT call, qso_date, dxcc, country, json_extract(extra, '${J}') d FROM qso WHERE IFNULL(json_extract(extra, '${J}'), '') <> '' ORDER BY qso_date, time_on`).all()) { const d = refOk(k, r.d); if (d && refCountry(k, r)) { const c = String(r.call).toUpperCase(); call.set(c, d); exact.set(c + '|' + String(r.qso_date).slice(0, 10), d); } } } catch (e) { if (S !== db) try { S.close(); } catch (_) {} throw e; }
        let st = { n: 0, r: 0 }; try { st = S.prepare(`SELECT COUNT(*) n, COUNT(DISTINCT UPPER(json_extract(extra, '${J}'))) r FROM qso WHERE IFNULL(json_extract(extra, '${J}'), '') <> ''`).get(); } catch (_) {} // QSO et références (pas seulement les indicatifs)
        if (S !== db) try { S.close(); } catch (_) {}
        src = { name: from, call, exact, nq: st.n, nr: st.r }; }
      const todo = []; let byDate = 0;
      for (const q of db.prepare(`SELECT id, call, qso_date, dxcc, country, extra FROM qso WHERE IFNULL(json_extract(extra, '${J}'), '') = ''`).all()) { if (!refCountry(k, q)) continue; const c = String(q.call).toUpperCase();
        const e = src.exact.get(c + '|' + String(q.qso_date).slice(0, 10)), d = e || (K.qso || (K.fixe && c.includes('/')) ? '' : src.call.get(c)); if (d) { if (e) byDate++; todo.push([q.id, d, q.extra]); } }
      if (!b.dry && todo.length) { const up = db.prepare('UPDATE qso SET extra = ? WHERE id = ?'); db.exec('BEGIN'); try { for (const [id, d, ex] of todo) { let x = {}; try { x = JSON.parse(ex || '{}') || {}; } catch (_) {} x[K.x] = d; up.run(JSON.stringify(x), id); } db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); return send(res, 500, { error: e.message }); } }
      return send(res, 200, { kind: K.label, from: src.name, carnet: dbName, known: src.call.size, nq: src.nq ?? null, nr: src.nr ?? null, perQso: !!K.qso, n: todo.length, byDate, done: !b.dry, sample: todo.slice(0, 8).map(([id, d]) => { const q = db.prepare('SELECT call, qso_date FROM qso WHERE id = ?').get(id); return `${q.call} ${q.qso_date} → ${d}`; }) }); }
    // uniformiser l'écriture d'une référence d'après la liste officielle : CO108 → DCI-CO108, AG-001 (ancienne) → DCI-AG001, ala000 → ALA-000
    if (p === '/api/ref-norm' && req.method === 'POST') { if (!db) return send(res, 409, { error: 'Ouvrez d’abord un carnet' });
      const b = JSON.parse((await readBody(req, 2000)).toString('utf8') || '{}'), K = REFK[b.kind]; if (!K || !K.inf) return send(res, 400, { error: 'pas de liste officielle pour cette référence' });
      const nz = (v) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, ''), z0 = (v) => '0:' + nz(v).replace(/(^|[A-Z])0+(?=\d)/g, '$1'), keys = new Set(), map = new Map();
      const put1 = (a, k) => { if (!a || a === '0:') return; if (map.has(a) && map.get(a) !== k) map.set(a, null); else map.set(a, k); }, put = (a, k) => { put1(nz(a), k); put1(z0(a), k); }; // ITA-0174 ↔ ITA-174
      let rows = []; try { rows = sdbOpen().prepare(`SELECT * FROM [${K.inf[0]}]`).all(); } catch (e) { return send(res, 400, { error: 'liste ' + K.inf[0] + ' introuvable' }); }
      for (const r of rows) { const k = String(r[K.inf[1]] ?? '').trim().toUpperCase(); if (!k) continue; keys.add(k); }
      for (const r of rows) { const k = String(r[K.inf[1]] ?? '').trim().toUpperCase(); if (!k) continue; put(k, k); const m = k.match(/^[A-Z]{2,6}[- ](.+)$/); if (m && !keys.has(m[1])) put(m[1], k);
        for (const c of Object.keys(r)) if (/^(OLD|ANTIGUA|ALT|PREV|ANCIEN)/i.test(c) && r[c] !== null && String(r[c]).trim() && !keys.has(String(r[c]).trim().toUpperCase())) put(r[c], k); }
      const J = `$.${K.x}`, todo = [], left = new Map();
      for (const q of db.prepare(`SELECT id, call, qso_date, dxcc, country, extra, json_extract(extra, '${J}') v FROM qso WHERE IFNULL(json_extract(extra, '${J}'), '') <> ''`).all()) {
        const v = String(q.v).trim(); if (keys.has(v)) continue; if (!refCountry(b.kind, q)) continue;
        const k = map.get(nz(v)) || map.get(z0(v)); if (k) todo.push([q.id, k, q.extra, v, q.call, q.qso_date]); else left.set(v, (left.get(v) || 0) + 1); }
      if (!b.dry && todo.length) { const up = db.prepare('UPDATE qso SET extra = ? WHERE id = ?'); db.exec('BEGIN'); try { for (const [id, k, ex] of todo) { let x = {}; try { x = JSON.parse(ex || '{}') || {}; } catch (_) {} x[K.x] = k; up.run(JSON.stringify(x), id); } db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); return send(res, 500, { error: e.message }); } }
      return send(res, 200, { kind: K.label, carnet: dbName, n: todo.length, done: !b.dry, sample: todo.slice(0, 10).map((t) => `${t[4]} ${t[5]} : ${t[3]} → ${t[1]}`), unknown: [...left.keys()].slice(0, 15), nUnknown: left.size }); }
    // base Swisslog 5 (.mdb) envoyée : convertie avec mdbtools (LOGBOOK + PQTH), DOK / JCC / JCG gardés 1 heure en mémoire
    if (p === '/api/ref-fill/mdb' && req.method === 'POST') { if (!mdbAvailable()) return send(res, 400, { error: MDB_MSG });
      const buf = await readBody(req, 400 * 1024 * 1024), tmp = path.join(require('node:os').tmpdir(), 'swl-ref-' + Date.now()), f = tmp + '.mdb', o = tmp + '.sqlite';
      try { fs.writeFileSync(f, buf); await convertMdb(f, o, ['LOGBOOK', 'PQTH']); const S = new DatabaseSync(o, { readOnly: true });
        const T = new Map(S.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => [r.name.toUpperCase(), r.name])); if (!T.get('LOGBOOK') || !T.get('PQTH')) throw new Error('ce fichier n’est pas un carnet Swisslog (tables LOGBOOK / PQTH absentes)');
        const pc = new Set(S.prepare(`PRAGMA table_info([${T.get('PQTH')}])`).all().map((c) => c.name.toUpperCase())), pq = new Map();
        const sel = ['P_QTHID', ...new Set(Object.values(REFK).map((K) => K.mdb))].filter((c) => pc.has(c)); for (const r of S.prepare(`SELECT ${sel.join(', ')} FROM [${T.get('PQTH')}]`).iterate()) pq.set(r.P_QTHID, r);
        const call = {}, exact = {}, cnt = {}; for (const k of Object.keys(REFK)) { call[k] = new Map(); exact[k] = new Map(); cnt[k] = 0; }
        for (const r of S.prepare(`SELECT L_CALL, L_DATE, L_QTHID FROM [${T.get('LOGBOOK')}] ORDER BY L_DATE`).iterate()) { const p0 = pq.get(r.L_QTHID); if (!p0) continue; const c = String(r.L_CALL || '').toUpperCase().trim(); if (!c) continue;
          for (const k of Object.keys(REFK)) { const d = refOk(k, p0[REFK[k].mdb]); if (!d || !refCountry(k, { call: c })) continue; cnt[k]++; call[k].set(c, d); exact[k].set(c + '|' + String(r.L_DATE || '').slice(0, 10), d); } }
        S.close(); const id = Math.random().toString(36).slice(2, 10), name = String(u.searchParams.get('name') || 'Swisslog .mdb').slice(0, 80);
        REFMDB.set(id, { name, call, exact }); setTimeout(() => REFMDB.delete(id), 3600e3).unref();
        return send(res, 200, { id, name, qsos: cnt }); }
      catch (e) { return send(res, 400, { error: e.message }); } finally { for (const x of [f, o]) try { fs.unlinkSync(x); } catch (_) {} } }
    if (p === '/api/cb-fill-recent' && req.method === 'POST') { if (!db) return send(res, 409, { error: 'Ouvrez d’abord un carnet' }); if (!qrz.ok) return send(res, 409, { error: 'CallBook : réglez d’abord QRZ.com, QRZCQ ou HamQTH dans Options › Callbook' });
      if (!(qrz.conf().copy || {}).auto) return send(res, 409, { error: 'Cochez d’abord la copie automatique des champs dans Options › Callbook (Instruction de copie des champs)' });
      const d = new Date(Date.now() - 30 * 86400e3).toISOString().slice(0, 10), ids = db.prepare("SELECT id FROM qso WHERE qso_date >= ? AND (IFNULL(name, '') = '' OR IFNULL(qth, '') = '') ORDER BY id DESC LIMIT 500").all(d).map((r) => r.id);
      for (const id of ids) cbFillLater(id, dbName); return send(res, 200, { n: ids.length, carnet: dbName }); }
    if (p === '/api/cb-qslmgr' && req.method === 'POST') {
      try { const j = qsync.run('cbqslmgr', async (job) => {
        const mg = db.prepare("SELECT DISTINCT UPPER(TRIM(qsl_via)) v FROM qso WHERE IFNULL(TRIM(qsl_via), '') <> ''").all().map((r) => r.v).filter((x) => /^[A-Z0-9]{1,4}\d[A-Z0-9]{0,4}[A-Z](\/[A-Z0-9]+)?$/.test(x));
        const ins = db.prepare('INSERT INTO callbook(call, qslmgr) VALUES(?, 1) ON CONFLICT(call) DO UPDATE SET qslmgr = 1 WHERE IFNULL(qslmgr, 0) = 0'); let n = 0; job.total = mg.length; job.cnt = 0;
        for (let i = 0; i < mg.length; i += 200) { db.exec('BEGIN'); try { for (const x of mg.slice(i, i + 200)) { n += Number(ins.run(x).changes); job.cnt++; } db.exec('COMMIT'); } catch (er) { db.exec('ROLLBACK'); throw er; }
          job.pct = Math.round((job.cnt / Math.max(1, mg.length)) * 100); await new Promise((ok) => setImmediate(ok)); }
        job.result = `${mg.length.toLocaleString('fr-BE')} QSL-Manager(s) trouvé(s) dans le carnet, ${n.toLocaleString('fr-BE')} entrée(s) ajoutée(s) ou marquée(s) « QSL-Manager » dans le Callbook.`;
      }); return send(res, 200, { id: j.id }); } catch (e) { return send(res, 409, { error: e.message }); }
    }
    // Ajout / Edition de QSO, onglet QTH : statistiques de références (champ P_DIPL_n) qui s'appliquent au pays du QSO, comme Swisslog
    // (ARLHS, ILLW, POTA, SOTA, WCA, WLOTA… partout ; JCG, JIIA, WAKU pour le Japon, DME pour l'Espagne… d'après le « P_DXCC IN (…) » du Contrôle SQL)
    if (p === '/api/qsostats' && req.method === 'GET') {
      let s; try { s = sdbOpen(); } catch (_) { return send(res, 200, { dx: null, stats: [] }); }
      const call = String(u.searchParams.get('call') || '').toUpperCase().trim(), date = String(u.searchParams.get('date') || '').replace(/-/g, '');
      const dx = call.length >= 3 ? statMatrix.makeDxKey(swlctry, lookupCty)({ call, qso_date: date }) : null, seen = new Map();
      for (const t of ['PRIV_STAT', 'STD_STAT']) { let rows = []; try { rows = s.prepare(`SELECT * FROM ${t}`).all(); } catch (_) {}
        for (const r of rows) { const name = String(r.NAME || '').trim(), m = String(r.FIELD || '').replace(/^.*\./, '').toUpperCase().match(/^P_DIPL_(\d+)$/); if (!name || !m || seen.has(name)) continue;
          const dxc = statMatrix.parseCheck(r.CHECKSQL).filter((c) => /(^|\.)P_DXCC$/i.test(c.field));
          if (dxc.length && !dxc.every((c) => (dx && c.vals.includes(String(dx).toUpperCase())) !== c.neg)) continue;
          seen.set(name, { name, field: 'P_DIPL_' + m[1], key: 'app_swisslog_p_dipl_' + m[1], dxonly: dxc.length > 0, refs: /^INF_/i.test(String(r.DESCTABLE || '').trim()) && !!r.DESCKEY }); } }
      return send(res, 200, { dx, stats: [...seen.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true })) });
    }
    // Ajout / Edition de QSO, onglet QTH : liste des références d'une statistique (table d'information), filtrée par le texte tapé et le pays du QSO
    // Edition de QSO › S/Région : sous-régions du pays (statistiques sur P_SUB_REGION : OH COUNTIES, DOK, US_COUNTIES, WANCA…), d'après le pays
    // DXCC (et la région) de leur requête de contrôle, comme Swisslog
    if (p === '/api/subregions' && req.method === 'GET') {
      let s; try { s = sdbOpen(); } catch (_) { return send(res, 200, { rows: [], stats: [] }); }
      const rg = String(u.searchParams.get('region') || '').trim().toUpperCase(), q = String(u.searchParams.get('q') || '').trim().slice(0, 60), lim = Math.min(1000, +(u.searchParams.get('limit') || 400));
      // pays : préfixe DXCC de Swisslog d'après l'indicatif (table des pays : HB9, W, JA…), sinon celui affiché dans la fenêtre (cty.dat)
      const dxs = new Set([String(u.searchParams.get('dx') || '').trim().toUpperCase()].filter(Boolean)), call = String(u.searchParams.get('call') || '').trim().toUpperCase();
      if (call && swlctry.ok) try { const c = swlctry.lookup(call, String(u.searchParams.get('date') || '') || new Date().toISOString().slice(0, 10)); const a = c && (c.abbr || c.dxcc); if (a) dxs.add(String(a).toUpperCase()); } catch (_) {}
      const dx = [...dxs][0] || '';
      const qi = (x) => '"' + String(x).replace(/"/g, '""') + '"', list = (sql, f) => { const m = String(sql || '').match(new RegExp(f + '\\s*(?:=\\s*|IN\\s*\\()([^)\\n]+)', 'i')); return m ? (m[1].match(/'([^']*)'/g) || []).map((x) => x.slice(1, -1).toUpperCase()) : null; };
      const defs = []; for (const tb of ['PRIV_STAT', 'STD_STAT']) { try { defs.push(...s.prepare(`SELECT NAME, FIELD, DESCTABLE, DESCKEY, DESCFIELD, CHECKSQL FROM ${tb} WHERE UPPER(FIELD) LIKE '%P_SUB_REGION'`).all()); } catch (_) {} }
      const rows = [], stats = [];
      for (const d of defs) {
        const dxl = list(d.CHECKSQL, 'P_DXCC'), rgl = list(d.CHECKSQL, 'P_REGION'), tab = String(d.DESCTABLE || '').trim();
        if (!dxl || !dxl.some((x) => dxs.has(x))) continue; if (rg && rgl && !rgl.includes(rg)) continue; if (!/^INF_[A-Za-z0-9_]+$/.test(tab) || !d.DESCKEY) continue;
        let cols; try { cols = s.prepare(`PRAGMA table_info(${qi(tab)})`).all().map((c) => c.name); } catch (_) { continue; } if (!cols.length) continue;
        const key = cols.find((c) => c.toUpperCase() === String(d.DESCKEY).toUpperCase()) || cols[0], desc = cols.find((c) => c.toUpperCase() === String(d.DESCFIELD || '').toUpperCase() && c !== key) || cols.find((c) => /NAME|DESC|NOM|BEZ|COUNTY|AREA/i.test(c) && c !== key) || null;
        const w = q ? ` WHERE ${qi(key)} LIKE ?${desc ? ` OR ${qi(desc)} LIKE ?` : ''}` : '', a = q ? [q + '%', ...(desc ? ['%' + q + '%'] : [])] : [];
        try { for (const r of s.prepare(`SELECT ${qi(key)} AS k${desc ? `, ${qi(desc)} AS d` : ''} FROM ${qi(tab)}${w} ORDER BY ${qi(key)} LIMIT ${lim}`).all(...a)) rows.push([String(r.k ?? '').trim(), r.d == null ? '' : String(r.d).trim(), d.NAME]); stats.push(d.NAME); } catch (_) {}
      }
      return send(res, 200, { rows: rows.filter((r) => r[0]).slice(0, lim), stats, byDx: true });
    }
    if (p === '/api/statrefs' && req.method === 'GET') {
      let s; try { s = sdbOpen(); } catch (_) { return send(res, 200, { rows: [] }); }
      const name = String(u.searchParams.get('name') || ''), q = String(u.searchParams.get('q') || '').trim().slice(0, 60), dx = String(u.searchParams.get('dx') || '').trim().toUpperCase(), lim = Math.min(500, +(u.searchParams.get('limit') || 200));
      let d = null; for (const t of ['PRIV_STAT', 'STD_STAT']) { try { d = s.prepare(`SELECT * FROM ${t} WHERE NAME = ?`).get(name); } catch (_) {} if (d) break; }
      const tab = d && String(d.DESCTABLE || '').trim(); if (!d || !/^INF_[A-Za-z0-9_]+$/.test(tab) || !d.DESCKEY) return send(res, 200, { rows: [] });
      const qi = (x) => '"' + String(x).replace(/"/g, '""') + '"';
      let cols; try { cols = s.prepare(`PRAGMA table_info(${qi(tab)})`).all().map((c) => c.name); } catch (_) { return send(res, 200, { rows: [] }); } if (!cols.length) return send(res, 200, { rows: [] });
      const key = cols.find((c) => c.toUpperCase() === String(d.DESCKEY).toUpperCase()) || cols[0], desc = cols.find((c) => c.toUpperCase() === String(d.DESCFIELD || '').toUpperCase() && c !== key) || cols.find((c) => /NAME|DESC|NOM|BEZ/i.test(c) && c !== key) || null;
      const dxc = dx ? cols.find((c) => /^(PREFIX|PFX|DXCC|P_DXCC|DXCC_PFX|DXCC_PREFIX|COUNTRY_PFX)$/i.test(c)) : null;
      const where = [], args = []; if (q) { where.push(`(${qi(key)} LIKE ?${desc ? ` OR ${qi(desc)} LIKE ?` : ''})`); args.push(q + '%'); if (desc) args.push('%' + q + '%'); }
      const run = (useDx) => { const w = [...where], a = [...args]; if (useDx) { w.push(`UPPER(TRIM(${qi(dxc)})) = ?`); a.push(dx); }
        return s.prepare(`SELECT ${qi(key)} AS k${desc ? `, ${qi(desc)} AS d` : ''} FROM ${qi(tab)}${w.length ? ' WHERE ' + w.join(' AND ') : ''} ORDER BY ${qi(key)} LIMIT ${lim}`).all(...a); };
      let rows = []; try { rows = dxc ? run(true) : []; if (!rows.length) rows = run(false); } catch (e) { return send(res, 200, { rows: [], error: e.message }); }
      return send(res, 200, { rows: rows.map((r) => [String(r.k ?? ''), r.d == null ? '' : String(r.d)]), byDx: !!(dxc && rows.length) });
    }
    // Ajout / Edition de QSO, onglet Station : numéros de membre (AGCW, EPC, FT8DMC, NDG…) trouvés dans les tables d'information des statistiques C_SPn
    if (p === '/api/members' && req.method === 'GET') {
      const call = String(u.searchParams.get('call') || '').toUpperCase().trim(), out = {}; if (call.length < 3) return send(res, 200, out);
      const parts = call.split('/'), base = parts.length === 1 ? call : parts.reduce((a, b) => (b.length > a.length ? b : a), '');
      let s, defs = []; try { s = sdbOpen(); defs = memberDefsAll().filter((d) => d.present && d.field.startsWith('C_SP')); } catch (_) { return send(res, 200, out); }
      const empty = [];
      for (const d of defs) { try { const cc = d.call.replace(/"/g, ''), r = s.prepare(`SELECT ${d.key ? `"${d.key.replace(/"/g, '')}"` : "'Y'"} AS v FROM "${d.table.replace(/"/g, '')}" WHERE UPPER(TRIM("${cc}")) IN (?, ?) LIMIT 1`).get(call, base);
        if (r) out['c_sp' + d.field.slice(4)] = String(r.v ?? 'Y').trim() || 'Y';
        else if (!s.prepare(`SELECT 1 FROM "${d.table.replace(/"/g, '')}" LIMIT 1`).get()) empty.push(d.name); } catch (_) { empty.push(d.name); } }
      // listes de membres vides (pas encore chargées) : signalées dans l'onglet Station
      for (const d of memberDefsAll().filter((x) => !x.present && x.field.startsWith('C_SP'))) empty.push(d.name);
      if (u.searchParams.get('diag')) return send(res, 200, { values: out, empty, lists: defs.length });
      return send(res, 200, out);
    }
    // Outils › Résoudre les conflits de champ de statistique : statistiques privées qui utilisent le même champ (P_DIPL_n, C_SPn) qu'une statistique standard
    if (p === '/api/statconflicts' && req.method === 'GET') {
      const s = sdbOpen(), F = (f) => String(f || '').replace(/^.*\./, '').toUpperCase(), rd = (t) => { try { return s.prepare(`SELECT NAME, FIELD, CHECKSQL FROM ${t} ORDER BY NAME`).all(); } catch (_) { return []; } };
      const std = rd('STD_STAT'), priv = rd('PRIV_STAT'), usedStd = new Set(std.map((r) => F(r.FIELD))), usedAll = new Set([...usedStd, ...priv.map((r) => F(r.FIELD))]);
      const free = (pre, n) => { for (let i = 1; i <= n; i++) if (!usedAll.has(pre + i)) return pre + i; return ''; };
      const pv = priv.filter((r) => /^(P_DIPL_\d+|C_SP\d+)$/.test(F(r.FIELD))).map((r) => { const f = F(r.FIELD), conflict = usedStd.has(f);
        return { name: r.NAME, field: f, check: r.CHECKSQL || '', conflict, proposed: conflict ? free(f.startsWith('C_SP') ? 'C_SP' : 'P_DIPL_', f.startsWith('C_SP') ? 20 : 30) : '' }; });
      const sv = std.map((r) => ({ name: r.NAME, field: F(r.FIELD), check: r.CHECKSQL || '' })); // comme Swisslog : toutes les statistiques standard
      const freeList = [...Array.from({ length: 30 }, (_, i) => 'P_DIPL_' + (i + 1)), ...Array.from({ length: 20 }, (_, i) => 'C_SP' + (i + 1))].filter((f) => !usedAll.has(f));
      return send(res, 200, { priv: pv.filter((x) => x.conflict), std: sv, free: freeList });
    }
    if (p === '/api/statconflicts' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req)).toString('utf8')), s = sdbOpen(), nf = String(b.field || '').toUpperCase();
      if (!/^(P_DIPL_\d{1,2}|C_SP\d{1,2})$/.test(nf)) return send(res, 400, { error: 'Nouveau champ invalide' });
      const def = s.prepare('SELECT * FROM PRIV_STAT WHERE NAME = ?').get(String(b.name || '')); if (!def) return send(res, 404, { error: 'statistique privée introuvable' });
      const of = String(def.FIELD || '').replace(/^.*\./, '').toUpperCase(), xk = (f) => (f.startsWith('C_SP') ? 'app_swisslog_c_sp' + f.slice(4) : 'app_swisslog_p_dipl_' + f.slice(7));
      const chk = statMatrix.checker(def.CHECKSQL), dxKey = statMatrix.makeDxKey(swlctry, lookupCty), ok = xk(of), nk = xk(nf); let n = 0;
      const up = db.prepare('UPDATE qso SET extra=? WHERE id=?');
      db.exec('BEGIN');
      try { for (const q of db.prepare("SELECT id, call, qso_date, band, mode, qsl_rcvd, lotw_rcvd, eqsl_rcvd, prop_mode, dxcc, cont, cqz, ituz, iota, gridsquare, wwff, extra FROM qso WHERE extra LIKE ?").iterate('%' + ok + '%')) { let x; try { x = JSON.parse(q.extra) || {}; } catch (_) { continue; }
          if (!x[ok]) continue; if (!chk(q, x, dxKey)) continue;
          x[nk] = x[ok]; delete x[ok]; up.run(JSON.stringify(x), q.id); n++; }
        db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
      s.prepare('UPDATE PRIV_STAT SET FIELD = ? WHERE NAME = ?').run(nf, def.NAME);
      return send(res, 200, { name: def.NAME, from: of, to: nf, n });
    }
    // Outils › Mise à zéro du compteur de BD : le prochain QSO reprend le numéro qui suit le plus grand N° existant
    if (p === '/api/dbcounter') {
      const max = db.prepare('SELECT IFNULL(MAX(id), 0) m FROM qso').get().m; let seq = null; try { seq = (db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'qso'").get() || {}).seq ?? null; } catch (_) {}
      if (req.method === 'POST') { try { db.exec(`UPDATE sqlite_sequence SET seq = ${+max} WHERE name = 'qso'`); } catch (_) {} return send(res, 200, { max, before: seq, after: max }); }
      return send(res, 200, { max, seq });
    }
    // Outils › Séquencer à nouveau les QSOs : tâche avec progression (« Les QSOs sont à nouveau séquencés »)
    if (p === '/api/resequence' && req.method === 'GET') return send(res, 200, rsJob || {});
    if (p === '/api/resequence' && req.method === 'POST') {
      if (rsJob && !rsJob.done) return send(res, 409, { error: 'Séquençage déjà en cours' });
      const ts = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
      const name = `${dbName}-avant-resequencage-${ts}.zip`, total = db.prepare('SELECT COUNT(*) n FROM qso').get().n;
      const job = rsJob = { id: 'rs' + Date.now().toString(36), phase: 'copie', pct: 0, total, done: false };
      (async () => {
        await runBackup(job, { carnet: dbName, name, format: 'zip', description: 'Sauvegarde automatique avant « Séquencer à nouveau les QSOs »', segMo: 0 });
        job.phase = 'tri'; job.pct = 0; await new Promise((ok) => setTimeout(ok, 50));
        const T6 = "(CASE WHEN length(time_on)=5 THEN time_on||':00' ELSE IFNULL(time_on,'') END)";
        db.exec('BEGIN');
        try {
          db.exec(`CREATE TEMP TABLE rs AS SELECT id AS old, ROW_NUMBER() OVER (ORDER BY qso_date, ${T6}, id) AS nw FROM qso`);
          db.exec('CREATE UNIQUE INDEX temp.rs_old ON rs(old)');
          const changed = db.prepare('SELECT COUNT(*) n FROM rs WHERE old <> nw').get().n; job.pct = 20;
          if (changed) {
            // synchronisation : un changement de numéro n'est pas une modification du QSO (pas d'envoi des 165 000 QSO aux autres PC)
            const seq0 = (() => { try { return +(db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'qso'").get() || {}).seq || 0; } catch (_) { return 0; } })();
            const mc = mirrorConf(), mine = (mc.pairs || []).filter((x) => x.local === dbName && x.pushAfter >= 0);
            const unpushed = new Map(mine.map((x) => [x.local, db.prepare("SELECT id FROM qso WHERE id > ? AND (extra IS NULL OR NOT json_valid(extra) OR json_extract(extra, '$.app_swl_src') IS NOT 'mirror')").all(x.pushAfter).map((r) => r.id)]));
            db.exec('DROP TRIGGER IF EXISTS t_qso_mod');
            db.exec('UPDATE qso SET id = -id'); job.pct = 50;
            db.exec('UPDATE qso SET id = (SELECT nw FROM rs WHERE rs.old = -qso.id)'); job.pct = 85;
            db.exec('CREATE TEMP TABLE cq AS SELECT rs.nw id, c.seq FROM qso_chg c JOIN rs ON rs.old = c.id'); db.exec('DELETE FROM qso_chg'); db.exec('INSERT OR REPLACE INTO qso_chg (id, seq) SELECT id, seq FROM temp.cq'); db.exec('DROP TABLE temp.cq');
            db.exec(SCHEMA); // remet le déclencheur t_qso_mod
            setMeta(db, 'reseq_at', new Date().toISOString());
            // QSO pas encore envoyés au log en ligne : la synchronisation reprendra l'envoi à leur nouveau numéro (les QSO déjà là-bas sont reconnus comme doublons)
            job.pend = mine.map((x) => { const ids = (unpushed.get(x.local) || []).map((o) => db.prepare('SELECT nw FROM rs WHERE old = ?').get(o)).filter(Boolean).map((r) => r.nw);
              return [x.local, ids.length ? Math.min(...ids) - 1 : Math.max(seq0, db.prepare('SELECT IFNULL(MAX(id), 0) m FROM qso').get().m)]; });
            job.seq0 = seq0;
            db.exec('CREATE TEMP TABLE gq AS SELECT g.grp, rs.nw qso FROM qso_grp_qso g JOIN rs ON rs.old = g.qso');
            db.exec('DELETE FROM qso_grp_qso'); db.exec('INSERT OR IGNORE INTO qso_grp_qso SELECT grp, qso FROM temp.gq'); db.exec('DROP TABLE temp.gq');
            // diplômes (AWARD_CTRL) : mêmes QSO, nouveaux numéros
            db.exec('CREATE TEMP TABLE aq AS SELECT a.repid, rs.nw qso, a.status, a.submit, a.credit FROM award_ctrl a JOIN rs ON rs.old = a.qso'); db.exec('DELETE FROM award_ctrl'); db.exec('INSERT OR IGNORE INTO award_ctrl SELECT * FROM temp.aq'); db.exec('DROP TABLE temp.aq');
            // les nouveaux QSO gardent des numéros plus grands que tous les anciens (la synchronisation repère les QSO à envoyer par leur numéro)
            try { db.exec(`UPDATE sqlite_sequence SET seq = MAX(${+job.seq0 || 0}, (SELECT IFNULL(MAX(id), 0) FROM qso)) WHERE name = 'qso'`); } catch (_) {}
          }
          db.exec('DROP TABLE temp.rs'); db.exec('COMMIT');
          for (const [l, pa] of job.pend || []) mirrorPairSave(l, { pushAfter: pa }); delete job.pend;
          Object.assign(job, { phase: 'terminé', pct: 100, done: true, changed, backup: name, n: db.prepare('SELECT COUNT(*) n FROM qso').get().n });
        } catch (e) { db.exec('ROLLBACK'); try { db.exec('DROP TABLE IF EXISTS temp.rs'); db.exec('DROP TABLE IF EXISTS temp.cq'); } catch (_) {} try { db.exec(SCHEMA); } catch (_) {} throw e; }
      })().catch((e) => Object.assign(job, { done: true, error: e.message }));
      return send(res, 200, { id: job.id, total });
    }

    // ---------- requête regroupée d'un rapport (Show = Group / Sum / Count…) : calculée par SQLite
    if (p === '/api/report-agg' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req, 1024 * 1024)).toString('utf8'));
      const FL = new Set(['qsl_sent', 'qsl_rcvd', 'lotw_sent', 'lotw_rcvd', 'eqsl_sent', 'eqsl_rcvd']);
      const col = (f) => {
        if (f === 'id') return 'id';
        if (f === 'mhz') return '(freq / 1000.0)';
        if (FIELDS.includes(f) && f !== 'extra') return f;
        const m = String(f || '').match(/^x:([a-z0-9_]{1,60})$/i); if (m) return `json_extract(extra, '$.${m[1]}')`;
        return null;
      };
      const expr = (g) => {
        const c = col(g.field); if (!c) return 'NULL';
        if (g.fn === 'year') return `CAST(substr(${c}, 1, 4) AS INTEGER)`;
        if (g.fn === 'month') return `CAST(substr(${c}, 6, 2) AS INTEGER)`;
        if (g.fn === 'day') return `CAST(substr(${c}, 9, 2) AS INTEGER)`;
        return c;
      };
      const agg = (a) => {
        const c = col(a.field), fn = String(a.fn || '').toLowerCase();
        if (fn === 'count') return 'COUNT(*)';
        if (!c) return 'NULL';
        const v = FL.has(a.field) ? `(CASE WHEN ${c} = 'Y' THEN 1 ELSE 0 END)` : expr({ ...a, fn: a.sub });
        return { sum: 'SUM', avg: 'AVG', min: 'MIN', max: 'MAX' }[fn] ? `${{ sum: 'SUM', avg: 'AVG', min: 'MIN', max: 'MAX' }[fn]}(${v})` : 'NULL';
      };
      const groups = (b.groups || []).slice(0, 12), aggs = (b.aggs || []).slice(0, 20);
      const { w, args } = buildWhere(b.params || {});
      const sel = [...groups.map((g, i) => `${expr(g)} AS g${i}`), ...aggs.map((a, i) => `${agg(a)} AS a${i}`)];
      if (!sel.length) return send(res, 400, { error: 'rien à calculer' });
      const order = groups.map((g, i) => `g${i} ${g.dir === 'desc' ? 'DESC' : 'ASC'}`);
      const sql = `SELECT ${sel.join(', ')} FROM qso ${w}${groups.length ? ` GROUP BY ${groups.map((_, i) => 'g' + i).join(', ')} ORDER BY ${order.join(', ')}` : ''} LIMIT 50000`;
      const rows = db.prepare(sql).all(args).map((r) => [...groups.map((_, i) => r['g' + i]), ...aggs.map((_, i) => r['a' + i])]);
      return send(res, 200, { rows });
    }

    // ---------- Edite › Table des pays : maintenance de la table des pays de Swisslog (Swlctry)
    // Outils › Mise à jour de la table des pays : Swlctry.zip du site de Swisslog (comme Swisslog)
    if (p === '/api/ctry/update-online') {
      if (req.method === 'GET') return send(res, 200, { job: ctryJob, version: (() => { try { return JSON.parse(fs.readFileSync(CTRYV_FILE, 'utf8')); } catch (_) { return {}; } })() });
      if (ctryJob && !ctryJob.done) return send(res, 409, { error: 'Une mise à jour est déjà en cours' });
      if (WINPC) { const job = ctryJob = { pct: 30, text: 'Reprise de la table des pays du log en ligne…', done: false };
        pcRefPull().then((f) => Object.assign(job, { pct: 100, done: true, text: f.length ? `Reçu du log en ligne : ${f.join(', ')}` : 'Déjà à jour' })).catch((e) => Object.assign(job, { done: true, error: e.message }));
        return send(res, 200, { ok: true }); }
      if (!mdbAvailable()) return send(res, 409, { error: MDB_MSG });
      ctryUpdateOnline();
      return send(res, 200, { ok: true });
    }
    if (p.startsWith('/api/ctry/') || p === '/api/ctry-swl') {
      if (p === '/api/ctry-swl' && req.method === 'GET') {
        if (!swlctry.ok) return send(res, 200, { loaded: false, mdbtools: mdbAvailable() });
        const c = (t) => swlctry.db().prepare(`SELECT COUNT(*) n FROM ${t}`).get().n;
        return send(res, 200, { loaded: true, file: CTRYDB, lang: swlctry.lang(), languages: swlctry.languages(), continents: swlctry.continents(), dxcc: c('DXCC_TAB'), rules: c('DXCC_PREFIX_TAB'), regions: c('REGION_INFO_TAB') });
      }
      if (p === '/api/ctry/source' && req.method === 'POST') {
        const dir = path.join(DATA, '.ctry-' + Date.now().toString(36)); fs.mkdirSync(dir, { recursive: true });
        const raw = path.join(dir, 'source');
        try {
          await saveBody(req, raw);
          const kind = fileKind(raw); if (!kind) throw new Error("ce fichier n'est ni Swlctry.mdb ni une base SQLite");
          let src = raw;
          if (kind === 'mdb') { if (!mdbAvailable()) throw new Error('mdbtools absent : sudo apt install -y mdbtools sqlite3'); src = path.join(dir, 'c.sqlite'); await convertMdb(raw, src, null); }
          const t = new DatabaseSync(src); const ok = statdb.tableExists(t, 'DXCC_TAB') && statdb.tableExists(t, 'DXCC_PREFIX_TAB'); t.close();
          if (!ok) throw new Error('DXCC_TAB absente : ce n’est pas Swlctry.mdb');
          swlctry.close();
          if (fs.existsSync(CTRYDB)) fs.renameSync(CTRYDB, CTRYDB + '.avant-' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19));
          fs.copyFileSync(src, CTRYDB);
          return send(res, 200, { ok: true });
        } catch (e) { return send(res, 400, { error: e.message }); } finally { fs.rm(dir, { recursive: true, force: true }, () => {}); }
      }
      if (!swlctry.ok) return send(res, 404, { error: 'Table des pays Swisslog absente : chargez Swlctry.mdb' });
      if (p === '/api/ctry/dxcc' && req.method === 'GET') return send(res, 200, swlctry.list(u.searchParams.get('q') || ''));
      const md = p.match(/^\/api\/ctry\/dxcc\/(\d+)$/);
      if (md && req.method === 'GET') { const d = swlctry.detail(+md[1]); return d ? send(res, 200, d) : send(res, 404, { error: 'DXCC inconnu' }); }
      if (p === '/api/ctry/patterns' && req.method === 'GET') return send(res, 200, swlctry.patterns());
      if (p === '/api/ctry/strings' && req.method === 'GET') return send(res, 200, swlctry.strings(u.searchParams.get('q') || ''));
      if (p === '/api/ctry/test' && req.method === 'GET') return send(res, 200, swlctry.test(u.searchParams.get('call') || '', u.searchParams.get('date') || ''));
      if (p === '/api/ctry/op' && req.method === 'POST') { try { return send(res, 200, swlctry.op(JSON.parse((await readBody(req)).toString('utf8')))); } catch (e) { return send(res, 400, { error: e.message }); } }
    }

    // ---------- rapports : Fichier › Prévisualise (Imprimer/Voir rapports)
    if (p === '/api/reports' && req.method === 'GET') return send(res, 200, { unit: REPORTS, tree: reportTree() });
    if (p === '/api/queries' && req.method === 'GET') { fs.mkdirSync(QUERIES, { recursive: true }); return send(res, 200, { unit: QUERIES, tree: reportTree(QUERIES).filter((n) => n.dir || /\.spq$/i.test(n.name)) }); }
    if (p === '/api/reports/file') {
      const f = repPath(u.searchParams.get('path'));
      if (req.method === 'GET') { if (!fs.existsSync(f)) return send(res, 404, { error: 'rapport introuvable' }); return send(res, 200, decodeAnsi(fs.readFileSync(f)), 'text/plain; charset=utf-8'); }
      if (req.method === 'PUT' || req.method === 'POST') {
        const b = await readBody(req, 20 * 1024 * 1024);
        if (u.searchParams.get('new') === '1' && fs.existsSync(f)) return send(res, 409, { error: 'Ce rapport existe déjà' });
        fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b);
        return send(res, 200, { ok: true, path: f.startsWith(QUERIES + path.sep) ? '@queries/' + path.relative(QUERIES, f).split(path.sep).join('/') : path.relative(REPORTS, f).split(path.sep).join('/') });
      }
      if (req.method === 'DELETE') { if (path.basename(f).toLowerCase() === 'default.spq') return send(res, 400, { error: 'default.spq ne peut pas être supprimé' }); fs.rmSync(f, { force: true }); return send(res, 200, { ok: true }); }
    }
    if (p === '/api/reports/dir' && req.method === 'POST') { fs.mkdirSync(repPath(u.searchParams.get('path'), false), { recursive: true }); return send(res, 200, { ok: true }); }

    // fichiers statiques
    let f = p === '/' ? '/index.html' : p;
    f = path.normalize(path.join(__dirname, 'public', f));
    if (!f.startsWith(path.join(__dirname, 'public'))) return send(res, 403, 'interdit', 'text/plain');
    if (fs.existsSync(f) && fs.statSync(f).isFile()) {
      // index.html : app.js, sheets.js et style.css sont appelés avec le n° de version (le navigateur recharge chaque nouvelle version)
      if (f.endsWith('index.html')) return send(res, 200, fs.readFileSync(f, 'utf8').replace(/(href|src)="(style\.css|app\.js|sheets\.js|i18n\.js|i18n-ca\.js|i18n-win\.js)"/g, `$1="$2?v=${VERSION}"`), MIME['.html']);
      return send(res, 200, fs.readFileSync(f), MIME[path.extname(f)] || 'application/octet-stream');
    }
    return send(res, 404, { error: 'introuvable' });
  } catch (e) {
    console.error(e);
    return send(res, 500, { error: e.message });
  }
});
refreshLists(false); setInterval(() => refreshLists(false), 6 * 3600e3);
// listes de références IOTA, WWFF, POTA, BOTA, LLOTA, SOTA (sites des programmes) : au démarrage si absentes, puis chaque semaine (BOTA, SOTA : 30 jours)
setTimeout(() => refs.refresh().catch(() => {}), 30000).unref(); setInterval(() => refs.refresh().catch(() => {}), 6 * 3600e3).unref();
cluster.configure(clusterConf());
wsjtx.configure(wsjtxConf()); udplogApply();
server.listen(PORT, HOST, () => console.log(`ON6DP Log v${VERSION} sur http://${HOST}:${PORT} (${MY_CALL} / ${MY_GRID})`));
