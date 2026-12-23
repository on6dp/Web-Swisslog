// Outils › Synchronisation LOTW et Synchronisation eQSL (étapes comme Swisslog), exécutées sur le serveur avec un journal suivi par le navigateur.
// LoTW : Obtenir les QSOs LOTW (lotwreport.adi) · Importer les QSOs LOTW · Exporter les QSOs (ADIF) · Signer les QSOs (TQSL) · Téléchargement vers LOTW · Statut d'actualisation
// eQSL : Obtenir les QSLs eQSL (DownloadInBox) · Attendez la fin du téléchargement · Téléchargement vers eQSL · Importer les QSLs eQSL · Terminé
'use strict';
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const ymd = (d) => String(d || '').replace(/-/g, '').slice(0, 8);
const isoD = (d) => { d = ymd(d); return d.length === 8 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : ''; };
const secs = (t) => { t = String(t || '').replace(/:/g, '').padEnd(6, '0'); return +t.slice(0, 2) * 3600 + +t.slice(2, 4) * 60 + +t.slice(4, 6); };
const exists = (f) => { try { fs.accessSync(f, fs.constants.X_OK); return true; } catch (_) { return false; } };
// TQSL : le chemin réglé, sinon les emplacements habituels (Windows 32 / 64 bits, installation par utilisateur, Linux)
const tqslPath = (c) => [c.tqsl, 'C:\\Program Files (x86)\\TrustedQSL\\tqsl.exe', 'C:\\Program Files\\TrustedQSL\\tqsl.exe', process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'TrustedQSL', 'tqsl.exe'), '/usr/bin/tqsl', '/usr/local/bin/tqsl']
  .filter(Boolean).find((f) => exists(f)) || c.tqsl || (process.platform === 'win32' ? 'C:\\Program Files (x86)\\TrustedQSL\\tqsl.exe' : '/usr/bin/tqsl');

// un QSO du carnet pour un enregistrement ADIF reçu (indicatif, date, bande, heure à 30 minutes près)
function matcher(db) {
  const st = db.prepare("SELECT id, time_on, mode, extra, lotw_rcvd, eqsl_rcvd FROM qso WHERE call = ? AND qso_date = ? AND IFNULL(band, '') = ?");
  return (r, bandOf) => {
    const call = String(r.call || '').toUpperCase(), d = isoD(r.qso_date), band = String(r.band || (r.freq ? bandOf(parseFloat(r.freq) * 1000) : '') || '').toLowerCase();
    if (!call || !d) return null;
    const t = secs(r.time_on); let best = null, bd = 1e9;
    for (const q of st.all(call, d, band)) { const dt = Math.abs(secs(String(q.time_on || '').replace(/:/g, '')) - t); if (dt < bd) { bd = dt; best = q; } }
    return best && bd <= 1800 ? best : null;
  };
}
// texte lisible d'une page HTML d'eQSL.cc : sans scripts ni styles, en gardant la ligne « Error: … » / « Warning: … » s'il y en a une
function eqslText(html) {
  const txt = String(html || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<head[\s\S]*?<\/head>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/\s+/g, ' ').trim();
  const m = txt.match(/(Error|Warning|Erreur)\s*:?[^.]{0,220}\.?/i);
  return (m ? m[0] : txt).slice(0, 260);
}
// explication en français des réponses d'eQSL les plus courantes
function eqslHint(e) {
  if (/no such user|password|pswd|not found|invalid user|login/i.test(e)) return ' → Utilisateur ou mot de passe eQSL refusé : vérifiez-les dans Options › Carnets de trafic en ligne › eQSL (chaque indicatif, par ex. OP0P, a son propre compte eQSL).';
  if (/nickname|multiple/i.test(e)) return ' → Ce compte eQSL a plusieurs lieux (QTH Nickname) : indiquez le bon pseudo de QTH dans Options › Carnets de trafic en ligne › eQSL.';
  if (/no log entries|no records|0 records|nothing/i.test(e)) return ' → Aucune QSL sur eQSL pour cette période.';
  if (/\bAG\b|authenticity/i.test(e) && /require|only/i.test(e)) return ' → Ce téléchargement demande un compte eQSL « Authenticity Guaranteed ».';
  return '';
}
const xparse = (s) => { try { return JSON.parse(s || '{}') || {}; } catch (_) { return {}; } };

class Job {
  constructor(kind) { this.id = Math.random().toString(36).slice(2, 10); this.kind = kind; this.log = []; this.errors = []; this.qsl = []; this.step = ''; this.done = false; this.pct = 0; this.stop = false; this.files = []; this.t = Date.now(); this.ctl = new AbortController(); this.child = null; }
  // signal pour fetch : délai, ou « Arrêt » demandé dans la fenêtre
  sig(ms) { return AbortSignal.any([AbortSignal.timeout(ms), this.ctl.signal]); }
  // Arrêt : coupe le téléchargement / TQSL en cours ; si la tâche ne s'arrête pas d'elle-même, elle est terminée après 3 s
  abort() { this.stop = true; try { this.ctl.abort(); } catch (_) {} try { if (this.child) this.child.kill(); } catch (_) {} setTimeout(() => { if (!this.done) { this.say('Arrêté par l’utilisateur.'); this.done = true; this.step = ''; this.pct = 100; } }, 3000); }
  // dates des journaux à l'européenne : 2026-12-17 → 17/12/2026
  say(s) { this.last = Date.now(); s = String(s).replace(/(?<![\w/.-])(\d{4})-(\d{2})-(\d{2})(?![\w:.-])/g, '$3/$2/$1'); this.log.push(`${new Date().toISOString().slice(11, 19)}  ${s}`); if (this.log.length > 2000) this.log.shift(); }
}

