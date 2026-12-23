'use strict';
/*
 * xota.js — spots des programmes « On The Air », lus chez eux, pour la page Carte DX :
 *   - POTA : la liste publique des activations en cours (api.pota.app/spot/activator) ;
 *   - WWFF : le fichier public de Spotline (spots.wwff.co/static/spots.json ; pas plus d'une lecture toutes les 30 s) ;
 *   - les autres (SOTA, GMA, LLOTA, WWBOTA, HEMA, ZLOTA, WOTA, Parks n Peaks…) : Spothole (spothole.app), agrégateur au
 *     code du domaine public dont l'auteur (M0TRT) invite à utiliser l'API ; on n'y prend que les spots venus des
 *     programmes eux-mêmes (pas ceux des clusters ni du RBN, déjà reçus par le cluster telnet).
 * Lus seulement quand une page Carte DX est ouverte (want(), renouvelé par la page) : rien n'est demandé sinon.
 * Spot normalisé : { k (clé), f (kHz), call, de, cmt, at (ms), exp (ms, fin de validité), m (mode), prog, ref, rn (nom
 * de la référence), la, lo (position de la référence), src (source) }.
 */

const UA = (v) => 'SWISSLOG-Web/' + v + ' (github.com/on6dp/Web-Swisslog)';
const URLS = {
  pota: 'https://api.pota.app/spot/activator',
  wwff: 'https://spots.wwff.co/static/spots.json',
  spothole: 'https://spothole.app/api/v3/spots?needs_activity=true&limit=500'
};
const EVERY = { pota: 60000, wwff: 60000, spothole: 120000 };
const KEEP = 30 * 60000; // un spot sans nouvelles depuis 30 min est oublié
const SKIP_SRC = /^(cluster|rbn|aprs|uk packet)/i; // déjà reçus autrement (cluster telnet, RBN)
const SKIP_ACT = new Set(['POTA', 'WWFF', 'DXPEDITION', '/MM', '/AM', '/P', '/M']); // POTA et WWFF lus chez eux ; le reste n'est pas un programme
const CALL_OK = /^[A-Z0-9]{1,3}[0-9][A-Z0-9]{0,4}(\/[A-Z0-9]{1,4})*$|^[A-Z0-9]{1,4}\/[A-Z0-9]{1,3}[0-9][A-Z0-9]{0,4}(\/[A-Z0-9]{1,4})*$/;

const num = (v) => { const n = typeof v === 'number' ? v : parseFloat(String(v == null ? '' : v).replace(',', '.')); return Number.isFinite(n) ? n : null; };
const str = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n || 60);
const call = (v) => str(v, 20).toUpperCase().replace(/\s+/g, '');
const ll = (la, lo) => { la = num(la); lo = num(lo); return la != null && lo != null && Math.abs(la) <= 90 && Math.abs(lo) <= 180 && (la || lo) ? [Math.round(la * 1e4) / 1e4, Math.round(lo * 1e4) / 1e4] : null; };

function fromPota(o, now) {
  const f = num(o.frequency), c = call(o.activator), ref = str(o.reference, 16).toUpperCase();
  if (!(f > 1000) || !CALL_OK.test(c) || !ref || o.invalid) return null;
  const at = Date.parse(String(o.spotTime || '') + (/[zZ]|[+-]\d\d:?\d\d$/.test(String(o.spotTime || '')) ? '' : 'Z'));
  const exp = num(o.expire) != null ? now + Math.max(0, num(o.expire)) * 1000 : (at || now) + KEEP;
  const p = ll(o.latitude, o.longitude);
  return { f: Math.round(f * 10) / 10, call: c, de: call(o.spotter), cmt: str(o.comments, 80), at: at || now, exp, m: str(o.mode, 10).toUpperCase(),
    prog: 'POTA', ref, rn: str(o.name || o.parkName, 80), la: p ? p[0] : null, lo: p ? p[1] : null, src: 'POTA' };
}
function fromWwff(o, now) {
  const f = num(o.frequency_khz), c = call(o.activator), ref = str(o.reference, 16).toUpperCase();
  if (!(f > 1000) || !CALL_OK.test(c) || !ref) return null;
  const t = num(o.spot_time), at = t ? t * 1000 : now;
  const p = ll(o.latitude, o.longitude);
  return { f: Math.round(f * 10) / 10, call: c, de: call(o.spotter), cmt: str(o.remarks, 80), at, exp: at + KEEP, m: str(o.mode, 10).toUpperCase(),
    prog: 'WWFF', ref, rn: str(o.reference_name, 80), la: p ? p[0] : null, lo: p ? p[1] : null, src: 'WWFF' };
}
function fromSpothole(o, now) {
  if (!o || SKIP_SRC.test(String(o.source || '')) || o.qrt === true) return null;
  const refs = Array.isArray(o.activity_refs) ? o.activity_refs.filter((r) => r && typeof r === 'object' && !SKIP_ACT.has(String(r.activity || '').toUpperCase())) : [];
  const acts = (Array.isArray(o.activities) ? o.activities : []).map((a) => String(a || '').toUpperCase()).filter((a) => a && !SKIP_ACT.has(a));
  const r0 = refs[0] || null;
  const prog = str(r0 ? r0.activity : acts[0], 12).toUpperCase();
  if (!prog) return null;
  const f = num(o.freq) != null ? num(o.freq) / 1000 : null, c = call(o.dx_call);
  if (!(f > 1000) || !CALL_OK.test(c)) return null;
  const t = num(o.time), at = t ? t * 1000 : now;
  const p = r0 ? ll(r0.latitude, r0.longitude) : (o.dx_location_source === 'SPOT' ? ll(o.dx_latitude, o.dx_longitude) : null);
  return { f: Math.round(f * 10) / 10, call: c, de: call(o.de_call), cmt: str(o.comment, 80), at, exp: at + KEEP, m: str(o.mode, 10).toUpperCase(),
    prog, ref: r0 ? str(r0.id, 20).toUpperCase() : '', rn: r0 ? str(r0.name, 80) : '', la: p ? p[0] : null, lo: p ? p[1] : null, src: str(o.source, 20) || 'Spothole' };
}
const PARSE = { pota: fromPota, wwff: fromWwff, spothole: fromSpothole };

