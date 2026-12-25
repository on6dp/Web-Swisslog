// Table des pays de Swisslog (Swlctry.mdb convertie) : DATA/swlctry.db
//  DXCC_TAB (entités), CTRY_INFO_TAB (continent, ITU, WAE, WAZ, position, heure), CTRY_STR_TAB (textes en plusieurs langues),
//  DXCC_PREFIX_TAB + DXCCREF (règles de préfixes DXCC datées), REGION_INFO_TAB, CTRY_PREFIX_TAB + REGIONREF (régions)
'use strict';
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

// règle Swisslog -> expression régulière
//  * le reste · # un chiffre · > et @ une lettre · + une lettre ou un chiffre · = un caractère · (A..LN..R) / (2,3) un caractère de la liste
function compile(p) {
  let re = '', score = 0, exact = true;
  const s = String(p || '').toUpperCase();
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '*') { re += '.*'; exact = false; }
    else if (ch === '#') { re += '[0-9]'; score += 2; }
    else if (ch === '>' || ch === '@') { re += '[A-Z]'; score += 2; }
    else if (ch === '+') { re += '[A-Z0-9]'; score += 1; }
    else if (ch === '=') { re += '.'; score += 1; }
    else if (ch === '(') {
      const j = s.indexOf(')', i); if (j < 0) { re += '\\('; continue; }
      const body = s.slice(i + 1, j).replace(/,/g, ''); let cls = '';
      for (let k = 0; k < body.length; k++) {
        if (body[k + 1] === '.' && body[k + 2] === '.' && body[k + 3]) {
          const a = body[k], b = body[k + 3];
          // ordre de Swisslog pour les chiffres : 1..9 puis 0 (« 4..0 » = 4 à 9 et 0)
          if (a > b && /\d/.test(a) && /\d/.test(b)) cls += `${a}-9${b === '0' ? '0' : '0-' + b}`; else if (a <= b) cls += `${esc(a)}-${esc(b)}`; else cls += `${esc(b)}-${esc(a)}`;
          k += 3;
        } else cls += esc(body[k]);
      }
      re += `[${cls}]`; score += 3; i = j;
    } else { re += esc(ch); score += 4; }
  }
  try { return { re: new RegExp('^' + re + '$'), score: score + (exact ? 1000 : 0) }; } catch (_) { return { re: /(?!)/, score: 0, bad: true }; }
}
// position de l'indicatif par rapport à une règle, comme la colonne « Res » de Swisslog : < avant, = correspond, > après
const DIG = '0123456789', LET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
function tokens(p) {
  const s = String(p || '').toUpperCase(), out = [];
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '*') { out.push('*'); break; }
    if (ch === '#') out.push(DIG); else if (ch === '>' || ch === '@') out.push(LET); else if (ch === '+' || ch === '=') out.push(DIG + LET);
    else if (ch === '(') { const j = s.indexOf(')', i); const b = s.slice(i + 1, j < 0 ? s.length : j).replace(/,/g, ''); let set = '';
      for (let k = 0; k < b.length; k++) { if (b[k + 1] === '.' && b[k + 2] === '.' && b[k + 3]) { let a = b.charCodeAt(k), z = b.charCodeAt(k + 3); if (a > z) [a, z] = [z, a]; for (let c = a; c <= z; c++) set += String.fromCharCode(c); k += 3; } else set += b[k]; }
      out.push(set); i = j < 0 ? s.length : j; }
    else out.push(ch);
  }
  return out;
}
function relation(call, p) {
  const t = tokens(p);
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '*') return '=';
    if (i >= call.length) return '<';
    if (!t[i].includes(call[i])) return call[i] < [...t[i]].sort().pop() ? '<' : '>';
  }
  return call.length > t.length ? '>' : '=';
}
const esc = (c) => c.replace(/[\\^$.|?*+()[\]{}\-\/]/g, '\\$&');
const day = (d) => String(d || '').slice(0, 10);

