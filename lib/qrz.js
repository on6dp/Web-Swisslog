// CallBook QRZ.com (service XML, abonnement XML Data) : https://xmldata.qrz.com/xml/current/
// identifiant et mot de passe gardés sur le serveur dans DATA/callbook.json (droits 600), jamais renvoyés au navigateur
'use strict';
const fs = require('node:fs');

const URL0 = 'https://xmldata.qrz.com/xml/current/';
const AGENT = 'ON6DP-Log-web';

class Qrz {
  constructor(file) { this.file = file; this.key = null; this.cache = new Map(); }
  conf() { try { return JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (_) { return {}; } }
  get ok() { const c = this.conf(); return !!(c.user && c.password); }
  info() { const c = this.conf(); return { service: 'QRZ.com', user: c.user || '', hasPassword: !!c.password }; }
  save(user, password) {
    const c = this.conf();
    c.user = String(user || '').trim();
    if (password !== undefined && password !== null && password !== '') c.password = String(password);
    if (!c.user) delete c.password;
    fs.writeFileSync(this.file, JSON.stringify(c), { mode: 0o600 });
    try { fs.chmodSync(this.file, 0o600); } catch (_) {}
    this.key = null; this.cache.clear();
  }
  static tags(xml, block) {
    const m = String(xml).match(new RegExp(`<${block}>([\\s\\S]*?)</${block}>`, 'i')); if (!m) return null;
    const o = {}; for (const t of m[1].matchAll(/<([A-Za-z0-9_]+)>([\s\S]*?)<\/\1>/g)) o[t[1].toLowerCase()] = t[2].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").trim();
    return o;
  }
  async get(params) {
    const r = await fetch(URL0 + '?' + Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join(';'), { signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error('QRZ.com : HTTP ' + r.status);
    return r.text();
  }
  async login() {
    const c = this.conf(); if (!c.user || !c.password) throw new Error('Identifiant QRZ.com non configuré');
    const x = await this.get({ username: c.user, password: c.password, agent: AGENT });
    const s = Qrz.tags(x, 'Session') || {};
    if (!s.key) throw new Error('QRZ.com : ' + (s.error || 'connexion refusée'));
    this.key = s.key; this.sub = s.subexp || '';
    return s;
  }
  // fiche d'un indicatif (null si inconnu) ; une nouvelle session est ouverte si la clé a expiré
  async lookup(call) {
    call = String(call || '').toUpperCase().trim(); if (!call) return null;
    if (this.cache.has(call)) return this.cache.get(call);
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!this.key) await this.login();
      const x = await this.get({ s: this.key, callsign: call });
      const s = Qrz.tags(x, 'Session') || {}, c = Qrz.tags(x, 'Callsign');
      if (c) { const v = Qrz.norm(c); this.cache.set(call, v); if (this.cache.size > 50000) this.cache.clear(); return v; }
      if (/not found/i.test(s.error || '')) { this.cache.set(call, null); return null; }
      if (/session|invalid|timeout|expired/i.test(s.error || '') || !s.key) { this.key = null; continue; }
      throw new Error('QRZ.com : ' + (s.error || 'réponse inattendue'));
    }
    throw new Error('QRZ.com : session refusée');
  }
  static norm(c) {
    const fname = c.fname || '', parts = fname.split(/\s+/).filter(Boolean);
    return { call: c.call, first: parts[0] || '', middle: parts.slice(1).join(' '), nick: c.nickname || '', last: c.name || '', qth: c.addr2 || '', state: c.state || '', county: c.county || '',
      country: c.country || '', grid: c.grid || '', lat: c.lat !== undefined && c.lat !== '' ? +c.lat : null, lon: c.lon !== undefined && c.lon !== '' ? +c.lon : null,
      addr1: c.addr1 || '', zip: c.zip || '', born: c.born || '', email: c.email || '', url: c.url || '', land: c.land || '', areacode: c.areacode || '', mqsl: c.mqsl || '', eqsl: c.eqsl || '', lotw: c.lotw || '', aliases: c.aliases || '',
      cqz: c.cqzone ? +c.cqzone : null, ituz: c.ituzone ? +c.ituzone : null, iota: c.iota || '', qslmgr: c.qslmgr || '', lclass: c.class || '', expdate: c.expdate || '', utc: c.gmtoffset !== undefined && c.gmtoffset !== '' ? +c.gmtoffset : null };
  }
}
module.exports = { Qrz };
