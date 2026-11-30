// Base des statistiques (équivalent de Swlstat.mdb de Swisslog) : DATA/swlstat.db
//  - STD_STAT : statistiques standard, PRIV_STAT : statistiques privées (mêmes colonnes)
//  - INF_xxx  : tables d'information (références, membres...) de chaque statistique
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DEF_COLS = ['STATID', 'NAME', 'FIELD', 'KEYSTART', 'KEYLENGTH', 'DBTABLE', 'PROMPT', 'STATTABLE', 'DESCDB', 'DESCTABLE', 'DESCKEY', 'DESCCALL',
  'DESCFIELD', 'CHECKSQL', 'REPORTSRC', 'STATTYPE', 'STATSTATUS', 'Description', 'LOTW', 'eQSL'];
const TABLE_RE = /^[A-Za-z0-9_][A-Za-z0-9_ .-]{0,63}$/;
const q = (n) => '"' + String(n).replace(/"/g, '""') + '"';
const DEF_TABLE = { S: 'STD_STAT', P: 'PRIV_STAT' };

function ensureDefTables(d) {
  for (const t of Object.values(DEF_TABLE))
    if (!tableExists(d, t)) d.exec(`CREATE TABLE ${q(t)} (${DEF_COLS.map((c) => q(c) + (c === 'STATID' ? ' INTEGER' : ' TEXT')).join(', ')})`);
}
function open(file) { const d = new DatabaseSync(file); ensureDefTables(d); return d; }
const tableExists = (d, t, schema = 'main') => !!d.prepare(`SELECT 1 FROM ${schema}.sqlite_master WHERE type='table' AND name=? COLLATE NOCASE`).get(t);
const realName = (d, t, schema = 'main') => (d.prepare(`SELECT name FROM ${schema}.sqlite_master WHERE type='table' AND name=? COLLATE NOCASE`).get(t) || {}).name || null;
const columns = (d, t) => d.prepare(`PRAGMA table_info(${q(t)})`).all().map((c) => c.name);
// ligne de définition avec des clés en MAJUSCULES (les colonnes Swisslog ne sont pas toutes écrites pareil)
const up = (r) => { const o = {}; for (const [k, v] of Object.entries(r || {})) o[k.toUpperCase()] = v; return o; };

function list(d) {
  const out = [];
  for (const [type, t] of Object.entries(DEF_TABLE))
    for (const r of d.prepare(`SELECT * FROM ${q(t)} ORDER BY NAME COLLATE NOCASE`).all()) {
      const x = up(r);
      out.push({ type, statid: x.STATID, name: x.NAME, field: x.FIELD, keystart: x.KEYSTART, keylength: x.KEYLENGTH, dbtable: x.DBTABLE, desctable: x.DESCTABLE, description: x.DESCRIPTION });
    }
  return out;
}
function findDef(d, name, type) {
  for (const [ty, t] of Object.entries(DEF_TABLE)) {
    if (type && ty !== type) continue;
    const r = d.prepare(`SELECT * FROM ${q(t)} WHERE NAME = ? COLLATE NOCASE`).get(name);
    if (r) return { type: ty, def: up(r) };
  }
  return null;
}
const infoTableOf = (def, name) => (def && def.DESCTABLE && TABLE_RE.test(def.DESCTABLE) ? def.DESCTABLE : 'INF_' + String(name).replace(/[^A-Za-z0-9_]/g, '_'));
function describe(d, name, type) {
  const f = findDef(d, name, type);
  const table = infoTableOf(f && f.def, name);
  const real = realName(d, table);
  return { found: !!f, type: f ? f.type : null, def: f ? f.def : null, table: real || table, exists: !!real,
    columns: real ? columns(d, real) : [], rows: real ? d.prepare(`SELECT COUNT(*) n FROM ${q(real)}`).get().n : 0 };
}
// enregistre une définition (remplace celle du même nom dans la même table)
function saveDef(d, def, type) {
  const t = DEF_TABLE[type] || 'PRIV_STAT';
  const cols = columns(d, t), byUp = new Map(cols.map((c) => [c.toUpperCase(), c]));
  const D = up(def);
  if (!D.NAME) throw new Error('définition sans nom');
  if (D.STATID === undefined || D.STATID === '' || D.STATID === null) {
    const m = d.prepare(`SELECT MAX(CAST(STATID AS INTEGER)) m FROM ${q(t)}`).get().m;
    D.STATID = (m || (type === 'S' ? 1000000 : 0)) + 1;
  }
  d.prepare(`DELETE FROM ${q(t)} WHERE NAME = ? COLLATE NOCASE`).run(D.NAME);
  const keys = Object.keys(D).filter((k) => byUp.has(k));
  d.prepare(`INSERT INTO ${q(t)} (${keys.map((k) => q(byUp.get(k))).join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map((k) => (D[k] === undefined ? null : D[k])));
  return D;
}
const normKey = (v) => { const s = String(v ?? '').trim(); return /^\d+$/.test(s) ? String(parseInt(s, 10)) : s.toUpperCase(); };
// importe une définition et/ou les lignes d'une table d'information, en une seule transaction
//   columns : colonnes de la table visées (dans l'ordre des valeurs de chaque ligne) ; la table est créée si besoin
function importStat(d, { name, type, def, table, mode, columns: want, rows }) {
  name = String(name || (def && (def.NAME || def.name)) || '').trim();
  if (!name) throw new Error('Indiquez le nom de la statistique');
  const r = { name, defSaved: false, table: null, before: 0, after: 0, added: 0, skipped: 0, empty: 0 };
  d.exec('BEGIN');
  try {
    let D = null;
    if (def) { D = saveDef(d, { ...def, NAME: name }, type); r.defSaved = true; }
    else { const f = findDef(d, name); D = f && f.def; }
    if (rows) {
      const t = table && TABLE_RE.test(table) ? table : infoTableOf(D, name);
      if (!TABLE_RE.test(t)) throw new Error('nom de table invalide : ' + t);
      want = (want || []).map((c) => String(c || '').trim());
      if (!want.length || want.some((c) => !/^[A-Za-z0-9_ #.-]{1,64}$/.test(c))) throw new Error('colonnes de la table invalides');
      let real = realName(d, t);
      if (!real) { d.exec(`CREATE TABLE ${q(t)} (${want.map((c) => q(c) + ' TEXT').join(', ')})`); real = t; }
      const have = new Map(columns(d, real).map((c) => [c.toUpperCase(), c]));
      const cols = want.map((c) => { const x = have.get(c.toUpperCase()); if (!x) throw new Error(`la table ${real} n’a pas de colonne ${c}`); return x; });
      r.table = real; r.columns = cols;
      r.before = d.prepare(`SELECT COUNT(*) n FROM ${q(real)}`).get().n;
      const keys = new Set();
      if (mode === 'add') for (const x of d.prepare(`SELECT ${q(cols[0])} k FROM ${q(real)}`).iterate()) keys.add(normKey(x.k));
      else d.exec(`DELETE FROM ${q(real)}`);
      const ins = d.prepare(`INSERT INTO ${q(real)} (${cols.map(q).join(',')}) VALUES (${cols.map(() => '?').join(',')})`);
      for (const row of rows) {
        if (!Array.isArray(row) || !row.some((v) => String(v ?? '').trim() !== '')) { r.empty++; continue; }
        if (mode === 'add') { const k = normKey(row[0]); if (keys.has(k)) { r.skipped++; continue; } keys.add(k); }
        ins.run(...cols.map((_, i) => { const v = row[i]; return v === undefined || v === null || String(v).trim() === '' ? null : String(v).trim(); }));
        r.added++;
      }
      r.after = d.prepare(`SELECT COUNT(*) n FROM ${q(real)}`).get().n;
      if (r.defSaved && !(D && D.DESCTABLE)) d.prepare(`UPDATE ${q(DEF_TABLE[type] || 'PRIV_STAT')} SET DESCTABLE=? WHERE NAME=? COLLATE NOCASE`).run(real, name);
    }
    d.exec('COMMIT');
  } catch (e) { d.exec('ROLLBACK'); throw e; }
  return r;
}

// ---- fichiers d'échange : définition (.INS) et table d'information (texte « ; »)
const esc = (v) => String(v ?? '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n');
const unesc = (v) => v.replace(/\\(\\|n)/g, (_, c) => (c === 'n' ? '\n' : '\\'));
function toIns(found, type) {
  const D = found.def;
  const lines = ['[STATISTIQUE]', `TYPE=${(type || found.type) === 'P' ? 'Privé' : 'Standard'}`];
  for (const c of DEF_COLS) lines.push(`${c.toUpperCase()}=${esc(D[c.toUpperCase()])}`);
  return '; Définition de statistique exportée par ON6DP Log (Swisslog web)\r\n' + lines.join('\r\n') + '\r\n';
}
function parseIns(text) {
  const def = {}; let type = 'P', inSect = false;
  for (const raw of String(text).split(/\r?\n/)) {
    const l = raw.replace(/^﻿/, '');
    if (/^\s*[;#]/.test(l) || !l.trim()) continue;
    const s = l.match(/^\s*\[(.+)\]\s*$/); if (s) { inSect = /STAT/i.test(s[1]); continue; }
    const m = l.match(/^\s*([^=]+?)\s*=(.*)$/); if (!m) continue;
    if (!inSect && Object.keys(def).length === 0 && !/^(NAME|STATID|TYPE)$/i.test(m[1])) continue;
    const k = m[1].toUpperCase(), v = unesc(m[2]);
    if (k === 'TYPE') type = /^s/i.test(v) ? 'S' : 'P'; else def[k] = v;
  }
  return { type, def };
}
const csvCell = (v) => { const s = v === null || v === undefined ? '' : String(v); return /[;"\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
function* infoLines(d, table) {
  const real = realName(d, table); if (!real) return;
  for (const r of d.prepare(`SELECT * FROM ${q(real)}`).iterate()) yield Object.values(r).map(csvCell).join(';') + '\r\n';
}

// copie des tables d'une autre base SQLite (Swlstat convertie, ou carnet Swisslog pour ses statistiques privées)
function copyTable(d, schema, t, replace = true) {
  const src = realName(d, t, schema); if (!src) return 0;
  const sql = (d.prepare(`SELECT sql FROM ${schema}.sqlite_master WHERE type='table' AND name=?`).get(src) || {}).sql;
  const dst = realName(d, src);
  if (dst && !replace) return 0;
  if (dst) d.exec(`DROP TABLE ${q(dst)}`);
  d.exec(sql || `CREATE TABLE ${q(src)} AS SELECT * FROM ${schema}.${q(src)} WHERE 0`);
  d.exec(`INSERT INTO main.${q(src)} SELECT * FROM ${schema}.${q(src)}`);
  return d.prepare(`SELECT COUNT(*) n FROM ${q(src)}`).get().n;
}
// nouvelle base des statistiques à partir de Swlstat convertie ; les statistiques privées déjà présentes sont gardées
function buildFrom(srcFile, outFile, oldFile) {
  try { fs.rmSync(outFile, { force: true }); } catch (_) {}
  const d = new DatabaseSync(outFile);
  d.exec(`ATTACH DATABASE ${q(srcFile).replace(/^"|"$/g, "'")} AS src`);
  if (!realName(d, 'STD_STAT', 'src')) { d.close(); fs.rmSync(outFile, { force: true }); throw new Error('cette base ne contient pas la table STD_STAT : ce n’est pas Swlstat.mdb'); }
  d.exec('BEGIN');
  const tables = d.prepare("SELECT name FROM src.sqlite_master WHERE type='table'").all().map((x) => x.name);
  for (const t of tables) copyTable(d, 'src', t);
  d.exec('COMMIT'); d.exec('DETACH DATABASE src');
  ensureDefTables(d);
  let priv = 0;
  if (oldFile && fs.existsSync(oldFile)) priv = mergePrivate(d, oldFile).stats;
  d.close();
  return { tables: tables.length, priv };
}
// reprend les statistiques privées (PRIV_STAT) d'une autre base, avec leurs tables d'information absentes ici
function mergePrivate(d, srcFile) {
  d.exec(`ATTACH DATABASE ${q(srcFile).replace(/^"|"$/g, "'")} AS p`);
  let stats = 0, tables = 0;
  try {
    const pt = realName(d, 'PRIV_STAT', 'p');
    if (pt) {
      d.exec('BEGIN');
      for (const r of d.prepare(`SELECT * FROM p.${q(pt)}`).all()) {
        const D = up(r); if (!D.NAME) continue;
        saveDef(d, D, 'P'); stats++;
        if (D.DESCTABLE && !realName(d, D.DESCTABLE) && realName(d, D.DESCTABLE, 'p')) { copyTable(d, 'p', D.DESCTABLE, false); tables++; }
      }
      d.exec('COMMIT');
    }
  } finally { d.exec('DETACH DATABASE p'); }
  return { stats, tables };
}

// ---- Edite › Crée / Modifie définition des statistiques
function defRows(d, type) {
  const t = DEF_TABLE[type] || 'PRIV_STAT';
  return d.prepare(`SELECT * FROM ${q(t)} ORDER BY NAME COLLATE NOCASE`).all().map(up);
}
function infoTables(d) {
  return d.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT IN ('STD_STAT','PRIV_STAT','STD_STATREP') ORDER BY name COLLATE NOCASE").all().map((x) => x.name);
}
// enregistre une ligne de définition ; oldId = STATID d'origine (renommage possible)
function saveDefRow(d, type, row, oldId) {
  const t = DEF_TABLE[type] || 'PRIV_STAT';
  const D = up(row); D.NAME = String(D.NAME || '').trim();
  if (!D.NAME) throw new Error('la statistique doit avoir un nom');
  const other = d.prepare(`SELECT STATID FROM ${q(t)} WHERE NAME = ? COLLATE NOCASE`).get(D.NAME);
  if (other && String(other.STATID) !== String(oldId ?? '')) throw new Error(`la statistique ${D.NAME} existe déjà`);
  const have = new Set(columns(d, t).map((c) => c.toUpperCase()));
  for (const c of DEF_COLS) if (!have.has(c.toUpperCase())) d.exec(`ALTER TABLE ${q(t)} ADD COLUMN ${q(c)} ${c === 'STATID' ? 'INTEGER' : 'TEXT'}`);
  d.exec('BEGIN');
  try {
    if (oldId !== undefined && oldId !== null && oldId !== '') { d.prepare(`DELETE FROM ${q(t)} WHERE STATID = ?`).run(oldId); D.STATID = oldId; }
    for (const k of Object.keys(D)) if (typeof D[k] === 'string' && D[k].trim() === '' && k !== 'NAME') D[k] = null;
    const r = saveDef(d, D, type);
    d.exec('COMMIT');
    return r;
  } catch (e) { d.exec('ROLLBACK'); throw e; }
}
function deleteDef(d, type, statid) { d.prepare(`DELETE FROM ${q(DEF_TABLE[type] || 'PRIV_STAT')} WHERE STATID = ?`).run(statid); }
function tableRows(d, table, limit = 5000) {
  const real = realName(d, table); if (!real) return { table, exists: false, columns: [], rows: [], total: 0 };
  const cols = columns(d, real);
  return { table: real, exists: true, columns: cols, total: d.prepare(`SELECT COUNT(*) n FROM ${q(real)}`).get().n,
    rows: limit ? d.prepare(`SELECT * FROM ${q(real)} LIMIT ${+limit}`).all().map((r) => cols.map((c) => r[c])) : [] };
}

module.exports = { defRows, infoTables, saveDefRow, deleteDef, tableRows, columns, DEF_COLS, TABLE_RE, open, list, findDef, describe, importStat, toIns, parseIns, infoLines, buildFrom, mergePrivate, realName, tableExists };
