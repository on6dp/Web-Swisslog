// Réception UDP du protocole WSJT-X (aussi JTDX, MSHV, JTDX-ON) : Heartbeat, Status, Decode, Clear, QSO Logged, Close
// WSJT-X → Réglages → Compte rendu → Serveur UDP : adresse du VPS, port 2237 ; les décodages arrivent ici et vont aux navigateurs (Carte de bande WSJTX/JTDX/MSHV)
'use strict';
const dgram = require('dgram');
const { EventEmitter } = require('events');

const MAGIC = 0xadbccbda;
class Rd {
  constructor(b) { this.b = b; this.o = 0; }
  u8() { const v = this.b.readUInt8(this.o); this.o += 1; return v; }
  bool() { return this.u8() !== 0; }
  u32() { const v = this.b.readUInt32BE(this.o); this.o += 4; return v; }
  i32() { const v = this.b.readInt32BE(this.o); this.o += 4; return v; }
  u64() { const v = this.b.readBigUInt64BE(this.o); this.o += 8; return Number(v); }
  f64() { const v = this.b.readDoubleBE(this.o); this.o += 8; return v; }
  str() { const n = this.u32(); if (n === 0xffffffff) return null; const s = this.b.toString('utf8', this.o, this.o + n); this.o += n; return s; }
  more() { return this.o < this.b.length; }
}

// indicatif qui émet le message FT8/FT4 : « CQ DX K1ABC FN42 » → K1ABC ; « K1ABC W9XYZ -10 » → W9XYZ ; « <PJ4/K1ABC> W9XYZ RR73 » → W9XYZ
const CALL_RE = /^<?([A-Z0-9]{1,4}\/)?[A-Z0-9]*\d[A-Z0-9]*[A-Z](\/[A-Z0-9]{1,4})?>?$/;
function sender(msg) {
  const w = String(msg || '').trim().toUpperCase().split(/\s+/);
  if (!w.length) return null;
  if (w[0] === 'CQ' || w[0] === 'QRZ' || w[0] === 'DE') {
    // CQ, puis éventuellement un modificateur (DX, NA, POTA, 3 chiffres…), puis l'indicatif
    for (let i = 1; i < w.length; i++) if (CALL_RE.test(w[i]) && /\d/.test(w[i])) return { call: w[i].replace(/[<>]/g, ''), cq: true, grid: /^[A-R]{2}\d{2}$/.test(w[i + 1] || '') ? w[i + 1] : '' };
    return null;
  }
  if (w.length >= 2 && CALL_RE.test(w[1])) return { call: w[1].replace(/[<>]/g, ''), to: w[0].replace(/[<>]/g, ''), cq: false, grid: /^[A-R]{2}\d{2}$/.test(w[2] || '') && w[2] !== 'RR73' ? w[2] : '' };
  return null;
}