class Xota {
  constructor(opt) {
    this.opt = opt || {};
    this.urls = Object.assign({}, URLS, this.opt.urls || {});
    this.on = Object.assign({ pota: true, wwff: true, spothole: true }, this.opt.sources || {});
    this.spots = new Map(); // « PROG|INDICATIF|RÉF » → spot
    this.last = {}; // source → dernière lecture (ms)
    this.state = {}; // source → 'ok' | message d'erreur
    this.wantAt = 0;
    this.busy = {};
    this.timer = null;
  }
  // Une page Carte DX est ouverte : lire les sources (pendant 10 min après la dernière demande)
  want() {
    const first = !this.wantAt || Date.now() - this.wantAt > 600000;
    this.wantAt = Date.now();
    if (!this.timer) this.timer = setInterval(() => this.tick(), 5000);
    if (first) this.tick(true);
  }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }
  // État de chaque source en service : 'ok', '' (pas encore lue) ou le dernier message d'erreur
  status() { const o = {}; for (const k of Object.keys(URLS)) if (this.on[k]) o[k] = this.state[k] || ''; return o; }
  setState(src, v) { if (this.state[src] === v) return; this.state[src] = v; if (this.opt.onState) try { this.opt.onState(this.status()); } catch (e) { /* */ } }
  list() {
    const now = Date.now();
    for (const [k, s] of this.spots) if (s.exp < now) this.spots.delete(k);
    return Array.from(this.spots.values());
  }
  tick(force) {
    if (Date.now() - this.wantAt > 600000) { this.stop(); return; }
    for (const src of Object.keys(URLS)) {
      if (!this.on[src] || this.busy[src]) continue;
      if (!force && Date.now() - (this.last[src] || 0) < EVERY[src]) continue;
      this.read(src);
    }
  }
  async read(src) {
    this.busy[src] = true;
    this.last[src] = Date.now();
    const log = this.opt.log || (() => {});
    try {
      const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 20000);
      let r;
      try { r = await (this.opt.fetch || fetch)(this.urls[src], { headers: { 'User-Agent': UA(this.opt.version || '0'), Accept: 'application/json' }, signal: ctl.signal }); } finally { clearTimeout(to); }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const txt = await r.text();
      if (txt.length > 8e6) throw new Error('réponse trop grande');
      const arr = JSON.parse(txt);
      if (!Array.isArray(arr)) throw new Error('format inattendu');
      const now = Date.now(), fresh = [];
      for (const o of arr) {
        let s = null;
        try { s = PARSE[src](o, now); } catch (e) { s = null; }
        if (!s || s.exp < now || now - s.at > KEEP + 60000) continue;
        s.k = s.prog + '|' + s.call + '|' + s.ref;
        const old = this.spots.get(s.k);
        if (old && old.at > s.at) continue;
        // POTA et WWFF lus chez eux passent avant la copie de Spothole
        if (old && old.src !== s.src && (old.src === 'POTA' || old.src === 'WWFF') && s.src !== 'POTA' && s.src !== 'WWFF' && old.at >= s.at - 60000) continue;
        this.spots.set(s.k, s);
        if (!old || old.f !== s.f || old.m !== s.m || old.at !== s.at || old.exp !== s.exp) fresh.push(s);
      }
      if (this.state[src] !== 'ok') log('[xota] ' + src + ' : ' + arr.length + ' spots lus');
      this.setState(src, 'ok');
      if (fresh.length && this.opt.onSpots) this.opt.onSpots(fresh);
    } catch (e) {
      const m = (e && e.name === 'AbortError') ? 'pas de réponse' : /fetch failed|ENOTFOUND|ECONNREFUSED/i.test(String(e && e.message)) ? 'injoignable' : String((e && e.message) || e).slice(0, 80);
      if (this.state[src] !== m) log('[xota] ' + src + ' : ' + m);
      this.setState(src, m);
    } finally {
      this.busy[src] = false;
    }
  }
}

module.exports = { Xota, fromPota, fromWwff, fromSpothole, URLS };
