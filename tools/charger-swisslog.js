#!/usr/bin/env node
// Recharge dans SWISSLOG Web la base des statistiques (Swlstat.mdb) et la table des pays (Swlctry.mdb)
// copiées depuis le PC (ex. après une nouvelle version de Swisslog pour Windows).
// Les statistiques privées sont gardées ; les anciennes bases restent à côté (.avant-…) ;
// les logs des inscrits reçoivent les nouvelles données à leur prochaine ouverture.
// Usage (service arrêté) :
//   sudo node tools/charger-swisslog.js --data /opt/on6dp-log/data --swlstat /home/on6dp/Swlstat.mdb --swlctry /home/on6dp/Swlctry.mdb
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { DatabaseSync } = require('node:sqlite');
const statdb = require('../lib/statdb');
const { mdbAvailable, convertMdb } = require('../lib/mdb');

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const DATA = arg('--data') || '/opt/on6dp-log/data';
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const isMdb = (f) => { const b = Buffer.alloc(19); const fd = fs.openSync(f, 'r'); fs.readSync(fd, b, 0, 19, 0); fs.closeSync(fd); return /Standard (Jet|ACE) DB/.test(b.toString('latin1', 4, 19)); };
async function asSqlite(f) {
  if (!fs.existsSync(f)) throw new Error(`${f} introuvable`);
  if (!isMdb(f)) return f;
  if (!mdbAvailable()) throw new Error('mdbtools absent : sudo apt install -y mdbtools sqlite3');
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'swl-')), 'base.sqlite');
  console.log(`Conversion de ${f}…`);
  await convertMdb(f, out, null, (t, i, n) => process.stdout.write(`\r  table ${i}/${n} ${String(t).padEnd(30)}`));
  process.stdout.write('\n');
  return out;
}
const has = (f, ...tables) => { const d = new DatabaseSync(f); try { return tables.every((t) => statdb.tableExists(d, t)); } finally { d.close(); } };
const version = (file) => fs.writeFileSync(path.join(DATA, file), JSON.stringify({ date: new Date().toISOString(), loaded: new Date().toISOString(), source: 'fichier copié du PC' }));

(async () => {
  if (!fs.existsSync(DATA)) throw new Error(`dossier ${DATA} introuvable`);
  const sw = arg('--swlstat'), ct = arg('--swlctry');
  if (!sw && !ct) throw new Error('indiquez --swlstat et / ou --swlctry');
  if (sw) {
    const src = await asSqlite(sw);
    if (!has(src, 'STD_STAT')) throw new Error(`${sw} : pas de table STD_STAT, ce n’est pas Swlstat.mdb`);
    const OUT = path.join(DATA, 'swlstat.db'), tmp = OUT + '.nouveau';
    const old = fs.existsSync(OUT) ? OUT + '.avant-' + stamp() : null;
    if (old) fs.renameSync(OUT, old);
    try { const r = statdb.buildFrom(src, tmp, old); fs.renameSync(tmp, OUT);
      console.log(`Base des statistiques : ${r.tables} tables reprises` + (r.priv ? `, ${r.priv} statistiques privées gardées` : '') + (old ? ` (ancienne base : ${path.basename(old)})` : '')); }
    catch (e) { if (old) fs.renameSync(old, OUT); throw e; }
    fs.copyFileSync(src, path.join(DATA, '.swlstat-official.sqlite')); // pour les logs des inscrits
    version('swlstat-version.json');
    const d = statdb.open(OUT); const l = statdb.list(d); d.close();
    console.log(`  ${l.filter((x) => x.type === 'S').length} statistiques standard, ${l.filter((x) => x.type === 'P').length} privées`);
  }
  if (ct) {
    const src = await asSqlite(ct);
    if (!has(src, 'DXCC_TAB', 'DXCC_PREFIX_TAB')) throw new Error(`${ct} : pas de table DXCC_TAB, ce n’est pas Swlctry.mdb`);
    const OUT = path.join(DATA, 'swlctry.db');
    if (fs.existsSync(OUT)) fs.renameSync(OUT, OUT + '.avant-' + stamp());
    fs.copyFileSync(src, OUT); version('swlctry-version.json');
    const d = new DatabaseSync(OUT); const n = d.prepare('SELECT COUNT(*) n FROM DXCC_TAB').get().n; d.close();
    console.log(`Table des pays : ${n} entités DXCC reprises de ${ct}`);
  }
  console.log('Terminé. Relancez le service : sudo systemctl start on6dp-log');
})().catch((e) => { console.error('Erreur : ' + e.message); process.exit(1); });
