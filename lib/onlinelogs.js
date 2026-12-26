// Options › Carnets de trafic en ligne : CLUBLOG, eQSL, HAMLOG(.EU), HAMLOG.ONLINE, HAMQTH, HRDLOG, QRZ, UDP
// Envoi automatique de chaque nouveau QSO (journalisation en temps réel). Mots de passe / clés : DATA/onlinelogs.json (600), jamais renvoyés au navigateur.
'use strict';
const fs = require('fs');
const path = require('path');
const { ClubLogApi } = require('./clublog-api');
const dgram = require('dgram');
const net = require('net');

const APP = 'ON6DP-Log-web';
const HLO = process.env.HAMLOG_ONLINE_API || 'https://hamlog.online/api/v2'; // (variable d'environnement : essais seulement)
const DEF = {
  clublog: { auto: false, dxcc: false, autoGet: false, silent: false, email: '', password: '', apikey: '', token: '', call: '', timeout: 15 },
  eqsl: { auto: false, silent: false, timeout: 5, user: '', password: '', nick: '', lastsync: '' },
  lotw: { user: '', password: '', tqsl: process.platform === 'win32' ? 'C:\\Program Files (x86)\\TrustedQSL\\tqsl.exe' : '/usr/bin/tqsl', tqslPass: '', stations: '', last: '', localtime: false, pcSign: false, from: '', autoGet: false, autoHours: 6, autoSend: false },
  hamlog: { auto: false, silent: false, timeout: 15, rows: [] },
  hamlogon: { auto: false, silent: false, station: '', timeout: 20 },
  hamqth: { auto: false, silent: false, call: '', password: '', timeout: 15 },
  hrdlog: { auto: false, silent: false, onair: false, user: '', code: '', timeout: 15 },
  qrz: { auto: false, silent: false, timeout: 5, rows: [] },
  udp: { auto: false, n1mm: true, adif: true, ip: '127.0.0.1', port: 12060 },
  qo100: { auto: false, silent: false, apikey: '', timeout: 20 },
  dxspot: { auto: false, silent: false, host: 'op0p.be', port: 8000, call: '', comment: '{mode} {rst_rcvd}', maxAge: 15, timeout: 20 },
};
const SECRET = { clublog: ['password', 'apikey', 'token'], eqsl: ['password'], hamqth: ['password'], hrdlog: ['code'], lotw: ['password', 'tqslPass'], qo100: ['apikey'] };
const NAMES = { lotw: 'LoTW', clublog: 'Club Log', eqsl: 'eQSL', hamlog: 'HAMLOG', hamlogon: 'HAMLOG.ONLINE', hamqth: 'HamQTH', hrdlog: 'HRDLOG', qrz: 'QRZ Logbook', udp: 'UDP', qo100: 'QO-100 Dx Club', dxspot: 'DX Cluster' };
// réponse d'erreur de Club Log en clair (sans la page HTML de nginx)
function clublogErr(status, text) {
  const t = String(text || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (status === 403) return 'Club Log refuse (HTTP 403) : e-mail, mot de passe ou clé API non accepté, ou adresse du serveur bloquée par Club Log après plusieurs refus. Vérifiez dans Options › Carnets de trafic en ligne › CLUBLOG : e-mail du compte Club Log ; mot de passe = mot de passe d’application (Club Log › Settings › App Passwords) ; clé API = la clé reçue du helpdesk Club Log (pas le mot de passe d’application)';
  return `HTTP ${status}${t && !/^\d{3} /.test(t) ? ' — ' + t.slice(0, 160) : ''}`;
}
// ---------- QO-100 Dx Club (qo100dx.club) : seuls les QSO via QO-100, dans le format que le club attend (ce que fait l'« ADIF tool » de SQ8W) :
// BAND 13CM, BAND_RX 3CM, FREQ montante + FREQ_RX descendante (+8089,5 MHz), PROP_MODE SAT, SAT_NAME QO-100, SAT_MODE SX, FT4 = MFSK/FT4,
// GRIDSQUARE (ou VUCC_GRIDS) et MY_GRIDSQUARE ; texte ASCII seulement (longueurs justes même pour un parseur qui compte les octets)
const QO_SQL = "(UPPER(REPLACE(IFNULL(sat_name, ''), ' ', '')) IN ('QO-100', 'QO100') OR freq BETWEEN 2400000 AND 2450000 OR (LOWER(IFNULL(band, '')) = '13cm' AND UPPER(IFNULL(prop_mode, '')) = 'SAT' AND IFNULL(sat_name, '') = ''))";
function isQo100(q) { const sat = String(q.sat_name || '').replace(/\s/g, '').toUpperCase(), f = +q.freq || 0;
  if (sat) return sat === 'QO-100' || sat === 'QO100'; return (f >= 2400000 && f <= 2450000) || (String(q.band || '').toLowerCase() === '13cm' && /^SAT$/i.test(q.prop_mode || '')); }
const ascii = (v) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7E]/g, '').trim();
const normGrid = (g) => { const m = /^([A-R]{2})(\d{2})([A-X]{2})?/i.exec(ascii(g).replace(/\s/g, '')); return m ? (m[1] + m[2] + (m[3] || '')).toUpperCase() : ''; };
const MFSK = new Set(['FT4', 'FT2', 'JS8', 'FST4', 'FST4W', 'Q65', 'MFSK4', 'MFSK8', 'MFSK11', 'MFSK16', 'MFSK22', 'MFSK31', 'MFSK32', 'MFSK64', 'MFSK128']);
function qo100Record(q, def = {}) {
  const f = (k, v) => { v = ascii(v); return v ? `<${k}:${v.length}>${v} ` : ''; };
  let x = {}; try { x = (typeof q.extra === 'string' ? JSON.parse(q.extra || '{}') : q.extra) || {}; } catch (_) {}
  let mode = ascii(q.mode).toUpperCase(), sub = ascii(x.submode).toUpperCase();
  if (MFSK.has(mode)) { sub = mode; mode = 'MFSK'; } else if (/^Q?PSK\d+/.test(mode)) { sub = mode; mode = 'PSK'; } else if (mode === 'USB' || mode === 'LSB') { sub = mode; mode = 'SSB'; }
  const k = +q.freq || 0, tx = k >= 2400000 && k <= 2450000 ? k / 1000 : 0, mhz = (v) => v.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
  const vucc = ascii(x.vucc_grids).toUpperCase().replace(/\s/g, ''), myv = ascii(x.my_vucc_grids).toUpperCase().replace(/\s/g, '');
  return f('QSO_DATE', String(q.qso_date || '').replace(/\D/g, '').slice(0, 8)) + f('TIME_ON', String(q.time_on || '').replace(/\D/g, '').padEnd(6, '0').slice(0, 6)) +
    f('STATION_CALLSIGN', String(q.station_callsign || def.call || '').toUpperCase()) + f('CALL', String(q.call || '').toUpperCase()) +
    f('MODE', mode) + f('SUBMODE', sub) + f('RST_SENT', q.rst_sent) + f('RST_RCVD', q.rst_rcvd) + f('BAND', '13CM') + f('BAND_RX', '3CM') +
    (tx ? f('FREQ', mhz(tx)) + f('FREQ_RX', mhz(tx + 8089.5)) : '') + f('PROP_MODE', 'SAT') + f('SAT_NAME', 'QO-100') + f('SAT_MODE', 'SX') +
    f('DXCC', q.dxcc) + f('COUNTRY', q.country) + f('CONT', q.cont) + f('CQZ', q.cqz) + f('ITUZ', q.ituz) + // zones et pays (colonne CQ du Logbook du club)
   
    (vucc ? f('VUCC_GRIDS', vucc) : f('GRIDSQUARE', normGrid(q.gridsquare))) + (myv ? f('MY_VUCC_GRIDS', myv) : f('MY_GRIDSQUARE', normGrid(q.my_grid || x.my_gridsquare || def.myGrid))) + '<EOR>\n';
}
// enregistrement ADIF réécrit en ASCII (accents retirés, longueurs recalculées)
function adifAscii(adif) { let out = '', i = 0; const re = /<([A-Za-z0-9_]+)(?::(\d+)(?::[^>]*)?)?>/g; let m;
  while ((m = re.exec(adif))) { const name = m[1]; if (!m[2]) { out += `<${name}>`; continue; } const v = adif.substr(re.lastIndex, +m[2]); re.lastIndex += +m[2];
    const a = ascii(v.replace(/[\r\n]+/g, ' ')); if (a) out += `<${name}:${a.length}>${a} `; }
  return out + '\n'; }
