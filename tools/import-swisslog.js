#!/usr/bin/env node
// Import direct d'un carnet Swisslog 5 (converti de .mdb en SQLite avec mdbtools) vers ON6DP Log.
//
// Usage :
//   node tools/import-swisslog.js <carnet-swisslog.sqlite> [options]
// Options :
//   --carnet NOM      carnet de destination (défaut : ON6DP)
//   --ctry FICHIER    Swlctry.sqlite de Swisslog, pour les numéros DXCC ADIF
//   --data DOSSIER    dossier des données du logger (défaut : /opt/on6dp-log/data)
//   --remplace        vide le carnet de destination avant l'import (une copie de sécurité est faite)
//   --essai           lit et convertit tout, affiche 3 QSO, mais n'écrit rien
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { importSwisslog } = require('../lib/swisslog-import');

// ---------------------------------------------------------------- arguments
const args = process.argv.slice(2);
const opt = { carnet: 'ON6DP', data: '/opt/on6dp-log/data', ctry: null, remplace: false, essai: false, src: null, mode: 'replace', json: false, dxccJson: null };
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--carnet') opt.carnet = args[++i];
  else if (a === '--ctry') opt.ctry = args[++i];
  else if (a === '--data') opt.data = args[++i];
  else if (a === '--remplace') opt.remplace = true;
  else if (a === '--ajoute') opt.mode = 'add';
  else if (a === '--json') opt.json = true;
  else if (a === '--dxcc-json') opt.dxccJson = args[++i];
  else if (a === '--essai') opt.essai = true;
  else if (!a.startsWith('--')) opt.src = a;
  else { console.error('Option inconnue : ' + a); process.exit(2); }
}
if (!opt.src) { console.error('Usage : node tools/import-swisslog.js <on6dp.sqlite> [--carnet ON6DP] [--ctry Swlctry.sqlite] [--remplace] [--essai]'); process.exit(2); }
if (!/^[A-Za-z0-9_-]{1,40}$/.test(opt.carnet)) { console.error('Nom de carnet invalide : ' + opt.carnet); process.exit(2); }
const fmt = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
if (opt.dxccJson && fs.existsSync(opt.dxccJson)) { try { opt.dxccMap = Object.entries(JSON.parse(fs.readFileSync(opt.dxccJson, 'utf8'))); } catch (_) {} }
// --json : sortie lisible par le serveur (P n total = progression, L texte = journal, R {...} = résultat)
const out = opt.json ? { log: (m) => console.log('L ' + m), progress: (n, tot) => console.log(`P ${n} ${tot}`) }
  : { log: (m) => console.log(m), progress: (n) => { if (process.stdout.isTTY) process.stdout.write(`  ${fmt(n)} QSO…\r`); } };
try {
  const r = importSwisslog(opt, out);
  if (opt.json) { console.log('R ' + JSON.stringify({ ...r, dxccCode: undefined, sample: undefined })); process.exit(0); }
  if (r.essai) {
    console.log(`Essai : ${r.n} QSO convertis, ${r.bad} lignes ignorées (sans indicatif ou sans date). Exemples :`);
    for (const q of r.sample) console.log(JSON.stringify(q, null, 1));
  }
} catch (e) { if (opt.json) console.log('E ' + e.message); else console.error('ERREUR : ' + e.message); process.exit(1); }
