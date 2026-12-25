// Suivi des nouvelles versions de SWISSLOG pour Windows : https://swisslogforwindows.com/releasenotes.html
// Le VPS lit la page une fois par jour ; les versions plus récentes que celle reproduite dans le log web (« base ») sont signalées
// (Aide › Nouveautés de SWISSLOG pour Windows) pour que leurs nouveautés soient ajoutées au log web.
'use strict';
const fs = require('fs');
const URL0 = 'https://swisslogforwindows.com/releasenotes.html';
const BASE0 = '7.0.0'; // version de Swisslog reproduite (Swisslog 7.0.0 du 25/12/2026, nouveautés reprises dans la 4.67)
const txt = (h) => h.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/\s+/g, ' ').trim();
const vnum = (v) => v.split('.').map(Number).reduce((a, x, i) => a + x / Math.pow(1000, i), 0);
// éléments de liste, sous-listes comprises (Swisslog 7 : « GREATLY IMPROVED: … » suivi de sous-points) ; un sous-point commence par « – »
function liItems(body) {
  const out = [], re = /<(\/?)(ul|ol|li)\b[^>]*>/gi; let m, depth = 0, cur = null, last = 0;
  const push = () => { if (cur) { const t = txt(cur.t); if (t) out.push((cur.d > 1 ? '– ' : '') + t); } cur = null; };
  while ((m = re.exec(body))) { if (cur) cur.t += body.slice(last, m.index); last = re.lastIndex;
    const close = m[1] === '/', tag = m[2].toLowerCase();
    if (tag === 'li') { push(); if (!close) cur = { d: depth, t: '' }; } else { push(); depth = Math.max(0, depth + (close ? -1 : 1)); } }
  push(); return out;
}
function parse(html) {
  const out = [], re = /<h[1-4][^>]*>([\s\S]*?)<\/h[1-4]>/gi; let m; const heads = [];
  while ((m = re.exec(html))) { const t = txt(m[1]), v = t.match(/Versi[oó]n\s+(\d+\.\d+(?:\.\d+)?)\s*\((\d{1,2}\/\d{1,2}\/\d{4})\)/i); if (v) heads.push({ version: v[1], date: v[2], start: re.lastIndex, at: m.index }); }
  heads.forEach((h, i) => { const body = html.slice(h.start, i + 1 < heads.length ? heads[i + 1].at : html.length);
    out.push({ version: h.version, date: h.date, items: liItems(body) }); });
  if (!out.length) { // page en Markdown (## **Version 5.118 (12/07/2026)** puis des lignes « - … »)
    let cur = null;
    for (const line of html.split(/\r?\n/)) {
      const v = line.match(/^#{1,4}\s*\**\s*Versi[oó]n\s+(\d+\.\d+(?:\.\d+)?)\s*\((\d{1,2}\/\d{1,2}\/\d{4})\)/i);
      if (v) { cur = { version: v[1], date: v[2], items: [] }; out.push(cur); continue; }
      const it = line.match(/^(\s*)[-*•]\s+(.*)$/); if (cur && it) cur.items.push((it[1].length >= 2 ? '– ' : '') + txt(it[2].replace(/\*\*/g, '')));
    }
  }
  return out.sort((a, b) => vnum(b.version) - vnum(a.version));
}
class SwUpdates {
  constructor(file) { this.file = file; }
  state() { try { const o = { base: BASE0, releases: [], checked: null, error: '', ...JSON.parse(fs.readFileSync(this.file, 'utf8')) }; if (vnum(String(o.base || '0')) < vnum(BASE0)) o.base = BASE0; return o; } catch (_) { return { base: BASE0, releases: [], checked: null, error: '' }; } }
  write(s) { fs.writeFileSync(this.file, JSON.stringify(s)); }
  async check() {
    const s = this.state();
    try { const r = await fetch(URL0, { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error('HTTP ' + r.status); const l = parse(await r.text()); if (!l.length) throw new Error('page des nouveautés illisible'); s.releases = l.slice(0, 30); s.error = ''; }
    catch (e) { s.error = e.message; }
    s.checked = new Date().toISOString(); this.write(s); return this.info();
  }
  info() { const s = this.state(), b = vnum(s.base); return { url: URL0, base: s.base, checked: s.checked, error: s.error, latest: s.releases[0] || null, newer: s.releases.filter((r) => vnum(r.version) > b), recent: s.releases.slice(0, 8) }; }
  setBase(v) { const s = this.state(); if (/^\d+\.\d+(\.\d+)?$/.test(String(v))) s.base = String(v); this.write(s); return this.info(); }
  // relue chaque jour ; aussi à chaque heure tant que la dernière lecture a échoué ou ne connaît pas encore la version reproduite (Swisslog 7)
  start() { const go = () => { const s = this.state(), stale = s.error || !s.releases.length || vnum(s.releases[0].version) < vnum(s.base); if (!s.checked || stale || Date.now() - Date.parse(s.checked) > 20 * 3600e3) this.check().catch(() => {}); }; setTimeout(go, 15000); setInterval(go, 3600e3).unref(); }
}
module.exports = { SwUpdates, parse };
