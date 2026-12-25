'use strict';
// FlexRadio (SmartSDR, séries 6000 / 8000 / Aurora) : API TCP sur le port 4992 du poste, sur le réseau local.
// Le serveur SWISSLOG Web (version Windows du PC de la station, ou serveur du même réseau) s'y connecte, suit les « slices »
// (récepteurs : A = la 1re, B = la 2e) et règle fréquence, mode et slice d'émission. Le navigateur lit l'état par /api/flex/state.
// S-mètre : la radio envoie ses mesures (« meters ») en UDP, paquets VITA-49 de classe 0x8002 : paires (n° de mesure, valeur) ;
// la mesure LEVEL (dBm, valeur / 128) de chaque slice donne son S-mètre. Les définitions arrivent par TCP (« sub meter all »).
const net = require('net');
const dgram = require('dgram');

// adresse de la radio : réseau local seulement (pas de connexion vers internet depuis le serveur)
function localHost(h) {
  h = String(h || '').trim();
  if (/^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+)$/.test(h)) return h;
  if (/^[a-z0-9-]+(\.local|\.lan|\.home)?$/i.test(h) && !h.includes('..')) return h; // nom d'hôte du réseau local (flex-6600, flex.local)
  return '';
}

class Flex {
  constructor() { this.sock = null; this.seq = 1; this.slices = new Map(); this.host = ''; this.port = 4992; this.err = ''; this.ok = false; this.buf = ''; this.version = ''; this.model = ''; this.handle = ''; this.meters = new Map(); this.level = new Map(); this.udp = null; this.udpPort = 0; }
  connect(host, port) {
    this.close(); const h = localHost(host); if (!h) { this.err = 'Adresse refusée : la radio doit être sur le réseau local (ex. 192.168.1.50)'; return false; }
    this.host = h; this.port = +port > 0 && +port < 65536 ? +port : 4992; this.err = ''; this.slices.clear(); this.buf = ''; this.meters.clear(); this.level.clear();
    const s = net.connect({ host: this.host, port: this.port, timeout: 8000 }); this.sock = s; s.setEncoding('utf8');
    s.on('connect', () => { this.ok = true; s.setTimeout(0); this.send('sub slice all'); this.send('sub tx all'); this.send('sub radio all'); this.send('sub meter all'); this.udpOpen(); });
    s.on('timeout', () => { this.err = 'Pas de réponse de la radio (' + this.host + ':' + this.port + ')'; s.destroy(); });
    s.on('data', (d) => { this.buf += d; let i; while ((i = this.buf.indexOf('\n')) >= 0) { const l = this.buf.slice(0, i).trim(); this.buf = this.buf.slice(i + 1); if (l) this.line(l); } if (this.buf.length > 100000) this.buf = ''; });
    s.on('error', (e) => { this.err = e.message; });
    s.on('close', () => { this.ok = false; if (this.sock === s) this.sock = null; });
    return true;
  }
  line(l) {
    if (l[0] === 'V') { this.version = l.slice(1); return; }
    if (l[0] === 'H') { this.handle = l.slice(1).trim(); this.udpRegister(); return; }
    if (l[0] !== 'S') return;
    const body = l.slice(l.indexOf('|') + 1), m = /^slice (\d+) (.*)$/.exec(body);
    if (m) { const n = +m[1], sl = this.slices.get(n) || {}; for (const kv of m[2].split(' ')) { const j = kv.indexOf('='); if (j > 0) sl[kv.slice(0, j)] = kv.slice(j + 1); }
      if (sl.in_use === '0') this.slices.delete(n); else this.slices.set(n, sl); return; }
    // définitions des mesures : « meter 7.src=SLC#7.num=0#7.nam=LEVEL#7.unit=dBm#… » (plusieurs par ligne) ; « meter 7 removed »
    const mt = /^meter (.*)$/.exec(body);
    if (mt) { if (/^\d+ removed/.test(mt[1])) { this.meters.delete(+mt[1].split(' ')[0]); return; }
      for (const kv of mt[1].split('#')) { const k = /^(\d+)\.(\w+)=(.*)$/.exec(kv.trim()); if (!k) continue; const id = +k[1], o = this.meters.get(id) || {}; o[k[2]] = k[3]; this.meters.set(id, o); } return; }
    const r = /^radio (.*)$/.exec(body); if (r) { const mm = /(?:^| )model=(\S+)/.exec(r[1]); if (mm) this.model = mm[1].replace(/\\u0020|_/g, ' '); }
  }
  // socket UDP local pour les paquets VITA-49 de la radio : port annoncé par « client udpport » (SmartSDR 1.x / 2.x) et par « client udp_register » (3.x)
  udpOpen() {
    if (this.udp) return; const u = dgram.createSocket('udp4'); this.udp = u;
    u.on('error', () => {}); u.on('message', (b) => { try { this.vita(b); } catch (_) {} });
    u.bind(0, () => { this.udpPort = u.address().port; this.send(`client udpport ${this.udpPort}`); this.udpRegister(); });
  }
  udpRegister() { if (this.udp && this.udpPort && this.handle && this.host) { try { this.udp.send(Buffer.from(`client udp_register handle=0x${this.handle}`), 4992, this.host); } catch (_) {} } }
  vita(b) {
    if (b.length < 28) return; const h = b.readUInt32BE(0), type = h >>> 28, hasC = (h >>> 27) & 1, hasT = (h >>> 26) & 1, tsi = (h >>> 22) & 3, tsf = (h >>> 20) & 3, words = h & 0xffff;
    if (type !== 3 && type !== 1) return; let o = 4 + 4; let code = 0;
    if (hasC) { code = b.readUInt32BE(o + 4) & 0xffff; o += 8; } if (tsi) o += 4; if (tsf) o += 8;
    if (code !== 0x8002) return; // mesures
    const end = Math.min(b.length, words * 4 - (hasT ? 4 : 0));
    for (; o + 4 <= end; o += 4) { const id = b.readUInt16BE(o), v = b.readInt16BE(o + 2), m = this.meters.get(id);
      if (m && m.src === 'SLC' && m.nam === 'LEVEL') this.level.set(+m.num, v / 128); }
  }
  send(cmd) { if (this.sock && this.ok) this.sock.write(`C${this.seq++}|${cmd}\n`); }
  list() { return [...this.slices.entries()].filter(([, s]) => s.in_use !== '0').sort((a, b) => a[0] - b[0]); }
  state() {
    const l = this.list(), g = (i) => (l[i] ? { idx: l[i][0], hz: Math.round(parseFloat(l[i][1].RF_frequency || 0) * 1e6), mode: String(l[i][1].mode || '').toUpperCase(), tx: l[i][1].tx === '1', active: l[i][1].active === '1', dbm: this.level.has(l[i][0]) ? Math.round(this.level.get(l[i][0]) * 10) / 10 : null } : null);
    return { ok: this.ok, host: this.host, port: this.port, err: this.err, model: this.model, version: this.version, a: g(0), b: g(1) };
  }
  tune(v, hz) { const s = this.list()[v ? 1 : 0]; if (s && hz > 0) { this.send(`slice tune ${s[0]} ${(hz / 1e6).toFixed(6)}`); s[1].RF_frequency = (hz / 1e6).toFixed(6); } }
  mode(v, m) { const s = this.list()[v ? 1 : 0]; m = String(m || '').toUpperCase().replace(/[^A-Z]/g, ''); if (s && m) { this.send(`slice set ${s[0]} mode=${m}`); s[1].mode = m; } }
  tx(v) { const s = this.list()[v ? 1 : 0]; if (s) this.send(`slice set ${s[0]} tx=1`); }
  close() { if (this.sock) { try { this.sock.destroy(); } catch (_) {} } this.sock = null; this.ok = false; if (this.udp) { try { this.udp.close(); } catch (_) {} } this.udp = null; this.udpPort = 0; this.handle = ''; this.meters.clear(); this.level.clear(); }
}
module.exports = { Flex, localHost };