class QslSync {
  constructor({ db, dataDir, conf, saveConf, parseAdif, rowToAdif, bandOf, sse }) { Object.assign(this, { getDb: db, dataDir, conf, saveConf, parseAdif, rowToAdif, bandOf, sse }); this.jobs = new Map(); }
  get db() { return this.getDb(); }
  job(id) { return this.jobs.get(id); }
  // tâche en cours de ce type ; une tâche sans nouvelle ligne au journal depuis 30 minutes est considérée comme bloquée et abandonnée
  // confirmations reçues ici, à cocher aussi dans la base Swisslog du PC (programme de synchronisation, GET /api/sync/confirms)
  pcQueue(ids, kind) {
    if (!ids.length) return; const f = path.join(this.dataDir, 'pc-confirms.json'); let q = {}; try { q = JSON.parse(fs.readFileSync(f, 'utf8')) || {}; } catch (_) {}
    const l = Array.isArray(q.list) ? q.list : [], have = new Set(l.map((x) => x.kind + x.id));
    for (const id of ids) if (!have.has(kind + id)) l.push({ id, kind });
    q.list = l; fs.writeFileSync(f, JSON.stringify(q));
  }
  // dernière synchronisation terminée (pour réafficher ses listes quand on rouvre la fenêtre)
  lastDone(kind) { let l = null; for (const j of this.jobs.values()) if (j.done && j.kind === kind && (j.qsl.length || j.errors.length)) l = j; return l; }
  running(kind) {
    for (const j of this.jobs.values()) { if (j.done || j.kind !== kind) continue; if (Date.now() - (j.last || j.t) > 30 * 60000) { j.say('Tâche bloquée depuis 30 minutes : abandonnée.'); j.abort(); j.done = true; continue; } return j; }
    return null;
  }
  start(kind, steps, opts) {
    const cur = this.running(kind); if (cur) throw Object.assign(new Error('Une synchronisation est déjà en cours'), { job: cur.id });
    const j = new Job(kind); this.jobs.set(j.id, j); if (this.jobs.size > 20) this.jobs.delete(this.jobs.keys().next().value);
    (async () => {
      try { for (const s of steps) { if (j.stop) { j.say('Arrêté par l’utilisateur.'); break; } j.step = s; await this[kind + '_' + s](j, opts || {}); } }
      catch (e) { if (j.stop) j.say('Arrêté par l’utilisateur.'); else { j.say('ERREUR : ' + (e.name === 'TimeoutError' ? 'délai dépassé' : e.message)); j.errors.push({ msg: e.message }); } }
      j.done = true; j.step = ''; j.pct = 100; this.sse('qslsync', { id: j.id, kind, done: true });
    })();
    return j;
  }
  // tâche quelconque (envoi en lot vers Club Log, HAMLOG, HamQTH, HRDLOG, QRZ…) avec le même journal
  run(kind, fn) {
    const cur = this.running(kind); if (cur) throw Object.assign(new Error('Un envoi est déjà en cours'), { job: cur.id });
    const j = new Job(kind); this.jobs.set(j.id, j);
    (async () => { try { await fn(j); } catch (e) { if (j.stop) j.say('Arrêté par l’utilisateur.'); else { j.say('ERREUR : ' + (e.name === 'TimeoutError' ? 'délai dépassé' : e.message)); j.errors.push({ msg: e.message }); } } j.done = true; j.pct = 100; this.sse('qslsync', { id: j.id, kind, done: true }); })();
    return j;
  }
  dir() { const d = path.join(this.dataDir, 'qslsync'); fs.mkdirSync(d, { recursive: true }); return d; }
  // signature + envoi d'un fichier ADIF déjà prêt (PC relié au log en ligne : QSO préparés par le log en ligne) → code de sortie de TQSL
  //  0 = envoyé, 8 = tous déjà envoyés avant, 9 = une partie déjà envoyée — certificats de l'utilisateur du PC (le service tourne sous le compte Système)
  signFile(file, station, c = {}) {
    const tq = tqslPath(c); if (!exists(tq)) return Promise.resolve({ code: -1, out: `TQSL introuvable (${tq})` });
    let loc = station || '';
    try { const env = this.tqslEnv(), sd = env.TQSLDIR ? path.join(env.TQSLDIR, 'station_data') : null;
      if (sd && loc && fs.existsSync(sd)) { const known = [...fs.readFileSync(sd, 'utf8').matchAll(/<StationData\s+name="([^"]*)"/gi)].map((m) => m[1]); const k = known.find((n) => n.toLowerCase() === loc.toLowerCase()); if (k) loc = k; } } catch (_) {}
    const args = ['-x', '-d', '-q', '-u', '-a', 'compliant', ...(loc ? ['-l', loc] : []), ...(c.tqslPass ? ['-p', c.tqslPass] : []), file];
    return new Promise((ok) => execFile(tq, args, { timeout: 600000, windowsHide: true, encoding: process.platform === 'win32' ? 'latin1' : 'utf8', env: { ...process.env, QT_QPA_PLATFORM: 'offscreen', ...this.tqslEnv() } },
      (err, so, se) => ok({ code: err && typeof err.code === 'number' ? err.code : err ? -1 : 0, out: String(se || so || '').trim().split(/\r?\n/).pop() || '' })));
  }

  // ---------------------------------------------------------------- LoTW
  async lotw_get(j, o) {
    const c = this.conf().lotw; if (!c.user || !c.password) throw new Error('Configuration : identifiant / mot de passe LoTW manquants');
    // sans date : la dernière confirmation LoTW déjà connue dans le carnet (reprise de Swisslog), moins 7 jours ; sinon tout depuis 1990 (très long)
    let dbSince = ''; try { const m = this.db.prepare("SELECT MAX(json_extract(extra, '$.lotw_qslrdate')) m FROM qso WHERE extra LIKE '%lotw_qslrdate%'").get().m; const d = isoD(m); if (d) dbSince = new Date(Date.parse(d) - 7 * 86400e3).toISOString().slice(0, 10); } catch (_) {}
    // « Date début » / « jusqu'au » (onglet Traitement) : seulement les QSO faits entre ces dates (qso_startdate / qso_enddate de LoTW) ;
    // une confirmation ne peut pas précéder son QSO : sans date « Confirmations depuis le », on part de la Date début et plus de 1990
    const from = /^\d{4}-\d{2}-\d{2}$/.test(o.from || '') ? o.from : '', to = /^\d{4}-\d{2}-\d{2}$/.test(o.to || '') ? o.to : '';
    let since = o.since || c.last || dbSince || from || '1990-01-01'; if (from && since < from) since = from;
    if (!o.since && !c.last && dbSince) j.say(`Pas encore de date « Confirmations depuis le » : reprise de la dernière confirmation LoTW du carnet (${dbSince}).`);
    j.say(`Obtenir les QSOs LOTW : confirmations depuis le ${since}${from || to ? ` pour les QSO du ${from || '(début)'} au ${to || '(aujourd’hui)'}` : ''}…`);
    const q = { login: c.user, password: c.password, qso_query: '1', qso_qsl: 'yes', qso_qslsince: since, qso_qsldetail: 'yes', qso_withown: 'yes' };
    if (from) q.qso_startdate = from; if (to) q.qso_enddate = to;
    // LoTW refuse une nouvelle demande tant que la précédente du même compte n'est pas finie ; chaque nouvel essai peut prolonger l'attente :
    // après un refus, on ne redemande rien à LoTW pendant 20 minutes (tous carnets et programmes de ce serveur qui utilisent ce compte)
    const bf = path.join(this.dataDir, 'lotw-busy.json'), who = String(c.user).toLowerCase(); let busy = {}; try { busy = JSON.parse(fs.readFileSync(bf, 'utf8')) || {}; } catch (_) {}
    if (busy[who] && Date.now() < busy[who]) { const hm = new Date(busy[who]).toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit' }); throw new Error(`LoTW était occupé pour le compte ${c.user} : pas de nouvelle demande avant ${hm} (chaque essai pendant l’attente la prolonge chez LoTW). L’envoi des QSO (Exporter › Signer › Téléchargement) reste possible.`); }
    const u = 'https://lotw.arrl.org/lotwuser/lotwreport.adi?' + new URLSearchParams(q);
    const r = await fetch(u, { signal: j.sig(900000) }); const t = await r.text(); // un gros rapport peut prendre plus de 10 minutes chez LoTW
    if (/Page Request Limit|one page request per user/i.test(t)) { try { busy[who] = Date.now() + 20 * 60e3; fs.writeFileSync(bf, JSON.stringify(busy)); } catch (_) {} } else if (busy[who]) { try { delete busy[who]; fs.writeFileSync(bf, JSON.stringify(busy)); } catch (_) {} }
    if (/Page Request Limit|one page request per user/i.test(t)) throw new Error('LoTW traite encore une demande précédente (une seule demande à la fois par utilisateur). Attendez 10 à 15 minutes avant de relancer' + (since < '2000' ? ' ; et réglez « Confirmations depuis le » (Configuration) sur une date récente : depuis 1990, le rapport est énorme et très long' : ''));
    if (!/<eoh>/i.test(t)) throw new Error(/password|incorrect/i.test(t) ? 'LoTW : identifiant ou mot de passe incorrect' : 'LoTW : réponse inattendue (' + t.replace(/<[^>]+>/g, ' ').trim().slice(0, 120) + ')');
    const f = path.join(this.dir(), 'lotwreport.adi'); fs.writeFileSync(f, t); j.files.push('lotwreport.adi');
    const n = (t.match(/<eor>/gi) || []).length; j.say(`${n} confirmation(s) LoTW téléchargée(s).`);
    // limité à une période de QSO : la date « Confirmations depuis le » n'avance pas (les QSO hors période n'ont pas été lus)
    const m = t.match(/<APP_LoTW_LASTQSL:\d+>([^<\r\n]+)/i); if (m && !from && !to) j.lastQsl = m[1].trim().slice(0, 10);
  }
  async lotw_import(j) {
    const f = path.join(this.dir(), 'lotwreport.adi'); if (!fs.existsSync(f)) throw new Error('Pas de fichier lotwreport.adi : exécutez d’abord « Obtenir les QSOs LOTW »');
    const recs = this.parseAdif(fs.readFileSync(f, 'utf8')), find = matcher(this.db), up = this.db.prepare("UPDATE qso SET lotw_rcvd = 'Y', lotw_status = 'Confirmed', extra = ? WHERE id = ?");
    let ok = 0, already = 0; j.say(`Importer les QSOs LOTW : ${recs.length} enregistrement(s)…`);
    this.db.exec('BEGIN');
    try {
      recs.forEach((r, i) => {
        j.pct = Math.round((i / Math.max(1, recs.length)) * 100); if (String(r.qsl_rcvd || 'Y').toUpperCase() !== 'Y') return;
        const q = find(r, this.bandOf); if (!q) { j.errors.push({ call: r.call, date: isoD(r.qso_date), time: r.time_on, band: r.band, mode: r.mode, msg: 'QSO introuvable dans le carnet' }); return; }
        if (q.lotw_rcvd === 'Y') { already++; j.qsl.push({ id: q.id, call: String(r.call).toUpperCase(), date: isoD(r.qso_date), band: r.band, mode: q.mode || r.submode || r.mode, qsl: isoD(r.qslrdate) || xparse(q.extra).lotw_qslrdate || '', old: true }); return; }
        const x = xparse(q.extra); x.lotw_qslrdate = isoD(r.qslrdate) || new Date().toISOString().slice(0, 10); if (r.credit_granted) x.lotw_credit = r.credit_granted;
        up.run(JSON.stringify(x), q.id); ok++; j.qsl.push({ id: q.id, call: String(r.call).toUpperCase(), date: isoD(r.qso_date), band: r.band, mode: q.mode || r.submode || r.mode, qsl: x.lotw_qslrdate });
      });
      this.db.exec('COMMIT');
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
    try { this.pcQueue(j.qsl.filter((x) => !x.old).map((x) => x.id), 'lotw'); } catch (_) {}
    j.say(`${ok} nouvelle(s) confirmation(s) LoTW, ${already} déjà marquée(s), ${j.errors.length} introuvable(s) (onglet Liste d’erreur).`);
    if (j.lastQsl) { const c = this.conf(); c.lotw.last = j.lastQsl; this.saveConf(c); j.say('Prochaine synchronisation à partir du ' + j.lastQsl + '.'); }
  }
  lotwSel(o) {
    const w = o.resend ? ['1'] : ["IFNULL(lotw_sent, '') <> 'Y'"], a = {}; // resend : aussi les QSO déjà marqués « LOTW envoyé » (LoTW ignore les doublons)
    if (o.from) { w.push('qso_date >= :f'); a.f = isoD(o.from); } if (o.to) { w.push('qso_date <= :t'); a.t = isoD(o.to); }
    if (Array.isArray(o.bands) && o.bands.length) w.push(`IFNULL(band, '') IN (${o.bands.map((b, i) => { a['b' + i] = b; return ':b' + i; }).join(',')})`);
    if (o.station && o.station.call) { w.push("UPPER(IFNULL(station_callsign, '')) IN (:sc, '')"); a.sc = o.station.call.toUpperCase(); }
    return { w: w.join(' AND '), a };
  }
  async lotw_export(j, o) {
    // aucun lieu coché dans l'onglet Traitement : les lieux de la Configuration (ON6DP_HOMEQTH…)
    const confSt = String(this.conf().lotw.stations || '').split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean).map((s) => ({ name: s, call: s.includes('_') ? s.split('_')[0] : '' }));
    const stations = (o.stations || []).length ? o.stations : confSt.length ? confSt : [{ name: '', call: '' }]; j.exported = [];
    for (const st of stations) {
      const { w, a } = this.lotwSel({ ...o, station: st }), rows = this.db.prepare(`SELECT * FROM qso WHERE ${w} ORDER BY qso_date, time_on`).all(a);
      if (!rows.length) { j.say(`Exporter les QSOs : aucun QSO à envoyer${st.name ? ' pour ' + st.name : ''}.`); continue; }
      const name = `lotw-${(st.name || 'log').replace(/[^\w-]/g, '_')}-${new Date().toISOString().slice(0, 10)}.adi`;
      fs.writeFileSync(path.join(this.dir(), name), `ON6DP Log web — export LoTW\n<ADIF_VER:5>3.1.0 <PROGRAMID:13>ON6DP-Log-web <EOH>\n` + rows.map((q) => this.rowToAdif(q)).join('\n') + '\n');
      j.files.push(name); j.exported.push({ name, station: st.name, ids: rows.map((q) => q.id) });
      j.say(`Exporter les QSOs : ${rows.length} QSO dans ${name}${st.name ? ' (station ' + st.name + ')' : ''}.`);
    }
    // les étapes lancées une à une (« Exécuter l'étape ») retrouvent ce dernier export : Signer, Téléchargement vers LOTW, Statut d'actualisation
    try { fs.writeFileSync(path.join(this.dir(), 'lotw-dernier-export.json'), JSON.stringify({ at: new Date().toISOString(), user: String(this.conf().lotw.user || '').toLowerCase(), exported: j.exported })); } catch (_) {}
  }
  // serveur Linux : dossier de TQSL (certificats, clés, lieux de station) dans les données du log — copie du dossier %APPDATA%\\TrustedQSL du PC
  // PC Windows : le service tourne sous le compte Système, dont le dossier TrustedQSL est vide → dossier TrustedQSL de l'utilisateur (C:\\Users\\…\\AppData\\Roaming\\TrustedQSL, le plus récent)
  tqslEnv() {
    if (process.env.TQSLDIR) return {};
    const d = path.join(path.dirname(this.dir()), 'tqsl');
    if (fs.existsSync(d)) return process.platform === 'win32' ? { TQSLDIR: d } : { TQSLDIR: d, HOME: path.dirname(this.dir()) };
    // compte inscrit sans son propre dossier TrustedQSL : jamais celui du service (certificats d'un autre indicatif)
    if (process.env.SWL_TENANT) return { TQSLDIR: d, HOME: path.dirname(this.dir()) };
    if (process.platform !== 'win32') return {};
    const users = path.join(process.env.SystemDrive || 'C:', 'Users'), cand = [];
    if (process.env.APPDATA && !/systemprofile/i.test(process.env.APPDATA)) cand.push(path.join(process.env.APPDATA, 'TrustedQSL'));
    try { for (const u of fs.readdirSync(users)) cand.push(path.join(users, u, 'AppData', 'Roaming', 'TrustedQSL')); } catch (_) {}
    let best = null, bt = 0;
    for (const c of cand) { try { const t = fs.statSync(path.join(c, 'station_data')).mtimeMs; if (t > bt) { bt = t; best = c; } } catch (_) {} }
    return best ? { TQSLDIR: best } : {};
  }
  // étape lancée seule : reprend le dernier export du même compte LoTW (moins de 2 jours), sinon fait l'export
  async lotwLast(j, o) {
    if (j.exported && j.exported.length) return;
    try { const l = JSON.parse(fs.readFileSync(path.join(this.dir(), 'lotw-dernier-export.json'), 'utf8'));
      if (l && Array.isArray(l.exported) && l.exported.length && l.user === String(this.conf().lotw.user || '').toLowerCase() && Date.now() - Date.parse(l.at) < 2 * 86400e3 && l.exported.every((e) => fs.existsSync(path.join(this.dir(), e.name)))) {
        j.exported = l.exported; j.say(`Reprise du dernier export (${l.exported.map((e) => e.name).join(', ')}).`); return; } } catch (_) {}
    j.say('Pas d’export récent : les QSO sont d’abord exportés.'); await this.lotw_export(j, o || {});
  }
  async lotw_sign(j, o) {
    const c = this.conf().lotw, tq = tqslPath(c);
    await this.lotwLast(j, o);
    if (!j.exported || !j.exported.length) { j.say('Signer les QSOs : rien à signer.'); return; }
    // TQSL absent du serveur mais « Signer et envoyer avec TQSL de mon PC » coché : le programme de synchronisation du PC s'en charge (pas sur la version PC : TQSL est sur ce PC)
    if (!exists(tq) && process.platform === 'win32') throw new Error(`TQSL introuvable sur ce PC (${tq}) : installez TQSL ou indiquez son chemin dans l’onglet Configuration (TQSL), puis relancez.`);
    if (!exists(tq) && c.pcSign) { j.pc = true;
      j.say(`Signer les QSOs : rien à faire ici — le programme « Synchroniser avec Swisslog (PC) » les signe et les envoie avec TQSL de votre PC au prochain passage${c.from ? ` (QSO à partir du ${c.from.split('-').reverse().join('/')})` : ' (choisissez « Envoyer les QSO à partir du » dans la Configuration)'} ; le fichier .adi n’est pas nécessaire.`);
      j.say('Si ce programme ne tourne pas sur votre PC : faites plutôt cet envoi dans SWISSLOG Web sur le PC (Outils › Synchronisation LOTW, avec TQSL du PC) ; les QSO y sont marqués « LOTW envoyé », puis la synchronisation reporte ce statut ici.'); return; }
    if (!exists(tq)) { j.say(`Signer les QSOs : TQSL n’est pas installé sur le serveur (${tq}). Téléchargez le fichier .adi (onglet Fichiers), signez-le et envoyez-le avec TQSL sur votre PC, puis cliquez sur « Statut d’actualisation ».`); j.manual = true; return; }
    j.tqsl = true; j.say('Signer les QSOs : signature et envoi avec TQSL à l’étape suivante.');
  }
  async lotw_upload(j, o) {
    const c = this.conf().lotw, tq = tqslPath(c);
    if (!j.exported || !j.exported.length) { await this.lotwLast(j, o); if (j.exported && j.exported.length && !j.pc && exists(tq)) j.tqsl = true; }
    if (!j.exported || !j.exported.length) { j.say('Téléchargement vers LOTW : rien à envoyer.'); return; }
    if (!j.tqsl) { j.say(j.pc ? 'Téléchargement vers LOTW : par le programme du PC (TQSL), qui marque ensuite les QSO « LOTW envoyé » ; résultat dans son journal et dans la Configuration LoTW (« Dernier envoi par le PC »).' : 'Téléchargement vers LOTW : à faire avec TQSL sur votre PC (fichiers de l’onglet Fichiers).'); return; }
    // Linux sans écran (VPS) : TQSL (wxWidgets / GTK) a besoin d'un écran, même en mode lot → écran virtuel xvfb-run
    let run = tq, pre = [];
    if (process.platform !== 'win32' && !process.env.DISPLAY) { const xv = ['/usr/bin/xvfb-run', '/usr/local/bin/xvfb-run'].find((f) => exists(f));
      if (!xv) throw new Error('TQSL a besoin d’un écran : sur le VPS, installez l’écran virtuel avec « sudo apt install -y xvfb », puis relancez.'); run = xv; pre = ['-a', tq]; }
    // lieux de station connus de TQSL (fichier station_data de son dossier) : nom exact (majuscules / minuscules), message clair s'il manque
    const env = this.tqslEnv(), sdFile = env.TQSLDIR ? path.join(env.TQSLDIR, 'station_data') : null; let known = null;
    if (process.env.SWL_TENANT && env.TQSLDIR && !fs.existsSync(env.TQSLDIR)) throw new Error('TQSL : votre dossier TrustedQSL n’est pas encore sur le log en ligne — Outils › Synchronisation LOTW › Configuration › « 📤 Envoyer mon dossier TrustedQSL » (ou cochez « Signer et envoyer à LoTW avec TQSL de mon PC »).');
    if (sdFile) { try { known = [...fs.readFileSync(sdFile, 'utf8').matchAll(/<StationData\s+name="([^"]*)"/gi)].map((m) => m[1]); j.say(`TQSL : dossier ${env.TQSLDIR} — lieux de station : ${known.join(', ') || 'aucun'}.`); }
      catch (_) { j.say(`TQSL : fichier ${sdFile} introuvable ou illisible — copiez station_data du dossier TrustedQSL du PC dans ${env.TQSLDIR}.`); } }
    else if (process.platform !== 'win32') j.say(`TQSL : pas de dossier ${path.join(path.dirname(this.dir()), 'tqsl')} — TQSL utilise ~/.tqsl du service.`);
    else j.say('TQSL : aucun dossier TrustedQSL avec des lieux de station trouvé dans C:\\Users\\…\\AppData\\Roaming — ouvrez TQSL sur ce PC et créez le lieu de station (Station Location), puis relancez.');
    for (const e of j.exported) {
      let loc = e.station || c.station || '';
      if (loc && known && !known.includes(loc)) { const k = known.find((n) => n.toLowerCase() === loc.toLowerCase()); if (k) loc = k; else j.say(`Attention : le lieu « ${loc} » n’est pas dans le station_data de TQSL (${known.join(', ') || 'aucun lieu'}) — écrivez-le exactement comme dans TQSL.`); }
      j.say(`Téléchargement vers LOTW : ${e.name} (lieu de station ${loc || 'par défaut'})…`);
      if (!loc) j.say('Attention : aucun lieu de station — indiquez-le dans Configuration › Lieux de station LoTW (ex. OP0P_HOMEQTH), sinon TQSL ne sait pas quel certificat utiliser.');
      const args = ['-x', '-d', '-q', '-u', '-a', 'compliant', ...(loc ? ['-l', loc] : []), ...(c.tqslPass ? ['-p', c.tqslPass] : []), path.join(this.dir(), e.name)];
      const code = await new Promise((ok) => { j.child = execFile(run, [...pre, ...args], { timeout: 600000, encoding: process.platform === 'win32' ? 'latin1' : 'utf8', env: { ...process.env, QT_QPA_PLATFORM: 'offscreen', ...this.tqslEnv() } }, (err, so, se) => { j.child = null; if (so) j.say(String(so).trim().slice(0, 500)); if (se) j.say(String(se).trim().slice(0, 500)); ok(err ? (err.code ?? 1) : 0); }); });
      // TQSL : 0 = envoyé ; 9 = une partie déjà envoyée avant ; 8 = TOUS déjà envoyés avant (« Previously Signed QSO ») — rien à refaire, pas une erreur
      if (code === 0 || code === 9 || code === 8) { e.sent = true; j.say(code === 8 ? 'TQSL : tous ces QSO avaient déjà été signés et envoyés à LoTW (rien de nouveau à envoyer).' : code === 9 ? 'TQSL : certains QSO étaient déjà envoyés (ignorés).' : 'TQSL : envoi réussi.'); }
      else j.errors.push({ msg: `TQSL a échoué (code ${code}) pour ${e.name}` });
    }
    try { fs.writeFileSync(path.join(this.dir(), 'lotw-dernier-export.json'), JSON.stringify({ at: new Date().toISOString(), user: String(c.user || '').toLowerCase(), exported: j.exported })); } catch (_) {}
  }
  async lotw_status(j, o) {
    // étape lancée seule après un envoi réussi (fichier marqué « sent » dans le dernier export)
    if (!j.exported || !j.exported.length) { try { const l = JSON.parse(fs.readFileSync(path.join(this.dir(), 'lotw-dernier-export.json'), 'utf8')); if (l && l.user === String(this.conf().lotw.user || '').toLowerCase()) j.exported = l.exported || []; } catch (_) {} }
    const ex = (j.exported || []).filter((e) => e.sent || o.forceStatus); if (!ex.length) { j.say(j.pc ? 'Statut d’actualisation : fait par le programme du PC après l’envoi.' : 'Statut d’actualisation : aucun QSO envoyé à marquer.'); return; }
    const today = new Date().toISOString().slice(0, 10), get = this.db.prepare('SELECT extra FROM qso WHERE id=?'), up = this.db.prepare("UPDATE qso SET lotw_sent = 'Y', lotw_status = CASE WHEN lotw_rcvd = 'Y' THEN 'Confirmed' ELSE 'Uploaded' END, extra = ? WHERE id = ?");
    let n = 0; this.db.exec('BEGIN');
    try { for (const e of ex) for (const id of e.ids) { const x = xparse((get.get(id) || {}).extra); x.lotw_qslsdate = today; up.run(JSON.stringify(x), id); n++; } this.db.exec('COMMIT'); }
    catch (er) { this.db.exec('ROLLBACK'); throw er; }
    j.say(`Statut d’actualisation : ${n} QSO marqué(s) « LOTW envoyé » (Uploaded).`);
  }
  // marquer « envoyé » après un envoi fait avec TQSL sur le PC (fichier de l'onglet Fichiers)
  markFile(name) {
    const f = path.join(this.dir(), path.basename(name)); if (!fs.existsSync(f)) throw new Error('fichier introuvable');
    const recs = this.parseAdif(fs.readFileSync(f, 'utf8')), find = matcher(this.db), today = new Date().toISOString().slice(0, 10);
    const up = this.db.prepare("UPDATE qso SET lotw_sent = 'Y', lotw_status = CASE WHEN lotw_rcvd = 'Y' THEN 'Confirmed' ELSE 'Uploaded' END, extra = ? WHERE id = ?"); let n = 0;
    this.db.exec('BEGIN'); try { for (const r of recs) { const q = find(r, this.bandOf); if (!q) continue; const x = xparse(q.extra); x.lotw_qslsdate = today; up.run(JSON.stringify(x), q.id); n++; } this.db.exec('COMMIT'); } catch (e) { this.db.exec('ROLLBACK'); throw e; }
    return n;
  }

  // ---------------------------------------------------------------- eQSL
  async eqsl_get(j, o) {
    const c = this.conf().eqsl; if (!c.user || !c.password) throw new Error('Configuration eQSL : utilisateur / mot de passe manquants (Options › Carnets de trafic en ligne › eQSL)');
    const q = { UserName: c.user, Password: c.password }; if (c.nick) q.QTHNickname = c.nick; if (o.confirmed) q.ConfirmedOnly = '1';
    if (o.sinceLast && c.lastsync) q.RcvdSince = c.lastsync.replace(/[-: T]/g, '').slice(0, 12);
    if (!o.sinceLast) { if (o.from) q.LimitDateLo = isoD(o.from).replace(/-/g, '/').replace(/^(\d{4})\/(\d\d)\/(\d\d)$/, '$2/$3/$1'); if (o.to) q.LimitDateHi = isoD(o.to).replace(/^(\d{4})-(\d\d)-(\d\d)$/, '$2/$3/$1'); }
    j.say('Obtenir les QSLs eQSL : demande à eQSL.cc…');
    const r = await fetch('https://www.eqsl.cc/qslcard/DownloadInBox.cfm?' + new URLSearchParams(q), { signal: j.sig(300000) }); const t = await r.text();
    const m = t.match(/href="([^"]+\.adi)"/i); if (!m) { const e = eqslText(t); if (/no records|0 records|no log entries|you have no/i.test(e)) { j.say('Aucune nouvelle eQSL.'); j.eqslNone = true; return; } throw new Error('eQSL : ' + e + eqslHint(e)); }
    j.eqslUrl = new URL(m[1], 'https://www.eqsl.cc/qslcard/').href; j.say('Fichier prêt sur eQSL.cc.');
  }
  async eqsl_wait(j) {
    if (j.eqslNone || !j.eqslUrl) return; j.say('Attendez la fin du téléchargement…');
    let t = ''; for (let a = 0; a < 6; a++) { const r = await fetch(j.eqslUrl, { signal: j.sig(300000) }); t = await r.text(); if (/<eoh>/i.test(t)) break; await new Promise((ok) => setTimeout(ok, 5000)); }
    if (!/<eoh>/i.test(t)) throw new Error('eQSL : fichier ADIF non reçu');
    fs.writeFileSync(path.join(this.dir(), 'eqsl-inbox.adi'), t); j.files.push('eqsl-inbox.adi'); j.say(`${(t.match(/<eor>/gi) || []).length} eQSL reçue(s).`);
  }
  async eqsl_upload(j, o) {
    const c = this.conf().eqsl; const w = ["IFNULL(eqsl_sent, '') <> 'Y'"], a = {}; if (o.from && !o.sinceLast) { w.push('qso_date >= :f'); a.f = isoD(o.from); } if (o.to && !o.sinceLast) { w.push('qso_date <= :t'); a.t = isoD(o.to); }
    const rows = this.db.prepare(`SELECT * FROM qso WHERE ${w.join(' AND ')} ORDER BY qso_date, time_on`).all(a);
    if (!rows.length) { j.say('Téléchargement vers eQSL : aucun nouveau QSO à envoyer.'); return; }
    j.say(`Téléchargement vers eQSL : ${rows.length} QSO…`); const today = new Date().toISOString().slice(0, 10), get = this.db.prepare('SELECT extra FROM qso WHERE id=?'), up = this.db.prepare("UPDATE qso SET eqsl_sent = 'Y', eqsl_status = CASE WHEN eqsl_rcvd = 'Y' THEN 'Confirmed' ELSE 'Uploaded' END, extra = ? WHERE id = ?");
    for (let i = 0; i < rows.length && !j.stop; i += 100) {
      const part = rows.slice(i, i + 100), body = `ON6DP-Log-web <ADIF_VER:5>3.1.0 <EOH>\n` + part.map((q) => { let r = this.rowToAdif(q); if (c.nick) r = r.replace(/<EOR>/i, `<APP_EQSL_QTH_NICKNAME:${c.nick.length}>${c.nick} <EOR>`); return r; }).join('\n');
      const r = await fetch('https://www.eqsl.cc/qslcard/ImportADIF.cfm', { method: 'POST', body: new URLSearchParams({ EQSL_USER: c.user, EQSL_PSWD: c.password, ADIFData: body }), signal: j.sig(300000) });
      const html = await r.text(), t = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '), res = t.match(/Result:\s*(\d+)\s+out of\s+(\d+)/i);
      if (!res) { const e = eqslText(html); j.errors.push({ msg: 'eQSL : ' + e }); j.say('Erreur eQSL : ' + e + eqslHint(e)); break; }
      (t.match(/Warning:[^.]*\./gi) || []).slice(0, 20).forEach((wn) => j.errors.push({ msg: wn }));
      this.db.exec('BEGIN'); try { for (const q of part) { const x = xparse((get.get(q.id) || {}).extra); x.eqsl_qslsdate = today; up.run(JSON.stringify(x), q.id); } this.db.exec('COMMIT'); } catch (e) { this.db.exec('ROLLBACK'); throw e; }
      j.pct = Math.round(((i + part.length) / rows.length) * 100); j.say(`eQSL : ${res[1]} sur ${res[2]} ajouté(s).`);
    }
  }
  async eqsl_import(j) {
    const f = path.join(this.dir(), 'eqsl-inbox.adi'); if (j.eqslNone || !fs.existsSync(f)) { j.say('Importer les QSLs eQSL : rien à importer.'); return; }
    const recs = this.parseAdif(fs.readFileSync(f, 'utf8')), find = matcher(this.db), up = this.db.prepare("UPDATE qso SET eqsl_rcvd = 'Y', eqsl_status = 'Confirmed', extra = ? WHERE id = ?"); let ok = 0;
    this.db.exec('BEGIN');
    try { for (const r of recs) { const q = find(r, this.bandOf); if (!q) { j.errors.push({ call: r.call, date: isoD(r.qso_date), time: r.time_on, band: r.band, mode: r.mode, msg: 'QSO introuvable dans le carnet' }); continue; }
      if (q.eqsl_rcvd === 'Y') { j.qsl.push({ id: q.id, call: String(r.call).toUpperCase(), date: isoD(r.qso_date), band: r.band, mode: q.mode || r.submode || r.mode, qsl: isoD(r.qslrdate || r.rcvd_date) || xparse(q.extra).eqsl_qslrdate || '', old: true }); continue; } const x = xparse(q.extra); x.eqsl_qslrdate = isoD(r.qslrdate || r.rcvd_date) || new Date().toISOString().slice(0, 10); if (r.eqsl_ag) x.eqsl_ag = r.eqsl_ag;
      up.run(JSON.stringify(x), q.id); ok++; j.qsl.push({ id: q.id, call: String(r.call).toUpperCase(), date: isoD(r.qso_date), band: r.band, mode: q.mode || r.submode || r.mode, qsl: x.eqsl_qslrdate }); } this.db.exec('COMMIT'); }
    catch (e) { this.db.exec('ROLLBACK'); throw e; }
    try { this.pcQueue(j.qsl.filter((x) => !x.old).map((x) => x.id), 'eqsl'); } catch (_) {}
    j.say(`Importer les QSLs eQSL : ${ok} nouvelle(s) eQSL, ${j.errors.length} introuvable(s).`);
  }
  async eqsl_end(j) { const c = this.conf(); c.eqsl.lastsync = new Date().toISOString().slice(0, 19).replace('T', ' '); this.saveConf(c); j.say('Terminé. Dernière synchronisation : ' + c.eqsl.lastsync + ' UTC.'); }
}
module.exports = { QslSync };