// provinces italiennes (diplôme WAIP de l'ARI, codes ISO 3166-2:IT) : la table de Swisslog n'a pas celles de Sardaigne (IS : 3 régions « ISLA »)
// ni une partie de celles d'Italie (Sicile IT9 : AG, CT, PA… ; BZ, TN, MB, BT…) — ajoutées à la liste du champ Région
const EXTRA_REGIONS = { I: {"AG": "Agrigento", "AL": "Alessandria", "AN": "Ancona", "AO": "Aosta", "AP": "Ascoli Piceno", "AQ": "L'Aquila", "AR": "Arezzo", "AT": "Asti", "AV": "Avellino", "BA": "Bari", "BG": "Bergamo", "BI": "Biella", "BL": "Belluno", "BN": "Benevento", "BO": "Bologna", "BR": "Brindisi", "BS": "Brescia", "BT": "Barletta-Andria-Trani", "BZ": "Bolzano", "CB": "Campobasso", "CE": "Caserta", "CH": "Chieti", "CL": "Caltanissetta", "CN": "Cuneo", "CO": "Como", "CR": "Cremona", "CS": "Cosenza", "CT": "Catania", "CZ": "Catanzaro", "EN": "Enna", "FC": "Forlì-Cesena", "FE": "Ferrara", "FG": "Foggia", "FI": "Firenze", "FM": "Fermo", "FR": "Frosinone", "GE": "Genova", "GO": "Gorizia", "GR": "Grosseto", "IM": "Imperia", "IS": "Isernia", "KR": "Crotone", "LC": "Lecco", "LE": "Lecce", "LI": "Livorno", "LO": "Lodi", "LT": "Latina", "LU": "Lucca", "MB": "Monza e Brianza", "MC": "Macerata", "ME": "Messina", "MI": "Milano", "MN": "Mantova", "MO": "Modena", "MS": "Massa-Carrara", "MT": "Matera", "NA": "Napoli", "NO": "Novara", "PA": "Palermo", "PC": "Piacenza", "PD": "Padova", "PE": "Pescara", "PG": "Perugia", "PI": "Pisa", "PN": "Pordenone", "PO": "Prato", "PR": "Parma", "PT": "Pistoia", "PU": "Pesaro e Urbino", "PV": "Pavia", "PZ": "Potenza", "RA": "Ravenna", "RC": "Reggio Calabria", "RE": "Reggio Emilia", "RG": "Ragusa", "RI": "Rieti", "RM": "Roma", "RN": "Rimini", "RO": "Rovigo", "SA": "Salerno", "SI": "Siena", "SO": "Sondrio", "SP": "La Spezia", "SR": "Siracusa", "SV": "Savona", "TA": "Taranto", "TE": "Teramo", "TN": "Trento", "TO": "Torino", "TP": "Trapani", "TR": "Terni", "TS": "Trieste", "TV": "Treviso", "UD": "Udine", "VA": "Varese", "VB": "Verbano-Cusio-Ossola", "VC": "Vercelli", "VE": "Venezia", "VI": "Vicenza", "VR": "Verona", "VT": "Viterbo", "VV": "Vibo Valentia"},
  IS: {"CA": "Cagliari", "CI": "Carbonia-Iglesias", "MD": "Medio Campidano (ancien code WAIP)", "NU": "Nuoro", "OG": "Ogliastra", "OR": "Oristano", "OT": "Olbia-Tempio / Gallura", "SS": "Sassari", "SU": "Sud Sardegna", "VS": "Medio Campidano"} };
