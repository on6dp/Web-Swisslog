// Code partagé entre le serveur et les outils d'import (tools/)
'use strict';
const SCHEMA = `
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS qso (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  qso_date TEXT NOT NULL, time_on TEXT, time_off TEXT,
  call TEXT NOT NULL, band TEXT, freq REAL, mode TEXT,
  rst_sent TEXT, rst_rcvd TEXT, name TEXT, qth TEXT, gridsquare TEXT,
  prop_mode TEXT, sat_name TEXT, cont TEXT, dxcc INTEGER, country TEXT,
  cqz INTEGER, ituz INTEGER, iota TEXT, wwff TEXT,
  qsl_sent TEXT DEFAULT 'N', qsl_rcvd TEXT DEFAULT 'N',
  lotw_sent TEXT DEFAULT 'N', lotw_rcvd TEXT DEFAULT 'N', lotw_status TEXT,
  eqsl_sent TEXT DEFAULT 'N', eqsl_rcvd TEXT DEFAULT 'N', eqsl_status TEXT,
  qsl_via TEXT, comment TEXT, station_callsign TEXT, my_grid TEXT, extra TEXT
);
CREATE INDEX IF NOT EXISTS i_call ON qso(call);
CREATE INDEX IF NOT EXISTS i_dup ON qso(call, qso_date, time_on);
CREATE INDEX IF NOT EXISTS i_country ON qso(country);
CREATE TABLE IF NOT EXISTS qso_grp (id INTEGER PRIMARY KEY, name TEXT NOT NULL, description TEXT, created TEXT);
-- QO-100 : QRG ≥ 2 400 000 kHz → SAT_MODE = SAT et SAT_NAME = QO-100 par défaut (QSO saisis, importés ou modifiés)
CREATE TRIGGER IF NOT EXISTS qso_qo100_ins AFTER INSERT ON qso WHEN NEW.freq >= 2400000 AND (IFNULL(NEW.prop_mode, '') = '' OR IFNULL(NEW.sat_name, '') = '')
  BEGIN UPDATE qso SET prop_mode = COALESCE(NULLIF(prop_mode, ''), 'SAT'), sat_name = COALESCE(NULLIF(sat_name, ''), 'QO-100') WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS qso_qo100_upd AFTER UPDATE OF freq, prop_mode, sat_name ON qso WHEN NEW.freq >= 2400000 AND (IFNULL(NEW.prop_mode, '') = '' OR IFNULL(NEW.sat_name, '') = '')
  BEGIN UPDATE qso SET prop_mode = COALESCE(NULLIF(prop_mode, ''), 'SAT'), sat_name = COALESCE(NULLIF(sat_name, ''), 'QO-100') WHERE id = NEW.id; END;
CREATE TABLE IF NOT EXISTS call_qth (call TEXT NOT NULL, name TEXT NOT NULL, qth TEXT, grid TEXT, updated TEXT, PRIMARY KEY (call, name));
CREATE TABLE IF NOT EXISTS callbook (call TEXT PRIMARY KEY, qslmgr INTEGER DEFAULT 0, operator TEXT, name TEXT, street TEXT, zip TEXT, city TEXT, region TEXT, country TEXT, extra TEXT);
CREATE TABLE IF NOT EXISTS qso_grp_qso (grp INTEGER NOT NULL, qso INTEGER NOT NULL, PRIMARY KEY (grp, qso)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS i_grp_qso ON qso_grp_qso(qso);
CREATE TRIGGER IF NOT EXISTS t_qso_del AFTER DELETE ON qso BEGIN DELETE FROM qso_grp_qso WHERE qso = OLD.id; END;
-- synchronisation des modifications : identifiant stable de chaque QSO (extra.app_swl_uid, le même partout), date de dernière modification
-- (extra.app_swl_mod) et journal des QSO modifiés (qso_chg : n° de QSO, n° d'ordre). Un QSO tout neuf reçoit son identifiant à l'insertion.
CREATE TABLE IF NOT EXISTS qso_chg (id INTEGER PRIMARY KEY, seq INTEGER NOT NULL);
-- suppressions à recopier (4.05) : un QSO supprimé laisse son identifiant (qso_del) ; qso_del_mute non vide = suppression reçue d'ailleurs, pas notée
CREATE TABLE IF NOT EXISTS qso_del (seq INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT NOT NULL, call TEXT, qso_date TEXT, at TEXT);
CREATE TABLE IF NOT EXISTS qso_del_mute (x INTEGER);
CREATE TRIGGER IF NOT EXISTS t_qso_delrec AFTER DELETE ON qso WHEN (CASE WHEN json_valid(OLD.extra) THEN json_extract(OLD.extra, '$.app_swl_uid') END) IS NOT NULL AND NOT EXISTS (SELECT 1 FROM qso_del_mute)
  BEGIN INSERT INTO qso_del (uid, call, qso_date, at) VALUES (json_extract(OLD.extra, '$.app_swl_uid'), OLD.call, OLD.qso_date, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;
CREATE INDEX IF NOT EXISTS i_qso_chg_seq ON qso_chg(seq);
CREATE INDEX IF NOT EXISTS i_qso_uid ON qso((CASE WHEN json_valid(extra) THEN json_extract(extra, '$.app_swl_uid') END));
CREATE TRIGGER IF NOT EXISTS t_qso_uid AFTER INSERT ON qso WHEN (CASE WHEN json_valid(NEW.extra) THEN json_extract(NEW.extra, '$.app_swl_uid') END) IS NULL
  BEGIN UPDATE qso SET extra = json_set(CASE WHEN json_valid(extra) THEN extra ELSE '{}' END, '$.app_swl_uid', lower(hex(randomblob(16)))) WHERE id = NEW.id; END;
CREATE TRIGGER IF NOT EXISTS t_qso_mod AFTER UPDATE ON qso WHEN (CASE WHEN json_valid(OLD.extra) THEN json_extract(OLD.extra, '$.app_swl_uid') END) IS NOT NULL
  BEGIN
    -- identifiant gardé même si la fiche a été réécrite sans lui ; date de modification = maintenant, sauf si la mise à jour la donne (modification reçue d'ailleurs)
    UPDATE qso SET extra = json_set(CASE WHEN json_valid(extra) THEN extra ELSE '{}' END,
        '$.app_swl_uid', COALESCE((CASE WHEN json_valid(NEW.extra) THEN json_extract(NEW.extra, '$.app_swl_uid') END), json_extract(OLD.extra, '$.app_swl_uid')),
        '$.app_swl_mod', CASE WHEN (CASE WHEN json_valid(NEW.extra) THEN json_extract(NEW.extra, '$.app_swl_mod') END) IS NULL
            OR (CASE WHEN json_valid(NEW.extra) THEN json_extract(NEW.extra, '$.app_swl_mod') END) IS (CASE WHEN json_valid(OLD.extra) THEN json_extract(OLD.extra, '$.app_swl_mod') END)
          THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now') ELSE json_extract(NEW.extra, '$.app_swl_mod') END)
      WHERE id = NEW.id;
    INSERT OR REPLACE INTO qso_chg (id, seq) VALUES (NEW.id, (SELECT IFNULL(MAX(seq), 0) + 1 FROM qso_chg));
  END;
CREATE TRIGGER IF NOT EXISTS t_qso_del_chg AFTER DELETE ON qso BEGIN DELETE FROM qso_chg WHERE id = OLD.id; END;
CREATE INDEX IF NOT EXISTS i_date ON qso(qso_date, time_on);
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
-- Outils › Administration des diplômes (AWARD_CTRL de Swisslog) : statut 10 sélectionné, 11 soumis, 12 accepté, 13 rejeté
CREATE TABLE IF NOT EXISTS award_ctrl (repid INTEGER NOT NULL, qso INTEGER NOT NULL, status INTEGER, submit TEXT, credit TEXT, PRIMARY KEY (repid, qso)) WITHOUT ROWID;
`;
const FIELDS = ['qso_date','time_on','time_off','call','band','freq','mode','rst_sent','rst_rcvd','name','qth',
  'gridsquare','prop_mode','sat_name','cont','dxcc','country','cqz','ituz','iota','wwff','qsl_sent','qsl_rcvd',
  'lotw_sent','lotw_rcvd','lotw_status','eqsl_sent','eqsl_rcvd','eqsl_status','qsl_via','comment',
  'station_callsign','my_grid','extra'];