const HLE = process.env.HAMLOG_EU_URL || 'https://www.hamlog.eu/', // (variable d'environnement : essais seulement)
  hleHead = () => 'SWISSLOG Web\n<ADIF_VER:5>3.1.4 <PROGRAMID:12>SWISSLOG Web <EOH>\n';
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ---------- DX Cluster : un spot « DX <kHz> <indicatif> <commentaire> » après chaque QSO (ex. CC-Cluster OP0P, op0p.be port 8000)
// seulement pour un QSO récent (pas les imports ni les synchronisations), et un même indicatif sur la même bande au plus une fois par 30 minutes
const SPOTTED = new Map();
function qsoAgeMin(q) { const d = String(q.qso_date || '').replace(/-/g, ''), t = String(q.time_off || q.time_on || '').replace(/:/g, '').padEnd(6, '0');
  if (!/^\d{8}$/.test(d)) return 1e9; const ms = Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8), +t.slice(0, 2), +t.slice(2, 4), +t.slice(4, 6)); return (Date.now() - ms) / 60000; }
function spotFresh(q, s) { return qsoAgeMin(q) <= Math.max(1, +s.maxAge || 15); }
function spotFreqKhz(q) { // QO-100 : fréquence de réception (10 489 MHz), comme les spots QO-100 des clusters
  let mhz = +q.freq_rx || 0; if (!mhz) { mhz = +q.freq || 0; if (isQo100(q) && mhz >= 2400 && mhz <= 2450) mhz += 8089.5; } return mhz ? (Math.round(mhz * 10000) / 10).toFixed(1) : ''; }
function spotComment(q, s) { const v = { mode: q.submode || q.mode, rst_rcvd: q.rst_rcvd, rst_sent: q.rst_sent, grid: q.gridsquare, mygrid: q.my_gridsquare, name: q.name, band: q.band };
  return ascii(String(s.comment || '{mode} {rst_rcvd}').replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k] ?? '') : m))).replace(/\s+/g, ' ').trim().slice(0, 30); }
