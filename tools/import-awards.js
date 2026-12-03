#!/usr/bin/env node
// Reprise des diplômes de Swisslog : STATREP (définitions privées, avec REPID et StatID) et AWARD_CTRL (QSO sélectionnés / soumis / acceptés)
// Usage : sudo node tools/import-awards.js /home/on6dp/on6dp.sqlite [--carnet ON6DP] [--data /opt/on6dp-log/data]
'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const args = process.argv.slice(2), opt = { carnet: 'ON6DP', data: '/opt/on6dp-log/data', src: null };
for (let i = 0; i < args.length; i++) { const a = args[i]; if (a === '--carnet') opt.carnet = args[++i]; else if (a === '--data') opt.data = args[++i]; else if (!a.startsWith('--')) opt.src = a; }
if (!opt.src || !fs.existsSync(opt.src)) { console.error('Usage : sudo node tools/import-awards.js /home/on6dp/on6dp.sqlite [--carnet ON6DP]'); process.exit(2); }
const dst = path.join(opt.data, opt.carnet + '.db'); if (!fs.existsSync(dst)) { console.error('Carnet introuvable : ' + dst); process.exit(2); }
const s = new DatabaseSync(opt.src, { readOnly: true }), d = new DatabaseSync(dst);
d.exec('PRAGMA busy_timeout = 10000');
d.exec('CREATE TABLE IF NOT EXISTS award_ctrl (repid INTEGER NOT NULL, qso INTEGER NOT NULL, status INTEGER, submit TEXT, credit TEXT, PRIMARY KEY (repid, qso)) WITHOUT ROWID');
const has = (t) => !!s.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=? COLLATE NOCASE").get(t);
const list = (x) => [...String(x || '').matchAll(/"([^"]*)"|([^,"\s][^,]*)/g)].map((m) => (m[1] ?? m[2]).trim()).filter(Boolean);
const day = (v) => { if (!v) return null; const t = String(v); const m = t.match(/^(\d{4})-(\d\d)-(\d\d)/) || t.match(/^(\d\d)\/(\d\d)\/(\d{2,4})/); if (!m) return null; return m[1].length === 4 ? `${m[1]}-${m[2]}-${m[3]}` : `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[1]}-${m[2]}`; };
// 1) STATREP : REPID / StatID / RepType ajoutés aux rapports de statistiques du carnet
if (has('STATREP')) {
  const meta = d.prepare("SELECT v FROM meta WHERE k='cfg_statreps'").get(); let cur = []; try { cur = JSON.parse((meta || {}).v || '[]'); } catch (_) {}
  const got = s.prepare('SELECT * FROM STATREP').all().map((r) => { const L = +r.LAYOUT || 0; return { name: String(r.NAME || '').trim().slice(0, 60), desc: String(r.DESCRIPTION || '').slice(0, 200), bands: list(r.Bands ?? r.BANDS), modes: list(r.Modes ?? r.MODES),
    order: L & 2 ? 'mb' : 'bm', detail: !!(L & 1), total: !!(L & 4), description: !!(L & 8), deleted: !!(L & 16), wanted: !!(L & 32), wantedOnly: !!(L & 64), repid: +r.REPID, statid: +r.StatID || 0, reptype: String(r.RepType || ''), layout: L }; }).filter((r) => r.name);
  const names = new Set(got.map((r) => r.name.toLowerCase())), next = [...cur.filter((r) => !names.has(String(r.name).toLowerCase())), ...got];
  d.prepare("INSERT INTO meta(k, v) VALUES('cfg_statreps', ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(JSON.stringify(next));
  console.log(`STATREP : ${got.length} rapports / diplômes privés repris (${got.filter((r) => r.statid).length} diplômes).`);
} else console.log('STATREP absente.');
// 2) AWARD_CTRL
if (has('AWARD_CTRL')) {
  const rows = s.prepare('SELECT * FROM AWARD_CTRL WHERE A_REPID > 0').all(), ins = d.prepare('INSERT INTO award_ctrl(repid, qso, status, submit, credit) VALUES(?,?,?,?,?) ON CONFLICT(repid, qso) DO UPDATE SET status=excluded.status, submit=excluded.submit, credit=excluded.credit');
  d.exec('BEGIN'); for (const r of rows) ins.run(+r.A_REPID, +r.A_QSONR, +r.A_STATUS || 10, day(r.A_SUBMit_Date), day(r.A_Credit_Date)); d.exec('COMMIT');
  const by = d.prepare('SELECT repid, status, COUNT(*) n FROM award_ctrl GROUP BY 1, 2').all();
  console.log(`AWARD_CTRL : ${rows.length} lignes reprises.`); for (const r of by) console.log(`  diplôme ${r.repid}, statut ${r.status} : ${r.n}`);
} else console.log('AWARD_CTRL absente.');
s.close(); d.close();
console.log('Terminé. Rechargez le log (Ctrl+F5).');
