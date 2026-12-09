// Conversion d'une base Access (.mdb Swisslog) en SQLite avec mdbtools + sqlite3 (paquets Debian « mdbtools » et « sqlite3 »).
'use strict';
const { spawn, spawnSync } = require('node:child_process');

const have = (cmd) => process.platform !== 'win32' && spawnSync('sh', ['-c', `command -v ${cmd}`]).status === 0; // Windows : pas de mdbtools
const mdbAvailable = () => have('mdb-tables') && have('mdb-export') && have('mdb-schema') && have('sqlite3');

function listTables(mdb) {
  const r = spawnSync('mdb-tables', ['-1', mdb], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('fichier Access illisible : ' + (r.stderr || '').trim());
  return r.stdout.split('\n').map((x) => x.trim()).filter(Boolean);
}

// convertit les tables demandées (noms sans tenir compte de la casse) ; onTable(nom, index, total)
async function convertMdb(mdb, out, wanted, onTable = () => {}, warnings = []) {
  const all = listTables(mdb);
  const pick = wanted ? all.filter((t) => wanted.includes(t.toUpperCase())) : all;
  let i = 0;
  for (const T of pick) {
    onTable(T, ++i, pick.length);
    // la structure doit passer ; une ligne refusée à l'insertion (contrainte) n'arrête pas la conversion, elle est signalée
    const script = 'set -o pipefail; mdb-schema -T "$T" "$F" sqlite | sqlite3 "$O" || exit 3; ( echo "BEGIN;"; mdb-export -I sqlite -b strip "$F" "$T"; echo "COMMIT;" ) | sqlite3 "$O" || exit 4';
    await new Promise((ok, ko) => {
      const p = spawn('bash', ['-c', script], { env: { ...process.env, F: mdb, O: out, T } });
      let err = '';
      p.stderr.on('data', (d) => { err += d; if (err.length > 4000) err = err.slice(-4000); });
      p.on('error', ko);
      p.on('close', (code) => {
        if (code === 0) return ok();
        if (code === 4) { warnings.push(`${T} : ${err.trim().split('\n').slice(-1)[0]}`); return ok(); }
        ko(new Error(`conversion de la table ${T} : ${err.trim().split('\n').slice(-2).join(' ')}`));
      });
    });
  }
  return pick;
}

module.exports = { mdbAvailable, listTables, convertMdb };
