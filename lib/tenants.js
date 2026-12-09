// Comptes inscrits de SWISSLOG Web : chaque inscrit a son propre log, séparé de celui du propriétaire.
// - data/users.json (mode 600) : comptes (mot de passe haché scrypt, jamais renvoyé), statut, jetons de confirmation
// - data/users/<INDICATIF>/ : dossier de données du log de l'inscrit (carnets, réglages, mots de passe QRZ/LoTW…)
// - un processus server.js par inscrit connecté (127.0.0.1, port libre), arrêté après 30 min sans requête ;
//   le processus principal vérifie la session et relaie les requêtes (proxy HTTP, flux SSE compris).
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');
const crypto = require('crypto');
const { spawn } = require('child_process');

const CALL_RE = /^(?=.*\d)(?=.*[A-Z])[A-Z0-9]{1,4}(?:\/?[A-Z0-9]{1,6}){0,2}$/;
const hashPw = (pw) => { const salt = crypto.randomBytes(16); return 'scrypt$' + salt.toString('hex') + '$' + crypto.scryptSync(String(pw), salt, 32).toString('hex'); };
const checkPw = (pw, h) => { const [k, salt, hex] = String(h || '').split('$'); if (k !== 'scrypt' || !salt || !hex) return false;
  const a = crypto.scryptSync(String(pw), Buffer.from(salt, 'hex'), 32), b = Buffer.from(hex, 'hex'); return a.length === b.length && crypto.timingSafeEqual(a, b); };