// QSO Logged (5) et Logged ADIF (12) : mise en log d'un QSO par WSJT-X / JTDX / MSHV / JS8Call
function qdt(R) { const jd = R.u64(), ms = R.u32(), spec = R.u8(); if (spec === 2) R.i32(); if (!jd) return null; return new Date((jd - 2440587.5) * 864e5 + ms); }
function parseLogged(b) {
  const R = new Rd(b); if (R.u32() !== MAGIC) return null; R.u32(); const type = R.u32(); R.str();
  if (type === 12) return { adif: R.str() || '' };
  if (type !== 5) return null;
  const off = qdt(R), call = (R.str() || '').toUpperCase(), grid = R.str() || '', f = R.u64(), mode = R.str() || '', rs = R.str() || '', rr = R.str() || '', pwr = R.str() || '', cmt = R.str() || '', name = R.str() || '', on = qdt(R) || off;
  const op = R.more() ? R.str() || '' : '', my = R.more() ? R.str() || '' : '', mg = R.more() ? R.str() || '' : '';
  if (!call || !on) return null; const iso = on.toISOString();
  return { row: { call, qso_date: iso.slice(0, 10).replace(/-/g, ''), time_on: iso.slice(11, 19).replace(/:/g, ''), time_off: off ? off.toISOString().slice(11, 19).replace(/:/g, '') : null, freq: f ? +(f / 1e6).toFixed(6) : null,
    mode: mode.toUpperCase() || null, gridsquare: grid || null, rst_sent: rs || null, rst_rcvd: rr || null, tx_pwr: pwr || null, comment: cmt || null, name: name || null, operator: op || null, station_callsign: my || null, my_grid: mg || null } };
}
class Wsjtx extends EventEmitter {
  constructor() { super(); this.sock = null; this.port = 0; this.inst = new Map(); this.error = ''; }
  configure(c) {
    if (this.sock) { try { this.sock.close(); } catch (_) {} this.sock = null; }
    this.port = 0; this.error = '';
    if (!c || !c.enabled) return;
    const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    s.on('error', (e) => { this.error = e.message; this.emit('state'); });
    const fw = c.redirect && c.rip && +c.rport ? [+c.rport, c.rip] : null; // Redirection : copie de chaque paquet (GridTracker…)
    s.on('message', (b, r) => { if (fw) { try { s.send(b, fw[0], fw[1]); } catch (_) {} } try { this.onMsg(b, r); } catch (_) { /* paquet illisible */ } });
    s.bind(+c.port || 2237, '0.0.0.0', () => { this.port = +c.port || 2237; this.emit('state'); });
    this.sock = s;
  }
  get(id) { let i = this.inst.get(id); if (!i) { i = { id, seen: 0, dial: 0, mode: '', dxCall: '', rxDf: 0, txDf: 0, tx: false, txEnabled: false, decoding: false, deCall: '', version: '', decodes: [] }; this.inst.set(id, i); } return i; }
  onMsg(b, r) {
    const R = new Rd(b); if (R.u32() !== MAGIC) return; R.u32(); const type = R.u32(), id = R.str() || '?', I = this.get(id);
    I.seen = Date.now(); I.from = r.address;
    if (type === 0) { R.u32(); I.version = [R.str(), R.str()].filter(Boolean).join(' '); this.emit('status', I); return; }
    if (type === 1) {
      I.dial = R.u64(); I.mode = R.str() || ''; I.dxCall = R.str() || ''; I.report = R.str() || ''; R.str(); I.txEnabled = R.bool(); I.tx = R.bool(); I.decoding = R.bool();
      I.rxDf = R.u32(); I.txDf = R.u32(); I.deCall = R.str() || '';
      // suite du message Status (WSJT-X 2.x ; JTDX en envoie une partie) : locators, … , dernier message émis
      try { if (R.more()) I.deGrid = R.str() || ''; if (R.more()) I.dxGrid = R.str() || ''; if (R.more()) R.bool(); if (R.more()) R.str(); if (R.more()) R.bool(); if (R.more()) R.u8();
        if (R.more()) R.u32(); if (R.more()) R.u32(); if (R.more()) R.str(); if (R.more()) I.txMsg = R.str() || ''; } catch (_) {}
      this.emit('status', I); return;
    }
    if (type === 2) {
      const isNew = R.bool(), t = R.u32(), snr = R.i32(), dt = R.f64(), df = R.u32(), mode = R.str() || '', msg = R.str() || '';
      const lowConf = R.more() ? R.bool() : false; const offAir = R.more() ? R.bool() : false;
      if (offAir || !isNew) return;
      const s = sender(msg); if (!s) return;
      const d = { id, at: Date.now(), time: t, snr, dt: Math.round(dt * 10) / 10, df, mode, msg, lowConf, call: s.call, cq: s.cq, to: s.to || '', grid: s.grid, dial: I.dial };
      I.decodes.push(d); if (I.decodes.length > 400) I.decodes.splice(0, I.decodes.length - 400);
      this.emit('decode', d); return;
    }
    if (type === 3) { I.decodes = []; this.emit('clear', I); return; }
    if (type === 5 || type === 12) { const x = parseLogged(b); if (x && x.adif) this.emit('adif', x.adif); else if (x && x.row) this.emit('row', x.row); return; }
    if (type === 6) { I.seen = 0; this.emit('status', I); }
  }
  list() { return [...this.inst.values()].map((i) => ({ ...i, decodes: undefined, active: Date.now() - i.seen < 45000 })); }
}
module.exports = { Wsjtx, sender, parseLogged };