class SwlCtry {
  constructor(file) { this.file = file; this.d = null; this.rules = null; }
  get ok() { return fs.existsSync(this.file); }
  db() { if (!this.d) { this.d = new DatabaseSync(this.file); } return this.d; }
  close() { if (this.d) { try { this.d.close(); } catch (_) {} this.d = null; } this.rules = null; }
  lang() { try { const r = this.db().prepare('SELECT LANGUAGE l FROM LANGUAGE_TAB WHERE ID = 0').get(); return +(r && r.l) || 3; } catch (_) { return 3; } }
  languages() { return this.db().prepare('SELECT ID id, LANGUAGE name FROM LANGUAGE_TAB WHERE ID > 0 ORDER BY ID').all(); }
  continents() { return this.db().prepare('SELECT CONTINENTID id, CONTINENT_ABBR abbr FROM CONTINENT_TAB WHERE CONTINENT_ABBR IS NOT NULL ORDER BY CONTINENTID').all(); }
  list(q) {
    const L = this.lang(), w = q ? 'WHERE d.DXCC_ABBR LIKE :q OR s1.STR LIKE :q2' : '';
    return this.db().prepare(`SELECT d.DXCCID id, d.DXCC_ABBR abbr, s1.STR name, s2.STR country, d.DELETED deleted, d.CTRYINFOID ctryinfoid, d.DXCC_CODE code, d.BUREAU bureau
      FROM DXCC_TAB d LEFT JOIN CTRY_STR_TAB s1 ON s1.STRID = d.DXCC_NAME AND s1.LANGUAGEID = ${L} LEFT JOIN CTRY_STR_TAB s2 ON s2.STRID = d.COUNTRY_NAME AND s2.LANGUAGEID = ${L} AND d.COUNTRY_NAME > 0
      ${w} ORDER BY d.DXCC_ABBR`).all(q ? { q: q + '%', q2: '%' + q + '%' } : {});
  }
  info(id) { return this.db().prepare('SELECT CTRYINFOID id, CONTINENTID cont, ITU itu, WAE wae, WAZ waz, LONGITUDE lon, LATITUDE lat, TIMEDIFF utc FROM CTRY_INFO_TAB WHERE CTRYINFOID = ?').get(id) || null; }
  detail(id) {
    const L = this.lang(), D = this.db();
    const d = D.prepare(`SELECT d.DXCCID id, d.DXCC_ABBR abbr, d.DXCC_NAME nameId, s1.STR name, d.COUNTRY_NAME countryId, s2.STR country, d.DELETED deleted, d.CTRYINFOID ctryinfoid, d.DXCC_CODE code, d.BUREAU bureau
      FROM DXCC_TAB d LEFT JOIN CTRY_STR_TAB s1 ON s1.STRID = d.DXCC_NAME AND s1.LANGUAGEID = ${L} LEFT JOIN CTRY_STR_TAB s2 ON s2.STRID = d.COUNTRY_NAME AND s2.LANGUAGEID = ${L} AND d.COUNTRY_NAME > 0 WHERE d.DXCCID = ?`).get(id);
    if (!d) return null;
    d.info = this.info(d.ctryinfoid);
    d.rules = D.prepare(`SELECT p.DXCCREFID id, p.DXCC_PREF_STR pattern, substr(p.FROM_DATE,1,10) "from", substr(p.TO_DATE,1,10) "to", p.CTRYINFOID ctryinfoid FROM DXCC_PREFIX_TAB p JOIN DXCCREF r ON r.DXCCREFID = p.DXCCREFID WHERE r.DXCCID = ? ORDER BY p.DXCC_PREF_STR`).all(id);
    d.regions = D.prepare(`SELECT i.REGIONID id, i.REGION_ABBR abbr, i.REGION_NAME nameId, s.STR name, i.REGIONTYPE typeId, t.STR type, i.REGIONNR nr, i.CTRYINFOID ctryinfoid
      FROM REGION_INFO_TAB i LEFT JOIN CTRY_STR_TAB s ON s.STRID = i.REGION_NAME AND s.LANGUAGEID = ${L} AND i.REGION_NAME > 0 LEFT JOIN CTRY_STR_TAB t ON t.STRID = i.REGIONTYPE AND t.LANGUAGEID = ${L} AND i.REGIONTYPE > 0 LEFT JOIN CTRY_INFO_TAB c ON c.CTRYINFOID = i.CTRYINFOID WHERE i.DXCCID = ? ORDER BY i.REGION_ABBR`).all(id);
    d.regionRules = D.prepare(`SELECT p.COUNTRYREFID id, p.CTRY_PREF_STR pattern, group_concat(i.REGION_ABBR, ', ') regions FROM CTRY_PREFIX_TAB p LEFT JOIN REGIONREF r ON r.COUNTRYREFID = p.COUNTRYREFID LEFT JOIN REGION_INFO_TAB i ON i.REGIONID = r.REGIONID WHERE p.DXCCID = ? GROUP BY p.COUNTRYREFID ORDER BY p.CTRY_PREF_STR`).all(id);
    d.regionLinks = D.prepare('SELECT r.COUNTRYREFID rpat, r.REGIONID region FROM REGIONREF r JOIN CTRY_PREFIX_TAB p ON p.COUNTRYREFID = r.COUNTRYREFID WHERE p.DXCCID = ?').all(id);
    for (const g of d.regions) g.info = this.info(g.ctryinfoid);
    return d;
  }
  strings(q, limit = 300) {
    const L = this.lang();
    return this.db().prepare(`SELECT STRID id, STR str FROM CTRY_STR_TAB WHERE LANGUAGEID = ${L} AND STR IS NOT NULL ${q ? 'AND STR LIKE :q' : ''} ORDER BY STR LIMIT ${limit}`).all(q ? { q: '%' + q + '%' } : {});
  }
  // texte -> STRID (langue courante) : un texte déjà présent dans « Nom-Chaîne disponibles » est réutilisé tel quel,
  //  sinon on modifie le STRID de l'élément s'il n'est utilisé que par lui, ou on en crée un nouveau
  setStr(D, id, text) {
    const L = this.lang();
    text = String(text ?? '').trim();
    if (!text) return id || 0;
    const same = D.prepare('SELECT STRID FROM CTRY_STR_TAB WHERE LANGUAGEID = ? AND STR = ? ORDER BY STRID = ? DESC LIMIT 1').get(L, text, id || -1);
    if (same) return same.STRID;
    if (id > 0) {
      const uses = D.prepare(`SELECT (SELECT COUNT(*) FROM DXCC_TAB WHERE DXCC_NAME = :i OR COUNTRY_NAME = :i) + (SELECT COUNT(*) FROM REGION_INFO_TAB WHERE REGION_NAME = :i OR REGIONTYPE = :i)
        + (SELECT COUNT(*) FROM CONTINENT_TAB WHERE CONTINENT_NAME = :i) n`).get({ i: id }).n;
      if (uses <= 1) { D.prepare('INSERT INTO CTRY_STR_TAB (STRID, LANGUAGEID, STR) VALUES (?, ?, ?) ON CONFLICT(LANGUAGEID, STRID) DO UPDATE SET STR = excluded.STR').run(id, L, text); return id; }
    }
    const nid = D.prepare('SELECT IFNULL(MAX(STRID), 0) + 1 n FROM CTRY_STR_TAB').get().n;
    D.prepare('INSERT INTO CTRY_STR_TAB (STRID, LANGUAGEID, STR) VALUES (?, ?, ?)').run(nid, L, text);
    return nid;
  }
  newInfo(D, src) {
    const id = D.prepare('SELECT IFNULL(MAX(CTRYINFOID), 0) + 1 n FROM CTRY_INFO_TAB').get().n;
    D.prepare('INSERT INTO CTRY_INFO_TAB (CTRYINFOID, CONTINENTID, ITU, WAE, WAZ, LONGITUDE, LATITUDE, TIMEDIFF) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, src.cont ?? null, src.itu ?? null, src.wae ?? null, src.waz ?? null, src.lon ?? null, src.lat ?? null, src.utc ?? null);
    return id;
  }
  setInfo(D, id, v) {
    const n = (x) => (x === '' || x === null || x === undefined || !Number.isFinite(+x) ? null : +x);
    D.prepare('UPDATE CTRY_INFO_TAB SET CONTINENTID = ?, ITU = ?, WAE = ?, WAZ = ?, LONGITUDE = ?, LATITUDE = ?, TIMEDIFF = ? WHERE CTRYINFOID = ?')
      .run(n(v.cont), n(v.itu), v.wae ? String(v.wae).trim() : null, n(v.waz), n(v.lon), n(v.lat), n(v.utc), id);
  }
  // ---- listes pour les onglets
  patterns() { return this.db().prepare(`SELECT p.DXCCREFID id, p.DXCC_PREF_STR pattern, substr(p.FROM_DATE,1,10) "from", substr(p.TO_DATE,1,10) "to", p.CTRYINFOID ctryinfoid,
    (SELECT group_concat(r.DXCCID) FROM DXCCREF r WHERE r.DXCCREFID = p.DXCCREFID) dxcc FROM DXCC_PREFIX_TAB p ORDER BY p.DXCC_PREF_STR, p.FROM_DATE`).all(); }
  // ---- modifications : une opération par action de la fenêtre (Nouveau, Sauve, Supprime, flèches)
  op(b) {
    const D = this.db(), n = (x) => (x === '' || x === null || x === undefined || !Number.isFinite(+x) ? null : +x), next = (t, c) => D.prepare(`SELECT IFNULL(MAX(${c}), 0) + 1 n FROM ${t}`).get().n;
    const dt = (v, def) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? v : def) + ' 00:00:00';
    const pat = (v) => { const p = String(v || '').trim().toUpperCase(); if (!p) throw new Error('argument de recherche vide'); return p; };
    let out = {};
    D.exec('BEGIN');
    try {
      switch (b.op) {
        case 'dxcc.save': {
          let cur = b.id ? D.prepare('SELECT * FROM DXCC_TAB WHERE DXCCID = ?').get(b.id) : null;
          if (b.id && !cur) throw new Error('entité DXCC inconnue');
          const abbr = String(b.abbr || '').trim().toUpperCase(); if (!abbr) throw new Error('abréviation DXCC vide'); if (!String(b.name || '').trim()) throw new Error('nom DXCC vide');
          if (!cur) { const id = next('DXCC_TAB', 'DXCCID'), info = this.newInfo(D, b.info || {}); D.prepare("INSERT INTO DXCC_TAB (DXCCID, COUNTRY_NAME, CTRYINFOID, DXCC_NAME, DXCC_ABBR, DELETED, DXCC_CODE, BUREAU) VALUES (?, 0, ?, 0, ?, 'N', NULL, 'N')").run(id, info, abbr); cur = D.prepare('SELECT * FROM DXCC_TAB WHERE DXCCID = ?').get(id); }
          const nameId = this.setStr(D, cur.DXCC_NAME, b.name);
          const countryId = String(b.country || '').trim() ? this.setStr(D, cur.COUNTRY_NAME > 0 ? cur.COUNTRY_NAME : 0, b.country) : 0;
          D.prepare('UPDATE DXCC_TAB SET DXCC_ABBR = ?, DXCC_NAME = ?, COUNTRY_NAME = ?, DELETED = ?, DXCC_CODE = ?, BUREAU = ? WHERE DXCCID = ?')
            .run(abbr, nameId, countryId, /^[DY]/i.test(b.deleted) ? 'D' : 'N', n(b.code), /^[YO]/i.test(b.bureau) ? 'Y' : 'N', cur.DXCCID);
          if (b.info) this.setInfo(D, cur.CTRYINFOID, b.info);
          out = { id: cur.DXCCID }; break;
        }
        case 'dxcc.delete': {
          for (const r of D.prepare('SELECT DXCCREFID FROM DXCCREF WHERE DXCCID = ?').all(b.id)) D.prepare('DELETE FROM DXCCREF WHERE DXCCREFID = ? AND DXCCID = ?').run(r.DXCCREFID, b.id);
          for (const r of D.prepare('SELECT COUNTRYREFID i FROM CTRY_PREFIX_TAB WHERE DXCCID = ?').all(b.id)) D.prepare('DELETE FROM REGIONREF WHERE COUNTRYREFID = ?').run(r.i);
          D.prepare('DELETE FROM CTRY_PREFIX_TAB WHERE DXCCID = ?').run(b.id); D.prepare('DELETE FROM REGION_INFO_TAB WHERE DXCCID = ?').run(b.id);
          D.prepare('DELETE FROM DXCC_TAB WHERE DXCCID = ?').run(b.id); break;
        }
        case 'info.save': this.setInfo(D, b.id, b); break;
        case 'pat.save': {
          const p = pat(b.pattern), from = dt(b.from, '1900-01-01'), to = dt(b.to, '2999-12-31');
          if (b.id) D.prepare('UPDATE DXCC_PREFIX_TAB SET DXCC_PREF_STR = ?, FIRST_CHAR = ?, FROM_DATE = ?, TO_DATE = ? WHERE DXCCREFID = ?').run(p, p[0], from, to, b.id);
          else { b.id = next('DXCC_PREFIX_TAB', 'DXCCREFID'); D.prepare('INSERT INTO DXCC_PREFIX_TAB (DXCCREFID, CTRYINFOID, FROM_DATE, TO_DATE, DXCC_PREF_STR, FIRST_CHAR) VALUES (?, 0, ?, ?, ?, ?)').run(b.id, from, to, p, p[0]); }
          if (b.link) D.prepare('INSERT OR IGNORE INTO DXCCREF (DXCCREFID, DXCCID) VALUES (?, ?)').run(b.id, b.link);
          out = { id: b.id }; break;
        }
        case 'pat.delete': D.prepare('DELETE FROM DXCCREF WHERE DXCCREFID = ?').run(b.id); D.prepare('DELETE FROM DXCC_PREFIX_TAB WHERE DXCCREFID = ?').run(b.id); break;
        case 'pat.link': D.prepare('INSERT OR IGNORE INTO DXCCREF (DXCCREFID, DXCCID) VALUES (?, ?)').run(b.pat, b.dxcc); break;
        case 'pat.unlink': D.prepare(`DELETE FROM DXCCREF WHERE DXCCID = ?${b.pat ? ' AND DXCCREFID = ?' : ''}`).run(...(b.pat ? [b.dxcc, b.pat] : [b.dxcc])); break;
        case 'reg.save': {
          let cur = b.id ? D.prepare('SELECT * FROM REGION_INFO_TAB WHERE REGIONID = ?').get(b.id) : null;
          if (!cur) {
            const dx = D.prepare('SELECT CTRYINFOID i FROM DXCC_TAB WHERE DXCCID = ?').get(b.dxcc); if (!dx) throw new Error('choisissez d’abord le DXCC');
            const id = next('REGION_INFO_TAB', 'REGIONID'), info = this.newInfo(D, this.info(dx.i) || {});
            D.prepare('INSERT INTO REGION_INFO_TAB (REGIONID, DXCCID, CTRYINFOID, REGION_NAME, REGIONTYPE, REGION_ABBR, REGIONNR) VALUES (?, ?, ?, 0, 0, ?, 0)').run(id, b.dxcc, info, '');
            cur = D.prepare('SELECT * FROM REGION_INFO_TAB WHERE REGIONID = ?').get(id);
          }
          const sv = (cid, v) => (String(v || '').trim() ? this.setStr(D, cid > 0 ? cid : 0, v) : 0);
          D.prepare('UPDATE REGION_INFO_TAB SET REGION_ABBR = ?, REGION_NAME = ?, REGIONNR = ?, REGIONTYPE = ? WHERE REGIONID = ?')
            .run(String(b.abbr || '').trim(), sv(cur.REGION_NAME, b.name), n(b.nr) || 0, sv(cur.REGIONTYPE, b.type), cur.REGIONID);
          if (b.info) this.setInfo(D, cur.CTRYINFOID, b.info);
          out = { id: cur.REGIONID }; break;
        }
        case 'reg.delete': D.prepare('DELETE FROM REGIONREF WHERE REGIONID = ?').run(b.id); D.prepare('DELETE FROM REGION_INFO_TAB WHERE REGIONID = ?').run(b.id); break;
        case 'rpat.save': {
          const p = pat(b.pattern);
          if (b.id) D.prepare('UPDATE CTRY_PREFIX_TAB SET CTRY_PREF_STR = ?, FIRST_CHAR = ? WHERE COUNTRYREFID = ?').run(p, p[0], b.id);
          else { b.id = next('CTRY_PREFIX_TAB', 'COUNTRYREFID'); D.prepare('INSERT INTO CTRY_PREFIX_TAB (COUNTRYREFID, DXCCID, CTRY_PREF_STR, FIRST_CHAR) VALUES (?, ?, ?, ?)').run(b.id, b.dxcc, p, p[0]); }
          out = { id: b.id }; break;
        }
        case 'rpat.delete': D.prepare('DELETE FROM REGIONREF WHERE COUNTRYREFID = ?').run(b.id); D.prepare('DELETE FROM CTRY_PREFIX_TAB WHERE COUNTRYREFID = ?').run(b.id); break;
        case 'rpat.link': D.prepare('INSERT OR IGNORE INTO REGIONREF (COUNTRYREFID, REGIONID) VALUES (?, ?)').run(b.rpat, b.region); break;
        case 'rpat.unlink': D.prepare(`DELETE FROM REGIONREF WHERE REGIONID = ?${b.rpat ? ' AND COUNTRYREFID = ?' : ''}`).run(...(b.rpat ? [b.region, b.rpat] : [b.region])); break;
        case 'str.save': { const t = String(b.str || '').trim(); if (!t || !b.id) throw new Error('texte vide'); D.prepare('INSERT INTO CTRY_STR_TAB (STRID, LANGUAGEID, STR) VALUES (?, ?, ?) ON CONFLICT(LANGUAGEID, STRID) DO UPDATE SET STR = excluded.STR').run(b.id, this.lang(), t); break; }
        default: throw new Error('opération inconnue');
      }
      D.exec('COMMIT');
    } catch (e) { D.exec('ROLLBACK'); throw e; }
    this.rules = null;
    return out;
  }
  // ---- recherche d'un indicatif (onglet Test en cours)
  loadRules() {
    if (this.rules) return this.rules;
    const D = this.db();
    const dx = D.prepare('SELECT p.DXCCREFID id, p.FIRST_CHAR fc, p.DXCC_PREF_STR pattern, substr(p.FROM_DATE,1,10) "from", substr(p.TO_DATE,1,10) "to", p.CTRYINFOID info, r.DXCCID dxcc FROM DXCC_PREFIX_TAB p JOIN DXCCREF r ON r.DXCCREFID = p.DXCCREFID').all();
    const rg = D.prepare('SELECT p.COUNTRYREFID id, p.CTRY_PREF_STR pattern, p.DXCCID dxcc, r.REGIONID region FROM CTRY_PREFIX_TAB p JOIN REGIONREF r ON r.COUNTRYREFID = p.COUNTRYREFID').all();
    const prep = (l) => l.filter((x) => x.pattern).map((x) => ({ ...x, ...compile(x.pattern) }));
    this.rules = { dx: prep(dx), rg: prep(rg) };
    return this.rules;
  }
  // indicatif portable : préfixe d'un côté du « / » (EA8/ON6DP, ON6DP/P, ON6DP/4…)
  candidates(call) {
    const c = String(call || '').toUpperCase().replace(/[^A-Z0-9/]/g, ''), out = [c];
    if (!c.includes('/')) return out;
    const parts = c.split('/').filter(Boolean), SUF = new Set(['P', 'M', 'MM', 'AM', 'QRP', 'A', 'R', 'B', 'LH', 'J', 'E', 'LGT', 'T']);
    // MM/DL7AAA, JA/DL7AAA, ON/DL7AA, PJ4/DL7AAA : le préfixe AVANT « / » donne le pays (même « MM », Écosse) ; /P, /M, /MM, /QRP… APRÈS l'indicatif sont ignorés
    const suf = (x, i) => i > 0 && SUF.has(x), keep = parts.filter((x, i) => !suf(x, i));
    const base = keep.slice().sort((a, b) => b.length - a.length)[0] || parts[0], bi = parts.indexOf(base);
    const pfx = parts.find((x, i) => x !== base && !suf(x, i) && !/^\d$/.test(x) && x.length <= 5);
    const digit = parts.find((x) => /^\d$/.test(x));
    // préfixe de pays placé APRÈS l'indicatif (DL7AAA/EA8, W1ABC/KH6) : il passe avant l'indicatif complet, sinon DL7AAA… l'emporte
    // (seulement un vrai préfixe : court ou finissant par un chiffre — pas un 2e indicatif comme UF7V/WF2S ni « /ND »)
    if (pfx && parts.indexOf(pfx) > bi && /\d/.test(pfx) && (pfx.length <= 3 || /\d$/.test(pfx))) return [pfx, pfx + '0', pfx + '1', c];
    if (pfx) { out.push(pfx, pfx + '0', pfx + '1'); }
    else if (digit) out.push(base.replace(/^(.*?)(\d)(?!.*\d)/, `$1${digit}`));
    else out.push(base);
    return out;
  }
  // recherche rapide pour les traitements par lots (Fonctions › Rafraîchit les QSOs) : meilleure règle, régions et infos, avec cache
  // régions (provinces, états, oblasts…) d'un DXCC, par son code ADIF : pour la liste du champ Région de la fenêtre QSO
  regionsOf(code) {
    code = +code || 0; if (!code) return []; this._rg = this._rg || new Map(); if (this._rg.has(code)) return this._rg.get(code);
    // nom dans la langue de la table ; s'il n'y est pas traduit (identique à l'allemand), en anglais, comme l'affiche Swisslog
    const L = this.lang(), l = this.db().prepare(`SELECT i.REGION_ABBR abbr, CASE WHEN ${L} <> 1 AND s.STR = de.STR AND IFNULL(en.STR, '') <> '' THEN en.STR ELSE IFNULL(s.STR, en.STR) END name, t.STR type FROM REGION_INFO_TAB i JOIN DXCC_TAB d ON d.DXCCID = i.DXCCID
      LEFT JOIN CTRY_STR_TAB s ON s.STRID = i.REGION_NAME AND s.LANGUAGEID = ${L} AND i.REGION_NAME > 0 LEFT JOIN CTRY_STR_TAB de ON de.STRID = i.REGION_NAME AND de.LANGUAGEID = 1 AND i.REGION_NAME > 0
      LEFT JOIN CTRY_STR_TAB en ON en.STRID = i.REGION_NAME AND en.LANGUAGEID = 2 AND i.REGION_NAME > 0 LEFT JOIN CTRY_STR_TAB t ON t.STRID = i.REGIONTYPE AND t.LANGUAGEID = ${L} AND i.REGIONTYPE > 0
      WHERE d.DXCC_CODE = ? AND IFNULL(i.REGION_ABBR, '') <> '' ORDER BY i.REGION_ABBR`).all(code);
    const seen = new Set(), out = l.filter((r) => { const k = r.abbr + '|' + r.name; return !seen.has(k) && seen.add(k); });
    // « Main Land » toujours dans la liste, en premier (région par défaut, comme Swisslog) : celle du pays si elle existe, sinon l'abréviation du DXCC
    const dxa = (this.db().prepare('SELECT DXCC_ABBR a FROM DXCC_TAB WHERE DXCC_CODE = ? ORDER BY DELETED LIMIT 1').get(code) || {}).a || '';
    let ml = out.findIndex((r) => /main\s*land/i.test(r.name || '')); if (ml < 0) ml = out.findIndex((r) => r.abbr === dxa);
    // provinces manquantes (Italie, Sardaigne) ajoutées puis toute la liste triée par abréviation, « Main Land » restant en tête
    const ex = EXTRA_REGIONS[dxa]; if (ex) { const have = new Set(out.map((r) => r.abbr)); for (const [a, n] of Object.entries(ex)) if (!have.has(a)) out.push({ abbr: a, name: n, type: 'Province' }); out.sort((x, y) => String(x.abbr).localeCompare(String(y.abbr))); ml = out.findIndex((r) => /main\s*land/i.test(r.name || '')); if (ml < 0) ml = out.findIndex((r) => r.abbr === dxa); }
    if (ml >= 0) { const [m] = out.splice(ml, 1); out.unshift({ ...m, name: /main\s*land/i.test(m.name || '') ? m.name : 'Main Land' }); } else if (dxa) out.unshift({ abbr: dxa, name: 'Main Land', type: null });
    if (this._rg.size > 500) this._rg.clear(); this._rg.set(code, out); return out;
  }
  lookup(call, date) {
    const R = this.loadRules(), d = day(date) || new Date().toISOString().slice(0, 10);
    if (!R.byFc) {
      R.byFc = new Map(); for (const r of R.dx) { const k = String(r.pattern)[0]; if (!R.byFc.has(k)) R.byFc.set(k, []); R.byFc.get(k).push(r); }
      R.rgBy = new Map(); for (const r of R.rg) { if (!R.rgBy.has(r.dxcc)) R.rgBy.set(r.dxcc, []); R.rgBy.get(r.dxcc).push(r); }
      R.cache = new Map(); R.info = new Map(); R.dxInfo = new Map();
    }
    const key = String(call || '').toUpperCase(), c0 = R.cache.get(key);
    if (c0 && c0.from <= d && d <= c0.to) return c0.res;
    let best = null, used = null;
    for (const c of this.candidates(call)) {
      for (const r of R.byFc.get(c[0]) || []) if (r.from <= d && d <= r.to && r.re.test(c) && (!best || r.score > best.score)) { best = r; used = c; }
      if (best) break;
    }
    if (!best) { R.cache.set(key, { from: '0000', to: '9999', res: null }); return null; }
    const D = this.db(), L = this.lang();
    const info = (id) => { if (!id) return null; if (!R.info.has(id)) R.info.set(id, this.info(id)); return R.info.get(id); };
    if (!R.dxInfo.has(best.dxcc)) R.dxInfo.set(best.dxcc, D.prepare(`SELECT d.DXCC_ABBR abbr, s.STR name, d.DXCC_CODE code, d.CTRYINFOID info FROM DXCC_TAB d LEFT JOIN CTRY_STR_TAB s ON s.STRID = d.DXCC_NAME AND s.LANGUAGEID = ${L} WHERE d.DXCCID = ?`).get(best.dxcc));
    const dx = R.dxInfo.get(best.dxcc) || {};
    const regs = (R.rgBy.get(best.dxcc) || []).filter((r) => r.re.test(used)).sort((a, b) => b.score - a.score);
    const top = regs.length ? regs[0].score : 0;
    const regIds = [...new Set(regs.filter((r) => r.score === top).map((r) => r.region))].sort((a, b) => a - b);
    // plusieurs régions aussi probables (ex. Allemagne : DL et les îles DL-IS1…IS6, même règle pour tout indicatif DL) : la partie principale
    //  du pays d'abord (numéro de région 0, ou même abréviation que le DXCC, « Main Land » dans Swisslog), sinon la première
    let region = null;
    if (regIds.length) { const cand = regIds.map((id) => D.prepare('SELECT REGION_ABBR abbr, CTRYINFOID info, REGIONNR nr FROM REGION_INFO_TAB WHERE REGIONID = ?').get(id)).filter(Boolean);
      region = (cand.length > 1 && (cand.find((r) => +r.nr === 0) || cand.find((r) => r.abbr === dx.abbr))) || cand[0] || null; }
    const inf = (region && info(region.info)) || (best.info && info(best.info)) || info(dx.info) || {};
    if (!R.cont) R.cont = new Map(D.prepare('SELECT CONTINENTID id, CONTINENT_ABBR a FROM CONTINENT_TAB').all().map((x) => [x.id, x.a]));
    // Région par défaut : « Main Land » du pays (comme Swisslog), la première de la liste regionsOf ;
    // la région déduite des règles de préfixe (regionRule) ne sert qu'aux zones et coordonnées ; la vraie région vient de QRZ ou de l'opérateur
    if (!R.main) R.main = new Map();
    if (!R.main.has(best.dxcc)) { let m = null; try { m = (this.regionsOf(dx.code)[0] || {}).abbr; } catch (_) {} R.main.set(best.dxcc, m || dx.abbr || null); }
    const res = { dxcc: dx.abbr, name: dx.name, code: dx.code, region: R.main.get(best.dxcc), regionRule: region && region.abbr, cont: R.cont.get(inf.cont) || null, itu: inf.itu, waz: inf.waz, wae: inf.wae, lat: inf.lat, lon: inf.lon, utc: inf.utc };
    if (R.cache.size > 200000) R.cache.clear();
    R.cache.set(key, { from: best.from, to: best.to, res });
    return res;
  }
  test(call, date) {
    const R = this.loadRules(), d = day(date) || new Date().toISOString().slice(0, 10), L = this.lang(), D = this.db();
    const names = new Map(D.prepare(`SELECT d.DXCCID id, d.DXCC_ABBR abbr, s.STR name, s2.STR country, d.DELETED del FROM DXCC_TAB d LEFT JOIN CTRY_STR_TAB s ON s.STRID = d.DXCC_NAME AND s.LANGUAGEID = ${L} LEFT JOIN CTRY_STR_TAB s2 ON s2.STRID = d.COUNTRY_NAME AND s2.LANGUAGEID = ${L} AND d.COUNTRY_NAME > 0`).all().map((x) => [x.id, x]));
    const contName = (id) => { const r = D.prepare(`SELECT s.STR n FROM CONTINENT_TAB c LEFT JOIN CTRY_STR_TAB s ON s.STRID = c.CONTINENT_NAME AND s.LANGUAGEID = ${L} WHERE c.CONTINENTID = ?`).get(id); return r && r.n; };
    let best = null, used = null;
    for (const c of this.candidates(call)) {
      for (const r of R.dx) if (r.from <= d && d <= r.to && r.re.test(c) && (!best || r.score > best.score)) { best = r; used = c; }
      if (best) break;
    }
    // grille DXCC : seulement les règles qui correspondent à l'indicatif (la meilleure en tête, X ; « date » = hors de sa période)
    const c0 = used || String(call || '').toUpperCase().replace(/[^A-Z0-9/]/g, '');
    const inD = (r) => r.from <= d && d <= r.to;
    const dxccRows = R.dx.filter((r) => r.re.test(c0)).sort((a, b) => (b === best) - (a === best) || inD(b) - inD(a) || b.score - a.score || (a.from < b.from ? -1 : 1))
      .map((r) => { const n = names.get(r.dxcc) || {}; return { pattern: r.pattern, res: r === best ? 'X' : inD(r) ? '' : 'date', quali: r.score, dxcc: n.abbr, name: n.name, from: r.from, to: r.to, del: n.del, country: n.country }; });
    if (!best) return { call, date: d, found: false, dxccRows, regionRows: [] };
    const det = this.detail(best.dxcc);
    const regs = R.rg.filter((r) => r.dxcc === best.dxcc && r.re.test(used)).sort((a, b) => b.score - a.score);
    const top = regs.length ? regs[0].score : 0, hitIds = new Set(regs.filter((r) => r.score === top).map((r) => r.region));
    const regions = det.regions.filter((g) => hitIds.has(g.id)).sort((a, b) => a.id - b.id).map((g) => ({ abbr: g.abbr, name: g.name, nr: g.nr, info: g.info }));
    // grille Région : les règles de régions qui correspondent, une ligne par région reliée
    const regionRows = regs.map((r) => { const g = det.regions.find((y) => y.id === r.region) || {}; return { pattern: r.pattern, res: r.score === top ? 'X' : '', quali: r.score, abbr: g.abbr, name: g.name, nr: g.nr }; });
    // position, zones : celles de la première région trouvée (comme Swisslog), sinon de la règle ou du DXCC
    const info = { ...((regions[0] && regions[0].info) || (best.info && this.info(best.info)) || det.info || {}) };
    info.contName = contName(info.cont);
    return { call, date: d, found: true, used, rule: best.pattern, from: best.from, to: best.to, dxcc: { id: det.id, abbr: det.abbr, name: det.name, code: det.code, deleted: det.deleted }, info, regions: regions.map(({ info: _, ...g }) => g), dxccRows, regionRows };
  }
}
module.exports = { SwlCtry, compile };
