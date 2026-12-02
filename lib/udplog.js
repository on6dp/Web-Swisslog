// Enregistrement des QSO en temps réel :
//  - « SEULEMENT les requêtes de mise en log de QSO » de la fenêtre WSJT-X / JTDX / MSHV / JS8Call Réglages UDP (5 emplacements, UDP ou TCP)
//  - Options › Interface Modes Numériques › Digital Master 780 / N1MM (UDP 12060, XML <contactinfo> de N1MM Logger+ / DM780)
// Chaque paquet peut être : protocole WSJT-X (QSO Logged / Logged ADIF), texte ADIF (…<EOR>) ou XML N1MM.
'use strict';
const dgram = require('dgram');
const net = require('net');
const { EventEmitter } = require('events');
const { parseLogged } = require('./wsjtx');

const xt = (x, t) => { const m = x.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`, 'i')); return m ? m[1].trim() : ''; };
// N1MM Logger+ / DM780 : <contactinfo> … ; rxfreq / txfreq en dizaines de Hz
function n1mmRow(x) {
  const ts = xt(x, 'timestamp'), call = xt(x, 'call').toUpperCase(); if (!call || !ts) return null;
  const f = +(xt(x, 'txfreq') || xt(x, 'rxfreq')) || 0;
  return { call, qso_date: ts.slice(0, 10).replace(/-/g, ''), time_on: ts.slice(11, 19).replace(/:/g, ''), freq: f ? +(f / 100000).toFixed(6) : null, mode: xt(x, 'mode').toUpperCase() || null,
    rst_sent: xt(x, 'snt') || null, rst_rcvd: xt(x, 'rcv') || null, gridsquare: xt(x, 'gridsquare') || null, name: xt(x, 'name') || null, qth: xt(x, 'qth') || null, comment: xt(x, 'comment') || null,
    tx_pwr: xt(x, 'power') || null, operator: xt(x, 'operator') || null, station_callsign: xt(x, 'mycall') || null };
}
class UdpLog extends EventEmitter {
  constructor() { super(); this.socks = new Map(); this.state = {}; }
  // list : [{ key, port, tcp }]
  configure(list) {
    for (const s of this.socks.values()) { try { s.close(); } catch (_) {} } this.socks.clear(); this.state = {};
    for (const l of list) {
      const port = +l.port; if (!(port >= 1024 && port <= 65535)) { this.state[l.key] = 'port invalide'; continue; }
      if (l.tcp) {
        const srv = net.createServer((c) => { let buf = ''; c.setEncoding('latin1');
          c.on('data', (d) => { buf += d; let i; while ((i = buf.search(/<eor>/i)) >= 0) { this.emit('adif', buf.slice(0, i + 5), l.key); buf = buf.slice(i + 5); } if (buf.length > 1e6) buf = ''; });
          c.on('error', () => {}); });
        srv.on('error', (e) => { this.state[l.key] = e.message; this.emit('state'); });
        srv.listen(port, '0.0.0.0', () => { this.state[l.key] = 'TCP ' + port; this.emit('state'); }); this.socks.set(l.key, srv);
      } else {
        const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
        s.on('error', (e) => { this.state[l.key] = e.message; this.emit('state'); });
        s.on('message', (b) => { try { this.onPacket(b, l.key); } catch (_) { /* paquet illisible */ } });
        s.bind(port, '0.0.0.0', () => { this.state[l.key] = 'UDP ' + port; this.emit('state'); }); this.socks.set(l.key, s);
      }
    }
  }
  onPacket(b, key) {
    if (b.length >= 12 && b.readUInt32BE(0) === 0xadbccbda) { const r = parseLogged(b); if (r && r.adif) this.emit('adif', r.adif, key); else if (r && r.row) this.emit('row', r.row, key); return; }
    const t = b.toString('latin1');
    if (/<contactinfo>|<contactreplace>/i.test(t)) { const r = n1mmRow(t); if (r) this.emit('row', r, key); return; }
    if (/<eor>/i.test(t)) this.emit('adif', t, key);
  }
}
module.exports = { UdpLog, n1mmRow };
