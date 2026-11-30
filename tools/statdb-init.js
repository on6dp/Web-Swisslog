#!/usr/bin/env node
// Crée la base des statistiques (DATA/swlstat.db) à partir de Swlstat (.mdb ou .sqlite converti)
// et reprend les statistiques privées (PRIV_STAT) d'un carnet Swisslog.
// Usage : node tools/statdb-init.js --data /opt/on6dp-log/data [--swlstat Swlstat.mdb|.sqlite] [--carnet on6dp.mdb|.sqlite] [--force]
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const statdb = require('../lib/statdb');
const { mdbAvailable, convertMdb } = require('../lib/mdb');

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const DATA = arg('--data') || path.join(__dirname, '..', 'data');
const OUT = path.join(DATA, 'swlstat.db');
const isMdb = (f) => { const b = Buffer.alloc(19); const fd = fs.openSync(f, 'r'); fs.readSync(fd, b, 0, 19, 0); fs.closeSync(fd); return /Standard (Jet|ACE) DB/.test(b.toString('latin1', 4, 19)); };
async function asSqlite(f, tables) {
  if (!isMdb(f)) return f;
  if (!mdbAvailable()) throw new Error('mdbtools absent : sudo apt install -y mdbtools sqlite3');
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'statdb-')), 'base.sqlite');
  console.log(`Conversion de ${f}…`);
  await convertMdb(f, out, tables, (t, i, n) => process.stdout.write(`\r  table ${i}/${n} ${t.padEnd(30)}`));
  process.stdout.write('\n');
  return out;
}
(async () => {
  const sw = arg('--swlstat'), ca = arg('--carnet');
  if (sw) {
    if (fs.existsSync(OUT) && !process.argv.includes('--force')) { console.log(`${OUT} existe déjà (ajoutez --force pour le recréer)`); }
    else {
      const src = await asSqlite(sw, null);
      const tmp = OUT + '.nouveau', old = fs.existsSync(OUT) ? OUT + '.avant-' + Date.now() : null;
      if (old) fs.renameSync(OUT, old);
      const r = statdb.buildFrom(src, tmp, old); fs.renameSync(tmp, OUT);
      console.log(`Base des statistiques : ${r.tables} tables reprises de ${sw}`);
    }
  }
  if (ca) {
    const src = await asSqlite(ca, ['PRIV_STAT']);
    const d = statdb.open(OUT); const r = statdb.mergePrivate(d, src); d.close();
    console.log(`Statistiques privées reprises de ${ca} : ${r.stats}`);
  }
  const d = statdb.open(OUT); const l = statdb.list(d); d.close();
  console.log(`${OUT} : ${l.filter((x) => x.type === 'S').length} statistiques standard, ${l.filter((x) => x.type === 'P').length} privées`);
})().catch((e) => { console.error('Erreur : ' + e.message); process.exit(1); });
