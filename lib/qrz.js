// CallBook QRZ.com (service XML, abonnement XML Data) : https://xmldata.qrz.com/xml/current/
// identifiant et mot de passe gardés sur le serveur dans DATA/callbook.json (droits 600), jamais renvoyés au navigateur
'use strict';
const fs = require('node:fs');

const URL0 = 'https://xmldata.qrz.com/xml/current/';
const AGENT = 'ON6DP-Log-web';

class Qrz {
  // aussi pour QRZCQ (même format XML) : url, séparateur et nom du service
  constructor(file, opt = {}) { this.file = file; this.key = null; this.cache = new Map(); this.url = opt.url || URL0; this.sep = opt.sep || ';'; this.name = opt.name || 'QRZ.com'; this.creds = opt.creds || null; }
  conf() { if (this.creds) return this.creds(); try { return JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (_) { return {}; } }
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
    const r = await fetch(this.url + '?' + Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join(this.sep), { signal: AbortSignal.timeout((this.timeout || 15) * 1000) });
    if (!r.ok) throw new Error(this.name + ' : HTTP ' + r.status);
    return r.text();
  }
  async login() {
    const c = this.conf(); if (!c.user || !c.password) throw new Error(`Identifiant ${this.name} non configuré`);
    const x = await this.get({ username: c.user, password: c.password, agent: AGENT });
    const s = Qrz.tags(x, 'Session') || {};
    if (!s.key) throw new Error(this.name + ' : ' + (s.error || 'connexion refusée'));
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
      throw new Error(this.name + ' : ' + (s.error || 'réponse inattendue'));
    }
    throw new Error(this.name + ' : session refusée');
  }
  // référence IOTA : champ <iota> de la fiche, sinon une mention « EU-005 » / « IOTA EU005 » dans l'adresse, le QTH, le nom ou l'info QSL
  static iota(v, texts) {
    const one = (s) => { const m = String(s || '').toUpperCase().match(/(?:^|[^A-Z0-9])(AF|AN|AS|EU|NA|OC|SA)[\s-]?(\d{1,3})(?![0-9])/); return m ? `${m[1]}-${m[2].padStart(3, '0')}` : ''; };
    return one(v) || (texts || []).map(one).find(Boolean) || '';
  }
  static norm(c) {
    const fname = c.fname || '', parts = fname.split(/\s+/).filter(Boolean);
    return { call: c.call, first: parts[0] || '', middle: parts.slice(1).join(' '), nick: c.nickname || '', last: c.name || '', qth: cityOnly(c.addr2, c.zip), state: c.state || '', county: c.county || '',
      country: c.country || '', grid: c.grid || '', lat: c.lat !== undefined && c.lat !== '' ? +c.lat : null, lon: c.lon !== undefined && c.lon !== '' ? +c.lon : null,
      addr1: c.addr1 || '', zip: c.zip || '', born: c.born || '', email: c.email || '', url: c.url || '', land: c.land || '', areacode: c.areacode || '', mqsl: c.mqsl || '', eqsl: c.eqsl || '', lotw: c.lotw || '', aliases: c.aliases || '',
      dxccnr: c.dxcc ? +c.dxcc : null, cqz: c.cqzone ? +c.cqzone : null, ituz: c.ituzone ? +c.ituzone : null, iota: Qrz.iota(c.iota, [c.addr1, c.addr2, c.attn, c.nickname, c.fname, c.name, c.qslmgr]), qslmgr: c.qslmgr || '', lclass: c.class || '', expdate: c.expdate || '', utc: c.gmtoffset !== undefined && c.gmtoffset !== '' ? +c.gmtoffset : null };
  }
}

