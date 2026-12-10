'use strict';
// Liste des DX-Clusters (Fenêtre de contrôle Telnet › Serveurs disponibles) : annuaire https://dxcluster.info/telnet/index.php
const fs = require('fs');
const path = require('path');

const URL = 'https://dxcluster.info/telnet/index.php';
const SOFT = [['dx spider', 'DX Spider'], ['ar-cluster', 'AR-Cluster'], ['cc cluster', 'CC Cluster'], ['cc-cluster', 'CC Cluster'], ['dxnet', 'DXNet'], ['clx', 'CLX'], ['pycluster', 'pyCluster']];
const txt = (h) => String(h).replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));

// page HTML de l'annuaire → [{ type, name, host, port, desc, ctry, rbn }]
function parse(html) {
  const out = []; let ctry = '';
  for (const tr of String(html).match(/<tr[\s\S]*?<\/tr>/gi) || []) {
    const th = tr.match(/<th[^>]*colspan[^>]*>([\s\S]*?)<\/th>/i); if (th) { ctry = txt(th[1]).trim(); continue; }
    const td = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1]); if (td.length < 5) continue;
    const a = td[0].match(/href="telnet:\/\/([^"/:]+)(?::(\d+))?\/?"[^>]*>([^<]+)</i); if (!a) continue;
    const host = a[1].trim().toLowerCase(), port = +a[2] || 23, name = txt(a[3]).trim().toUpperCase();
    if (!/^[a-z0-9.-]+$/.test(host) || /^127\./.test(host) || host === 'localhost' || !/^[A-Z0-9/-]{3,20}$/.test(name)) continue;
    const loc = txt(td[1]).split('\n').map((s) => s.trim()).filter(Boolean).filter((s) => !/^[A-R]{2}\d{2}([A-X]{2})?$/i.test(s)).join(', ');
    const notes = txt(td[4]).toLowerCase(), sw = (SOFT.find(([k]) => notes.includes(k)) || [])[1] || '';
    const where = loc || ctry.replace(/^.*? - /, '');
    out.push({ type: 'DXC', name, host, port, desc: (where + (sw ? ` (${sw})` : '')).slice(0, 100), ctry, rbn: /RBN/.test(td[0]) });
  }
  return out;
}

// liste reprise avec le logiciel (rafraîchie avec « ↻ dxcluster.info »)
const FILE = path.join(__dirname, 'dxclusters.json');
function builtin() { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (_) { return { date: '', servers: [] }; } }

async function fetchList() {
  const r = await fetch(URL, { signal: AbortSignal.timeout(30000), headers: { 'User-Agent': 'SWISSLOG Web' } });
  if (!r.ok) throw new Error('dxcluster.info : HTTP ' + r.status);
  const l = parse(await r.text()); if (l.length < 50) throw new Error('dxcluster.info : liste illisible');
  return l;
}

// fusionne la liste de l'annuaire dans celle de l'utilisateur : nouveaux serveurs ajoutés, host / port / description
// mis à jour pour les noms connus ; les serveurs ajoutés à la main, Départ autom. et AltHost sont gardés
function merge(mine, list, removed = []) {
  const out = mine.map((s) => ({ ...s })), by = new Map(out.map((s) => [String(s.name).toUpperCase(), s])), gone = new Set(removed.map((x) => String(x).toUpperCase()));
  let added = 0, updated = 0;
  for (const n of list) {
    const k = n.name.toUpperCase(), s = by.get(k);
    if (s) { if (s.host !== n.host || +s.port !== n.port || s.desc !== n.desc) { Object.assign(s, { host: n.host, port: n.port, desc: n.desc }); updated++; } }
    else if (!gone.has(k)) { const x = { type: 'DXC', auto: false, name: n.name, host: n.host, desc: n.desc, port: n.port, alt: '' }; out.push(x); by.set(k, x); added++; }
  }
  return { servers: out, added, updated };
}

module.exports = { URL, parse, builtin, fetchList, merge };
