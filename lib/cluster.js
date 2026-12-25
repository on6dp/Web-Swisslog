// Connexion Telnet au DX-Cluster (Affiche › Messages DX-Cluster / Fenêtre de contrôle Telnet)
// Le serveur garde la connexion ouverte, découpe les annonces « DX de … » et les diffuse aux navigateurs (SSE).
'use strict';
const net = require('net');
const { EventEmitter } = require('events');

// DX de K3GMQ-#:   10136.0  F5LOW        FT8 -5 dB 27                  1928Z
// CC-Cluster (VE7CC / OP0P) : « DX de K1HTV-4-#:21074.00  NL5Y  FT8 -10 dB  1 2211Z 8 » + bip (zone CQ, parfois sans espace après « : »)
const RX = /^DX de ([A-Z0-9/#\-_.]+?):?\s*(\d+(?:\.\d+)?)\s+([A-Z0-9/#]+)\s*(.*?)\s*(\d{4})Z(?:\s+(.*?))?\s*$/i;

function parseSpot(line) {
  const m = RX.exec(line.replace(/[\x00-\x1f]/g, ' ').trim());
  if (!m) return null;
  const x = (m[6] || '').trim();
  return { de: m[1].toUpperCase(), qrg: +m[2], call: m[3].toUpperCase(), comment: m[4].trim(), time: m[5], loc: /^[A-R]{2}\d{2}/i.test(x) ? x.slice(0, 4).toUpperCase() : '', zone: /^\d{1,2}$/.test(x) ? +x : null };
}

class Cluster extends EventEmitter {
  constructor() { super(); this.conf = null; this.sock = null; this.state = 'arrêté'; this.spots = []; this.lines = []; this.buf = ''; this.timer = null; this.logged = false; this.seq = 0; }
  configure(conf) {
    this.conf = conf; this.stop('nouveaux réglages');
    if (conf && conf.enabled && conf.host && conf.call) this.connect();
  }
  stop(why) { clearTimeout(this.timer); this.timer = null; clearTimeout(this.loginT); this.loginT = null; (this.cmdT || []).forEach(clearTimeout); this.cmdT = [];
    // la connexion en cours est fermée (nouveaux réglages, arrêt) : on l'écrit dans la fenêtre Telnet, avant la nouvelle connexion
    if (this.sock) { this.sock.removeAllListeners(); this.sock.on('error', () => {}); try { if (this.logged) this.sock.write('bye\r\n'); } catch (_) {} this.sock.destroy(); this.sock = null; this.line('i', '*** déconnecté' + (why ? ' : ' + why : '')); }
    this.setState('arrêté'); }
  setState(s) { this.state = s; this.emit('state', s); }
  line(dir, text) { const l = { dir, text, t: Date.now() }; this.lines.push(l); if (this.lines.length > 1000) this.lines.splice(0, this.lines.length - 1000); this.emit('line', l); }
  connect() {
    const c = this.conf; this.logged = false; this.buf = '';
    this.setState(`connexion à ${c.host}:${c.port || 7300}…`);
    const s = (this.sock = net.connect({ host: c.host, port: +c.port || 7300 }));
    s.setEncoding('latin1'); s.setKeepAlive(true, 60000);
    s.setTimeout(15 * 60000, () => s.destroy(new Error('aucune donnée depuis 15 min')));
    s.on('connect', () => { this.setState(`connecté à ${c.host}`); this.line('i', `*** connecté à ${c.host}:${c.port || 7300}`);
      // pas d'invite « login: » reconnue après 3 s : l'indicatif est envoyé quand même (comme JTDX-ON)
      clearTimeout(this.loginT); this.loginT = setTimeout(() => { if (this.sock === s && !this.logged) { if (this.buf.trim()) { this.line('r', this.buf.trim()); this.buf = ''; } this.line('i', '*** pas d’invite de connexion reconnue : envoi de l’indicatif'); this.login(); } }, 3000); });
    s.on('data', (d) => this.onData(d));
    const again = (why) => { if (this.sock !== s) return; this.sock = null; clearTimeout(this.loginT); this.line('i', '*** déconnecté' + (why ? ' : ' + why : '')); this.setState('déconnecté, nouvel essai dans 30 s');
      this.timer = setTimeout(() => this.connect(), 30000); };
    s.on('error', (e) => again(e.message)); s.on('close', () => again(''));
  }
  write(text) { if (!this.sock || this.sock.destroyed) return false; this.sock.write(String(text).replace(/[\r\n]+$/, '') + '\r\n'); this.line('o', text); return true; }
  onData(d) {
    // négociation telnet (IAC = 0xFF, commande, option) et caractères NUL / BEL : retirés
    this.buf += String(d).replace(/\xff[\xfb-\xfe][\s\S]|\xff[\xf0-\xfa]/g, '').replace(/[\x00\x07]/g, '');
    // invite de connexion sans fin de ligne : « login: », « Please enter your call: » (éventuellement suivie d'espaces ou de codes)
    if (!this.logged && /(login|call(sign)?)[^\n]{0,12}$/i.test(this.buf.slice(-80))) { this.line('r', this.buf.trim()); this.buf = ''; clearTimeout(this.loginT); this.login(); return; }
    const parts = this.buf.split(/\r?\n|\r/); this.buf = parts.pop();
    for (const p of parts) {
      if (!p.trim()) continue;
      this.line('r', p.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').replace(/\s+$/, ''));
      const sp = parseSpot(p);
      if (sp) { sp.id = ++this.seq; sp.at = Date.now(); this.spots.push(sp); if (this.spots.length > 2000) this.spots.splice(0, this.spots.length - 2000); this.emit('spot', sp); }
    }
    if (this.buf.length > 4096) this.buf = '';
  }
  // CC Cluster (VE7CC, OP0P…) : reconnu par la liste des serveurs, l'hôte d'OP0P ou l'accueil du cluster
  isCC() { const c = this.conf || {}, h = String(c.host || '').toLowerCase();
    return /^op0p\./.test(h) || (c.servers || []).some((s) => String(s.host).toLowerCase() === h && /CC.?Cluster|VE7CC/i.test(s.desc || '')) || this.lines.slice(-30).some((l) => l.dir === 'r' && /CC.?Cluster|VE7CC/i.test(l.text)); }
  login() {
    if (this.logged) return; this.logged = true; const c = this.conf; this.write(c.call);
    // par défaut, un CC Cluster envoie aussi les spots du RBN (CW, RTTY) et FT8 / FT4 ; SSB, FT2 et JTTY arrivent comme spots ordinaires
    const cc = c.ccModes !== false && this.isCC() ? ['set/skimmer', 'set/cw', 'set/rtty', 'set/ft8', 'set/ft4'] : [];
    const cmds = [...cc, ...String(c.commands || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean)];
    const sock = this.sock; (this.cmdT || []).forEach(clearTimeout);
    this.cmdT = cmds.map((cmd, i) => setTimeout(() => { if (this.sock === sock) this.write(cmd); }, 1500 + i * 700));
  }
}

module.exports = { Cluster, parseSpot };
