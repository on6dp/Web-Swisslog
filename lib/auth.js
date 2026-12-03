// Accès au log : page de connexion (sous l'image de démarrage) au lieu de la fenêtre « auth_basic » de nginx.
// Les mots de passe restent ceux du fichier htpasswd créé par install.sh (hachage $apr1$ d'openssl), copié dans data/access.htpasswd.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ITOA = './0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const to64 = (v, n) => { let s = ''; while (n-- > 0) { s += ITOA[v & 0x3f]; v >>>= 6; } return s; };
const md5 = (...b) => { const h = crypto.createHash('md5'); for (const x of b) h.update(x); return h.digest(); };
// md5-crypt (Apache $apr1$ / $1$)
function md5crypt(pw, salt, magic) {
  pw = Buffer.from(pw, 'utf8'); salt = Buffer.from(salt.slice(0, 8), 'utf8'); const mg = Buffer.from(magic);
  let fin = md5(pw, salt, pw);
  const parts = [pw, mg, salt];
  for (let pl = pw.length; pl > 0; pl -= 16) parts.push(fin.subarray(0, Math.min(16, pl)));
  for (let i = pw.length; i; i >>= 1) parts.push(i & 1 ? Buffer.from([0]) : pw.subarray(0, 1));
  fin = md5(...parts);
  for (let i = 0; i < 1000; i++) {
    const q = [];
    q.push(i & 1 ? pw : fin); if (i % 3) q.push(salt); if (i % 7) q.push(pw); q.push(i & 1 ? fin : pw);
    fin = md5(...q);
  }
  const f = fin;
  return magic + salt.toString() + '$' + to64((f[0] << 16) | (f[6] << 8) | f[12], 4) + to64((f[1] << 16) | (f[7] << 8) | f[13], 4) + to64((f[2] << 16) | (f[8] << 8) | f[14], 4)
    + to64((f[3] << 16) | (f[9] << 8) | f[15], 4) + to64((f[4] << 16) | (f[10] << 8) | f[5], 4) + to64(f[11], 2);
}
function checkHash(pw, hash) {
  let calc = null;
  if (hash.startsWith('$apr1$')) calc = md5crypt(pw, hash.split('$')[2], '$apr1$');
  else if (hash.startsWith('$1$')) calc = md5crypt(pw, hash.split('$')[2], '$1$');
  else if (hash.startsWith('{SHA}')) calc = '{SHA}' + crypto.createHash('sha1').update(pw).digest('base64');
  else if (hash.startsWith('scrypt$')) { const [, salt, h] = hash.split('$'); calc = 'scrypt$' + salt + '$' + crypto.scryptSync(pw, Buffer.from(salt, 'hex'), 32).toString('hex'); }
  if (!calc) return false;
  const a = Buffer.from(calc), b = Buffer.from(hash); return a.length === b.length && crypto.timingSafeEqual(a, b);
}

class Auth {
  constructor(dir) { this.file = path.join(dir, 'access.htpasswd'); this.sfile = path.join(dir, 'sessions.json'); this.sessions = new Map(); this.fails = new Map(); this.loadSessions(); }
  get enabled() { return fs.existsSync(this.file); }
  users() { const m = new Map(); try { for (const l of fs.readFileSync(this.file, 'utf8').split(/\r?\n/)) { const i = l.indexOf(':'); if (i > 0) m.set(l.slice(0, i).trim().toUpperCase(), l.slice(i + 1).trim()); } } catch (_) {} return m; }
  loadSessions() { try { const o = JSON.parse(fs.readFileSync(this.sfile, 'utf8')); for (const [k, v] of Object.entries(o)) if (v.exp > Date.now()) this.sessions.set(k, v); } catch (_) {} }
  saveSessions() { try { fs.writeFileSync(this.sfile, JSON.stringify(Object.fromEntries(this.sessions)), { mode: 0o600 }); } catch (_) {} }
  // trop d'essais depuis une adresse : 5 erreurs → 15 minutes d'attente
  blocked(ip) { const f = this.fails.get(ip); return f && f.n >= 5 && Date.now() - f.t < 15 * 60e3; }
  // alt(user, pw) : comptes inscrits (SWISSLOG Web) → { ok: true } ou { error: 'message' } ou null (inconnu)
  login(user, pw, ip, keep, alt) {
    if (this.blocked(ip)) return { error: 'Trop d’essais : réessayez dans 15 minutes' };
    const call = String(user || '').trim().toUpperCase(), h = this.users().get(call);
    let tenant = false;
    if (!h || !checkHash(String(pw || ''), h)) {
      const a = !h && alt ? alt(call, String(pw || '')) : null;
      if (a && a.ok) tenant = true;
      else { const f = this.fails.get(ip) || { n: 0, t: 0 }; if (Date.now() - f.t > 15 * 60e3) f.n = 0; f.n++; f.t = Date.now(); this.fails.set(ip, f); return { error: (a && a.error) || 'Indicatif ou mot de passe incorrect' }; }
    }
    this.fails.delete(ip);
    const tok = crypto.randomBytes(32).toString('hex'), days = keep ? 30 : 1;
    this.sessions.set(tok, { user: call, exp: Date.now() + days * 864e5, ...(tenant ? { tenant: true } : {}) }); this.saveSessions();
    return { tok, maxAge: keep ? days * 86400 : null, tenant };
  }
  // fermer toutes les sessions d'un compte inscrit (compte refusé, désactivé ou supprimé)
  dropUser(call) { let n = 0; for (const [k, v] of this.sessions) if (v.tenant && v.user === call) { this.sessions.delete(k); n++; } if (n) this.saveSessions(); }
  check(req) {
    const m = /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie || ''); if (!m) return null;
    const s = this.sessions.get(m[1]); if (!s) return null; if (s.exp < Date.now()) { this.sessions.delete(m[1]); this.saveSessions(); return null; } return s;
  }
  logout(req) { const m = /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie || ''); if (m) { this.sessions.delete(m[1]); this.saveSessions(); } }
}
module.exports = { Auth, md5crypt, checkHash };