function parseCty(txt) {
  const out = { exact: new Map(), prefix: new Map(), maxLen: 0, loaded: true, entities: [], version: null };
  const re = /^([^\r\n:]+):\s*(\d+):\s*(\d+):\s*(\w+):\s*([-\d.]+):\s*([-\d.]+):\s*([-\d.]+):\s*(\*?[\w/]+):\s*$([\s\S]*?);/gm;
  let m;
  while ((m = re.exec(txt))) {
    const ent = { country: m[1].trim(), cqz: +m[2], ituz: +m[3], cont: m[4], lat: +m[5], lon: -(+m[6]), utc: -(+m[7]), pfx: m[8].replace('*', ''), waedc: m[8].startsWith('*') };
    out.entities.push(ent);
    const vm = m[9].match(/=VER(\d{8})/); if (vm) out.version = vm[1];
    for (let p of m[9].split(',')) {
      p = p.trim(); if (!p) continue;
      const e = { ...ent };
      const cq = p.match(/\((\d+)\)/); if (cq) e.cqz = +cq[1];
      const it = p.match(/\[(\d+)\]/); if (it) e.ituz = +it[1];
      const ct = p.match(/\{(\w+)\}/); if (ct) e.cont = ct[1];
      const key = p.replace(/[([{<~].*$/, '');
      if (key.startsWith('=')) out.exact.set(key.slice(1), e);
      else { out.prefix.set(key, e); out.maxLen = Math.max(out.maxLen, key.length); }
    }
  }
  return out;
}
function lookupIn(cty, call) {
  if (!cty || !cty.loaded || !call) return null;
  call = call.toUpperCase();
  if (cty.exact.has(call)) return cty.exact.get(call);
  let base = call;
  const parts = call.split('/');
  if (parts.length > 1) {
    const suffixes = new Set(['P', 'M', 'MM', 'AM', 'QRP', 'A', 'B', 'LH']);
    const cand = parts.filter((p, i) => !(i > 0 && suffixes.has(p)) && !/^\d$/.test(p)); // MM/DL7AAA : « MM » devant = Écosse ; DL7AAA/MM : ignoré
    base = cand.length > 1 ? cand.reduce((a, b) => (a.length <= b.length ? a : b)) : (cand[0] || parts[0]);
  }
  for (let n = Math.min(base.length, cty.maxLen); n > 0; n--) {
    const e = cty.prefix.get(base.slice(0, n));
    if (e) return e;
  }
  return null;
}
module.exports = { SCHEMA, FIELDS, parseCty, lookupIn };