// ville sans code postal : « 4120 Neupré », « B-4120 Neupré », « D-12345 Berlin », « 1234 AB Utrecht », « Paris 75001 », « Neupré, 4120 » → la ville seule
function cityOnly(v, zip) { let s = String(v || '').replace(/\s+/g, ' ').trim(); if (!s) return '';
  const z = String(zip || '').trim(); if (z) { const e = z.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); s = s.replace(new RegExp(`(^|[\\s,(])(?:[A-Z]{1,3}[- ])?${e}(?=$|[\\s,)])`, 'i'), '$1').replace(/^[\s,;-]+|[\s,;-]+$/g, '').replace(/\(\s*\)/g, '').trim(); }
  s = s.replace(/^(?:[A-Z]{1,3}-)?\d{3,6}(?:\s?[A-Z]{2}(?=\s))?[\s,;-]+(?=\S)/i, '').replace(/[\s,;-]+(?:[A-Z]{1,3}-)?\d{3,6}$/i, '').trim();
  return s || String(v || '').trim(); }
// HamQTH (gratuit) : https://www.hamqth.com/xml.php
class HamQth {
  constructor(creds) { this.creds = creds; this.sid = null; this.cache = new Map(); this.name = 'HamQTH'; }
  async get(q) { const r = await fetch('https://www.hamqth.com/xml.php?' + new URLSearchParams(q), { signal: AbortSignal.timeout((this.timeout || 15) * 1000) }); if (!r.ok) throw new Error('HamQTH : HTTP ' + r.status); return r.text(); }
  async login() { const c = this.creds(); if (!c.user || !c.password) throw new Error('Identifiant HamQTH non configuré');
    const s = Qrz.tags(await this.get({ u: c.user, p: c.password }), 'session') || {}; if (!s.session_id) throw new Error('HamQTH : ' + (s.error || 'connexion refusée')); this.sid = s.session_id; }
  async lookup(call) {
    call = String(call || '').toUpperCase().trim(); if (!call) return null; if (this.cache.has(call)) return this.cache.get(call);
    for (let a = 0; a < 2; a++) {
      if (!this.sid) await this.login();
      const x = await this.get({ id: this.sid, callsign: call, prg: 'ON6DP-Log-web' }), s = Qrz.tags(x, 'session') || {}, c = Qrz.tags(x, 'search');
      if (c) { const v = { call: (c.callsign || call).toUpperCase(), first: c.nick || (c.adr_name || '').split(' ')[0] || '', middle: '', nick: c.nick || '', last: (c.adr_name || '').split(' ').slice(1).join(' '),
        qth: cityOnly(c.adr_city || c.qth, c.adr_zip), state: c.us_state || c.oblast || '', county: c.us_county || c.district || '', country: c.country || '', grid: c.grid || '', lat: c.latitude ? +c.latitude : null, lon: c.longitude ? +c.longitude : null,
        addr1: c.adr_street1 || '', zip: c.adr_zip || '', born: c.birth_year || '', email: c.email || '', url: c.web || '', land: c.adr_country || '', areacode: '', lotw: c.lotw || '', eqsl: c.eqsl || '',
        dxccnr: c.adif ? +c.adif : null, cqz: c.cq ? +c.cq : null, ituz: c.itu ? +c.itu : null, iota: Qrz.iota(c.iota, [c.adr_street1, c.adr_street2, c.adr_city, c.qth, c.nick, c.adr_name, c.qsl_via]), qslmgr: c.qsl_via || '', lclass: '', expdate: '', utc: c.utc_offset !== undefined ? +c.utc_offset : null };
        this.cache.set(call, v); if (this.cache.size > 50000) this.cache.clear(); return v; }
      if (/not found/i.test(s.error || '')) { this.cache.set(call, null); return null; }
      if (/session/i.test(s.error || '')) { this.sid = null; continue; }
      throw new Error('HamQTH : ' + (s.error || 'réponse inattendue'));
    }
    throw new Error('HamQTH : session refusée');
  }
}
// Options › Callbook CD / Bases de données Internet : HAMQTH, HamCall, QRZ, QRZCQ ; identifiants dans DATA/callbook.json (600), mots de passe jamais renvoyés
const PROVIDERS = { hamqth: 'HAMQTH', hamcall: 'HamCall', qrz: 'QRZ', qrzcq: 'QRZCQ' };
const COPY_DEF = { auto: true, first: true, middle: true, last: true, qth: true, state: true, county: true, tz: true, geo: true, dxcc: false, iota: true, qslmgr: true, url: true };
class Callbook {
  constructor(file) {
    this.file = file; const cr = (p) => () => (this.conf()[p] || {});
    this.svc = { qrz: new Qrz(file, { creds: cr('qrz') }), qrzcq: new Qrz(file, { url: 'https://ssl.qrzcq.com/xml', sep: '&', name: 'QRZCQ', creds: cr('qrzcq') }), hamqth: new HamQth(cr('hamqth')) };
  }
  conf() { let c = {}; try { c = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (_) {}
    if (c.user && !c.qrz) { c.qrz = { user: c.user, password: c.password }; c.provider = c.provider || 'qrz'; } // ancien format (QRZ seul)
    return { provider: 'qrz', internet: true, first: true, cd: 'none', proxy: '', port: '', timeout: 5, ...c, copy: { ...COPY_DEF, ...(c.copy || {}) } }; }
  write(c) { delete c.user; delete c.password; fs.writeFileSync(this.file, JSON.stringify(c), { mode: 0o600 }); try { fs.chmodSync(this.file, 0o600); } catch (_) {} for (const s of Object.values(this.svc)) { s.key = null; s.sid = null; s.cache.clear(); s.timeout = +c.timeout || 5; } }
  get cur() { return this.svc[this.conf().provider] || null; }
  get ok() { const c = this.conf(), a = c[c.provider] || {}; return !!(c.internet && this.svc[c.provider] && a.user && a.password); }
  info() { const c = this.conf(), acc = {}; for (const p of Object.keys(PROVIDERS)) acc[p] = { user: (c[p] || {}).user || '', hasPassword: !!(c[p] || {}).password };
    return { provider: c.provider, service: PROVIDERS[c.provider] || c.provider, internet: c.internet, first: c.first, cd: c.cd, proxy: c.proxy, port: c.port, timeout: c.timeout, copy: c.copy, accounts: acc,
      user: acc[c.provider] ? acc[c.provider].user : '', hasPassword: acc[c.provider] ? acc[c.provider].hasPassword : false }; }
  // ancien appel (fenêtre Paramètres QRZ.com) : identifiant QRZ seulement
  save(user, password) { const c = this.conf(); c.qrz = { ...(c.qrz || {}), user: String(user || '').trim() }; if (password) c.qrz.password = String(password); if (!c.qrz.user) delete c.qrz.password; c.provider = c.provider || 'qrz'; this.write(c); }
  saveAll(b) {
    const c = this.conf(), s = (x, n) => String(x ?? '').trim().slice(0, n);
    if (b.provider && PROVIDERS[b.provider]) c.provider = b.provider; for (const k of ['internet', 'first']) if (b[k] !== undefined) c[k] = !!b[k];
    if (b.cd !== undefined) c.cd = ['none', 'racb', 'buckmaster'].includes(b.cd) ? b.cd : 'none'; if (b.proxy !== undefined) c.proxy = s(b.proxy, 120); if (b.port !== undefined) c.port = s(b.port, 6);
    if (b.timeout !== undefined) c.timeout = Math.max(1, Math.min(60, +b.timeout || 5)); if (b.copy && typeof b.copy === 'object') c.copy = Object.fromEntries(Object.keys(COPY_DEF).map((k) => [k, b.copy[k] !== undefined ? !!b.copy[k] : c.copy[k]]));
    if (b.accounts) for (const p of Object.keys(PROVIDERS)) { const a = b.accounts[p]; if (!a) continue; c[p] = { ...(c[p] || {}), user: s(a.user, 60) }; if (a.password) c[p].password = String(a.password).slice(0, 100); if (a.clear || !c[p].user) delete c[p].password; }
    this.write(c);
  }
  async lookup(call) {
    const c = this.conf(); if (!c.internet) throw new Error('Base de données Internet des indicatifs désactivée (Options › Callbook CD / Bases de données Internet)');
    if (c.provider === 'hamcall') throw new Error('HamCall n’est pas encore pris en charge : choisissez QRZ, QRZCQ ou HAMQTH');
    const s = this.svc[c.provider]; if (!s) throw new Error('Base de données Internet non choisie'); s.timeout = +c.timeout || 5; return s.lookup(call);
  }
}
module.exports = { Qrz, HamQth, Callbook, PROVIDERS };