const freePort = () => new Promise((ok, ko) => { const s = net.createServer(); s.unref(); s.on('error', ko); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

class Tenants {
  constructor({ dataDir, serverFile, shared = [], onSuspend = () => {}, sync = () => {} }) {
    Object.assign(this, { dataDir, serverFile, shared, onSuspend, sync }); this.touched = new Map(); this.lastIdle = 0;
    this.file = path.join(dataDir, 'users.json'); this.root = path.join(dataDir, 'users'); this.procs = new Map();
    this.timer = setInterval(() => this.reap(), 60e3); this.timer.unref();
    for (const sig of ['exit', 'SIGTERM', 'SIGINT']) process.once(sig, () => { for (const p of this.procs.values()) try { p.child.kill(); } catch (_) {} if (sig !== 'exit') process.exit(0); });
  }
  load() { try { const o = JSON.parse(fs.readFileSync(this.file, 'utf8')); o.users = o.users || {}; o.conf = o.conf || {}; return o; } catch (_) { return { users: {}, conf: {} }; } }
  save(o) { fs.writeFileSync(this.file + '.tmp', JSON.stringify(o, null, 1), { mode: 0o600 }); fs.renameSync(this.file + '.tmp', this.file); }
  conf() { const c = this.load().conf; return { open: c.open !== false, approval: c.approval !== false, adminEmail: c.adminEmail ?? 'on6dp@on6dp.be', idleDays: c.idleDays ?? 30, smtp: c.smtp || {}, admins: Array.isArray(c.admins) ? c.admins : [] }; }
  // co-administrateurs : inscrits (actifs) qui gèrent aussi les inscriptions et les réglages du site (pas leur liste, réservée au propriétaire)
  isAdmin(call) { call = String(call || '').toUpperCase(); const u = this.load().users[call]; return !!u && u.status === 'active' && this.conf().admins.includes(call); }
  setAdmin(call, on) { const o = this.load(), c = o.conf; call = String(call || '').toUpperCase(); const l = new Set(Array.isArray(c.admins) ? c.admins : []); if (on) l.add(call); else l.delete(call); c.admins = [...l]; this.save(o); }
  // réglages : le mot de passe SMTP n'est jamais renvoyé ; vide = inchangé
  setConf(b) { const o = this.load(), c = o.conf; if (b.open !== undefined) c.open = !!b.open; if (b.approval !== undefined) c.approval = !!b.approval; if (b.adminEmail !== undefined) c.adminEmail = String(b.adminEmail).trim().slice(0, 120); if (b.idleDays !== undefined) c.idleDays = Math.max(0, Math.min(3650, parseInt(b.idleDays, 10) || 0));
    if (b.smtp) { const s = c.smtp = c.smtp || {}; for (const k of ['host', 'port', 'secure', 'user', 'from', 'fromName']) if (b.smtp[k] !== undefined) s[k] = String(b.smtp[k]).trim().slice(0, 200); if (b.smtp.password) s.password = String(b.smtp.password); if (b.smtp.clearPassword) delete s.password; }
    this.save(o); }
  publicConf() { const c = this.conf(); return { ...c, smtp: { ...c.smtp, password: undefined, hasPassword: !!c.smtp.password } }; }
  dirOf(call) { return path.join(this.root, call.replace(/\//g, '_')); }
  list() { return Object.values(this.load().users).map((u) => ({ call: u.call, name: u.name, email: u.email, grid: u.grid, status: u.status, created: u.created, confirmed: u.confirmed || null, last: u.last || u.since || null, suspended: u.suspended || null, running: this.procs.has(u.call), admin: (Array.isArray(this.load().conf.admins) ? this.load().conf.admins : []).includes(u.call) }))
    .sort((a, b) => (b.created || '').localeCompare(a.created || '')); }
  get(call) { return this.load().users[String(call || '').toUpperCase()] || null; }

  // inscription : statut « email » (attente de confirmation) ou « admin » (attente de l'accord) si pas d'e-mail possible
  register({ call, name, email, grid, password, lang }, { reserved = [], emailPossible }) {
    call = String(call || '').trim().toUpperCase(); name = String(name || '').trim().slice(0, 80); email = String(email || '').trim().slice(0, 120); grid = String(grid || '').trim().toUpperCase().slice(0, 8);
    if (!CALL_RE.test(call) || call.length > 12) throw new Error('Indicatif invalide');
    if (!name) throw new Error('Indiquez votre nom');
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) throw new Error('Adresse e-mail invalide');
    if (grid && !/^[A-R]{2}\d{2}([A-X]{2})?$/.test(grid)) throw new Error('Locator invalide (ex. JO20SM)');
    if (String(password || '').length < 8) throw new Error('Mot de passe trop court (8 caractères minimum)');
    const o = this.load();
    if (reserved.includes(call)) throw new Error('Cet indicatif est déjà inscrit');
    const old = o.users[call];
    if (old && old.status !== 'email') throw new Error('Cet indicatif est déjà inscrit');
    if (Object.values(o.users).filter((u) => u.status === 'email' || u.status === 'admin').length > 200) throw new Error('Trop d’inscriptions en attente : réessayez plus tard');
    const token = crypto.randomBytes(24).toString('hex');
    o.users[call] = { call, name, email, grid, lang: /^[a-z]{2}$/.test(String(lang || '')) ? lang : 'fr', hash: hashPw(password), status: emailPossible ? 'email' : (o.conf.approval === false ? 'active' : 'admin'), token, created: new Date().toISOString() };
    this.save(o); return o.users[call];
  }
  // lien de confirmation de l'e-mail (valable 48 h)
  confirm(token) {
    const o = this.load(), u = Object.values(o.users).find((x) => x.token && x.token === String(token || '') && x.status === 'email');
    if (!u) return null; if (Date.now() - Date.parse(u.created) > 48 * 3600e3) { delete o.users[u.call]; this.save(o); return null; }
    u.status = o.conf.approval === false ? 'active' : 'admin'; u.confirmed = new Date().toISOString(); delete u.token; this.save(o); return u;
  }
  setStatus(call, status) { const o = this.load(), u = o.users[call]; if (!u) throw new Error('compte inconnu'); if (status === 'active' && u.status !== 'active') u.since = new Date().toISOString(); u.status = status; delete u.token; this.save(o); if (status !== 'active') this.stop(call); return u; }
  remove(call, withData) { const o = this.load(); if (!o.users[call]) throw new Error('compte inconnu'); delete o.users[call]; this.save(o); this.stop(call);
    if (withData) fs.rmSync(this.dirOf(call), { recursive: true, force: true }); }
  verify(call, pw) { const u = this.get(call); if (!u || !checkPw(pw, u.hash)) return { error: 'bad' }; if (u.status !== 'active') return { error: u.status }; return { user: u }; }
  setPassword(call, pw) { if (String(pw || '').length < 8) throw new Error('Mot de passe trop court (8 caractères minimum)'); const o = this.load(); if (!o.users[call]) throw new Error('compte inconnu'); o.users[call].hash = hashPw(pw); this.save(o); }
  // activité du compte (connexion, requêtes) : enregistrée au plus toutes les 10 minutes
  touch(call, force) { const t = this.touched.get(call) || 0; if (!force && Date.now() - t < 10 * 60e3) return; this.touched.set(call, Date.now());
    const o = this.load(); if (o.users[call]) { o.users[call].last = new Date().toISOString(); this.save(o); } }
  // comptes sans aucune activité depuis « idleDays » jours (0 = jamais) : suspendus
  suspendIdle() {
    const o = this.load(), days = o.conf.idleDays ?? 30; if (!days) return [];
    const lim = Date.now() - days * 864e5, out = [];
    for (const u of Object.values(o.users)) { if (u.status !== 'active') continue; const ref = Math.max(Date.parse(u.last || 0) || 0, Date.parse(u.since || 0) || 0, Date.parse(u.confirmed || 0) || 0, Date.parse(u.created || 0) || 0);
      if (ref && ref < lim) { u.status = 'suspended'; u.suspended = new Date().toISOString(); out.push({ ...u }); } }
    if (out.length) { this.save(o); for (const u of out) { this.stop(u.call); try { this.onSuspend(u, days); } catch (_) {} } }
    return out;
  }
  // purge des inscriptions jamais confirmées (48 h)
  purge() { const o = this.load(); let n = 0; for (const u of Object.values(o.users)) if (u.status === 'email' && Date.now() - Date.parse(u.created) > 48 * 3600e3) { delete o.users[u.call]; n++; } if (n) this.save(o); }

  // ------------------------------------------------------------------ processus du log de l'inscrit
  prepare(u) {
    const dir = this.dirOf(u.call); fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    // tables partagées (table des pays, base des statistiques…) : copiées à la première ouverture ; l'inscrit peut ensuite les mettre à jour lui-même
    for (const f of this.shared) { const src = path.join(this.dataDir, f), dst = path.join(dir, f); try { if (fs.existsSync(src) && !fs.existsSync(dst)) fs.copyFileSync(src, dst); } catch (_) {} }
    try { this.sync(dir); } catch (_) {} // données Swisslog plus récentes dans le log principal (mise à jour automatique)
    return dir;
  }
  async start(call) {
    const cur = this.procs.get(call); if (cur) { cur.t = Date.now(); await cur.ready; return cur; }
    const u = this.get(call); if (!u || u.status !== 'active') throw new Error('compte inactif');
    const dir = this.prepare(u), port = await freePort();
    const child = spawn(process.execPath, [this.serverFile], { env: { ...process.env, SWL_MAIN_DATA: this.dataDir || path.dirname(this.root), SWL_ADMIN_CALL: process.env.MY_CALL || '', PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dir, MY_CALL: u.call, MY_GRID: u.grid || '', SWL_TENANT: u.call }, stdio: ['ignore', 'ignore', 'pipe'] });
    const p = { child, port, t: Date.now(), err: '', active: 0 }; this.procs.set(call, p);
    child.stderr.on('data', (d) => { p.err = (p.err + d).slice(-2000); });
    child.on('exit', () => { if (this.procs.get(call) === p) this.procs.delete(call); });
    p.ready = (async () => { for (let i = 0; i < 100; i++) { await new Promise((r) => setTimeout(r, 150)); if (child.exitCode !== null) throw new Error('le log de ' + call + ' ne démarre pas : ' + p.err.trim().split('\n').pop());
      const ok = await new Promise((r) => { const q = http.get({ host: '127.0.0.1', port, path: '/api/info', timeout: 1000 }, (res) => { res.resume(); r(res.statusCode < 500); }); q.on('error', () => r(false)); q.on('timeout', () => { q.destroy(); r(false); }); }); if (ok) return; }
      throw new Error('le log de ' + call + ' ne répond pas'); })();
    p.ready.catch(() => { try { child.kill(); } catch (_) {} this.procs.delete(call); });
    await p.ready; return p;
  }
  stop(call) { const p = this.procs.get(call); if (p) { try { p.child.kill(); } catch (_) {} this.procs.delete(call); } }
  reap() { for (const [c, p] of this.procs) if (!p.active && Date.now() - p.t > 30 * 60e3) this.stop(c); this.purge(); if (Date.now() - this.lastIdle > 3600e3) { this.lastIdle = Date.now(); this.suspendIdle(); } }
  // relais d'une requête vers le log de l'inscrit
  async proxy(req, res, call) {
    let p; try { p = await this.start(call); } catch (e) { res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('SWISSLOG Web : ' + e.message); }
    this.touch(call); p.t = Date.now(); p.active++; let fin = false; const end = () => { if (!fin) { fin = true; p.active--; p.t = Date.now(); } };
    const headers = { ...req.headers }; delete headers.cookie; // la session du portail ne passe pas au log de l'inscrit
    const up = http.request({ host: '127.0.0.1', port: p.port, method: req.method, path: req.url, headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on('error', (e) => { if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('SWISSLOG Web : ' + e.message); });
    res.on('close', () => { end(); up.destroy(); });
    req.pipe(up);
  }
}
module.exports = { Tenants, CALL_RE };