class OnlineLogs {
  constructor(file) { this.file = file; this.product = 'SWISSLOG-Web'; this.myCall = ''; }
  // Club Log : API moderne avec le token (cl_…) ; owner = indicatif du compte Club Log (User-Agent)
  clublogApi(s) { return new ClubLogApi({ token: s.token, owner: s.call || this.myCall, product: this.product }); }
  conf() { let c = {}; try { c = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (_) {} const o = {}; for (const k of Object.keys(DEF)) o[k] = { ...DEF[k], ...(c[k] || {}) };
    // token Club Log collé par erreur dans « Clé API » ou « Mot de passe » : utilisé comme token
    const cl = o.clublog; if (!cl.token) for (const f of ['apikey', 'password']) if (/^cl_[A-Za-z0-9]{16,}$/.test(String(cl[f] || '').trim())) { cl.token = String(cl[f]).trim(); break; }
    return o; }
  info() {
    const c = this.conf(), o = {};
    for (const [k, v] of Object.entries(c)) { o[k] = { ...v }; for (const s of SECRET[k] || []) { o[k]['has_' + s] = !!v[s]; delete o[k][s]; } if (v.rows) o[k].rows = v.rows.map((r) => ({ call: r.call, has: !!r.key })); }
    return o;
  }
  save(b) {
    const c = this.conf(), str = (x, n) => String(x ?? '').trim().slice(0, n);
    for (const k of Object.keys(DEF)) {
      const n = b[k]; if (!n) continue; const d = c[k];
      for (const [f, dv] of Object.entries(DEF[k])) {
        if (n[f] === undefined || f === 'rows') continue;
        if ((SECRET[k] || []).includes(f)) { if (n[f]) d[f] = str(n[f], 200); continue; }
        d[f] = typeof dv === 'boolean' ? !!n[f] : typeof dv === 'number' ? Math.max(1, Math.min(65535, +n[f] || dv)) : str(n[f], f === 'stations' ? 2000 : 120);
      }
      for (const s of SECRET[k] || []) if (n['clear_' + s]) d[s] = '';
      if (k === 'hamlogon') d.station = String(d.station || '').toUpperCase();
      if (k === 'clublog') { const isTok = (v) => /^cl_[A-Za-z0-9]{16,}$/.test(String(v || '').trim());
        // effacer le token efface aussi une copie du token restée dans « Clé API » ou « Mot de passe » (sinon elle serait reprise comme token)
        if (n.clear_token) for (const f of ['apikey', 'password']) if (isTok(d[f])) d[f] = '';
        // un token collé dans « Clé API » ou « Mot de passe » est rangé à sa place
        for (const f of ['apikey', 'password']) if (isTok(d[f])) { if (!d.token) d.token = String(d[f]).trim(); d[f] = ''; } }
      if (Array.isArray(n.rows)) d.rows = n.rows.map((r) => ({ call: str(r.call, 20).toUpperCase(), key: r.clear ? '' : r.key ? str(r.key, 200) : ((d.rows || []).find((x) => x.call === str(r.call, 20).toUpperCase()) || {}).key || '' })).filter((r) => r.call);
    }
    fs.writeFileSync(this.file, JSON.stringify(c), { mode: 0o600 }); try { fs.chmodSync(this.file, 0o600); } catch (_) {}
  }
  // QO-100 Dx Club : POST https://qo100dx.club/api/qso, clé dans l'en-tête X-API-Key, enregistrements ADI en text/plain ; 200 = accepté
  async qo100Post(s, body) {
    if (!s.apikey) throw new Error('clé API QO-100 Dx Club manquante (Options › Carnets de trafic en ligne › QO-100 DX CLUB)');
    const r = await fetch('https://qo100dx.club/api/qso', { method: 'POST', headers: { 'X-API-Key': s.apikey, 'Content-Type': 'text/plain', 'User-Agent': this.product }, body, signal: AbortSignal.timeout(Math.max(10, +s.timeout || 20) * 1000) });
    return { status: r.status, text: await r.text() };
  }
  qo100Err(r) { let m = r.text; try { const j = JSON.parse(r.text); m = Array.isArray(j.errors) ? j.errors.join(' ; ') : j.message || j.error || r.text; } catch (_) {}
    m = String(m || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
    return r.status === 401 ? 'QO-100 Dx Club refuse la clé API (HTTP 401) : vérifiez-la (qo100dx.club › votre profil › API key)' : `QO-100 Dx Club : HTTP ${r.status}${m ? ' — ' + m : ''}`; }
  async qo100Send(s, records) {
    const r = await this.qo100Post(s, records.join('')); if (r.status >= 200 && r.status < 300) return 'OK';
    if (r.status === 401) { const c2 = this.conf(); if (c2.qo100.auto) { c2.qo100.auto = false; this.writeRaw(c2); } }
    const e = new Error(this.qo100Err(r) + (r.status === 401 ? '. Envoi automatique vers QO-100 Dx Club désactivé (à recocher une fois la clé corrigée)' : '')); e.status = r.status; throw e;
  }
  // test de la clé : un envoi vide est refusé (400) si la clé est bonne, 401 si elle ne l'est pas
  async qo100Test() { const s = this.conf().qo100; if (!s.apikey) return ['✖ Aucune clé API enregistrée (collez-la puis OK).'];
    try { const r = await this.qo100Post(s, ''); if (r.status === 401) return ['✖ ' + this.qo100Err(r)];
      if (r.status === 400 || (r.status >= 200 && r.status < 300)) return ['✔ Clé API acceptée par QO-100 Dx Club.', `(réponse du serveur à un envoi vide : HTTP ${r.status} — normal)`];
      return ['? ' + this.qo100Err(r)]; } catch (e) { return ['✖ QO-100 Dx Club injoignable : ' + (e.name === 'TimeoutError' ? 'délai dépassé' : e.message)]; } }
  writeRaw(c) { fs.writeFileSync(this.file, JSON.stringify(c), { mode: 0o600 }); }
  async post(url, form, t) { const r = await fetch(url, { method: 'POST', body: new URLSearchParams(form), signal: AbortSignal.timeout((+t || 15) * 1000) }); return { status: r.status, text: await r.text() }; }
  // un nouveau QSO (q : ligne du carnet, adif : enregistrement ADIF) → résultats par service
  async upload(q, adif, only, skipDone) {
    const c = this.conf(), call = String(q.station_callsign || '').toUpperCase(), out = [];
    // QSO venu d'un SWISSLOG Web du PC : pas renvoyé aux carnets où le PC l'a déjà envoyé (case « envoyé » déjà cochée)
    let qx = {}; if (skipDone) { try { qx = JSON.parse(q.extra || '{}') || {}; } catch (_) {} }
    const DONE = { clublog: 'clublog', hamqth: 'hamqth', hrdlog: 'hrdlog', qrz: 'qrzcom', hamlog: 'hamlogeu', hamlogon: 'hamlogonline', qo100: 'app_swl_qo100dx', dxspot: 'app_swl_dxspot' };
    const done = (k) => skipDone && (k === 'eqsl' ? q.eqsl_sent === 'Y' : DONE[k] && qx[DONE[k] + '_qso_upload_status'] === 'Y');
    // service réglé (compte ou clé présents) mais envoi automatique décoché : noté pour le journal des envois (pas d'avertissement)
    const ready = { clublog: (x) => x.token || x.apikey, eqsl: (x) => x.user, hamlog: (x) => (x.rows || []).some((r) => r.key), hamlogon: () => this.hloRead().linked, hamqth: (x) => x.call && x.password, hrdlog: (x) => x.user && x.code, qrz: (x) => (x.rows || []).some((r) => r.key), qo100: (x) => x.apikey && isQo100(q), dxspot: (x) => x.host && spotFresh(q, x) };
    if (!only) for (const k of Object.keys(ready)) { try { if (c[k] && !c[k].auto && ready[k](c[k]) && !done(k)) out.push({ key: k, svc: NAMES[k], ok: false, off: true, msg: 'envoi automatique décoché' }); } catch (_) {} }
    const run = async (k, fn) => { if (only ? only !== k : !c[k].auto) return; if (done(k)) return; if (k === 'qo100' && !isQo100(q)) return; if (k === 'dxspot' && !only && !spotFresh(q, c[k])) return; try { out.push({ key: k, svc: NAMES[k], ok: true, msg: await fn(c[k]), silent: !!c[k].silent }); } catch (e) { out.push({ key: k, svc: NAMES[k], ok: false, msg: e.name === 'TimeoutError' ? 'délai dépassé' : e.message, transient: e.name === 'TimeoutError' || /fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket|HTTP 5\d\d/i.test(String(e.message) + ' ' + String(e.cause && e.cause.code)), silent: !!c[k].silent }); } };
    await Promise.all([
      run('clublog', async (s) => {
        if (s.token) { // API moderne : token « cl_… » (Club Log › Settings › API)
          try { const r = await this.clublogApi(s).qso(call || s.call || this.myCall, adif); return r && r.status === 'duplicate' ? 'déjà dans Club Log' : 'OK'; }
          catch (e) { if (e.fatal) { const c2 = this.conf(); c2.clublog.auto = false; this.writeRaw(c2); throw new Error(e.message + '. Envoi automatique vers Club Log désactivé (à recocher une fois corrigé)'); } throw e; } }
        if (!s.email || !s.password) throw new Error('e-mail ou mot de passe manquant'); if (!s.apikey) throw new Error('Club Log : collez votre Token (cl_…) dans Options › Carnets de trafic en ligne › CLUBLOG (à créer dans Club Log › Settings › API)');
        const r = await this.post('https://clublog.org/realtime.php', { email: s.email, password: s.password, callsign: call, adif, api: s.apikey }, s.timeout); if (r.status === 403) { const c2 = this.conf(); c2.clublog.auto = false; this.writeRaw(c2); throw new Error(clublogErr(403, r.text) + '. Envoi automatique vers Club Log désactivé (à recocher une fois corrigé)'); } // demandé par Club Log : couper le temps réel au premier 403
        if (r.status !== 200) throw new Error(clublogErr(r.status, r.text)); return r.text.slice(0, 120) || 'OK'; }),
      run('eqsl', async (s) => { if (!s.user || !s.password) throw new Error('Configuration eQSL : utilisateur ou mot de passe manquant');
        const rec = s.nick ? adif.replace(/<EOR>/i, `<APP_EQSL_QTH_NICKNAME:${s.nick.length}>${s.nick} <EOR>`) : adif;
        const u = 'https://www.eqsl.cc/qslcard/importADIF.cfm?' + new URLSearchParams({ ADIFData: `${APP} <ADIF_VER:5>3.1.0 <EOH> ${rec}`, EQSL_USER: s.user, EQSL_PSWD: s.password });
        // eQSL répond souvent lentement : au moins 30 s d'attente, quel que soit le réglage
        const r = await fetch(u, { signal: AbortSignal.timeout(Math.max(30, +s.timeout || 0) * 1000) }), t = (await r.text()).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
        if (r.status >= 500) throw new Error('eQSL : HTTP ' + r.status);
        if (/duplicate/i.test(t)) return 'déjà dans eQSL';
        if (/error|warning/i.test(t) && !/1 out of 1/i.test(t)) throw new Error((t.match(/(Error|Warning)[^.]*\.?/i) || [t.slice(0, 120)])[0]); return (t.match(/Result:[^.]*/i) || ['OK'])[0]; }),
      run('hamlog', async (s) => { const st = String(call || '').toUpperCase(), row = (s.rows || []).find((x) => x.call === st) || (!st && (s.rows || []).length === 1 ? s.rows[0] : null);
        if (!row || !row.key) throw new Error(`aucun mot de passe HAMLOG.EU pour ${st || 'cet indicatif'} (Options › Carnets de trafic en ligne › HAMLOG.EU)`);
        const r = await this.hleUpload(row, hleHead() + adif, s.timeout); if (!r.ok) throw new Error(r.msg); return 'QSO envoyé'; }),
      run('hamlogon', async (s) => { const st = String(call || s.station || (this.hloRead().calls || [])[0] || this.myCall).toUpperCase();
        let r = await this.hloSend(st, [adif], s.timeout), res = (r.j.results || [])[0], note = '';
        if (!(res && res.status === 'saved') && r.status !== 401 && r.status !== 403) { // refusé : nouvel essai en texte sans accents (ADIF « mal formé »)
          const aa = adifAscii(adif); await new Promise((w) => setTimeout(w, 1500));
          const r2 = await this.hloSend(st, [aa], s.timeout), res2 = (r2.j.results || [])[0]; if (res2 && res2.status === 'saved') { r = r2; res = res2; note = aa.replace(/\s+/g, '') !== adif.replace(/\s+/g, '') ? ' (envoyé sans accents)' : ''; } }
        if (res && res.status === 'saved') return (res.synchronization === 'pending' ? 'enregistré (synchronisation HAMLOG en attente)' : 'OK') + note;
        if (res) throw new Error(`${res.message || res.status}${res.http_status ? ' (HTTP ' + res.http_status + ')' : ''}`); throw new Error(this.hloErr(r)); }),
      run('hamqth', async (s) => this.hamqthSend(s, call, adif)),
      run('hrdlog', async (s) => { if (!s.user || !s.code) throw new Error('nom d’utilisateur ou code d’upload manquant');
        const r = await this.post('https://robot.hrdlog.net/NewEntry.aspx', { Callsign: s.user, Code: s.code, App: APP, ADIFData: adif }, s.timeout), e = r.text.match(/<error>([^<]*)/i);
        if (e || r.status !== 200) throw new Error(e ? e[1] : 'HTTP ' + r.status); return 'QSO envoyé'; }),
      run('qrz', async (s) => { const row = s.rows.find((x) => x.call === call) || s.rows[0]; if (!row || !row.key) throw new Error('aucune clé API (Callsign / API Key)');
        const r = await this.post('https://logbook.qrz.com/api', { KEY: row.key, ACTION: 'INSERT', ADIF: adif }, s.timeout), m = Object.fromEntries(new URLSearchParams(r.text));
        if (m.RESULT !== 'OK') { if (/duplicate/i.test(m.REASON || '')) return 'déjà dans le logbook QRZ'; throw new Error(m.REASON || m.RESULT || 'HTTP ' + r.status); } return 'LOGID ' + (m.LOGID || ''); }),
      run('qo100', async (s) => this.qo100Send(s, [qo100Record(q, { myGrid: this.myGrid, call: call || this.myCall })])),
      run('dxspot', async (s) => this.dxSpot(s, q, call || this.myCall)),
      run('udp', async (s) => { const sock = dgram.createSocket('udp4'), send = (b) => new Promise((ok, ko) => sock.send(Buffer.from(b), +s.port, s.ip, (e) => (e ? ko(e) : ok())));
        try {
          if (s.n1mm) { const ts = `${String(q.qso_date || '').slice(0, 10)} ${String(q.time_on || '').padEnd(8, ':00').slice(0, 8)}`, f = q.freq ? Math.round(q.freq * 100) : '';
            await send(`<?xml version="1.0" encoding="utf-8"?>\n<contactinfo><app>${APP}</app><timestamp>${esc(ts)}</timestamp><mycall>${esc(call)}</mycall><band>${esc(q.band)}</band><rxfreq>${f}</rxfreq><txfreq>${f}</txfreq><mode>${esc(q.mode)}</mode><call>${esc(q.call)}</call><snt>${esc(q.rst_sent)}</snt><rcv>${esc(q.rst_rcvd)}</rcv><gridsquare>${esc(q.gridsquare)}</gridsquare><name>${esc(q.name)}</name><comment>${esc(q.comment)}</comment></contactinfo>`); }
          if (s.adif) await send(adif);
        } finally { sock.close(); }
        return `envoyé à ${s.ip}:${s.port}`; }),
    ]);
    return out;
  }
  // spot DX Cluster : par la connexion déjà ouverte du programme (même serveur, même indicatif), sinon une courte connexion telnet
  async dxSpot(s, q, call, test) {
    const host = String(s.host || '').trim(), port = +s.port || 8000, me = String(s.call || call || this.myCall || '').toUpperCase().trim();
    if (!host) throw new Error('adresse du DX Cluster manquante'); if (!/^[A-Z0-9/]{3,15}(-\d{1,2})?$/.test(me)) throw new Error('indicatif de connexion au DX Cluster manquant ou invalide (ex. ON6DP ou ON6DP-5)');
    // la fenêtre DX-Cluster de SWISSLOG Web est déjà connectée à ce cluster avec cet indicatif : les spots passent par elle (une 2e connexion serait refusée)
    if (test && OnlineLogs.clusterIs && OnlineLogs.clusterIs(host, port, me)) return `la fenêtre DX-Cluster de SWISSLOG Web est déjà connectée à ${host}:${port} avec ${me} : les spots passeront par cette connexion`;
    let line = '', key = '';
    const seen = () => { if (key) { SPOTTED.set(key, Date.now()); if (SPOTTED.size > 2000) SPOTTED.delete(SPOTTED.keys().next().value); } };
    if (!test) { const f = spotFreqKhz(q), dx = String(q.call || '').toUpperCase(); if (!f || !dx) throw new Error('fréquence ou indicatif manquant : pas de spot');
      key = `${me}|${dx}|${q.band || f}`; if (Date.now() - (SPOTTED.get(key) || 0) < 30 * 60000) return 'déjà spotté il y a moins de 30 min';
      line = `DX ${f} ${dx} ${spotComment(q, s)}`.trim();
      if (OnlineLogs.clusterWrite && OnlineLogs.clusterWrite(host, port, me, line)) { seen(); return `spot envoyé (${line})`; } }
    const r = await new Promise((ok, ko) => {
      let buf = '', step = 0, done = false; const sock = net.connect({ host, port });
      const end = (e, m) => { if (done) return; done = true; clearTimeout(tm); try { sock.write('bye\r\n'); } catch (_) {} setTimeout(() => sock.destroy(), 300); e ? ko(e) : ok(m); };
      const tm = setTimeout(() => end(new Error(step ? 'pas de réponse du DX Cluster après la connexion' : `DX Cluster ${host}:${port} injoignable (délai dépassé)`)), Math.max(8, +s.timeout || 20) * 1000);
      const send = (t) => sock.write(t + '\r\n');
      // connexion : l'indicatif est envoyé à CHAQUE invite « login: » / « call: » (CC Cluster peut la reposer après sa bannière),
      // puis le spot part quand le cluster montre son invite de commande (« … de OP0P > »), ou 6 s après le dernier indicatif envoyé
      let logins = 0, mark = 0, spotT = null;
      const clean = (t) => t.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\xff]/g, '');
      const goSpot = () => { if (done || step === 2) return; clearTimeout(spotT);
        if (test) return end(null, `connexion réussie à ${host}:${port} (${me})`);
        step = 2; buf = ''; send(line); setTimeout(() => {
          if (/error|invalid|not allowed|not valid|unknown command|sorry/i.test(buf)) return end(new Error('refusé par le DX Cluster : ' + clean(buf).replace(/\s+/g, ' ').trim().slice(0, 120)));
          end(null, `spot envoyé (${line})`); }, 2500); };
      const loginNow = () => { if (done || step === 2 || logins >= 3) return; logins++; step = 1; send(me); mark = buf.length; clearTimeout(spotT); spotT = setTimeout(goSpot, 6000); };
      sock.on('connect', () => { setTimeout(() => { if (!step && !buf.length) loginNow(); }, 3000); setTimeout(() => { if (!step) loginNow(); }, 7000); }); // pas d'invite : indicatif envoyé quand même
      sock.on('data', (d) => { buf += d.toString('latin1'); if (buf.length > 20000) { mark = Math.max(0, mark - (buf.length - 5000)); buf = buf.slice(-5000); }
        if (step === 2) return; const fresh = clean(buf.slice(mark)).replace(/\s+$/, ' ');
        if (/(login|call(sign)?)\s*:?\s*$/i.test(fresh.slice(-80))) return loginNow(); // invite (encore) : on (re)donne l'indicatif
        if (step === 1 && />\s*$/.test(fresh) && fresh.trim().length > 1) goSpot(); }); // invite de commande du cluster
      sock.on('error', (e) => end(new Error(`DX Cluster ${host}:${port} : ${e.code || e.message}`)));
      sock.on('close', () => { if (done) return; if (step === 2) return end(null, `spot envoyé (${line})`);
        // ce que le cluster a dit avant de couper (« already connected », « invalid callsign »…)
        const said = buf.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').replace(/[^\x20-\x7e\n]/g, '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean).slice(-3).join(' | ').slice(0, 160);
        const dup = /already|another stream|d[eé]j[aà] connect/i.test(buf);
        end(new Error(dup ? `${me} est déjà connecté à ce DX Cluster (fenêtre DX-Cluster, JTDX-ON, un autre programme…) : le cluster refuse une 2e connexion. Mettez un indicatif de connexion avec un SSID, par exemple ${me.replace(/-\d+$/, '')}-5.${said ? ' (cluster : ' + said + ')' : ''}`
          : `le DX Cluster a fermé la connexion ${step ? 'après l’envoi de l’indicatif ' + me : 'avant de demander l’indicatif'}${said ? ' — il a répondu : ' + said : ''}. Si ${me} y est déjà connecté par un autre programme, mettez un indicatif avec un SSID (ex. ${me.replace(/-\d+$/, '')}-5).`)); });
    });
    seen(); return r;
  }
  // HamQTH API v2 : tout le log en un fichier (remplace le log HamQTH) — connexion (jeton 60 min), envoi .adi.gz, suivi jusqu'à « done »
  async hamqthFullUpload(adifText, callsign, say, stop) {
    const s = this.conf().hamqth; if (!s.call || !s.password) throw new Error('HamQTH : indicatif ou mot de passe manquant (Options › Carnets de trafic en ligne › HAMQTH)');
    const lg = await fetch('https://www.hamqth.com/api/v2/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ callsign: s.call, password: s.password }), signal: AbortSignal.timeout(30000) });
    const lj = await lg.json().catch(() => ({})); if (!lg.ok || !lj.token) throw new Error(`HamQTH : connexion refusée (HTTP ${lg.status}${lg.status === 429 ? ' — trop d’essais, attendez ' + (lg.headers.get('retry-after') || '?') + ' s' : ''})`);
    const raw = Buffer.isBuffer(adifText) ? adifText.length : Buffer.byteLength(adifText); if (raw > 199e6) throw new Error(`HamQTH : fichier trop gros (${Math.round(raw / 1e6)} Mo une fois décompressé ; HamQTH accepte 200 Mo au plus)`);
    const gz = require('zlib').gzipSync(Buffer.isBuffer(adifText) ? adifText : Buffer.from(adifText, 'utf8'), { level: 9 }); if (gz.length > 20e6) throw new Error('HamQTH : fichier trop gros (plus de 20 Mo compressé)');
    const fd = new FormData(); fd.append('file', new Blob([gz]), 'log.adi.gz'); if (callsign && callsign.toUpperCase() !== s.call.toUpperCase()) fd.append('callsign', callsign.toUpperCase());
    const up = await fetch('https://www.hamqth.com/api/v2/log/uploads', { method: 'POST', headers: { Authorization: 'Bearer ' + lj.token }, body: fd, signal: AbortSignal.timeout(300000) });
    const uj = await up.json().catch(() => ({})); if (up.status !== 202) throw new Error(`HamQTH : envoi refusé (HTTP ${up.status}${uj.error ? ' — ' + (uj.error.message || uj.error) : ''})`);
    say(`HamQTH : fichier reçu (${Math.round(gz.length / 1024)} Ko compressés), import en cours chez HamQTH…`);
    const url = new URL(uj.statusUrl || up.headers.get('location') || '', 'https://www.hamqth.com').href;
    for (let i = 0; i < 240 && !stop(); i++) { await new Promise((r) => setTimeout(r, 5000));
      const st = await fetch(url, { headers: { Authorization: 'Bearer ' + lj.token }, signal: AbortSignal.timeout(30000) }).then((r) => r.json()).catch(() => ({}));
      if (st.status === 'done') return st; if (st.status === 'failed') throw new Error('HamQTH : import refusé — ' + (st.error || 'erreur inconnue'));
      if (i % 6 === 5) say('HamQTH : import toujours en cours…'); }
    throw new Error('HamQTH : import toujours en cours après 20 minutes — regardez votre log sur hamqth.com');
  }
  // ---------------------------------------------------------------- HAMLOG.ONLINE (API v2) : association par code (OAuth « device »), sans mot de passe
  // Jetons dans DATA/hamlog-online.json (600), jamais renvoyés au navigateur. Accès 60 min, renouvellement 90 jours (à usage unique, renouvelé à chaque fois).
  hloFile() { return this.file.replace(/onlinelogs(-[^\\/]*)?\.json$/, 'hamlog-online$1.json'); } // un fichier par carnet (hamlog-online-OP0P.json…)
  hloRead() { try { return JSON.parse(fs.readFileSync(this.hloFile(), 'utf8')) || {}; } catch (_) { return {}; } }
  hloWrite(o) { const f = this.hloFile(); fs.writeFileSync(f, JSON.stringify(o), { mode: 0o600 }); try { fs.chmodSync(f, 0o600); } catch (_) {} }
  hloStore(j, fresh) { const o = fresh ? { linked: new Date().toISOString() } : this.hloRead(); o.access = j.access_token; if (j.refresh_token) o.refresh = j.refresh_token;
    o.exp = Date.now() + (+j.expires_in || 3600) * 1000; if (j.refresh_expires_in) o.rexp = Date.now() + j.refresh_expires_in * 1000; if (j.scope) o.scope = j.scope; delete o.lost; this.hloWrite(o); }
  hloPub(p) { return p ? { state: p.state, user_code: p.user_code, uri: p.uri, full: p.full, expires: p.exp, msg: p.msg } : null; }
  async hloLink(device) {
    // chaque clic sur « Associer » demande un nouveau code (l'ancien est abandonné : sa boucle d'interrogation s'arrête)
    if (this._hloPend && this._hloPend.state === 'pending') this._hloPend.state = 'abandoned';
    const r = await fetch(HLO + '/oauth/authorization', { method: 'POST', body: new URLSearchParams({ application_name: 'SWISSLOG Web', device_name: String(device || 'SWISSLOG Web').slice(0, 140), scope: 'qsos:read qsos:write' }), signal: AbortSignal.timeout(20000) });
    const j = await r.json().catch(() => ({})); if (!r.ok || !j.device_code) throw new Error(`HAMLOG.ONLINE refuse la demande d’association (HTTP ${r.status}${j.error ? ' — ' + (j.error_description || j.error) : ''})`);
    const p = this._hloPend = { device: j.device_code, user_code: j.user_code, uri: j.verification_uri, full: j.verification_uri_complete || j.verification_uri, exp: Date.now() + (+j.expires_in || 600) * 1000, interval: Math.max(5, +j.interval || 5), state: 'pending', msg: '' };
    this.hloPoll(p); return this.hloPub(p);
  }
  async hloPoll(p) {
    while (p.state === 'pending' && this._hloPend === p) {
      await new Promise((ok) => setTimeout(ok, p.interval * 1000));
      if (Date.now() > p.exp) { p.state = 'error'; p.msg = 'Le code a expiré (10 minutes) : cliquez à nouveau sur « Associer ».'; return; }
      try {
        const r = await fetch(HLO + '/oauth/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: p.device }), signal: AbortSignal.timeout(30000) });
        const j = await r.json().catch(() => ({}));
        if (r.ok && j.access_token) { this.hloStore(j, true); p.state = 'ok'; p.device = ''; p.msg = 'Associé.'; try { await this.hloConnection(); } catch (_) {} return; }
        if (j.error === 'authorization_pending') continue;
        if (j.error === 'slow_down') { p.interval = Math.max(p.interval + 5, +r.headers.get('retry-after') || 0); continue; }
        p.state = 'error'; p.device = '';
        p.msg = { access_denied: 'Accès refusé sur HAMLOG.ONLINE.', expired_token: 'Le code a expiré : cliquez à nouveau sur « Associer ».', invalid_grant: 'Code refusé par HAMLOG.ONLINE : cliquez à nouveau sur « Associer ».' }[j.error] || `Erreur HAMLOG.ONLINE (HTTP ${r.status}${j.error ? ' — ' + j.error : ''})`; return;
      } catch (_) { /* réseau : on réessaie au prochain intervalle */ }
    }
  }
  // jeton d'accès valable (renouvelé si besoin ; un seul renouvellement à la fois, car le jeton de renouvellement ne sert qu'une fois)
  async hloToken(force) {
    if (this.mirrored) throw new Error('HAMLOG.ONLINE : sur un PC relié au log en ligne, c’est le log en ligne qui envoie les QSO à HAMLOG.ONLINE (association à faire sur le log en ligne)');
    const o = this.hloRead();
    if (!o.refresh && !o.access) throw new Error(o.lost ? 'HAMLOG.ONLINE : l’association a expiré ou a été révoquée — refaites « 🔗 Associer » dans Options › Carnets de trafic en ligne › HAMLOG.ONLINE' : 'HAMLOG.ONLINE : SWISSLOG Web n’est pas encore associé à votre compte (Options › Carnets de trafic en ligne › HAMLOG.ONLINE › 🔗 Associer)');
    if (!force && o.access && o.exp > Date.now() + 60000) return o.access;
    if (this._hloRef) return this._hloRef;
    this._hloRef = (async () => { try {
      const r = await fetch(HLO + '/oauth/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: o.refresh || '' }), signal: AbortSignal.timeout(30000) });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.access_token) { this.hloStore(j); return j.access_token; }
      if (r.status === 400 || r.status === 401) { this.hloWrite({ lost: new Date().toISOString() }); throw new Error('HAMLOG.ONLINE : l’association a expiré ou a été révoquée — refaites « 🔗 Associer » dans Options › Carnets de trafic en ligne › HAMLOG.ONLINE'); }
      throw new Error(`HAMLOG.ONLINE : renouvellement du jeton impossible (HTTP ${r.status}${j.error ? ' — ' + j.error : ''})`);
    } finally { this._hloRef = null; } })();
    return this._hloRef;
  }
  async hloReq(method, p, body, t) {
    for (let k = 0; k < 2; k++) {
      const tok = await this.hloToken(k > 0);
      const r = await fetch(HLO + p, { method, headers: { Authorization: 'Bearer ' + tok, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout((+t || 20) * 1000) });
      if (r.status === 401 && k === 0) continue;
      const text = await r.text(); let j = {}; try { j = JSON.parse(text) || {}; } catch (_) {}
      return { status: r.status, j, text, retry: +r.headers.get('retry-after') || 0 };
    }
  }
  hloErr(r) { const e = r.j && (r.j.message || r.j.error_description || (r.j.error && (r.j.error.message || r.j.error)) || r.j.detail);
    return `HAMLOG.ONLINE : HTTP ${r.status}${e ? ' — ' + (typeof e === 'string' ? e : JSON.stringify(e)).slice(0, 200) : r.text ? ' — ' + r.text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160) : ''}`
      + (r.status === 401 ? ' → refaites « 🔗 Associer »' : r.status === 403 ? ' → indicatif non autorisé pour SWISSLOG Web : refaites « 🔗 Associer » et cochez cet indicatif sur HAMLOG.ONLINE' : ''); }
  // de 1 à 50 enregistrements ADIF par requête (≤ 256 Kio)
  async hloSend(station, records, t) { return this.hloReq('POST', '/qsos?station_callsign=' + encodeURIComponent(String(station || '').toUpperCase()), { adif: records.join('') }, t); }
  // gros envoi : fichier ADIF en arrière-plan (POST /imports, ≤ 50 Mio), suivi jusqu'à « completed » ; compteurs ajoutés / mis à jour / doublons / refusés
  async hloImport(station, adifText, say, stop) {
    const buf = Buffer.from(adifText, 'utf8'); if (buf.length > 50 * 1048576) throw new Error('HAMLOG.ONLINE : fichier de plus de 50 Mio');
    const up = async () => { for (let k = 0; k < 2; k++) { const tok = await this.hloToken(k > 0), fd = new FormData(); fd.append('file', new Blob([buf], { type: 'text/plain' }), 'swisslog-web.adi');
      const r = await fetch(HLO + '/imports?station_callsign=' + encodeURIComponent(station), { method: 'POST', headers: { Authorization: 'Bearer ' + tok, Accept: 'application/json' }, body: fd, signal: AbortSignal.timeout(600000) });
      if (r.status === 401 && k === 0) continue; const text = await r.text(); let j = {}; try { j = JSON.parse(text) || {}; } catch (_) {} return { status: r.status, j, text, retry: +r.headers.get('retry-after') || 0 }; } };
    const r = await up(); if (r.status !== 202 && r.status !== 200) throw new Error(this.hloErr(r));
    say(`HAMLOG.ONLINE : fichier de ${station} reçu (${Math.round(buf.length / 1024)} Ko), import en file d’attente…`);
    const sp = String(r.j.status_url || '/api/v2/imports/' + r.j.import_id).replace(/^\/api\/v2/, ''); let last = '';
    for (let i = 0; i < 720 && !stop(); i++) { await new Promise((ok) => setTimeout(ok, 5000));
      const st = await this.hloReq('GET', sp).catch(() => null); if (!st || st.status !== 200) continue; const c = st.j.counts || {}, line = `${st.j.status} — ${c.processed ?? '?'} / ${c.total ?? '?'}`;
      if (/^(completed|complete|done|finished|success)$/i.test(st.j.status || '')) return st.j; if (/deleted|deletion|unknown|fail|error/i.test(st.j.status || '')) throw new Error('HAMLOG.ONLINE : import ' + st.j.status);
      // tous les QSO traités (processed = total) mais le statut reste « processing » (fin du traitement chez HAMLOG.ONLINE) : terminé après 3 lectures identiques
      if (c.total && c.processed >= c.total) { this._hloFull = (this._hloFull || 0) + 1; if (this._hloFull >= 3) { this._hloFull = 0; say(`HAMLOG.ONLINE : les ${c.total} QSO sont traités (statut « ${st.j.status} »)`); return st.j; } } else this._hloFull = 0;
      if (line !== last && i % 3 === 2) { say('HAMLOG.ONLINE : import ' + line); last = line; } }
    throw new Error(stop() ? 'Arrêté (l’import continue chez HAMLOG.ONLINE)' : 'HAMLOG.ONLINE : import toujours en cours après 60 minutes — regardez votre log sur hamlog.online');
  }
  async hloConnection() { const r = await this.hloReq('GET', '/connection'); if (r.status !== 200) throw new Error(this.hloErr(r));
    const o = this.hloRead(); o.calls = r.j.station_callsigns || []; o.perms = r.j.permissions || []; this.hloWrite(o); return r.j; }
  hloStatus() { const o = this.hloRead(); return { pend: this.hloPub(this._hloPend), linked: !!(o.refresh || o.access), since: o.linked || '', calls: o.calls || [], rexp: o.rexp || 0, lost: o.lost || '' }; }
  async hloUnlink() { let msg = 'Association supprimée dans SWISSLOG Web.';
    if (this.hloStatus().linked) try { const r = await this.hloReq('DELETE', '/connection'); msg += r.status === 200 ? ' HAMLOG.ONLINE l’a aussi révoquée.' : ' (HAMLOG.ONLINE : HTTP ' + r.status + ' — supprimez-la aussi dans les logiciels connectés de votre compte HAMLOG.ONLINE.)'; } catch (e) { msg += ' (' + e.message + ')'; }
    this._hloPend = null; this.hloWrite({}); return msg; }
  async hloTest() { const j = await this.hloConnection(), o = this.hloRead();
    return ['✔ Connexion HAMLOG.ONLINE valable', `Application : ${j.application || '?'} — appareil : ${j.device_name || '?'}`, `Indicatifs autorisés : ${(j.station_callsigns || []).join(', ') || '(aucun)'}`,
      `Autorisations : ${(j.permissions || []).join(', ') || '?'}`, o.rexp ? `Renouvellement automatique jusqu’au ${new Date(o.rexp).toISOString().slice(0, 10)} (prolongé à chaque utilisation)` : ''].filter(Boolean); }
  // QRZ Logbook : vérifie chaque clé (ACTION=STATUS) — à quel indicatif elle appartient et combien de QSO le logbook contient
  // HamQTH, API v2 : jeton de connexion gardé 55 minutes (une seule connexion par heure au lieu d'une par QSO, comme le demande HamQTH),
  // ou clé d'API « hqk_… » collée dans le champ mot de passe (pas de connexion du tout). Mot de passe refusé : envoi automatique coupé.
  async hamqthToken(s, force) {
    if (/^hqk_[0-9a-f]{64}$/i.test(String(s.password || '').trim())) return String(s.password).trim();
    const key = s.call + '|' + s.password; if (!force && this._hq && this._hq.key === key && this._hq.exp > Date.now()) return this._hq.tok;
    if (this._hqWait && this._hqWait > Date.now()) { const e = new Error(`HamQTH : connexion bloquée encore ${Math.ceil((this._hqWait - Date.now()) / 1000)} s (trop d’échecs) — nouvel essai plus tard`); e.name = 'TimeoutError'; throw e; }
    const r = await fetch('https://www.hamqth.com/api/v2/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ callsign: s.call, password: s.password }), signal: AbortSignal.timeout(Math.max(15, +s.timeout || 0) * 1000) });
    const t = await r.text(); let j = {}; try { j = JSON.parse(t); } catch (_) {}
    if (r.ok && j.token) { this._hq = { key, tok: j.token, exp: Date.now() + Math.min(55 * 60, (+j.expiresIn || 3600) - 120) * 1000 }; return j.token; }
    const msg = j.message || j.error || t.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) || 'HTTP ' + r.status;
    if (r.status === 429) { this._hqWait = Date.now() + (+r.headers.get('retry-after') || 60) * 1000; const e = new Error(`HamQTH : ${msg} — nouvel essai automatique plus tard`); e.name = 'TimeoutError'; throw e; }
    if (r.status === 401 || r.status === 403) { const c2 = this.conf(); c2.hamqth.auto = false; this.writeRaw(c2);
      throw new Error(`HamQTH refuse le mot de passe (${msg}). Envoi automatique vers HamQTH désactivé : vérifiez l’indicatif et le mot de passe dans Options › Carnets de trafic en ligne › HAMQTH (bouton « Tester »), puis recochez-le`); }
    throw new Error(`HamQTH : connexion impossible (${msg})`);
  }
  async hamqthSend(s, call, adif) {
    if (!s.call || !s.password) throw new Error('indicatif ou mot de passe manquant');
    const qso = {}; const re = /<([A-Za-z0-9_]+):(\d+)(?::[A-Za-z])?>/g; let m;
    while ((m = re.exec(adif))) { const k = m[1].toLowerCase(); if (k === 'eor' || k === 'eoh') continue; qso[k] = adif.substr(m.index + m[0].length, +m[2]); re.lastIndex = m.index + m[0].length + +m[2]; }
    const own = String(call || '').toUpperCase(), q = own && own !== String(s.call).toUpperCase() ? '?callsign=' + encodeURIComponent(own) : '';
    for (let a = 0; a < 2; a++) {
      const tok = await this.hamqthToken(s, a > 0);
      const r = await fetch('https://www.hamqth.com/api/v2/log/qso' + q, { method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ qso }), signal: AbortSignal.timeout(Math.max(15, +s.timeout || 0) * 1000) });
      const t = await r.text(); let j = {}; try { j = JSON.parse(t); } catch (_) {}
      const msg = j.message || j.error || t.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'HTTP ' + r.status;
      if (r.status === 201 || r.status === 200) return 'QSO envoyé';
      if (r.status === 409) return 'déjà dans HamQTH';
      if (r.status === 401 && a === 0 && !/^hqk_/i.test(tok)) { this._hq = null; continue; } // jeton expiré : une nouvelle connexion
      if (r.status === 401) { const c2 = this.conf(); c2.hamqth.auto = false; this.writeRaw(c2); throw new Error(`HamQTH refuse la clé ou le jeton (${msg}). Envoi automatique vers HamQTH désactivé : vérifiez Options › Carnets de trafic en ligne › HAMQTH, puis recochez-le`); }
      if (r.status === 403) throw new Error(`HamQTH : l’indicatif ${own} n’est pas un log de votre compte HamQTH ${s.call} (${msg})`);
      if (r.status === 429) { const e = new Error(`HamQTH : ${msg} — nouvel essai automatique plus tard`); e.name = 'TimeoutError'; throw e; }
      if (r.status >= 500) throw new Error(`HTTP ${r.status} ${msg}`);
      throw new Error(`HamQTH a refusé le QSO (HTTP ${r.status} : ${msg})`);
    }
  }
  // HamQTH : vérifie l'indicatif et le mot de passe (connexion à l'API, aucun QSO envoyé)
  async hamqthTest(o = {}) { // o : indicatif / mot de passe tapés mais pas encore enregistrés (sinon ceux qui sont enregistrés)
    const s = { ...this.conf().hamqth }; if (o.call) s.call = String(o.call).trim().toUpperCase(); if (o.password) s.password = String(o.password); const typed = !!o.password; const autoTyped = typeof o.auto === 'boolean' && o.auto !== !!s.auto; if (typeof o.auto === 'boolean') s.auto = o.auto; // case cochée mais pas encore enregistrée
    if (/^hqk_[0-9a-f]{64}$/i.test(String(s.password).trim())) return ['ℹ Clé d’API HamQTH (hqk_…) : pas de connexion nécessaire ; elle sera vérifiée au prochain QSO envoyé.']; if (!s.call || !s.password) return ['✖ Indicatif ou mot de passe HamQTH manquant.'];
    try { const r = await fetch('https://www.hamqth.com/api/v2/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ callsign: s.call, password: s.password }), signal: AbortSignal.timeout(30000) });
      const t = await r.text(); let j = {}; try { j = JSON.parse(t); } catch (_) {}
      if (r.ok && j.token) return [`✔ ${s.call} : connexion à HamQTH réussie — le mot de passe ${typed ? 'que vous avez tapé' : 'enregistré'} est correct` + (typed ? ' (cliquez sur OK pour l’enregistrer)' : ''), s.auto ? '✔ Envoi automatique activé' + (autoTyped ? ' (cliquez sur OK pour l’enregistrer)' : '') : 'ℹ Envoi automatique désactivé : cochez-le pour envoyer chaque nouveau QSO' + (autoTyped ? ' (cliquez sur OK pour l’enregistrer)' : '')];
      const msg = j.message || j.error || t.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150) || 'HTTP ' + r.status;
      return [`✖ ${s.call} : ${msg}` + (typed ? ' (mot de passe tapé)' : ' (mot de passe enregistré)'), /too many/i.test(msg) ? 'Attendez quelques minutes que HamQTH débloque le compte, puis testez à nouveau.' : 'Vérifiez l’indicatif (nom d’utilisateur HamQTH) et le mot de passe de votre compte hamqth.com.'];
    } catch (e) { return ['✖ HamQTH injoignable : ' + (e.name === 'TimeoutError' ? 'délai dépassé' : e.message)]; }
  }
  // ---------- HAMLOG.EU : pas d'interface publique pour les programmes. SWISSLOG Web fait comme vous dans le navigateur : connexion avec
  // l'indicatif et le mot de passe (formulaire du site), puis envoi d'un fichier ADIF par la page « UPLOAD MY LOG », toujours en mode
  // « ajouter / compléter » (jamais « effacer tout le log d'abord »). Une session par indicatif, gardée 15 minutes (le site l'expire après 20).
  async hleLogin(row, t, force) { this._hle = this._hle || {}; const k = row.call, c = this._hle[k];
    if (!force && c && Date.now() - c.at < 15 * 60e3) return c.cookie;
    const jar = new Map(), keep = (r) => { for (const h of (r.headers.getSetCookie ? r.headers.getSetCookie() : [])) { const [kv] = h.split(';'); const i = kv.indexOf('='); if (i > 0) jar.set(kv.slice(0, i).trim(), kv.slice(i + 1).trim()); } },
      ck = () => [...jar].map(([a, b]) => a + '=' + b).join('; '), tm = () => AbortSignal.timeout(Math.max(10, +t || 15) * 1000), H = () => ({ 'User-Agent': this.product, Cookie: ck() });
    keep(await fetch(HLE + 'Login', { headers: H(), redirect: 'manual', signal: tm() }));
    keep(await fetch(HLE + 'index.php?pg=22&login=1', { method: 'POST', headers: { ...H(), 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ user: row.call, pwd: row.key }).toString(), redirect: 'manual', signal: tm() }));
    const chk = await fetch(HLE + 'index.php?pg=57&m=upload', { headers: H(), redirect: 'manual', signal: tm() }); keep(chk); const html = await chk.text();
    if (!/name=["']?logfile/i.test(html)) { delete this._hle[k]; throw new Error(`HAMLOG.EU refuse la connexion de ${row.call} : vérifiez l’indicatif et le mot de passe`); }
    this._hle[k] = { cookie: ck(), at: Date.now() }; return this._hle[k].cookie; }
  // Envoi d'un fichier : comme dans le navigateur. 1) la page « UPLOAD MY LOG » donne le formulaire (adresse d'envoi et champs cachés lus
  //  dans la page, pas devinés) ; 2) envoi du fichier ; 3) on suit les pages qui suivent (redirection, rafraîchissement, lien JavaScript, cadre) :
  //  c'est là que HAMLOG.EU lance la « conversion » qui met les QSO dans le log ; 4) contrôle dans la page ERROR LOG : la ligne de notre
  //  fichier doit dire « Conversion ended ». Sans cette preuve, les QSO ne sont PAS marqués « envoyés » (avant la 4.46 ils l'étaient).
  async hleUpload(row, adifText, t) {
    const tm = (x) => AbortSignal.timeout(Math.max(x, +t || 15) * 1000), UA = this.product, abs = (u) => new URL(String(u).replace(/&amp;/g, '&'), HLE).href;
    const fname = String(row.call).replace(/[^A-Z0-9]/gi, '_') + '_swisslog-web_' + Date.now().toString(36) + '.adi';
    for (let a = 0; a < 2; a++) {
      const cookie = await this.hleLogin(row, t, a > 0), H = { 'User-Agent': UA, Cookie: cookie };
      let pg = await fetch(HLE + 'index.php?pg=57&m=upload', { headers: H, signal: tm(15) }), ph = await pg.text();
      // la page lue sans suivre de redirection (comme au contrôle de connexion, où le champ « logfile » a été vu) si celle-ci n'a pas le formulaire
      if (!/name=["']?logfile/i.test(ph)) { const p2 = await fetch(HLE + 'index.php?pg=57&m=upload', { headers: H, redirect: 'manual', signal: tm(15) }), h2 = await p2.text(); if (/name=["']?logfile/i.test(h2)) { pg = p2; ph = h2; } }
      // le formulaire d'envoi : celui qui contient le champ fichier « logfile » (le site n'écrit pas toujours enctype="multipart/form-data"),
      //  sinon un formulaire multipart ou d'envoi (uplmode) ; HTML mal fermé : du <form> qui précède le champ jusqu'au </form> suivant
      const forms = [...ph.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/gi)].map((m) => m[0]);
      let fm = forms.find((f) => /name=["']?logfile/i.test(f)) || forms.find((f) => /multipart/i.test(f)) || forms.find((f) => /uplmode/i.test(f));
      if (!fm && /name=["']?logfile/i.test(ph)) { const i = ph.search(/name=["']?logfile/i), j = ph.lastIndexOf('<form', i), e = ph.indexOf('</form>', i);
        fm = j >= 0 ? ph.slice(j, e > 0 ? e + 7 : undefined) : '<form action="index.php?pg=57&uplmode=save&uplmode2=normal">' + ph.slice(Math.max(0, i - 4000), i + 4000) + '</form>'; }
      if (!fm) { if (/name=["']?pwd/i.test(ph)) { this._hle[row.call] = null; continue; }
        // page gardée pour comprendre ce que le site a renvoyé (sans mot de passe : c'est la page « UPLOAD MY LOG » telle que le site l'envoie)
        try { fs.writeFileSync(path.join(path.dirname(this.file), 'hamlog-eu-debug.txt'), `SWISSLOG Web — page UPLOAD MY LOG ${new Date().toISOString()} — HTTP ${pg.status} ${pg.url}\n\n${ph.replace(/<script\b[\s\S]*?<\/script>/gi, '').slice(0, 60000)}`); } catch (_) {}
        if (a === 0) { this._hle[row.call] = null; continue; } // 2e essai avec une nouvelle session
        return { ok: false, msg: `HAMLOG.EU : formulaire « UPLOAD MY LOG » introuvable (HTTP ${pg.status}) — page gardée dans hamlog-eu-debug.txt` }; }
      const act = ((fm.match(/<form\b[^>]*\baction=["']([^"']*)["']/i) || [])[1]) || 'index.php?pg=57&uplmode=save&uplmode2=normal';
      const fd = new FormData(), seen = new Set();
      for (const m of fm.matchAll(/<input\b[^>]*>/gi)) { const tag = m[0], nm = (tag.match(/\bname=["']?([^"'\s>]+)/i) || [])[1], ty = ((tag.match(/\btype=["']?([^"'\s>]+)/i) || [])[1] || 'text').toLowerCase(), v = ((tag.match(/\bvalue=["']([^"']*)["']/i) || tag.match(/\bvalue=([^\s>]+)/i) || [])[1]) ?? '';
        if (!nm || ty === 'file' || ty === 'button' || ty === 'reset' || ty === 'image') continue;
        if (nm === 'upldellog') { if (!seen.has(nm)) { fd.append(nm, '1'); seen.add(nm); } continue; } // toujours « ajouter / compléter », jamais « effacer le log »
        if ((ty === 'checkbox' || ty === 'radio') && !/\bchecked\b/i.test(tag)) continue; if (ty === 'submit' && seen.has(nm)) continue;
        fd.append(nm, v); seen.add(nm); }
      for (const m of fm.matchAll(/<select\b[^>]*\bname=["']?([^"'\s>]+)[^>]*>([\s\S]*?)<\/select>/gi)) { const o = (m[2].match(/<option\b[^>]*\bselected\b[^>]*>/i) || m[2].match(/<option\b[^>]*>/i) || [''])[0]; fd.append(m[1], (o.match(/\bvalue=["']?([^"'\s>]*)/i) || [])[1] ?? ''); }
      if (!seen.has('upl_submit') && !/name=["']?upl_submit/i.test(fm)) fd.append('upl_submit', 'Upload start');
      const fileField = (fm.match(/<input\b[^>]*type=["']?file[^>]*\bname=["']?([^"'\s>]+)/i) || fm.match(/<input\b[^>]*\bname=["']?([^"'\s>]+)[^>]*type=["']?file/i) || [])[1] || 'logfile';
      fd.append(fileField, new Blob([adifText.replace(/\r?\n/g, '\r\n')], { type: 'application/octet-stream' }), fname);
      const t0 = Date.now(), dbg = [], keepDbg = (what, u, rr, h) => dbg.push(`===== ${what} — HTTP ${rr.status} — ${String(u).replace(/^https?:\/\/[^/]+/, '')}${rr.headers.get('location') ? ' → ' + rr.headers.get('location') : ''}\n${String(h).slice(0, 40000)}`);
      const saveDbg = () => { try { fs.writeFileSync(path.join(path.dirname(this.file), 'hamlog-eu-debug.txt'), `SWISSLOG Web — dernier envoi HAMLOG.EU ${new Date().toISOString()} (${fname})\nFormulaire : ${act}\nChamps : ${[...fd.keys()].join(', ')}\n\n` + dbg.join('\n\n')); } catch (_) {} };
      let r = await fetch(abs(act), { method: 'POST', headers: H, body: fd, redirect: 'manual', signal: tm(60) }), html = await r.text(); keepDbg('réponse à l’envoi', act, r, html);
      if (/name=["']?pwd/i.test(html) && !/name=["']?logfile/i.test(html)) { this._hle[row.call] = null; continue; } // session expirée : reconnexion
      if (r.status >= 400) return { ok: false, msg: `HAMLOG.EU : HTTP ${r.status}` };
      // pages suivantes (au plus 6) : c'est souvent la page suivante qui lance la conversion du fichier
      const visited = new Set(), hn = (x) => new URL(x).hostname.replace(/^www\./, '');
      // la page « The upload of logfile successful » lance la conversion par un cadre invisible (hadm.php?hpg=3…) : on l'ouvre et on attend sa fin
      for (let hop = 0; hop < 6; hop++) {
        let nx = r.status >= 300 && r.status < 400 ? r.headers.get('location') : null;
        if (!nx) { const mm = html.match(/<iframe\b[^>]*\bsrc=["']((?:[^"']*\/)?hadm\.php[^"']*)["']/i) || html.match(/http-equiv=["']?refresh["']?[^>]*content=["'][^"']*url=([^"'>]+)/i) || html.match(/(?:window\.|document\.)?location(?:\.href)?\s*=\s*["']([^"']+)["']/i) || html.match(/location\.replace\(\s*["']([^"']+)["']/i) || [...html.matchAll(/<iframe\b[^>]*\bsrc=["']([^"']+)["']/gi)].find((x) => !/^https?:/i.test(x[1]) || hn(abs(x[1])) === hn(HLE)); nx = mm && mm[1]; }
        if (!nx || /^(javascript:|#)/i.test(nx)) break; const u = abs(nx); if (visited.has(u) || hn(u) !== hn(HLE) || /hadm\.php\?hpg=6\b/.test(u)) break; // (hpg=6 : bandeau DX Cluster, pas la conversion) visited.add(u);
        r = await fetch(u, { headers: H, redirect: 'manual', signal: tm(600) }); html = await r.text(); keepDbg('page suivante', u, r, html); }
      const page = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').replace(/\bERROR LOG\b/g, ' ');
      const bad = (page.match(/(?:Sorry|Error|wrong|invalid|failed|too (?:big|large|many))[^.!]{0,200}[.!]/i) || [])[0];
      // preuve : la page ERROR LOG (dernière ligne = dernier fichier reçu) ; la conversion peut prendre quelques secondes
      const t1 = Date.now();
      for (let k = 0; k < 12; k++) {
        if (k) await new Promise((w) => setTimeout(w, 4000));
        let eh = ''; try { const er = await fetch(HLE + 'error_log_1', { headers: H, signal: tm(20) }); eh = await er.text(); if (k === 0) keepDbg('ERROR LOG', 'error_log_1', er, eh); } catch (_) { continue; }
        const et = eh.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
        const i = et.indexOf(fname); if (i < 0) continue;
        const det = et.slice(i + fname.length, i + fname.length + 600).split(/\bLinks\b|SWISSLOG QRZ\.COM/)[0].trim();
        if (/Conversion ended/i.test(det)) { saveDbg(); const extra = det.replace(/Conversion ended:?\s*[\d\- :]*(UTC)?/i, '').trim(); return { ok: true, msg: 'conversion terminée par HAMLOG.EU' + (extra ? ' — ' + extra.slice(0, 200) : '') }; }
        if (det && /[a-z]{4}/i.test(det) && /sorry|missing|error|wrong|invalid|fail/i.test(det)) { saveDbg(); return { ok: false, msg: 'HAMLOG.EU : ' + det.slice(0, 250) }; }
        if (Date.now() - t1 > 45e3) break; }
      saveDbg(); return { ok: false, msg: 'HAMLOG.EU a reçu le fichier mais ne confirme pas l’avoir mis dans votre log' + (bad ? ' (' + bad.trim().slice(0, 160) + ')' : '') + ' — QSO non marqués « envoyés ». En attendant, envoyez le fichier vous-même par la page UPLOAD MY LOG de hamlog.eu.' };
    }
    return { ok: false, msg: `HAMLOG.EU : session refusée pour ${row.call}` };
  }
  async hleTest() { const s = this.conf().hamlog, out = [];
    if (!(s.rows || []).length) return ['✖ Aucune ligne Callsign / Mot de passe enregistrée.'];
    for (const row of s.rows) { if (!row.key) { out.push(`✖ ${row.call} : pas de mot de passe`); continue; }
      try { await this.hleLogin(row, s.timeout, true); out.push(`✔ ${row.call} : connexion à HAMLOG.EU acceptée`); } catch (e) { out.push('✖ ' + (e.name === 'TimeoutError' ? `${row.call} : HAMLOG.EU ne répond pas` : e.message)); } }
    return out; }
  async qrzTest() {
    const s = this.conf().qrz, out = [];
    if (!(s.rows || []).length) return ['✖ Aucune ligne Callsign / API Key enregistrée.'];
    for (const row of s.rows) {
      if (!row.key) { out.push(`✖ ${row.call} : aucune clé enregistrée`); continue; }
      try { const r = await this.post('https://logbook.qrz.com/api', { KEY: row.key, ACTION: 'STATUS' }, s.timeout || 15), m = Object.fromEntries(new URLSearchParams(r.text));
        if (m.RESULT === 'OK') { const owner = String(m.CALLSIGN || m.OWNER || '').toUpperCase();
          out.push(`✔ ${row.call} : clé valable` + (owner ? ` — logbook QRZ de ${owner}` : '') + (m.COUNT ? `, ${m.COUNT} QSO` : '') + (m.CONFIRMED ? `, ${m.CONFIRMED} confirmés` : '') + (owner && owner !== row.call ? `  ⚠ la clé appartient à ${owner}, pas à ${row.call}` : '')); }
        else out.push(`✖ ${row.call} : ${m.REASON || m.RESULT || 'HTTP ' + r.status}` + (/invalid|auth|key/i.test(m.REASON || '') ? ' → clé incorrecte, ou abonnement QRZ (XML / Logbook) nécessaire pour l’envoi' : '')); }
      catch (e) { out.push(`✖ ${row.call} : ${e.message}`); }
    }
    return out;
  }
  async onAir(st) {
    const s = this.conf().hrdlog; if (!s.onair || !s.user || !s.code) return { skipped: true };
    const r = await this.post('https://robot.hrdlog.net/OnAir.aspx', { Callsign: s.user, Code: s.code, App: APP, Frequency: Math.round(+st.freq || 0), Mode: st.mode || '', Radio: st.radio || '' }, s.timeout);
    return { status: r.status };
  }
}
module.exports = { qo100Record, isQo100, QO_SQL, clublogErr, OnlineLogs, NAMES, hleHead };
