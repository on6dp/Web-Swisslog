// ON6DP Log v0.2 — interface (ergonomie inspirée de Swisslog)
'use strict';
// traduction sûre (des fonctions ont une variable locale nommée t)
const TR_ = (s) => (typeof t === 'function' ? t(s) : s);
const $ = (s, r = document) => r.querySelector(s);
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== null && v !== undefined && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.append(k.nodeType ? k : document.createTextNode(k));
  return e;
};
const api = async (url, opt = {}) => {
  const r = await fetch(url, opt);
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && j.login) { location.reload(); throw new Error('Connexion requise'); }
  if (!r.ok) throw Object.assign(new Error(j.error || r.statusText), { data: j });
  return j;
};
const jpost = (url, body, method = 'POST') => api(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const store = {
  get(k, d) { try { const v = localStorage.getItem('on6dplog.' + k); return v ? JSON.parse(v) : d; } catch (_) { return d; } },
  set(k, v) { try { localStorage.setItem('on6dplog.' + k, JSON.stringify(v)); } catch (_) {} },
};
const PREFS_DEFAULT = { smeter: true, autoFit: true, quickStats: true, autoRefresh: true, saveOnQuit: true, fcc: true, network: false, statsActive: false, zero: false,
  font: 'Inter, "Segoe UI", system-ui, sans-serif', fontSize: 13, deskBg: '#f3f5f8' };
const prefs = { ...PREFS_DEFAULT, ...store.get('prefs', {}) };
const pref = (k) => prefs[k];
const setPref = (k, v) => { prefs[k] = v; store.set('prefs', prefs); applyPrefs(); };
const togglePref = (k) => setPref(k, !prefs[k]);
function applyPrefs() {
  const r = document.documentElement.style;
  r.setProperty('--font', prefs.font); r.setProperty('--fs', prefs.fontSize + 'px'); r.setProperty('--deskbg', prefs.deskBg);
  r.setProperty('--fw', prefs.fontWeight || 600); r.setProperty('--fst', prefs.fontItalic ? 'italic' : 'normal'); r.setProperty('--fcol', prefs.fontColor || '#111827'); r.setProperty('--fdeco', [prefs.fontUnder && 'underline', prefs.fontStrike && 'line-through'].filter(Boolean).join(' ') || 'none');
  r.setProperty('--wtbg', prefs.winTitle || '#1d4ed8'); r.setProperty('--wtfg', contrastOn(prefs.winTitle || '#1d4ed8'));
  document.body.classList.toggle('zero', !!prefs.zero);
  document.body.classList.toggle('fixedcols', !prefs.autoFit);
  document.body.classList.toggle('nosmeter', !prefs.smeter);
}
// Outils › Simulation Date / Heure : Temps réel, Manuel (date/heure fixes) ou Automatique (départ + « Pas » toutes les « Intervalle »)
let SIM = null; try { SIM = JSON.parse(sessionStorage.getItem('on6dplog.sim') || 'null'); } catch (_) {}
const hms = (t) => { const p = String(t || '0').split(':').map((x) => +x || 0); while (p.length < 3) p.unshift(0); return (p[0] * 3600 + p[1] * 60 + p[2]) * 1000; };
const simDate = () => { if (!SIM || SIM.mode === 'real') return new Date(); const base = Date.parse(`${SIM.date}T00:00:00Z`) + hms(SIM.start); if (SIM.mode === 'manual') return new Date(base);
  const iv = Math.max(1000, hms(SIM.interval)), n = Math.floor((Date.now() - SIM.t0) / iv); return new Date(base + n * hms(SIM.step)); };
const utcNow = () => simDate().toISOString();
const fmtDate = (d) => (d && d.length === 10 ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : d || '');
const toIsoDate = (d) => { const m = (d || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/); return m ? `${m[3]}-${m[2]}-${m[1]}` : d; };
// heure ADIF « 200600 » ou « 2006 » → « 20:06:00 »
const hhmmss = (t) => { const d = String(t || '').replace(/\D/g, ''); return d.length >= 4 ? `${d.slice(0, 2)}:${d.slice(2, 4)}:${(d.slice(4, 6) || '00').padEnd(2, '0')}` : String(t || ''); };
// 👁 d'un champ secret : montre / cache ce qui est tapé. Champ vide avec une valeur enregistrée (src = { svc, field }) : la valeur enregistrée
// est relue sur le serveur, après le mot de passe de connexion à SWISSLOG Web (elle n'est jamais envoyée au navigateur sans lui)
function eyeToggle(i, b, src) {
  const show = i.type === 'password';
  if (show && !i.value && src && /enregistr/.test(i.placeholder || '')) return revealSaved(i, b, src);
  i.type = show ? 'text' : 'password'; if (b) b.classList.toggle('on', show);
  if (show && !i.value && /enregistr/.test(i.placeholder || '')) { i.dataset.ph = i.placeholder; i.placeholder = TR_('Caché (sécurité) : retapez-le'); i.focus(); }
  else if (!show && i.dataset.ph) { i.placeholder = i.dataset.ph; delete i.dataset.ph; }
}
async function revealSaved(i, b, src, pw) {
  let r;
  try { r = await jpost('/api/secret/reveal', { ...src, password: pw || '' }); }
  catch (e) { const d = e.data || {}; if (d.need !== 'password') return alertWin(e.message);
    const id = 'revealpw'; if (wins.has(id)) closeWin(id);
    const inp = el('input', { type: 'password', autocomplete: 'current-password', 'aria-label': 'Mot de passe de connexion à SWISSLOG Web', style: 'width:220px' }), err = el('div', { class: 'hint', style: 'color:#b91c1c;min-height:16px' }, pw ? TR_(d.error || '') : '');
    const go = () => { const v = inp.value; if (!v) return inp.focus(); closeWin(id); revealSaved(i, b, src, v); };
    inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') go(); });
    makeWin(id, TR_('Afficher le mot de passe enregistré'), el('div', { class: 'cbedit' },
      el('p', {}, TR_('Pour afficher un mot de passe ou une clé enregistré(e), confirmez avec votre mot de passe de connexion à SWISSLOG Web.')),
      el('label', { class: 'agl' }, el('span', {}, TR_('Mot de passe :')), inp), err,
      el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: go }, '✔ OK'), el('button', { onclick: () => closeWin(id) }, '✖ ' + TR_('Annuler')))), { w: 440, x: 380, y: 180 });
    setTimeout(() => inp.focus(), 50); return; }
  if (r.empty) return alertWin(TR_('Rien n’est enregistré pour ce champ.'));
  i.value = r.value; i.type = 'text'; if (b) b.classList.add('on'); i.dataset.revealed = '1';
}
const fmtFreq = (k) => (k ? (k >= 2400000 ? Math.round(k) : Math.round(k * 1000) / 1000).toString() : ''); // QO-100 (≥ 2 400 000 kHz) : sans décimales
const lcdFreq = (k) => (k ? (+k).toLocaleString('fr-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : ''); // afficheur : 10 102,61
const fmtSize = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' Mo' : Math.ceil(n / 1024) + ' Ko');
let BANDS = [['160m',1800,2000],['80m',3500,4000],['60m',5060,5450],['40m',7000,7300],['30m',10100,10150],['20m',14000,14350],
  ['17m',18068,18168],['15m',21000,21450],['12m',24890,24990],['10m',28000,29700],['6m',50000,54000],['4m',70000,71000],
  ['2m',144000,148000],['70cm',420000,450000],['23cm',1240000,1300000],['13cm',2300000,2450000],['3cm',10000000,10500000]];
const bandOf = (k) => (BANDS.find(([, lo, hi]) => k >= lo && k <= hi) || [''])[0];
let MODES = ['FT8','FT4','FT2','SSB','CW','RTTY','PSK31','JT65','JTTY','FM','AM','SSTV','DIGITALVOICE','JS8','OLIVIA','PACKET'];
let CONFIG = null;
const rstDef = (mode, i) => { const m = CONFIG && CONFIG.modes.find((x) => x[0] === mode); return m && m[i] ? m[i] : (mode || '').startsWith('FT') ? '-10' : (CONFIG && CONFIG.addopts && CONFIG.addopts[i === 1 ? 'rstS' : 'rstR']) || (mode === 'CW' || mode === 'RTTY' ? '599' : '59'); };
async function loadConfig() {
  try { CONFIG = await api('/api/config'); BANDS = CONFIG.bands; MODES = CONFIG.modes.map((m) => m[0]); } catch (_) {}
}

// ---------------------------------------------------------------- état
const S = {
  info: {}, rows: [], total: 0, page: 0, pageSize: store.get('pageSize', 200),
  selIds: new Set(), selCol: null, sort: store.get('sort', 'id'), dir: store.get('dir', 'desc'), filters: {}, source: { label: 'Carnet de trafic' },
  selId: null, group: null, lastGeo: null, lastField: null,
};
const yn = (v) => (v === 'Y' ? '☑' : '☐');
// champ du JSON « extra » d'un QSO (lu une fois par ligne)
const xf = (q, k) => { if (q._x === undefined) { try { q._x = JSON.parse(q.extra || '{}') || {}; } catch (_) { q._x = {}; } } return q._x[k]; };
// cases Club Log du carnet (dans « extra », comme les champs ADIF CLUBLOG_QSO_UPLOAD_STATUS / _DATE) : [champ, champ date, libellé]
const XFLAG = { clublog_sent: ['clublog_qso_upload_status', 'clublog_qso_upload_date', 'Club Log envoyé'], clublog_rcvd: ['clublog_qsl_rcvd', 'clublog_qslrdate', 'Club Log reçu'],
  qrzcom_sent: ['qrzcom_qso_upload_status', 'qrzcom_qso_upload_date', 'QRZ Logbook envoyé'], hamlogon_sent: ['hamlogonline_qso_upload_status', 'hamlogonline_qso_upload_date', 'HAMLOG.ONLINE envoyé'],
  hamlogeu_sent: ['hamlogeu_qso_upload_status', 'hamlogeu_qso_upload_date', 'HAMLOG.EU envoyé'], hamqth_sent: ['hamqth_qso_upload_status', 'hamqth_qso_upload_date', 'HamQTH envoyé'],
  hrdlog_sent: ['hrdlog_qso_upload_status', 'hrdlog_qso_upload_date', 'HRDLOG envoyé'] };
// infobulle d'une case « envoyé » : date d'envoi
const xsentTip = (q, k) => { const d = xf(q, XFLAG[k][1]); return d ? `${XFLAG[k][2]} le ${String(d).replace(/^(\d{4})-?(\d{2})-?(\d{2}).*/, '$3/$2/$1')}` : ''; };
const COLS = [
  ['id', 'N° record interne', (q) => q.id, 'r'],
  ['qso_date', 'Date', (q) => fmtDate(q.qso_date)],
  ['time_on', 'Heure', (q) => (q.time_on || '').slice(0, 5)],
  ['call', 'Indicatif', (q) => q.call, 'call'],
  ['band', 'Bande', (q) => q.band],
  ['freq', 'Frequ', (q) => fmtFreq(q.freq)],
  ['mode', 'Mode', (q) => q.mode],
  ['rst_sent', 'RST envoyé', (q) => q.rst_sent],
  ['rst_rcvd', 'RST reçu', (q) => q.rst_rcvd],
  ['name', 'Opérateur', (q) => q.name, 't'],
  ['qth', 'QTH', (q) => q.qth, 't'],
  ['qsl_sent', 'QSL-S', (q) => yn(q.qsl_sent), 'c'],
  ['qsl_rcvd', 'QSL-R', (q) => yn(q.qsl_rcvd), 'c'],
  ['lotw_sent', 'LOTW_TX', (q) => yn(q.lotw_sent), 'c'],
  ['lotw_rcvd', 'LOTW_RX', (q) => yn(q.lotw_rcvd), 'c'],
  ['lotw_status', 'LOTW_Statut', (q) => q.lotw_status, 't'],
  ['clublog_sent', 'CLUBLOG_TX', (q) => yn(xf(q, 'clublog_qso_upload_status')), 'c'],
  ['clublog_rcvd', 'CLUBLOG_RX', (q) => yn(xf(q, 'clublog_qsl_rcvd')), 'c'],
  ['eqsl_sent', 'eQSL_TX', (q) => yn(q.eqsl_sent), 'c'],
  ['eqsl_rcvd', 'eQSL_RX', (q) => yn(q.eqsl_rcvd), 'c'],
  ['eqsl_status', 'eQSL-Statut', (q) => q.eqsl_status, 't'],
  ['cont', 'Continent', (q) => q.cont],
  ['qsl_via', 'QSL Manager', (q) => q.qsl_via, 't'],
  ['gridsquare', 'QTH-Locator', (q) => q.gridsquare],
  ['country', 'Pays', (q) => q.country, 't'],
  ['cqz', 'WAZ', (q) => q.cqz],
  ['ituz', 'ITU', (q) => q.ituz],
  ['iota', 'IOTA', (q) => q.iota],
  ['prop_mode', 'Mode prop.', (q) => q.prop_mode],
  ['sat_name', 'Nom satel.', (q) => q.sat_name],
  ['time_off', 'Fin', (q) => (q.time_off || '').slice(0, 5)],
  ['comment', 'Commentaire', (q) => q.comment, 't'],
  ['station_callsign', 'Station', (q) => q.station_callsign],
  // envois aux carnets en ligne (Fenêtre › Colonnes… pour les afficher) : case cochée = envoyé, date dans l'infobulle
  ['qrzcom_sent', 'QRZ_TX', (q) => yn(xf(q, 'qrzcom_qso_upload_status')), 'c'],
  ['hamlogon_sent', 'HAMLOG.ONLINE_TX', (q) => yn(xf(q, 'hamlogonline_qso_upload_status')), 'c'],
  ['hamlogeu_sent', 'HAMLOG.EU_TX', (q) => yn(xf(q, 'hamlogeu_qso_upload_status')), 'c'],
  ['hamqth_sent', 'HAMQTH_TX', (q) => yn(xf(q, 'hamqth_qso_upload_status')), 'c'],
  ['hrdlog_sent', 'HRDLOG_TX', (q) => yn(xf(q, 'hrdlog_qso_upload_status')), 'c'],
];
const DEFAULT_VISIBLE = COLS.slice(0, 24).map((c) => c[0]);
let visible = store.get('cols', DEFAULT_VISIBLE).filter((k) => COLS.some((c) => c[0] === k));
// v1.83 : colonnes CLUBLOG_TX / CLUBLOG_RX ajoutées une fois, à droite de LOTW_Statut
if (!store.get('colsClublog', false)) { if (!visible.includes('clublog_sent')) { const i = visible.indexOf('lotw_status'); visible.splice(i >= 0 ? i + 1 : visible.length, 0, 'clublog_sent', 'clublog_rcvd'); store.set('cols', visible); } store.set('colsClublog', true); }
const shownCols = () => (S.view ? S.view.cols : visible.map((k) => COLS.find((c) => c[0] === k)));
const FILTERABLE = new Set(['qso_date', 'call', 'band', 'mode', 'cont', 'gridsquare', 'country', 'name', 'qth', 'station_callsign',
  'qsl_sent', 'qsl_rcvd', 'lotw_sent', 'lotw_rcvd', 'eqsl_sent', 'eqsl_rcvd']);
const currentFilters = () => ({ ...(S.view && S.view.qf.length ? { qf: JSON.stringify(S.view.qf) } : {}), ...(S.view && S.view.grp !== null && !S.source.grp ? { grp: S.view.grp } : {}), ...S.filters, ...(S.source.from ? { from: S.source.from } : {}), ...(S.source.to ? { to: S.source.to } : {}), ...(S.source.grp ? { grp: S.source.grp } : {}) });

// ---------------------------------------------------------------- menus (mêmes libellés et même ordre que Swisslog 5)
// élément : [libellé, action|null, options]  options : { k: raccourci, sub: [...], chk: 'pref', hdr: true }
const SEP = '-';
const NA = null; // pas encore disponible : affiché grisé
const sel1 = () => (S.selIds && S.selIds.size ? { ids: [...S.selIds] } : S.selId ? { ids: [S.selId] } : null);
const MENUS = () => ({
  'Fichier': [
    ['Ouvre la base de données du Carnet de trafic', () => winDbs()],
    ['Sauvegarde...', () => winBackup()],
    ['Restaure...', () => winRestore()],
    ['Crée une nouvelle base de données carnet de trafic', () => winCreate()],
    ['Compresse la base de données', () => doCompact()], SEP,
    ["Importation QSO's ...", null, { sub: [['BD SWISSLOG', () => winSwl()], ['Fichier ADIF', () => winFileImport('ADIF')],
      ['Fichier Cabrillo', () => pickFile('.log,.cbr,.txt', 'Cabrillo')], ['Fichier CSV', () => pickFile('.csv,.txt', 'CSV')],
      ['Importe fichiers Access/DBase/Paradox', () => pickFile('.mdb,.MDB,.dbf,.DBF,.db,.DB', 'Access/DBase/Paradox')], ['Importe fichiers Texte', () => pickFile('.txt,.csv,.tsv,.prn', 'Texte')]] }],
    ['Importe / Exporte...Statistiques', null, { sub: [['Importe des statistiques...', () => winStatImport()], ['Exporte des statistiques...', () => winStatExport()]] }], SEP,
    ['Synchroniser avec Swisslog (PC)…', () => winPcSync()], ['Synchroniser avec Ultimate Remote…', () => winLink()], ['Synchroniser avec un SWISSLOG Web en ligne…', () => winMirror()], ['Programmes externes (API)…', () => winExtApi()], SEP,
    ['Prévisualise...', () => winReports()],
    ["Configuration de l'imprimante...", () => printTable()],
    ['Aperçu', () => winReports({ show: true })], SEP,
    ['Ferme', () => closeActive()], SEP,
    ['Quitte', () => quit()],
  ],
  'Edite': [
    ['Ajoute / Edite les Bandes', () => winBands()],
    ['Modifier le plan de bande', () => winBandplan()],
    ['Ajoute / Edite les Modes', () => winModes()],
    ['Table des pays', () => winSwlCtry()],
    ['Définit les Statistiques', () => winStatDef()],
    ['Editer les règles de tri', () => winSortRules()],
    ['Editition QSL Pse/Tnx', () => winQslText()], SEP,
    ['Coupe', () => clip('cut'), { k: 'Ctrl+X' }],
    ['Copie', () => clip('copy'), { k: 'Ctrl+C' }],
    ['Insère', () => clip('paste'), { k: 'Ctrl+V' }],
  ],
  'Fonctions': [
    ["Source des QSO's...", null, { sub: [
      ['Carnet de trafic', () => setSource({ label: 'Carnet de trafic' })],
      ['Groupe ...', () => winGroups('select')]] }],
    ["Créer un groupe de QSO's...", () => winGroups('create')],
    ['Exporte les données...', () => winExport()], SEP,
    ['Modifier les critères de recherche / sélection des champs', () => (S.view ? winWizard(S.view.path) : winFields())],
    ['Rafraîchit la liste', () => load()],
    ['Charge de nouvelles définitions', () => winOpenQuery()], SEP,
    ['Imprime le rapport', null, { sub: [['Imprime les QSOs sélectionnés', () => winReports({ show: true, src: 'win' }), { k: 'Ctrl+Q' }], ['Imprime tous les QSOs', () => winReports({ show: true, src: 'all' }), { k: 'Ctrl+P' }]] }],
    ['Imprime le tableau', () => printTable()], SEP,
    ['Edite', null, { sub: [['Edite le QSO sélectionné', () => editSel()], ["Modifie les QSO's sélectionnés", () => batchEdit(false)], ['Modifier tous les QSOs', () => batchEdit(true)]] }],
    ['Supprime', null, { sub: [['Supprime les QSOs sélectionnés', () => delSel(), { k: 'Suppr' }], ['Supprime tous les QSOs', () => bulkDeleteShown()], SEP, ['Rechercher / supprimer les QSO en double…', () => winDupes()]] }], SEP,
    ["Place l'indicateur QSL Envoyée", null, { sub: [
      ["Place l'indicateur QSL Envoyée dans les QSOs sélectionnés", () => qslSentWin(false)],
      ['Place l\'indicateur de QSL envoyée pour tous les QSOs', () => qslSentWin(true)]] }], SEP,
    ['Rafraîchit les QSOs depuis les données de la Table des Pays et/ou de QRZ.COM', null, { sub: [
      ['Rafraîchit les QSOs sélectionnés', () => winRefresh(false)],
      ['Rafraîchit tous les QSOs', () => winRefresh(true)]] }], SEP,
    ['Appliquer automatiquement le meilleur ajustement', () => togglePref('autoFit'), { chk: 'autoFit' }],
    ['Mise à jour automatique des Statistiques rapides', () => togglePref('quickStats'), { chk: 'quickStats' }],
    ['Rafraîchit la vue automatiquement', () => togglePref('autoRefresh'), { chk: 'autoRefresh' }], SEP,
    ['Fenêtre autonome', () => detachCarnet()],
    ['Ferme', () => closeActive()],
  ],
  'Affiche': [
    ['Ajout de QSOs', () => winAdd(), { k: 'Ctrl+A' }],
    ['Tour de Table', () => winNet()], SEP,
    ['Affichage du Log (dernier)', () => showLast(), { k: 'Ctrl+L' }],
    ['Visualisation du log (sélection)', () => viewSelect(), { k: 'Alt+W' }],
    ['Rapports', () => winReports({ src: 'all' }), { k: 'Ctrl+R' }],
    ['Groupe de QSOs', () => showGroupView(), { k: 'Ctrl+G' }],
    ['Callbook', () => winCallbookLookup(), { k: 'Ctrl+B' }],
    ['QSL Manager', () => winQslMgr(), { k: 'Ctrl+M' }],
    ['Agenda / Rendez-vous / DX Alertes', () => winAgenda()], SEP,
    ['Statistique (nouveau)', () => winStatNew()],
    ['Couleur des statistiques', () => winStatColors(() => { const w = wins.get('statshow'); if (w) w.querySelector('.tabs .tab.on')?.click(); })], SEP,
    ['Statistique', () => winStatNew(true), { k: 'Ctrl+S' }],
    ['Affichage rapide des statistiques', () => quickStatsSel(), { k: 'Ctrl+U' }],
    ['Infos statistique rapide', () => winQuickInfo(), { k: 'Ctrl+Alt+V' }],
    ['Prédiction de propagation', () => winProp()],
    ['Table de relations croisées', () => winPivot(), { k: 'Ctrl+K' }],
    ['Vue du Callbook', () => winCbTable()], SEP,
    ['Messages DX-Cluster', () => winCluster(), { k: 'Ctrl+D' }],
    ['Carte de bande', () => winBandMap()],
    ['Carte de bande WSJTX / JTDX / MSHV', () => winJtMap()],
    ['Fenêtre de contrôle Telnet', () => winTelnet(), { k: 'Alt+T' }],
    ['Indicateur de direction (Azimut)', () => winCompass()],
    ['Interface Rotor', () => winRotorCtl()],
    ['Interface Transceiver', () => winTrx()],
    ['K1EL WinKeyer', () => winKeyer()],
    ['Carte du Monde', () => winWorldMap()],
    ['S-Meter', () => togglePref('smeter'), { chk: 'smeter' }],
  ],
  'Options': [
    ['Options pour la fenêtre active', NA, { hdr: true }],
    ['Langue', () => winLang()],
    ['Imprime / Affichage le 0 barré...', () => winZero()],
    ['Définir les polices de caractères pour toutes les fenêtres', () => winFontDlg('all')], SEP,
    ['Callbook CD / Bases de donnés Internet', () => winCallbookOpts()],
    ['Définitions QSL-Manager', () => winQslMgr()],
    ['Interface Rotor', null, { subFn: () => [1, 2, 3, 4].map((n) => [rotConf(n).name || `Rotor ${n}`, () => winRotor(n), { chkFn: () => !!(ROT[n] && ROT[n].port) }]) }],
    ['Interface Transceiver', null, { subFn: () => [['Afficher / connecter le transceiver', () => winTrx()], SEP, ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => [trxConfN(n).name, () => winTrxConf(n), { chkFn: () => trxActive() === n }])] }],
    ['Interface CW', null, { subFn: () => [...[['CWType', 'cwtype'], ['K1EL WinKeyer', 'winkeyer']].map(([t, k]) => [t, () => cwIface(k, t), { chkFn: () => store.get('cwIface', 'winkeyer') === k }]), SEP,
      ...[['CWGet', 'cwget'], ['CW Skimmer', 'cwskimmer'], ['MRP40', 'mrp40'], ['SDC Skimmer', 'sdc'], ['Aucun', 'none']].map(([t, k]) => [t, () => cwIface(k, t), { chkFn: () => store.get('cwIface', 'winkeyer') === k }])] }],
    ['Interface Modes Numériques', null, { subFn: () => { const it = ([t, k]) => [t, () => digIface(k, t), { chkFn: () => store.get('digIface', 'fldigi') === k }];
      return [...[['HamScope', 'hamscope'], ['MixW', 'mixw'], ['TrueTTY', 'truetty'], ['FLDIGI', 'fldigi'], ['MultiPSK', 'multipsk']].map(it), SEP,
        ['Digital Master 780 / N1MM', () => winN1mm()], ['JT65-HF HB9HQX Edition', () => digIface('jt65hf', 'JT65-HF HB9HQX Edition')],
        ['WSJT-X / JTDX / MSHV / JS8Call Réglages UDP', () => winJtConf()]]; } }], SEP,
    ['Activer la liaison vers DX Atlas', () => togglePref('dxatlas'), { chk: 'dxatlas' }], SEP,
    ["Rechercher l'état américain dans la base de données FCC pour les fenêtres de message DX et de cartes de bande", () => togglePref('fcc'), { chk: 'fcc' }],
    ['Recherche des activateurs LLOTA', () => togglePref('llota'), { chk: 'llota' }],
    ['Recherche des activateurs POTA', () => togglePref('pota'), { chk: 'pota' }], SEP,
    ['Carnets de trafic en ligne', () => winOnlineLogs()],
    ['Transférer les nouveaux QSO vers QSOMAP.COM', () => togglePref('qsomap'), { chk: 'qsomap' }], SEP,
    ['Sauve les propriétés des fenêtres...', () => winSaveProps()],
    ["Couleur de fond d'écran", () => winDeskBg()],
    ['Couleurs Windows', () => winWinColor()],
    ['Police de caractère pour la fenêtre active', () => winFontDlg('active')],
    ['Couleurs de la fenêtre active (fond et caractères)', () => { const t = $('.win.front:not([data-id="wincolor"])') || [...wins.values()].filter((w) => w.dataset.id !== 'wincolor').pop(); if (!t) return alertWin('Aucune fenêtre active : cliquez d’abord dans la fenêtre à colorer.'); winColorDlg(t); }],
    ['Sauve le bureau en quittant', () => togglePref('saveOnQuit'), { chk: 'saveOnQuit' }],
    ['Sauve le bureau...', () => winDesks(true)],
    ['Rappelle le bureau...', () => winDesks(false)],
    ['Statistiques actives', () => winStatActive()],
    ['Activer le réseau', () => netToggle(), { chk: 'network' }],
    ['Comptes des utilisateurs (inscriptions)', () => winAccounts(), { hideFn: () => !(S.info && S.info.accounts) }],
  ],
  'Assistance': [
    ['Imprime les Cartes QSL', () => winQslPrint()],
    ['Création Table de relations croisées', NA],
  ],
  'Outils': [
    ['Enregistre les cartes QSL', () => qslRec(!QR.on), { chkFn: () => QR.on }],
    ['Synchronisation LOTW', () => winQslSync('lotw')],
    ['Synchronisation eQSL', () => winQslSync('eqsl')], SEP,
    ['Club Log', null, { sub: [['Obtenir les confirmations Club Log (CLUBLOG_RX)', async () => { try { const r = await jpost('/api/clublog-matches', {}); jobWin('Confirmations Club Log', r.id); } catch (e) { alertWin(e.message); } }], ['Définir le DXCC à partir de Club Log', () => clublogDxccAsk()], ['Télécharger le log', () => winUploadLog('clublog')], ['Traiter le fichier ADIF OQRS', NA]] }], SEP,
    ['HAMLOG.EU', null, { sub: [['Télécharger le log', () => winUploadLog('hamlog')]] }], SEP,
    ['HAMLOG.ONLINE', null, { sub: [['Télécharger le log', () => winUploadLog('hamlogon')]] }], SEP,
    ['HAMQTH', null, { sub: [['Télécharger le log', () => winUploadLog('hamqth')]] }], SEP,
    ['HRDLOG', null, { sub: [['Télécharger le log', () => winUploadLog('hrdlog')]] }], SEP,
    ['QRZ', null, { sub: [['Télécharger le log', () => winUploadLog('qrz')]] }], SEP,
    ['Export de log vers WSJT-X/JTDX', () => winWsjtExport()], SEP,
    ['Compléter les QSO QO-100 (QRG ≥ 2 400 000 : SAT / QO-100)', () => fixQo100()], SEP,
    ['Définit les groupes de QSOs', () => winGroups('define')], SEP,
    ["Mise à jour des QSO's basés sur la statistique du call", () => winMemberUpdate()],
    ['Table Information', null, { sub: [['Création / Supprime', () => winInfCreate()], ['Export / Import / Edition', () => winInfEdit()], ['Attribue les tables d\'information', () => winInfAssign()]] }],
    ['Mettre à jour information de diplômes (internet)', null, { subFn: () => { if (!AWINFO) loadAwinfo(); const l = AWINFO || [];
      return [...l.map((x) => [`Mise à jour ${x.names.join(' / ')}`, () => awinfoRun([x.table], x.name)]), ...(l.length ? [SEP] : []),
        ['Mise à jour COMPLÈTE', () => awinfoRun(null, '')], ['Mise à jour COMPLÈTE et arrêter l\'ordinateur', NA]]; } }],
    [() => `Mise à jour de la base de données statistiques${STATV.date ? ` (Dernière version: ${new Date(STATV.date).toLocaleDateString('fr-BE', { day: 'numeric', month: 'short', year: 'numeric' })})` : ''}`, () => statUpdateOnline()],
    [() => `Mise à jour de la table des pays${CTRYV.date ? ` (Dernière version: ${new Date(CTRYV.date).toLocaleDateString('fr-BE', { day: 'numeric', month: 'short', year: 'numeric' })})` : ''}`, () => ctryUpdateOnline()], SEP,
    ['Administration des diplômes', () => winAwards()],
    ['Créer / Modifier définitions de diplôme', () => winAwardDef()],
    ['Diplômes des Châteaux', null, { sub: [['Définir DCE,DCI,DCFP,DFCF,DMHP and BCA de WCA', () => winCastle(true)], ['Définir WCA de DCE,DCI,DCFP,DFCF,DMHP et BCA', () => winCastle(false)]] }],
    ['Définir DME de DCE, DEE, DEFE, DMVE, DMVEA, DVGE et EA PUENTES', () => spainRun('dme')],
    ['Définir TPEA et Région de DME', () => spainRun('tpea')], SEP,
    ['Séquencer à nouveau les QSOs', () => warnYesNo('Vous êtes sur le point de modifier l\'ordre physique de la Table du Carnet de Trafic !\nCeci est nécessaire pour être certain que la première et la dernière fonction ainsi que la table Pivot donnent des résultats corrects.\n\nSauvegarde la base de données !! (une copie de sécurité est faite automatiquement avant)', async () => {
      const id = 'rsprog', bar = el('div', { class: 'qsbar sgbar' }, el('div')), pct = el('div', { class: 'uplpct' }, '0%'), cnt = el('div', { class: 'gmsg', style: 'text-align:center' });
      let r; try { r = await jpost('/api/resequence', {}); } catch (e) { return alertWin(e.message); }
      makeWin(id, 'Les QSOs sont à nouveau séquencés', el('div', { class: 'qsw statupd' }, cnt, el('div', { class: 'uplbar' }, bar, pct)), { w: 560, x: 320, y: 140 });
      await new Promise((done) => { const t = setInterval(async () => { const j = await api('/api/resequence').catch(() => null); if (!j) return;
        const p = j.phase === 'copie' ? Math.round((j.pct || 0) * 0.5) : j.phase === 'tri' ? 50 + Math.round((j.pct || 0) / 2) : 100;
        bar.firstChild.style.width = p + '%'; pct.textContent = p + '%'; cnt.textContent = j.phase === 'copie' ? 'Copie de sécurité…' : `${Math.round((p / 100) * r.total).toLocaleString('fr-BE')}/${r.total.toLocaleString('fr-BE')}`;
        if (j.done) { clearInterval(t); closeWin(id); if (j.error) alertWin('Erreur : ' + j.error); else infoWin(`La table du Carnet de trafic a été triée avec succès !${j.changed ? `\n${j.changed.toLocaleString('fr-BE')} QSO renumérotés (n° 1 = le plus ancien). Copie de sécurité : ${j.backup}.` : ''}`); done(); } }, 700); });
      S.page = 0; load();
    })],
    ['Mise à zéro du compteur de BD', async () => { const c = await api('/api/dbcounter'); const next = (c.seq ?? c.max) + 1;
      if (c.seq === null || c.seq <= c.max) return infoWin(`Le compteur est déjà à jour : le prochain QSO recevra le N° ${(c.max + 1).toLocaleString('fr-BE')} (plus grand N° actuel : ${c.max.toLocaleString('fr-BE')}).`);
      warnYesNo(`Le compteur de la base de données donnerait au prochain QSO le N° ${next.toLocaleString('fr-BE')}, alors que le plus grand N° existant est ${c.max.toLocaleString('fr-BE')} (des QSO récents ont été supprimés).\nRemettre le compteur à zéro pour que le prochain QSO reçoive le N° ${(c.max + 1).toLocaleString('fr-BE')} ?`,
        async () => { const r = await jpost('/api/dbcounter', {}); infoWin(`Compteur remis à zéro : le prochain QSO recevra le N° ${(r.max + 1).toLocaleString('fr-BE')}.`); }); }],
    ['Rafraîchit la connexion de la base de données', () => reconnect()],
    ['Simulation Date / Heure', () => winSimDate(), { chkFn: () => !!(SIM && SIM.mode !== 'real') }], SEP,
    ['Pour experts seulement', null, { sub: [['Ouvrir Stat BD', () => openDbFile('stat')], ['Ouvre la table des pays', () => openDbFile('ctry')], ['Exécuter le script SQL', () => winSqlScript(true)],
      ['Définir DXCC dans le Callbook', async () => { try { const r = await jpost('/api/cb-dxcc', {}); jobWin('Ajout du DXCC aux entrées du Callbook', r.id); } catch (e) { alertWin(e.message); } }],
      ['Ajouter les entrées QSL Manager', async () => { try { const r = await jpost('/api/cb-qslmgr', {}); jobWin('Ajout des entrées du callbook pour les QSL-Managers', r.id); } catch (e) { alertWin(e.message); } }]] }],
    ['Résoudre les conflits de champ de statistique', () => winStatConflicts()],
  ],
  'Fenêtre': [
    ['Cascade', () => cascade()],
    ['Mosaïque', () => tile()],
    ['Réorganise les icônes', () => arrangeIcons()],
    ['Réduit tout', () => minimizeAll()], SEP,
    ['Carnet : plein écran', () => carnetSize(null)], ['Carnet : moitié gauche', () => carnetSize({ w: 0.5, h: 1 })], ['Carnet : deux tiers à gauche', () => carnetSize({ w: 0.66, h: 1 })], SEP,
    ...windowList(),
  ],
  'Aide': [
    ['Contenu', () => winHelp()],
    ['Guide de l’utilisateur', () => window.open('/guide?lang=' + langCode(), '_blank', 'noopener')],
    [`Nouveautés dans Version ${(SWV.latest && SWV.latest.version) || SWV.base || '5.118'}`, () => winSwNews()], [`Nouveautés du log web (version ${S.info.version || ''})`, () => winNews()], SEP,
    ['Home Page SWISSLOG', () => window.open('https://swisslogforwindows.com', '_blank', 'noopener')],
    ['Forum SWISSLOG', () => window.open('https://www.swisslogforwindows.com/forum/', '_blank', 'noopener')], SEP,
    ['Information...', () => winAbout()],
  ],
});
function windowList() {
  const list = [[`1 Affichage: Carnet de trafic, [${S.info.db || ''}]`, () => { const w = $('.win.front'); if (w) w.classList.remove('front'); }, { chkFn: () => !$('.win.front') }]];
  let i = 2;
  for (const [id, w] of wins) list.push([`${i++} ${w.getAttribute('aria-label')}`, () => { w.classList.remove('mini'); front(w); }, { chkFn: () => w.classList.contains('front') }]);
  return list;
}
function buildItems(items, drop) {
  for (const it of items) {
    if (it === SEP) { drop.append(el('hr')); continue; }
    const [lab, fn, o = {}] = it;
    if (o.hideFn && o.hideFn()) continue;
    const label = t(typeof lab === 'function' ? lab() : lab);
    const checked = o.chk ? !!prefs[o.chk] : o.chkFn ? o.chkFn() : false; const sub = o.subFn ? o.subFn() : o.sub;
    const b = el('button', { role: 'menuitem', class: (o.hdr ? 'hdr ' : '') + (sub ? 'hassub' : ''), disabled: !fn && !sub,
      title: !fn && !sub && !o.hdr ? 'Prévu dans une prochaine version' : null },
      el('span', { class: 'chk' }, checked ? '✓' : ''), el('span', { class: 'lab' }, label), el('span', { class: 'key' }, o.k || (sub ? '›' : '')));
    if (sub) {
      const sd = el('div', { class: 'drop subdrop', role: 'menu' });
      buildItems(sub, sd);
      const wrap = el('div', { class: 'subwrap' }, b, sd);
      // le sous-menu est placé par rapport à l'écran : il n'est jamais coupé par le défilement du menu parent
      const place = () => {
        const r = b.getBoundingClientRect();
        sd.style.visibility = 'hidden'; wrap.classList.add('open');
        const w = sd.offsetWidth, h = sd.offsetHeight;
        let x = r.right - 4; if (x + w > innerWidth - 4) x = Math.max(4, r.left - w + 4);
        let y = r.top - 6; if (y + h > innerHeight - 4) y = Math.max(4, innerHeight - h - 4);
        sd.style.left = x + 'px'; sd.style.top = y + 'px'; sd.style.visibility = '';
      };
      const openSub = () => { drop.querySelectorAll(':scope > .subwrap.open').forEach((x) => x !== wrap && x.classList.remove('open')); place(); };
      b.addEventListener('click', (e) => { e.stopPropagation(); if (wrap.classList.contains('open')) wrap.classList.remove('open'); else openSub(); });
      wrap.addEventListener('mouseenter', openSub);
      drop.append(wrap);
    } else {
      b.addEventListener('click', (e) => { e.stopPropagation(); closeMenus(); fn && fn(); });
      b.addEventListener('mouseenter', () => drop.querySelectorAll(':scope > .subwrap.open').forEach((x) => x.classList.remove('open')));
      drop.append(b);
    }
  }
}
function buildMenus() {
  const bar = $('#menubar');
  for (const name of Object.keys(MENUS())) {
    const drop = el('div', { class: 'drop', role: 'menu' });
    const m = el('div', { class: 'menu' });
    const open = () => { drop.replaceChildren(); buildItems(MENUS()[name], drop); m.classList.add('open'); };
    drop.addEventListener('scroll', () => drop.querySelectorAll('.subwrap.open').forEach((x) => x.classList.remove('open')));
    m.dataset.m = name;
    m.append(el('button', { 'aria-haspopup': 'true', onclick: (e) => { e.stopPropagation(); const was = m.classList.contains('open'); closeMenus(); if (!was) open(); },
      onmouseenter: () => { if ($('.menu.open') && !m.classList.contains('open')) { closeMenus(); open(); } } }, t(name)), drop);
    bar.append(m);
  }
  document.addEventListener('click', closeMenus);
  document.addEventListener('contextmenu', (e) => { if (!e.target.closest('.ctxdrop')) document.querySelectorAll('.ctxdrop').forEach((m) => m.remove()); }, true);
}
const closeMenus = () => { document.querySelectorAll('.menu.open').forEach((m) => m.classList.remove('open')); document.querySelectorAll('.ctxdrop').forEach((m) => m.remove()); };

// ---------------------------------------------------------------- raccourcis clavier (Ctrl+W et Ctrl+T sont réservés par le navigateur : Alt+W, Alt+T)
const inField = (e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
document.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (e.key === 'F2') { e.preventDefault(); return winAdd(); }
  if (e.key === 'Escape') closeMenus();
  if (e.ctrlKey && !e.altKey && !e.shiftKey) {
    const map = { l: showLast, s: () => winStatNew(true), b: () => winCallbookLookup(), q: () => winReports({ show: true, src: 'win' }), r: () => winReports({ src: 'all' }), g: () => showGroupView(), m: () => winQslMgr(), d: () => winCluster(), u: () => quickStatsSel(), k: () => winPivot(), p: () => winReports({ show: true, src: 'all' }) };
    if (k === 'a' && !inField(e)) { e.preventDefault(); return winAdd(); }
    if (map[k]) { e.preventDefault(); return map[k](); }
  }
  if (e.altKey && e.ctrlKey && k === 'v') { e.preventDefault(); return winQuickInfo(); }
  if (e.altKey && !e.ctrlKey && k === 'w') { e.preventDefault(); return viewSelect(); }
  if (e.altKey && !e.ctrlKey && k === 't') { e.preventDefault(); return winTelnet(); }
});
document.addEventListener('focusin', (e) => { if (/^(INPUT|TEXTAREA)$/.test(e.target.tagName) && e.target.type !== 'file' && e.target.type !== 'checkbox') S.lastField = e.target; });

// ---------------------------------------------------------------- Edite > Coupe / Copie / Insère
async function clip(op) {
  const f = S.lastField && document.contains(S.lastField) ? S.lastField : null;
  try {
    if (op === 'paste') {
      if (!f || f.readOnly || f.disabled) return alertWin('Cliquez d’abord dans le champ où insérer le texte.');
      const t = await navigator.clipboard.readText();
      const a = f.selectionStart ?? f.value.length, b = f.selectionEnd ?? a;
      f.value = f.value.slice(0, a) + t + f.value.slice(b); f.focus(); f.setSelectionRange(a + t.length, a + t.length);
      f.dispatchEvent(new Event('input', { bubbles: true })); return;
    }
    let text = '';
    if (f && f.selectionStart !== f.selectionEnd) text = f.value.slice(f.selectionStart, f.selectionEnd);
    else if (f && f.value && op === 'copy') text = f.value;
    else if (S.selId) { const q = S.rows.find((x) => x.id === S.selId); if (q) text = shownCols().map(([, , fn]) => fn(q) ?? '').join('\t'); }
    if (!text) return alertWin('Rien à copier : sélectionnez du texte dans un champ ou un QSO dans le carnet.');
    await navigator.clipboard.writeText(text);
    if (op === 'cut' && f && !f.readOnly) {
      const a = f.selectionStart, b = f.selectionEnd;
      if (a !== b) { f.value = f.value.slice(0, a) + f.value.slice(b); f.dispatchEvent(new Event('input', { bubbles: true })); }
    }
  } catch (e) { alertWin('Le navigateur refuse l’accès au presse-papiers : utilisez Ctrl+X / Ctrl+C / Ctrl+V.'); }
}

// ---------------------------------------------------------------- barres d'outils
const TB1 = [
  ['⏻', 'Quitte', () => quit(), 'red'],
  ['✖ Ferme', 'Ferme la fenêtre active', () => closeActive(), 'ferme'],
  ['🖶', 'Imprime le tableau', () => printTable()],
  ['+QSO', 'Ajout de QSOs (F2)', () => winAdd(), 'qso'],
  ['📶', 'Réseau', NA],
  ['QRZ', 'Recherche sur QRZ.com', () => callbook('qrz'), 'cb'],
  ['HAMQTH', 'Recherche sur HamQTH', () => callbook('hamqth'), 'cb'],
  ['HAMCALL', 'Recherche sur HamCall', () => callbook('hamcall'), 'cb'],
  ['QRZCQ', 'Recherche sur QRZCQ', () => callbook('qrzcq'), 'cb'],
];
const TB2 = [
  ['🚪', 'Quitte', () => quit()],
  ['📋', 'Ajout de QSOs', () => winAdd()],
  ['?⃞', 'Modifier les critères de recherche / sélection des champs', () => (S.view ? winWizard(S.view.path) : winFields())],
  ['⟳', 'Rafraîchit la liste', () => load()],
  ['⇥', 'Exporte les données', () => winExport()],
  ['⇤', 'Importation ADIF', () => winImport()],
  ['⇩', 'Importation BD SWISSLOG', () => winSwl()],
  ['⇅', 'Tri par N° record (dernier en haut)', () => showLast()],
  ['🖶', 'Prévisualise', () => winReports()],
  ['Σ', 'Statistique', () => winStats()],
  ['🧭', 'Indicateur de direction (Azimut)', () => winCompass()],
  ['🌍', 'Table des pays', () => winCty()],
  ['▤', 'Colonnes affichées', () => winFields()],
  ['💾', 'Sauvegarde de la base', () => winBackup()],
  ['🗜', 'Compresse la base de données', () => doCompact()],
  ['✎', 'Edite le QSO sélectionné', () => editSel()],
];
// modes et bandes du transceiver dans la barre d'outils, sur la ligne de la fréquence et de l'heure (visibles quand le TRX est connecté)
function trxToolbar() {
  const band = el('select', { class: 'tbband', 'aria-label': 'Bande', title: 'Aller sur la bande (fréquence d’appel FT8 si connue, sinon début de bande)' }, el('option', { value: '' }, 'Bande…'));
  const fill = () => { if (band.options.length > 1 || !CONFIG) return; band.append(...CONFIG.bands.map((b) => el('option', { value: b[0] }, b[0]))); };
  band.addEventListener('mousedown', fill); band.addEventListener('focus', fill);
  band.addEventListener('change', () => { const b = CONFIG && CONFIG.bands.find((x) => x[0] === band.value); if (b) trxTune(TRX_FT8[b[0]] || +b[1], ''); band.value = ''; });
  return el('div', { class: 'tbtrx', id: 'tbtrx', hidden: true }, el('span', { class: 'tbtrxl' }, t('Modes')), ...TRX_BTNS.map((m) => el('button', { class: 'trxmb', 'data-m': m, title: 'Mode du transceiver : ' + m, onclick: () => trxSetMode(m) }, m)), el('span', { class: 'tbtrxl', style: 'margin-left:6px' }, t('Bandes')), band);
}
function buildToolbars() {
  const t1 = $('#tb1'), t2 = $('#tb2');
  buildGroupBar();
  for (const [txt, tip, fn, cls] of TB1) t1.append(el('button', { class: 'tb ' + (cls || ''), title: tip, 'aria-label': tip, disabled: !fn, onclick: () => fn && fn() }, txt));
  // Affiche › S-Meter : petit S-mètre à côté de l'afficheur de fréquence (transceiver 1 par le CAT)
  const smScale = el('div', { class: 'smscale' }, ...['1', '3', '5', '7', '9', '+20', '+40', '+60'].map((t) => el('span', {}, t)));
  t1.append(el('div', { class: 'lcdbox lcdtrx', id: 'lcd1', title: 'Fréquence / mode du dernier QSO saisi', onclick: () => (TRX.ok ? trxSelVfo(0) : winTrx()), ondblclick: () => winTrx() }, el('span', { class: 'red' }, '1'), el('span', { id: 'lcd-f' }, ''), el('span', { id: 'lcd-m' }, ''), el('span', { id: 'lcd-tx', class: 'lcdtx', hidden: true }, 'TX')),
    el('div', { class: 'smeter', id: 'smeter', title: 'S-mètre du transceiver 1 (Affiche › S-Meter)' }, smScale, el('div', { class: 'smbar' }, el('i', { id: 'smeter-i' })), el('span', { id: 'smeter-v', class: 'smv' }, 'S-')),
    el('div', { class: 'lcdbox lcdtrx lcdb', id: 'lcd2', hidden: true, title: 'VFO B (SUB) — clic : choisir ce VFO ; double-clic : Interface Transceiver', onclick: () => trxSelVfo(1), ondblclick: () => winTrx() }, el('span', { class: 'red' }, '2'), el('span', { id: 'lcd2-f' }, ''), el('span', { id: 'lcd2-m' }, ''), el('span', { id: 'lcd2-tx', class: 'lcdtx', hidden: true }, 'TX')),
    el('div', { class: 'smeter', id: 'smeter2', hidden: true, title: 'S-mètre du VFO B / SUB (2)' }, smScale.cloneNode(true), el('div', { class: 'smbar' }, el('i', { id: 'smeter2-i' })), el('span', { id: 'smeter2-v', class: 'smv' }, '2 S-')),
    el('div', { class: 'lcdbox navy', title: 'Heure UTC' }, el('span', { id: 'utc' }, '--:--:--')), trxToolbar());
  for (const [txt, tip, fn] of TB2) t2.append(el('button', { class: 'tb ico', title: tip, 'aria-label': tip, onclick: fn }, txt));
  t2.append(el('div', { class: 'spacer' }), el('span', { id: 'srcinfo', class: 'srcinfo' }),
    el('button', { class: 'tb ico', title: 'Couleurs du carnet (fond et caractères)', 'aria-label': 'Couleurs du carnet', onclick: () => { const c = $('#carnet'); c.dataset.id = 'carnet'; winColorDlg(c); } }, '🎨'),
    el('button', { class: 'tb ico', title: 'Page précédente', 'aria-label': 'Page précédente', onclick: () => goPage(S.page - 1) }, '◄'),
    el('button', { class: 'tb ico', title: 'Page suivante', 'aria-label': 'Page suivante', onclick: () => goPage(S.page + 1) }, '►'));
}
// barre « Groupe cible » de la fenêtre du carnet (comme Swisslog)
let GROUPS = [];
async function loadGroups() {
  try { GROUPS = await api('/api/groups'); } catch (_) { GROUPS = []; }
  const sel = $('#grp-target'); if (!sel) return;
  const keep = store.get('grpTarget');
  sel.replaceChildren(el('option', { value: '' }, ''), ...GROUPS.map((g) => el('option', { value: g.id }, g.name)));
  sel.value = GROUPS.some((g) => String(g.id) === String(keep)) ? keep : (GROUPS[0] ? GROUPS[0].id : '');
  $('#grp-nr').value = sel.value;
}
const grpTarget = () => GROUPS.find((g) => String(g.id) === $('#grp-target').value) || null;
// Affiche › Groupe de QSOs (Ctrl+G) : le carnet n'affiche que les QSO du groupe choisi dans « Groupe : »
function showGroupView() {
  openCarnet();
  const g = grpTarget() || GROUPS[0]; if (!g) return winGroups('create');
  if ($('#grp-target').value !== String(g.id)) { $('#grp-target').value = g.id; $('#grp-nr').value = g.id; store.set('grpTarget', String(g.id)); }
  groupBar(true); S.groupView = true; $('#tb3').classList.add('gview'); $('#grp-lbl').textContent = 'Groupe :';
  S.sort = 'call'; S.dir = 'asc'; S.filters = {};
  setSource({ label: 'Groupe ' + g.name, grp: g.id });
}
function endGroupView() { if (!S.groupView) return; S.groupView = false; $('#tb3').classList.remove('gview'); $('#grp-lbl').textContent = 'Groupe cible :'; }
async function grpAdd(all) {
  const g = grpTarget(); if (!g) return alertWin('Choisissez d’abord le groupe cible (ou créez-en un avec « Nouv. grpe »).');
  const run = async (body) => { const r = await jpost(`/api/groups/${g.id}/qso`, body); await loadGroups(); $('#st-left').textContent = `Groupe ${g.name} : ${r.n} QSO ajouté${r.n > 1 ? 's' : ''}, ${r.total} QSO dans le groupe.`; if (S.source.grp === g.id) load(); };
  if (!all) { const ids = [...(S.selIds.size ? S.selIds : S.selId ? [S.selId] : [])]; if (!ids.length) return alertWin('Sélectionnez d’abord des QSO dans le carnet (clic, Ctrl+clic, Maj+clic).'); return run({ ids }); }
  const f = currentFilters(); const { n } = await jpost('/api/bulk', { filters: f, all: !hasFilter(f), action: 'count' });
  confirmWin(`Ajouter les ${n.toLocaleString('fr-BE')} QSO affichés au groupe « ${g.name} » ?`, 'Ajouter', () => run({ filters: f }));
}
// la ligne « Groupe cible » n'apparaît que quand on travaille avec les groupes de QSO (Créer un groupe de QSO's, Affiche › Groupe de QSOs) ; ✕ la cache
function groupBar(on) { document.body.classList.toggle('grpbar-on', !!on); store.set('grpBar', !!on); }
function buildGroupBar() {
  const t3 = $('#tb3'); if (store.get('grpBar', false)) document.body.classList.add('grpbar-on');
  const sel = el('select', { id: 'grp-target', 'aria-label': 'Groupe cible', onchange: () => { store.set('grpTarget', sel.value); $('#grp-nr').value = sel.value; if (S.groupView) showGroupView(); } });
  const nr = el('input', { id: 'grp-nr', class: 'num', 'aria-label': 'Numéro du groupe', onchange: () => { if (GROUPS.some((g) => String(g.id) === nr.value.trim())) { sel.value = nr.value.trim(); store.set('grpTarget', sel.value); } else nr.value = sel.value; } });
  t3.append(el('button', { class: 'tb grpx', title: 'Cacher la ligne des groupes de QSO', 'aria-label': 'Cacher la ligne des groupes', onclick: () => { endGroupView(); groupBar(false); } }, '✕'), el('span', { class: 'lbl', id: 'grp-lbl' }, 'Groupe cible :'), sel,
    el('button', { class: 'tb', title: 'Créer un nouveau groupe de QSO', onclick: () => winGroups('create') }, '🆕 Nouv. grpe'),
    el('button', { class: 'tb gadd', title: 'Ajoute les QSO sélectionnés (Ctrl+clic, Maj+clic) au groupe cible', onclick: () => grpAdd(false) }, 'Groupe ⬅'),
    el('button', { class: 'tb gadd', title: 'Ajoute tous les QSO affichés au groupe cible', onclick: () => grpAdd(true) }, 'Groupe ⇇'),
    el('span', { class: 'lbl' }, 'Numéro :'), nr,
    el('button', { class: 'tb gadd', title: 'Affiche les QSO du groupe cible', onclick: () => { const g = grpTarget(); if (!g) return alertWin('Choisissez d’abord le groupe cible.'); setSource({ label: 'Groupe ' + g.name, grp: g.id }); } }, '👁 Affich. du groupe'));
  loadGroups();
}
// Fonctions › Créer un groupe de QSO's / Source des QSO's › Groupe : « Sélection d'un groupe de QSOs »
async function winGroups(mode) {
  const id = 'groups'; groupBar(true);
  if (wins.has(id)) closeWin(id);
  let list = [], cur = null, isNew = false;
  const msg = el('span', { class: 'gmsg', 'aria-live': 'polite' }), say = (t) => { msg.textContent = t || ''; };
  const fName = el('input', { 'aria-label': 'Nom', maxlength: 60 }), fId = el('input', { 'aria-label': 'ID - Groupe', readOnly: true, class: 'num' }), fDate = el('input', { 'aria-label': 'Date', readOnly: true }), fDesc = el('input', { 'aria-label': 'Description', maxlength: 200 });
  const g = swGrid([{ label: 'N° de groupe', ro: true, type: 'n', w: 90 }, { label: 'Nom', ro: true, w: 220 }, { label: 'Description', ro: true, w: 420 }, { label: 'Créé', ro: true, w: 100 }, { label: 'QSO', ro: true, type: 'n', w: 80 }], [],
    { onSelect: (r) => show(r ? r.o : null) });
  function show(x) { cur = x; isNew = false; fName.value = x ? x.name : ''; fId.value = x ? x.id : ''; fDate.value = x ? fmtDate(x.created) : ''; fDesc.value = x ? x.description || '' : ''; }
  async function reload(keep) {
    list = await api('/api/groups');
    g.set(list.map((x) => Object.assign([x.id, x.name, x.description || '', fmtDate(x.created), x.n], { o: x })));
    const r = g._rows().find((x) => x.o.id === keep) || g._rows()[0]; if (r) g.select(r); else show(null);
    loadGroups();
  }
  const nouveau = () => { cur = null; isNew = true; fName.value = ''; fId.value = ''; fDate.value = fmtDate(new Date().toLocaleDateString('sv')); fDesc.value = ''; fName.focus();
    say('Nouveau groupe : donnez-lui un nom puis Sauve (groupe vide, ou avec les QSO affichés).'); };
  const sauve = async () => {
    try {
      if (isNew) {
        const f = currentFilters(); const { n } = await jpost('/api/bulk', { filters: f, all: !hasFilter(f), action: 'count' });
        if (!fName.value.trim()) return say('Donnez un nom au groupe.');
        const create = async (empty) => { const r = await jpost('/api/groups', { name: fName.value, description: fDesc.value, filters: f, empty }); store.set('grpTarget', String(r.id)); await reload(r.id);
          say(empty ? `Groupe « ${fName.value.trim()} » créé, vide : c'est maintenant le groupe cible du carnet ; ajoutez-y des QSO avec « Groupe ⬅ » (QSO sélectionnés) ou « Groupe ⇇ » (QSO affichés).` : `Groupe créé avec ${r.n.toLocaleString('fr-BE')} QSO.`); };
        const wid = 'grpnew';
        makeWin(wid, 'Nouveau groupe', el('div', {}, el('div', { class: 'msg' }, `Créer le groupe « ${fName.value.trim()} » :`),
          el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: () => { closeWin(wid); create(true); } }, '✔ Vide (j’y mettrai des QSO ensuite)'),
            el('button', { onclick: () => { closeWin(wid); create(false); } }, `Avec les ${n.toLocaleString('fr-BE')} QSO affichés`), el('button', { onclick: () => closeWin(wid) }, 'Annuler'))), { w: 560, x: 300, y: 140 });
        return;
      }
      if (!cur) return;
      await jpost('/api/groups/' + cur.id, { name: fName.value, description: fDesc.value }, 'PUT'); await reload(cur.id); say('Groupe enregistré.');
    } catch (e) { say('Erreur : ' + e.message); }
  };
  const supprime = () => { if (!cur) return; confirmWin(`Supprimer le groupe « ${cur.name} » ? (les ${cur.n} QSO restent dans le carnet)`, 'Supprime', async () => { await api('/api/groups/' + cur.id, { method: 'DELETE' }); await reload(); say('Groupe supprimé.'); }); };
  const choisir = () => { if (!cur) return say('Choisissez un groupe dans la liste.'); closeWin(id); setSource({ label: 'Groupe ' + cur.name, grp: cur.id }); };
  const file = el('input', { type: 'file', accept: '.mdb,.sqlite,.db', hidden: true, onchange: async () => {
    const f = file.files[0]; if (!f) return; say(`Envoi de ${f.name} et lecture des groupes… (un gros carnet peut prendre quelques minutes)`);
    try { const r = await api('/api/groups/import', { method: 'POST', body: f }); await reload(); say(`${r.groups} groupes repris de Swisslog, ${r.qsos.toLocaleString('fr-BE')} QSO retrouvés${r.missing ? `, ${r.missing.toLocaleString('fr-BE')} QSO introuvables dans ce carnet` : ''}.`); }
    catch (e) { say('Erreur : ' + e.message); } file.value = ''; } });
  if (mode === 'select') g.el.addEventListener('dblclick', choisir);
  makeWin(id, "Sélection d'un groupe de QSOs", el('div', { class: 'gwin grpwin' },
    el('div', { class: 'grphead' }, el('label', {}, el('span', {}, 'Nom :'), fName), el('label', {}, el('span', {}, 'ID - Groupe :'), fId), el('label', {}, el('span', {}, 'Date :'), fDate),
      el('label', { class: 'wide' }, el('span', {}, 'Description :'), fDesc)),
    el('div', { class: 'gpane' }, g.el), msg,
    el('div', { class: 'gbtns' }, el('button', { onclick: nouveau }, '⇄ Nouveau'), el('button', { onclick: sauve }, '💾 Sauve'), el('button', { onclick: supprime }, '⇆ Supprime'),
      mode === 'select' ? el('button', { class: 'ok', onclick: choisir }, '✔ Affiche ce groupe') : '',
      el('button', { title: 'Reprendre les groupes de votre carnet Swisslog (.mdb)', onclick: () => file.click() }, '📂 Groupes Swisslog'), file,
      el('button', { onclick: () => closeWin(id) }, '✖ Annule'))), { w: 900, h: 560, x: 120, y: 40 });
  await reload(+store.get('grpTarget') || null);
  if (mode === 'create') nouveau();
}
function selCall() { const q = S.rows.find((x) => x.id === S.selId); const f = $('.win.front .callin'); return (f && f.value.trim()) || (q && q.call) || ''; }
function callbook(site) {
  const c = selCall();
  if (!c) return alertWin('Sélectionnez un QSO dans le carnet ou tapez un indicatif dans la fenêtre Ajout de QSOs.');
  const e = encodeURIComponent(c);
  const url = { qrz: `https://www.qrz.com/db/${e}`, hamqth: `https://www.hamqth.com/${e}`, hamcall: `https://hamcall.net/call?callsign=${e}`, qrzcq: `https://www.qrzcq.com/call/${e}` }[site];
  window.open(url, '_blank', 'noopener');
}

// ---------------------------------------------------------------- déplacer une colonne en glissant son titre (comme Swisslog)
// arr : liste de clés ; déplace from avant/après to ; renvoie une nouvelle liste
function moveKey(arr, from, to, after) {
  if (from === to) return arr.slice(); const out = arr.filter((k) => k !== from); let i = out.indexOf(to); if (i < 0) return arr.slice();
  out.splice(i + (after ? 1 : 0), 0, from); return out;
}
// titres draggable : data-dk = clé ; onMove(from, to, after) ; le groupe (tag) évite de mélanger deux tableaux
function colDnD(root, tag, onMove) {
  let src = null;
  root.addEventListener('dragstart', (e) => { const th = e.target.closest && e.target.closest(`th[data-dk][data-dt="${tag}"]`); if (!th) return; src = th.dataset.dk; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/x-col', tag + '|' + src); if (tag === 'log') e.dataTransfer.setData('text/plain', src); });
  const target = (e) => e.target.closest && e.target.closest(`th[data-dk][data-dt="${tag}"]`);
  const clear = () => root.querySelectorAll('.dropl,.dropr').forEach((x) => x.classList.remove('dropl', 'dropr'));
  root.addEventListener('dragover', (e) => { const th = target(e); if (!th || src === null) return; e.preventDefault(); const r = th.getBoundingClientRect(), after = e.clientX > r.left + r.width / 2; clear(); th.classList.add(after ? 'dropr' : 'dropl'); });
  root.addEventListener('dragleave', (e) => { if (!root.contains(e.relatedTarget)) clear(); });
  root.addEventListener('drop', (e) => { const th = target(e); clear(); if (!th || src === null) return; e.preventDefault(); const r = th.getBoundingClientRect(); const s = src; src = null; if (s !== th.dataset.dk) onMove(s, th.dataset.dk, e.clientX > r.left + r.width / 2); });
  root.addEventListener('dragend', () => { src = null; clear(); });
}

// Outils › QSO via QO-100 : SAT_MODE = SAT et SAT_NAME = QO-100 pour toute QRG ≥ 2 400 000 kHz
async function fixQo100() {
  try {
    const r = await jpost('/api/fix-qo100', { dry: true });
    if (!r.n) return alertWin(`Les ${r.all.toLocaleString('fr-BE')} QSO avec une QRG ≥ 2 400 000 ont déjà SAT_MODE = SAT et SAT_NAME = QO-100.`);
    confirmWin(`${r.n.toLocaleString('fr-BE')} QSO (sur ${r.all.toLocaleString('fr-BE')} avec une QRG ≥ 2 400 000) vont recevoir SAT_MODE = SAT et SAT_NAME = QO-100. Continuer ?`, 'Oui, compléter', async () => {
      const x = await jpost('/api/fix-qo100', {}); alertWin(`${x.n.toLocaleString('fr-BE')} QSO complétés : SAT / QO-100.`); load(); });
  } catch (e) { alertWin(e.message); }
}

// ---------------------------------------------------------------- carnet
function buildHead() {
  const thead = $('#grid thead'); thead.innerHTML = '';
  const tr = el('tr');
  tr.append(el('th', { class: 'ind' }, ''));
  for (const [key, label] of shownCols()) {
    const filt = S.filters[key];
    const th = el('th', { draggable: 'true', 'data-dk': key, 'data-dt': 'log', class: filt ? 'filtered' : '', title: 'Clic : trier · glisser sur un autre titre : déplacer la colonne · glisser vers la barre de groupe : grouper' },
      el('span', { class: 'lab', onclick: () => sortBy(key) }, label + ((String(key).startsWith('v:') ? SORT_FIELD((shownCols().find((x) => x[0] === key) || [])[4]?.field) : key) === S.sort ? (S.dir === 'asc' ? ' ▲' : ' ▼') : '')),
      FILTERABLE.has(key) ? el('button', { class: 'dd', 'aria-label': 'Filtre ' + label, onclick: (e) => { e.stopPropagation(); filterPopup(key, label, th); } }, '▾') : el('span', { class: 'dd off' }, '▾'));
    th.append(el('span', { class: 'colrsz', title: 'Glisser pour élargir / rétrécir la colonne · double-clic : largeur automatique', onmousedown: (e) => colResize(e, key, th), ondblclick: (e) => { e.stopPropagation(); setColW(key, null); }, onclick: (e) => e.stopPropagation() }));
    tr.append(th);
  }
  thead.append(tr);
  applyColW();
}
// largeur des colonnes du carnet : glisser le bord droit du titre (gardée, par recherche .spq aussi)
const colWKey = () => 'colW' + (S.view ? '.' + S.view.path : '');
const colWidths = () => store.get(colWKey(), {});
function applyColW() {
  let st = $('#colw-style'); if (!st) { st = el('style', { id: 'colw-style' }); document.head.append(st); }
  st.textContent = Object.entries(colWidths()).map(([k, w]) => { const s = CSS.escape(k); return `#grid th[data-dk="${s}"],#grid td[data-k="${s}"]{width:${w}px;min-width:${w}px;max-width:${w}px}`; }).join('\n');
}
function setColW(key, w) { const m = colWidths(); if (w) m[key] = Math.round(w); else delete m[key]; store.set(colWKey(), m); applyColW(); }
function colResize(e, key, th) {
  e.preventDefault(); e.stopPropagation(); th.draggable = false;
  const x0 = e.clientX, w0 = th.getBoundingClientRect().width; document.body.classList.add('colresizing');
  const mv = (ev) => setColW(key, Math.max(28, w0 + ev.clientX - x0));
  const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); th.draggable = true; document.body.classList.remove('colresizing'); };
  addEventListener('mousemove', mv); addEventListener('mouseup', up);
}
// déplacer les colonnes du carnet : ordre gardé (vue normale, ou par recherche .spq)
function moveLogCol(from, to, after) {
  if (S.view) {
    const keys = moveKey(S.view.cols.map((c) => c[0]), from, to, after);
    S.view.cols = keys.map((k) => S.view.cols.find((c) => c[0] === k)); store.set('viewOrder.' + S.view.path, keys);
  } else { visible = moveKey(visible, from, to, after); store.set('cols', visible); }
  buildHead(); load();
}
colDnD($('#grid'), 'log', moveLogCol);
function sortBy(key) {
  if (String(key).startsWith('v:')) { const c = S.view && S.view.cols.find((x) => x[0] === key); key = c && SORT_FIELD(c[4].field); if (!key) return; }
  if (S.sort === key) S.dir = S.dir === 'asc' ? 'desc' : 'asc';
  else { S.sort = key; S.dir = key === 'id' || key === 'qso_date' ? 'desc' : 'asc'; }
  store.set('sort', S.sort); store.set('dir', S.dir); S.page = 0; load();
}
// filtre d'une colonne (comme Swisslog) : (Tout), (Personnaliser…) puis la liste des valeurs ; on tape pour chercher
function filterPopup(key, label, th) {
  document.querySelectorAll('.fpop').forEach((x) => x.remove());
  const yesno = /^(qsl|lotw|eqsl)_/.test(key), isDate = key === 'qso_date', listable = isDate || ['call', 'band', 'mode', 'cont', 'gridsquare', 'country', 'station_callsign', 'name', 'qth'].includes(key);
  const close = () => pop.remove();
  const setF = (v) => { if (v) S.filters[key] = v; else delete S.filters[key]; close(); S.page = 0; load(); };
  if (yesno) {
    const inp = el('select', { 'aria-label': 'Filtre ' + label }, ['', 'Y', 'N', 'R', 'Q'].map((v) => el('option', { value: v, selected: (S.filters[key] || '') === v }, v || '(Tous)')));
    inp.addEventListener('change', () => setF(inp.value));
    var pop = el('div', { class: 'fpop', onclick: (e) => e.stopPropagation() }, el('div', { class: 'fpt' }, 'Filtre : ' + label), inp);
  } else {
    // date tapée : JJ/MM/AAAA, MM/AAAA, AAAA (ou AAAA-MM-JJ)
    const dateKey = (t) => { t = t.trim(); let m; if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t))) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
      if ((m = /^(\d{1,2})\/(\d{4})$/.exec(t))) return `${m[2]}-${m[1].padStart(2, '0')}`; if (/^\d{4}(-\d{2}(-\d{2})?)?$/.test(t)) return t; return null; };
    const cur = S.filters[key] || '', show = (v) => (isDate ? fmtFilterDate(v) : String(v).replace(/^=/, ''));
    const q = el('input', { value: isDate ? (cur && !cur.includes('..') ? fmtFilterDate(cur) : '') : cur.replace(/^=/, ''), placeholder: isDate ? 'JJ/MM/AAAA, MM/AAAA ou AAAA' : 'début, ou motif avec *', 'aria-label': 'Recherche ' + label });
    const list = el('div', { class: 'fplist', role: 'listbox', 'aria-label': 'Valeurs ' + label });
    const d1 = el('input', { type: 'date', 'aria-label': 'Du' }), d2 = el('input', { type: 'date', 'aria-label': 'Au' });
    if (isDate && cur.includes('..')) { const [a1, a2] = cur.split('..'); d1.value = a1; d2.value = a2; }
    const custom = el('div', { class: 'fpcustom', hidden: !(isDate && cur.includes('..')) }, isDate ? [el('label', {}, 'Du ', d1), el('label', {}, 'au ', d2), el('button', { class: 'primary', onclick: () => setF(d1.value || d2.value ? `${d1.value}..${d2.value}` : '') }, 'OK')] : []);
    const item = (t, fn, cls) => el('div', { class: 'fpi ' + (cls || ''), role: 'option', tabindex: 0, onclick: fn, onkeydown: (e) => { if (e.key === 'Enter') fn(); } }, t);
    let tmr = null, seq = 0;
    const fill = async () => {
      const my = ++seq, t = q.value.trim(), pr = new URLSearchParams({ field: key, limit: 400 });
      for (const [k, v] of Object.entries(currentFilters())) if (v !== undefined && v !== null && v !== '' && k !== key) pr.set(k, v);
      if (t) { if (isDate) { const dk = dateKey(t); if (dk) pr.set('q', dk); else if (/^\d{4}/.test(t)) pr.set('q', t); } else pr.set('q', t); }
      let rows = []; if (listable) try { rows = (await api('/api/distinct?' + pr)).rows; } catch (_) {}
      if (my !== seq) return;
      list.replaceChildren(item('(Tout)', () => setF(''), 'fpall'), item('(Personnaliser…)', () => { if (isDate) custom.hidden = !custom.hidden; else apply(); }, 'fpall'),
        ...rows.map((r) => item(el('span', {}, el('span', {}, show(r.v)), el('span', { class: 'fpn' }, r.n)), () => setF(isDate ? r.v : '=' + r.v), (isDate ? r.v === cur : '=' + r.v === cur) ? 'on' : '')));
    };
    const apply = () => { const t = q.value.trim(); if (!t) return setF(''); if (isDate) { const dk = dateKey(t); if (!dk) { q.classList.add('bad'); return; } return setF(dk); } setF(t); };
    q.addEventListener('input', () => { q.classList.remove('bad'); clearTimeout(tmr); tmr = setTimeout(fill, 200); });
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter') apply(); if (e.key === 'Escape') close(); if (e.key === 'ArrowDown') { e.preventDefault(); list.querySelector('.fpi')?.focus(); } });
    var pop = el('div', { class: 'fpop fpop2', onclick: (e) => e.stopPropagation() }, el('div', { class: 'fpt' }, 'Filtre : ' + label), q, custom, list,
      el('div', { class: 'wbtns' }, el('button', { class: 'primary', onclick: apply }, 'OK'), el('button', { onclick: () => setF('') }, '(Tout)')));
    fill(); setTimeout(() => q.focus(), 0);
  }
  const r = th.getBoundingClientRect();
  pop.style.left = Math.min(r.left, innerWidth - 300) + 'px'; pop.style.top = r.bottom + 2 + 'px';
  document.body.append(pop);
  setTimeout(() => document.addEventListener('click', close, { once: true }), 0);
}
const fmtFilterDate = (v) => { v = String(v || ''); if (v.includes('..')) { const [a1, a2] = v.split('..'); return `${a1 ? fmtFilterDate(a1) : '…'} → ${a2 ? fmtFilterDate(a2) : '…'}`; }
  const p = v.split('-'); return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : p.length === 2 ? `${p[1]}/${p[0]}` : v; };
function renderGroupBar() {
  const g = $('#groupbar');
  g.replaceChildren(S.group ? el('span', { class: 'gchip' }, 'Groupé par : ' + COLS.find((c) => c[0] === S.group)[1],
    el('button', { 'aria-label': 'Retirer le groupe', onclick: () => { S.group = null; load(); } }, '✕')) : 'Tirez un entête de colonne ici pour grouper d\'après cette colonne');
}
// sélection dans le carnet comme Swisslog : clic = un QSO, Ctrl+clic = ajoute/retire, Maj+clic = plage ; la colonne cliquée sert au traitement par lots
function pickRow(e, q, tr) {
  const td = e.target.closest('td'); if (td && td.dataset.k) S.selCol = td.dataset.k;
  if (e.shiftKey && S.selId) {
    const a = S.rows.findIndex((x) => x.id === S.selId), b = S.rows.findIndex((x) => x.id === q.id);
    if (a >= 0 && b >= 0) { S.selIds = new Set(S.rows.slice(Math.min(a, b), Math.max(a, b) + 1).map((x) => x.id)); }
  } else if (e.ctrlKey || e.metaKey) { if (S.selIds.has(q.id)) S.selIds.delete(q.id); else S.selIds.add(q.id); if (S.selId && !e.shiftKey) S.selIds.add(S.selId); S.selId = q.id; }
  else { S.selIds = new Set(); S.selId = q.id; }
  if (!e.shiftKey) S.selId = q.id;
  if (!S.selIds.size) S.selIds = new Set([q.id]);
  followCall(q.call);
  renderSel(); if (QR.on) QR.fill(q);
}
function renderSel() {
  const trs = [...document.querySelectorAll('#grid tbody tr:not(.grow)')];
  trs.forEach((tr, i) => { const q = S.rows[i]; if (!q) return; const on = S.selIds.has(q.id) || q.id === S.selId; tr.classList.toggle('sel', on);
    tr.firstChild.textContent = q.id === S.selId ? '▶' : ''; tr.querySelectorAll('td[data-k]').forEach((td) => td.classList.toggle('curcell', q.id === S.selId && td.dataset.k === S.selCol)); });
  const n = S.selIds.size; $('#st-right').textContent = `${t("Nbre d'enregistrements")}: ${S.total.toLocaleString('fr-BE')}` + (n > 1 ? ` · ${n} sélectionnés` : '');
}
// Fonctions › Edite › Modifie les QSO's sélectionnés / Modifier tous les QSOs : la colonne courante reçoit une même valeur
const BATCH_FIELDS = new Set(['qso_date', 'time_on', 'time_off', 'call', 'band', 'freq', 'mode', 'rst_sent', 'rst_rcvd', 'name', 'qth', 'gridsquare', 'prop_mode', 'sat_name', 'cont', 'country', 'cqz', 'ituz', 'iota', 'wwff',
  'qsl_sent', 'qsl_rcvd', 'lotw_sent', 'lotw_rcvd', 'lotw_status', 'eqsl_sent', 'eqsl_rcvd', 'eqsl_status', 'qsl_via', 'comment', 'station_callsign', 'my_grid']);
async function batchEdit(all) {
  const k = S.selCol || 'id', col = COLS.find((c) => c[0] === k), lab = col ? col[1] : k;
  if (k === 'id') return alertWin("Le champ L_QSONR ne peut pas être utilisé pour le traitement par lots ! Utiliser 'Editer Enregistrement' !");
  if (!BATCH_FIELDS.has(k)) return alertWin(`Le champ « ${lab} » ne peut pas être utilisé pour le traitement par lots ! Utiliser 'Editer Enregistrement' !`);
  const ids = [...(S.selIds.size ? S.selIds : S.selId ? [S.selId] : [])];
  if (!all && !ids.length) return alertWin('Sélectionnez d’abord des QSO dans le carnet (Ctrl+clic ou Maj+clic pour en prendre plusieurs).');
  const f = all ? currentFilters() : { ids };
  const { n } = await jpost('/api/bulk', { filters: f, all: all && !hasFilter(f), action: 'count' });
  const flag = SPQ_FLAGS.has(k) || /^(qsl|lotw|eqsl)_(sent|rcvd)$/.test(k);
  const input = flag ? el('select', { 'aria-label': lab }, ...[['Y', 'Oui (Y)'], ['N', 'Non (N)'], ['R', 'Demandée (R)'], ['', 'Vide']].map(([v, t]) => el('option', { value: v }, t)))
    : el('input', { 'aria-label': lab, type: k === 'qso_date' ? 'date' : 'text', class: /^(call|band|mode|gridsquare|cont|iota|wwff|qsl_via|station_callsign|my_grid)$/.test(k) ? 'up' : '' });
  const wid = 'batch';
  const ok = () => {
    let v = input.value.trim(); if (input.classList.contains('up')) v = v.toUpperCase();
    if (k === 'freq') v = v ? Math.round(parseFloat(v.replace(',', '.')) * (/[.,]/.test(v) && parseFloat(v.replace(',', '.')) < 1000 ? 1000 : 1)) : null;
    closeWin(wid);
    confirmWin(`Mettre « ${lab} » = « ${v === null || v === '' ? '(vide)' : v} » sur ${n.toLocaleString('fr-BE')} QSO ?`, 'Oui, modifier', async () => {
      const r = await jpost('/api/bulk', { filters: f, all: all && !hasFilter(f), action: 'set', set: { [k]: v === '' ? null : v } }); alertWin(`${r.n.toLocaleString('fr-BE')} QSO modifiés.`); load(); });
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
  makeWin(wid, 'Traitement par lots', el('div', {}, el('div', { class: 'msg' }, el('strong', {}, `${n.toLocaleString('fr-BE')} QSO`), all ? ` affichés (${S.source.label}${Object.keys(S.filters).length ? ', avec filtres' : ''})` : ' sélectionnés', ` : nouvelle valeur pour le champ « ${lab} ».`),
    el('div', { class: 'form' }, el('label', { class: 's2', style: 'grid-column:span 4' }, lab, input)),
    el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: ok }, '✔ OK'), el('button', { onclick: () => closeWin(wid) }, 'Annuler'))), { w: 520, x: 300, y: 140 });
  input.focus();
}
// cases QSL-R, QSL-S, LOTW reçu / envoi, eQSL reçue / envoi : un clic marque ou démarque (avec la date du QSO)
const FLAG_DATE = { qsl_rcvd: 'qslrdate', qsl_sent: 'qslsdate', lotw_rcvd: 'lotw_qslrdate', lotw_sent: 'lotw_qslsdate', eqsl_rcvd: 'eqsl_qslrdate', eqsl_sent: 'eqsl_qslsdate' };
const FLAG_LABEL = { qsl_rcvd: 'QSL reçue', qsl_sent: 'QSL envoyée', lotw_rcvd: 'LoTW reçu', lotw_sent: 'LoTW envoyé', eqsl_rcvd: 'eQSL reçue', eqsl_sent: 'eQSL envoyée' };
// titres courts pour LoTW / eQSL (aussi dans les recherches .spq de Swisslog : LOTW_RECEIVED → LOTW_RX…)
const COL_RENAME = { lotw_rcvd: 'LOTW_RX', lotw_sent: 'LOTW_TX', eqsl_rcvd: 'eQSL_RX', eqsl_sent: 'eQSL_TX' };
function flagField(c) { if (SPQ_FLAGS.has(c[0])) return c[0]; const d = c[4]; return d && SPQ_FLAGS.has(d.field) && !d.agg && !d.fn ? d.field : null; }
function xflagBox(q, k) {
  const [f, fd, lab] = XFLAG[k], on = () => xf(q, f) === 'Y';
  const b = el('button', { class: 'flagck' + (on() ? ' on' : ''), role: 'checkbox', 'aria-checked': on() ? 'true' : 'false', 'aria-label': `${lab} ${q.call}`, title: (on() && xsentTip(q, k) ? xsentTip(q, k) + ' — ' : '') + `${lab} : clic pour ${on() ? 'démarquer' : 'marquer'}`, ondblclick: (e) => e.stopPropagation(),
    onclick: async (e) => { e.stopPropagation(); const nv = on() ? 'N' : 'Y'; b.disabled = true;
      try { await jpost('/api/bulk', { filters: { ids: [q.id] }, action: 'set', set: {}, extra: { [f]: nv === 'Y' ? 'Y' : '', [fd]: nv === 'Y' ? new Date().toISOString().slice(0, 10).replace(/-/g, '') : '' } });
        xf(q, f); q._x[f] = nv === 'Y' ? 'Y' : undefined; b.classList.toggle('on', nv === 'Y'); b.setAttribute('aria-checked', nv === 'Y' ? 'true' : 'false'); b.title = `${lab} : clic pour ${nv === 'Y' ? 'démarquer' : 'marquer'}`; }
      catch (er) { alertWin(er.message); } finally { b.disabled = false; } } });
  return b;
}
function flagBox(q, ff) {
  const on = q[ff] === 'Y';
  return el('button', { class: 'flagck' + (on ? ' on' : ''), role: 'checkbox', 'aria-checked': on ? 'true' : 'false', 'aria-label': `${FLAG_LABEL[ff]} ${q.call}`,
    title: `${FLAG_LABEL[ff]} : clic pour ${on ? 'démarquer' : 'marquer'}`, ondblclick: (e) => e.stopPropagation(),
    onclick: async (e) => {
      e.stopPropagation(); const b = e.currentTarget, nv = q[ff] === 'Y' ? 'N' : 'Y', d = String(q.qso_date || utcNow()).slice(0, 10).replace(/-/g, ''); // date du QSO
      b.disabled = true;
      try { await jpost('/api/bulk', { filters: { ids: [q.id] }, action: 'set', set: { [ff]: nv }, extra: { [FLAG_DATE[ff]]: nv === 'Y' ? d : '' } });
        q[ff] = nv; b.classList.toggle('on', nv === 'Y'); b.setAttribute('aria-checked', nv === 'Y' ? 'true' : 'false'); b.title = `${FLAG_LABEL[ff]} : clic pour ${nv === 'Y' ? 'démarquer' : 'marquer'}`;
        $('#st-left').textContent = `${q.call} : ${FLAG_LABEL[ff]} ${nv === 'Y' ? 'marquée' : 'démarquée'}`;
      } catch (err) { alertWin('Modification refusée : ' + err.message); } finally { b.disabled = false; }
    } });
}
// clic droit sur une ligne du carnet : le menu Fonctions de Swisslog (Source des QSO's, groupes, export, critères, impression, Supprime, Edite, QSL envoyée…)
function carnetCtx(x, y) {
  closeMenus(); const d = el('div', { class: 'drop ctxdrop', role: 'menu' });
  // même ordre et mêmes libellés que le menu contextuel de Swisslog : Supprime avant Edite, « Fermer »
  const items = MENUS()['Fonctions'].map((it) => (it !== SEP && it[0] === 'Ferme' ? ['Fermer', it[1], it[2]] : it)), ie = items.findIndex((it) => it !== SEP && it[0] === 'Edite'), is = items.findIndex((it) => it !== SEP && it[0] === 'Supprime');
  if (ie >= 0 && is === ie + 1) [items[ie], items[is]] = [items[is], items[ie]];
  buildItems(items, d); document.body.append(d);
  const w = d.offsetWidth, h = d.offsetHeight; d.style.left = Math.max(4, Math.min(x, innerWidth - w - 4)) + 'px'; d.style.top = Math.max(4, Math.min(y, innerHeight - h - 4)) + 'px';
}
function renderRows() {
  const tb = $('#grid tbody'); tb.innerHTML = '';
  const frag = document.createDocumentFragment();
  const cols = shownCols();
  let lastG;
  for (const q of S.rows) {
    if (S.group) {
      const gv = COLS.find((c) => c[0] === S.group)[2](q) ?? '';
      if (gv !== lastG) { lastG = gv; frag.append(el('tr', { class: 'grow' }, el('td', { colspan: cols.length + 1 }, `${COLS.find((c) => c[0] === S.group)[1]} : ${gv || '(vide)'}`))); }
    }
    const tr = el('tr', { class: q.id === S.selId || S.selIds.has(q.id) ? 'sel' : '', onclick: (e) => pickRow(e, q, tr), ondblclick: () => winEdit(q.id),
      oncontextmenu: (e) => { e.preventDefault(); if (q.id !== S.selId && !S.selIds.has(q.id)) pickRow(e, q, tr); carnetCtx(e.clientX, e.clientY); } });
    tr.append(el('td', { class: 'ind' }, q.id === S.selId ? '▶' : ''));
    for (const c of cols) { const [k, , f, cls] = c, ff = flagField(c);
      if (ff) { tr.append(el('td', { class: 'c flagtd' + (k === S.selCol && q.id === S.selId ? ' curcell' : ''), 'data-k': k }, flagBox(q, ff))); continue; }
      if (XFLAG[k]) { tr.append(el('td', { class: 'c flagtd' + (k === S.selCol && q.id === S.selId ? ' curcell' : ''), 'data-k': k }, xflagBox(q, k))); continue; }
      const v = f(q); tr.append(el('td', { class: (cls || '') + (k === S.selCol && q.id === S.selId ? ' curcell' : ''), 'data-k': k, title: v && String(v).length > 25 ? v : null }, v ?? '')); }
    frag.append(tr);
  }
  tb.append(frag);
  renderPager();
  $('#srcinfo').textContent = S.source.label;
}
const IDX_FILTER = new Set(['call', 'band', 'mode', 'cont', 'gridsquare', 'country', 'station_callsign', 'name', 'qth']); // colonnes filtrables par début (LIKE)
function renderPager() {
  const pages = Math.max(1, Math.ceil(S.total / S.pageSize));
  const col = COLS.find((c) => c[0] === S.sort) || COLS[0];
  const numeric = ['id', 'freq', 'cqz', 'ituz'].includes(S.sort) || S.sort === 'qso_date';
  const keys = numeric ? '0123456789'.split('') : 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('');
  const r1 = $('#nav1'); r1.replaceChildren(
    el('span', { class: 'mark', title: 'Index sur la colonne de tri : ' + col[1] }, '▮'),
    // lettre / chiffre : n'affiche que les QSO dont la colonne de tri commence par ce caractère (bouton rouge) ; 2e clic = tout
    ...keys.map((k) => { const flt = !numeric && IDX_FILTER.has(S.sort), on = flt && S.filters[S.sort] === k;
      return el('button', { class: on ? 'on' : '', title: flt ? (on ? `Afficher à nouveau tous les QSO` : `Seulement les QSO dont « ${col[1]} » commence par ${k}`) : `Aller au premier QSO dont « ${col[1]} » commence par ${k}`,
        onclick: () => { if (!flt) return seek(k); if (on) delete S.filters[S.sort]; else S.filters[S.sort] = k; S.page = 0; S.selId = null; load(); } }, numeric ? k + '...' : k); }),
    // pages : première, précédente, numéro à taper, suivante, dernière (aussi touches Page préc. / Page suiv.)
    el('span', { class: 'pinfo pnav' }, el('button', { title: 'Première page', disabled: S.page === 0, onclick: () => goPage(0) }, '⏮'), el('button', { title: 'Page précédente (touche Page préc.)', disabled: S.page === 0, onclick: () => goPage(S.page - 1) }, '◄'),
      ' Page ', el('input', { class: 'pgin', value: S.page + 1, 'aria-label': 'Numéro de page', title: 'Tapez un numéro de page puis Entrée', onkeydown: (e) => { if (e.key === 'Enter') goPage((parseInt(e.target.value, 10) || 1) - 1); } }), ` / ${pages} `,
      el('button', { title: 'Page suivante (touche Page suiv.)', disabled: S.page >= pages - 1, onclick: () => goPage(S.page + 1) }, '►'), el('button', { title: 'Dernière page', disabled: S.page >= pages - 1, onclick: () => goPage(pages - 1) }, '⏭')),
    el('span', { class: 'mark', title: 'Aller au n-ième QSO de la liste' }, '▮'),
    ...[1, 10, 100, 1000, 10000, 100000, 1000000, 10000000].map((n) => el('button', { title: `Aller au QSO n° ${n.toLocaleString('fr-BE')} de la liste`, disabled: n > S.total && n !== 1, onclick: () => goPos(n - 1) }, String(n))));
  const r2 = $('#nav2'); r2.replaceChildren(
    el('button', { class: S.sort === 'manual' ? 'on' : '', title: 'Ordre de saisie', onclick: () => { S.sort = 'id'; S.dir = 'asc'; store.set('sort', 'id'); store.set('dir', 'asc'); S.page = 0; load(); } }, 'Manuel'),
    ...shownCols().filter(([k]) => k !== 'qso_date' && k !== 'time_on' || false).map(([k, l]) => el('button', { class: S.sort === k ? 'on' : '', onclick: () => sortBy(k) }, l)),
    ...Object.keys(S.filters).map((k) => el('button', { class: 'fchip', title: 'Retirer ce filtre', onclick: () => { delete S.filters[k]; load(); } }, `✕ ${COLS.find((c) => c[0] === k)?.[1] || k} = ${k === 'qso_date' ? fmtFilterDate(S.filters[k]) : String(S.filters[k]).replace(/^=/, '')}`)));
}
async function seek(prefix) {
  const p = new URLSearchParams({ sort: S.sort, dir: S.dir, prefix });
  for (const [k, v] of Object.entries(currentFilters())) if (v) p.set(k, v);
  const r = await api('/api/seek?' + p);
  if (r.offset < 0) return alertWin(`Aucun QSO dont « ${COLS.find((c) => c[0] === S.sort)?.[1]} » commence par ${prefix}.`);
  goPos(r.offset);
}
async function goPos(offset) {
  offset = Math.max(0, Math.min(S.total - 1, offset));
  S.page = Math.floor(offset / S.pageSize); await load();
  const q = S.rows[offset - S.page * S.pageSize];
  if (q) { S.selId = q.id; renderRows(); const tr = $('#grid tbody tr.sel'); if (tr) tr.scrollIntoView({ block: 'center' }); }
}
// touche Suppr dans le carnet : supprimer le ou les QSO sélectionnés (avec confirmation)
addEventListener('keydown', (e) => { if (e.key !== 'Delete' || e.ctrlKey || e.altKey) return; const t = e.target; if (t && (t.closest('.win') || /INPUT|TEXTAREA|SELECT/.test(t.tagName))) return;
  if (S.selId || S.selIds.size) { e.preventDefault(); delSel(); } });
addEventListener('keydown', (e) => { if (!['PageDown', 'PageUp'].includes(e.key) || e.ctrlKey || e.altKey) return; const t = e.target; if (t && (t.closest('.win') || /INPUT|TEXTAREA|SELECT/.test(t.tagName))) return;
  e.preventDefault(); goPage(S.page + (e.key === 'PageDown' ? 1 : -1)); });
const goPage = (p) => { const pages = Math.max(1, Math.ceil(S.total / S.pageSize)); const n = Math.min(pages - 1, Math.max(0, p)); if (n !== S.page) { S.page = n; load(); } };
async function load() {
  const p = new URLSearchParams({ limit: S.pageSize, offset: S.page * S.pageSize, sort: S.group || S.sort, dir: S.group ? 'asc' : S.dir });
  for (const [k, v] of Object.entries(currentFilters())) if (v) p.set(k, v);
  try {
    const r = await api('/api/qso?' + p);
    S.rows = r.rows; S.total = r.total;
    buildHead(); renderGroupBar(); renderRows(); await loadInfo();
    if (!CONFIG || CONFIG.carnet !== S.info.db) await loadConfig();
  } catch (e) { $('#st-left').textContent = 'Erreur : ' + e.message; }
}
async function loadInfo() {
  S.info = await api('/api/info');
  document.title = `${S.info.myCall} Log v${S.info.version}`;
  $('#tb-title').textContent = `SWISSLOG Web ${S.info.version} ${TR_('licence à')} : ${S.info.tenant || store.get('regCall', '') || S.info.defaultCall || S.info.myCall}`;
  $('#tb-info').textContent = `[${TR_('Affichage')}: ${TR_('Carnet de trafic')}, ${S.view ? '[' + S.view.path.replace(/^@queries\//, 'Queries/') + ']' : S.info.db} — ${TR_(S.source.label)}]`;
  { const tt = $('#carnet-tt'); if (tt) tt.textContent = `Affichage: Carnet de trafic, [${S.view ? S.view.path.replace(/^@queries\//, 'Queries/') : S.info.db}]`; }
  $('#st-left').textContent = `${t("Nombre de QSO's")} = ${S.info.qsos.toLocaleString('fr-BE')}, ${t("Nombre d'Indicatifs")} = ${S.info.calls.toLocaleString('fr-BE')}, ${TR_('BD')} = ${S.info.dbFile}` + (S.info.cty ? '' : ' · ' + TR_('table des pays absente'));
  $('#st-right').textContent = `${t("Nbre d'enregistrements")}: ${S.total.toLocaleString('fr-BE')}`;
}
const setPageSize = (n) => { S.pageSize = n; store.set('pageSize', n); S.page = 0; load(); };
const showLast = () => { openCarnet(); endGroupView(); S.filters = {}; S.source = { label: 'Carnet de trafic' }; S.sort = 'id'; S.dir = 'desc'; S.group = null; S.page = 0; store.set('sort', 'id'); store.set('dir', 'desc'); load(); };
const setSource = (src) => { if (!src.grp) endGroupView(); S.source = src; S.page = 0; load(); };
const period = (days, label) => ({ label, from: new Date(Date.now() - days * 86400000).toISOString().slice(0, 10) });
const editSel = () => (S.selId ? winEdit(S.selId) : alertWin('Sélectionnez d’abord un QSO dans le carnet.'));
async function delSel() {
  if (!S.selId) return alertWin('Sélectionnez d’abord un QSO dans le carnet.');
  if (S.selIds.size > 1) { const ids = [...S.selIds]; return confirmWin(`Supprimer définitivement les ${ids.length} QSO sélectionnés ?`, `Oui, supprimer ${ids.length} QSO`, async () => { const r = await jpost('/api/bulk', { filters: { ids }, action: 'delete' }); S.selId = null; S.selIds = new Set(); alertWin(`${r.n} QSO supprimés.`); load(); }); }
  const q = S.rows.find((x) => x.id === S.selId);
  confirmWin(`Supprimer définitivement le QSO n° ${S.selId}${q ? ' avec ' + q.call : ''} ?`, 'Oui, supprimer', async () => { await api('/api/qso/' + S.selId, { method: 'DELETE' }); S.selId = null; S.selIds = new Set(); load(); });
}
const hasFilter = (f) => Object.keys(f).length > 0;
async function bulkDeleteShown() {
  const f = currentFilters();
  if (!hasFilter(f)) return alertWin('Par sécurité, la suppression en bloc demande une sélection (filtre de colonne ou période). Pour vider tout le carnet, créez plutôt un nouveau carnet.');
  const { n } = await jpost('/api/bulk', { filters: f, action: 'count' });
  confirmWin(`Supprimer définitivement les ${n} QSO affichés (${S.source.label}${Object.keys(S.filters).length ? ', avec filtres' : ''}) ? Faites une sauvegarde avant si vous avez un doute.`, `Oui, supprimer ${n} QSO`,
    async () => { const r = await jpost('/api/bulk', { filters: f, action: 'delete' }); alertWin(`${r.n} QSO supprimés.`); load(); });
}
async function bulkSet(f, set, what, ask) {
  if (!f) return alertWin('Sélectionnez d’abord un QSO dans le carnet.');
  const run = async () => { const r = await jpost('/api/bulk', { filters: f, all: !hasFilter(f), action: 'set', set }); alertWin(`${what} : ${r.n} QSO mis à jour.`); load(); };
  if (!ask) return run();
  const { n } = await jpost('/api/bulk', { filters: f, all: !hasFilter(f), action: 'count' });
  confirmWin(`Marquer « ${what} » sur ${n} QSO ?`, 'Oui', run);
}
// Fonctions › Place l'indicateur QSL Envoyée : « Sélectionnez Action QSL » (Buro, Direct…) puis QSL envoyée = Y
const QSL_ACTIONS_DEF = ['Buro', 'Direct', 'eQSL', 'EURAO', 'LOTW', 'LOTW+eQSL', 'Non', 'OQRSBureau', 'Via'];
// ---------------------------------------------------------------- Outils › Enregistre les cartes QSL (comme Swisslog : panneau au-dessus du carnet)
// Indicatif ou date de recherche → le carnet ne montre que ces QSO ; clic sur un QSO → ses champs ; Entrée / Enregistre → QSL reçue / envoyée (+ dates), Action QSL, N° de carte
const QR = { on: false, el: null, fill: () => {} };
function qslRec(on) {
  QR.on = on; if (QR.el) { QR.el.remove(); QR.el = null; }
  if (!on) { delete S.filters.call; delete S.filters.qso_date; S.page = 0; load(); return; }
  const R = { today: true, reply: true, all: true, clear: true, ...store.get('qslRecRules', {}) }, saveR = () => store.set('qslRecRules', R);
  const I = (l, w, ro) => el('input', { 'aria-label': l, style: `width:${w}px`, readOnly: !!ro, class: ro ? 'ro' : '' });
  const F = { call: el('input', { 'aria-label': 'Indicatif', class: 'up', style: 'width:170px' }), name: I('Nom', 170), qth: I('QTH', 170), date: I('Date', 95, true), time: I('Heure', 55, true), sdate: el('input', { type: 'date', 'aria-label': 'Recherche Date' }),
    band: I('Bande', 80, true), mode: I('Mode', 80, true), rst_sent: I('RST_E', 80), rst_rcvd: I('RST_R', 80), mycall: I('Mon Indicatif', 80, true),
    iota: I('IOTA', 100), state: I('Région', 100), cnty: I('S/Région', 100), qsl_via: I('QSL-Manager', 100), my_qth: el('select', { 'aria-label': 'Mon QTH' }),
    action: el('select', { 'aria-label': 'Action QSL' }), cardnr: I('QSL CardNr', 60), rcvd: el('input', { type: 'checkbox', checked: true }), sent: el('input', { type: 'checkbox', checked: R.reply }) };
  F.action.append(el('option', { value: '' }, ''), ...qslActions().map((x) => el('option', {}, x)));
  F.my_qth.append(el('option', { value: '' }, ''), ...(CONFIG.myqths || []).map((r) => el('option', {}, r.abbr)));
  const strip = el('div', { class: 'qrstrip' }), msg = el('span', { class: 'gmsg' });
  let cur = null;
  const xv = (q, k) => { try { return (JSON.parse(q.extra || '{}') || {})[k] || ''; } catch (_) { return ''; } };
  QR.fill = (q) => { cur = q; F.name.value = q.name || ''; F.qth.value = q.qth || ''; F.date.value = fmtDate(q.qso_date); F.time.value = String(q.time_on || '').slice(0, 5); F.band.value = q.band || ''; F.mode.value = q.mode || '';
    F.rst_sent.value = q.rst_sent || ''; F.rst_rcvd.value = q.rst_rcvd || ''; F.mycall.value = q.station_callsign || ''; F.iota.value = q.iota || ''; F.state.value = xv(q, 'state'); F.cnty.value = xv(q, 'cnty'); F.qsl_via.value = q.qsl_via || '';
    F.my_qth.value = xv(q, 'my_qth'); F.action.value = xv(q, 'app_swisslog_qsl_action'); F.cardnr.value = xv(q, 'app_swisslog_qsl_cardnr'); F.rcvd.checked = true; F.sent.checked = R.reply || q.qsl_sent === 'Y';
    const n = S.selIds.size;
    strip.replaceChildren(el('table', { class: 'mini-table' }, el('thead', {}, el('tr', {}, ...['Indicatif', 'Date', 'Heure', 'N° record', 'Bande', 'QRG', 'Mode', 'Opérateur', 'RST envoyé', 'RST reçu', 'QSL-R', 'QSL-S', 'Action QSL'].map((h) => el('th', {}, h)))),
      el('tbody', {}, el('tr', {}, ...[q.call, fmtDate(q.qso_date), String(q.time_on || '').slice(0, 5), q.id, q.band, q.freq, q.mode, q.name, q.rst_sent, q.rst_rcvd, q.qsl_rcvd === 'Y' ? '✔' : '', q.qsl_sent === 'Y' ? '✔' : '', xv(q, 'app_swisslog_qsl_action')].map((v) => el('td', {}, v == null ? '' : String(v)))))),
      n > 1 ? el('b', { class: 'qrn' }, `${n} QSO sélectionnés`) : ''); };
  const search = () => { const c = F.call.value.trim().toUpperCase(), d = F.sdate.value; if (c) S.filters.call = c; else delete S.filters.call; if (d) S.filters.qso_date = d; else delete S.filters.qso_date;
    S.sort = 'qso_date'; S.dir = 'desc'; S.page = 0; return load().then(() => { if (S.rows.length && (c || d)) { const q = S.rows[0]; S.selId = q.id; S.selIds = new Set([q.id]); renderSel(); QR.fill(q); } }); };
  let tmr = null; F.call.addEventListener('input', () => { clearTimeout(tmr); tmr = setTimeout(search, 350); }); F.sdate.addEventListener('change', search);
  const save = async () => {
    if (!cur) { msg.textContent = 'Tapez un indicatif puis choisissez le QSO.'; return; }
    const ids = R.all && S.selIds.size ? [...S.selIds] : [cur.id];
    const b = { ids, main: cur.id, rcvd: F.rcvd.checked, sent: F.sent.checked, unrcvd: !F.rcvd.checked && cur.qsl_rcvd === 'Y', keepDate: !R.today,
      fields: { name: F.name.value, qth: F.qth.value, iota: F.iota.value, qsl_via: F.qsl_via.value, rst_sent: F.rst_sent.value, rst_rcvd: F.rst_rcvd.value },
      extra: { state: F.state.value, cnty: F.cnty.value, my_qth: F.my_qth.value, app_swisslog_qsl_cardnr: F.cardnr.value }, extraAll: { app_swisslog_qsl_action: F.action.value } };
    try { const r = await jpost('/api/qslrec', b); msg.textContent = `${cur.call} : ${r.n} QSO enregistré${r.n > 1 ? 's' : ''}`;
      if (R.clear) { F.call.value = ''; F.sdate.value = ''; cur = null; strip.replaceChildren(); await search(); F.call.focus(); } else { await load(); } } catch (e) { msg.textContent = 'Erreur : ' + e.message; } };
  const box = el('div', { class: 'qrbox', onkeydown: (e) => { if (e.key === 'Enter' && e.target !== F.call || e.key === 'F10') { e.preventDefault(); save(); } else if (e.key === 'Enter' && e.target === F.call) { e.preventDefault(); clearTimeout(tmr); search(); } } });
  const L = (t, e) => [el('label', {}, t), e];
  const fields = el('div', { class: 'qrf' },
    el('div', { class: 'qrg' }, ...L('Indicatif :', F.call), ...L('Nom :', F.name), ...L('QTH :', F.qth), ...L('Date/Heure :', el('span', { class: 'qrdt' }, F.date, F.time)), ...L('Recherche Date :', F.sdate)),
    el('div', { class: 'qrg' }, ...L('Bande :', F.band), ...L('Mode :', F.mode), ...L('RST_E :', F.rst_sent), ...L('RST_R :', F.rst_rcvd), ...L('Mon Indicatif :', F.mycall)),
    el('div', { class: 'qrg' }, ...L('IOTA :', F.iota), ...L('Région :', F.state), ...L('S/Région :', F.cnty), ...L('QSL-Manager :', F.qsl_via), ...L('Mon QTH :', F.my_qth)),
    el('div', { class: 'qrq' }, el('label', {}, 'Action QSL :'), F.action, el('div', { class: 'qrdt' }, el('label', {}, 'QSL CardNr :'), F.cardnr), el('label', {}, 'QSL'),
      el('label', { class: 'chk qrc' }, F.rcvd, ' Reçue'), el('label', { class: 'chk qrc' }, F.sent, ' Envoyée'),
      el('div', { class: 'qrbtn' }, el('button', { class: 'ok', onclick: save, title: 'Entrée ou F10' }, '✔ Enregistre'), el('button', { onclick: () => qslRec(false), title: 'Fermer le mode Enregistre les cartes QSL' }, '✖ Ferme'))));
  const rk = (k, t) => { const c = el('input', { type: 'checkbox', checked: !!R[k], onchange: () => { R[k] = c.checked; saveR(); if (k === 'reply') F.sent.checked = c.checked; } }); return el('label', { class: 'chk' }, c, ' ' + t); };
  const rules = el('div', { class: 'qrf qrrules', hidden: true }, rk('today', 'Date de réception de la QSL = aujourd’hui'), rk('reply', 'Marquer aussi « QSL envoyée » (réponse à la carte reçue) si elle ne l’était pas'),
    rk('all', 'Appliquer à tous les QSO sélectionnés (Ctrl+clic / Maj+clic dans le carnet)'), rk('clear', 'Après l’enregistrement, vider l’indicatif pour la carte suivante'));
  const vt = (t, show) => el('button', { class: 'qrvt', onclick: (ev) => { fields.hidden = show !== 'f'; rules.hidden = show !== 'r'; [...tabs.children].forEach((b) => b.classList.toggle('on', b === ev.currentTarget)); } }, t);
  const tabs = el('div', { class: 'qrtabs' }, vt('Règles QSL', 'r'), vt('Champs de QSOs', 'f')); tabs.lastChild.classList.add('on');
  box.append(tabs, el('div', { class: 'qrmain' }, fields, rules, strip, msg));
  QR.el = box; $('#groupbar').before(box);
  S.sort = 'call'; S.dir = 'asc'; delete S.filters.call; delete S.filters.qso_date; S.page = 0; load();
  setTimeout(() => F.call.focus(), 50);
}
// ---------------------------------------------------------------- Outils › Synchronisation LOTW / Synchronisation eQSL (« Opérations LOTW » de Swisslog)
// Onglets Traitement (étapes), Configuration, Fichiers, Liste d'erreur, Liste des QSL ; le travail se fait sur le serveur, le journal s'affiche ici
async function winQslSync(kind) {
  const id = 'qsync' + kind; if (wins.has(id)) return makeWin(id);
  const L = kind === 'lotw', cfg = await api('/api/onlinelogs'), C = L ? cfg.lotw : cfg.eqsl, O = store.get('qsyncOpts_' + kind, {});
  const STEPS = L ? [['get', 'Obtenir les QSOs LOTW'], ['import', 'Importer les QSOs LOTW'], ['export', 'Exporter les QSOs'], ['sign', 'Signer les QSOs'], ['upload', 'Téléchargement vers LOTW'], ['status', 'Statut d’actualisation']]
    : [['get', 'Obtenir les QSLs eQSL'], ['wait', 'Attendez la fin du téléchargement'], ['upload', 'Téléchargement vers eQSL'], ['import', 'Importer les QSLs eQSL'], ['end', 'Terminé']];
  let sel = L ? 'export' : 'get', job = null, timer = null;
  const stepList = el('div', { class: 'qsteps' }), logBox = el('pre', { class: 'qslog' }), bar = el('div', { class: 'qsbar' }, el('div')), panel = el('div', { class: 'qspanel' });
  const drawSteps = (cur) => stepList.replaceChildren(el('div', { class: 'qsth' }, 'Etape'), ...STEPS.map(([k, t]) => el('div', { class: 'qst' + (k === sel ? ' on' : '') + (k === cur ? ' run' : ''), onclick: () => { sel = k; drawSteps(cur); drawPanel(); } }, el('span', { class: 'qsm' }, k === cur ? '▶' : k === sel ? '▸' : '▫'), t)));
  // options (étape Exporter pour LoTW, réception pour eQSL)
  const from = el('input', { type: 'date', value: O.from || '', 'aria-label': 'Date début' }), to = el('input', { type: 'date', value: O.to || '', 'aria-label': 'jusqu’au' }), loc = el('input', { type: 'checkbox', checked: !!O.localtime });
  const stations = String(C.stations || '').split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean), stCb = stations.map((s) => [s, el('input', { type: 'checkbox', checked: (O.stations || []).includes(s) })]);
  const bands = BANDS.map((b) => b[0]), bCb = bands.map((b) => [b, el('input', { type: 'checkbox', checked: (O.bands || []).includes(b) })]);
  const conf = el('input', { type: 'checkbox', checked: !!O.confirmed }), since = el('input', { type: 'checkbox', checked: O.sinceLast !== false });
  // eQSL : avec « depuis la dernière synchronisation », les dates sont grisées mais restent modifiables ; choisir une date décoche cette case
  if (!L) { const dis = () => { from.classList.toggle('dim', since.checked); to.classList.toggle('dim', since.checked); }; since.addEventListener('change', dis);
    for (const d of [from, to]) d.addEventListener('input', () => { if (d.value) { since.checked = false; dis(); } }); dis(); }
  const opts = () => { const o = L ? { from: from.value, to: to.value, localtime: loc.checked, stations: stCb.filter(([, c]) => c.checked).map(([s]) => ({ name: s, call: s.split('_')[0] })), bands: bCb.filter(([, c]) => c.checked).map(([b]) => b) }
    : { confirmed: conf.checked, sinceLast: since.checked, from: from.value, to: to.value }; store.set('qsyncOpts_' + kind, { ...o, stations: (o.stations || []).map((s) => s.name) }); return o; };
  const drawPanel = () => {
    if (L && ['export', 'sign', 'upload', 'status'].includes(sel)) panel.replaceChildren(el('div', { class: 'qsopt' }, el('label', { class: 'chk' }, loc, ' Le carnet de trafic contient l’heure locale'),
        el('div', { class: 'olr' }, el('b', {}, 'Date début :'), from), el('div', { class: 'olr' }, el('b', {}, 'jusqu’au :'), to)),
      el('div', { class: 'qscols' }, el('div', {}, el('div', { class: 'qsth' }, 'Station LOTW :'), el('div', { class: 'qplist' }, ...(stCb.length ? stCb.map(([s, c]) => el('label', { class: 'chk' }, c, ' ' + s)) : [el('i', {}, 'Ajoutez vos lieux de station dans l’onglet Configuration')]))),
        el('div', {}, el('div', { class: 'qsth' }, 'Bande :'), el('div', { class: 'qplist' }, ...bCb.map(([b, c]) => el('label', { class: 'chk' }, c, ' ' + b))))));
    else if (L) panel.replaceChildren(el('div', { class: 'qsopt' }, el('p', {}, sel === 'get' ? `Télécharge de LoTW les confirmations reçues depuis le ${C.last || '(début)'} (fichier lotwreport.adi).` : 'Marque « LOTW reçu » les QSO du carnet confirmés dans lotwreport.adi ; les QSO introuvables vont dans la Liste d’erreur.')));
    else panel.replaceChildren(el('div', { class: 'qsopt' }, el('label', { class: 'chk' }, conf, ' Obtenir SEULEMENT les QSL confirmées'), el('label', { class: 'chk' }, since, ' Obtenir les QSL seulement depuis la dernière synchronisation'),
      el('div', { class: 'olr' }, el('b', {}, 'Dernière synchronisation :'), el('span', {}, C.lastsync ? C.lastsync + ' UTC' : '(jamais)')), el('div', { class: 'olr' }, el('b', {}, 'QSOs depuis :'), from), el('div', { class: 'olr' }, el('b', {}, 'QSO jusqu’au :'), to)));
  };
  const errT = el('tbody'), qslT = el('tbody'), filesBox = el('div', { class: 'qsfiles' }); let qslTab = null, quiet = false;
  const poll = async () => {
    const j = await api('/api/qslsync/job/' + job).catch(() => null); if (!j) return;
    logBox.textContent = j.log.join('\n'); logBox.scrollTop = 1e9; bar.firstChild.style.width = j.pct + '%'; drawSteps(j.step);
    errT.replaceChildren(...j.errors.map((e) => el('tr', {}, ...[e.call || '', e.date ? fmtDate(e.date) : '', hhmmss(e.time), e.band || '', e.mode || '', e.msg || ''].map((v) => el('td', {}, String(v))))));
    const nNew = j.qsl.filter((q) => !q.old).length; qslT.replaceChildren(...[...j.qsl].sort((a, b) => (a.old ? 1 : 0) - (b.old ? 1 : 0)).map((q) => el('tr', q.old ? {} : { style: 'color:#15803d;font-weight:bold' }, ...[q.call, fmtDate(q.date), q.band || '', q.mode || '', q.qsl ? fmtDate(q.qsl) : '', q.old ? TR_('déjà cochée') : TR_('nouvelle')].map((v) => el('td', {}, String(v))))));
    if (qslTab) qslTab.textContent = `${TR_('Liste des QSL')} (${nNew} / ${j.qsl.length})`;
    if (j.done) { clearInterval(timer); timer = null; runB.disabled = stepB.disabled = false; stopB.disabled = true; loadFiles(); load(); if (j.manual && !quiet) tab(2); } };
  // se raccrocher à une synchronisation déjà en cours (fenêtre fermée puis rouverte) : son journal s'affiche et « Arrêt » l'interrompt
  const attach = (jid) => { job = jid; runB.disabled = stepB.disabled = true; stopB.disabled = false; if (timer) clearInterval(timer); timer = setInterval(poll, 1000); poll(); tab(0); };
  const run = async (steps) => { try { const r = await jpost('/api/qslsync/start', { kind, steps, opts: opts() }); job = r.id; runB.disabled = stepB.disabled = true; stopB.disabled = false; logBox.textContent = ''; timer = setInterval(poll, 1000); poll(); tab(0); } catch (e) { if (e.data && e.data.job) { attach(e.data.job); infoWin(e.message + ' : son journal s’affiche ci-dessous. « Arrêt » l’interrompt.'); } else alertWin(e.message); } };
  const loadFiles = async () => { const l = await api('/api/qslsync/files').catch(() => []);
    filesBox.replaceChildren(el('p', { class: 'hint' }, L ? 'Sans TQSL sur le serveur : téléchargez le fichier lotw-….adi, signez-le et envoyez-le avec TQSL sur votre PC, puis « Marquer envoyé ».' : 'Fichiers reçus d’eQSL.cc.'),
      el('table', { class: 'mini-table' }, el('thead', {}, el('tr', {}, ...['Fichier', 'Taille', 'Date', ''].map((h) => el('th', {}, h)))), el('tbody', {}, ...l.map((f) => el('tr', {}, el('td', {}, f.name), el('td', {}, (f.size / 1024).toFixed(1) + ' ko'), el('td', {}, new Date(f.date).toLocaleString('fr-BE')),
        el('td', {}, el('a', { href: '/api/qslsync/file/' + encodeURIComponent(f.name), download: f.name }, '⬇ Télécharger'), ' ', L && /^lotw-/.test(f.name) ? el('button', { onclick: async () => { const r = await jpost('/api/qslsync/file/' + encodeURIComponent(f.name), {}); alertWin(`${r.n} QSO marqué(s) « LOTW envoyé ».`); load(); } }, 'Marquer envoyé') : '')))))); };
  // Configuration
  const cu = el('input', { value: L ? C.user || '' : C.user || '', 'aria-label': 'Utilisateur' }), cp = el('input', { type: 'password', autocomplete: 'new-password', placeholder: C.has_password ? '●●●●●● (enregistré)' : '', 'aria-label': 'Mot de passe' });
  const ct = el('input', { value: C.tqsl || '/usr/bin/tqsl', 'aria-label': 'TQSL' }), cst = el('textarea', { rows: 4, 'aria-label': 'Lieux de station LoTW' }, C.stations || ''), cn = el('input', { value: C.nick || '', 'aria-label': 'QTH Nickname' });
  const cmsg = el('span', { class: 'gmsg' });
  // LoTW automatique : signature / envoi par TQSL du PC (programme de synchronisation) et confirmations toutes les X heures
  const aPc = el('input', { type: 'checkbox', checked: !!C.pcSign }), aFrom = el('input', { type: 'date', value: C.from || '' }), aGet = el('input', { type: 'checkbox', checked: !!C.autoGet });
  const aH = el('input', { type: 'number', min: 1, max: 72, value: C.autoHours || 6, style: 'width:64px', 'aria-label': 'heures' }), aLast = el('input', { type: 'date', value: C.last || '' }), aSt = el('div', { class: 'hint' });
  const pcState = async () => { if (!L) return; const r = await api('/api/sync/lotwpc').catch(() => null); if (!r) return; const fd = (d) => new Date(d).toLocaleString('fr-BE');
    aSt.replaceChildren(r.last ? `Dernier envoi par le PC : ${fd(r.last.t)} — ${r.last.station || ''} ${r.last.n} QSO — TQSL ${r.last.code} : ${r.last.msg}${r.last.marked ? ` (${r.last.marked} marqués « LOTW envoyé »)` : ''}` : 'Le programme du PC n’a encore rien envoyé.',
      r.pending ? ` — ${r.pending} QSO en cours chez le PC.` : '', r.fails >= 3 ? el('button', { style: 'margin-left:8px', onclick: async () => { await jpost('/api/sync/lotwpc/reset', {}); pcState(); } }, '↻ Réessayer maintenant') : ''); };
  const autoP = L ? [el('h4', { style: 'margin:10px 0 4px' }, 'Automatique'),
    el('label', { class: 'chk' }, aPc, ' Signer et envoyer à LoTW avec TQSL de mon PC (programme « Synchroniser avec Swisslog (PC) », toutes les X minutes)'),
    el('div', { class: 'olr' }, el('b', {}, 'Envoyer les QSO à partir du :'), aFrom, el('span', { class: 'hint' }, 'seulement les QSO pas encore « LOTW envoyé » ; les plus anciens ne sont pas touchés')),
    el('label', { class: 'chk' }, aGet, ' Télécharger et importer les confirmations LoTW toutes les ', aH, ' heures'),
    el('div', { class: 'olr' }, el('b', {}, 'Confirmations depuis le :'), aLast, el('span', { class: 'hint' }, 'avancé tout seul après chaque téléchargement')), aSt] : [];
  pcState();
  const confP = el('div', { class: 'qsopt' }, el('div', { class: 'olf', style: 'align-items:flex-start;margin:0' },
    el('div', { class: 'olr' }, el('b', {}, L ? 'Utilisateur LoTW (indicatif) :' : 'Utilisateur eQSL :'), cu), el('div', { class: 'olr' }, el('b', {}, 'Mot de passe :'), cp),
    ...(L ? [el('div', { class: 'olr' }, el('b', {}, 'TQSL sur le serveur :'), ct), el('div', { class: 'olr', style: 'align-items:flex-start' }, el('b', {}, 'Lieux de station LoTW :'), cst),
      el('p', { class: 'hint' }, 'Un lieu par ligne, tel que dans TQSL (ex. ON6DP_HOMEQTH, OP0P_HOMEQTH). L’indicatif avant « _ » choisit les QSO de ce lieu.'), ...autoP] : [el('div', { class: 'olr' }, el('b', {}, 'QTH Nickname :'), cn)]),
    el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: async () => { const b = L ? { lotw: { user: cu.value, password: cp.value, tqsl: ct.value, stations: cst.value, pcSign: aPc.checked, from: aFrom.value, autoGet: aGet.checked, autoHours: +aH.value || 6, last: aLast.value } } : { eqsl: { user: cu.value, password: cp.value, nick: cn.value } };
      try { await jpost('/api/onlinelogs', b, 'PUT'); cmsg.textContent = L && aPc.checked && !aFrom.value ? 'Enregistré. Choisissez aussi « Envoyer les QSO à partir du » : sans date, rien n’est envoyé.' : 'Enregistré. Rouvrez la fenêtre pour voir les nouveaux lieux.'; cp.value = ''; } catch (e) { cmsg.textContent = 'Erreur : ' + e.message; } } }, '✔ Enregistrer'), cmsg)));
  const tbl = (heads, tb) => el('div', { class: 'qptw' }, el('table', { class: 'mini-table' }, el('thead', {}, el('tr', {}, ...heads.map((h) => el('th', {}, h)))), tb));
  const T = [['Traitement', el('div', { class: 'qsmain' }, stepList, el('div', { class: 'qsright' }, panel, bar, logBox))], ['Configuration', confP], ['Fichiers', filesBox],
    ['Liste d’erreur', tbl(['Indicatif', 'Date', 'Heure', 'Bande', 'Mode', 'Erreur'], errT)], ['Liste des QSL', tbl(['Indicatif', 'Date', 'Bande', 'Mode', 'Date QSL', 'État'], qslT)]];
  const box = el('div', { class: 'qsbox' }, T[0][1]), tabs = T.map(([t], i) => el('button', { class: 'tab' + (i ? '' : ' on'), onclick: () => tab(i) }, t));
  const tab = (i) => { tabs.forEach((b, k) => b.classList.toggle('on', i === k)); box.replaceChildren(T[i][1]); if (i === 2) loadFiles(); };
  qslTab = tabs[4];
  const runB = el('button', { class: 'ok', onclick: () => run(null) }, L ? 'Synchronisation LOTW' : 'Synchronisation eQSL'), stopB = el('button', { disabled: true, onclick: () => job && jpost('/api/qslsync/job/' + job, {}, 'DELETE') }, 'Arrêt');
  // eQSL : « Démarrer sync » fait l'étape choisie ET les suivantes (le fichier préparé par eQSL.cc n'est connu que de la même synchronisation)
  const stepB = el('button', { title: L ? 'Exécute seulement l’étape choisie à gauche' : 'Démarre à l’étape choisie à gauche et fait les suivantes', onclick: () => run(L ? [sel] : STEPS.slice(Math.max(0, STEPS.findIndex((x) => x[0] === sel))).map((x) => x[0])) }, L ? 'Exécuter l’étape' : 'Démarrer sync');
  drawSteps(''); drawPanel();
  api('/api/qslsync/running?kind=' + kind).then((r) => { if (r && r.id) attach(r.id); else if (r && r.last) { job = r.last; quiet = true; poll().finally(() => { quiet = false; }); } }).catch(() => {});
  makeWin(id, L ? 'Opérations LOTW' : 'Opérations eQSL', el('div', { class: 'qsw' }, el('div', { class: 'tabs' }, ...tabs),
    el('div', { class: 'wbtns', style: 'justify-content:flex-start' }, runB, stopB, el('button', { onclick: () => window.open(L ? 'https://lotw.arrl.org/lotwuser/default' : 'https://www.eqsl.cc/qslcard/Index.cfm', '_blank', 'noopener') }, L ? 'Ouvrir la page Web LOTW' : 'Ouvrir la page Web eQSL')),
    box, el('div', { class: 'wbtns' }, stepB, el('span', { style: 'flex:1' }), el('button', { onclick: () => { if (timer) clearInterval(timer); closeWin(id); } }, 'Fermer'))), { w: 1000, h: 640, x: 120, y: 20 });
}
// ---------------------------------------------------------------- Outils › Club Log / HAMLOG / HAMQTH / HRDLOG / QRZ › Télécharger le log (« Télécharger vers … »)
// onglets Détails (indicatif, fourchette de dates, temporisation) et Traitement (progression + journal) ; seuls les QSO pas encore envoyés partent
async function winUploadLog(svc) {
  const id = 'upl' + svc; if (wins.has(id)) return makeWin(id);
  const NAME = { clublog: 'Club Log', hamlog: 'HAMLOG.EU', hamlogon: 'HAMLOG.ONLINE', hamqth: 'HAMQTH', hrdlog: 'HRDLOG', qrz: 'QRZ' }[svc], c = await api('/api/onlinelogs'), cs = c[svc] || {};
  const hs = svc === 'hamlogon' ? await api('/api/hamlogon/status').catch(() => ({})) : {};
  const calls = [...new Set([...(hs.calls || []), ...(cs.rows || []).map((r) => r.call), ...(svc === 'hamqth' && cs.call ? [cs.call] : []), ...(svc === 'hrdlog' && cs.user ? [cs.user] : []), ...(CONFIG.myCalls || []), S.info.myCall].filter(Boolean))];
  const O = store.get('upl_' + svc, {}), call = el('select', { 'aria-label': 'Indicatif à télécharger' }, el('option', { value: '' }, ''), ...calls.map((x) => el('option', { selected: O.call === x }, x)));
  const rng = el('input', { type: 'checkbox', checked: !!O.range }), from = el('input', { type: 'date', value: O.from || '' }), to = el('input', { type: 'date', value: O.to || '' }), tmo = el('input', { value: cs.timeout || 15, style: 'width:60px', 'aria-label': 'Temporisation' });
  const dis = () => { from.disabled = to.disabled = !rng.checked; }; rng.addEventListener('change', dis); dis();
  const all = el('input', { type: 'checkbox' });
  const bar = el('div', { class: 'qsbar' }, el('div')), pct = el('div', { class: 'uplpct' }, '0%'), log = el('pre', { class: 'qslog', style: 'flex:1;height:auto' });
  const det = el('div', { class: 'upld' }, svc === 'hrdlog' ? '' : el('div', { class: 'olr' }, el('b', {}, 'Sélectionnez l\u2019indicatif à télécharger :'), call),
    el('fieldset', { class: 'uplf' }, el('label', { class: 'chk' }, rng, ' Sélectionnez une fourchette de dates :'), el('div', { class: 'olr' }, el('b', {}, 'QSOs depuis :'), from), el('div', { class: 'olr' }, el('b', {}, 'QSO jusqu\u2019au :'), to)),
    el('fieldset', { class: 'uplf' }, el('legend', {}, 'Réponse du Serveur'), el('div', { class: 'olr' }, el('b', {}, 'Temporisation (secondes) :'), tmo)),
    el('label', { class: 'chk' }, all, ` Renvoyer aussi les QSO déjà envoyés à ${NAME} (tout le log, ou la fourchette de dates)`),
    el('p', { class: 'hint' }, `Sinon, seuls les QSO pas encore envoyés à ${NAME} partent.` + (svc === 'clublog' ? ' Club Log ignore les doublons, mais accepte au plus 10 000 QSO par jour : pour un très grand log, envoyez plutôt un fichier ADIF sur clublog.org (Upload).' : svc === 'hamqth' ? ' HamQTH : « Renvoyer aussi… » sans fourchette de dates envoie tout le log en un seul fichier, qui REMPLACE le log présent sur HamQTH.' : svc === 'hamlogon' ? ' HAMLOG.ONLINE reconnaît les doublons (même indicatif, date, minute, bande et mode) : renvoyer ne crée pas de second QSO. Plus de 500 QSO partent en fichiers ADIF (40 Mo au plus chacun) importés en arrière-plan. Indicatif vide = celui de chaque QSO.' + (hs.linked ? '' : ' ⚠ SWISSLOG Web n’est pas encore associé à HAMLOG.ONLINE : Options › Carnets de trafic en ligne › HAMLOG.ONLINE › 🔗 Associer.') : '') + ' Identifiants : Options › Carnets de trafic en ligne.'));
  const trt = el('div', { class: 'uplt' }, el('div', { class: 'uplbar' }, bar, pct), log);
  const box = el('div', { class: 'qsbox' }, det), tabs = [['Détails', det], ['Traitement', trt]].map(([t, e], i) => el('button', { class: 'tab' + (i ? '' : ' on'), onclick: () => tab(i) }, t));
  const tab = (i) => { tabs.forEach((b, k) => b.classList.toggle('on', i === k)); box.replaceChildren(i ? trt : det); };
  let timer = null;
  const go = el('button', { class: 'ok', onclick: async () => {
    const o = { svc, call: call.value, range: rng.checked, from: from.value, to: to.value, timeout: +tmo.value || 15 }; store.set('upl_' + svc, o); o.all = all.checked;
    try { const r = await jpost('/api/upload-log', o); go.disabled = true; tab(1); log.textContent = '';
      timer = setInterval(async () => { const j = await api('/api/qslsync/job/' + r.id).catch(() => null); if (!j) return; log.textContent = j.log.join('\n'); log.scrollTop = 1e9; bar.firstChild.style.width = j.pct + '%'; pct.textContent = j.pct + '%';
        if (j.done) { clearInterval(timer); go.disabled = false; load(); } }, 1000); } catch (e) { alertWin(e.message); } } }, '✔ TÉLÉCHARGER');
  makeWin(id, 'Télécharger vers ' + NAME, el('div', { class: 'qsw' }, el('div', { class: 'tabs' }, ...tabs), box, el('div', { class: 'wbtns', style: 'justify-content:center' }, go)), { w: 600, h: 520, x: 300, y: 40 });
}
// Outils › Club Log › Définir le DXCC à partir de Club Log : avertissement (Oui / Non) puis « Définition du DXCC à partir de Club Log »
function clublogDxccAsk() {
  const id = 'cldxccwarn'; if (wins.has(id)) return makeWin(id);
  makeWin(id, 'Avertissement', el('div', {}, el('div', { class: 'msg' }, el('span', { style: 'font-size:28px;float:left;margin:0 12px 6px 0' }, '⚠️'),
    'Attention ! Cette opération prendra beaucoup de temps ! (50-200 QSO / minute). Elle tourne sur le serveur : vous pouvez continuer à utiliser le log pendant ce temps. Il est fortement recommandé de faire une copie de sauvegarde de votre base de données (Fichier › Sauvegarde…) avant d’exécuter cette fonction. Êtes-vous vraiment sûr que vous voulez exécuter cette fonction maintenant ?'),
    el('div', { class: 'wbtns', style: 'justify-content:center' }, el('button', { class: 'primary', onclick: () => { closeWin(id); winClublogDxcc(); } }, 'Oui'), el('button', { onclick: () => closeWin(id) }, 'Non'))), { w: 680, x: 240, y: 140 });
}
function winClublogDxcc() {
  const id = 'cldxcc'; if (wins.has(id)) return makeWin(id);
  const bar = el('div', { class: 'qsbar' }, el('div')), pct = el('div', { class: 'uplpct' }, '0%'), list = el('pre', { class: 'qslog', style: 'flex:1;height:auto;background:#fff;color:#0f172a' });
  const md = (v, t, c) => { const r = el('input', { type: 'radio', name: 'cldm', value: v, checked: !!c }); return [r, el('label', { class: 'chk' }, r, ' ' + t)]; };
  const M = [md('all', 'Tous les QSOs'), md('never', 'QSOs jamais traités', true), md('range', 'Sélectionnez une fourchette de date')];
  const from = el('input', { type: 'date', 'aria-label': 'QSOs depuis' }), to = el('input', { type: 'date', 'aria-label': 'QSO jusqu’au' });
  const dis = () => { from.disabled = to.disabled = !M[2][0].checked; }; M.forEach(([r]) => r.addEventListener('change', dis)); dis();
  let timer = null, job = null, fixed = [];
  const go = el('button', { class: 'ok', onclick: async () => {
    const mode = M.find(([r]) => r.checked)[0].value;
    try { const r = await jpost('/api/clublog-dxcc', { mode, from: from.value, to: to.value }); job = r.id; go.disabled = true; list.textContent = '';
      timer = setInterval(async () => { const j = await api('/api/qslsync/job/' + job).catch(() => null); if (!j) return; fixed = j.fixed || []; list.textContent = fixed.join('\n') || j.log.slice(-3).join('\n'); list.scrollTop = 1e9;
        if (j.title && wins.get(id)) { const s = wins.get(id).querySelector('.wtitle strong'); if (s) s.textContent = j.title; }
    bar.firstChild.style.width = j.pct + '%'; pct.textContent = j.pct + '%'; if (j.done) { clearInterval(timer); timer = null; go.disabled = false; saveB.disabled = !fixed.length; if (!fixed.length) list.textContent = j.log.join('\n'); load(); } }, 1000); }
    catch (e) { alertWin(e.message); } } }, 'Début');
  const saveB = el('button', { disabled: true, onclick: () => { const u = URL.createObjectURL(new Blob([fixed.join('\r\n')], { type: 'text/plain' })); el('a', { href: u, download: 'clublog-dxcc-corriges.txt' }).click(); setTimeout(() => URL.revokeObjectURL(u), 3000); } }, '💾 Sauver dans le fichier…');
  makeWin(id, 'Définition du DXCC à partir de Club Log', el('div', { class: 'qsw' }, el('div', { class: 'uplbar' }, bar, pct), el('b', { style: 'text-align:center' }, 'Corrigé :'), list,
    el('fieldset', { class: 'uplf', style: 'align-self:center' }, el('legend', {}, 'Mode'), el('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:4px 20px' }, M[0][1], M[2][1], M[1][1])),
    el('div', { class: 'olr', style: 'justify-content:center' }, el('b', {}, 'QSOs depuis :'), from, el('b', {}, 'QSO jusqu’au :'), to),
    el('div', { class: 'wbtns', style: 'justify-content:center' }, go, saveB, el('button', { onclick: () => { if (job && timer) jpost('/api/qslsync/job/' + job, {}, 'DELETE'); if (timer) clearInterval(timer); closeWin(id); } }, '✖ Fermer / Annuler'))),
    { w: 620, h: 640, x: 300, y: 20 });
}
// Outils › Mise à jour des QSO's basés sur la statistique du call : membres (AGCW, DIG, HSC, SKCC, CWOPS…) repris des tables d'information INF_…
async function winMemberUpdate() {
  const id = 'memberupd'; if (wins.has(id)) return makeWin(id);
  const defs = (await api('/api/memberstats').catch(() => [])).filter((d) => d.present), bar = el('div', { class: 'qsbar' }, el('div')), pct = el('div', { class: 'uplpct' }, '0%'), log = el('pre', { class: 'qslog', style: 'height:90px;flex:0 0 90px' });
  const cbs = defs.map((d) => [d, el('input', { type: 'checkbox', checked: d.present, disabled: !d.present, 'aria-label': d.name })]);
  const tb = el('tbody', {}, ...cbs.map(([d, c]) => el('tr', { class: d.present ? '' : 'muted', title: d.present ? '' : 'Table d’information absente : Fichier › Importe Statistiques' }, el('td', {}, c), el('td', {}, d.table), el('td', {}, d.name), el('td', {}, d.field), el('td', {}, d.key))));
  let timer = null;
  const go = el('button', { class: 'ok', onclick: async () => { const names = cbs.filter(([, c]) => c.checked).map(([d]) => d.name); if (!names.length) return alertWin('Cochez au moins une statistique.');
    try { const r = await jpost('/api/memberstats', { names }); go.disabled = true; log.textContent = '';
      timer = setInterval(async () => { const j = await api('/api/qslsync/job/' + r.id).catch(() => null); if (!j) return; log.textContent = j.log.join('\n'); log.scrollTop = 1e9; bar.firstChild.style.width = j.pct + '%'; pct.textContent = j.pct + '%';
        if (j.done) { clearInterval(timer); go.disabled = false; load(); } }, 800); } catch (e) { alertWin(e.message); } } }, '➜ Mise à jour');
  makeWin(id, 'Mise à jour des QSO’s basés sur la statistique du call', el('div', { class: 'qsw' },
    el('div', { class: 'qph' }, 'Cette fonction vous permet de mettre à jour les QSOs pour la statistique contenant des informations sur le Call et tirée de la table d’information. Par exemple vous pouvez mettre à jour tous les QSO’s avec des stations membres p.ex. du DIG, AGCW, Ten-Ten, HSC, SKCC, CWOPS, etc…'),
    el('div', { class: 'olr' }, el('b', { style: 'min-width:110px' }, 'Progression :'), el('div', { class: 'uplbar', style: 'flex:1' }, bar, pct)), el('b', {}, 'Sélection statistique :'),
    el('div', { class: 'qptw' }, el('table', { class: 'mini-table' }, el('thead', {}, el('tr', {}, ...['', 'Table d’information', 'Nom de la statistique', 'Champ statistique', 'Curseur'].map((h) => el('th', {}, h)))), tb)), log,
    el('div', { class: 'wbtns', style: 'justify-content:center' }, go, el('button', { onclick: () => { if (timer) clearInterval(timer); closeWin(id); } }, 'Fermer'))), { w: 780, h: 600, x: 240, y: 30 });
}
// Outils › Table Information › Création / Supprime : « Création d'une table d'Information » (source délimitée, champs, SQL, erreurs)
async function winInfCreate() {
  const id = 'infcreate'; if (wins.has(id)) return makeWin(id);
  const tables = (await api('/api/statdef?type=S').catch(() => ({}))).tables || [];
  const TYPES = ['Texte', 'Entier', 'Décimal', 'Date', 'Logique'];
  let text = '', errs = [];
  const src = el('input', { readOnly: true, 'aria-label': 'Source', style: 'flex:1' }), fileIn = el('input', { type: 'file', accept: '.txt,.csv,.tsv', style: 'display:none' });
  const name = el('input', { 'aria-label': 'Nom de la table', list: 'inftabs', class: 'up', style: 'width:290px' }), dl = el('datalist', { id: 'inftabs' }, ...tables.filter((t) => /^INF_/i.test(t)).map((t) => el('option', { value: t })));
  const key = el('input', { 'aria-label': 'Clé du champ', style: 'width:140px' }), delim = el('select', { 'aria-label': 'Délimiteur' }, ...[[';', ';'], [',', ','], ['tab', 'Tab'], ['|', '|']].map(([v, t]) => el('option', { value: v }, t)));
  const ROWS = 40, rows = Array.from({ length: ROWS }, () => ({ n: el('input', { 'aria-label': 'Nom de champ' }), t: el('select', { 'aria-label': 'Type de données' }, ...TYPES.map((x) => el('option', {}, x))), l: el('input', { 'aria-label': 'Longueur', style: 'width:60px' }), d: el('input', { 'aria-label': 'Position décimale', style: 'width:60px' }) }));
  const grid = el('table', { class: 'mini-table infg' }, el('thead', {}, el('tr', {}, ...['N°', 'Nom de champ', 'Type de données', 'Long. champ', 'Position Décimale'].map((h) => el('th', {}, h)))),
    el('tbody', {}, ...rows.map((r, i) => el('tr', {}, el('td', {}, String(i + 1)), el('td', {}, r.n), el('td', {}, r.t), el('td', {}, r.l), el('td', {}, r.d)))));
  const fields = () => rows.filter((r) => r.n.value.trim()).map((r) => ({ name: r.n.value.trim(), type: r.t.value, len: +r.l.value || 0, dec: +r.d.value || 0 }));
  const setFields = (l) => rows.forEach((r, i) => { const f = l[i]; r.n.value = f ? f.name : ''; r.t.value = f ? f.type : 'Texte'; r.l.value = f && f.len ? f.len : ''; r.d.value = f && f.dec ? f.dec : ''; });
  const D = () => (delim.value === 'tab' ? '\t' : delim.value), split = (l) => { const o = []; let c = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === D() && !q) { o.push(c); c = ''; } else c += ch; } o.push(c); return o.map((x) => x.trim()); };
  const sqlBox = el('pre', { class: 'qslog', style: 'flex:1;height:auto;background:#fff;color:#0f172a' }), errBox = el('pre', { class: 'qslog', style: 'flex:1;height:auto;background:#fff;color:#7f1d1d' }), msg = el('span', { class: 'gmsg' });
  const sql = () => `CREATE TABLE ${name.value.trim().toUpperCase() || 'INF_…'} (\n${fields().map((f) => `  ${f.name} ${{ Texte: `VARCHAR(${f.len || 255})`, Entier: 'INTEGER', Décimal: `DECIMAL(${f.len || 10},${f.dec || 2})`, Date: 'DATE', Logique: 'BIT' }[f.type]}`).join(',\n')}\n)${key.value ? `;\nCREATE INDEX I_${name.value.trim().toUpperCase()}_KEY ON ${name.value.trim().toUpperCase()} (${key.value})` : ''}`;
  fileIn.addEventListener('change', async () => { const f = fileIn.files[0]; if (!f) return; text = await f.text(); src.value = f.name; const first = text.split(/\r?\n/)[0] || '';
    if (first.includes('\t')) delim.value = 'tab'; else if (first.split(';').length >= first.split(',').length) delim.value = ';'; else delim.value = ',';
    if (!name.value) name.value = 'INF_' + f.name.replace(/\.[^.]+$/, '').toUpperCase().replace(/[^A-Z0-9_]/g, '_'); msg.textContent = `${text.split(/\r?\n/).filter((l) => l.trim()).length} ligne(s) lue(s). Cliquez sur « Développe ».`; });
  name.addEventListener('change', async () => { const n = name.value.trim(); if (!/^INF_/i.test(n)) return; const r = await api('/api/inftable?name=' + encodeURIComponent(n)).catch(() => null);
    if (r && r.exists) { setFields(r.columns.map((c) => ({ name: c.name, type: /INT/i.test(c.type) ? 'Entier' : /REAL|DEC|NUM/i.test(c.type) ? 'Décimal' : 'Texte' }))); msg.textContent = `Table ${r.name} existante : ${r.count} ligne(s).`; } });
  const develop = () => { if (!text) return alertWin('Choisissez d’abord la source (Recherche…).'); const ls = text.split(/\r?\n/).filter((l) => l.trim()), h = split(ls[0]), body = ls.slice(1, 500).map(split);
    const isHead = h.every((x) => /^[A-Za-z_][\w ]*$/.test(x));
    setFields(h.map((x, i) => { const vals = (isHead ? body : [h, ...body]).map((r) => r[i] || ''), nonEmpty = vals.filter(Boolean), num = nonEmpty.length && nonEmpty.every((v) => /^-?\d+$/.test(v));
      return { name: isHead ? x.replace(/\W+/g, '_').toUpperCase() : 'CHAMP' + (i + 1), type: num ? 'Entier' : 'Texte', len: num ? 0 : Math.max(10, ...vals.map((v) => v.length)) }; }));
    if (!key.value) key.value = rows[0].n.value; msg.textContent = 'Champs proposés depuis la source : vérifiez-les puis « Test en cours » et « Création ».'; };
  const test = () => { const fs = fields(); if (!fs.length) return alertWin('Aucun champ défini.'); errs = []; const ls = text.split(/\r?\n/).filter((l) => l.trim());
    ls.forEach((l, i) => { const c = split(l); if (c.length !== fs.length) errs.push(`Ligne ${i + 1} : ${c.length} valeur(s) au lieu de ${fs.length}`); fs.forEach((f, k) => { const v = c[k] || '';
      if (f.type === 'Entier' && v && !/^-?\d+$/.test(v) && i > 0) errs.push(`Ligne ${i + 1}, ${f.name} : « ${v} » n’est pas un nombre entier`); if (f.type === 'Texte' && f.len && v.length > f.len) errs.push(`Ligne ${i + 1}, ${f.name} : texte trop long (${v.length} > ${f.len})`); }); });
    errBox.textContent = errs.slice(0, 1000).join('\n') || 'Aucune erreur.'; msg.textContent = errs.length ? `${errs.length} erreur(s) : voir Erreur.` : 'Test réussi : aucune erreur.'; if (errs.length) tab(2); };
  const create = async () => { const n = name.value.trim().toUpperCase(); if (!text) return alertWin('Choisissez d’abord la source (Recherche…).');
    const go = async (replace) => { try { const r = await jpost('/api/inftable/create', { name: n, key: key.value.trim(), fields: fields(), delimiter: delim.value, text, replace });
        msg.textContent = `Table ${r.name} créée : ${r.n} ligne(s).`; if (r.errors.length) { errBox.textContent = r.errors.map((e) => `Ligne ${e.line} : ${e.msg}`).join('\n'); } if (!dl.querySelector(`option[value="${r.name}"]`)) dl.append(el('option', { value: r.name })); }
      catch (e) { if (/existe déjà/.test(e.message)) confirmWin(`La table ${n} existe déjà. La remplacer par la source ?`, 'Remplacer', () => go(true)); else alertWin(e.message); } };
    go(false); };
  const efface = () => { const n = name.value.trim().toUpperCase(); if (!/^INF_/.test(n)) return alertWin('Choisissez la table à effacer.');
    confirmWin(`Effacer la table d’information ${n} et toutes ses données ?`, 'Effacer', async () => { try { await jpost('/api/inftable?name=' + encodeURIComponent(n), {}, 'DELETE'); msg.textContent = `Table ${n} effacée.`; setFields([]); const o = dl.querySelector(`option[value="${n}"]`); if (o) o.remove(); } catch (e) { alertWin(e.message); } }); };
  const P = [el('div', { class: 'qptw' }, grid), el('div', { class: 'qsw' }, sqlBox), el('div', { class: 'qsw' }, errBox)], box = el('div', { class: 'qsbox' }, P[0]);
  const tabs = ['📋 Définitions', '🗄 SQL', '❓ Erreur'].map((t, i) => el('button', { class: 'tab' + (i ? '' : ' on'), onclick: () => tab(i) }, t));
  const tab = (i) => { tabs.forEach((b, k) => b.classList.toggle('on', i === k)); if (i === 1) sqlBox.textContent = sql(); box.replaceChildren(P[i]); };
  makeWin(id, 'Création d’une table d’Information', el('div', { class: 'qsw' }, el('div', { class: 'tabs' }, ...tabs),
    el('div', { class: 'infh' }, el('div', { class: 'olr' }, el('b', {}, 'Source :'), src, el('button', { onclick: () => fileIn.click() }, 'Recherche…'), fileIn),
      el('div', { class: 'olr' }, el('b', { style: 'min-width:110px' }, 'Nom de la table :'), name, dl), el('div', { class: 'olr' }, el('b', { style: 'min-width:110px' }, 'Clé du champ :'), key, el('b', {}, 'Délimiteur :'), delim)),
    box, msg, el('div', { class: 'wbtns' }, el('button', { onclick: efface }, '🗑 Efface'), el('button', { onclick: develop }, '⇉ Développe'), el('button', { class: 'ok', onclick: create }, '✚ Création'), el('button', { onclick: test }, '✓ Test en cours'))),
    { w: 900, h: 620, x: 160, y: 20 });
}
// Outils › Table Information › Export / Import / Edition : grille éditable d'une table INF_… + navigateur, Exporter (CSV) et Importe
async function winInfEdit() {
  const id = 'infedit'; if (wins.has(id)) return makeWin(id);
  const tables = ((await api('/api/statdef?type=S').catch(() => ({}))).tables || []).filter((t) => /^INF_/i.test(t));
  const sel = el('select', { 'aria-label': 'Sélectionner la table d’informations' }, el('option', { value: '' }, ''), ...tables.map((t) => el('option', {}, t)));
  const find = el('input', { 'aria-label': 'Recherche', placeholder: '🔍 recherche', style: 'width:160px' }), body = el('div', { class: 'qptw infedit' }, el('p', { class: 'hint', style: 'text-align:center;margin-top:120px' }, '<No data to display>'));
  const info = el('span', { class: 'gmsg' }), fileIn = el('input', { type: 'file', accept: '.csv,.txt,.tsv', style: 'display:none' }), from = el('input', { readOnly: true, 'aria-label': 'Importe de', style: 'width:260px' });
  let data = null, cur = -1, off = 0;
  const LIM = 500;
  const draw = () => { if (!data) return; const t = el('table', { class: 'mini-table notr' }, el('thead', {}, el('tr', {}, el('th', {}, ''), ...data.columns.map((c) => el('th', {}, c)))),
      el('tbody', {}, ...data.rows.map((r, i) => el('tr', { class: i === cur ? 'on' : '', onclick: () => { cur = i; draw(); } }, el('td', {}, i === cur ? '▶' : ''),
        ...r.slice(1).map((v, k) => el('td', { contenteditable: i === cur ? 'true' : 'false', 'data-k': k, oninput: () => (dirty = true) }, v == null ? '' : String(v)))))));
    const sc = body.scrollTop; body.replaceChildren(t); body.scrollTop = sc; info.textContent = `${data.total.toLocaleString('fr-BE')} ligne(s)${data.total > LIM ? ` — ${off + 1} à ${Math.min(off + LIM, data.total)}` : ''}` + (cur >= 0 ? ` — ${TR_('ligne')} ${(off + cur + 1).toLocaleString('fr-BE')}` : '');
    // la ligne choisie (flèches, Premier / Dernier…) reste visible
    const on = t.querySelector('tbody tr.on'); if (on) on.scrollIntoView({ block: 'nearest' }); };
  let dirty = false;
  const reload = async () => { const n = sel.value; if (!n) { data = null; body.replaceChildren(el('p', { class: 'hint', style: 'text-align:center;margin-top:120px' }, '<No data to display>')); info.textContent = ''; return; }
    data = await api(`/api/inftable/rows?name=${encodeURIComponent(n)}&limit=${LIM}&offset=${off}&q=${encodeURIComponent(find.value)}`).catch((e) => { alertWin(e.message); return null; }); cur = data && data.rows.length ? Math.min(Math.max(cur, 0), data.rows.length - 1) : -1; dirty = false; draw(); };
  const rowVals = () => { const tr = body.querySelectorAll('tbody tr')[cur]; return Object.fromEntries(data.columns.map((c, k) => [c, tr.querySelector(`td[data-k="${k}"]`).textContent.trim()])); };
  const post = async () => { if (!data || cur < 0 || !dirty) return; const r = data.rows[cur], v = rowVals();
    try { if (r[0] == null) { const x = await jpost(`/api/inftable/row?name=${encodeURIComponent(sel.value)}`, v); r[0] = x.rowid; } else await jpost(`/api/inftable/row?name=${encodeURIComponent(sel.value)}&rowid=${r[0]}`, v, 'PUT');
      data.columns.forEach((c, k) => (r[k + 1] = v[c])); dirty = false; info.textContent = 'Ligne enregistrée.'; } catch (e) { alertWin(e.message); } };
  const nav = async (i) => { await post(); if (!data) return; if (i === 'first') { if (off) { off = 0; await reload(); } cur = 0; } else if (i === 'last') { const lo = Math.max(0, Math.floor((data.total - 1) / LIM) * LIM); if (lo !== off) { off = lo; await reload(); } cur = data.rows.length - 1; }
    else if (i === 'prev') { if (cur > 0) cur--; else if (off) { off -= LIM; await reload(); cur = data.rows.length - 1; } } else if (i === 'next') { if (cur < data.rows.length - 1) cur++; else if (off + LIM < data.total) { off += LIM; await reload(); cur = 0; } } draw(); };
  const B = (t, ic, fn) => el('button', { class: 'nvb', title: t, 'aria-label': t, onclick: fn }, ic);
  const navBar = el('div', { class: 'nvbar' }, B('Premier', '⏮', () => nav('first')), B('Précédent', '◀', () => nav('prev')), B('Suivant', '▶', () => nav('next')), B('Dernier', '⏭', () => nav('last')),
    B('Insérer', '+', async () => { await post(); if (!data) return; data.rows.splice(cur + 1, 0, [null, ...data.columns.map(() => '')]); cur++; dirty = true; draw(); }),
    B('Supprimer', '−', () => { if (!data || cur < 0) return; const r = data.rows[cur]; confirmWin('Supprimer cette ligne ?', 'Supprimer', async () => { if (r[0] != null) await jpost(`/api/inftable/row?name=${encodeURIComponent(sel.value)}&rowid=${r[0]}`, {}, 'DELETE'); data.rows.splice(cur, 1); data.total--; cur = Math.min(cur, data.rows.length - 1); draw(); }); }),
    B('Modifier', '✎', () => { const td = body.querySelector('tbody tr.on td[data-k="0"]'); if (td) td.focus(); }), B('Enregistrer', '✔', post), B('Annuler', '✖', () => { dirty = false; reload(); }), B('Rafraîchir', '⟳', reload));
  sel.addEventListener('change', () => { off = 0; cur = 0; reload(); }); let ft = null; find.addEventListener('input', () => { clearTimeout(ft); ft = setTimeout(() => { off = 0; reload(); }, 400); });
  fileIn.addEventListener('change', async () => { const f = fileIn.files[0]; if (!f || !sel.value) return; from.value = f.name; const text = await f.text();
    confirmWin(`Remplacer le contenu de ${sel.value} par ${f.name} ?`, 'Importe', async () => { try { const r = await jpost(`/api/inftable/import?name=${encodeURIComponent(sel.value)}`, { text }); info.textContent = `${r.n} ligne(s) importée(s)${r.header ? '' : ' (sans ligne d’en-tête : colonnes dans l’ordre)'}.`; off = 0; reload(); } catch (e) { alertWin(e.message); } }); fileIn.value = ''; });
  makeWin(id, 'Table d’information : Export / Import / Edition', el('div', { class: 'qsw' }, el('div', { class: 'olr infbar' }, el('b', {}, 'Sélectionner la table d’informations :'), sel, navBar, find), body, info,
    el('div', { class: 'infio' }, el('div', { class: 'olr' }, el('button', { onclick: () => { if (!sel.value) return alertWin('Choisissez d’abord la table.'); location.href = '/api/inftable/export?name=' + encodeURIComponent(sel.value); } }, '📤 Exporter'), el('span', {}, 'dans un fichier CSV (séparateur « ; »), téléchargé')),
      el('div', { class: 'olr' }, el('button', { onclick: () => { if (!sel.value) return alertWin('Choisissez d’abord la table.'); fileIn.click(); } }, '📥 Importe'), el('span', {}, 'De'), from, fileIn), el('span', { style: 'flex:1' }),
      el('button', { onclick: async () => { await post(); closeWin(id); } }, '✖ Fermer'))), { w: 1100, h: 640, x: 80, y: 20 });
}
// Outils › Table Information › Attribue les tables d'information : « Table Information pour champs » (C_SP1…20, L_SPEZ, P_DIPL_1…30 → INF_…)
async function winInfAssign() {
  const id = 'infassign'; if (wins.has(id)) return makeWin(id);
  const tables = ((await api('/api/statdef?type=S').catch(() => ({}))).tables || []).filter((t) => /^INF_/i.test(t)), cur = { ...(CONFIG.infmap || {}) };
  const F = [...Array.from({ length: 20 }, (_, i) => 'C_SP' + (i + 1)), 'L_SPEZ', ...Array.from({ length: 30 }, (_, i) => 'P_DIPL_' + (i + 1))];
  const sels = F.map((f) => [f, el('select', { 'aria-label': 'Table Info ' + f }, el('option', { value: '' }, ''), ...tables.map((t) => el('option', { selected: cur[f] === t }, t)))]);
  makeWin(id, 'Table Information pour champs', el('div', { class: 'qsw' }, el('div', { class: 'qptw', style: 'flex:1' }, el('table', { class: 'mini-table infas' }, el('thead', {}, el('tr', {}, el('th', {}, 'Champ'), el('th', {}, 'Table Info'))),
      el('tbody', {}, ...sels.map(([f, s]) => el('tr', {}, el('td', {}, f), el('td', {}, s)))))),
    el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: async () => { const m = Object.fromEntries(sels.filter(([, s]) => s.value).map(([f, s]) => [f, s.value]));
      try { await jpost('/api/config', { infmap: m }, 'PUT'); CONFIG.infmap = m; closeWin(id); } catch (e) { alertWin(e.message); } } }, '✔ OK'))), { w: 460, h: 680, x: 300, y: 10 });
}
// Outils › Mise à jour de la base de données statistiques : Swlstat.zip téléchargé du site de Swisslog par le serveur, puis converti (mdbtools)
let STATV = {}, CTRYV = {}; setTimeout(async () => { STATV = await api('/api/statdb/version').catch(() => ({})); CTRYV = ((await api('/api/ctry/update-online').catch(() => ({}))).version) || {}; }, 2500);
// Outils › Mise à jour de la table des pays : Swlctry.zip du site de Swisslog (table des pays de Swisslog, EI4KF)
async function ctryUpdateOnline() {
  const id = 'ctryupd'; if (wins.has(id)) return makeWin(id);
  const bar = el('div', { class: 'qsbar sgbar' }, el('div')), pct = el('div', { class: 'uplpct' }, '0%'), txt = el('div', { class: 'gmsg' });
  makeWin(id, 'Téléchargement de la liste des membres / références:Table des pays', el('div', { class: 'qsw statupd' }, el('div', { class: 'uplbar' }, bar, pct), txt), { w: 560, x: 340, y: 160 });
  try { await jpost('/api/ctry/update-online', {}); } catch (e) { txt.textContent = e.message; return; }
  const t = setInterval(async () => { const r = await api('/api/ctry/update-online').catch(() => null); const j = r && r.job; if (!j) return;
    bar.firstChild.style.width = j.pct + '%'; pct.textContent = j.pct + '%'; txt.textContent = j.error ? 'Erreur : ' + j.error : j.text || '';
    if (j.done || !wins.has(id)) { clearInterval(t); CTRYV = r.version || CTRYV; if (!j.error) { closeWin(id); const iw = 'ctryupdok';
      makeWin(iw, 'Information', el('div', {}, el('div', { class: 'msg' }, el('span', { style: 'font-size:26px;float:left;margin:0 12px 6px 0' }, 'ℹ️'), 'La table des pays a été mise à jour. Le log va se recharger à présent pour terminer la mise à jour.'),
        el('div', { class: 'wbtns', style: 'justify-content:center' }, el('button', { class: 'ok', onclick: () => { closeWin(iw); if (pref('saveOnQuit')) saveDesk(); location.reload(); } }, 'OK'))), { w: 560, x: 340, y: 180 }); } } }, 1000);
}
async function statUpdateOnline() {
  const id = 'statupd'; if (wins.has(id)) return makeWin(id);
  const bar = el('div', { class: 'qsbar sgbar' }, el('div')), pct = el('div', { class: 'uplpct' }, '0%'), txt = el('div', { class: 'gmsg' });
  makeWin(id, 'Téléchargement de la liste des membres / références:Base de données statistique', el('div', { class: 'qsw statupd' }, el('div', { class: 'uplbar' }, bar, pct), txt), { w: 560, x: 340, y: 160 });
  try { await jpost('/api/statdb/update-online', {}); } catch (e) { txt.textContent = e.message; return; }
  const t = setInterval(async () => { const s = await api('/api/statdb').catch(() => null); const j = s && s.job; if (!j) return;
    const p = j.phase === 'téléchargement' ? Math.max(5, j.pct) : j.phase === 'conversion' ? 20 + Math.round(j.pct * 0.7) : j.phase === 'copie' ? 95 : 100;
    bar.firstChild.style.width = p + '%'; pct.textContent = p + '%'; txt.textContent = j.error ? 'Erreur : ' + j.error : j.result || j.text || '';
    if (j.phase === 'terminé' || j.phase === 'erreur' || !wins.has(id)) { clearInterval(t); STATV = await api('/api/statdb/version').catch(() => STATV); memberDefs = null;
      if (j.phase === 'terminé') { closeWin(id); const iw = 'statupdok'; makeWin(iw, 'Information', el('div', {}, el('div', { class: 'msg' }, el('span', { style: 'font-size:26px;float:left;margin:0 12px 6px 0' }, 'ℹ️'), `${j.result || 'Base des statistiques mise à jour'}. Le log va se recharger à présent pour terminer la mise à jour.`),
        el('div', { class: 'wbtns', style: 'justify-content:center' }, el('button', { class: 'ok', onclick: () => { closeWin(iw); if (pref('saveOnQuit')) saveDesk(); location.reload(); } }, 'OK'))), { w: 560, x: 340, y: 180 }); } } }, 1000);
}
function simBadge() { let b = document.getElementById('simbadge'); if (!SIM || SIM.mode === 'real') { if (b) b.remove(); return; }
  if (!b) { b = el('span', { id: 'simbadge', title: 'Outils › Simulation Date / Heure', onclick: () => winSimDate() }); $('#titlebar').append(b); } b.textContent = `⏱ SIMULATION ${simDate().toISOString().slice(0, 16).replace('T', ' ')} UTC`; }
setInterval(simBadge, 1000);
function winSimDate() {
  const id = 'simdate'; if (wins.has(id)) return makeWin(id);
  const S0 = SIM || { mode: 'real', date: new Date().toISOString().slice(0, 10), start: '00:00:00', interval: '0:0:10', step: '0:15:0' };
  const d = el('input', { type: 'date', value: S0.date, 'aria-label': 'Simul. Date' }), st = el('input', { value: S0.start, 'aria-label': 'Heure début', style: 'width:90px' }), iv = el('input', { value: S0.interval, 'aria-label': 'Intervalle', style: 'width:90px' }), sp = el('input', { value: S0.step, 'aria-label': 'Pas', style: 'width:90px' });
  const R = (v, t) => { const r = el('input', { type: 'radio', name: 'simmode', value: v, checked: S0.mode === v }); return [r, el('label', { class: 'chk' }, r, ' ' + t)]; }, M = [R('manual', 'Manuel'), R('auto', 'Automatique'), R('real', 'Temps réel')];
  const title = el('span', { class: 'simt' }), apply = () => { const mode = M.find(([r]) => r.checked)[0].value; SIM = mode === 'real' ? null : { mode, date: d.value, start: st.value, interval: iv.value, step: sp.value, t0: Date.now() };
    try { if (SIM) sessionStorage.setItem('on6dplog.sim', JSON.stringify(SIM)); else sessionStorage.removeItem('on6dplog.sim'); } catch (_) {} simBadge(); title.textContent = fmtDate(simDate().toISOString().slice(0, 10)) + (SIM ? ' ' + simDate().toISOString().slice(11, 19) : ''); };
  [d, st, iv, sp, ...M.map(([r]) => r)].forEach((e) => e.addEventListener('change', apply)); apply();
  makeWin(id, 'Simulation Date / &Heure', el('div', { class: 'qsw simw' }, el('div', { class: 'simh' }, el('b', {}, 'Simulation Date /Heure :'), title),
    el('div', { class: 'simg' }, el('b', {}, 'Simul. Date :'), d, el('b', {}, 'Heure début :'), st, el('b', {}, 'Intervalle :'), iv, el('b', {}, 'Pas en HH:MM:SS :'), sp),
    el('fieldset', { class: 'uplf' }, el('legend', {}, 'Mode'), el('div', { class: 'olr', style: 'justify-content:space-around' }, ...M.map((x) => x[1]))),
    el('p', { class: 'hint' }, 'Manuel : l’heure des QSO reste à la date et l’heure de début. Automatique : elle part de là et avance du « Pas » toutes les « Intervalle » (secondes réelles). Temps réel : heure UTC normale. La simulation ne vaut que pour cet onglet.')),
    { w: 470, x: 320, y: 100 });
}
// Outils › Pour experts seulement › Ouvrir Stat BD (Swlstat.mdb) / Ouvre la table des pays (Swlctry.mdb) : sélecteur de fichier puis chargement sur le serveur
function openDbFile(kind) {
  const S2 = kind === 'stat', inp = el('input', { type: 'file', accept: '.mdb,.sqlite,.db', style: 'display:none' });
  inp.addEventListener('change', async () => { const f = inp.files[0]; if (!f) return;
    const id = 'dbopen', bar = el('div', { class: 'qsbar sgbar' }, el('div')), pct = el('div', { class: 'uplpct' }, ''), txt = el('div', { class: 'gmsg', style: 'text-align:center' }, `Envoi de ${f.name}…`);
    makeWin(id, S2 ? 'BD statistique' : 'Table des pays', el('div', { class: 'qsw statupd' }, txt, el('div', { class: 'uplbar' }, bar, pct)), { w: 520, x: 340, y: 160 });
    try {
      if (!S2) { await api('/api/ctry/source', { method: 'POST', body: f }); closeWin(id); infoWin(`Table des pays chargée depuis ${f.name}.`); return; }
      await api('/api/statdb/source?name=' + encodeURIComponent(f.name), { method: 'POST', body: f });
      const t = setInterval(async () => { const s = await api('/api/statdb').catch(() => null), j = s && s.job; if (!j) return; bar.firstChild.style.width = (j.phase === 'terminé' ? 100 : j.pct || 0) + '%'; pct.textContent = (j.phase === 'terminé' ? 100 : j.pct || 0) + '%';
        txt.textContent = j.error ? 'Erreur : ' + j.error : j.result || j.text || j.phase; if (j.phase === 'terminé' || j.phase === 'erreur') { clearInterval(t); memberDefs = null; if (j.phase === 'terminé') { closeWin(id); infoWin(`${j.result}.`); } } }, 1000);
    } catch (e) { txt.textContent = 'Erreur : ' + e.message; } });
  document.body.append(inp); inp.click(); setTimeout(() => inp.remove(), 60000);
}
// Outils › Pour experts seulement › Exécuter le script SQL : sur le carnet ouvert (SELECT → tableau ; autres instructions dans une transaction)
function winSqlScript(pick) {
  const id = 'sqlscript'; if (wins.has(id)) { makeWin(id); if (pick) wins.get(id).querySelector('input[type=file]').click(); return; }
  const ta = el('textarea', { class: 'cwini', spellcheck: 'false', 'aria-label': 'Script SQL', placeholder: "SELECT call, qso_date, band, mode FROM qso WHERE call LIKE 'ON4%' LIMIT 20" }), out = el('div', { class: 'qptw', style: 'flex:1;min-height:120px' }), msg = el('span', { class: 'gmsg' });
  const fileIn = el('input', { type: 'file', accept: '.sql,.txt', style: 'display:none', onchange: async () => { const f = fileIn.files[0]; if (f) { ta.value = await f.text(); msg.textContent = `Script ${f.name} chargé : vérifiez-le puis « Exécuter ».`; } fileIn.value = ''; } });
  const run = async () => { const sql = ta.value.trim(); if (!sql) return; const go = async () => { msg.textContent = 'Exécution…'; try { const r = await jpost('/api/sqlscript', { sql });
      if (r.rows) { out.replaceChildren(el('table', { class: 'mini-table' }, el('thead', {}, el('tr', {}, ...r.columns.map((c) => el('th', {}, c)))), el('tbody', {}, ...r.rows.map((x) => el('tr', {}, ...r.columns.map((c) => el('td', {}, x[c] == null ? '' : String(x[c])))))))); msg.textContent = `${r.rows.length} ligne(s)${r.rows.length >= 2000 ? ' (2000 premières)' : ''}.`; }
      else { out.replaceChildren(); msg.textContent = `Script exécuté : ${r.changes} ligne(s) modifiée(s).`; load(); } } catch (e) { msg.textContent = 'Erreur : ' + e.message; } };
    if (/^\s*(select|with|pragma)\b/i.test(sql)) go(); else warnYesNo('Ce script va modifier le carnet ' + S.info.db + '. Faites d’abord une sauvegarde (Fichier › Sauvegarde…). Exécuter maintenant ?', go); };
  makeWin(id, 'Exécuter le script SQL', el('div', { class: 'qsw' }, ta, el('div', { class: 'wbtns', style: 'justify-content:flex-start' }, el('button', { onclick: () => fileIn.click() }, '📂 Ouvrir un script…'), fileIn, el('button', { class: 'ok', onclick: run }, '▶ Exécuter'), msg), out,
    el('p', { class: 'hint' }, 'Les scripts .sql de Swisslog sont écrits pour Access : certaines instructions peuvent devoir être adaptées à SQLite. Table des QSO : qso (call, qso_date, time_on, band, freq, mode, rst_sent, rst_rcvd, name, qth, gridsquare, qsl_sent, qsl_rcvd, lotw_sent, lotw_rcvd, eqsl_sent, eqsl_rcvd, qsl_via, comment, extra…) ; callbook ; award_ctrl.')), { w: 900, h: 600, x: 140, y: 30 });
  if (pick) fileIn.click();
}
// petite fenêtre de progression « n/total » comme Swisslog, pour une tâche du serveur ; à la fin : message Information
// Outils › Mettre à jour information de diplômes (internet) : listes de membres / références (tables INF_…)
let AWINFO = null; setTimeout(() => loadAwinfo(), 1500);
function loadAwinfo() { return api('/api/awinfo').then((l) => (AWINFO = l)).catch(() => (AWINFO = [])); }
async function awinfoRun(tables, name) {
  try { const r = await jpost('/api/awinfo', tables ? { tables } : { all: true }); jobWin(name ? `Importation de la liste des membres ${name} vers la base` : 'Mettre à jour information de diplômes (internet)', r.id); setTimeout(loadAwinfo, 2000); }
  catch (e) { alertWin(e.message); } }
function jobWin(title, jobId) {
  const id = 'job' + jobId, bar = el('div', { class: 'qsbar sgbar' }, el('div')), pct = el('div', { class: 'uplpct' }, '0%'), cnt = el('div', { class: 'gmsg', style: 'text-align:center' });
  makeWin(id, title, el('div', { class: 'qsw statupd' }, cnt, el('div', { class: 'uplbar' }, bar, pct)), { w: 560, x: 320, y: 140 });
  const t = setInterval(async () => { const j = await api('/api/qslsync/job/' + jobId).catch(() => null); if (!j) return;
    bar.firstChild.style.width = j.pct + '%'; pct.textContent = j.pct + '%'; cnt.textContent = j.total ? `${(j.cnt || 0).toLocaleString('fr-BE')}/${j.total.toLocaleString('fr-BE')}` : '';
    if (j.done) { clearInterval(t); closeWin(id); loadAwinfo(); if (j.errors && j.errors.length) alertWin('Erreur : ' + j.errors[0].msg); else infoWin(j.result || 'Terminé.'); } }, 700);
}
// Outils › Résoudre les conflits de champ de statistique
async function winStatConflicts() {
  const id = 'statconf'; if (wins.has(id)) closeWin(id, true);
  const D = await api('/api/statconflicts').catch((e) => ({ error: e.message, priv: [], std: [], free: [] }));
  const fS = el('input', { readOnly: true, 'aria-label': 'Statistique' }), fC = el('input', { readOnly: true, 'aria-label': 'Champs actuel' }), fN = el('select', { 'aria-label': 'Nouveau champ' }, el('option', { value: '' }, ''), ...D.free.map((f) => el('option', {}, f)));
  const pick = (r) => { fS.value = r.name; fC.value = r.field; fN.value = r.proposed || ''; };
  const row = (r, isP) => el('tr', { class: isP ? 'clk' : '', onclick: isP ? () => pick(r) : null }, el('td', {}, r.name), el('td', {}, r.field), el('td', {}, r.proposed || ''), el('td', { style: 'white-space:pre-wrap;font-family:monospace;font-size:.85em' }, r.check || ''));
  const tb = el('tbody', {}, el('tr', { class: 'awg' }, el('td', { colspan: 4 }, '− Statistiques privées')), ...(D.priv.length ? D.priv.map((r) => row(r, true)) : [el('tr', {}, el('td', { colspan: 4 }, el('i', {}, 'Aucun conflit : vos statistiques privées n’utilisent aucun champ d’une statistique standard.')))]),
    el('tr', { class: 'awg' }, el('td', { colspan: 4 }, '− Statistique standard')), ...D.std.map((r) => row(r, false)));
  makeWin(id, 'Résoudre les conflits de champ de statistique', el('div', { class: 'qsw' },
    el('div', { class: 'qph', style: 'font-weight:600' }, 'Résolution des conflits de statistique. Vous avez des statistiques privées qui entrent en conflit avec les statistiques standards ou les conventions d’utilisation des champs. Vous pouvez résoudre ces conflits ainsi : 1.) Si une statistique standard existe pour votre statistique privée, déplacez les valeurs de votre champ privé vers le champ utilisé par la statistique standard, vous pouvez effacer votre statistique privée. 2.) Sinon, choisissez un champ libre (Nouveau champ) : « Modifier champ » y déplace les valeurs des QSO concernés (selon le Contrôler SQL) et met la statistique à jour.'),
    el('div', { class: 'qptw', style: 'flex:1' }, el('table', { class: 'mini-table' }, el('thead', {}, el('tr', {}, ...['Statistique', 'Champ act.', 'Champ prop. :', 'Contrôler SQL'].map((h) => el('th', {}, h)))), tb)),
    el('div', { class: 'olr awbar' }, el('b', {}, 'Statistique'), fS, el('b', {}, 'Champs actuel'), fC, el('b', {}, 'Nouveau champ'), fN),
    el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: () => { if (!fS.value || !fN.value) return alertWin('Cliquez sur une statistique privée et choisissez le nouveau champ.');
      warnYesNo(`Déplacer les valeurs de la statistique ${fS.value} du champ ${fC.value} vers ${fN.value} ? (faites d’abord une sauvegarde)`, async () => { try { const r = await jpost('/api/statconflicts', { name: fS.value, field: fN.value }); memberDefs = null; infoWin(`${r.name} : ${r.n} QSO déplacé(s) de ${r.from} vers ${r.to}.`); winStatConflicts(); } catch (e) { alertWin(e.message); } }); } }, 'Modifier champ'),
      el('span', { style: 'flex:1' }), el('button', { onclick: () => closeWin(id) }, 'Fermer'), el('button', { onclick: () => winHelp() }, '❓ Aide'))), { w: 760, h: 560, x: 240, y: 30 });
}
// message « Information » (ℹ️) comme Swisslog
// Options › Comptes des utilisateurs (inscriptions) : comptes inscrits sur la page de connexion, chacun avec son propre log
const ACC_ST = { email: 'Attente de l’e-mail', admin: 'À accepter', active: 'Actif', refused: 'Refusé', disabled: 'Désactivé', suspended: 'Suspendu (inactif)' };
// Options › Comptes des utilisateurs › « Ajouter un compte » : l'administrateur crée lui-même un compte, actif tout de suite
function winAccountAdd(done, smtp) {
  const id = 'accadd'; if (wins.has(id)) closeWin(id, true);
  const I = (a = {}) => el('input', { style: 'width:240px', ...a });
  const F = { call: I({ 'aria-label': 'Indicatif', style: 'width:140px' }), name: I({ 'aria-label': 'Nom et prénom' }), email: I({ type: 'email', 'aria-label': 'Adresse e-mail' }),
    grid: I({ 'aria-label': 'Locator', placeholder: 'facultatif', style: 'width:110px' }), password: I({ 'aria-label': 'Mot de passe', autocomplete: 'off', style: 'width:200px' }),
    lang: el('select', { 'aria-label': 'Langue' }, ...[['fr', 'Français'], ['nl', 'Nederlands'], ['en', 'English'], ['de', 'Deutsch'], ['es', 'Español'], ['it', 'Italiano'], ['pt', 'Português']].map(([v, t]) => el('option', { value: v }, t))),
    welcome: el('input', { type: 'checkbox', checked: !!smtp, disabled: !smtp }) };
  const gen = () => { const c = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789', r = crypto.getRandomValues(new Uint32Array(10)); F.password.value = [...r].map((x) => c[x % c.length]).join(''); };
  gen();
  const msg = el('span', { class: 'gmsg' });
  const row = (l, e, h) => el('div', { style: 'display:grid;grid-template-columns:150px auto 1fr;gap:8px;align-items:center;align-self:stretch' }, el('b', { style: 'text-align:right' }, l), e, el('span', { class: 'hint' }, h || ''));
  for (const k of ['call', 'grid']) F[k].addEventListener('input', () => { const p0 = F[k].selectionStart; F[k].value = F[k].value.toUpperCase(); F[k].setSelectionRange(p0, p0); });
  const ok = async () => { msg.textContent = 'Création…';
    try { const r = await jpost('/api/users/add', { call: F.call.value.trim().toUpperCase(), name: F.name.value, email: F.email.value, grid: F.grid.value.trim().toUpperCase(), password: F.password.value, lang: F.lang.value, welcome: F.welcome.checked });
      done(r.users); closeWin(id);
      infoWin(`Compte ${r.call} créé et actif.\n\n` + (r.mailed ? `L’e-mail de bienvenue est parti à ${F.email.value} (sans le mot de passe).\n\n` : F.welcome.checked ? 'L’e-mail de bienvenue n’a pas pu partir : voyez l’onglet Réglages (serveur d’envoi).\n\n' : '') +
        `Communiquez-lui son mot de passe vous-même : ${F.password.value}`); }
    catch (e) { msg.textContent = ''; alertWin(e.message); } };
  makeWin(id, 'Ajouter un compte',
    el('div', { class: 'qsw olf', style: 'gap:8px;padding:10px' },
      el('div', { class: 'qph' }, 'Le compte est actif tout de suite (pas de confirmation de l’e-mail ni d’acceptation). Il a son propre log, séparé du vôtre.'),
      row('Indicatif :', F.call), row('Nom et prénom :', F.name), row('Adresse e-mail :', F.email), row('Locator :', F.grid),
      row('Mot de passe :', el('span', { style: 'display:flex;gap:6px' }, F.password, el('button', { onclick: gen, title: 'Générer un autre mot de passe' }, '🎲')), '8 caractères minimum ; à lui communiquer vous-même'),
      row('Langue :', F.lang, 'langue de l’e-mail de bienvenue et du guide'),
      el('label', { class: 'chk', style: 'margin-left:158px;align-self:stretch' }, F.welcome, smtp ? ' Envoyer l’e-mail de bienvenue (lien de connexion, guide, premiers pas — sans le mot de passe)' : ' E-mail de bienvenue : serveur d’envoi pas configuré (onglet Réglages)'),
      el('div', { class: 'wbtns' }, msg, el('span', { style: 'flex:1' }), el('button', { class: 'ok', onclick: ok }, '✔ Créer le compte'), el('button', { onclick: () => closeWin(id) }, 'Annuler'))),
    { w: 640, h: 470 });
  setTimeout(() => F.call.focus(), 50);
}
async function winAccounts(tab = 'Comptes') {
  const id = 'accounts'; if (wins.has(id)) closeWin(id, true);
  let D; try { D = await api('/api/users'); } catch (e) { return alertWin(e.message); }
  let sel = null; const fdt = (d) => (d ? fmtDate(d.slice(0, 10)) + ' ' + d.slice(11, 16) : '');
  const tb = el('tbody'), info = el('span', { class: 'gmsg' });
  const draw = () => tb.replaceChildren(...(D.users.length ? D.users.map((u) => el('tr', { class: 'clk' + (sel === u.call ? ' on' : ''), onclick: () => { sel = u.call; draw(); } },
    el('td', { class: 'call' }, u.call), el('td', {}, u.name || ''), el('td', {}, u.email || ''), el('td', {}, u.grid || ''), el('td', {}, el('b', { class: 'acc-' + u.status }, ACC_ST[u.status] || u.status), u.admin ? el('b', { title: 'Co-administrateur : gère les inscriptions et les réglages du site' }, ' ★ admin') : ''),
    el('td', {}, fdt(u.created)), el('td', {}, fdt(u.last)), el('td', { class: 'c' }, u.running ? '●' : ''))) : [el('tr', {}, el('td', { colspan: 8 }, el('i', {}, 'Aucune inscription pour l’instant.')))]));
  draw();
  const act = async (action, extra = {}) => { if (!sel) return alertWin('Cliquez d’abord sur un compte dans la liste.');
    try { const r = await jpost('/api/users/action', { call: sel, action, ...extra }); D.users = r.users; if (action.startsWith('delete')) sel = null; draw(); info.textContent = 'Fait.'; } catch (e) { alertWin(e.message); } };
  const pwIn = el('input', { type: 'password', 'aria-label': 'Nouveau mot de passe', placeholder: 'nouveau mot de passe', autocomplete: 'new-password', style: 'width:170px' });
  const pAcc = el('div', { class: 'qsw', style: 'gap:8px' },
    el('div', { class: 'qph' }, 'Comptes créés avec le bouton « S’inscrire » de la page de connexion. Chaque inscrit a son propre log (dossier data/users/<indicatif>), séparé du vôtre : il ne voit jamais vos carnets.'),
    el('div', { class: 'qptw', style: 'flex:1' }, el('table', { class: 'mini-table notr' }, el('thead', {}, el('tr', {}, ...['Indicatif', 'Nom', 'E-mail', 'Locator', 'Statut', 'Inscrit le', 'Dernière connexion', 'En ligne'].map((h) => el('th', {}, h)))), tb)),
    el('div', { class: 'olr awbar' }, el('button', { class: 'ok', onclick: () => act('approve') }, '✔ Accepter'), el('button', { onclick: () => act('refuse') }, '✖ Refuser'),
      el('button', { onclick: () => act('disable') }, '⏸ Désactiver'), el('button', { onclick: () => act('enable') }, '▶ Réactiver'),
      el('span', { style: 'flex:1' }), pwIn, el('button', { onclick: () => { if (pwIn.value.length < 8) return alertWin('Mot de passe trop court (8 caractères minimum).'); act('password', { password: pwIn.value }); pwIn.value = ''; } }, '🔑 Changer le mot de passe')),
    el('div', { class: 'olr awbar' }, el('button', { class: 'ok', onclick: () => winAccountAdd((users) => { D.users = users; draw(); }, D.smtp) }, '➕ Ajouter un compte'), el('button', { onclick: () => sel && warnYesNo(`Supprimer le compte ${sel} ? Son log (dossier data/users/${sel}) est gardé sur le serveur.`, () => act('delete')) }, '🗑 Supprimer le compte'),
      el('button', { onclick: () => sel && warnYesNo(`Supprimer le compte ${sel} ET tout son log (carnets, réglages) ? C’est définitif.`, () => act('deleteData')) }, '🗑 Supprimer le compte et son log'), el('span', { style: 'flex:1' }), info),
    // co-administrateurs : nommés par le propriétaire seulement
    S.info && S.info.coadmin ? el('div', { class: 'hint' }, 'Vous êtes co-administrateur : vous gérez les inscriptions et les réglages du site, mais pas votre propre compte ni ceux des autres administrateurs.')
      : el('div', { class: 'olr awbar' }, el('button', { title: 'Le compte choisi gère aussi les inscriptions et les réglages du site (son log reste le sien ; il ne voit jamais vos carnets)', onclick: () => { const u = D.users.find((x) => x.call === sel); if (!u) return alertWin('Cliquez d’abord sur un compte dans la liste.');
          if (u.admin) return act('unadmin'); warnYesNo(`Nommer ${sel} co-administrateur ? Il pourra accepter, refuser, désactiver et supprimer les comptes inscrits, voir leurs nom, indicatif et e-mail, recevoir les e-mails d’inscription et changer les réglages du site (SMTP compris). Il ne verra pas vos carnets.`, () => act('admin')); } }, '★ Co-administrateur oui / non'),
        el('span', { class: 'hint' }, 'gère les inscriptions et les réglages du site ; ne voit pas vos carnets')));
  // réglages : inscriptions, e-mail de l'administrateur, serveur d'envoi (SMTP)
  const C = D.conf, S2 = C.smtp || {}, inp = (v, a = {}) => el('input', { value: v || '', ...a });
  const R = { open: el('input', { type: 'checkbox', checked: C.open }), approval: el('input', { type: 'checkbox', checked: C.approval }), adminEmail: inp(C.adminEmail, { type: 'email', 'aria-label': 'E-mail de l’administrateur', style: 'width:260px' }), idleDays: inp(String(C.idleDays ?? 30), { type: 'number', min: 0, 'aria-label': 'Suspendre après (jours sans activité)', style: 'width:80px' }),
    host: inp(S2.host || 'send.one.com', { 'aria-label': 'Serveur SMTP', placeholder: 'ex. send.one.com', style: 'width:260px' }), port: inp(S2.port || '465', { 'aria-label': 'Port', style: 'width:80px' }),
    secure: el('select', { 'aria-label': 'Sécurité' }, ...[['ssl', 'SSL/TLS (port 465)'], ['starttls', 'STARTTLS (port 587)'], ['none', 'Aucune (port 25)']].map(([v, t]) => el('option', { value: v, selected: (S2.secure || 'ssl') === v }, t))),
    user: inp(S2.user, { 'aria-label': 'Utilisateur SMTP', autocomplete: 'off', style: 'width:260px' }), password: el('input', { type: 'password', 'aria-label': 'Mot de passe SMTP', autocomplete: 'new-password', placeholder: S2.hasPassword ? '●●●●●●●● (enregistré)' : '', style: 'width:260px' }),
    from: inp(S2.from, { type: 'email', 'aria-label': 'Adresse de l’expéditeur', placeholder: 'ex. on6dp@on6dp.be', style: 'width:260px' }), fromName: inp(S2.fromName || 'SWISSLOG Web', { 'aria-label': 'Nom de l’expéditeur', style: 'width:260px' }) };
  const st = el('span', { class: 'gmsg' }, D.smtp ? 'Serveur d’envoi configuré.' : 'Serveur d’envoi pas encore configuré : sans lui, pas d’e-mail de confirmation (les comptes passent directement en « À accepter »).');
  const row = (l, e, hint) => el('div', { class: 'olr' }, el('b', {}, l), e, hint ? el('span', { class: 'hint' }, hint) : '');
  const save = async () => { try { const r = await jpost('/api/users/conf', { open: R.open.checked, approval: R.approval.checked, adminEmail: R.adminEmail.value, idleDays: R.idleDays.value,
      smtp: { host: R.host.value, port: R.port.value, secure: R.secure.value, user: R.user.value, password: R.password.value, from: R.from.value, fromName: R.fromName.value } }, 'PUT');
    D.conf = r.conf; D.smtp = r.smtp; R.password.value = ''; R.password.placeholder = r.conf.smtp.hasPassword ? '●●●●●●●● (enregistré)' : ''; st.textContent = r.smtp ? 'Enregistré. Serveur d’envoi configuré.' : 'Enregistré (serveur d’envoi incomplet).'; } catch (e) { alertWin(e.message); } };
  const pConf = el('div', { class: 'qsw olf', style: 'align-items:stretch;gap:8px;margin-top:6px;padding-bottom:8px' },
    el('label', { class: 'chk' }, R.open, ' Inscriptions ouvertes (bouton « S’inscrire » sur la page de connexion)'),
    el('label', { class: 'chk' }, R.approval, ' Mon accord est nécessaire avant qu’un compte soit actif (après la confirmation de l’e-mail)'),
    row('E-mail de l’administrateur :', R.adminEmail, 'reçoit un e-mail à chaque inscription à accepter'),
    row('Suspendre un compte après :', R.idleDays, 'jours sans aucune activité (0 = jamais) ; Réactiver dans l’onglet Comptes'),
    el('h4', { style: 'margin:8px 0 0' }, 'Serveur d’envoi des e-mails (SMTP)'),
    row('Serveur :', R.host, 'one.com : send.one.com'), row('Port :', R.port), row('Sécurité :', R.secure), row('Utilisateur :', R.user, 'en général l’adresse e-mail complète'),
    row('Mot de passe :', R.password, 'gardé sur le serveur, jamais réaffiché'), row('Expéditeur :', R.from), row('Nom de l’expéditeur :', R.fromName), st);
  // boutons de l'onglet Réglages : dans la barre du bas de la fenêtre (toujours visibles)
  const testTo = el('input', { type: 'email', 'aria-label': 'Envoyer l’essai à', placeholder: C.adminEmail || 'adresse', value: C.adminEmail || '', style: 'width:200px' });
  const confBtns = el('span', { style: 'display:flex;gap:8px' }, el('button', { class: 'ok', onclick: save }, '💾 Enregistrer'),
    el('span', { class: 'olr' }, el('b', {}, 'à :'), testTo), el('button', { onclick: async () => { await save(); st.textContent = 'Envoi de l’e-mail d’essai…'; try { const r = await jpost('/api/users/testmail', { to: testTo.value.trim(), lang: langCode() }); st.textContent = `E-mail d’essai envoyé à ${r.to} — réponse du serveur : ${r.reply || 'OK'}. S’il n’arrive pas, regardez dans les courriers indésirables.`; } catch (e) { st.textContent = 'Échec : ' + e.message; } } }, '✉ Envoyer un e-mail d’essai'));
  const panes = { 'Comptes': pAcc, 'Réglages': pConf }, box = el('div', { style: 'flex:1;min-height:0;display:flex;flex-direction:column;overflow:auto' }), slot = el('span');
  const tabs = el('div', { class: 'tabs' }), show = (k) => { box.replaceChildren(panes[k]); slot.replaceChildren(k === 'Réglages' ? confBtns : ''); tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.t === k)); };
  for (const k of Object.keys(panes)) tabs.append(el('button', { class: 'tab', 'data-t': k, onclick: () => show(k) }, k));
  makeWin(id, 'Comptes des utilisateurs (inscriptions)', el('div', { class: 'qsw', style: 'height:100%' }, tabs, box, el('div', { class: 'wbtns' }, slot, el('span', { style: 'flex:1' }), el('button', { onclick: () => closeWin(id) }, 'Fermer'))), { w: 900, h: 600, x: 160, y: 30 });
  show(tab);
}
// Fichier › Synchroniser avec Swisslog (PC) : clé de synchronisation + programme pour Windows (dans les deux sens)
async function winPcSync() {
  const id = 'pcsync'; if (wins.has(id)) closeWin(id, true);
  let C; try { C = await api('/api/sync/status'); } catch (e) { return alertWin(e.message); }
  const fdt = (d) => (d ? new Date(d).toLocaleString('fr-BE') : '—');
  const mdb = el('input', { value: store.get('pcsyncMdb', 'C:\\Swisslog5\\ON6DP.mdb'), 'aria-label': 'Base Swisslog sur le PC', style: 'width:340px' });
  const dir = el('input', { value: store.get('pcsyncDir', 'C:\\Swisslog5\\A-importer-de-SWISSLOG-Web'), 'aria-label': 'Dossier des fichiers ADIF à importer', style: 'width:340px' });
  const every = el('input', { type: 'number', min: 1, value: store.get('pcsyncEvery', 5), 'aria-label': 'Toutes les (minutes)', style: 'width:70px' });
  const st = el('div', { class: 'gmsg' }), row = (l, e, h) => el('div', { class: 'olr' }, el('b', {}, l), e, h ? el('span', { class: 'hint' }, h) : '');
  const dl = async () => {
    store.set('pcsyncMdb', mdb.value.trim()); store.set('pcsyncDir', dir.value.trim()); store.set('pcsyncEvery', +every.value || 5);
    const go = async () => { try { const k = await jpost('/api/sync/key', {});
        const r = await fetch('/api/sync/agent', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: k.key, mdb: mdb.value.trim(), dir: dir.value.trim(), every: every.value }) });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
        const a = el('a', { href: URL.createObjectURL(await r.blob()), download: 'SWISSLOG-Web-Sync.zip' }); document.body.append(a); a.click(); a.remove();
        st.textContent = `SWISSLOG-Web-Sync.zip ${t('téléchargé')} (${t('carnet')} ${k.carnet}) : ${t('décompressez-le sur le PC et lisez LISEZMOI.txt')}.`; winPcSync(); } catch (e) { alertWin(e.message); } };
    if (C.hasKey) warnYesNo('Une clé existe déjà : en créer une nouvelle désactive l’ancienne (le programme déjà installé sur le PC devra être remplacé par ce nouveau téléchargement). Continuer ?', go); else go(); };
  makeWin(id, 'Synchroniser avec Swisslog (PC)', el('div', { class: 'qsw', style: 'gap:8px' },
    el('div', { class: 'qph' }, 'Synchronisation dans les deux sens entre Swisslog sur votre PC (Windows) et ce log en ligne. Un petit programme pour Windows, à télécharger ici, tourne sur le PC toutes les X minutes :'),
    el('ul', { class: 'hint', style: 'margin:0 0 0 18px' }, el('li', {}, el('b', {}, 'PC → en ligne : '), 'les nouveaux QSO de votre base Swisslog (.mdb) sont ajoutés ici, sans doublon.'),
      el('li', {}, el('b', {}, 'en ligne → PC : '), 'les QSO faits ici (ou reçus de WSJT-X, N1MM…) arrivent dans un fichier ADIF sur le PC, à importer dans Swisslog (Fichier › Importation › ADIF) ; une bulle Windows prévient.'),
      el('li', {}, el('b', {}, 'LoTW : '), 'les QSO à envoyer sont signés et envoyés avec TQSL du PC (à activer dans Outils › Synchronisation LOTW › Configuration).'),
      el('li', {}, el('b', {}, 'Mise à jour : '), 'le programme se met à jour tout seul (à partir de sa version 2).')),
    el('div', { class: 'olf', style: 'align-items:stretch;gap:6px' },
      row('Base Swisslog sur le PC :', mdb, 'fichier .mdb de votre carnet Swisslog'), row('Fichiers ADIF à importer :', dir, 'dossier sur le PC'), row('Synchroniser toutes les :', every, 'minutes')),
    el('div', { class: 'olr awbar', style: 'flex-wrap:wrap' }, el('b', {}, 'État : '),
      el('span', {}, C.hasKey ? `${t('clé active depuis le')} ${fdt(C.created)} — ${t('carnet')} ${C.carnet}` : 'pas encore de clé'),
      el('span', { style: 'flex-basis:100%' }, `${t('Dernier envoi du PC')} : ${fdt(C.lastPush)} (${C.pushed || 0} ${t('QSO reçus au total')}) — ${t('dernière demande du PC')} : ${fdt(C.lastPull)} (${C.pulled || 0} ${t('QSO envoyés au PC')})`),
      el('span', { style: 'flex-basis:100%;' + (C.lastStatus ? '' : 'color:#dc2626') }, C.lastStatus ? `${t('Statuts QSL / LoTW / eQSL repris de Swisslog')} : ${fdt(C.lastStatus)} (${C.statusUpdated || 0} ${t('QSO mis à jour au total')})` : t('Statuts QSL / LoTW / eQSL : jamais reçus — le programme du PC est encore une ancienne version (1 ou 2). Téléchargez « Programme seul (mise à jour) », décompressez-le par-dessus le dossier du PC, puis lancez Desinstaller-synchro.cmd et Installer-synchro-automatique.cmd'))),
    el('div', { class: 'hint', style: 'margin:0' }, el('b', {}, 'Confirmations en ligne → Swisslog : '), C.lastConfirms ? `${fdt(C.lastConfirms)} — ${C.confirmsSet || 0} QSO cochés dans Swisslog au total` + (C.confirmsLast ? ` (dernier passage : ${C.confirmsLast.set} cochés, ${C.confirmsLast.already} déjà cochés, ${C.confirmsLast.missing} introuvables sur le PC)` : '') + (C.confirmsWaiting ? ` — encore ${C.confirmsWaiting} à traiter` : '') : 'pas encore (programme du PC version 6 ou plus, mis à jour tout seul)'),
    C.confirmsMissingSample && C.confirmsMissingSample.length ? el('details', { class: 'hint' }, el('summary', {}, el('b', {}, `${C.confirmsMissing || C.confirmsMissingSample.length} confirmation(s) introuvable(s) sur le PC`), ' (30 premières)'),
      el('div', { style: 'font-family:monospace;font-size:12px;white-space:pre-wrap' }, C.confirmsMissingSample.map((x) => `${x.call || '?'} ${x.date || ''} ${String(x.time || '').slice(0, 5)} ${x.band || ''} ${x.kind} → ${x.why}`).join('\n'))) : '',
    C.statusSample && C.statusSample.length ? el('details', { class: 'hint' }, el('summary', {}, el('b', {}, t('Derniers QSO reçus du PC pour les statuts')), C.statusLast ? ` — ${C.statusLast.compared} ${t('comparés')}, ${C.statusLast.updated} ${t('mis à jour')}, ${C.statusLast.unknown} ${t('inconnus en ligne')}` : ''),
      el('div', { style: 'font-family:monospace;font-size:12px;white-space:pre-wrap' }, C.statusSample.map((r) => Object.entries(r).map(([k, v]) => `${k}=${v}`).join('  ')).join('\n'))) : '',
    st,
    el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: dl }, C.hasKey ? '⬇ Nouvelle clé + télécharger le programme' : '⬇ Créer la clé et télécharger le programme'),
      C.hasKey ? el('a', { class: 'btn', href: '/api/sync/program', download: 'SWISSLOG-Web-Sync-programme.zip', title: 'Seulement le programme, sans config.json : votre clé et vos réglages du PC sont gardés. À décompresser par-dessus l’ancien dossier.' }, '⬇ Programme seul (mise à jour)') : '',
      C.hasKey ? el('button', { onclick: () => warnYesNo('Supprimer la clé ? Le programme du PC ne pourra plus se synchroniser.', async () => { await jpost('/api/sync/key', {}, 'DELETE'); winPcSync(); }) }, '🗑 Supprimer la clé') : '',
      el('span', { style: 'flex:1' }), el('button', { onclick: () => closeWin(id) }, 'Fermer'))), { w: 860, h: 520, x: 180, y: 40 });
}
// Fichier › Synchroniser avec Ultimate Remote : clé que Ultimate Remote utilise pour relever les QSO de ce log
// Fichier › Programmes externes (API) : clé et mode d'emploi pour qu'un logiciel (JTDX-ON, script…) envoie ses QSO en ADIF
// Fichier › Synchroniser avec un SWISSLOG Web en ligne : ce log (ex. SWISSLOG Web installé sur le PC) ↔ swisslog.on6dp.be
async function winMirror() {
  const id = 'mirror'; if (wins.has(id)) closeWin(id, true);
  let C; try { C = await api('/api/mirror/status'); } catch (e) { return alertWin(e.message); }
  const fdt = (d) => (d ? new Date(d).toLocaleString('fr-BE') : '—');
  const url = el('input', { value: C.url || 'https://swisslog.on6dp.be', 'aria-label': 'Adresse du log en ligne', style: 'width:340px' });
  const key = el('input', { type: 'password', autocomplete: 'off', placeholder: C.hasKey ? '●●●●●● (enregistrée)' : TR_('collez la clé ici'), 'aria-label': 'Clé du log en ligne', style: 'width:340px' });
  const act = el('input', { type: 'checkbox', checked: C.active !== false && !!C.hasKey }), all = el('input', { type: 'checkbox', checked: C.pullAll !== false }), ex = el('input', { type: 'checkbox', checked: !!C.pushExisting });
  const mins = el('input', { type: 'number', min: 1, max: 60, value: C.minutes || 1, style: 'width:60px', 'aria-label': 'Minutes' });
  // aucun carnet par défaut : il faut choisir (sinon un nouveau carnet OP0P se remplirait avec le log ON6DP)
  const carnetSel = el('select', { 'aria-label': 'Carnet synchronisé' }, el('option', { value: '', selected: !C.carnet }, '— ' + TR_('choisissez le carnet') + ' —'), ...(C.carnets || []).map((n) => el('option', { value: n, selected: n === C.carnet }, n)));
  const errTxt = (e) => (!e ? '' : e.code === 'nocarnet' ? TR_('Choisissez le carnet à synchroniser (Carnet :)') : e.code === 'call' ? `${TR_('Le carnet')} ${e.carnet} ${TR_('est celui de')} ${e.local}, ${TR_('le log en ligne est celui de')} ${e.remote} : ${TR_('choisissez le bon carnet (Carnet :)')}` : (e.msg || e.error || ''));
  const st = el('div', { class: 'gmsg' }), box = el('div', {});
  const show = (c) => { const L = c.last || {};
    box.replaceChildren(el('div', { class: 'olr awbar', style: 'flex-wrap:wrap' }, el('b', {}, 'État : '),
      el('span', {}, c.active && c.hasKey ? TR_('active') + ` — ${TR_('toutes les')} ${c.minutes || 1} min` : TR_('arrêtée')),
      el('span', { style: 'flex-basis:100%' }, `${TR_('Dernier passage')} : ${fdt(L.at)} — ${L.pulled || 0} ${TR_('reçus')}, ${L.pushed || 0} ${TR_('envoyés')}, ${L.dups || 0} ${TR_('doublons ignorés')}`),
      L.files && L.files.length ? el('span', { style: 'flex-basis:100%' }, `${TR_('Tables de référence reçues')} : ${L.files.join(', ')}`) : '', L.filesError ? el('span', { style: 'flex-basis:100%;color:#b45309' }, `${TR_('Tables de référence')} : ${L.filesError}`) : '',
      el('span', { style: 'flex-basis:100%' }, `${TR_('Au total')} : ${c.pulledTotal || 0} ${TR_('reçus du log en ligne')}, ${c.pushedTotal || 0} ${TR_('envoyés au log en ligne')} — ${TR_('carnet')} ${c.carnet ? c.carnet + ' : ' + (c.local || 0).toLocaleString('fr-BE') + ' QSO' : '—'}`),
      c.lastError ? el('span', { style: 'flex-basis:100%;color:#b91c1c;font-weight:700' }, `✖ ${fdt(c.lastError.at)} : ${errTxt(c.lastError)}`) : '')); };
  show(C);
  const save = async (extra = {}) => { const r = await jpost('/api/mirror/conf', { url: url.value, key: key.value, carnet: carnetSel.value, active: act.checked, pullAll: all.checked, pushExisting: ex.checked, minutes: +mins.value, ...extra }); key.value = ''; key.placeholder = r.hasKey ? '●●●●●● (enregistrée)' : TR_('collez la clé ici'); return r; };
  const refresh = async () => { try { show(await api('/api/mirror/status')); } catch (_) {} };
  makeWin(id, 'Synchroniser avec un SWISSLOG Web en ligne', el('div', { class: 'qsw', style: 'gap:8px' },
    el('div', { class: 'qph' }, 'Ce log et un SWISSLOG Web en ligne (par ex. swisslog.on6dp.be) s’échangent leurs nouveaux QSO, toutes les minutes.'),
    el('div', { class: 'olf', style: 'align-items:stretch;gap:6px' },
      el('div', { class: 'olr' }, el('b', { style: 'min-width:150px' }, 'Adresse :'), url),
      el('div', { class: 'olr' }, el('b', { style: 'min-width:150px' }, 'Clé :'), key, el('button', { title: TR_('Afficher / cacher ce que vous tapez'), onclick: (ev) => { key.type = key.type === 'password' ? 'text' : 'password'; ev.currentTarget.classList.toggle('on'); } }, '👁')),
      el('div', { class: 'olr' }, el('b', { style: 'min-width:150px' }, 'Carnet :'), carnetSel, el('span', { class: 'hint' }, TR_('toujours celui-ci, même si un autre carnet est ouvert'))),
      el('div', { class: 'olr' }, el('b', { style: 'min-width:150px' }, 'Toutes les :'), mins, el('span', {}, 'minute(s)'))),
    el('p', { class: 'hint' }, 'La clé se crée sur le log en ligne : Fichier › Programmes externes (API) — tapez un nom (ex. PC) puis « Créer une clé » ; les clés des autres programmes (JTDX-ON…) restent valables.'),
    el('label', { class: 'chk' }, act, ' ', el('b', {}, 'Synchronisation automatique active')),
    el('label', { class: 'chk' }, all, ' ' + TR_('Au premier passage : recevoir tout le log en ligne (sinon seulement les nouveaux QSO)')),
    el('label', { class: 'chk' }, ex, ' ' + TR_('Au premier passage : envoyer aussi les QSO déjà dans ce log (sinon seulement les nouveaux)')),
    el('ul', { class: 'hint', style: 'margin:0 0 0 18px' },
      el('li', {}, 'Les doublons (même indicatif, date et bande à 2 minutes près) sont ignorés des deux côtés.'),
      el('li', {}, 'Les QSO faits ici partent ensuite vers LoTW, eQSL, Club Log… par le log en ligne, selon ses réglages : ne réglez pas aussi l’envoi automatique ici.'),
      el('li', {}, 'Les modifications, suppressions et confirmations reçues plus tard ne sont pas recopiées.'),
      el('li', {}, 'Les tables de référence du log en ligne (statistiques et listes de membres des clubs, table des pays de Swisslog, cty.dat) sont recopiées au premier passage, puis une fois par jour.')),
    box, st,
    el('div', { class: 'wbtns' },
      el('button', { onclick: async () => { st.textContent = TR_('Enregistrement…'); try { await save(); st.textContent = TR_('Test de la connexion…'); const r = await jpost('/api/mirror/test', {}); st.textContent = r.error ? '✖ ' + r.error : `✔ ${TR_('Connexion réussie')} : ${r.call} — ${TR_('carnet')} ${r.carnet}, SWISSLOG Web ${r.version}`; refresh(); } catch (e) { st.textContent = '✖ ' + TR_(e.message); } } }, '🧪 ' + TR_('Tester')),
      el('button', { onclick: async (ev) => { ev.currentTarget.disabled = true; st.textContent = TR_('Synchronisation en cours… (le premier passage d’un gros log prend quelques minutes)'); try { await save(); const r = await jpost('/api/mirror/run', {}); st.textContent = r.error ? '✖ ' + errTxt(r) : `✔ ${r.pulled} ${TR_('reçus')}, ${r.pushed} ${TR_('envoyés')}, ${r.dups} ${TR_('doublons ignorés')}`; } catch (e) { st.textContent = '✖ ' + TR_(e.message); } ev.currentTarget.disabled = false; refresh(); } }, '⟳ ' + TR_('Synchroniser maintenant')),
      el('button', { title: TR_('Reprendre depuis le début au prochain passage (selon les deux cases « Au premier passage »)'), onclick: () => warnYesNo(TR_('Recommencer la synchronisation depuis le début ? Les QSO déjà présents ne sont pas dupliqués.'), async () => { try { await save({ restart: true }); st.textContent = TR_('Sera refait au prochain passage.'); refresh(); } catch (e) { alertWin(e.message); } }) }, '↺ ' + TR_('Recommencer')),
      el('span', { style: 'flex:1' }),
      el('button', { class: 'ok', onclick: async () => { try { await save(); closeWin(id); } catch (e) { alertWin(TR_(e.message)); } } }, '✔ OK'))), { w: 640, x: 300, y: 60 });
}
async function winExtApi() {
  const id = 'extapi'; if (wins.has(id)) closeWin(id, true);
  let C; try { C = await api('/api/ext/status'); } catch (e) { return alertWin(e.message); }
  const fdt = (d) => (d ? new Date(d).toLocaleString('fr-BE') : '—');
  const st = el('div', { class: 'gmsg' });
  const ro = (v, w) => el('input', { value: v, readonly: true, style: `width:${w}px;font-family:monospace`, onfocus: (e) => e.target.select() });
  const copy = (inp) => el('button', { title: 'Copier', onclick: async () => { try { await navigator.clipboard.writeText(inp.value); } catch (_) { inp.select(); document.execCommand('copy'); } st.textContent = TR_('Copié.'); } }, '📋');
  const url = ro(location.origin + '/api/ext/qso', 420), ping = ro(location.origin + '/api/ext/ping', 420);
  const keyBox = el('div', { class: 'olr', hidden: true });
  // une clé par programme (JTDX-ON, SWISSLOG Web du PC…) : chacune se crée et se supprime sans déranger les autres
  const kname = el('input', { placeholder: TR_('nom (ex. JTDX-ON, PC)'), 'aria-label': 'Nom de la nouvelle clé', style: 'width:200px', maxlength: 30 });
  const make = async () => { try { const k = await jpost('/api/ext/key', { name: kname.value }); const inp = ro(k.key, 470);
      keyBox.replaceChildren(el('b', {}, k.name + ' :'), inp, copy(inp)); keyBox.hidden = false; inp.focus(); kname.value = ''; C.keys = k.keys; drawKeys();
      st.replaceChildren(el('b', { style: 'color:#dc2626' }, 'Copiez la clé maintenant : elle n’est affichée qu’une fois.'), ' ', el('span', {}, 'Collez-la dans le programme qui envoie les QSO.')); } catch (e) { alertWin(e.message); } };
  const keysBox = el('div', {});
  const drawKeys = () => { const L = C.keys || [];
    keysBox.replaceChildren(L.length ? el('table', { class: 'mini-table' }, el('thead', {}, el('tr', {}, ...['Programme', 'Créée le', 'Dernier usage', 'QSO ajoutés', ''].map((h) => el('th', {}, h)))),
      el('tbody', {}, ...L.map((k) => el('tr', {}, el('td', {}, el('b', {}, k.name)), el('td', {}, fdt(k.created)), el('td', {}, fdt(k.lastUse) + (k.lastFrom ? ' (' + k.lastFrom + ')' : '')), el('td', { class: 'r' }, String(k.added || 0)),
        el('td', {}, el('button', { title: TR_('Renommer'), onclick: async () => { const nn = prompt(TR_('Nouveau nom :'), k.name); if (!nn) return; try { C.keys = (await jpost('/api/ext/key', { id: k.id, name: nn }, 'PUT')).keys; drawKeys(); } catch (e) { alertWin(e.message); } } }, '✎'),
          el('button', { title: TR_('Supprimer cette clé'), onclick: () => warnYesNo(`${TR_('Supprimer la clé')} « ${k.name} » ? ${TR_('Le programme qui l’utilise ne pourra plus envoyer ni relever de QSO ; les autres clés restent valables.')}`, async () => { try { C.keys = (await jpost('/api/ext/key?id=' + encodeURIComponent(k.id), {}, 'DELETE')).keys; drawKeys(); } catch (e) { alertWin(e.message); } }) }, '🗑'))))))
      : el('p', { class: 'hint' }, TR_('Aucune clé pour l’instant.'))); };
  drawKeys();
  const pre = (t) => el('pre', { style: 'margin:0;padding:8px 10px;border-radius:8px;background:#0f172a;color:#e2e8f0;font:12px/1.45 ui-monospace,Consolas,monospace;white-space:pre-wrap;user-select:all' }, t);
  makeWin(id, 'Programmes externes (API)', el('div', { class: 'qsw', style: 'gap:8px' },
    el('div', { class: 'qph' }, 'Un logiciel de trafic (JTDX-ON, un script…) peut envoyer ses QSO à ce log par internet, en ADIF :'),
    el('div', { class: 'olf', style: 'align-items:stretch;gap:6px' },
      el('div', { class: 'olr' }, el('b', {}, 'Adresse (POST) :'), url, copy(url)),
      el('div', { class: 'olr' }, el('b', {}, 'Test (GET) :'), ping, copy(ping))),
    el('ul', { class: 'hint', style: 'margin:0 0 0 18px' },
      el('li', {}, el('b', {}, 'Authentification : '), 'en-tête ', el('code', {}, 'Authorization: Bearer <clé>'), ' (les clés se créent ci-dessous, une par programme).'),
      el('li', {}, el('b', {}, 'Corps : '), 'le texte ADIF (', el('code', {}, 'Content-Type: text/plain'), '), de 1 à 1000 QSO terminés par ', el('code', {}, '<EOR>'), ', en-tête ADIF facultatif ; ou du JSON ', el('code', {}, '{"adif":"…"}'), '.'),
      el('li', {}, el('b', {}, 'Champs : '), 'CALL et QSO_DATE obligatoires ; TIME_ON, BAND ou FREQ, MODE, RST_SENT, RST_RCVD, GRIDSQUARE, STATION_CALLSIGN… comme dans un fichier ADIF. Pays, zones, distance sont calculés.'),
      el('li', {}, el('b', {}, 'Réponse (JSON) : '), el('code', {}, '{"added":1,"duplicates":0,"rejected":0,"results":[…]}'), ' — doublon = même indicatif, date et bande à 2 minutes près ; le QSO part ensuite vers LoTW, eQSL, Club Log… si l’envoi automatique est activé.')),
    pre(`curl -X POST ${location.origin}/api/ext/qso \\\n  -H "Authorization: Bearer <clé>" -H "Content-Type: text/plain" \\\n  --data-binary "<CALL:5>DL1AB<QSO_DATE:8>20261208<TIME_ON:6>153000<BAND:3>20m<FREQ:9>14.074000<MODE:3>FT8<RST_SENT:3>-10<RST_RCVD:3>-12<STATION_CALLSIGN:5>ON6DP<EOR>"`),
    keyBox,
    el('div', { class: 'olr awbar' }, el('b', {}, TR_('Clés (une par programme)') + ' — ' + TR_('carnet') + ' ' + C.carnet)), keysBox,
    st,
    el('div', { class: 'wbtns' }, kname, el('button', { class: 'ok', onclick: make }, '🔑 ' + TR_('Créer une clé')),
      el('span', { style: 'flex:1' }), el('button', { onclick: () => closeWin(id) }, 'Fermer'))), { w: 900, h: 600, x: 180, y: 40 });
}
async function winLink() {
  const id = 'urlink'; if (wins.has(id)) closeWin(id, true);
  let C; try { C = await api('/api/link/status'); } catch (e) { return alertWin(e.message); }
  const fdt = (d) => (d ? new Date(d).toLocaleString('fr-BE') : '—');
  const st = el('div', { class: 'gmsg' });
  const ro = (v, w) => el('input', { value: v, readonly: true, style: `width:${w}px;font-family:monospace`, onfocus: (e) => e.target.select() });
  const copy = (inp) => el('button', { title: 'Copier', onclick: async () => { try { await navigator.clipboard.writeText(inp.value); } catch (_) { inp.select(); document.execCommand('copy'); } st.textContent = t('Copié.'); } }, '📋');
  const here = ro(`http://127.0.0.1:${C.port || 9100}`, 230), web = ro(location.origin, 230);
  const keyBox = el('div', { class: 'olr', hidden: true });
  const make = () => { const go = async () => { try { const k = await jpost('/api/link/key', {}); const inp = ro(k.key, 470);
      keyBox.replaceChildren(el('b', {}, 'Clé :'), inp, copy(inp)); keyBox.hidden = false; inp.focus();
      st.replaceChildren(el('b', { style: 'color:#dc2626' }, 'Copiez la clé maintenant : elle n’est affichée qu’une fois.'), ' ', el('span', {}, 'Collez-la dans Ultimate Remote : Logbooks › ⚙ Configuration › SWISSLOG WEB.')); } catch (e) { alertWin(e.message); } };
    if (C.hasKey) warnYesNo('Une clé existe déjà : en créer une nouvelle désactive l’ancienne (il faudra coller la nouvelle dans Ultimate Remote). Continuer ?', go); else go(); };
  makeWin(id, 'Synchroniser avec Ultimate Remote', el('div', { class: 'qsw', style: 'gap:8px' },
    el('div', { class: 'qph' }, 'Ultimate Remote (pilotage à distance de la station) relève ici les QSO de ce log qu’il n’a pas encore et les ajoute à son carnet :'),
    el('ul', { class: 'hint', style: 'margin:0 0 0 18px' }, el('li', {}, el('b', {}, 'ce log → Ultimate Remote : '), 'toutes les minutes, les nouveaux QSO (saisis ici, venus de WSJT-X, N1MM ou de Swisslog sur le PC) ; au premier passage, tout le log si vous le choisissez dans Ultimate Remote. Doublons ignorés, rien n’est renvoyé aux logs en ligne.'),
      el('li', {}, el('b', {}, 'Ultimate Remote → ce log : '), 'par UDP (Options › Interface Modes Numériques › WSJT-X / JTDX / MSHV / JS8Call Réglages UDP, « SEULEMENT les requêtes de mise en log de QSO », un port libre, par exemple 2238).'),
      el('li', {}, el('b', {}, 'Indicatif : '), 'chaque QSO arrive dans Ultimate Remote sous l’indicatif qui l’a fait (STATION_CALLSIGN ; à défaut, celui du log).'),
      el('li', {}, el('b', {}, 'Pas relayé : '), 'les modifications et suppressions de QSO déjà relevés.')),
    el('div', { class: 'olf', style: 'align-items:stretch;gap:6px' },
      el('div', { class: 'olr' }, el('b', {}, 'Adresse à indiquer :'), here, copy(here), el('span', { class: 'hint' }, 'Ultimate Remote sur ce même serveur')),
      el('div', { class: 'olr' }, el('b', {}, 'ou :'), web, copy(web), el('span', { class: 'hint' }, 'Ultimate Remote sur un autre serveur'))),
    keyBox,
    el('div', { class: 'olr awbar', style: 'flex-wrap:wrap' }, el('b', {}, 'État : '),
      el('span', {}, C.hasKey ? `${t('clé active depuis le')} ${fdt(C.created)} — ${t('carnet')} ${C.carnet}` : 'pas encore de clé'),
      el('span', { style: 'flex-basis:100%' }, `${t('Dernière relève par Ultimate Remote')} : ${fdt(C.lastPull)} (${C.pulled || 0} ${t('QSO relevés au total')})`)),
    st,
    el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: make }, C.hasKey ? '🔑 Nouvelle clé' : '🔑 Créer la clé'),
      C.hasKey ? el('button', { onclick: () => warnYesNo('Supprimer la clé ? Ultimate Remote ne pourra plus relever les QSO de ce log.', async () => { await jpost('/api/link/key', {}, 'DELETE'); winLink(); }) }, '🗑 Supprimer la clé') : '',
      el('span', { style: 'flex:1' }), el('button', { onclick: () => closeWin(id) }, 'Fermer'))), { w: 880, h: 520, x: 200, y: 50 });
}
// Fonctions › Supprime › Rechercher / supprimer les QSO en double
async function winDupes() {
  const id = 'dupes'; if (wins.has(id)) closeWin(id, true);
  const tol = el('select', { 'aria-label': 'Heure' }, ...[[0, 'identique (à la seconde)'], [1, 'à 1 minute près'], [2, 'à 2 minutes près'], [5, 'à 5 minutes près'], [10, 'à 10 minutes près']].map(([v, t]) => el('option', { value: v, selected: v === store.get('dupTol', 2) }, t)));
  const noMode = el('input', { type: 'checkbox', checked: store.get('dupNoMode', true) });
  const onlyPc = el('input', { type: 'checkbox', checked: store.get('dupOnlyPc', true) }), fixMode = el('input', { type: 'checkbox', checked: store.get('dupFixMode', true) });
  const out = el('div', { class: 'qptw', style: 'flex:1' }), sum = el('div', { class: 'olr awbar', style: 'flex-wrap:wrap' }, 'Choisissez les critères puis « Rechercher ».');
  let R = null;
  const act = el('div', { class: 'olr', hidden: true }, el('button', { onclick: () => openGroup(R.grpAll) }, '👁 Afficher tous les doubles dans le carnet'),
    el('button', { onclick: () => openGroup(R.grpExtra) }, '👁 Afficher ceux qui seront supprimés'),
    el('button', { class: 'danger', onclick: () => warnYesNo(`${t('Supprimer définitivement')} ${R.dupes.toLocaleString('fr-BE')} ${t('QSO en double (un exemplaire de chaque QSO est gardé)')} ? ${t('Faites d’abord une sauvegarde (Fichier › Sauvegarde…)')}.`,
      async () => { try { const r = await jpost('/api/dupes/delete', { grp: R.grpExtra }); infoWin(`${r.n.toLocaleString('fr-BE')} ${t('QSO en double supprimés')}${r.nf ? `, ${r.nf.toLocaleString('fr-BE')} ${t('QSO avec le mode précis de Swisslog')}` : ''}.`); load(); search(); } catch (e) { alertWin(e.message); } }) }, '🗑 Supprimer les doubles'));
  const search = async () => { store.set('dupTol', +tol.value); store.set('dupNoMode', noMode.checked); sum.textContent = 'Recherche… (quelques secondes pour un grand carnet)'; act.hidden = true;
    try { R = await jpost('/api/dupes', { tol: +tol.value, ignoreMode: noMode.checked, onlyPc: onlyPc.checked, fixMode: fixMode.checked }); store.set('dupOnlyPc', onlyPc.checked); store.set('dupFixMode', fixMode.checked); } catch (e) { return (sum.textContent = 'Erreur : ' + e.message); }
    sum.replaceChildren(el('b', {}, `${R.total.toLocaleString('fr-BE')} ${t('QSO dans le carnet')} — ${R.groups.toLocaleString('fr-BE')} ${t('QSO présents plusieurs fois')} — ${R.dupes.toLocaleString('fr-BE')} ${t('exemplaires en trop')}`),
      el('span', { class: 'hint', style: 'flex-basis:100%' }, `${t('Dont')} ${R.fromPc.toLocaleString('fr-BE')} ${t('QSO ajoutés par la synchronisation avec Swisslog (PC)')}.${R.fixes ? ` ${R.fixes.toLocaleString('fr-BE')} ${t('QSO gardés recevront le mode précis de Swisslog')}.` : ''} ${t('En gras : gardé ; en rouge : supprimé')}.`));
    act.hidden = !R.dupes; loadGroups();
    out.replaceChildren(el('table', { class: 'mini-table notr' }, el('thead', {}, el('tr', {}, ...['N°', 'Indicatif', 'Date', 'Heure', 'Bande', 'Mode', 'Origine'].map((h) => el('th', {}, h)))),
      el('tbody', {}, ...R.list.flatMap((g, gi) => g.rows.map((r) => el('tr', { class: gi % 2 ? 'alt' : '', style: r.del ? 'color:#b91c1c' : r.id === g.keep ? 'font-weight:700' : '' }, el('td', {}, String(r.id)), el('td', { class: 'call' }, r.call), el('td', {}, fmtDate(r.date)),
        el('td', {}, r.time || ''), el('td', {}, r.band), el('td', {}, r.id === g.keep && g.fix ? `${r.mode} → ${g.fix}` : r.mode), el('td', {}, r.del ? (r.pc ? 'synchro PC — à supprimer' : 'à supprimer') : r.id === g.keep ? (g.fix ? 'gardé, mode corrigé' : 'gardé') : 'pas touché')))))));
    if (R.groups > R.list.length) out.append(el('div', { class: 'hint' }, `… ${R.list.length} ${t('premiers groupes affichés sur')} ${R.groups.toLocaleString('fr-BE')}.`)); };
  makeWin(id, 'Rechercher / supprimer les QSO en double', el('div', { class: 'qsw', style: 'gap:8px;height:100%' },
    el('div', { class: 'qph' }, 'Un QSO est en double quand le même indicatif apparaît à la même date, sur la même bande (et le même mode), à une heure identique ou très proche. Les doubles sont mis dans les groupes de QSO « QSO en double » et « QSO en double à supprimer », pour les contrôler dans le carnet avant de supprimer.'),
    el('div', { class: 'olr' }, el('b', {}, 'Heure :'), tol, el('label', { class: 'chk' }, noMode, ' Ignorer le mode (SSB / USB, PSK / PSK31…)'), el('label', { class: 'chk' }, onlyPc, ' Seulement les doubles créés par la synchronisation du PC'), el('button', { class: 'ok', onclick: search }, '🔍 Rechercher')),
    el('label', { class: 'chk' }, fixMode, ' Garder le mode précis de Swisslog (PSK31, PSK63, PSK125, PSK250, PSK500…) : il remplace le mode général (PSK) du QSO gardé'),
    sum, act, out, el('div', { class: 'wbtns' }, el('span', { style: 'flex:1' }), el('button', { onclick: () => closeWin(id) }, 'Fermer'))), { w: 860, h: 620, x: 200, y: 30 });
}
async function openGroup(gid) { await loadGroups(); store.set('grpTarget', String(gid)); const s = $('#grp-target'); if (s) s.value = String(gid); showGroupView(); }
function infoWin(text) {
  const id = 'info' + Date.now(); makeWin(id, 'Information', el('div', {}, el('div', { class: 'msg', style: 'white-space:pre-line' }, el('span', { style: 'font-size:26px;float:left;margin:0 12px 6px 0' }, 'ℹ️'), text),
    el('div', { class: 'wbtns', style: 'justify-content:center' }, el('button', { class: 'ok', onclick: () => closeWin(id) }, 'OK'))), { w: 520, x: 340, y: 160 });
}
// avertissement Oui / Non comme Swisslog (⚠️)
function warnYesNo(text, yes) {
  const id = 'warn' + Date.now(); makeWin(id, 'Avertissement', el('div', {}, el('div', { class: 'msg', style: 'white-space:pre-line' }, el('span', { style: 'font-size:28px;float:left;margin:0 12px 6px 0' }, '⚠️'), text),
    el('div', { class: 'wbtns', style: 'justify-content:center' }, el('button', { class: 'primary', onclick: () => { closeWin(id); yes(); } }, 'Oui'), el('button', { onclick: () => closeWin(id) }, 'Non'))), { w: 580, x: 300, y: 140 });
}
// Outils › Définir DME… / Définir TPEA et Région de DME : petite fenêtre de progression comme Swisslog
async function spainRun(kind) {
  const id = 'spain'; if (wins.has(id)) closeWin(id, true);
  const bar = el('div', { class: 'qsbar sgbar' }, el('div')), pct = el('div', { class: 'uplpct' }, '0%'), txt = el('div', { class: 'gmsg', style: 'text-align:center' }), log = el('pre', { class: 'qslog', style: 'height:120px' });
  makeWin(id, kind === 'dme' ? 'Définition du DME' : 'Définition du TPEA et Région de DME', el('div', { class: 'qsw statupd' }, txt, el('div', { class: 'uplbar' }, bar, pct), log,
    el('div', { class: 'wbtns', style: 'justify-content:center' }, el('button', { onclick: () => closeWin(id) }, 'Fermer'))), { w: 560, x: 300, y: 120 });
  try { const r = await jpost('/api/spain', { kind }); const t = setInterval(async () => { const j = await api('/api/qslsync/job/' + r.id).catch(() => null); if (!j) return;
    const head = j.log.find((l) => /dans \d+ QSOs/.test(l)); if (head) wins.get(id) && (wins.get(id).querySelector('.wtitle strong').textContent = head.replace(/^\S+\s+/, ''));
    bar.firstChild.style.width = j.pct + '%'; pct.textContent = j.pct + '%'; txt.textContent = j.log[j.log.length - 1] ? j.log[j.log.length - 1].replace(/^\S+\s+/, '') : ''; log.textContent = j.log.join('\n'); log.scrollTop = 1e9;
    if (j.done || !wins.has(id)) { clearInterval(t); load(); } }, 700); } catch (e) { txt.textContent = e.message; }
}
// Outils › Diplômes des Châteaux : WCA → références nationales, ou l'inverse (table INF_WCA)
function winCastle(toNat) {
  const id = 'castle'; if (wins.has(id)) closeWin(id, true);
  const log = el('pre', { class: 'qslog', style: 'flex:1;height:auto' }); let timer = null;
  const go = el('button', { class: 'ok', onclick: async () => { try { const r = await jpost('/api/castle', { toNational: toNat }); go.disabled = true; log.textContent = '';
    timer = setInterval(async () => { const j = await api('/api/qslsync/job/' + r.id).catch(() => null); if (!j) return; log.textContent = j.log.join('\n'); log.scrollTop = 1e9; if (j.done) { clearInterval(timer); go.disabled = false; load(); } }, 800); } catch (e) { alertWin(e.message); } } }, 'Début');
  makeWin(id, toNat ? 'Définir DCE, DCI, DCFP, DFCF, DMHP et BCA de WCA' : 'Définir WCA de DCE, DCI, DCFP, DFCF, DMHP et BCA', el('div', { class: 'qsw' },
    el('div', { class: 'qph' }, toNat ? 'Pour chaque QSO avec une référence WCA, la référence nationale correspondante (colonne HOME_REF de INF_WCA) est mise dans la statistique DCE, DCI, DCFP, DFCF, DMHP ou BCA qui la contient.' : 'Pour chaque QSO sans référence WCA mais avec une référence DCE, DCI, DCFP, DFCF, DMHP ou BCA, la référence WCA correspondante (INF_WCA) est ajoutée.'),
    log, el('div', { class: 'wbtns', style: 'justify-content:center' }, go, el('button', { onclick: () => { if (timer) clearInterval(timer); closeWin(id); } }, 'Fermer'))), { w: 640, h: 460, x: 300, y: 60 });
}
// ---------------------------------------------------------------- Outils › Administration des diplômes
// « Sélectionner un diplôme » (Privé / Standard) puis « Administration des diplômes: … » : Sélectionner QSOs, Organiser, Statistique, Rapports
const AW_ST = { 10: 'Sélectionné', 11: 'Soumis', 12: 'Accepté', 13: 'Rejeté' }, AW_L = { 10: 'X', 11: 'S', 12: 'A', 13: 'R' };
async function winAwards() {
  const id = 'awsel'; if (wins.has(id)) return makeWin(id);
  const A = await api('/api/awards').catch(() => ({ priv: [], std: [] })); let cur = null;
  const row = (x) => el('div', { class: 'awi', tabindex: 0, onclick: (e) => { cur = x; box.querySelectorAll('.awi').forEach((d) => d.classList.toggle('on', d === e.currentTarget)); }, ondblclick: () => { cur = x; ok(); } }, x.name);
  const grp = (t, l) => { const body = el('div', {}, ...l.map(row)); const h = el('div', { class: 'awg', onclick: () => { body.hidden = !body.hidden; h.firstChild.textContent = body.hidden ? '+' : '−'; } }, el('span', { class: 'awpm' }, '−'), ' ' + t); return [h, body]; };
  const box = el('div', { class: 'awlist' }, el('div', { class: 'awh' }, 'Sélection favoris/définition diplômes'), ...grp('Privé', A.priv), ...grp('Standard', A.std));
  const ok = () => { if (!cur) return alertWin('Choisissez un diplôme.'); closeWin(id); winAward(cur); };
  makeWin(id, 'Sélectionner un diplôme', el('div', { class: 'qsw' }, el('div', { class: 'tabs' }, el('button', { class: 'tab on' }, 'Diplômes')), box,
    A.priv.length ? '' : el('p', { class: 'hint' }, 'Vos diplômes privés de Swisslog se reprennent sur le VPS : sudo node tools/import-awards.js /home/on6dp/on6dp.sqlite'),
    el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: ok }, '✔ OK'), el('button', { onclick: () => closeWin(id) }, '✖ Annuler'))), { w: 440, h: 560, x: 300, y: 30 });
}
// Outils › Créer / Modifier définitions de diplôme : « Créer / Modifier diplôme » (diplômes privés modifiables, standard en lecture)
async function winAwardDef() {
  const id = 'awdef'; if (wins.has(id)) return makeWin(id);
  await loadConfig();
  const A = await api('/api/awards').catch(() => ({ priv: [], std: [] }));
  let stats = []; try { stats = (await api('/api/statdb')).stats || []; } catch (_) {}
  if (!stats.some((s) => /^DXCC$/i.test(s.name))) stats.unshift({ statid: 1000027, name: 'DXCC' });
  stats.sort((x, y) => x.name.localeCompare(y.name, 'fr', { numeric: true }));
  let reps = JSON.parse(JSON.stringify(CONFIG.statreps || [])), cur = null, std = false, dirty = false;
  const msg = el('div', { class: 'gmsg' });
  const fName = el('input', { 'aria-label': 'Nom', oninput: () => (dirty = true) }), fDesc = el('input', { 'aria-label': 'Descr', oninput: () => (dirty = true) });
  const fStat = el('select', { 'aria-label': 'Stat.', onchange: () => (dirty = true) }, ...stats.map((s) => el('option', { value: s.statid }, s.name)));
  const MODES = [...new Set([...(CONFIG.modes || []).map((m) => m[0]), 'Mixed', 'Phone', 'DATA'])], BANDS = [...new Set([...(CONFIG.bands || []).map((b) => b[0]), '5Band', 'Challenge', 'ALLBands'])];
  const checks = (list) => { const m = new Map(); return { m, box: el('div', { class: 'stchecks' }, ...list.map((n) => { const c = el('input', { type: 'checkbox', onchange: () => (dirty = true) }); m.set(n, c); return el('label', { class: 'chk' }, c, ' ' + n); })) }; };
  const cM = checks(MODES), cB = checks(BANDS), cQ = checks((CONFIG.myqths || []).map((r) => r.abbr)), evBox = el('div', { class: 'stchecks' }, el('i', { class: 'hint' }, '(aucun événement)'));
  const opt = (t) => { const c = el('input', { type: 'checkbox', onchange: () => (dirty = true) }); return [c, el('label', { class: 'chk' }, c, ' ' + t)]; };
  const [oDet, lDet] = opt('Détail'), [oTot, lTot] = opt('Total'), [oDesc, lDesc] = opt('Description'), [oWant, lWant] = opt('Désiré'), [oDel, lDel] = opt('Supprimé'), [oWOnly, lWOnly] = opt('Désirés seulement');
  const rBM = el('input', { type: 'radio', name: 'awdord' }), rMB = el('input', { type: 'radio', name: 'awdord' });
  const eq = (l, n) => (l || []).some((x) => String(x).toUpperCase() === String(n).toUpperCase());
  const fill = () => { const r = cur || {}; fName.value = r.name || ''; fDesc.value = r.desc || ''; fStat.value = String(r.statid || 1000027);
    for (const [n, c] of cM.m) c.checked = eq(r.modes, n); for (const [n, c] of cB.m) c.checked = eq(r.bands, n); for (const [n, c] of cQ.m) c.checked = eq(r.myqths, n);
    oDet.checked = r.detail !== false; oTot.checked = r.total !== false; oDesc.checked = r.description !== false; oWant.checked = !!r.wanted; oDel.checked = !!r.deleted; oWOnly.checked = !!r.wantedOnly; (r.order === 'mb' ? rMB : rBM).checked = true;
    [fName, fDesc, fStat, ...[...cM.m.values(), ...cB.m.values(), ...cQ.m.values()]].forEach((e) => (e.disabled = std)); saveB.disabled = delB.disabled = std; dirty = false;
    msg.textContent = std ? 'Diplôme standard (base des statistiques) : lecture seule. « Nouveau » en fait une copie privée modifiable.' : ''; };
  const take = () => { if (!cur || std) return; Object.assign(cur, { name: fName.value.trim(), desc: fDesc.value.trim(), statid: +fStat.value, modes: MODES.filter((n) => cM.m.get(n).checked), bands: BANDS.filter((n) => cB.m.get(n).checked),
    myqths: [...cQ.m].filter(([, c]) => c.checked).map(([n]) => n), detail: oDet.checked, total: oTot.checked, description: oDesc.checked, wanted: oWant.checked, deleted: oDel.checked, wantedOnly: oWOnly.checked, order: rMB.checked ? 'mb' : 'bm' }); };
  const list = el('div', { class: 'awlist' });
  const draw = () => { const it = (x, isStd) => el('div', { class: 'awi' + (x === cur ? ' on' : ''), onclick: async () => { if (dirty && !std) await save(); cur = x; std = isStd; fill(); draw(); } }, x.name);
    list.replaceChildren(el('div', { class: 'awh' }, 'Sélection favoris/définition diplômes'), el('div', { class: 'awg' }, '− Privé'), ...reps.filter((r) => r.repid && r.statid).sort((x, y) => x.name.localeCompare(y.name)).map((r) => it(r, false)),
      el('div', { class: 'awg' }, '− Standard'), ...A.std.map((r) => it({ ...r, desc: r.desc }, true))); };
  const save = async () => { take(); if (!cur || std) return; if (!cur.name) return (msg.textContent = 'Donnez un nom au diplôme.'); if (!cur.bands.length || !cur.modes.length) return (msg.textContent = 'Cochez au moins une bande et un mode.');
    try { await jpost('/api/config', { statreps: reps }, 'PUT'); dirty = false; msg.textContent = `Diplôme « ${cur.name} » sauvé.`; draw(); } catch (e) { msg.textContent = 'Erreur : ' + e.message; } };
  const saveB = el('button', { onclick: save }, '💾 Sauve');
  const delB = el('button', { onclick: () => { if (!cur || std) return; confirmWin(`Supprimer le diplôme « ${cur.name} » ?`, 'Supprime', async () => { reps = reps.filter((r) => r !== cur); await jpost('/api/config', { statreps: reps }, 'PUT'); cur = null; fill(); draw(); }); } }, '➖ Supprime');
  const newB = el('button', { onclick: () => { take(); const base = cur ? JSON.parse(JSON.stringify(cur)) : { bands: ['5Band'], modes: ['Mixed'], statid: 1000027, detail: true, total: true, description: true };
    const repid = Math.max(0, ...reps.map((r) => +r.repid || 0).filter((n) => n < 1000000)) + 1; cur = { ...base, type: undefined, repid, name: '', desc: base.desc || '' }; delete cur.type; reps.push(cur); std = false; fill(); dirty = true; draw(); fName.focus(); msg.textContent = 'Nouveau diplôme : nom, statistique, bandes et modes, puis Sauve.'; } }, '➕ Nouveau');
  makeWin(id, 'Créer / Modifier diplôme', el('div', { class: 'stwin' },
    el('div', { class: 'stleft' }, el('div', { class: 'tabs' }, el('button', { class: 'tab on' }, 'Diplômes')), list),
    el('div', { class: 'stright' },
      el('fieldset', { class: 'srfs' }, el('legend', {}, 'Définition de diplôme'), el('label', { class: 'agl' }, el('span', {}, 'Nom :'), fName), el('label', { class: 'agl' }, el('span', {}, 'Descr :'), fDesc), el('label', { class: 'agl' }, el('span', {}, 'Stat. :'), fStat)),
      el('div', { class: 'st2' }, el('fieldset', { class: 'srfs' }, el('legend', {}, 'Modes'), cM.box), el('fieldset', { class: 'srfs' }, el('legend', {}, 'Bandes'), cB.box)),
      el('div', { class: 'st2' }, el('fieldset', { class: 'srfs' }, el('legend', {}, 'Evénements :'), evBox), el('fieldset', { class: 'srfs' }, el('legend', {}, 'Mes QTH’s'), cQ.box)),
      el('fieldset', { class: 'srfs' }, el('legend', {}, "Options d'affichage"), el('div', { class: 'st2' },
        el('div', {}, el('div', { class: 'sth' }, 'Modifications'), el('label', { class: 'chk' }, rBM, ' Bande / Mode'), el('label', { class: 'chk' }, rMB, ' Mode / Bande')),
        el('div', { class: 'stopts' }, el('div', { class: 'sth', style: 'grid-column:span 2' }, 'Affichage'), lDet, lWant, lTot, lDel, lDesc, lWOnly))),
      el('div', { class: 'stbtns' }, delB, newB, saveB), msg,
      el('div', { class: 'stbtns' }, el('button', { class: 'ok', onclick: async () => { if (dirty) await save(); closeWin(id); } }, '✔ OK'), el('button', { onclick: () => closeWin(id) }, '✖ Annuler')))),
    { w: 900, h: 680, x: 150, y: 10 });
  draw(); fill();
}
async function winAward(aw) {
  const id = 'aw' + aw.repid; if (wins.has(id)) closeWin(id, true);
  const msg = el('span', { class: 'gmsg' }, 'Calcul…'), box = el('div', { class: 'qsbox' }); let D = null, tabI = 0;
  const yn = (v) => (v ? '✔' : ''), selP = new Set(), selO = new Set();
  const qual = (r) => [...D.bands.map((b, i) => [b, r.qb[i]]), ...D.modes.map((m, i) => [m, r.qm[i]])];
  const onlyConf = el('input', { type: 'checkbox', checked: true }), onlyNew = el('input', { type: 'checkbox' }), find = el('input', { placeholder: '🔍 clé / indicatif', style: 'width:150px' });
  const head = (cols) => el('thead', {}, el('tr', {}, ...cols.map((h) => el('th', {}, h))));
  const LIM = 3000;
  const P1 = () => { const f = find.value.trim().toUpperCase();
    const l = D.rows.filter((r) => (!onlyConf.checked || r.card || r.lotw) && (!onlyNew.checked || r.needed) && (!f || r.key.includes(f) || r.call.includes(f)));
    const tb = el('tbody', {}, ...l.slice(0, LIM).map((r) => el('tr', { class: (r.status ? 'aws' + r.status : '') + (selP.has(r.id) ? ' on' : '') },
      el('td', {}, el('input', { type: 'checkbox', checked: selP.has(r.id) || r.status === 10, disabled: r.status > 10, onchange: (e) => { if (e.target.checked) selP.add(r.id); else selP.delete(r.id); } })),
      el('td', {}, r.key), el('td', {}, r.desc), el('td', { class: 'c' }, yn(r.card)), el('td', { class: 'c' }, yn(r.lotw)), el('td', { class: 'call' }, r.call), el('td', {}, r.cardnr), el('td', {}, fmtDate(r.date)), el('td', {}, r.band || ''), el('td', {}, r.mode || ''),
      el('td', { class: 'c' }, yn(r.needed)), el('td', { class: 'c' }, yn(r.status === 10)), el('td', { class: 'c' }, yn(r.status === 11)), el('td', { class: 'c' }, yn(r.status === 12)), ...qual(r).map(([, v]) => el('td', { class: 'c' }, yn(v))))));
    return el('div', { class: 'qsw' }, el('div', { class: 'olr awbar' }, el('label', { class: 'chk' }, onlyConf, ' Confirmés seulement (carte ou LoTW)'), el('label', { class: 'chk' }, onlyNew, ' Nouveaux seulement'), find,
        el('button', { class: 'ok', onclick: () => act('select', [...selP]) }, '✔ Sélectionne pour le diplôme'), el('span', {}, `${l.length.toLocaleString('fr-BE')} QSO${l.length > LIM ? ` (${LIM} premiers affichés)` : ''}`)),
      el('div', { class: 'qptw awgrid' }, el('table', { class: 'mini-table' }, head(['', D.award.stat, 'Description', 'Carte', 'LoTW', 'Call', 'QSL_Card_Nr', 'Date', 'Band', 'Mode', 'Nouveau', 'Sélectionné', 'Soumis', 'Accepté', ...D.bands, ...D.modes]), tb))); };
  const P2 = () => { const l = D.rows.filter((r) => r.status), dte = el('input', { type: 'date', value: new Date().toISOString().slice(0, 10), 'aria-label': 'Date' });
    const all = el('input', { type: 'checkbox', onchange: () => { l.forEach((r) => (all.checked ? selO.add(r.id) : selO.delete(r.id))); box.replaceChildren(P2()); } });
    const tb = el('tbody', {}, ...l.map((r) => el('tr', { class: 'aws' + r.status }, el('td', {}, el('input', { type: 'checkbox', checked: selO.has(r.id), onchange: (e) => { if (e.target.checked) selO.add(r.id); else selO.delete(r.id); } })),
      el('td', {}, r.key), el('td', {}, r.desc), el('td', { class: 'c' }, yn(r.card)), el('td', { class: 'c' }, yn(r.lotw)), el('td', {}, AW_ST[r.status] || ''), el('td', { class: 'call' }, r.call), el('td', {}, r.cardnr), el('td', {}, fmtDate(r.date)), el('td', {}, r.band || ''), el('td', {}, r.mode || ''),
      el('td', {}, r.submit ? fmtDate(r.submit) : ''), el('td', {}, r.credit ? fmtDate(r.credit) : ''), ...qual(r).map(([, v]) => el('td', { class: 'c' }, yn(v))))));
    const B = (t, a2) => el('button', { onclick: () => act(a2, [...selO], dte.value) }, t);
    return el('div', { class: 'qsw' }, el('div', { class: 'olr awbar' }, el('b', {}, 'Modifier le statut en :'), B('📨 Soumis', 'submit'), B('✔ Crédité', 'credit'), B('⛔ Rejeté', 'reject'), B('➖ Supprimer', 'delete'), el('b', {}, 'Date :'), dte, el('span', {}, `${l.length} QSO actuellement sélectionnés pour le diplôme`)),
      el('div', { class: 'qptw awgrid' }, el('table', { class: 'mini-table' }, head([all, D.award.stat, 'Description', 'Carte', 'LoTW', 'Statut', 'Call', 'QSL_Card_Nr', 'Date', 'Band', 'Mode', 'A_SUBMit_Date', 'A_Credit_Date', ...D.bands, ...D.modes]), tb))); };
  let sub = 0;
  const P3 = () => { const cols = []; for (const b of D.bands) for (const m of D.modes) cols.push([b, m]); const best = new Map();
    for (const r of D.rows) { const c = best.get(r.key) || (best.set(r.key, cols.map(() => 0)), best.get(r.key)); cols.forEach(([b, m], i) => { const bi = D.bands.indexOf(b), mi = D.modes.indexOf(m); if (!r.qb[bi] || !r.qm[mi]) return;
      const v = r.status >= 10 && r.status <= 12 ? r.status : r.card || r.lotw ? 2 : 1; if (v > c[i]) c[i] = v; }); }
    const L = (v) => (v >= 10 ? AW_L[v] : v === 2 ? 'C' : v === 1 ? 'W' : ''), descOf = new Map(D.keys.map((k) => [k.key, k.desc])); for (const r of D.rows) if (!descOf.has(r.key)) descOf.set(r.key, r.desc);
    const keys = sub === 1 ? [...descOf.keys()].filter((k) => !(best.get(k) || []).some((v) => v === 12)) : [...best.keys()];
    keys.sort((x, y) => x.localeCompare(y, 'fr', { numeric: true }));
    const subT = ['Contacté', 'Attendu', 'Totaux'].map((t, i) => el('button', { class: 'tab' + (i === sub ? ' on' : ''), onclick: () => { sub = i; box.replaceChildren(P3()); } }, t));
    let body;
    if (sub === 2) { const tot = cols.map((_, i) => { const n = { W: 0, C: 0, X: 0, S: 0, A: 0 }; for (const c of best.values()) { const l2 = L(c[i]); if (l2) n[l2]++; } return n; });
      body = el('table', { class: 'mini-table awstat' }, head(['', ...cols.map(([b, m]) => `${b} ${m}`)]), el('tbody', {}, ...[['Contactés', (n) => n.W + n.C + n.X + n.S + n.A], ['Confirmés', (n) => n.C + n.X + n.S + n.A], ['Sélectionnés', (n) => n.X], ['Soumis', (n) => n.S], ['Acceptés', (n) => n.A]].map(([t, fn]) => el('tr', {}, el('td', {}, t), ...tot.map((n) => el('td', { class: 'c' }, String(fn(n))))))));
    } else body = el('table', { class: 'mini-table awstat' }, el('thead', {}, el('tr', {}, el('th', {}, 'Clé'), el('th', {}, 'Description'), ...cols.map(([b, m]) => el('th', {}, b, el('br'), m)))),
      el('tbody', {}, ...keys.slice(0, 5000).map((k) => el('tr', {}, el('td', {}, k), el('td', {}, descOf.get(k) || ''), ...(best.get(k) || cols.map(() => 0)).map((v) => el('td', { class: 'c awc' + (L(v) || '-') }, L(v)))))));
    return el('div', { class: 'qsw' }, el('div', { class: 'tabs' }, ...subT), el('div', { class: 'qptw awgrid' }, body), el('p', { class: 'hint' }, 'W contacté · C confirmé · X sélectionné · S soumis · A accepté')); };
  const P4 = () => { const l = D.rows.filter((r) => r.status);
    const csv = () => { const t = ['Clé;Description;Indicatif;Date;Bande;Mode;Carte;LoTW;Statut;Soumis;Crédité', ...l.map((r) => [r.key, r.desc, r.call, r.date, r.band, r.mode, r.card ? 'O' : '', r.lotw ? 'O' : '', AW_ST[r.status], r.submit || '', r.credit || ''].join(';'))].join('\r\n');
      const u = URL.createObjectURL(new Blob(['﻿' + t], { type: 'text/csv' })); el('a', { href: u, download: `${D.award.name}.csv` }).click(); setTimeout(() => URL.revokeObjectURL(u), 3000); };
    const print = () => { const w = window.open('', '_blank'); if (!w) return; w.document.write(`<html><head><title>${D.award.name}</title><style>body{font:12px Arial}table{border-collapse:collapse}td,th{border:1px solid #999;padding:2px 5px}</style></head><body><h2>${D.award.name}</h2><p>${D.award.desc || ''}</p><table><tr><th>${D.award.stat}</th><th>Description</th><th>Indicatif</th><th>Date</th><th>Bande</th><th>Mode</th><th>QSL</th><th>Statut</th></tr>${l.map((r) => `<tr><td>${r.key}</td><td>${r.desc}</td><td>${r.call}</td><td>${fmtDate(r.date)}</td><td>${r.band || ''}</td><td>${r.mode || ''}</td><td>${[r.card ? 'Carte' : '', r.lotw ? 'LoTW' : ''].filter(Boolean).join('+')}</td><td>${AW_ST[r.status]}</td></tr>`).join('')}</table></body></html>`.replace(/<td>([^<]*)<\/td>/g, (m0, x) => m0)); w.document.close(); w.print(); };
    return el('div', { class: 'qsw' }, el('div', { class: 'olr awbar' }, el('b', {}, 'Rapport actif :'), el('span', {}, 'Liste des QSO du diplôme (Generic Award QSO List)'), el('b', {}, 'Source :'), el('span', {}, `QSO sélectionnés pour diplôme ${D.award.name}`)),
      el('div', { class: 'wbtns', style: 'justify-content:flex-start' }, el('button', { onclick: print }, '🖨 Imprimer rapport'), el('button', { onclick: csv }, '📤 Exporter'), el('button', { onclick: () => winReports && winReports() }, '📄 Rapports Swisslog (.rpt)…')),
      el('p', { class: 'hint' }, `${l.length} QSO dans le diplôme. Les rapports .rpt de Swisslog (Reports\\Awards) s’ajoutent dans Fichier › Prévisualise.`)); };
  const pages = [P1, P2, P3, P4];
  const tabs = ['Sélectionner QSOs pour diplôme', 'Organiser les QSOs pour un diplôme', 'Statistique', 'Rapports'].map((t, i) => el('button', { class: 'tab' + (i ? '' : ' on'), onclick: () => tab(i) }, t));
  const tab = (i) => { tabI = i; tabs.forEach((b, k) => b.classList.toggle('on', i === k)); if (D) box.replaceChildren(pages[i]()); };
  const reload = async () => { msg.textContent = 'Calcul…'; try { D = await api('/api/award?repid=' + aw.repid); msg.textContent = `${D.award.stat} — ${D.rows.length.toLocaleString('fr-BE')} QSO concernés`; tab(tabI); } catch (e) { msg.textContent = 'Erreur : ' + e.message; } };
  const act = async (action, ids, date) => { if (!ids.length) return alertWin('Cochez d’abord des QSO.'); await jpost('/api/award/status', { repid: aw.repid, ids, action, date }); selP.clear(); selO.clear(); await reload(); };
  [onlyConf, onlyNew].forEach((c) => c.addEventListener('change', () => tab(0))); let ft = null; find.addEventListener('input', () => { clearTimeout(ft); ft = setTimeout(() => tab(0), 300); });
  makeWin(id, 'Administration des diplômes: ' + aw.name, el('div', { class: 'qsw' }, el('div', { class: 'tabs' }, ...tabs), box, msg), { w: 1200, h: 700, x: 40, y: 10 });
  reload();
}
// petite mémoire IndexedDB pour les dossiers choisis (un dossier choisi dans le navigateur ne peut pas être gardé ailleurs)
const idbKV = { db: null,
  open() { return this.db || (this.db = new Promise((ok, ko) => { const r = indexedDB.open('swisslog-web', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); })); },
  async get(k) { const d = await this.open(); return new Promise((ok) => { const r = d.transaction('kv').objectStore('kv').get(k); r.onsuccess = () => ok(r.result); r.onerror = () => ok(undefined); }); },
  async set(k, v) { const d = await this.open(); return new Promise((ok) => { const t = d.transaction('kv', 'readwrite'); if (v === undefined) t.objectStore('kv').delete(k); else t.objectStore('kv').put(v, k); t.oncomplete = () => ok(); t.onerror = () => ok(); }); } };
// Outils › Export de log vers WSJT-X/JTDX : indicatif, modes choisis → wsjtx_log.adi écrit directement dans les dossiers choisis (📁, Chrome / Edge),
// sinon enregistré là où on le demande, sinon téléchargé
function winWsjtExport() {
  const id = 'wsjtexp'; if (wins.has(id)) return makeWin(id);
  const O = { modes: ['FT2', 'FT4', 'FT8'], ...store.get('wsjtExp', {}) }, DM = ['FST4', 'FST4W', 'FT2', 'FT4', 'FT8', 'ISCAT', 'JT4', 'JT65', 'JT9', 'JTMS', 'MSK144', 'Q65', 'WSPR', 'JS8', 'JTTY'];
  const modes = DM.slice().sort(), FSA = !!window.showDirectoryPicker;
  const call = el('select', { 'aria-label': 'Indicatif à exporter' }, el('option', { value: '' }, ''), ...[...new Set([...(CONFIG.myCalls || []), S.info.myCall].filter(Boolean))].map((x) => el('option', { selected: O.call === x }, x)));
  const cb = modes.map((m) => [m, el('input', { type: 'checkbox', checked: O.modes.includes(m) })]), res = el('div', { class: 'wjres' });
  const H = [null, null, null, null];
  const dirs = ['Répertoire WSJT-X Log', 'Répertoire JTDX Log', 'Repértoire personnalisé 1', 'Repértoire personnalisé 2'].map((l, i) => {
    const inp = el('input', { value: (O.dirs || [])[i] || ['C:\\Users\\…\\AppData\\Local\\WSJT-X\\', 'C:\\Users\\…\\AppData\\Local\\JTDX\\', '', ''][i], 'aria-label': l, style: 'flex:1' });
    const st = el('span', { class: 'hint', style: 'min-width:150px' });
    const show = () => { st.textContent = H[i] ? '✔ ' + TR_('écrit dans') + ' « ' + H[i].name + ' »' : ''; forget.style.display = H[i] ? '' : 'none'; };
    const pick = el('button', { title: TR_('Choisir ce dossier une fois : wsjtx_log.adi y sera écrit directement à chaque export'), disabled: !FSA, onclick: async () => {
      try { const h = await showDirectoryPicker({ id: 'wsjt' + i, mode: 'readwrite', startIn: 'documents' }); H[i] = h; await idbKV.set('wsjtdir' + i, h); if (!inp.value.trim() || /…/.test(inp.value)) inp.value = h.name; show(); }
      catch (e) { if (e.name !== 'AbortError') alertWin(TR_('Le navigateur refuse ce dossier') + ' (' + e.message + ').'); } } }, '📁');
    const forget = el('button', { title: TR_('Ne plus écrire dans ce dossier'), style: 'display:none', onclick: async () => { H[i] = null; await idbKV.set('wsjtdir' + i, undefined); show(); } }, '✖');
    idbKV.get('wsjtdir' + i).then((h) => { if (h) { H[i] = h; show(); } }).catch(() => {});
    return [l, inp, pick, st, forget]; });
  const exp = async () => {
    const ms = cb.filter(([, c]) => c.checked).map(([m]) => m); store.set('wsjtExp', { call: call.value, modes: ms, dirs: dirs.map(([, e]) => e.value) });
    // permissions et boîte « Enregistrer » d'abord, tant que le clic compte encore (le navigateur les refuse après un long export)
    const targets = [];
    for (const h of H.filter(Boolean)) { try { let p = await h.queryPermission({ mode: 'readwrite' }); if (p !== 'granted') p = await h.requestPermission({ mode: 'readwrite' }); if (p === 'granted') targets.push(h); } catch (_) {} }
    let save = null;
    if (!targets.length && window.showSaveFilePicker) { try { save = await showSaveFilePicker({ suggestedName: 'wsjtx_log.adi', types: [{ description: 'ADIF', accept: { 'text/plain': ['.adi'] } }] }); } catch (e) { if (e.name === 'AbortError') { res.replaceChildren(el('p', {}, 'Annulé.')); return; } } }
    const q = new URLSearchParams({ fmt: 'adif', filename: 'wsjtx_log.adi' }); if (ms.length) q.set('modes', ms.join(',')); if (call.value) q.set('stcall', call.value);
    res.replaceChildren(el('p', {}, 'Export en cours…'));
    try { const r = await fetch('/api/export?' + q); if (!r.ok) throw new Error('HTTP ' + r.status); const blob = await r.blob(), txt = await blob.text(), n = (txt.match(/<eor>/gi) || []).length;
      if (targets.length) { const out = [];
        for (const h of targets) { try { const f = await h.getFileHandle('wsjtx_log.adi', { create: true }), w = await f.createWritable(); await w.write(blob); await w.close(); out.push('✔ ' + h.name); } catch (e) { out.push('✖ ' + h.name + ' : ' + e.message); } }
        res.replaceChildren(el('p', {}, `${n} QSO exportés — wsjtx_log.adi écrit dans :`), ...out.map((t) => el('div', {}, t)), el('p', { class: 'hint' }, 'Redémarrez WSJT-X / JTDX pour qu\u2019il relise wsjtx_log.adi.')); return; }
      if (save) { const w = await save.createWritable(); await w.write(blob); await w.close();
        res.replaceChildren(el('p', {}, `${n} QSO exportés dans ${save.name}.`), el('p', { class: 'hint' }, 'Redémarrez WSJT-X / JTDX pour qu\u2019il relise wsjtx_log.adi.')); return; }
      const u = URL.createObjectURL(blob); el('a', { href: u, download: 'wsjtx_log.adi' }).click(); setTimeout(() => URL.revokeObjectURL(u), 3000);
      res.replaceChildren(el('p', {}, `${n} QSO exportés (fichier wsjtx_log.adi téléchargé).`), el('p', { class: 'hint' }, 'Copiez-le dans le répertoire de WSJT-X / JTDX ci-dessous, puis redémarrez le programme.')); }
    catch (e) { res.replaceChildren(el('p', {}, 'Erreur : ' + e.message)); } };
  makeWin(id, 'Export de log vers WSJT-X/JTDX', el('div', { class: 'qsw' }, el('div', { class: 'olr' }, el('b', {}, 'Sélectionnez l\u2019indicatif à exporter :'), call, el('span', {}, '(laisser vide si vous voulez sélectionner TOUS vos indicatifs)')),
    el('div', { class: 'wjcols' }, el('fieldset', { class: 'uplf' }, el('legend', {}, 'Sélection Mode'), el('div', { class: 'qplist', style: 'max-height:180px' }, ...cb.map(([m, c]) => el('label', { class: 'chk' }, c, ' ' + m)))),
      el('fieldset', { class: 'uplf' }, el('legend', {}, 'Résultats d\u2019exportation'), res)),
    ...dirs.map(([l, e, pick, st, forget]) => el('div', { class: 'olr' }, el('b', { style: 'min-width:210px' }, l + ' :'), e, pick, forget, st)),
    el('p', { class: 'hint' }, FSA ? 'Cliquez une fois sur 📁 à côté d’un répertoire et choisissez ce dossier (par ex. C:\\Users\\<vous>\\AppData\\Local\\JTDX) : ensuite, « Exporter » y écrit wsjtx_log.adi directement, dans tous les dossiers choisis (le navigateur peut redemander l’autorisation une fois par session). Sans dossier choisi, « Exporter » demande où enregistrer le fichier.'
      : 'Ce navigateur ne permet pas d’écrire dans un dossier : le fichier est téléchargé. Avec Chrome ou Edge, il peut être écrit directement dans le dossier de WSJT-X / JTDX.'),
    el('div', { class: 'wbtns', style: 'justify-content:center' }, el('button', { class: 'ok', onclick: exp }, '✔ Exporter'))), { w: 760, x: 260, y: 40 });
}
const qslActions = () => (CONFIG && Array.isArray(CONFIG.qslactions) && CONFIG.qslactions.length ? CONFIG.qslactions : QSL_ACTIONS_DEF);
// Options pour l'ajout de QSO's (comme Swisslog)
const AO_DEF = { realtime: true, utc: true, special: true, incRst: false, autoMap: false, dupe: false, dupeHow: 'color', dupeMode: false, noModeFromTx: true, modeFromQrg: false, newQthMsg: false, callCheck: false, cbImage: false,
  firstColor: '#000000', rstS: '599', rstR: '599', qslPerQth: true, qslMember: true, rules: { first: ['', ''], band: ['', ''], modeband: ['', ''], other: ['', ''] }, seq: [], members: {} };
const AO = () => ({ ...AO_DEF, ...((CONFIG && CONFIG.addopts) || {}), rules: { ...AO_DEF.rules, ...(((CONFIG && CONFIG.addopts) || {}).rules || {}) } });
const SEQ_FIELDS = [['call', 'Indicatif :'], ['rst_sent', 'RST_E:'], ['x:stx', 'RST_E:-N°'], ['rst_rcvd', 'RST_R:'], ['x:srx', 'RST_R: -N°'], ['time_on', 'Début:'], ['time_off', 'Fin:'], ['mode', 'Mode:'], ['band', 'Bande:'],
  ['freq', 'QRG:'], ['gridsquare', 'QTH-Locator:'], ['qso_date', 'Date:'], ['qth', 'QTH:'], ['name', 'Opérateur:']];
const MEMBER_EXTRA = ['Club Log', 'eQSL', 'Logbook of The World (LoTW)'];
async function winAddOptions() {
  const id = 'addopts'; if (wins.has(id)) return makeWin(id);
  const o = AO(), acts = qslActions().slice(), defs = await memberStats();
  const cb = (k, t, dis) => { const i = el('input', { type: 'checkbox', checked: !!o[k], disabled: !!dis }); i.addEventListener('change', () => { o[k] = i.checked; if (k === 'dupe') dupeBox.querySelectorAll('input').forEach((x) => { x.disabled = !i.checked; }); }); return el('label', { class: 'chk aoc' }, i, ' ' + t); };
  const rad = (v, t) => { const i = el('input', { type: 'radio', name: 'aodupe', checked: o.dupeHow === v, disabled: !o.dupe }); i.addEventListener('change', () => { if (i.checked) o.dupeHow = v; }); return el('label', { class: 'chk aoc' }, i, ' ' + t); };
  const dm = el('input', { type: 'checkbox', checked: !!o.dupeMode, disabled: !o.dupe }); dm.addEventListener('change', () => { o.dupeMode = dm.checked; });
  const dupeBox = el('div', { class: 'aosub' }, rad('msg', 'Affiche un message signalant les QSOs en double'), rad('color', 'Modifie seulement la couleur de l’indicatif pour les QSOs en double'), el('label', { class: 'chk aoc' }, dm, ' Inclure Mode dans le contrôle Dup/Check'));
  const col = el('input', { type: 'color', value: o.firstColor || '#000000', 'aria-label': 'Couleur de l’indicatif si 1er QSO' }); col.addEventListener('input', () => { o.firstColor = col.value; });
  const rs = el('input', { value: o.rstS, 'aria-label': 'RST standard envoyé', style: 'width:90px' }), rr = el('input', { value: o.rstR, 'aria-label': 'RST standard reçu', style: 'width:90px' });
  const p1 = el('div', { class: 'aopane' }, cb('realtime', 'Saisie en temps réel'), cb('utc', 'Enregistre l’heure UTC dans le carnet de trafic'), cb('special', 'Afficher champs modes spéciaux et satellite'),
    cb('incRst', 'Incrémente automatiquement le N° du RST envoyé'), cb('autoMap', 'Affiche la carte automatiquement'), cb('dupe', 'Signale les QSOs en double'), dupeBox, cb('noModeFromTx', 'Ne pas sélectionner le mode à partir du TX'),
    cb('modeFromQrg', 'Définir le mode basé sur QRG'), cb('newQthMsg', 'Afficher un message si un nouveau QTH est nécessaire'), cb('callCheck', 'Afficher un message si l’indicatif compte trop de chiffres ou si le suffixe est trop long'),
    cb('cbImage', 'Show Callbook profile image automatically (if available)'),
    el('div', { class: 'aorow' }, el('span', {}, 'Couleur de l’indicatif si 1er QSO avec la station'), col), el('div', { class: 'aorow' }, el('span', {}, 'RST Standard :'), el('span', {}, 'Envoyé :'), rs, el('span', {}, 'Reçu :'), rr));
  // Règles QSL
  const actSel = (st, i) => { const s = el('select', { 'aria-label': `${st} ${i ? 'avec' : 'sans'} QSL-Mgr` }, el('option', { value: '' }, ''), ...acts.map((v) => el('option', { value: v, selected: o.rules[st][i] === v }, v)));
    s.addEventListener('change', () => { o.rules[st] = o.rules[st].slice(); o.rules[st][i] = s.value; }); return s; };
  const RULES = [['first', 'Premier QSO'], ['band', '1er QSO dans la Bande'], ['modeband', '1er QSO dans le Mode sur la Bande'], ['other', 'Autres QSO’s']];
  const p2 = () => el('div', { class: 'aopane' }, cb('qslPerQth', 'Applique les règles QSL pour chacun des QTHs'), cb('qslMember', 'Appliquer les actions QSL à partir du panneau "Membership" (membre/utilisateur)'),
    el('table', { class: 'aotab' }, el('tr', {}, el('th', {}, 'Statut par Indicatif'), el('th', {}, 'Action sans QSL-Mgr.'), el('th', {}, 'Action avec QSL-Mgr.')),
      ...RULES.map(([k, t]) => el('tr', {}, el('td', {}, t), el('td', {}, actSel(k, 0)), el('td', {}, actSel(k, 1))))));
  // Action QSL
  const actIn = el('input', { 'aria-label': 'Action', style: 'flex:1' }); let actCur = null;
  const actList = el('div', { class: 'ctlist aolist', role: 'listbox', 'aria-label': 'Actions QSL' });
  const drawActs = () => actList.replaceChildren(...acts.map((v) => el('div', { class: 'cti' + (v === actCur ? ' on' : ''), role: 'option', tabindex: 0, onclick: () => { actCur = v; actIn.value = v; drawActs(); } }, v)));
  const p3 = el('div', { class: 'aopane aoact' }, el('div', { class: 'aoactl' }, el('div', { class: 'aorow' }, el('span', {}, 'Action:'), actIn),
    el('button', { onclick: () => { const v = actIn.value.trim(); if (v && !acts.includes(v)) { acts.push(v); acts.sort((x, y) => x.localeCompare(y, 'fr', { sensitivity: 'base' })); actCur = v; drawActs(); } } }, '➕ Nouveau'),
    el('button', { onclick: () => { const v = actIn.value.trim(); const i = acts.indexOf(actCur); if (i >= 0 && v && !acts.includes(v)) { acts[i] = v; actCur = v; drawActs(); } } }, '✎ Edite'),
    el('button', { onclick: () => { const i = acts.indexOf(actCur); if (i >= 0) { acts.splice(i, 1); actCur = null; actIn.value = ''; drawActs(); } } }, '➖ Supprime')), actList);
  drawActs();
  // Séquence d'entrée
  let seq = SEQ_FIELDS.map(([k, t]) => ({ k, t, on: o.seq.includes(k) })); seq.sort((x, y) => (o.seq.indexOf(x.k) + 1 || 99) - (o.seq.indexOf(y.k) + 1 || 99)); let seqCur = 0;
  const seqList = el('div', { class: 'ctlist aolist', role: 'listbox', 'aria-label': 'Séquence d’entrée' });
  const drawSeq = () => seqList.replaceChildren(...seq.map((s, i) => { const c = el('input', { type: 'checkbox', checked: s.on, 'aria-label': s.t }); c.addEventListener('change', () => { s.on = c.checked; });
    return el('div', { class: 'cti' + (i === seqCur ? ' on' : ''), onclick: (e) => { if (e.target !== c) { seqCur = i; drawSeq(); } } }, c, ' ' + s.t); }));
  const mv = (d) => { const j = seqCur + d; if (j < 0 || j >= seq.length) return; [seq[seqCur], seq[j]] = [seq[j], seq[seqCur]]; seqCur = j; drawSeq(); };
  const p4 = el('div', { class: 'aopane aoseq' }, seqList, el('div', { class: 'aoseqb' }, el('button', { 'aria-label': 'Monter', onclick: () => mv(-1) }, '▲'), el('button', { 'aria-label': 'Descendre', onclick: () => mv(1) }, '▼')),
    el('p', { class: 'hint' }, 'Les champs cochés sont parcourus dans cet ordre avec la touche Tab.'));
  drawSeq();
  // Panneau Membership
  const mem = [...defs.map((d) => d[0]), ...MEMBER_EXTRA].sort((x, y) => x.localeCompare(y, 'fr'));
  const p5 = el('div', { class: 'aopane aomem' }, ...mem.map((n) => { const i = el('input', { type: 'checkbox', checked: o.members[n] !== false }); i.addEventListener('change', () => { o.members = { ...o.members, [n]: i.checked }; }); return el('label', { class: 'chk aoc' }, i, ' ' + n); }));
  const panes = [['Ajout de QSO’s', p1], ['Règles QSL', p2()], ['Action QSL', p3], ['Séquence d’entrée', p4], ['Panneau Membership', p5]];
  const box = el('div', { class: 'aobox' }); const tbs = panes.map(([t, p], i) => el('button', { class: 'tab', onclick: () => { tbs.forEach((b, j) => b.classList.toggle('on', j === i)); if (i === 1) panes[1][1] = p2(); box.replaceChildren(panes[i][1]); } }, t));
  const ok = async () => {
    o.rstS = rs.value.trim() || '599'; o.rstR = rr.value.trim() || '599'; o.seq = seq.filter((s) => s.on).map((s) => s.k);
    try { await jpost('/api/config', { addopts: o, qslactions: acts }, 'PUT'); await loadConfig(); closeWin(id); for (const w of ['add', 'edit']) if (wins.get(w) && wins.get(w).applyOpts) wins.get(w).applyOpts(); } catch (e) { alertWin(e.message); }
  };
  makeWin(id, 'Options pour l’ajout de QSO’s', el('div', { class: 'aowin' }, el('div', { class: 'tabs' }, ...tbs), box,
    el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: ok }, '✔ OK'), el('button', { onclick: () => closeWin(id) }, '✖ Annuler'), el('button', { onclick: () => winHelp() }, '? Aide'))), { w: 720, x: 280, y: 10 });
  wins.get(id).style.height = ''; // hauteur selon le contenu (OK / Annuler toujours visibles)
  tbs[0].click(); fitWin(wins.get(id));
}
async function qslSentWin(all, fo, after) {
  const f = fo || (all ? currentFilters() : sel1());
  if (!f) return alertWin('Sélectionnez d’abord des QSO dans le carnet.');
  const wid = 'qslaction';
  let vals = qslActions().slice();
  try { const d = await jpost('/api/bulk', { action: 'distinct-extra', key: 'app_swisslog_qsl_action' }); vals = [...new Set([...vals, ...d.map(String)])].sort((x, y) => x.localeCompare(y, 'fr', { sensitivity: 'base' })); } catch (_) {}
  const inp = el('input', { 'aria-label': 'Action QSL', list: 'qsla-list', value: store.get('qslAction', '') });
  const lb = el('div', { class: 'ctlist qsla', role: 'listbox', 'aria-label': 'Valeurs' }, el('div', { class: 'cti', role: 'option', tabindex: 0, onclick: () => { inp.value = ''; } }, ' '),
    ...vals.map((v) => el('div', { class: 'cti', role: 'option', tabindex: 0, onclick: () => { inp.value = v; }, ondblclick: () => { inp.value = v; ok(); } }, v)));
  const ok = async () => {
    const v = inp.value.trim(); store.set('qslAction', v); closeWin(wid);
    const run = async () => { const r = await jpost('/api/bulk', { filters: f, all: all && !hasFilter(f), action: 'set', set: { qsl_sent: 'Y' }, extra: { app_swisslog_qsl_action: v } }); if (after) after(); alertWin(`QSL envoyée${v ? ' (' + v + ')' : ''} : ${r.n.toLocaleString('fr-BE')} QSO mis à jour.`); load(); };
    const { n } = await jpost('/api/bulk', { filters: f, all: all && !hasFilter(f), action: 'count' });
    if (n > 1) confirmWin(`Marquer « QSL envoyée »${v ? ' avec l’action QSL « ' + v + ' »' : ''} sur ${n.toLocaleString('fr-BE')} QSO ?`, 'Oui', run); else run();
  };
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
  makeWin(wid, 'Sélectionnez Action QSL', el('div', { class: 'qsawin' }, el('div', { class: 'qsah' }, 'Entrez la valeur du champ Action QSL'), inp, el('datalist', { id: 'qsla-list' }, ...vals.map((v) => el('option', { value: v }))), lb,
    el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: ok }, '✔ OK'), el('button', { onclick: () => closeWin(wid) }, '✖ Annuler'))), { w: 300, x: 420, y: 120 });
  inp.focus();
}
// Fonctions › Rafraîchit les QSOs depuis les données de la Table des Pays et/ou du CD CallBook / Bases de données Internet
async function winRefresh(all) {
  const id = 'refresh';
  if (wins.has(id)) closeWin(id);
  const f = all ? currentFilters() : sel1();
  if (!f) return alertWin('Sélectionnez d’abord des QSO dans le carnet.');
  const { n } = await jpost('/api/bulk', { filters: f, all: all && !hasFilter(f), action: 'count' });
  const saved = store.get('refreshFields', {});
  const row = (k, t, rep = 'Remplace les valeurs existantes', disabled) => {
    const c = el('input', { type: 'checkbox', disabled, checked: !disabled && !!saved[k] }), r = el('input', { type: 'checkbox', disabled, checked: !disabled && saved[k] === 'replace' });
    return { k, c, r, el: [el('label', { class: 'chk' }, c, ' ' + t), rep ? el('label', { class: 'chk' }, r, ' ' + rep) : el('span')] };
  };
  const L = [row('cont', 'Continent'), row('coord', 'Coordonnées géographiques'), row('dist', 'Distance'), row('dxcc', 'DXCC'), row('itu', 'ITU'), row('region', 'Régions'), row('tz', 'Fuseau horaire'), row('wae', 'WAE'), row('waz', 'WAZ'), row('wpx', 'WPX')];
  const cbInfo = await api('/api/callbook').catch(() => ({})), cbOff = !cbInfo.hasPassword;
  const savedCb = store.get('refreshCb', {});
  const rowCb = (k, t, rep = 'Remplace les valeurs existantes') => { const x = row('cb_' + k, t, rep, cbOff); x.cb = k; if (!cbOff) { x.c.checked = !!savedCb[k]; x.r.checked = savedCb[k] === 'replace'; } return x; };
  const R = [rowCb('first', 'Prénom', ''), rowCb('middle', 'Second Prénom', 'Remplace de Nom existant'), rowCb('last', 'Nom de famille', ''), rowCb('qth', 'Ville (QTH)'), rowCb('state', 'Etat (Région)'),
    rowCb('cnty', 'Comté (Sous-Région)'), rowCb('tz', 'Fuseau horaire'), rowCb('coord', 'Coordonnées géographiques'), rowCb('waz', 'WAZ'), rowCb('itu', 'ITU'), rowCb('iota', 'IOTA'), rowCb('via', 'QSL Manager')];
  const msg = el('div', { class: 'gmsg', 'aria-live': 'polite' });
  const go = async () => {
    const fields = {}; for (const x of L) if (x.c.checked) fields[x.k] = x.r.checked ? 'replace' : 'add';
    const callbook = {}; for (const x of R) if (x.c.checked) callbook[x.cb] = x.r.checked ? 'replace' : 'add';
    if (Object.keys(callbook).length) callbook.nameReplace = R[1].r.checked;
    if (!Object.keys(fields).length && !Object.keys(callbook).length) return (msg.textContent = 'Cochez au moins un champ.');
    store.set('refreshFields', fields); if (!cbOff) store.set('refreshCb', callbook);
    const nCb = Object.keys(callbook).length;
    if (nCb && n > 500 && !(await confirmAsk(`Le CallBook QRZ.com interroge Internet indicatif par indicatif : pour ${n.toLocaleString('fr-BE')} QSO, cela peut prendre longtemps (plusieurs heures pour tout le carnet). Continuer ?`, 'Continuer'))) return;
    try {
      let j = await jpost('/api/bulk', { filters: f, all: all && !hasFilter(f), action: 'refresh-ctry', fields, callbook });
      bGo.disabled = true; bStop.hidden = false;
      while (j.phase === 'en cours') { msg.textContent = `Rafraîchissement (${j.step === 'CallBook' ? 'CallBook QRZ.com' : j.source}) : ${j.done.toLocaleString('fr-BE')} / ${j.total.toLocaleString('fr-BE')} QSO…` + (j.cbErrors ? ` (${j.cbErrors} erreurs : ${j.lastError})` : ''); await new Promise((r) => setTimeout(r, 700)); j = await api('/api/refresh-job'); }
      if (j.phase === 'erreur') throw new Error(j.error);
      closeWin(id); alertWin(`${j.total.toLocaleString('fr-BE')} QSO traités` + (Object.keys(fields).length ? ` avec ${j.source === 'Swlctry' ? 'la table des pays de Swisslog' : 'cty.dat'}` : '') + (j.callbook ? (Object.keys(fields).length ? ' et' : ' avec') + ' le CallBook QRZ.com' : '') + ` : ${j.changed.toLocaleString('fr-BE')} modifiés`
        + (j.notFound ? `, ${j.notFound.toLocaleString('fr-BE')} sans pays trouvé` : '') + (j.cbNotFound ? `, ${j.cbNotFound.toLocaleString('fr-BE')} indicatifs inconnus de QRZ.com` : '') + (j.cbErrors ? `, ${j.cbErrors} erreurs QRZ.com (${j.lastError})` : '') + (j.cancel ? ' — arrêté avant la fin.' : '.')); load();
    } catch (e) { msg.textContent = 'Erreur : ' + e.message; bGo.disabled = false; }
  };
  const bGo = el('button', { class: 'ok', onclick: go }, '⟳ Rafraîchit les QSOs');
  const bStop = el('button', { class: 'danger', hidden: true, onclick: () => api('/api/refresh-job', { method: 'DELETE' }) }, '■ Arrêter');
  makeWin(id, 'Rafraîchit les QSOs depuis les données de la Table des Pays et/ou de QRZ.COM', el('div', { class: 'rfwin' },
    el('div', { class: 'rfinfo' }, el('div', {}, `Vous allez rafraîchir ${n.toLocaleString('fr-BE')} QSOs avec les informations de la table des pays et/ou de QRZ.COM`), el('div', {}, 'Sélectionnez SVP les champs que vous voulez mettre à jour et la source que vous désirez utiliser')),
    el('div', { class: 'rfcols' },
      el('fieldset', { class: 'srfs rfgrid' }, el('legend', {}, 'Mise à jour depuis la table des pays'), ...L.flatMap((x) => x.el)),
      el('fieldset', { class: 'srfs rfgrid' + (cbOff ? ' off' : '') }, el('legend', {}, 'Mise à jour depuis QRZ.COM'), ...R.flatMap((x) => x.el),
        el('div', { class: 'hint', style: 'grid-column:span 2;opacity:1' }, cbOff ? 'CallBook QRZ.com non configuré :' : `✔ CallBook QRZ.com configuré (${cbInfo.user})`, el('button', { onclick: () => winCallbook(() => winRefresh(all)) }, '⚙ Paramètres QRZ.com')))),
    msg, el('div', { class: 'rfbtns' }, bGo, bStop, el('button', { onclick: () => closeWin(id) }, '✖ Annuler'))), { w: 1040, x: 60, y: 10 });
}
// Affiche › Infos statistique rapide (Ctrl+Alt+V) : pays, régions, zones, situation DXCC par bande et QSO précédents d'un indicatif
const loc2ll = (g) => { g = String(g || '').trim().toUpperCase(); if (!/^[A-R]{2}\d{2}/.test(g)) return null; let lon = (g.charCodeAt(0) - 65) * 20 - 180 + +g[2] * 2, lat = (g.charCodeAt(1) - 65) * 10 - 90 + +g[3];
  if (/^[A-R]{2}\d{2}[A-X]{2}/.test(g)) { lon += (g.charCodeAt(4) - 65) / 12 + 1 / 24; lat += (g.charCodeAt(5) - 65) / 24 + 1 / 48; } else { lon += 1; lat += 0.5; } return { lat, lon }; };
const distAz = (a, b) => { const r = Math.PI / 180, p1 = a.lat * r, p2 = b.lat * r, dl = (b.lon - a.lon) * r;
  const d = 6371 * Math.acos(Math.min(1, Math.max(-1, Math.sin(p1) * Math.sin(p2) + Math.cos(p1) * Math.cos(p2) * Math.cos(dl))));
  const az = (Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)) / r + 360) % 360; return { d: Math.round(d), az }; };
// la fenêtre Infos statistique rapide suit la ligne choisie dans le carnet et l'indicatif tapé dans Ajout de QSOs
function followCall(c) {
  c = String(c || '').trim().toUpperCase(); if (c.length < 3 || !wins.has('quickinfo')) return;
  const i = wins.get('quickinfo').querySelector('.qicall'); if (!i || i.value === c) return; i.value = c; i.dispatchEvent(new Event('change'));
}
async function winQuickInfo(call0) {
  const id = 'quickinfo';
  if (wins.has(id)) { makeWin(id); const c = wins.get(id).querySelector('.qicall'); if (call0 && c) { c.value = call0; c.dispatchEvent(new Event('change')); } return; }
  const call = el('input', { class: 'up qicall', 'aria-label': 'Indicatif', value: call0 || selCall() || '' });
  const ro = (l, w) => el('input', { readOnly: true, 'aria-label': l, style: w ? `width:${w}px` : '' });
  const F = { dist: ro('Distance', 70), az: ro('Dir. Ant.', 70), cont: ro('Continent', 70), waz: ro('WAZ', 70), utc: ro('Dif. Heure', 60), itu: ro('ITU', 60), wae: ro('WAE', 80), wpx: ro('WPX', 80) };
  const pays = el('div', { class: 'qibox' }), region = el('div', { class: 'qibox' }), dxl = el('div', { class: 'ctlist qil' }), rgl = el('div', { class: 'ctlist qil' });
  const bandsBox = el('div', { class: 'qibands' }), msg = el('span', { class: 'gmsg' });
  const g = swGrid([{ label: 'Date', ro: true, w: 90 }, { label: 'Indicatif', ro: true, w: 90 }, { label: 'Qrg', ro: true, type: 'n', w: 70 }, { label: 'Mode', ro: true, w: 60 }, { label: 'RST envoyé', ro: true, w: 70 }, { label: 'RST reçu', ro: true, w: 70 },
    { label: 'QSL-S', ro: true, w: 46 }, { label: 'QSL-R', ro: true, w: 46 }, { label: 'LoTW_R', ro: true, w: 50 }, { label: 'eQSL_R', ro: true, w: 50 }, { label: 'Opérateur', ro: true, w: 120 }, { label: 'Qth', ro: true, w: 160 },
    { label: 'Région', ro: true, w: 80 }, { label: 'Sub-Region', ro: true, w: 90 }, { label: 'Continent', ro: true, w: 60 }, { label: 'Dxcc', ro: true, w: 50 }, { label: 'WPX', ro: true, w: 50 }, { label: 'Wae', ro: true, w: 50 }, { label: 'WAZ', ro: true, type: 'n', w: 46 }, { label: 'Itu', ro: true, type: 'n', w: 46 }], []);
  const qsoBox = el('div', { class: 'qiqsos' }, g.el);
  const flag = (v) => (/^[YV]/i.test(String(v || '')) ? '1' : '0');
  async function go() {
    const c = call.value.trim().toUpperCase(); if (!c) return; call.value = c; msg.textContent = 'Recherche…';
    try {
      const [r, q] = await Promise.all([api('/api/quickinfo?call=' + encodeURIComponent(c)), api('/api/qso?' + new URLSearchParams({ callx: c, limit: 500, sort: 'qso_date', dir: 'desc' }))]);
      const i = r.info || {};
      dxl.replaceChildren(...(r.found ? [el('div', { class: 'cti cur' }, r.dxcc.abbr)] : [])); rgl.replaceChildren(...r.regions.map((x, k) => el('div', { class: 'cti' + (k ? '' : ' cur') }, x.abbr)));
      pays.textContent = r.found ? `${r.dxcc.abbr}      = ${r.dxcc.name}` : 'indicatif non reconnu par la table des pays';
      region.textContent = r.regions.length ? `${r.regions[0].abbr}, ${r.regions[0].name || ''}${r.regions[0].nr ? ', ' + r.regions[0].nr : ''}` : '';
      const me = loc2ll(r.myGrid), him = loc2ll(r.grid) || (Number.isFinite(i.lat) && Number.isFinite(i.lon) ? { lat: i.lat, lon: i.lon } : null), da = me && him ? distAz(me, him) : null;
      F.dist.value = da ? da.d : ''; F.az.value = da ? da.az.toFixed(2).replace('.', ',') : ''; F.cont.value = i.contName ? (CONFIG && (CONFIG.continents || {})[i.cont]) || '' : '';
      F.cont.value = ['', 'AF', 'AS', 'EU', 'NA', 'OC', 'SA', 'AN'][i.cont] || ''; F.waz.value = i.waz ?? ''; F.itu.value = i.itu ?? ''; F.utc.value = i.utc !== undefined && i.utc !== null ? (+i.utc).toFixed(2).replace('.', ',') : ''; F.wae.value = i.wae || ''; F.wpx.value = r.pfx || '';
      const C = (v) => (v & 6 ? ['C', 'k-c'] : v ? ['W', 'k-w'] : ['', 'k-n']);
      bandsBox.innerHTML = '<table class="stm classic qib"><thead><tr><th class="stk"></th>' + r.bands.map((b) => `<th class="stsub vert"><span>${b}</span></th>`).join('') + '</tr></thead><tbody><tr><td class="stk qidx">DXCC</td>'
        + (r.dxBands || r.bands.map(() => 0)).map((v) => { const [t, k] = C(v); return `<td class="stc ${k}">${t}</td>`; }).join('') + '</tr></tbody></table>';
      g.set(q.rows.map((x) => { let e = {}; try { e = x.extra ? JSON.parse(x.extra) : {}; } catch (_) {}
        return [fmtDate(x.qso_date), x.call, x.freq ?? '', x.mode || '', x.rst_sent || '', x.rst_rcvd || '', flag(x.qsl_sent), flag(x.qsl_rcvd), flag(x.lotw_rcvd), flag(x.eqsl_rcvd), x.name || '', x.qth || '', e.state || '', e.cnty || '', x.cont || '', r.found ? r.dxcc.abbr : '', e.pfx || r.pfx || '', e.app_swisslog_p_wae || i.wae || '', x.cqz ?? '', x.ituz ?? '']; }));
      for (const tr of g.el.querySelectorAll('tbody tr')) [6, 7, 8, 9].forEach((j) => { const td = tr.children[j + 1]; if (td) td.classList.add(td.textContent.trim() === '1' ? 'qi1' : 'qi0'); });
      msg.textContent = `${q.total} QSO avec ${c}`;
    } catch (e) { msg.textContent = 'Erreur : ' + e.message; }
  }
  call.addEventListener('change', go); call.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  const L = (t, f) => el('label', { class: 'qif' }, el('span', {}, t), f);
  const hide = el('button', { onclick: () => { qsoBox.hidden = !qsoBox.hidden; hide.textContent = qsoBox.hidden ? 'Montrer QSOs' : 'Cacher QSOs'; } }, 'Cacher QSOs');
  makeWin(id, 'Infos statistique rapide', el('div', { class: 'qiwin' }, el('div', { class: 'hint' }, 'Suit la ligne choisie dans le carnet et l’indicatif tapé dans Ajout de QSOs.'),
    el('div', { class: 'qitop' }, el('div', { class: 'qic' }, L('Indicatif :', call), el('div', { class: 'qilists' }, el('div', {}, el('div', { class: 'qilab' }, 'DXCC(s):'), dxl), el('div', {}, el('div', { class: 'qilab' }, 'Région(s):'), rgl))),
      el('div', { class: 'qipr' }, L('Pays:', pays), L('Région:', region))),
    el('div', { class: 'qinums' }, L('Distance:', F.dist), L('Continent:', F.cont), L('Dif. Heure:', F.utc), L('WAE:', F.wae), L('Dir. Ant. :', F.az), L('WAZ:', F.waz), L('ITU:', F.itu), L('WPX:', F.wpx)),
    el('div', { class: 'qimid' }, hide, bandsBox, msg), qsoBox), { w: Math.min(1300, $('#desk').clientWidth - 20), h: 620, x: 10, y: 10 });
  call.focus(); call.select(); if (call.value) go();
}
// ---------------------------------------------------------------- Affiche › Prédiction de propagation : modèle simplifié (MUF par la loi de la sécante, absorption de la couche D, pertes en espace libre)
const PROP_FREQS = [[1.8, '#ffff00'], [3.5, '#0000ff'], [7, '#ffffff'], [10.1, '#808080'], [14, '#ff00ff'], [18.1, '#008080'], [21, '#000080'], [25, '#800000'], [28, '#00ff00'], [50, '#808000'], [144, '#800080']];
const propConf = () => { const c = store.get('propConf', {}); return { ssn: 59, flux: 102, prob: 50, freqs: PROP_FREQS.map(([f, col]) => ({ f, col, gain: 0, angle: 8, kw: 0.1 })), ...c }; };
const R_E = 6371, RAD = Math.PI / 180;
function sunPos(t) { // déclinaison et équation du temps (heures) pour une date JS
  const d = (t - Date.UTC(2000, 0, 1, 12)) / 864e5, g = (357.529 + 0.98560028 * d) * RAD, q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * RAD, e = (23.439 - 0.00000036 * d) * RAD;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)) / RAD, dec = Math.asin(Math.sin(e) * Math.sin(L));
  let eqt = (q - ra) / 15; eqt = ((eqt + 12) % 24 + 24) % 24 - 12; return { dec, eqt };
}
function sunElev(lat, lon, t) { const { dec, eqt } = sunPos(t), d = new Date(t), utc = d.getUTCHours() + d.getUTCMinutes() / 60;
  const ha = (utc + lon / 15 + eqt - 12) * 15 * RAD, la = lat * RAD; return Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha)) / RAD; }
function gcPoint(a, b, fr) { const p1 = a.lat * RAD, l1 = a.lon * RAD, p2 = b.lat * RAD, l2 = b.lon * RAD;
  const d = Math.acos(Math.min(1, Math.max(-1, Math.sin(p1) * Math.sin(p2) + Math.cos(p1) * Math.cos(p2) * Math.cos(l2 - l1)))); if (d < 1e-9) return a;
  const A = Math.sin((1 - fr) * d) / Math.sin(d), B = Math.sin(fr * d) / Math.sin(d);
  const x = A * Math.cos(p1) * Math.cos(l1) + B * Math.cos(p2) * Math.cos(l2), y = A * Math.cos(p1) * Math.sin(l1) + B * Math.cos(p2) * Math.sin(l2), z = A * Math.sin(p1) + B * Math.sin(p2);
  return { lat: Math.atan2(z, Math.hypot(x, y)) / RAD, lon: Math.atan2(y, x) / RAD }; }
function antipode(p) { return { lat: -p.lat, lon: p.lon > 0 ? p.lon - 180 : p.lon + 180 }; }
// signal reçu (dBm) et MUF pour une heure UTC donnée
function propAt(a, b, t, F, conf, longPath) {
  let dist = distAz(a, b).d; let pts;
  if (longPath) { dist = 40030 - dist; const m = antipode(gcPoint(a, b, 0.5)); pts = (fr) => (fr < 0.5 ? gcPoint(a, m, fr * 2) : gcPoint(m, b, fr * 2 - 1)); } else pts = (fr) => gcPoint(a, b, fr);
  dist = Math.max(dist, 50);
  const ssn = Math.max(0, +conf.ssn || 0), pf = 1 + ((50 - (+conf.prob || 50)) / 50) * 0.15, h = 300;
  let best = { dbm: -999, muf: 0 };
  for (let n = Math.max(1, Math.ceil(dist / 4000)); n <= Math.max(1, Math.ceil(dist / 4000)) + 2; n++) {
    const Lh = dist / n, D = Lh / (2 * R_E), beta = Math.atan((Math.cos(D) - R_E / (R_E + h)) / Math.sin(D)) / RAD;
    const sinI = (R_E * Math.cos(beta * RAD)) / (R_E + h), secI = Math.min(4.5, 1 / Math.sqrt(Math.max(0.05, 1 - sinI * sinI)));
    let muf = Infinity, absorb = 0;
    for (let k = 0; k < n; k++) {
      const cp = pts((k + 0.5) / n), chi = 90 - sunElev(cp.lat, cp.lon, t), cosx = Math.max(0, Math.cos(chi * RAD));
      const fDay = (6.2 + 0.07 * ssn) * Math.pow(cosx, 0.3), fNight = 2.2 + 0.015 * ssn, foF2 = Math.max(fNight, fDay);
      muf = Math.min(muf, foF2 * secI * pf);
      absorb += cosx > 0 ? (2600 * (1 + 0.0037 * ssn) * Math.pow(cosx, 0.75)) / Math.pow(F.f + 1.4, 1.98) / Math.max(0.2, Math.sin(Math.max(beta, 3) * RAD) * 1.6) : 0.6;
    }
    const slant = n * 2 * Math.hypot(Lh / 2, h * 0.9);
    let loss = 32.45 + 20 * Math.log10(F.f) + 20 * Math.log10(slant) + absorb + 2 * (n - 1) + 16;
    if (F.f > muf) loss += 55 * Math.sqrt(F.f / muf - 1);
    if (beta < F.angle) loss += (F.angle - beta) * 3;
    const dbm = 10 * Math.log10(Math.max(1e-6, F.kw) * 1e6) + 2 * F.gain - loss;
    if (dbm > best.dbm) best = { dbm, muf, n, beta };
  }
  return { ...best, dist };
}
async function winProp(call0) {
  const id = 'prop';
  if (wins.has(id)) closeWin(id);
  await loadConfig();
  const call = el('input', { class: 'up', 'aria-label': 'Partenaire', value: call0 || selCall() || '' }), date = el('input', { type: 'date', 'aria-label': 'Date', value: new Date().toLocaleDateString('sv') });
  const fluxI = el('input', { readOnly: true, 'aria-label': 'Flux solaire', class: 'num', style: 'width:70px' });
  let mode = store.get('propMode', 'dbm'), tz = store.get('propTz', 'local'), lp = false, pos = null;
  const svgBox = el('div', { class: 'prsvg' }), msg = el('span', { class: 'gmsg' });
  const rMode = (k, t) => el('button', { class: mode === k ? 'on' : '', onclick: (e) => { mode = k; store.set('propMode', k); e.target.parentNode.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === e.target)); draw(); } }, t);
  const rTz = (k, t) => el('label', { class: 'chk' }, el('input', { type: 'radio', name: 'prtz', checked: tz === k, onchange: () => { tz = k; store.set('propTz', k); draw(); } }), ' ' + t);
  const lpC = el('input', { type: 'checkbox', onchange: () => { lp = lpC.checked; draw(); } });
  async function locate() {
    const c = call.value.trim().toUpperCase(); if (!c) return;
    msg.textContent = 'Recherche du partenaire…';
    try { const r = await api('/api/quickinfo?call=' + encodeURIComponent(c)); const i = r.info || {}; const me = loc2ll(r.myGrid), him = loc2ll(r.grid) || (Number.isFinite(i.lat) && Number.isFinite(i.lon) ? { lat: i.lat, lon: i.lon } : null);
      if (!me || !him) { pos = null; msg.textContent = !me ? 'Locator de la station inconnu (Fichier › Station).' : `${c} : position inconnue (ni locator ni pays).`; svgBox.replaceChildren(); return; }
      pos = { me, him, utc: Number.isFinite(+i.utc) ? +i.utc : Math.round(him.lon / 15), name: r.found ? r.dxcc.name : c, grid: r.grid }; msg.textContent = ''; wins.get(id)?.setTitle?.(`Prédiction de propagation pour ${c}`); draw();
    } catch (e) { msg.textContent = 'Erreur : ' + e.message; }
  }
  function draw() {
    if (!pos) return;
    const conf = propConf(); fluxI.value = conf.flux;
    const d0 = new Date(date.value + 'T00:00:00Z').getTime(), off = tz === 'utc' ? 0 : tz === 'local' ? -new Date(d0 + 12 * 3600e3).getTimezoneOffset() / 60 : pos.utc;
    const W = 640, H = 340, x0 = 60, y0 = 20, pw = 470, ph = 240, xs = (hr) => x0 + ((hr - 1) / 23) * pw;
    const freqs = conf.freqs.filter((f) => f.f > 0);
    const yMin = mode === 'muf' ? 0 : mode === 'uv' ? -40 : -130, yMax = mode === 'muf' ? 25 : mode === 'uv' ? 40 : -50;
    const ys = (v) => y0 + ph - ((Math.max(yMin, Math.min(yMax, v)) - yMin) / (yMax - yMin)) * ph;
    let s = `<svg viewBox="0 0 ${W} ${H}" class="prchart" role="img" aria-label="Prédiction de propagation"><rect x="${x0}" y="${y0}" width="${pw}" height="${ph}" fill="#7fffff" stroke="#000"/>`;
    const step = mode === 'muf' ? 2 : 5;
    for (let v = yMin; v <= yMax; v += step) s += `<line x1="${x0}" x2="${x0 + pw}" y1="${ys(v)}" y2="${ys(v)}" stroke="#a52a2a" stroke-dasharray="2 3" stroke-width=".6"/><text x="${x0 - 4}" y="${ys(v) + 4}" text-anchor="end" font-size="10">${v}</text>`;
    for (let hr = 1; hr <= 24; hr++) s += `<line y1="${y0}" y2="${y0 + ph}" x1="${xs(hr)}" x2="${xs(hr)}" stroke="#a52a2a" stroke-dasharray="2 3" stroke-width=".6"/><text x="${xs(hr)}" y="${y0 + ph + 14}" text-anchor="middle" font-size="10">${hr}</text>`;
    if (mode === 'muf') for (const v of [1.8, 3.5, 7, 10.1, 14, 18.1, 21]) s += `<line x1="${x0}" x2="${x0 + pw}" y1="${ys(v)}" y2="${ys(v)}" stroke="#00008b" stroke-width="1"/><text x="${x0 - 30}" y="${ys(v) + 5}" font-size="12" font-weight="bold" fill="#00008b" text-anchor="end">${String(v).replace('.', ',')}</text>`;
    if (mode === 'dbm') for (const [lab, v] of [['S9', -73], ['S5', -97], ['S1', -121]]) s += `<line x1="${x0}" x2="${x0 + pw}" y1="${ys(v)}" y2="${ys(v)}" stroke="#00008b" stroke-width="1.2"/><text x="${x0 - 30}" y="${ys(v) + 5}" font-size="14" font-weight="bold" fill="#00008b" text-anchor="end">${lab}</text>`;
    s += `<text x="${x0 - 30}" y="14" font-size="12" font-weight="bold">${mode === 'muf' ? 'Fréquence (MHz)' : mode === 'uv' ? 'dBµV/m' : 'dBm'}</text><text x="${x0 + pw / 2 + 60}" y="14" font-size="12" font-weight="bold" fill="#c00">Prédiction de propagation ${lp ? 'Arc Majeur' : 'Arc Mineur'}</text>`;
    const series = mode === 'muf' ? [{ f: 0, k: 'muf', col: '#ffff00', lab: 'MUF' }, { f: 0, k: 'luf', col: '#0000ff', lab: 'LUF' }, { f: 0, k: 'fot', col: '#ffffff', lab: 'FOT' }] : freqs.map((F) => ({ ...F, lab: `${String(F.f).replace('.', ',')} MHz` }));
    for (const F of series) {
      let pts = [];
      for (let hr = 1; hr <= 24; hr++) { const t = d0 + ((((hr - off) % 24) + 24) % 24) * 3600e3; const r = propAt(pos.me, pos.him, t, F.f ? F : { f: 14, gain: 0, angle: 3, kw: 0.1 }, conf, lp);
        let v = mode === 'uv' ? r.dbm + 77.2 + 20 * Math.log10(F.f) : r.dbm;
        if (mode === 'muf') { if (F.k === 'muf') v = r.muf; else if (F.k === 'fot') v = r.muf * 0.85; else { v = 0.3; for (let f = 0.3; f < r.muf; f += 0.1) { if (propAt(pos.me, pos.him, t, { f, gain: 0, angle: 3, kw: 0.1 }, conf, lp).dbm >= -115) { v = f; break; } } } }
        pts.push([xs(hr), ys(v), v]); }
      // courbe coupée là où le signal passe sous le bas de l'échelle (comme Swisslog)
      let seg = [];
      const flush = () => { if (seg.length > 1) s += `<polyline fill="none" stroke="${F.col}" stroke-width="2" points="${seg.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ')}" clip-path="url(#prclip)"/>`; seg = []; };
      pts.forEach((p, k) => { if (p[2] > yMin) { if (!seg.length && k > 0) seg.push([pts[k - 1][0], ys(yMin - 1), yMin]); seg.push(p); } else if (seg.length) { seg.push([p[0], ys(yMin - 1), yMin]); flush(); } });
      flush();
    }
    { const now = new Date(), cur = ((now.getUTCHours() + now.getUTCMinutes() / 60 + off) % 24 + 24) % 24; if (date.value === now.toLocaleDateString('sv') && cur >= 1) s += `<line x1="${xs(cur)}" x2="${xs(cur)}" y1="${y0}" y2="${y0 + ph}" stroke="#ff0000" stroke-dasharray="5 3" stroke-width="1.2"/>`; }
    s += `<clipPath id="prclip"><rect x="${x0}" y="${y0}" width="${pw}" height="${ph}"/></clipPath>`;
    // légende
    series.forEach((F, i) => { s += `<line x1="${x0 + pw + 14}" x2="${x0 + pw + 30}" y1="${y0 + 12 + i * 15}" y2="${y0 + 12 + i * 15}" stroke="${F.col}" stroke-width="3"/><text x="${x0 + pw + 34}" y="${y0 + 16 + i * 15}" font-size="10">${F.lab}</text>`; });
    // soleil : heures de jour à l'origine et chez le partenaire
    const bar = (p, y, lab) => { let out = '', on = null; for (let m = 0; m <= 23 * 60; m += 10) { const hr = 1 + m / 60, t = d0 + ((((hr - off) % 24) + 24) % 24) * 3600e3, day = sunElev(p.lat, p.lon, t) > -0.833;
        if (day && on === null) on = hr; if ((!day || m === 23 * 60) && on !== null) { out += `<rect x="${xs(on)}" y="${y}" width="${Math.max(1, xs(hr) - xs(on))}" height="9" fill="#ffff00" stroke="#000" stroke-width=".5"/>`; on = null; } }
      return out + `<text x="${x0 + pw + 14}" y="${y + 9}" font-size="11" font-weight="bold" fill="#000">${lab}</text>`; };
    s += `<text x="10" y="${y0 + ph + 40}" font-size="12" font-weight="bold">Soleil</text>` + bar(pos.me, y0 + ph + 24, 'Origine') + bar(pos.him, y0 + ph + 40, call.value.trim().toUpperCase());
    s += `<text x="${x0 + pw + 14}" y="${y0 + ph + 14}" font-size="12" font-weight="bold">${tz === 'utc' ? 'UTC' : tz === 'local' ? 'Local' : 'Partenaire'}</text></svg>`;
    svgBox.innerHTML = s;
    const r12 = propAt(pos.me, pos.him, d0 + 12 * 3600e3, { f: 14, gain: 0, angle: 3, kw: 0.1 }, conf, lp);
    msg.textContent = `${pos.name}${pos.grid ? ' (' + pos.grid + ')' : ''} — ${Math.round(r12.dist).toLocaleString('fr-BE')} km${lp ? ' (long path)' : ''} · modèle simplifié, à titre indicatif`;
  }
  call.addEventListener('change', locate); call.addEventListener('keydown', (e) => { if (e.key === 'Enter') locate(); }); date.addEventListener('change', draw);
  makeWin(id, `Prédiction de propagation pour ${call.value}`, el('div', { class: 'prwin' },
    el('div', { class: 'prtop' }, el('strong', {}, 'Partenaire :'), call, el('strong', {}, 'Date :'), date, el('strong', {}, 'Flux solaire :'), fluxI, el('button', { onclick: () => winPropConf(draw) }, 'Paramètres...')),
    svgBox, el('div', { class: 'prbot' }, el('span', { class: 'prseg' }, rMode('dbm', 'dBm'), rMode('uv', 'uV/m'), rMode('muf', 'MUF')), el('span', { class: 'prtz' }, el('strong', {}, 'Heure :'), rTz('utc', 'UTC'), rTz('local', 'Local'), rTz('partner', 'Partenaire')), el('label', { class: 'chk' }, lpC, ' Long Path')), msg),
    { w: 720, x: 300, y: 20 });
  // flux solaire du jour (NOAA) s'il n'a pas été saisi à la main
  api('/api/solar').then((s) => { if (s && s.flux && !store.get('propConf', {}).manual) { const c = propConf(); c.flux = s.flux; c.ssn = s.ssn ?? c.ssn; c.updated = new Date(s.at).toLocaleString('fr-BE'); store.set('propConf', c); draw(); } }).catch(() => {});
  fluxI.value = propConf().flux; locate();
}
// Paramètres : spots solaires, flux, probabilité, fréquences (couleur), gain, angle vertical minimum, puissance
function winPropConf(after) {
  const id = 'propconf'; if (wins.has(id)) return makeWin(id);
  const c = propConf();
  const ssn = el('input', { 'aria-label': 'Spots solaires', class: 'num', value: c.ssn }), flux = el('input', { 'aria-label': 'Flux solaire', class: 'num', value: c.flux });
  const prob = el('select', { 'aria-label': 'Probabilité en %' }, ...[10, 25, 50, 75, 90].map((p) => el('option', { value: p, selected: +c.prob === p }, p)));
  flux.addEventListener('input', () => { const f = +flux.value; if (f > 60) ssn.value = Math.max(0, Math.round((Math.sqrt(93918.4 + 1123.6 * (f - 63.7)) - 406.37) / 0.5618)); });
  const rows = [...c.freqs]; while (rows.length < 13) rows.push({ f: 0, col: '#ffffff', gain: 0, angle: 8, kw: 0.1 });
  const tb = el('tbody', {}, ...rows.map((r) => el('tr', {}, el('td', {}, el('input', { type: 'color', value: r.col, 'aria-label': 'Couleur', onchange: (e) => { r.col = e.target.value; } }), el('input', { class: 'num', value: String(r.f.toFixed(2)).replace('.', ','), 'aria-label': 'Fréquence en MHz', oninput: (e) => { r.f = +e.target.value.replace(',', '.') || 0; } })),
    ...['gain', 'angle', 'kw'].map((k) => el('td', {}, el('input', { class: 'num', value: String((+r[k]).toFixed(k === 'kw' ? 3 : 2)).replace('.', ','), 'aria-label': k, oninput: (e) => { r[k] = +e.target.value.replace(',', '.') || 0; } }))))));
  const ok = () => { store.set('propConf', { ...c, ssn: +ssn.value || 0, flux: +flux.value || 0, prob: +prob.value, freqs: rows.filter((r) => r.f > 0), manual: +flux.value !== c.flux || +ssn.value !== c.ssn ? true : c.manual }); closeWin(id); if (after) after(); };
  makeWin(id, 'Prédiction de propagation : Paramètres', el('div', { class: 'pcwin' },
    el('div', { class: 'pctop' }, el('label', { class: 'agl' }, el('span', {}, 'Spots solaires :'), ssn), el('label', { class: 'agl' }, el('span', {}, 'Flux solaire :'), flux), el('label', { class: 'agl' }, el('span', {}, 'Probabilité en % :'), prob),
      el('div', { class: 'hint' }, `Mis à jour : ${c.updated || '—'} (NOAA)`, el('button', { onclick: async () => { const s = await api('/api/solar?force=1'); if (s.flux) { flux.value = s.flux; ssn.value = s.ssn ?? ssn.value; c.manual = false; } } }, '⟳'))),
    el('table', { class: 'mini-table pctab' }, el('thead', {}, el('tr', {}, el('th', {}, 'Fréquences en MHz'), el('th', {}, 'Gain en dB'), el('th', {}, 'Angle vertical minimum'), el('th', {}, 'Puissance en kW'))), tb),
    el('div', { class: 'hint' }, 'Mettre les entrées non désirées à 0.0'),
    el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: ok }, '✔ OK'), el('button', { onclick: () => closeWin(id) }, '✖ Annuler'))), { w: 620, x: 340, y: 30 });
}
// Affiche › Carte de bande WSJTX / JTDX / MSHV : décodages reçus en UDP, placés sur l'échelle audio (Hz)
async function winJtMap() {
  const id = 'jtmap'; if (wins.has(id)) return makeWin(id);
  let info = { instances: [], decodes: [], conf: {} }; try { info = await api('/api/wsjtx'); } catch (_) {}
  let inst = info.instances, decodes = info.decodes, cur = store.get('jtInst', inst[0] ? inst[0].id : 'WSJT-X'), pph = store.get('jtZoom', 0.9), age = store.get('jtAge', 30);
  const svgNS = 'http://www.w3.org/2000/svg', S2 = (t, at = {}, ...k) => { const e = document.createElementNS(svgNS, t); for (const [x, v] of Object.entries(at)) e.setAttribute(x, v); e.append(...k); return e; };
  const box = el('div', { class: 'bmscroll jtscroll' }), st = el('span', { class: 'gmsg' }), sel = el('select', { 'aria-label': 'Programme' });
  const ageSel = el('select', { 'aria-label': 'Âge des décodages' }, ...[15, 30, 60, 120, 300].map((s) => el('option', { value: s, selected: s === age }, s < 60 ? s + ' s' : s / 60 + ' min')));
  ageSel.addEventListener('change', () => { age = +ageSel.value; store.set('jtAge', age); draw(false); });
  sel.addEventListener('change', () => { cur = sel.value; store.set('jtInst', cur); draw(true); });
  const I = () => inst.find((x) => x.id === cur);
  const title = () => { const i = I(); return `${cur}: ${TR_(i && i.active ? 'Actif' : 'Inactif')}`; };
  const fillSel = () => { const ids = [...new Set([cur, ...inst.map((x) => x.id)])]; sel.replaceChildren(...ids.map((x) => { const i = inst.find((y) => y.id === x); return el('option', { value: x, selected: x === cur }, `${x}: ${i && i.active ? 'Actif' : 'Inactif'}`); })); };
  const COLOR = (d) => (d.st === 'N' ? '#dc2626' : d.bst === 'N' ? '#c2410c' : d.st === 'W' || d.bst === 'W' ? '#1d4ed8' : '#111827');
  function draw(scroll) {
    const i = I(), now = Date.now(), LO = 0, HI = 3200, TOP = 12, yOf = (f) => TOP + (f - LO) * pph, H = Math.round((HI - LO) * pph) + TOP * 2, X0 = 62, LBL = 92, LH = 15;
    const m = new Map(); for (const d of decodes) if (d.id === cur && now - d.at <= age * 1000) m.set(d.call, d);
    const list = [...m.values()].sort((x, y) => x.df - y.df);
    let last = -1e9; const pos = list.map((d) => { const y = Math.max(yOf(d.df), last + LH); last = y; return y; });
    const Hall = Math.max(H, last + LH + 6), svg = S2('svg', { width: Math.max(200, box.clientWidth - 2), height: Hall, class: 'bmsvg' });
    svg.append(S2('rect', { x: 0, y: 0, width: 56, height: Hall, class: 'bmscale' }), S2('line', { x1: X0, y1: TOP, x2: X0, y2: H - TOP, class: 'bmaxis' }));
    const step = pph >= 0.6 ? 10 : pph >= 0.25 ? 50 : 100, lab = pph >= 0.6 ? 100 : 500;
    for (let f = LO; f <= HI; f += step) { const y = yOf(f), big = f % lab === 0, mid = !big && f % (lab / 2) === 0;
      svg.append(S2('line', { x1: X0 - (big ? 12 : mid ? 8 : 4), y1: y, x2: X0, y2: y, class: 'bmtick' })); if (big) svg.append(S2('text', { x: X0 - 16, y: y + 4, class: 'bmlab', 'text-anchor': 'end' }, String(f))); }
    list.forEach((d, k) => { const y0 = yOf(d.df), y = pos[k], txt = d.call;
      const g = S2('g', { class: 'bmspot' + (d.cq ? ' jtcq' : ''), tabindex: 0 }, S2('title', {}, `${d.call} — ${d.df} Hz, ${d.snr} dB, DT ${d.dt}\n${d.msg}\n${d.country || ''}${d.st === 'N' ? ' — NOUVEAU DXCC' : d.bst === 'N' ? ' — nouvelle bande' : ''}\nClic : infos · double-clic : Ajout de QSO`),
        S2('line', { x1: X0, y1: y0, x2: LBL - 4, y2: y, stroke: '#14532d' }), S2('rect', { x: LBL - 2, y: y - 11, width: txt.length * 8.2 + 6, height: 14, class: 'bmbg' }),
        S2('text', { x: LBL + 1, y, class: 'bmcall' + (d.st === 'N' ? ' bmnew' : ''), fill: COLOR(d) }, txt), S2('text', { x: LBL + txt.length * 8.2 + 10, y, class: 'jtsnr' }, (d.snr > 0 ? '+' : '') + d.snr));
      g.addEventListener('click', () => { if (typeof followCall === 'function') followCall(d.call); st.textContent = d.msg; });
      g.addEventListener('dblclick', () => clusterToQso({ call: d.call, qrg: Math.round((d.dial + d.df) / 10) / 100, mode: d.mode === '~' || d.mode === '+' ? (d.mode === '+' ? 'FT4' : 'FT8') : (i && i.mode) || d.mode }));
      svg.append(g); });
    if (i) { const arrow = (f, cls, t) => { const y = yOf(f); svg.append(S2('path', { d: `M${X0 - 30},${y - 5} L${X0 - 18},${y - 5} L${X0 - 18},${y - 9} L${X0 - 8},${y} L${X0 - 18},${y + 9} L${X0 - 18},${y + 5} L${X0 - 30},${y + 5} Z`, class: cls }, S2('title', {}, t))); };
      if (i.txDf) arrow(i.txDf, 'jttx', `Tx DF ${i.txDf} Hz`); if (i.rxDf) arrow(i.rxDf, 'bmarrow', `Rx DF ${i.rxDf} Hz`); }
    svg.append(S2('text', { x: 6, y: Hall - 6, class: 'bmkhz' }, 'Hz'));
    const keep = box.scrollTop; box.replaceChildren(svg); fillSel();
    const w = wins.get(id); if (w) w.setTitle(title() + (i && i.dial ? ` — ${(i.dial / 1e6).toFixed(3)} MHz ${i.mode || ''}` : ''));
    box.scrollTop = scroll ? Math.max(0, yOf(i && i.rxDf ? i.rxDf : 1100) - box.clientHeight / 3) : keep;
    st.textContent = info.conf && info.conf.enabled ? (i && i.active ? `${list.length} station${list.length > 1 ? 's' : ''} décodée${list.length > 1 ? 's' : ''} (${age < 60 ? age + ' s' : age / 60 + ' min'})` : `En attente des données UDP de ${cur} (port ${info.conf.port})`) : 'Réception UDP arrêtée : cliquez sur ⚙';
  }
  const zoom = (k) => { const c = (box.scrollTop + box.clientHeight / 2 - 12) / pph; pph = Math.min(6, Math.max(0.1, pph * k)); store.set('jtZoom', pph); draw(false); box.scrollTop = Math.max(0, c * pph + 12 - box.clientHeight / 2); };
  makeWin(id, title(), el('div', { class: 'bmwin' }, el('div', { class: 'bmtools' }, el('button', { title: 'Zoom avant', 'aria-label': 'Zoom avant', onclick: () => zoom(1.5) }, '🔍+'), el('button', { title: 'Zoom arrière', 'aria-label': 'Zoom arrière', onclick: () => zoom(1 / 1.5) }, '🔍−'),
    sel, ageSel, el('button', { title: 'Réception UDP de WSJT-X / JTDX / MSHV', onclick: () => winJtConf(() => api('/api/wsjtx').then((r) => { info = r; inst = r.instances; draw(false); })) }, '⚙')), box, st),
    { w: 330, h: Math.min(820, $('#desk').clientHeight - 20), x: Math.max(0, $('#desk').clientWidth - 690), y: 4 });
  { let rt = null; new ResizeObserver(() => { clearTimeout(rt); rt = setTimeout(() => draw(false), 80); }).observe(box); }
  box.addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); zoom(e.deltaY < 0 ? 1.25 : 0.8); } }, { passive: false });
  let pend = null; const later = () => { if (!pend) pend = setTimeout(() => { pend = null; draw(false); }, 300); };
  const sub = (ev, d) => {
    if (ev === 'wsjtx') { decodes.push(d); if (decodes.length > 2000) decodes.splice(0, decodes.length - 2000); if (!inst.some((x) => x.id === d.id)) inst.push({ id: d.id, active: true }); if (d.id === cur) later(); }
    else if (ev === 'wsjtxst') { inst = d; if (!inst.some((x) => x.id === cur) && inst[0]) { cur = inst[0].id; } later(); }
    else if (ev === 'wsjtxclr' && d === cur) { decodes = decodes.filter((x) => x.id !== cur); later(); }
  };
  const tick = setInterval(() => draw(false), 5000);
  wins.get(id).onclose = () => { clusterUnsub(sub); clearInterval(tick); };
  draw(true); clusterSubs.add(sub); clusterStream();
}
// Options › Interface Modes Numériques › WSJT-X / JTDX / MSHV / JS8Call Réglages UDP (comme Swisslog)
//  Principale : décodages (Carte de bande WSJT) + mise en log ; Redirection : copie des paquets vers un autre programme (GridTracker…)
//  SEULEMENT les requêtes de mise en log de QSO : 5 emplacements (UDP, ou TCP pour le 1er)
async function winJtConf(done) {
  const id = 'jtconf'; if (wins.has(id)) return makeWin(id);
  const r = await api('/api/wsjtx'), c = r.conf, host = location.hostname;
  const I = (v, l, w) => el('input', { value: v ?? '', 'aria-label': l, style: `width:${w}px` }), C = (v, l) => el('input', { type: 'checkbox', checked: !!v, 'aria-label': l });
  const H = (t) => el('span', { class: 'jth' }, t), cell = (h, e) => el('div', { class: 'jtc' }, H(h), e);
  const prog = (v, l) => { const i = el('input', { value: v || '', 'aria-label': l, style: 'flex:1' }), f = el('input', { type: 'file', accept: '.exe', style: 'display:none', onchange: () => { if (f.files[0] && !i.value.trim()) i.value = f.files[0].name; } });
    return [i, el('button', { title: 'Le navigateur ne donne que le nom du fichier : complétez le chemin', onclick: () => f.click() }, '📂'), f]; };
  const M = { on: C(c.enabled, 'Actif'), ip: I(c.ip || host, 'Adresse IP', 150), port: I(c.port, 'Port', 70), red: C(c.redirect, 'Redirection'), rip: I(c.rip, 'Adresse IP de redirection', 150), rport: I(c.rport, 'Port de redirection', 70), prog: prog(c.prog, 'Empl. du Programme'), auto: C(c.auto, 'Départ automatique') };
  const S = c.slots.map((s, i) => ({ on: C(s.on, 'Actif'), ip: I(s.ip, 'Adresse IP', 150), port: I(s.port, 'Port', 70), tcp: i === 0 ? C(s.tcp, 'TCP') : null, prog: prog(s.prog, 'Empl. du Programme'), auto: C(s.auto, 'Départ automatique') }));
  const st = (k) => (r.logState || {})[k] || '', msg = el('div', { class: 'gmsg' }, r.error ? 'Erreur : ' + r.error : r.port ? `Écoute des décodages sur le port UDP ${r.port}` : '');
  const row2 = (p, a) => el('div', { class: 'jtr' }, el('div', { class: 'jtc', style: 'flex:1' }, H('Empl. du Programme :'), el('div', { class: 'jtpr' }, ...p.prog)), cell('Départ automatique', p.auto));
  const slot = (p, i) => el('div', { class: 'jtslot' }, el('div', { class: 'jtr' }, cell('Actif', p.on), cell('Adresse IP :', p.ip), cell('Port :', p.port), p.tcp ? cell('TCP', p.tcp) : '', el('span', { class: 'jtst' }, st('slot' + (i + 1)))), row2(p));
  const ok = async () => {
    const b = { enabled: M.on.checked, ip: M.ip.value, port: +M.port.value, redirect: M.red.checked, rip: M.rip.value, rport: +M.rport.value, prog: M.prog[0].value, auto: M.auto.checked,
      slots: S.map((p) => ({ on: p.on.checked, ip: p.ip.value, port: +p.port.value, tcp: !!(p.tcp && p.tcp.checked), prog: p.prog[0].value, auto: p.auto.checked })) };
    const used = [b.enabled && b.port, ...b.slots.map((x) => x.on && x.port)].filter(Boolean), n1 = r.n1mm || {};
    if (new Set(used).size < used.length) return alertWin('Deux fonctions actives utilisent le même port UDP : choisissez des ports différents.');
    if (n1.enabled && used.includes(+n1.port)) return alertWin(`Le port ${n1.port} est déjà utilisé par l’interface Digital Master 780 / N1MM : choisissez un autre port.`);
    try { const x = await jpost('/api/wsjtx/conf', b, 'PUT'); if (x.error) { msg.textContent = 'Erreur : ' + x.error; return; } closeWin(id); if (done) done(); } catch (e) { msg.textContent = 'Erreur : ' + e.message; } };
  makeWin(id, 'WSJT-X / JTDX / MSHV / JS8Call Réglages UDP', el('div', { class: 'jtw' },
    el('div', { class: 'jtt' }, 'Principale'), el('div', { class: 'jtfs' }, el('div', { class: 'jtr' }, cell('Actif', M.on), cell('Adresse IP :', M.ip), cell('Port :', M.port), cell('Redirection', M.red), cell('Adresse IP :', M.rip), cell('Port :', M.rport)), row2(M)),
    el('div', { class: 'jtt' }, 'SEULEMENT les requêtes de mise en log de QSO'), el('div', { class: 'jtfs' }, ...S.map(slot)),
    el('div', { class: 'hint jthelp' }, el('b', {}, 'Dans WSJT-X / JTDX : '), `Réglages → Compte rendu → Serveur UDP : ${host}, port ${M.port.value}. Les QSO mis en log par le programme arrivent directement dans le carnet ; les emplacements « mise en log » servent aux autres programmes (2e instance, JS8Call, « Secondary UDP server » ADIF…). `,
      el('b', {}, 'Sur le VPS : '), 'ouvrez les ports, par ex. « sudo ufw allow 2237/udp ». Empl. du Programme et Départ automatique sont gardés, mais le serveur ne peut pas lancer un programme sur votre PC.'), msg,
    el('div', { class: 'wbtns', style: 'justify-content:center' }, el('button', { class: 'ok', onclick: ok }, '✔ OK'))), { w: 640, h: 800, x: 260, y: 8 });
}
// Options › Interface Modes Numériques › Digital Master 780 / N1MM : QSO envoyés en UDP (XML <contactinfo>, port 12060)
async function winN1mm() {
  const r = await api('/api/wsjtx'), n = r.n1mm || { enabled: false, port: 12060 }, c = r.conf;
  const busy = (p) => (c.enabled && +c.port === +p) || c.slots.some((s) => s.on && +s.port === +p);
  if (!n.enabled && busy(n.port)) return alertWin(`Vous avez activé l’enregistrement en temps réel via UDP sur le port ${n.port}, ce qui entre en conflit avec cette fonction.\nAvant d’activer cette fonction, vous devrez changer le port UDP de la configuration de l’enregistrement en temps réel en un autre port.`, 'Avertissement');
  const id = 'n1mm'; if (wins.has(id)) return makeWin(id);
  const on = el('input', { type: 'checkbox', checked: !!n.enabled }), port = el('input', { value: n.port, 'aria-label': 'Port UDP', style: 'width:80px' }), msg = el('span', { class: 'gmsg' }, n.enabled ? (r.logState || {}).n1mm || '' : '');
  makeWin(id, 'Digital Master 780 / N1MM', el('div', { class: 'cbedit' }, el('label', { class: 'chk' }, on, ' Actif : enregistrer les QSO envoyés par DM780 / N1MM Logger+ (UDP, XML « contactinfo »)'),
    el('label', { class: 'agl' }, el('span', {}, 'Port UDP :'), port),
    el('p', { class: 'hint' }, `Dans DM780 ou N1MM Logger+ (Config → Broadcast Data → Contacts) : adresse ${location.hostname}:${port.value}. Sur le VPS : « sudo ufw allow ${port.value}/udp ».`), msg,
    el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: async () => {
      if (on.checked && busy(port.value)) return alertWin(`Vous avez activé l’enregistrement en temps réel via UDP sur le port ${port.value}, ce qui entre en conflit avec cette fonction.\nAvant d’activer cette fonction, vous devrez changer le port UDP de la configuration de l’enregistrement en temps réel en un autre port.`, 'Avertissement');
      try { await jpost('/api/n1mm', { enabled: on.checked, port: +port.value }, 'PUT'); closeWin(id); } catch (e) { msg.textContent = 'Erreur : ' + e.message; } } }, '✔ OK'), el('button', { onclick: () => closeWin(id) }, '✖ Annuler'))), { w: 520, x: 320, y: 90 });
}
// Affiche › Carte de bande : spots du DX-Cluster sur l'échelle des fréquences de la bande (comme Swisslog)
const BM_BTNS = [['1.8', '160m'], ['3.5', '80m'], ['5,3', '60m'], ['7', '40m'], ['10', '30m'], ['14', '20m'], ['18', '17m'], ['21', '15m'], ['24', '12m'], ['28', '10m'], ['50', '6m'], ['144', '2m'], ['432', '70cm']];
async function winBandMap() {
  const id = 'bandmap'; if (wins.has(id)) return makeWin(id);
  const bandRow = (b) => (CONFIG && CONFIG.bands.find((x) => x[0] === b)) || null;
  const curQrg = () => { const t = parseFloat(String($('#lcd-f')?.textContent || '').replace(/\s/g, '').replace(',', '.')); return Number.isFinite(t) && t > 0 ? t : +store.get('lastFreq', 7077); };
  let band = store.get('bmBand', bandOf(curQrg()) || '40m'), ppk = store.get('bmZoom.' + band, 4), maxAge = store.get('bmAge', 30);
  let spots = [];
  const svgNS = 'http://www.w3.org/2000/svg', S2 = (t, at = {}, ...k) => { const e = document.createElementNS(svgNS, t); for (const [x, v] of Object.entries(at)) e.setAttribute(x, v); e.append(...k); return e; };
  const box = el('div', { class: 'bmscroll' }), st = el('span', { class: 'gmsg' });
  const btns = BM_BTNS.map(([t, b]) => el('button', { class: 'bmb', 'data-b': b, disabled: !bandRow(b), onclick: () => setBand(b, true) }, t));
  // CAT : un clic sur un indicatif règle l'émetteur sur sa QRG (et sa bande) ; sans interface transceiver, la QRG du log (Ajout de QSO) est réglée
  let cat = store.get('bmCat', false);
  const bCat = el('button', { class: 'bmb' + (cat ? ' on' : ''), title: 'CAT : un clic sur un indicatif règle le transceiver sur sa fréquence', onclick: () => { cat = !cat; store.set('bmCat', cat); bCat.classList.toggle('on', cat); st.textContent = cat ? 'CAT actif : cliquez un indicatif pour régler la QRG' : 'CAT arrêté'; } }, 'CAT');
  const tune = (s) => { store.set('lastFreq', s.qrg); const l = $('#lcd-f'); if (l) l.textContent = lcdFreq(s.qrg); const lm = $('#lcd-m'); if (lm && s.mode) lm.textContent = s.mode;
    const w = wins.get('add'); if (w) { const fq = w.querySelector('input[aria-label="QRG en kHz"]'); if (fq) { fq.value = String(s.qrg); fq.dispatchEvent(new Event('change', { bubbles: true })); } const md = w.querySelector('[aria-label="Mode"]'); if (md && s.mode && [...md.options].some((o) => o.value === s.mode)) { md.value = s.mode; md.dispatchEvent(new Event('change', { bubbles: true })); } }
    if (typeof trxTune === 'function') trxTune(s.qrg, s.mode); };
  const age = el('select', { 'aria-label': 'Âge maximum des spots', title: 'Spots affichés : âge maximum' }, ...[10, 15, 30, 60, 120, 240].map((m) => el('option', { value: m, selected: m === maxAge }, m + ' min')));
  age.addEventListener('change', () => { maxAge = +age.value; store.set('bmAge', maxAge); draw(false); });
  const COLOR = (s) => (s.st === 'N' ? '#dc2626' : s.bst === 'N' ? '#c2410c' : s.st === 'W' || s.bst === 'W' ? '#1d4ed8' : '#111827');
  const TIP = (s) => `${s.call} — ${s.qrg.toFixed(2)} kHz ${s.mode || ''}\n${s.country || ''}${s.st === 'N' ? ' — NOUVEAU DXCC' : s.bst === 'N' ? ' — nouvelle bande' : s.st === 'W' ? ' — pas encore confirmé' : ''}\nDX de ${s.de} à ${s.time}Z : ${s.comment}\nClic : infos · double-clic : Ajout de QSO`;
  function setBand(b, scroll) { if (!bandRow(b)) return; band = b; store.set('bmBand', b); ppk = store.get('bmZoom.' + b, b === '2m' || b === '70cm' ? 0.5 : b === '6m' ? 1 : 4); draw(scroll); }
  function draw(scroll) {
    btns.forEach((x) => x.classList.toggle('on', x.dataset.b === band));
    const r = bandRow(band); if (!r) { box.replaceChildren(el('div', { class: 'hint', style: 'padding:10px' }, 'Bande inconnue.')); return; }
    const lo = +r[1], hi = +r[2], now = Date.now(), q = curQrg();
    // le dernier spot de chaque indicatif dans la bande et l'âge choisi
    const m = new Map(); for (const s of spots) if (s.qrg >= lo && s.qrg <= hi && now - (s.at || now) <= maxAge * 60e3) m.set(s.call, s);
    const list = [...m.values()].sort((x, y) => x.qrg - y.qrg);
    const TOP = 12, H = Math.max(200, Math.round((hi - lo) * ppk)) + TOP * 2, yOf = (f) => TOP + (f - lo) * ppk, X0 = 62, LBL = 92, LH = 15;
    // étiquettes : à la hauteur de leur fréquence, poussées vers le bas si elles se chevauchent (trait de rappel)
    let last = -1e9; const pos = list.map((s) => { const y = Math.max(yOf(s.qrg), last + LH); last = y; return y; });
    const Hall = Math.max(H, last + LH + 6), svg = S2('svg', { width: Math.max(200, box.clientWidth - 2), height: Hall, class: 'bmsvg' });
    svg.append(S2('rect', { x: 0, y: 0, width: 56, height: Hall, class: 'bmscale' }), S2('line', { x1: X0, y1: TOP, x2: X0, y2: H - TOP, class: 'bmaxis' }));
    const step = ppk >= 3 ? 1 : ppk >= 0.6 ? 5 : ppk >= 0.12 ? 25 : 100, lab = step * (ppk >= 3 ? 10 : ppk >= 0.6 ? 10 : 4);
    for (let f = Math.ceil(lo / step) * step; f <= hi; f += step) { const y = yOf(f), big = f % lab === 0, mid = !big && f % (lab / 2) === 0;
      svg.append(S2('line', { x1: X0 - (big ? 12 : mid ? 8 : 4), y1: y, x2: X0, y2: y, class: 'bmtick' }));
      if (big) svg.append(S2('text', { x: X0 - 16, y: y + 4, class: 'bmlab', 'text-anchor': 'end' }, String(+f.toFixed(1)).replace('.', ','))); }
    list.forEach((s, i) => { const y0 = yOf(s.qrg), y = pos[i], col = COLOR(s);
      const g = S2('g', { class: 'bmspot', tabindex: 0 }, S2('title', {}, TIP(s)), S2('line', { x1: X0, y1: y0, x2: LBL - 4, y2: y, stroke: '#1e3a8a' }),
        S2('rect', { x: LBL - 2, y: y - 11, width: s.call.length * 8.2 + 6, height: 14, class: 'bmbg' }), S2('text', { x: LBL + 1, y: y, class: 'bmcall' + (s.st === 'N' ? ' bmnew' : ''), fill: col }, s.call));
      g.addEventListener('click', () => { if (typeof followCall === 'function') followCall(s.call); st.textContent = `${s.call} ${s.qrg.toFixed(2)} ${s.mode || ''} — ${s.country || ''}`;
        if (cat) { tune(s); draw(false); st.textContent = `CAT : ${s.qrg.toFixed(2)} kHz ${s.mode || ''} (${s.call})` + (typeof trxTune === 'function' ? '' : ' — QRG du log ; interface transceiver à venir'); } });
      g.addEventListener('dblclick', () => clusterToQso(s)); g.addEventListener('keydown', (e) => { if (e.key === 'Enter') clusterToQso(s); });
      svg.append(g); });
    if (q >= lo && q <= hi) { const y = yOf(q); svg.append(S2('path', { d: `M${X0 - 30},${y - 5} L${X0 - 18},${y - 5} L${X0 - 18},${y - 9} L${X0 - 8},${y} L${X0 - 18},${y + 9} L${X0 - 18},${y + 5} L${X0 - 30},${y + 5} Z`, class: 'bmarrow' }, S2('title', {}, `QRG courante : ${q} kHz`))); }
    svg.append(S2('text', { x: 6, y: Hall - 6, class: 'bmkhz' }, 'kHz'));
    const keep = box.scrollTop; box.replaceChildren(svg);
    const w = wins.get(id); if (w) w.setTitle(`${String(q.toFixed ? q.toFixed(2) : q).replace('.', ',')} DXCC — Carte de bande ${band}`);
    if (scroll) box.scrollTop = Math.max(0, (q >= lo && q <= hi ? yOf(q) : TOP) - box.clientHeight / 3); else box.scrollTop = keep;
    st.textContent = `${list.length} spot${list.length > 1 ? 's' : ''} sur ${band} (${maxAge} min)`;
  }
  const zoom = (k) => { const r = bandRow(band); if (!r) return; const center = (box.scrollTop + box.clientHeight / 2 - 12) / ppk + +r[1];
    ppk = Math.min(40, Math.max(0.02, ppk * k)); store.set('bmZoom.' + band, ppk); draw(false); box.scrollTop = Math.max(0, (center - r[1]) * ppk + 12 - box.clientHeight / 2); };
  makeWin(id, 'Carte de bande', el('div', { class: 'bmwin' }, el('div', { class: 'bmbands' }, ...btns, bCat),
    el('div', { class: 'bmtools' }, el('button', { title: 'Zoom avant', 'aria-label': 'Zoom avant', onclick: () => zoom(1.5) }, '🔍+'), el('button', { title: 'Zoom arrière', 'aria-label': 'Zoom arrière', onclick: () => zoom(1 / 1.5) }, '🔍−'), age,
      el('button', { title: 'Paramètres du DX-Cluster', onclick: () => winClusterConf() }, '⚙')), box, st), { w: 330, h: Math.min(760, $('#desk').clientHeight - 20), x: Math.max(0, $('#desk').clientWidth - 350), y: 4 });
  { let rt = null; new ResizeObserver(() => { clearTimeout(rt); rt = setTimeout(() => draw(false), 80); }).observe(box); }
  box.addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); zoom(e.deltaY < 0 ? 1.25 : 0.8); } }, { passive: false });
  const sub = (ev, d) => { if (ev === 'spot') { spots.push(d); if (spots.length > 3000) spots.splice(0, spots.length - 3000); if (d.band === band || (bandRow(band) && d.qrg >= bandRow(band)[1] && d.qrg <= bandRow(band)[2])) draw(false); } };
  const tick = setInterval(() => draw(false), 60e3);
  wins.get(id).onclose = () => { clusterUnsub(sub); clearInterval(tick); };
  try { const r = await api('/api/cluster/spots?n=2000'); spots = r.spots; if (!r.spots.length) st.textContent = 'Aucun spot : le DX-Cluster est-il configuré (⚙) ?'; } catch (_) {}
  draw(true); clusterSubs.add(sub); clusterStream();
}
// Affiche › Messages DX-Cluster (Ctrl+D) : « Messages DX DXCluster »
let clusterES = null; const clusterSubs = new Set();
function clusterStream() {
  if (clusterES) return clusterES;
  clusterES = new EventSource('/api/cluster/stream');
  for (const ev of ['spot', 'line', 'state', 'wsjtx', 'wsjtxst', 'wsjtxclr', 'udplog', 'olog', 'qslsync', 'refdata']) clusterES.addEventListener(ev, (e) => { const d = JSON.parse(e.data); for (const f of clusterSubs) f(ev, d); });
  return clusterES;
}
// enregistrement en temps réel (WSJT-X, JTDX, MSHV, JS8Call, DM780 / N1MM) : le carnet se recharge quand un QSO arrive
const udplogSub = (ev, d) => {
  // tables de référence remplacées (base des statistiques, table des pays) : listes de statistiques et versions relues
  if (ev === 'refdata') { memberDefs = null; AWINFO = null; api('/api/statdb/version').then((v) => (STATV = v)).catch(() => {}); const s = document.getElementById('st-right'); if (s) s.textContent = TR_('Tables de référence mises à jour'); return; }
  if (ev === 'olog') { const st = document.getElementById('st-right'), ok = d.results.filter((r) => r.ok).map((r) => r.svc);
    if (st && ok.length) st.textContent = `${d.call} envoyé vers ${ok.join(', ')}`;
    for (const r of d.results) if (!r.ok && !r.silent) alertWin(`${r.svc} : le QSO avec ${d.call} n\u2019a pas été envoyé.\n${r.msg}`, 'Avertissement');
    return; }
  // LoTW / eQSL (fenêtre, automatique, ou envoi par TQSL du PC) : le carnet se rafraîchit tout seul
  if (ev === 'qslsync' && d.done && d.kind === 'pcstatus' && wins.has && wins.has('pcsync')) { clearTimeout(udplogSub.w); udplogSub.w = setTimeout(() => { try { winPcSync(); } catch (_) {} }, 1500); }
  if (ev === 'qslsync' && d.done) { clearTimeout(udplogSub.q); udplogSub.q = setTimeout(async () => { try { await load(); } catch (_) {} const s = document.getElementById('st-right'); const nm = { eqsl: 'eQSL', lotw: 'LoTW', clmatch: 'Club Log (confirmations)', cldxcc: 'Club Log (DXCC)', up_clublog: 'Club Log', pcstatus: 'des statuts avec Swisslog (PC)' }[d.kind]; if (s && (nm || d.kind === 'lotwpc')) s.textContent = d.kind === 'lotwpc' ? `LoTW : ${d.marked || 0} QSO marqués « LOTW envoyé »` : d.kind === 'pcstatus' ? `${t('Statuts repris de Swisslog (PC)')} : ${d.marked || 0} ${t('QSO mis à jour')} — ${t('carnet rafraîchi')}` : `Synchronisation ${nm} terminée : carnet mis à jour`; }, 600); return; }
  if (ev !== 'udplog') return; clearTimeout(udplogSub.t); udplogSub.t = setTimeout(() => load(), 400); const s = document.getElementById('st-right'); if (s) s.textContent = d.src === 'callbook' ? `${d.call} : QTH / nom complétés par le CallBook` : `QSO enregistré en temps réel : ${d.call}`; };
setTimeout(() => { clusterSubs.add(udplogSub); clusterStream(); }, 1500);
// ---------------------------------------------------------------- Options › Carnets de trafic en ligne (CLUBLOG, eQSL, HAMLOG, HAMQTH, HRDLOG, QRZ, UDP)
let OLOG = null; const ologInfo = async () => (OLOG = await api('/api/onlinelogs').catch(() => null));
// HRDLOG « Statut sur l'air » : fréquence, mode et transceiver envoyés toutes les minutes quand le CAT est connecté
setInterval(() => { if (OLOG && OLOG.hrdlog && OLOG.hrdlog.onair && typeof TRX !== 'undefined' && TRX.ok && TRX.freq) jpost('/api/onlinelogs/onair', { freq: TRX.freq * 1000, mode: TRX.mode, radio: trxConf().name }).catch(() => {}); }, 60000);
setTimeout(ologInfo, 2000);
async function winOnlineLogs() {
  const id = 'onlinelogs'; if (wins.has(id)) return makeWin(id);
  const c = await api('/api/onlinelogs'), out = {}; for (const k of Object.keys(c)) out[k] = {};
  const ck = (k, f, l) => { const i = el('input', { type: 'checkbox', checked: !!c[k][f] }); out[k][f] = () => i.checked; return el('label', { class: 'chk' }, i, ' ' + l); };
  const tx = (k, f, l, w) => { const i = el('input', { value: c[k][f] ?? '', 'aria-label': l, style: `width:${w || 220}px` }); out[k][f] = () => i.value; return el('div', { class: 'olr' }, el('b', {}, l), i); };
  const sec = (k, f, l) => { const i = el('input', { type: 'password', autocomplete: 'new-password', 'aria-label': l, placeholder: c[k]['has_' + f] ? '●●●●●● (enregistré)' : '', title: c[k]['has_' + f] ? 'Une valeur est enregistrée : collez-en une nouvelle ici pour la remplacer' : '', style: 'width:220px' }); out[k][f] = () => i.value;
    // 🗑 : efface ce qui est enregistré (à l'OK), pour vider un mot de passe, une clé ou un token
    let clr = false; out[k]['clear_' + f] = () => clr;
    const del = c[k]['has_' + f] ? el('button', { title: 'Effacer ce qui est enregistré (prend effet avec OK)', onclick: () => { clr = !clr; i.value = ''; i.placeholder = clr ? '(sera effacé à l’OK — ou collez ici la nouvelle valeur)' : '●●●●●● (enregistré)'; del.classList.toggle('on', clr); if (clr) i.focus(); } }, '🗑') : '';
    // taper / coller une nouvelle valeur remplace l'ancienne : l'effacement n'a plus lieu d'être
    i.addEventListener('input', () => { if (clr && i.value) { clr = false; if (del) del.classList.remove('on'); } });
    return el('div', { class: 'olr' }, el('b', {}, l), i, el('button', { title: 'Afficher / cacher le mot de passe (celui qui est enregistré : après votre mot de passe de connexion à SWISSLOG Web)', onclick: (ev) => eyeToggle(i, ev.currentTarget, { svc: k, field: f }) }, '👁'), del); };
  const tmo = (k) => tx(k, 'timeout', 'Temporisation (secondes) :', 70);
  const auto = (k) => ck(k, 'auto', 'Télécharger les QSO automatiquement lors de leur sauvegarde (journalisation en temps réel)'), silent = (k) => ck(k, 'silent', 'Désactiver les messages d’erreur/avertissements après l’enregistrement');
  const table = (k, h2) => { const tb = el('tbody'), rows = []; let show = false;
    const add = (r) => { const cl = el('input', { value: r.call || '', class: 'up', 'aria-label': 'Callsign' }), ky = el('input', { type: 'password', autocomplete: 'new-password', 'aria-label': h2, placeholder: r.has ? '●●●●●● (enregistré)' : '', title: r.has ? 'Collez une nouvelle valeur pour remplacer celle qui est enregistrée' : '' });
      const o = { cl, ky, clear: false }; rows.push(o); cl.addEventListener('input', () => { if (rows[rows.length - 1] === o && cl.value) add({}); });
      // 🗑 : efface la clé / le mot de passe enregistré de cette ligne (à l'OK) ; effacer l'indicatif supprime toute la ligne
      const del = r.has ? el('button', { title: 'Effacer la valeur enregistrée de cette ligne (prend effet avec OK)', onclick: () => { o.clear = !o.clear; ky.value = ''; ky.placeholder = o.clear ? '(sera effacé à l’OK)' : '●●●●●● (enregistré)'; del.classList.toggle('on', o.clear); } }, '🗑') : '';
      ky.addEventListener('input', () => { if (o.clear && ky.value) { o.clear = false; if (del) del.classList.remove('on'); } });
      tb.append(el('tr', {}, el('td', {}, cl), el('td', {}, ky), el('td', {}, del))); };
    (c[k].rows || []).forEach(add); add({});
    out[k].rows = () => rows.filter((r) => r.cl.value.trim()).map((r) => ({ call: r.cl.value.trim(), key: r.ky.value, clear: r.clear }));
    return el('div', { class: 'oltw' }, el('table', { class: 'oltab' }, el('thead', {}, el('tr', {}, el('th', {}, 'Callsign'), el('th', {}, h2))), tb),
      el('button', { title: 'Afficher / cacher ce que vous tapez', onclick: () => { show = !show; rows.forEach((r) => (r.ky.type = show ? 'text' : 'password')); } }, '👁')); };
  // HAMLOG.ONLINE : association par code (pas de mot de passe) — le code s'affiche ici, vous l'approuvez sur hamlog.online avec WWPass
  const hloTab = () => {
    const st = el('div', { class: 'hlost' }), code = el('div', { class: 'hlocode' }); let poll = null;
    const btn = (t, f, ti) => el('button', { title: ti || '', onclick: async (ev) => { ev.target.disabled = true; try { await f(); } catch (e) { alertWin(e.message); } ev.target.disabled = false; } }, t);
    const show = (h) => {
      st.className = 'hlost ' + (h.linked ? 'ok' : 'ko');
      st.textContent = h.linked ? `✔ SWISSLOG Web est associé à votre compte HAMLOG.ONLINE${h.since ? ' depuis le ' + h.since.slice(0, 10) : ''}${(h.calls || []).length ? ' — indicatifs autorisés : ' + h.calls.join(', ') : ''}`
        : h.lost ? '✖ L’association a expiré ou a été révoquée : cliquez sur « 🔗 Associer ».' : '✖ Pas encore associé : cliquez sur « 🔗 Associer à mon compte HAMLOG.ONLINE ».';
      const p = h.pend; code.replaceChildren();
      if (p && p.state === 'pending') code.append(el('div', {}, '1. Ouvrez la page d’approbation HAMLOG.ONLINE (le code y est déjà rempli) :'), el('div', { class: 'olr', style: 'justify-content:center' }, el('button', { class: 'primary', onclick: () => window.open(p.full, '_blank', 'noopener') }, '🌐 Ouvrir hamlog.online')),
        el('div', {}, `   ou allez sur ${p.uri} et tapez ce code :`), el('div', { class: 'hlouc' }, p.user_code),
        el('div', {}, '2. Connectez-vous avec WWPass (scannez le code QR avec l’application WWPass Key : HAMLOG.ONLINE l’exige pour associer un logiciel), cochez vos indicatifs (ON6DP, OP0P…) et approuvez.'), el('div', { class: 'hint' }, `⏳ En attente de votre approbation… (code valable jusqu’à ${new Date(p.expires).toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit' })})`));
      else if (p && p.state === 'error') code.append(el('div', { class: 'hloerr' }, '✖ ' + p.msg));
      clearTimeout(poll); if (p && p.state === 'pending' && wins.has('onlinelogs')) poll = setTimeout(refresh, 3000);
    };
    const refresh = async () => show(await api('/api/hamlogon/status'));
    refresh().catch(() => {});
    return el('div', { class: 'olp' }, auto('hamlogon'), silent('hamlogon'),
      el('div', { class: 'olf' }, tx('hamlogon', 'station', 'Indicatif par défaut :', 120), tmo('hamlogon')),
      el('p', { class: 'hint', style: 'margin:0' }, 'Indicatif par défaut : utilisé quand un QSO n’a pas d’indicatif de station (vide = le premier indicatif autorisé).'),
      st, code,
      el('div', { class: 'olr', style: 'justify-content:center;flex-wrap:wrap' },
        btn('🔗 Associer à mon compte HAMLOG.ONLINE', async () => { code.replaceChildren(el('div', {}, '⏳ Demande d’un nouveau code à HAMLOG.ONLINE…'));
          try { show({ ...(await api('/api/hamlogon/status')), pend: await jpost('/api/hamlogon/link', {}) }); } catch (e) { code.replaceChildren(el('div', { class: 'hloerr' }, '✖ ' + e.message)); return; }
          code.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); code.classList.remove('flash'); void code.offsetWidth; code.classList.add('flash'); }, 'Affiche un nouveau code à approuver sur hamlog.online'),
        btn('🧪 Tester la connexion', async () => { const r = await jpost('/api/hamlogon/test', {}); infoWin(r.lines.join('\n')); await refresh(); }),
        btn('✖ Dissocier', async () => { const r = await jpost('/api/hamlogon/unlink', {}); infoWin(r.msg); await refresh(); }, 'Supprime l’association (ici et sur HAMLOG.ONLINE)')),
      el('p', { class: 'hint' }, 'HAMLOG.ONLINE (différent de HAMLOG.EU) : aucun mot de passe n’est tapé ici. « Associer » affiche un code ; vous l’approuvez sur hamlog.online (connexion WWPass obligatoire pour cette étape), en cochant les indicatifs autorisés. SWISSLOG Web reçoit alors un jeton, gardé sur le serveur et renouvelé tout seul (l’association reste valable tant qu’elle sert au moins une fois tous les 90 jours). Vous pouvez la révoquer à tout moment dans les paramètres de votre compte HAMLOG.ONLINE (logiciels connectés). Les cases et l’indicatif ci-dessus s’enregistrent avec OK ; l’association, elle, est immédiate.'));
  };
  const eq = { user: c.eqsl.user, nick: c.eqsl.nick, password: '' };
  const eqslConf = () => { const wid = 'eqslconf'; if (wins.has(wid)) return makeWin(wid);
    const u = el('input', { value: eq.user, 'aria-label': 'Utilisateur eQSL' }), p = el('input', { type: 'password', autocomplete: 'new-password', placeholder: c.eqsl.has_password ? '●●●●●● (enregistré)' : '', 'aria-label': 'Mot de passe eQSL' }), n = el('input', { value: eq.nick, 'aria-label': 'Surnom du QTH', placeholder: 'QTH Nickname' });
    makeWin(wid, 'Configuration eQSL', el('div', { class: 'cbedit' }, el('label', { class: 'agl' }, el('span', {}, 'Utilisateur (indicatif) :'), u), el('label', { class: 'agl' }, el('span', {}, 'Mot de passe :'), p),
      el('label', { class: 'agl' }, el('span', {}, 'Surnom du QTH :'), n), el('p', { class: 'hint' }, 'Le surnom du QTH est celui de votre profil eQSL (par ex. ON6DP_HomeQTH) ; laissez vide si vous n’en avez qu’un.'),
      el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: () => { eq.user = u.value.trim(); eq.nick = n.value.trim(); if (p.value) eq.password = p.value; closeWin(wid); } }, '✔ OK'), el('button', { onclick: () => closeWin(wid) }, '✖ Annuler'))), { w: 460, x: 360, y: 140 }); };
  out.eqsl.user = () => eq.user; out.eqsl.nick = () => eq.nick; out.eqsl.password = () => eq.password;
  const P = [
    ['CLUBLOG', el('div', { class: 'olp' }, auto('clublog'), ck('clublog', 'dxcc', 'Recherche et définition du DXCC à partir de Club Log'), silent('clublog'), el('div', { class: 'olf' }, tx('clublog', 'email', 'e-mail :'), sec('clublog', 'token', 'Token Club Log (cl_…) :'), tx('clublog', 'call', 'Indicatif du compte Club Log :'), el('p', { class: 'hint', style: 'flex-basis:100%;margin:2px 0 6px' }, 'Token : créez-le dans Club Log › Settings › API › Create token (Club Log ne l’affiche qu’une fois). Avec le token, l’e-mail, le mot de passe et la clé API ci-dessous ne servent plus, sauf en secours pour « Obtenir les confirmations » quand la nouvelle API de Club Log est en panne (ancienne méthode : mot de passe d’application Club Log, pas celui de connexion).'), sec('clublog', 'password', 'Mot de passe :'), sec('clublog', 'apikey', 'Clé API Club Log (ancienne) :'), tmo('clublog'), el('div', { style: 'flex-basis:100%' }, el('button', { title: 'Enregistrez d’abord (OK) si vous venez de coller le token', onclick: async (ev) => { ev.target.disabled = true; try { const r = await jpost('/api/clublog/test', {}); infoWin(r.lines.join('\n')); } catch (e) { alertWin(e.message); } ev.target.disabled = false; } }, '🧪 Tester le Token Club Log'))),
      el('p', { class: 'hint' }, 'Le token suffit : collez-le, indiquez l’indicatif du compte Club Log, puis OK. Ne montrez jamais le token (capture d’écran, e-mail) : il vaut un mot de passe ; s’il a été vu, révoquez-le dans Club Log et créez-en un autre.'))],
    ['eQSL', el('div', { class: 'olp' }, el('div', { class: 'olr', style: 'justify-content:space-between' }, el('div', { class: 'olp', style: 'padding:0;background:none' }, auto('eqsl'), silent('eqsl')), tmo('eqsl')),
      el('button', { class: 'olbtn', onclick: eqslConf }, 'Configuration eQSL'))],
    ['HAMLOG.EU', el('div', { class: 'olp' }, auto('hamlog'), silent('hamlog'), el('div', { class: 'olr', style: 'justify-content:flex-end' }, tmo('hamlog')), table('hamlog', 'Mot de passe'), el('p', { class: 'hint' }, 'HAMLOG.EU (comme dans Swisslog) : l’envoi n’est pas encore pris en charge (les réglages sont gardés).'))],
    ['HAMLOG.ONLINE', hloTab()],
    ['HAMQTH', el('div', { class: 'olp' }, auto('hamqth'), silent('hamqth'), el('div', { class: 'olf' }, tx('hamqth', 'call', 'Indicatif :'), sec('hamqth', 'password', 'Mot de passe :'), tmo('hamqth')),
      el('div', { class: 'olr', style: 'justify-content:center' }, el('button', { title: 'Vérifie auprès de HamQTH le mot de passe tapé dans le champ (ou, s’il est vide, celui qui est enregistré)', onclick: async (ev) => { ev.target.disabled = true; try { const r = await jpost('/api/hamqth/test', { call: out.hamqth.call ? out.hamqth.call() : '', password: out.hamqth.password() }); infoWin(r.lines.join('\n')); } catch (e) { alertWin(e.message); } ev.target.disabled = false; } }, '🧪 Tester')),
      el('p', { class: 'hint' }, 'Indicatif et mot de passe de votre compte hamqth.com (ou une clé d’API hqk_… créée dans HamQTH › Apps and API keys, à coller à la place du mot de passe). Si HamQTH refuse la connexion, l’envoi automatique est désactivé (sinon chaque QSO refait une tentative et HamQTH bloque le compte) : corrigez, testez, puis recochez-le.'))],
    ['HRDLOG', el('div', { class: 'olp' }, auto('hrdlog'), silent('hrdlog'), ck('hrdlog', 'onair', 'Statut sur l’air : envoyer périodiquement la fréquence, le mode, l’indicatif, le transceiver et l’antenne utilisés'),
      el('div', { class: 'olf' }, tx('hrdlog', 'user', 'Nom d’utilisateur :'), sec('hrdlog', 'code', 'Code d’Upload :'), tmo('hrdlog')))],
    ['QRZ', el('div', { class: 'olp' }, auto('qrz'), silent('qrz'), el('div', { class: 'olr', style: 'justify-content:flex-end' }, tmo('qrz')), table('qrz', 'API Key'), el('div', { class: 'olr', style: 'justify-content:center' }, el('button', { title: 'Enregistrez d’abord (OK) si vous venez de coller une clé', onclick: async (ev) => { ev.target.disabled = true; try { const r = await jpost('/api/qrz/test', {}); infoWin(r.lines.join('\n')); } catch (e) { alertWin(e.message); } ev.target.disabled = false; } }, '🧪 Tester les clés QRZ')), el('p', { class: 'hint' }, 'La clé API du logbook QRZ se trouve sur qrz.com › My Logbook › Settings (une clé par indicatif). L’envoi au logbook QRZ demande un abonnement QRZ. 🗑 efface la clé d’une ligne ; effacer l’indicatif supprime toute la ligne.'))],
    ['UDP', el('div', { class: 'olp' }, auto('udp'), ck('udp', 'n1mm', 'Format N1MM XML'), ck('udp', 'adif', 'Format ADIF'), el('div', { class: 'olf' }, tx('udp', 'ip', 'Adresse IP :', 160), tx('udp', 'port', 'Port :', 80)),
      el('p', { class: 'hint' }, 'Les paquets partent du serveur du log (le VPS) : 127.0.0.1 est le VPS lui-même.'))],
  ];
  const keys = ['clublog', 'eqsl', 'hamlog', 'hamlogon', 'hamqth', 'hrdlog', 'qrz', 'udp'], box = el('div', {}, P[0][1]);
  const tabs = P.map(([t], i) => el('button', { class: 'tab' + (i ? '' : ' on'), onclick: () => { tabs.forEach((b, j) => b.classList.toggle('on', i === j)); box.replaceChildren(P[i][1]); } }, t));
  const msg = el('span', { class: 'gmsg' });
  makeWin(id, 'Configuration de carnets de trafic en ligne', el('div', { class: 'olw' }, el('div', { class: 'tabs' }, ...tabs), box, msg,
    el('div', { class: 'wbtns', style: 'justify-content:center' }, el('button', { class: 'ok', onclick: async () => {
      const b = Object.fromEntries(keys.map((k) => [k, Object.fromEntries(Object.entries(out[k]).map(([f, g]) => [f, g()]))]));
      try { await jpost('/api/onlinelogs', b, 'PUT'); await ologInfo(); closeWin(id); } catch (e) { msg.textContent = 'Erreur : ' + e.message; } } }, '✔ OK'))), { w: 660, h: Math.max(480, Math.min(820, window.innerHeight - 130)), x: 240, y: 20 });
}
function clusterUnsub(f) { clusterSubs.delete(f); if (!clusterSubs.size && clusterES) { clusterES.close(); clusterES = null; } }
async function winCluster() {
  const id = 'cluster';
  if (wins.has(id)) return makeWin(id);
  let conf = {}; try { conf = await api('/api/cluster/conf'); } catch (_) {}
  let spots = [], paused = false, mute = !conf.sound, queue = [], cur = null, sk = store.get('clSort', null), sd = store.get('clDir', 1);
  const st = el('span', { class: 'gmsg' }), tb = el('tbody');
  const DXT = { C: 'DXCC confirmé', W: 'DXCC contacté, pas encore confirmé', N: 'Nouveau DXCC !' };
  const beep = () => { try { const c = new AudioContext(), o = c.createOscillator(), g = c.createGain(); o.frequency.value = 880; g.gain.value = 0.08; o.connect(g).connect(c.destination); o.start(); o.stop(c.currentTime + 0.18); } catch (_) {} };
  const row = (s) => el('tr', { class: s === cur ? 'cur' : '', title: `${s.call}${s.country ? ' — ' + s.country : ''}${s.band ? ' — ' + s.band : ''}${s.mode ? ' ' + s.mode : ''}${s.bst ? ' — sur cette bande : ' + ({ C: 'confirmé', W: 'contacté', N: 'nouvelle bande' })[s.bst] : ''}`,
    onclick: () => { cur = s; draw(); if (wins.has('quickinfo') && typeof followCall === 'function') followCall(s.call); },
    ondblclick: () => clusterToQso(s) },
    el('td', {}, s.de), el('td', { class: 'n' }, s.qrg.toFixed(2)), el('td', { class: 'dxc' }, s.call), el('td', { class: 'cm' }, s.comment), el('td', {}, s.time),
    el('td', { class: 'fl' + (s.lotw ? ' l' : '') }, s.lotw ? 'L' : ''), el('td', { class: 'fl' + (s.eqsl ? ' e' : '') }, s.eqsl ? 'E' : ''),
    el('td', { class: 'fl dx' + (s.st || ''), title: DXT[s.st] || s.dxcc || '' }, s.st === 'C' ? 'C' : s.st === 'W' ? 'W' : ''));
  // tri en cliquant sur un titre : croissant, décroissant, puis ordre d'arrivée
  const SK = { de: (s) => s.de, qrg: (s) => s.qrg, call: (s) => s.call, mode: (s) => (s.mode || '~') + ' ' + String(Math.round(s.qrg)).padStart(8, '0'), time: (s) => s.time + String(s.id).padStart(9, '0') };
  const view = () => { if (!sk) return spots; const f = SK[sk]; return [...spots].sort((x, y) => { const a = f(x), b = f(y); return (a < b ? -1 : a > b ? 1 : x.id - y.id) * sd; }); };
  const ths = {};
  const head = () => { for (const [k, t] of Object.entries(ths)) t.querySelector('i').textContent = sk === k ? (sd > 0 ? ' △' : ' ▽') : ''; };
  const sortBy = (k) => { if (sk !== k) { sk = k; sd = 1; } else if (sd > 0) sd = -1; else sk = null; store.set('clSort', sk); store.set('clDir', sd); head(); draw(); };
  const TH = (k, t, tip) => (ths[k] = el('th', { class: 'clsort', title: tip || 'Trier par ' + t + ' (croissant, décroissant, ordre d\'arrivée)', onclick: () => sortBy(k) }, t, el('i')));
  const draw = () => { tb.replaceChildren(...view().map(row)); };
  const add = (s) => { spots.push(s); const mx = conf.maxRows || 300; if (spots.length > mx) spots.splice(0, spots.length - mx); };
  const scrollEnd = () => { const g = tb.closest('.clgrid'); if (g) g.scrollTop = g.scrollHeight; };
  const sub = (ev, d) => {
    if (ev === 'state') { st.textContent = d; return; }
    if (ev !== 'spot') return;
    if (paused) { queue.push(d); st.textContent = `En pause — ${queue.length} message(s) en attente`; return; }
    const g = tb.closest('.clgrid'), atEnd = !sk && (!g || g.scrollTop + g.clientHeight >= g.scrollHeight - 30);
    add(d); if (sk) { draw(); } else { tb.append(row(d)); while (tb.children.length > spots.length) tb.firstChild.remove(); }
    if (!mute && d.st === 'N') beep(); if (atEnd) scrollEnd();
  };
  const bPause = el('button', { title: 'Pause / reprise de l\'affichage', class: 'clpause', onclick: () => { paused = !paused; bPause.classList.toggle('on', paused); if (!paused) { queue.forEach(add); queue = []; draw(); scrollEnd(); st.textContent = ''; } } }, '❚❚');
  const bMute = el('button', { title: 'Son pour un nouveau DXCC', class: mute ? 'on' : '', onclick: () => { mute = !mute; bMute.classList.toggle('on', mute); bMute.textContent = mute ? '🔇' : '🔊'; } }, mute ? '🔇' : '🔊');
  makeWin(id, 'Messages DX DXCluster', el('div', { class: 'clwin' },
    el('div', { class: 'sttools' },
      el('button', { title: 'Paramètres du DX-Cluster', onclick: () => winClusterConf() }, '⚙'),
      el('button', { title: 'Fenêtre de contrôle Telnet', onclick: () => winTelnet() }, '🖥'),
      el('button', { title: 'Efface la liste', onclick: () => { spots = []; draw(); } }, '🧹'),
      el('button', { title: 'Ajout de QSO avec le spot sélectionné', onclick: () => cur && clusterToQso(cur) }, '➕ QSO'), bPause, bMute, st),
    el('div', { class: 'clgrid swgrid' }, el('table', {}, el('colgroup', {}, ...[92, 76, 100, 0, 44, 20, 20, 20].map((w) => el('col', { style: w ? `width:${w}px` : '' }))), el('thead', {}, el('tr', {}, TH('de', 'DX de'), TH('qrg', 'QRG'), TH('call', 'Station DX'), TH('mode', 'Commentaires', 'Trier par mode (FT8, CW…) puis QRG — croissant, décroissant, ordre d\'arrivée'), TH('time', 'Heure'), ...['LoTW', 'eQSL', 'DXCC'].map((t) => el('th', { class: 'vt' }, el('span', {}, t))))), tb)),
    el('div', { class: 'cllegend' }, el('span', { class: 'fl l' }, 'L'), ' utilisateur LoTW  ', el('span', { class: 'fl e' }, 'E'), ' membre eQSL AG  ', el('span', { class: 'fl dxC' }, 'C'), ' DXCC confirmé  ', el('span', { class: 'fl dxW' }, 'W'), ' contacté  ', el('span', { class: 'fl dxN' }, '\u00a0\u00a0'), ' nouveau DXCC')),
    { w: 760, h: Math.min(820, $('#desk').clientHeight - 20), x: 40, y: 6 });
  head();
  wins.get(id).onclose = () => clusterUnsub(sub);
  try { const r = await api('/api/cluster/spots?n=' + (conf.maxRows || 300)); r.spots.forEach(add); draw(); scrollEnd(); st.textContent = r.state; if (!conf.enabled || !conf.call) st.textContent = TR_('Cluster non configuré : cliquez sur ⚙'); } catch (e) { st.textContent = 'Erreur : ' + e.message; }
  clusterSubs.add(sub); clusterStream();
}
function clusterToQso(s) {
  winAdd({ call: s.call });
  setTimeout(() => { const w = wins.get('add'); if (!w) return; const f = w.querySelector('input[aria-label="QRG en kHz"]'); if (f) { f.value = String(s.qrg); f.dispatchEvent(new Event('input', { bubbles: true })); f.dispatchEvent(new Event('change', { bubbles: true })); }
    const m = w.querySelector('[aria-label="Mode"]'); if (m && s.mode) { m.value = s.mode; m.dispatchEvent(new Event('change', { bubbles: true })); } }, 60);
}
async function winClusterConf() {
  const id = 'clusterconf'; if (wins.has(id)) return makeWin(id);
  const c = await api('/api/cluster/conf');
  const F = { enabled: el('input', { type: 'checkbox', checked: !!c.enabled }), host: el('input', { value: c.host || '', 'aria-label': 'Serveur' }), port: el('input', { value: c.port || 7300, 'aria-label': 'Port', style: 'width:80px' }),
    call: el('input', { value: c.call || '', 'aria-label': 'Indicatif de connexion', style: 'width:120px' }), commands: el('textarea', { rows: 4, 'aria-label': 'Commandes après connexion', placeholder: 'ex. set/dx/filter\nsh/dx 30' }),
    maxRows: el('input', { value: c.maxRows || 300, 'aria-label': 'Nombre de lignes', style: 'width:80px' }), sound: el('input', { type: 'checkbox', checked: !!c.sound }) };
  F.commands.value = c.commands || '';
  const msg = el('span', { class: 'gmsg' });
  const L = (t, f) => el('label', { class: 'agl' }, el('span', {}, t), f);
  const save = async () => { const b = {}; for (const [k, f] of Object.entries(F)) b[k] = f.type === 'checkbox' ? f.checked : f.value; try { await jpost('/api/cluster/conf', b, 'PUT'); closeWin(id); } catch (e) { msg.textContent = 'Erreur : ' + e.message; } };
  const lists = async () => { msg.textContent = 'Téléchargement des listes LoTW et eQSL…'; try { const r = await jpost('/api/cluster/lists', {}); msg.textContent = `LoTW : ${r.lotw.toLocaleString('fr-BE')} indicatifs, eQSL AG : ${r.eqsl.toLocaleString('fr-BE')}`; } catch (e) { msg.textContent = 'Erreur : ' + e.message; } };
  makeWin(id, 'Paramètres du DX-Cluster', el('div', { class: 'cbedit' },
    el('label', { class: 'chk' }, F.enabled, ' Connexion au DX-Cluster active (le serveur reste connecté en permanence)'),
    el('div', { class: 'cbrow' }, L('Serveur :', F.host), L('Port :', F.port)), L('Indicatif :', F.call), L('Commandes :', F.commands),
    el('div', { class: 'cbrow' }, L('Lignes affichées :', F.maxRows), el('label', { class: 'chk' }, F.sound, ' Son pour un nouveau DXCC')),
    el('div', { class: 'cbrow' }, el('button', { onclick: lists }, '⟳ Mettre à jour les listes LoTW / eQSL'), msg),
    el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: save }, '✔ OK'), el('button', { onclick: () => closeWin(id) }, 'Annuler'))), { w: 560, x: 300, y: 60 });
}
// Affiche › Fenêtre de contrôle Telnet (Alt+T)
async function winTelnet() {
  const id = 'telnet'; if (wins.has(id)) return makeWin(id);
  const out = el('div', { class: 'tnout' }), st = el('span', { class: 'gmsg' }), inp = el('input', { 'aria-label': 'Commande', placeholder: 'commande pour le cluster (ex. sh/dx 20), Entrée pour envoyer' });
  const put = (l) => { const atEnd = out.scrollTop + out.clientHeight >= out.scrollHeight - 30; out.append(el('div', { class: 'tn' + l.dir }, l.text)); while (out.children.length > 1000) out.firstChild.remove(); if (atEnd) out.scrollTop = out.scrollHeight; };
  const sub = (ev, d) => { if (ev === 'line') put(d); if (ev === 'state') st.textContent = d; };
  const sendCmd = async () => { const t = inp.value.trim(); if (!t) return; inp.value = ''; try { await jpost('/api/cluster/send', { text: t }); } catch (e) { st.textContent = 'Non connecté'; } };
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') sendCmd(); });
  // onglets « Serveurs actifs » (console de la connexion) et « Serveurs disponibles » (liste des DX-Clusters, Départ autom. = celui auquel le log se connecte)
  let conf = await api('/api/cluster/conf').catch(() => ({})), servers = (conf.servers || []).slice(), cur = -1;
  const sb = el('tbody'), save = async (patch = {}) => { conf = await jpost('/api/cluster/conf', { servers, ...patch }, 'PUT'); servers = conf.servers.slice(); drawS(); };
  const drawS = () => sb.replaceChildren(...servers.map((s, i) => { const ck = el('input', { type: 'checkbox', checked: !!s.auto, 'aria-label': 'Départ automatique ' + s.name });
    ck.addEventListener('click', (e) => e.stopPropagation()); ck.addEventListener('change', () => { servers.forEach((x, j) => { x.auto = j === i && ck.checked; }); save(ck.checked ? { host: s.host, port: s.port, enabled: true } : { enabled: false }).catch((er) => alertWin(er.message)); });
    return el('tr', { class: (i % 2 ? 'alt' : '') + (i === cur ? ' cur' : ''), onclick: () => { cur = i; drawS(); }, ondblclick: () => connectTo(i) }, el('td', {}, s.type), el('td', { class: 'c' }, ck), el('td', { class: 'b' }, s.name), el('td', {}, s.host), el('td', {}, s.desc), el('td', {}, s.port), el('td', {}, s.alt || '')); }));
  const connectTo = (i) => { const s = servers[i]; if (!s) return; servers.forEach((x, j) => { x.auto = j === i; }); save({ host: s.host, port: s.port, enabled: true }).then(() => { tab(0); }).catch((er) => alertWin(er.message)); };
  const editSrv = (i) => { const s = i >= 0 ? { ...servers[i] } : { type: 'DXC', auto: false, name: '', host: '', desc: '', port: 7300, alt: '' }, F = {}, wid = 'telsrv';
    const fl = (k, l, w) => el('label', { class: 'agl' }, el('span', {}, l), (F[k] = el('input', { value: s[k] ?? '', 'aria-label': l, style: w ? `width:${w}px` : '' })));
    makeWin(wid, i >= 0 ? 'Edite le serveur ' + s.name : 'Ajoute un serveur', el('div', { class: 'cbedit' }, fl('type', 'Type', 80), fl('name', 'Nom'), fl('host', 'Host'), fl('port', 'Port', 100), fl('desc', 'Description'), fl('alt', 'AltHost'),
      el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: async () => { const n = { ...s }; for (const k of Object.keys(F)) n[k] = k === 'port' ? +F[k].value || 7300 : F[k].value.trim(); if (!n.host) return;
        if (i >= 0) servers[i] = n; else servers.push(n); try { await save(); closeWin(wid); } catch (er) { alertWin(er.message); } } }, '✔ OK'), el('button', { onclick: () => closeWin(wid) }, 'Annuler'))), { w: 460, x: 420, y: 120 }); };
  const pActive = el('div', { class: 'tnpane' }, out, el('div', { class: 'cbrow' }, inp, el('button', { onclick: sendCmd }, 'Envoie'))), pList = el('div', { class: 'tnpane tnlist swgrid', hidden: true },
    el('table', {}, el('thead', {}, el('tr', {}, ...['Type', 'Départ autom.', 'Nom', 'Host', 'Description', 'Port', 'AltHost'].map((h) => el('th', {}, h)))), sb));
  const tabs = [el('button', { class: 'tab on', onclick: () => tab(0) }, 'Serveurs actifs'), el('button', { class: 'tab', onclick: () => tab(1) }, 'Serveurs disponibles')];
  const tab = (k) => { tabs.forEach((b, j) => b.classList.toggle('on', j === k)); pActive.hidden = k !== 0; pList.hidden = k !== 1; };
  drawS();
  makeWin(id, 'Fenêtre de contrôle Telnet', el('div', { class: 'tnwin' }, el('div', { class: 'sttools' },
      el('button', { title: 'Connecte au serveur sélectionné (ou à celui de Départ autom.)', onclick: () => { const i = cur >= 0 ? cur : servers.findIndex((x) => x.auto); if (i >= 0) connectTo(i); else jpost('/api/cluster/conf', { enabled: true }, 'PUT'); } }, '⚡ Connecte'),
      el('button', { title: 'Déconnecte', onclick: () => jpost('/api/cluster/conf', { enabled: false }, 'PUT').catch(() => {}) }, '⛔ Déconnecte'),
      el('button', { onclick: () => { if (cur >= 0) { tab(1); editSrv(cur); } else tab(1); } }, '📝 Edite'), el('button', { onclick: () => { tab(1); editSrv(-1); } }, '➕ Ajoute'),
      el('button', { onclick: () => { if (cur < 0) return; const s = servers[cur]; confirmWin(`Supprimer le serveur ${s.name} (${s.host}) ?`, 'Supprimer', async () => { servers.splice(cur, 1); cur = -1; await save(); }); } }, '➖ Supprimer'),
      el('button', { title: 'Paramètres (indicatif, commandes de connexion…)', onclick: () => winClusterConf() }, '⚙')),
    el('div', { class: 'tabs' }, ...tabs), pActive, pList, st), { w: 820, h: 520, x: 380, y: 120 });
  wins.get(id).onclose = () => clusterUnsub(sub);
  try { const r = await api('/api/cluster/lines'); r.lines.forEach(put); st.textContent = r.state; out.scrollTop = out.scrollHeight; } catch (_) {}
  clusterSubs.add(sub); clusterStream(); inp.focus();
}
// Affiche › Vue du Callbook : « Indicatifs dans la table Callbook »
async function winCbTable() {
  const id = 'cbtable';
  if (wins.has(id)) return makeWin(id);
  const COLSC = [['qslmgr', 'IsQSLMgr', 70], ['call', 'Indicatif', 100], ['operator', 'Opérateur', 130], ['dxcc', 'DXCC', 60], ['name', 'Nom', 170], ['street', 'Street', 170], ['zip', 'CP', 70], ['city', 'City', 130], ['region', 'Région', 90], ['country', 'Pays', 110]];
  const filt = {}; let page = 0, total = 0, rows = [], cur = null, sort = 'call', dir = 'asc', group = store.get('cbGroup', true);
  const PS = 200, msg = el('span', { class: 'gmsg' }), tb = el('tbody'), th = el('thead');
  const head = () => th.replaceChildren(el('tr', {}, el('th', { class: 'ind' }), ...COLSC.map(([k, l, w]) => el('th', { style: `width:${w}px` }, el('div', { class: 'gh' }, el('span', { class: 'cbsort', title: 'Trier', onclick: () => { if (k === 'dxcc') return; dir = sort === k && dir === 'asc' ? 'desc' : 'asc'; sort = k; page = 0; load(); } }, l + (sort === k ? (dir === 'asc' ? ' △' : ' ▽') : '')),
    k === 'dxcc' ? '' : el('button', { class: 'gf' + (filt[k] ? ' on' : ''), 'aria-label': 'Filtre ' + l, onclick: (e) => pop(e, k, l) }, '▾'))))));
  function pop(e, k, l) {
    e.stopPropagation(); document.querySelectorAll('.gpop').forEach((x) => x.remove());
    const inp = k === 'qslmgr' ? el('select', {}, ...['', 'No', 'Yes'].map((v) => el('option', { value: v, selected: (filt[k] || '') === v }, v || '(Tout)'))) : el('input', { value: filt[k] || '', placeholder: 'début ou motif avec *' });
    const apply = () => { const v = inp.value.trim(); if (v) filt[k] = v; else delete filt[k]; p.remove(); page = 0; load(); };
    const p = el('div', { class: 'fpop gpop', onclick: (ev) => ev.stopPropagation() }, el('div', { class: 'fpt' }, 'Filtre : ' + l), inp, el('button', { onclick: apply }, 'OK'));
    inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') apply(); if (ev.key === 'Escape') p.remove(); }); if (k === 'qslmgr') inp.addEventListener('change', apply);
    const r = e.target.getBoundingClientRect(); p.style.left = r.left - 160 + 'px'; p.style.top = r.bottom + 2 + 'px'; document.body.append(p); inp.focus();
    setTimeout(() => addEventListener('mousedown', function c(ev) { if (!p.contains(ev.target)) { p.remove(); removeEventListener('mousedown', c); } }), 0);
  }
  function draw() {
    const out = []; let g = null;
    rows.forEach((r, i) => { if (group && r.qslmgr !== g) { g = r.qslmgr; out.push(el('tr', { class: 'cbgrp' }, el('td', { colspan: COLSC.length + 1 }, '⊟ IsQSLMgr : ' + (g ? 'Yes' : 'No')))); } out.push(row(r, i)); });
    tb.replaceChildren(...out);
    function row(r, i) { const tr = el('tr', { class: (i % 2 ? 'alt' : '') + (r === cur ? ' cur' : ''), onclick: () => { cur = r; draw(); }, ondblclick: () => edit(r) }, el('td', { class: 'ind' }, r === cur ? '▶' : ''),
      ...COLSC.map(([k]) => el('td', { class: k === 'call' ? 'callb' : '' }, k === 'qslmgr' ? (r.qslmgr ? 'Yes' : 'No') : r[k] ?? ''))); return tr; }
    const pages = Math.max(1, Math.ceil(total / PS)); pinfo.textContent = `${total.toLocaleString('fr-BE')} indicatifs · page ${page + 1} / ${pages}`; bPrev.disabled = page === 0; bNext.disabled = page >= pages - 1;
  }
  async function load() {
    const p = new URLSearchParams({ limit: PS, offset: page * PS, sort, dir, group: group ? 1 : 0 }); for (const [k, v] of Object.entries(filt)) p.set('f_' + k, v);
    msg.textContent = 'Lecture…'; try { const r = await api('/api/cbtable?' + p); total = r.total; rows = r.rows; cur = rows[0] || null; head(); draw(); msg.textContent = ''; } catch (e) { msg.textContent = 'Erreur : ' + e.message; }
  }
  // « Editer une entrée Callbook » : Indicatif, QSL-Manager, est QSL-Manager, Nom, Home-QTH, Home-DXCC ; onglets Commentaires / Adresse
  async function edit(r) {
    r = r || cur; if (!r) return; const wid = 'cbedit';
    let x = {}; try { x = r.extra ? JSON.parse(r.extra) : {}; } catch (_) {}
    let dxl = []; try { dxl = (await api('/api/ctry/dxcc')).filter((d) => d.deleted !== 'D'); } catch (_) {}
    const I = (v, l, w) => el('input', { value: v ?? '', 'aria-label': l, style: w ? `width:${w}px` : '' });
    const F = { call: I(r.call, 'Indicatif', 110), qslvia: I(x.qslvia || '', 'QSL-Manager', 110), qslmgr: el('input', { type: 'checkbox', checked: !!r.qslmgr, 'aria-label': 'est QSL-Manager' }),
      operator: I(r.operator, 'Nom'), homeqth: el('select', { 'aria-label': 'Home-QTH' }, el('option', { value: '' }, ''), el('option', { value: 'HomeQTH', selected: x.homeqth === 'HomeQTH' }, 'HomeQTH')),
      homedxcc: el('select', { 'aria-label': 'Home-DXCC' }, el('option', { value: '' }, ''), ...dxl.map((d) => el('option', { value: d.abbr, selected: (x.homedxcc || r.dxcc) === d.abbr }, d.abbr))),
      comment: el('textarea', { rows: 8, 'aria-label': 'Commentaires' }), name: I(r.name, 'Nom / Prénom'), street: I(r.street, 'Rue'), zip: I(r.zip, 'Code', 90), city: I(r.city, 'Ville'), region: I(r.region, 'Région'), country: I(r.country, 'Pays') };
    F.call.readOnly = true; F.comment.value = x.comment || '';
    const init = () => { F.qslvia.value = x.qslvia || ''; F.qslmgr.checked = !!r.qslmgr; F.operator.value = r.operator || ''; F.name.value = r.name || ''; F.street.value = r.street || ''; F.zip.value = r.zip || ''; F.city.value = r.city || ''; F.region.value = r.region || ''; F.country.value = r.country || ''; F.comment.value = x.comment || ''; };
    const st = el('span', { class: 'gmsg' });
    const fetchAddr = async () => { st.textContent = 'Recherche QRZ.com…'; try { const q = await api('/api/callbook/lookup?call=' + encodeURIComponent(r.call)); if (!q || !q.call) return (st.textContent = 'Pas trouvé dans QRZ.');
      F.name.value = [q.first, q.middle, q.last].filter(Boolean).join(' '); F.street.value = q.addr1 || ''; F.zip.value = q.zip || ''; F.city.value = q.qth || ''; F.region.value = q.state || ''; F.country.value = q.country || ''; if (!F.qslvia.value && q.qslmgr && q.qslmgr.length < 15) F.qslvia.value = q.qslmgr; st.textContent = 'Adresse reprise de QRZ.com.'; } catch (e) { st.textContent = 'Erreur : ' + e.message; } };
    const L = (t, f) => el('label', { class: 'agl' }, el('span', {}, t), f);
    const pC = el('div', { class: 'cbpane', hidden: true }, F.comment), pA = el('div', { class: 'cbpane' }, el('div', { class: 'cbrow' }, L('Nom / Prénom :', F.name), el('button', { onclick: fetchAddr }, 'Récupère adresse')), L('Rue :', F.street), el('div', { class: 'cbrow' }, L('Code :', F.zip), L('Ville :', F.city)), el('div', { class: 'cbrow' }, L('Région :', F.region), L('Pays :', F.country)));
    const tC = el('button', { class: 'tab', onclick: () => { tC.classList.add('on'); tA.classList.remove('on'); pC.hidden = false; pA.hidden = true; } }, 'Commentaires'), tA = el('button', { class: 'tab on', onclick: () => { tA.classList.add('on'); tC.classList.remove('on'); pA.hidden = false; pC.hidden = true; } }, 'Adresse');
    let dirty = false;
    const save = async () => { const b = {}; for (const [k, f] of Object.entries(F)) if (k !== 'call') b[k] = f.type === 'checkbox' ? f.checked : f.value; try { await jpost('/api/cbtable/' + encodeURIComponent(r.call), b, 'PUT'); dirty = false; closeWin(wid, true); load(); } catch (e) { st.textContent = 'Erreur : ' + e.message; } };
    makeWin(wid, 'Editer une entrée Callbook ' + r.call, el('div', { class: 'cbedit' },
      el('div', { class: 'cbhead' }, el('div', { class: 'cbrow' }, L('Indicatif :', F.call), L('QSL-Manager :', F.qslvia), el('label', { class: 'chk' }, F.qslmgr, ' est QSL-Manager')), L('Nom :', F.operator), el('div', { class: 'cbrow' }, L('Home-QTH :', F.homeqth), L('Home-DXCC :', F.homedxcc))),
      el('div', { class: 'tabs' }, tC, tA), pC, pA, st, el('div', { class: 'wbtns' }, el('button', { onclick: () => { init(); dirty = false; } }, '⊘ Réinitialise'), el('button', { class: 'ok', onclick: save }, '💾 Enregistre'))), { w: 620, x: 340, y: 40 });
    const w = wins.get(wid); for (const f of Object.values(F)) { f.addEventListener('input', () => { dirty = true; }); f.addEventListener('change', () => { dirty = true; }); }
    // comme Swisslog : fermer sans enregistrer demande confirmation
    w.beforeClose = () => { if (!dirty) return false; const cid = 'cbconfirm'; makeWin(cid, 'Confirme', el('div', {}, el('div', { class: 'msg' }, '❓ Les modifications dans Callbook n’ont pas été sauvées, doit-on fermer quand même ?'),
      el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: () => { closeWin(cid); closeWin(wid, true); } }, 'Oui'), el('button', { onclick: () => closeWin(cid) }, 'Non'))), { w: 520, x: 420, y: 220 }); return true; };
  }
  const up = el('input', { type: 'file', hidden: true, accept: '.mdb,.sqlite,.db', onchange: async () => { const f = up.files[0]; if (!f) return; msg.textContent = `Envoi de ${f.name} et lecture de la table CALLBOOK…`;
    try { const r = await api('/api/cbtable-import', { method: 'POST', body: f }); msg.textContent = `${r.n.toLocaleString('fr-BE')} fiches Callbook reprises de Swisslog.`; load(); } catch (e) { msg.textContent = 'Erreur : ' + e.message; } up.value = ''; } });
  const pinfo = el('span', { class: 'gmsg' }), bPrev = el('button', { 'aria-label': 'Page précédente', onclick: () => { page--; load(); } }, '◄'), bNext = el('button', { 'aria-label': 'Page suivante', onclick: () => { page++; load(); } }, '►');
  makeWin(id, 'Indicatifs dans la table Callbook', el('div', { class: 'cbtwin' },
    el('div', { class: 'sttools' }, el('button', { onclick: () => edit() }, '📝 Editer une entrée Callbook'), el('button', { onclick: () => load() }, '⟳ Rafraîchit les enregistrements'),
      el('button', { title: 'Reprendre la table CALLBOOK de votre carnet Swisslog .mdb', onclick: () => up.click() }, '📂 Callbook de Swisslog'), up, bPrev, bNext, pinfo, msg),
    el('div', { class: 'cbband' }, el('button', { class: 'cbgb' + (group ? ' on' : ''), title: 'Grouper par IsQSLMgr (cliquer pour activer/désactiver)', onclick: (e) => { group = !group; store.set('cbGroup', group); e.currentTarget.classList.toggle('on', group); page = 0; load(); } }, 'IsQSLMgr ▽')),
    el('div', { class: 'cbtgrid swgrid' }, el('table', {}, th, tb))), { w: Math.min(1250, $('#desk').clientWidth - 20), h: Math.min(760, $('#desk').clientHeight - 20), x: 10, y: 4 });
  head(); load();
}
// Affiche › QSL Manager (Ctrl+M) : « Définitions QSL-Manager » de Swisslog
async function winQslMgr() {
  const id = 'qslmgr';
  if (wins.has(id)) return makeWin(id);
  const c = await api('/api/qslmgr/conf');
  const msg = el('div', { class: 'gmsg', 'aria-live': 'polite' });
  const cb = (on, t) => { const x = el('input', { type: 'checkbox', checked: !!on }); return [x, el('label', { class: 'chk' }, x, ' ' + t)]; };
  const [cNone, lNone] = cb(c.none, 'Pas de QSL-Manager'), [cRacb, lRacb] = cb(c.racb, 'Utiliser le fichier des QSL-Manager du RACB'), [cDf, lDf] = cb(c.df6ex, 'DF6EX - QSL-Manager'), [cNet, lNet] = cb(c.internet, 'Internet');
  const fileRow = (k, lab) => {
    const name = el('input', { readOnly: true, 'aria-label': 'Fichier ' + lab, value: c.files[k] ? `${c.files[k].name || k + '.txt'} (${(c.files[k].size / 1024).toFixed(0)} ko)` : '' });
    const up = el('input', { type: 'file', hidden: true, accept: '.txt,.csv,.dat,.lst', onchange: async () => { const f = up.files[0]; if (!f) return; msg.textContent = `Envoi de ${f.name}…`;
      try { const r = await api(`/api/qslmgr/file/${k}?name=${encodeURIComponent(f.name)}`, { method: 'POST', body: f }); name.value = `${r.name} (${(r.size / 1024).toFixed(0)} ko)`; msg.textContent = `${f.name} enregistré sur le serveur.`; } catch (e) { msg.textContent = 'Erreur : ' + e.message; } up.value = ''; } });
    return [el('span', { class: 'qmf' }, 'Fichier'), name, el('button', { onclick: () => up.click() }, 'Parcourir...'), up];
  };
  const DBS = { qrz: ['QRZ.COM (DF6EX)', 'La base de données QSL est aussi sur le CD RACB'], ik3qar: ['IK3QAR', 'QSL manager recherche'] };
  let dbs = c.dbs.filter((d) => DBS[d.id]); for (const k of Object.keys(DBS)) if (!dbs.some((d) => d.id === k)) dbs.push({ id: k, on: false });
  const tb = el('tbody');
  let drag = null;
  const draw = () => tb.replaceChildren(...dbs.map((d, i) => el('tr', { draggable: 'true', ondragstart: () => { drag = i; }, ondragover: (e) => e.preventDefault(),
    ondrop: () => { if (drag === null || drag === i) return; const [x] = dbs.splice(drag, 1); dbs.splice(i, 0, x); drag = null; draw(); } },
    el('td', { class: 'cbx' }, el('input', { type: 'checkbox', checked: d.on, 'aria-label': 'Sélection ' + DBS[d.id][0], onchange: (e) => { d.on = e.target.checked; } })),
    el('td', {}, DBS[d.id][0]), el('td', {}, DBS[d.id][1]),
    el('td', { class: 'qmmv' }, el('button', { 'aria-label': 'Monter', disabled: i === 0, onclick: () => { [dbs[i - 1], dbs[i]] = [dbs[i], dbs[i - 1]]; draw(); } }, '▲'), el('button', { 'aria-label': 'Descendre', disabled: i === dbs.length - 1, onclick: () => { [dbs[i + 1], dbs[i]] = [dbs[i], dbs[i + 1]]; draw(); } }, '▼')))));
  draw();
  const proxy = el('input', { 'aria-label': 'Proxy', value: c.proxy || '' }), port = el('input', { 'aria-label': 'Port Proxy', value: c.port || '', class: 'num', style: 'width:70px' });
  const ok = async () => { try { await jpost('/api/qslmgr/conf', { none: cNone.checked, racb: cRacb.checked, df6ex: cDf.checked, internet: cNet.checked, dbs, proxy: proxy.value, port: port.value }, 'PUT'); closeWin(id); } catch (e) { msg.textContent = 'Erreur : ' + e.message; } };
  makeWin(id, 'Définitions QSL-Manager', el('div', { class: 'qmwin' },
    el('div', { class: 'qmh' }, 'Sélectionne la base de donnée QSL-Manager à rechercher'), lNone,
    el('div', { class: 'qmfiles' }, lRacb, ...fileRow('racb', 'RACB'), lDf, ...fileRow('df6ex', 'DF6EX')), lNet,
    el('div', { class: 'hint' }, 'Contrôlez la base de données que vous voulez rechercher et ordonnez ces bases dans l’ordre de leur utilisation. Vous pouvez faire un glisser-déposer des entrées (ou utiliser ▲ ▼).'),
    el('table', { class: 'mini-table qmtab' }, el('thead', {}, el('tr', {}, el('th', {}, 'Sélection'), el('th', {}, 'Base de données'), el('th', {}, 'Description'), el('th', {}, ''))), tb),
    el('div', { class: 'qmproxy' }, el('label', {}, 'Proxy : ', proxy), el('label', {}, 'Port Proxy : ', port), el('span', { class: 'hint' }, '(inutile ici : c’est le serveur qui interroge Internet)')),
    msg, el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: ok }, '✔ OK'), el('button', { onclick: () => closeWin(id) }, '✖ Annuler'))), { w: 720, x: 240, y: 40 });
}
// Affiche › Callbook (Ctrl+B) : « Callbook Radio Amateur » de Swisslog, avec QRZ.com
async function winCallbookLookup(call0) {
  const id = 'cblookup';
  const info = await api('/api/callbook').catch(() => ({}));
  if (!info.hasPassword) return winCallbook(() => winCallbookLookup(call0));
  if (wins.has(id)) { makeWin(id); const w = wins.get(id), c = w.querySelector('.cbcall'); if (call0 && c) { c.value = call0; c.dispatchEvent(new Event('change')); } return; }
  const F = {};
  const fld = (k, w) => (F[k] = el('input', { readOnly: true, 'aria-label': k, style: w ? `width:${w}px` : '' }));
  const call = el('input', { class: 'up cbcall', 'aria-label': 'Indicatif', value: call0 || selCall() || '' });
  const nameQth = (F.nq = el('textarea', { readOnly: true, rows: 2, 'aria-label': 'Nom / QTH' }));
  const st = el('div', { class: 'cbstatus', 'aria-live': 'polite' });
  const show = (r) => {
    for (const f of Object.values(F)) f.value = '';
    if (!r) return;
    F.nq.value = [[r.first, r.middle, r.last].filter(Boolean).join(' ').toUpperCase(), r.addr1, r.zip ? r.zip + ' ' + r.qth : r.qth].filter(Boolean).join(', ');
    F.state.value = r.state; F.cnty.value = r.county; F.born.value = r.born; F.area.value = r.areacode;
    F.lon.value = Number.isFinite(r.lon) ? String(r.lon).replace('.', ',') : ''; F.lat.value = Number.isFinite(r.lat) ? String(r.lat).replace('.', ',') : '';
    F.grid.value = r.grid; F.land.value = r.land || r.country; F.utc.value = r.utc ?? ''; F.waz.value = r.cqz ?? ''; F.postal.value = r.country; F.itu.value = r.ituz ?? ''; F.iota.value = r.iota;
    F.email.value = r.email; F.url.value = r.url; F.qslinfo.value = r.qslmgr;
  };
  let last = null;
  const go = async (c) => {
    c = String(c || call.value).trim().toUpperCase(); if (!c) return; call.value = c; st.textContent = 'Recherche…';
    try { const r = await api('/api/callbook/lookup?call=' + encodeURIComponent(c)); last = r && r.call ? r : null; show(last); st.textContent = last ? 'trouvé dans QRZ' : `${c} : pas trouvé dans QRZ`; }
    catch (e) { show(null); st.textContent = 'Erreur : ' + e.message; }
  };
  call.addEventListener('change', () => go());
  call.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  // Rech. QSL-Manager : fiche du manager indiqué dans « QSL Info » (premier indicatif trouvé)
  const mgr = async () => { const c = call.value.trim().toUpperCase(); if (!c) return; st.textContent = 'Recherche du QSL-Manager…';
    try { const r = await api('/api/qslmgr?call=' + encodeURIComponent(c)); const ok = r.results.filter((x) => x.manager);
      st.replaceChildren(...(ok.length ? ok.map((x) => el('div', {}, `${x.source} : ${x.manager}`)) : [el('div', {}, `Pas de QSL-Manager trouvé pour ${c}.`)]), ...r.results.filter((x) => x.link).map((x) => el('div', {}, el('a', { href: x.link, target: '_blank', rel: 'noopener' }, `Voir ${c} chez ${x.source}`))), ...r.results.filter((x) => x.error).map((x) => el('div', {}, `${x.source} : ${x.error}`))); }
    catch (e) { st.textContent = 'Erreur : ' + e.message; } };
  const mgrOld = () => { const m = String((last && last.qslmgr) || '').toUpperCase().match(/\b(?:VIA\s+)?([A-Z0-9]{1,3}[0-9][A-Z0-9]{0,3}[A-Z](?:\/[A-Z0-9]+)?)\b/);
    const skip = new Set(['LOTW', 'EQSL', 'QSL', 'BURO', 'BUREAU', 'DIRECT']); if (m && !skip.has(m[1]) && m[1] !== (last && last.call)) go(m[1]); else st.textContent = 'Pas de QSL-Manager indiqué pour cet indicatif.'; };
  const L = (t, f) => el('label', { class: 'cbl' }, el('span', {}, t), f);
  makeWin(id, 'Callbook Radio Amateur', el('div', { class: 'cbwin' },
    el('div', { class: 'cbtop' }, el('strong', {}, 'Indicatif :'), call, el('button', { onclick: mgr }, 'Rech. QSL-Manager....'), el('button', { onclick: () => closeWin(id) }, '⏻ Arrêt')),
    el('div', { class: 'cbbody' }, el('label', { class: 'cbl wide' }, el('span', {}, 'Nom / QTH :'), nameQth),
      el('div', { class: 'cbgrid' }, L('Etat :', fld('state')), L('Comté :', fld('cnty')), L('Date naissance :', fld('born')), L('Area-Code :', fld('area')),
        el('label', { class: 'cbl' }, el('span', {}, 'Longitude / Latitude :'), el('span', { class: 'cbpair' }, fld('lon', 80), fld('lat', 80))), L('QTH-Locator :', fld('grid')),
        L('Pays DXCC :', fld('land')), L('Fuseau horaire :', fld('utc')), L('WAZ :', fld('waz')), L('Pays Postal :', fld('postal')), L('ITU :', fld('itu')), el('span'), L('IOTA :', fld('iota')), el('span')),
      L('e-mail :', fld('email')), L('URL :', fld('url')), L('QSL Info :', fld('qslinfo'))), st), { w: 520, x: 380, y: 40 });
  call.focus(); call.select();
  if (call.value) go();
}
// paramètres du CallBook QRZ.com (abonnement XML) : le mot de passe est gardé sur le serveur et n'est jamais réaffiché
// Options › Callbook CD / Bases de donnés Internet : onglets « Type de Callbook » et « Instruction de copie des champs »
async function winCallbookOpts(after) {
  const id = 'cbopts'; if (wins.has(id)) return makeWin(id);
  const c = await api('/api/callbook').catch(() => ({ accounts: {}, copy: {} }));
  const P = [['hamqth', 'HAMQTH (Gratuit)'], ['hamcall', 'HamCall (Abonnement requis)'], ['qrz', 'QRZ (Abonnement requis)'], ['qrzcq', 'QRZCQ (il faut être membre Premium)']];
  const rad = (name, v, cur, t) => { const i = el('input', { type: 'radio', name, value: v, checked: v === cur }); return [i, el('label', { class: 'chk' }, i, ' ' + t)]; };
  const cds = [['none', 'Pas de CD - Callbook'], ['racb', 'Radio Amateur Callbook (RACB)'], ['buckmaster', 'BUCKMASTER HamCall']].map(([v, t]) => rad('cbcd', v, c.cd || 'none', t));
  const net = el('input', { type: 'checkbox', checked: c.internet !== false }), first = el('input', { type: 'checkbox', checked: c.first !== false });
  const acc = {}; const provs = P.map(([p, t]) => { const [r, l] = rad('cbprov', p, c.provider || 'qrz', t); const a = (c.accounts || {})[p] || {};
    const u = el('input', { value: a.user || '', 'aria-label': 'Nom d’utilisateur ' + t, autocomplete: 'off' }), pw = el('input', { type: 'password', 'aria-label': 'Mot de passe ' + t, autocomplete: 'new-password', placeholder: a.hasPassword ? '●●●●●● (enregistré)' : '' });
    const eye = el('button', { title: 'Afficher / cacher le mot de passe (celui qui est enregistré : après votre mot de passe de connexion à SWISSLOG Web)', onclick: (ev) => eyeToggle(pw, ev.currentTarget, { svc: 'callbook', field: p }) }, '👁');
    acc[p] = { r, u, pw }; return el('div', { class: 'cbprov' }, l, el('div', { class: 'cbpr' }, el('span', {}, 'Nom d’utilisateur :'), u, el('span', {}, 'Mot de passe :'), pw, eye)); });
  const proxy = el('input', { value: c.proxy || '', 'aria-label': 'Proxy' }), port = el('input', { value: c.port || '', 'aria-label': 'Port Proxy', style: 'width:70px' }), tmo = el('input', { type: 'number', min: 1, max: 60, value: c.timeout || 5, 'aria-label': 'Temporisation', style: 'width:70px' });
  const msg = el('span', { class: 'gmsg' });
  const p1 = el('div', { class: 'cbopt' }, el('div', { class: 'cbcds' }, ...cds.map((x) => x[1])), el('div', { class: 'cbnet' }, el('label', { class: 'chk' }, net, ' Base de données Internet des indicatifs'), el('label', { class: 'chk', style: 'margin-left:22px' }, first, ' Chercher sur Internet avant le callbook local'),
    el('div', { class: 'hint' }, 'Sélectionne la base de données internet'), ...provs, el('div', { class: 'cbpr' }, el('span', {}, 'Proxy :'), proxy, el('span', {}, 'Port Proxy :'), port), el('div', { class: 'cbpr' }, el('span', {}, 'Temporisation (secondes) :'), tmo)));
  const CP = [['first', 'Prénom'], ['tz', 'Fuseau horaire'], ['middle', 'Second Prénom'], ['geo', 'Coordonnées géographiques'], ['last', 'Nom de famille'], ['dxcc', 'DXCC'], ['qth', 'Ville (QTH)'], ['iota', 'IOTA'], ['state', 'Etat (Région)'], ['qslmgr', 'QSL Manager'], ['county', 'Comté (Sous-Région)'], ['url', 'URL / e-mail']];
  const cc = {}; const auto = el('input', { type: 'checkbox', checked: (c.copy || {}).auto !== false });
  const p2 = el('div', { class: 'cbopt' }, el('div', { class: 'cbch' }, 'Champs à copier pour les nouveaux QSO’s'), el('label', { class: 'chk', style: 'margin-left:40px' }, auto, ' Copie automatique'),
    el('div', { class: 'cbcp' }, ...CP.map(([k, t]) => el('label', { class: 'chk' }, (cc[k] = el('input', { type: 'checkbox', checked: (c.copy || {})[k] !== false && !(k === 'dxcc' && (c.copy || {}).dxcc !== true) })), ' ' + t))),
    el('p', { class: 'hint' }, 'Copie automatique : dans l’Ajout de QSO, après avoir tapé l’indicatif, les champs cochés encore vides sont remplis depuis la base de données Internet.'));
  const tabs = [el('button', { class: 'tab on', onclick: () => tab(0) }, 'Type de Callbook'), el('button', { class: 'tab', onclick: () => tab(1) }, 'Instruction de copie des champs')], box = el('div', {}, p1);
  const tab = (i) => { tabs.forEach((b, j) => b.classList.toggle('on', i === j)); box.replaceChildren(i ? p2 : p1); };
  const ok = async () => { const provider = (P.find(([p]) => acc[p].r.checked) || ['qrz'])[0];
    const settings = { provider, internet: net.checked, first: first.checked, cd: (cds.find((x) => x[0].checked) || [{ value: 'none' }])[0].value, proxy: proxy.value, port: port.value, timeout: +tmo.value || 5,
      copy: { auto: auto.checked, ...Object.fromEntries(Object.entries(cc).map(([k, e]) => [k, e.checked])) }, accounts: Object.fromEntries(P.map(([p]) => [p, { user: acc[p].u.value, password: acc[p].pw.value }])) };
    try { await jpost('/api/callbook', { settings }, 'PUT'); CB_OPTS = null; closeWin(id); if (after) after(); } catch (e) { msg.textContent = 'Erreur : ' + e.message; } };
  makeWin(id, 'Options Callbook Cd / Bases de donnés Internet', el('div', { class: 'cbowin' }, el('div', { class: 'tabs' }, ...tabs), box, msg,
    el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: ok }, '✔ OK'), el('button', { onclick: () => closeWin(id) }, '✖ Annuler'))), { w: 640, x: 260, y: 30 });
}
let CB_OPTS = null; const cbOpts = async () => (CB_OPTS ||= await api('/api/callbook').catch(() => ({ copy: {} })));
async function winCallbook(after) { return winCallbookOpts(after); }
async function winCallbookOld(after) {
  const id = 'callbook'; if (wins.has(id)) return makeWin(id);
  const info = await api('/api/callbook').catch(() => ({}));
  const user = el('input', { 'aria-label': 'Identifiant QRZ.com', value: info.user || '', autocomplete: 'username' });
  const pass = el('input', { 'aria-label': 'Mot de passe QRZ.com', type: 'password', autocomplete: 'current-password', placeholder: info.hasPassword ? '(enregistré : laisser vide pour le garder)' : '' });
  const call = el('input', { 'aria-label': 'Indicatif de test', class: 'up', value: 'ON6DP', style: 'width:110px' });
  const msg = el('div', { class: 'gmsg', 'aria-live': 'polite' });
  const save = async () => { await jpost('/api/callbook', { user: user.value, password: pass.value }, 'PUT'); pass.value = ''; };
  const test = async () => { try { await save(); msg.textContent = 'Interrogation de QRZ.com…'; const r = await api('/api/callbook/lookup?call=' + encodeURIComponent(call.value.trim()));
    msg.textContent = r && r.call ? `${r.call} : ${[r.first, r.middle, r.last].filter(Boolean).join(' ')} — ${r.qth}${r.state ? ', ' + r.state : ''} (${r.country}) ${r.grid || ''}` : 'Indicatif inconnu de QRZ.com.'; } catch (e) { msg.textContent = 'Erreur : ' + e.message; } };
  makeWin(id, 'CallBook QRZ.com', el('div', {}, el('div', { class: 'msg' }, 'Abonnement « XML Data » de QRZ.com. Votre mot de passe reste sur le serveur et n’est jamais réaffiché.'),
    el('div', { class: 'form' }, el('label', { class: 's2' }, 'Identifiant', user), el('label', { class: 's2' }, 'Mot de passe', pass)),
    el('div', { class: 'wbtns' }, call, el('button', { onclick: test }, '🔍 Tester'), msg),
    el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: async () => { try { await save(); closeWin(id); if (after) after(); } catch (e) { msg.textContent = 'Erreur : ' + e.message; } } }, '✔ OK'), el('button', { onclick: () => closeWin(id) }, 'Annuler'))), { w: 560, x: 300, y: 80 });
  user.focus();
}
async function bulkCty(f, ask) {
  if (!f) return alertWin('Sélectionnez d’abord un QSO dans le carnet.');
  const run = async () => { const r = await jpost('/api/bulk', { filters: f, all: !hasFilter(f), action: 'refresh-cty' }); alertWin(`Pays, continent et zones recalculés pour ${r.n} QSO.`); load(); };
  if (!ask) return run();
  const { n } = await jpost('/api/bulk', { filters: f, all: !hasFilter(f), action: 'count' });
  confirmWin(`Recalculer pays, continent, WAZ et ITU depuis la table des pays pour ${n} QSO ? Les valeurs actuelles de ces champs seront remplacées.`, 'Oui, recalculer', run);
}

// ---------------------------------------------------------------- gestion des fenêtres
let zTop = 100;
const wins = new Map();
// ---------------------------------------------------------------- Fenêtre autonome pour une fenêtre (statistique, DX-Cluster…) : elle sort du navigateur
//  ?win=<clé>&a=<json> : la page ne montre que cette fenêtre, en plein écran de la fenêtre du navigateur
const WINONLY = new URLSearchParams(location.search).get('win');
const AUTONOME_EARLY = () => new URLSearchParams(location.search).has('autonome');
let soloId = null;
const DETACH = {
  statshow: (a) => winStatShow(a.stat, a.rep, a.opt || {}), cluster: () => winCluster(), telnet: () => winTelnet(), cbtable: () => winCbTable(),
  quickinfo: () => winQuickInfo(), prop: () => winProp(), agenda: () => winAgenda(), net: () => winNet(), qslmgr: () => winQslMgr(), bandmap: () => winBandMap(), jtmap: () => winJtMap(), worldmap: () => winWorldMap(),
};
const DETACH_ID = { worldmap: 'worldmap', jtmap: 'jtmap', bandmap: 'bandmap', cluster: 'cluster', telnet: 'telnet', cbtable: 'cbtable', quickinfo: 'quickinfo', prop: 'prop' };
function detachWin(id) {
  const w = wins.get(id); if (!w || !w.detach) return;
  const r = w.getBoundingClientRect(), { k, a } = w.detach;
  const pw = window.open(location.pathname + '?win=' + k + '&a=' + encodeURIComponent(JSON.stringify(a || {})), 'on6dp-win-' + k,
    `popup,width=${Math.round(r.width)},height=${Math.round(r.height)},left=${Math.round(screenX + r.left)},top=${Math.round(screenY + (outerHeight - innerHeight) + r.top)}`);
  if (!pw) return alertWin('Le navigateur a bloqué la fenêtre autonome : autorisez les fenêtres pop-up pour ce site (icône à droite de la barre d’adresse).');
  closeWin(id, true);
}
// les fenêtres peuvent monter jusque sous la barre de menus (par-dessus les barres d'outils) : valeur négative de « top » dans le bureau
const winTopMin = () => { if (WINONLY) return 0; const d = $('#desk'), m = $('#menubar'); return d && m ? Math.min(0, Math.round(m.getBoundingClientRect().bottom - d.getBoundingClientRect().top)) : 0; };
const winMaxH = () => $('#desk').clientHeight - winTopMin();
addEventListener('resize', () => { for (const w of wins.values()) if (!w.classList.contains('solo')) w.style.maxHeight = winMaxH() + 'px'; });
function maximizeWin(w) {
  if (w.dataset.restore) { const r = JSON.parse(w.dataset.restore); Object.assign(w.style, r); delete w.dataset.restore; }
  else { w.dataset.restore = JSON.stringify({ left: w.style.left, top: w.style.top, width: w.style.width, height: w.style.height }); const d = $('#desk'), t = winTopMin();
    Object.assign(w.style, { left: '0px', top: t + 'px', width: d.clientWidth + 'px', height: d.clientHeight - t + 'px' }); }
  w.classList.remove('mini'); front(w); saveDesk();
}
function makeWin(id, title, body, opt = {}) {
  if (wins.has(id)) { const w = wins.get(id); w.classList.remove('mini'); front(w); return { win: w, existed: true }; }
  const saved = store.get('desk', {})[id] || {};
  const w = el('section', { class: 'win', 'aria-label': title });
  const desk = $('#desk');
  w.style.width = Math.min(Math.max(saved.w || opt.w || 560, opt.minW || 0), desk.clientWidth) + 'px';
  w.style.left = Math.max(0, Math.min(saved.x ?? opt.x ?? 60 + wins.size * 30, desk.clientWidth - 200)) + 'px';
  w.style.top = Math.max(winTopMin(), saved.y ?? opt.y ?? 20 + wins.size * 30) + 'px'; w.style.maxHeight = winMaxH() + 'px';
  if (opt.h || saved.h) w.style.height = Math.min(saved.h || opt.h, winMaxH()) + 'px';
  const tt = el('strong', {}, title);
  const bMin = el('button', { 'aria-label': 'Réduire', title: 'Réduire', onclick: (e) => { e.stopPropagation(); w.classList.toggle('mini'); bMin.textContent = w.classList.contains('mini') ? '□' : '—'; } }, '—');
  const bClose = el('button', { 'aria-label': 'Fermer', title: 'Fermer', onclick: (e) => { e.stopPropagation(); closeWin(id); } }, '✕');
  const det = opt.detach || (DETACH_ID[id] ? { k: DETACH_ID[id] } : null);
  const bDet = det && !WINONLY ? el('button', { 'aria-label': 'Fenêtre autonome', title: 'Fenêtre autonome : sortir cette fenêtre du navigateur pour la placer où l’on veut (autre écran…)', onclick: (e) => { e.stopPropagation(); detachWin(id); } }, '⧉') : '';
  const bMax = WINONLY ? '' : el('button', { 'aria-label': 'Agrandir', title: 'Agrandir / restaurer (ou double-clic sur la barre de titre)', onclick: (e) => { e.stopPropagation(); maximizeWin(w); } }, '☐');
  const bCol = id === 'wincolor' ? '' : el('button', { 'aria-label': 'Couleurs de cette fenêtre', title: 'Couleurs de cette fenêtre (fond et caractères)', onclick: (e) => { e.stopPropagation(); winColorDlg(w); } }, '🎨');
  const bar = el('div', { class: 'wtitle' }, tt, bCol, bDet, bMin, bMax, bClose);
  bar.addEventListener('mousedown', (e) => {
    if (e.target.closest('button')) return;
    front(w);
    const sx = e.clientX, sy = e.clientY, ox = w.offsetLeft, oy = w.offsetTop;
    const tmin = winTopMin(); delete w.dataset.restore;
    const mv = (ev) => { w.style.left = Math.max(-w.offsetWidth + 120, ox + ev.clientX - sx) + 'px'; w.style.top = Math.max(tmin, Math.min(desk.clientHeight - 40, oy + ev.clientY - sy)) + 'px'; };
    const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); saveDesk(); };
    addEventListener('mousemove', mv); addEventListener('mouseup', up);
  });
  bar.addEventListener('dblclick', () => maximizeWin(w));
  w.addEventListener('mousedown', () => front(w));
  w.addEventListener('mouseup', () => saveDesk());
  // poignées de taille : coin en bas à droite, bord droit, bord du bas (bien visibles, comme une fenêtre Windows)
  const grip = (cls, dx, dy) => { const g = el('div', { class: 'wgrip ' + cls, 'aria-hidden': 'true' });
    g.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); front(w); delete w.dataset.restore; const x0 = e.clientX, y0 = e.clientY, w0 = w.offsetWidth, h0 = w.offsetHeight;
      const minW = parseFloat(getComputedStyle(w).minWidth) || 200; document.body.classList.add('winrsz-' + cls);
      const mv = (ev) => { if (dx) w.style.width = Math.max(minW, w0 + ev.clientX - x0) + 'px'; if (dy) w.style.height = Math.max(80, Math.min(winMaxH(), h0 + ev.clientY - y0)) + 'px'; w.dispatchEvent(new Event('winresize')); };
      const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); document.body.classList.remove('winrsz-' + cls); saveDesk(); };
      addEventListener('mousemove', mv); addEventListener('mouseup', up); }); return g; };
  w.append(bar, el('div', { class: 'wbody' }, body), grip('gr', 1, 0), grip('gb', 0, 1), grip('gc', 1, 1));
  w.dataset.id = id; applyWinFont(w); applyWinColor(w);
  w.dataset.id = id; w.setTitle = (t) => { tt.textContent = t; w.setAttribute('aria-label', t); if (w.classList.contains('solo')) document.title = t; }; w.detach = det;
  if (WINONLY && !soloId) { soloId = id; w.classList.add('solo'); document.title = title; }
  desk.append(w); wins.set(id, w); front(w);
  fitWin(w);
  return { win: w, existed: false };
}
function fitWin(w) {
  // la fenêtre reste entièrement visible : on la remonte (jusque sous la barre de menus), puis on limite sa hauteur (le contenu défile)
  const dh = $('#desk').clientHeight;
  if (w.offsetTop + w.offsetHeight > dh) w.style.top = Math.max(winTopMin(), dh - w.offsetHeight) + 'px';
}
function front(w) { document.querySelectorAll('.win.front').forEach((x) => x.classList.remove('front')); w.classList.add('front');
  // rester sous la barre de menus (z-index 5000) : on renumérote quand le compteur monte trop
  if (zTop > 4500) { zTop = 100; [...wins.values()].sort((x, y) => (+x.style.zIndex || 0) - (+y.style.zIndex || 0)).forEach((x) => { x.style.zIndex = ++zTop; }); }
  w.style.zIndex = ++zTop;
  for (const x of wins.values()) if (x !== w && x.classList.contains('ontop')) x.style.zIndex = ++zTop; }
// Fonctions › Toujours en premier plan (fenêtre d'édition de QSO)
function toggleOnTop(id) { const w = wins.get(id); if (!w) return; const on = !w.classList.contains('ontop'); w.classList.toggle('ontop', on); if (id === 'edit') store.set('editOnTop', on); front(w); }
// Fonctions › Imprime le QSO
function printQso(q, id) {
  const w = window.open('', '_blank'); if (!w) return alertWin('Le navigateur a bloqué la fenêtre d’impression.');
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let x = {}; try { x = q.extra ? JSON.parse(q.extra) : {}; } catch (_) {}
  const rows = [['N°', id], ['Indicatif', q.call], ['Date', fmtDate(q.qso_date)], ['Début / Fin (UTC)', `${(q.time_on || '').slice(0, 5)} / ${(q.time_off || '').slice(0, 5)}`], ['QRG (kHz)', q.freq], ['Bande', q.band], ['Mode', q.mode],
    ['RST envoyé / reçu', `${q.rst_sent || ''} / ${q.rst_rcvd || ''}`], ['Opérateur', q.name], ['QTH', q.qth], ['QTH-Locator', q.gridsquare], ['Pays', q.country], ['Continent', q.cont], ['ITU / WAZ', `${q.ituz ?? ''} / ${q.cqz ?? ''}`],
    ['IOTA', q.iota], ['WWFF', q.wwff], ['Mode prop. / Satellite', [q.prop_mode, q.sat_name].filter(Boolean).join(' / ')], ['QSL-Manager', q.qsl_via], ['Action QSL', x.app_swisslog_qsl_action],
    ['QSL envoyée / reçue', `${q.qsl_sent || 'N'} / ${q.qsl_rcvd || 'N'}`], ['LoTW envoyé / reçu', `${q.lotw_sent || 'N'} / ${q.lotw_rcvd || 'N'}`], ['eQSL envoyée / reçue', `${q.eqsl_sent || 'N'} / ${q.eqsl_rcvd || 'N'}`],
    ['Station', [q.station_callsign, q.my_grid].filter(Boolean).join(' — ')], ['Commentaires', q.comment]].filter((r) => r[1] !== null && r[1] !== undefined && String(r[1]).trim() !== '' && String(r[1]).trim() !== '/');
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>QSO ${esc(q.call)}</title><style>body{font:13px Arial;margin:20px}h1{font-size:20px}table{border-collapse:collapse}td{border:1px solid #999;padding:4px 10px}td:first-child{font-weight:bold;background:#eef2f7}</style></head><body>
    <h1>QSO n° ${esc(id)} — ${esc(q.call)}</h1><table>${rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table><script>setTimeout(()=>print(),300)<\/script></body></html>`);
  w.document.close();
}
function closeWin(id, force) { const w = wins.get(id); if (!w) return; if (!force && w.beforeClose && w.beforeClose()) return; w.onclose && w.onclose(); w.remove(); wins.delete(id); saveDesk(); if (WINONLY && id === soloId) window.close(); }
// Ferme : la fenêtre active ; sans fenêtre ouverte, c'est l'affichage du carnet qui se ferme (comme Swisslog)
const closeActive = () => { const w = $('.win.front') || [...wins.values()].pop(); if (w) return closeWin(w.dataset.id); if (AUTONOME) return window.close(); closeCarnet(); };
function closeCarnet() { if (document.body.classList.contains('detached')) return; document.body.classList.add('carnet-off'); $('#st-right').textContent = ''; $('#tb-info').textContent = ''; }
function openCarnet() { if (!document.body.classList.contains('carnet-off')) return false; document.body.classList.remove('carnet-off'); load(); return true; }
const closeAll = () => [...wins.keys()].forEach(closeWin);
const cascade = () => { let i = 0; for (const w of wins.values()) { w.classList.remove('mini'); w.style.left = 30 + i * 28 + 'px'; w.style.top = 10 + i * 28 + 'px'; front(w); fitWin(w); i++; } saveDesk(); };
function tile() {
  const list = [...wins.values()]; if (!list.length) return;
  const d = $('#desk'), n = list.length, cols = Math.ceil(Math.sqrt(n)), rows = Math.ceil(n / cols);
  const W = Math.floor(d.clientWidth / cols), H = Math.floor(d.clientHeight / rows);
  list.forEach((w, i) => { w.classList.remove('mini'); w.style.left = (i % cols) * W + 'px'; w.style.top = Math.floor(i / cols) * H + 'px'; w.style.width = W - 6 + 'px'; w.style.height = H - 6 + 'px'; });
  saveDesk();
}
function minimizeAll() { for (const w of wins.values()) { w.classList.add('mini'); w.querySelector('.wtitle button').textContent = '□'; } carnetMini(true); arrangeIcons(); }
// Réduit tout : le carnet aussi devient une petite icône « Affichage: Carnet de trafic » en bas à gauche (comme Swisslog)
let carnetIcon = null;
function carnetMini(on) {
  if (document.body.classList.contains('carnet-off') || document.body.classList.contains('detached')) return;
  document.body.classList.toggle('carnet-mini', on);
  if (!on) { if (carnetIcon) { carnetIcon.remove(); carnetIcon = null; } load(); return; }
  if (carnetIcon) return;
  const restore = () => carnetMini(false);
  carnetIcon = el('div', { class: 'win mini cicon', 'aria-label': 'Affichage: Carnet de trafic' }, el('div', { class: 'wtitle', ondblclick: restore }, el('strong', { title: 'Affichage: Carnet de trafic' }, 'Affichage: Carnet de trafic'),
    el('button', { title: 'Restaure', onclick: restore }, '□'), el('button', { title: 'Ferme', onclick: () => { carnetMini(false); closeCarnet(); } }, '✕')));
  $('#desk').append(carnetIcon);
}
function arrangeIcons() {
  const d = $('#desk'); let x = 4, y = d.clientHeight - 40;
  const icons = [...(carnetIcon ? [carnetIcon] : []), ...[...wins.values()].filter((w) => w.classList.contains('mini'))];
  for (const w of icons) { w.style.width = '170px'; w.style.left = x + 'px'; w.style.top = y + 'px'; x += 176; if (x + 170 > d.clientWidth) { x = 4; y -= 42; } }
  saveDesk();
}
const PERSIST = ['add', 'stats', 'compass'];
function saveDesk(announce) {
  if (WINONLY) return;
  const d = store.get('desk', {});
  for (const [id, w] of wins) d[id] = { x: w.offsetLeft, y: w.offsetTop, w: w.offsetWidth, h: w.classList.contains('mini') ? d[id]?.h : w.offsetHeight, open: true };
  for (const id of Object.keys(d)) if (!wins.has(id)) d[id].open = false;
  store.set('desk', d);
  if (announce) alertWin('Bureau sauvegardé (fenêtres ouvertes, positions et tailles).');
}
// Options › Sauve les propriétés des fenêtres… : « Sauve les propriétés de la fenêtre: <fenêtre active> »
// Défaut = position et taille reprises à l'ouverture ; d'autres jeux (Nouveau + Description) se rappellent par double-clic
function winSaveProps() {
  const tw = [...document.querySelectorAll('.win.front')].find((w) => !['winprops'].includes(w.dataset.id) && !/^(alert|confirm)/.test(w.dataset.id));
  if (!tw) return alertWin('Cliquez d’abord sur la fenêtre dont vous voulez sauver les propriétés (position et taille), puis rappelez Options › Sauve les propriétés des fenêtres…');
  const wid = tw.dataset.id, title = tw.getAttribute('aria-label') || wid, id = 'winprops'; if (wins.has(id)) closeWin(id, true);
  const all = store.get('winprops', {}), list = all[wid] || [], geo = () => ({ x: tw.offsetLeft, y: tw.offsetTop, w: tw.offsetWidth, h: tw.offsetHeight });
  let cur = 0; const desc = el('input', { value: title, 'aria-label': 'Description' }), box = el('div', { class: 'wpl', tabindex: 0 });
  const apply = (g) => { if (!g) return; Object.assign(tw.style, { left: g.x + 'px', top: g.y + 'px', width: g.w + 'px', height: g.h + 'px' }); };
  const draw = () => box.replaceChildren(...['Défaut', ...list.map((p) => p.desc)].map((t, i) => el('div', { class: 'wpi' + (i === cur ? ' on' : ''), onclick: () => { cur = i; desc.value = i ? list[i - 1].desc : title; draw(); },
    ondblclick: () => { apply(i ? list[i - 1] : (store.get('desk', {})[wid])); } }, t)));
  draw();
  const save = () => { all[wid] = list; store.set('winprops', all); };
  makeWin(id, 'Sauve les propriétés de la fenêtre: ' + title, el('div', { class: 'wpw' }, box, el('div', { class: 'olr wpd' }, el('b', {}, 'Description :'), desc),
    el('p', { class: 'hint' }, 'OK sauve la position et la taille actuelles de la fenêtre dans le jeu choisi ; « Défaut » est repris à chaque ouverture. Double-clic sur un jeu : la fenêtre reprend ces propriétés.'),
    el('div', { class: 'wbtns' }, el('button', { onclick: () => { const d = desc.value.trim() || `${title} ${list.length + 1}`; list.push({ desc: d, ...geo() }); cur = list.length; save(); draw(); } }, '➕ Nouveau'),
      el('button', { onclick: () => { if (!cur) return alertWin('Le jeu « Défaut » ne peut pas être supprimé.'); list.splice(cur - 1, 1); cur = 0; desc.value = title; save(); draw(); } }, '➖ Supprime'), el('span', { style: 'flex:1' }),
      el('button', { class: 'ok', onclick: () => { if (cur) { list[cur - 1] = { ...list[cur - 1], desc: desc.value.trim() || list[cur - 1].desc, ...geo() }; save(); }
        else { const d = store.get('desk', {}); d[wid] = { ...(d[wid] || {}), ...geo(), open: true }; store.set('desk', d); } closeWin(id); } }, '✔ OK'), el('button', { onclick: () => closeWin(id) }, '✖ Annuler'))),
    { w: 480, x: Math.min(innerWidth - 500, tw.offsetLeft + 40), y: Math.max(10, tw.offsetTop + 30) });
}
// Options › Sauve le bureau… / Rappelle le bureau… : bureaux nommés (« Sauve les propriétés du bureau » : LOGBOOK, ON6DP…)
const DESK_OPEN = { add: () => winAdd(), stats: () => winStats(), compass: () => winCompass(), cluster: () => winCluster(), telnet: () => winTelnet(), cbtable: () => winCbTable(), quickinfo: () => winQuickInfo(),
  prop: () => winProp(), agenda: () => winAgenda(), net: () => winNet(), qslmgr: () => winQslMgr(), bandmap: () => winBandMap(), jtmap: () => winJtMap(), worldmap: () => winWorldMap(), trx: () => winTrx(), winkeyer: () => winKeyer() };
function deskSnap() { const d = {}; for (const [id, w] of wins) if (DESK_OPEN[id]) d[id] = { x: w.offsetLeft, y: w.offsetTop, w: w.offsetWidth, h: w.offsetHeight, open: true };
  return { wins: d, carnetSize: store.get('carnetSize', null), carnetPos: store.get('carnetPos', null), deskBg: prefs.deskBg }; }
async function deskApply(s) {
  for (const id of [...wins.keys()]) if (DESK_OPEN[id] && !s.wins[id]) closeWin(id, true);
  const d = store.get('desk', {}); for (const [id, g] of Object.entries(s.wins)) d[id] = { ...(d[id] || {}), ...g }; store.set('desk', d);
  for (const [id, g] of Object.entries(s.wins)) { try { if (!wins.has(id)) await DESK_OPEN[id](); const w = wins.get(id); if (w) Object.assign(w.style, { left: g.x + 'px', top: g.y + 'px', width: g.w + 'px', height: g.h + 'px' }); } catch (_) {} }
  if (s.carnetSize !== undefined) { store.set('carnetSize', s.carnetSize); store.set('carnetPos', s.carnetPos); try { carnetSize(s.carnetSize, true); } catch (_) {} }
  if (s.deskBg) setPref('deskBg', s.deskBg);
}
function winDesks(saving) {
  const id = 'desks'; if (wins.has(id)) closeWin(id, true);
  const all = store.get('desks', {}), names = () => (saving ? [] : ['Défaut']).concat(Object.keys(all));
  // « Défaut » : le bureau sauvé automatiquement (en quittant / Sauve le bureau)
  const defSnap = () => { const d = store.get('desk', {}); return { wins: Object.fromEntries(Object.entries(d).filter(([k, g]) => g.open && DESK_OPEN[k])) }; };
  let cur = names()[0] || ''; const desc = el('input', { value: cur || 'LOGBOOK', 'aria-label': 'Description' }), box = el('div', { class: 'wpl', tabindex: 0 });
  const draw = () => box.replaceChildren(...names().map((n) => el('div', { class: 'wpi' + (n === cur ? ' on' : ''), onclick: () => { cur = n; desc.value = n; draw(); }, ondblclick: () => { cur = n; ok(); } }, n)));
  const ok = async () => { const n = desc.value.trim().slice(0, 40);
    if (saving) { if (!n) return alertWin('Donnez une description au bureau.'); all[n] = deskSnap(); store.set('desks', all); saveDesk(); closeWin(id); return; }
    const s = cur === 'Défaut' ? defSnap() : all[cur]; if (!s) return; closeWin(id); await deskApply(s); };
  draw();
  makeWin(id, saving ? 'Sauve les propriétés du bureau' : 'Sélectionner le bureau SVP', el('div', { class: 'wpw' }, box, el('div', { class: 'olr wpd' }, el('b', {}, 'Description :'), desc, saving ? '' : ''),
    el('p', { class: 'hint' }, saving ? 'OK sauve sous cette description les fenêtres ouvertes, leurs positions et tailles, la taille du carnet et la couleur de fond.' : 'Choisissez un bureau (double-clic ou OK) : les fenêtres sont rouvertes à leur place.'),
    el('div', { class: 'wbtns' }, saving ? el('button', { onclick: () => { const n = desc.value.trim().slice(0, 40); if (!n) return; all[n] = deskSnap(); cur = n; store.set('desks', all); draw(); } }, '➕ Nouveau') : '',
      el('button', { onclick: () => { if (cur === 'Défaut') return alertWin('Le bureau « Défaut » ne peut pas être supprimé.'); if (!cur || !all[cur]) return; delete all[cur]; store.set('desks', all); cur = names()[0] || ''; desc.value = cur; draw(); } }, '➖ Supprime'), el('span', { style: 'flex:1' }),
      el('button', { class: 'ok', onclick: ok }, '✔ OK'), el('button', { onclick: () => closeWin(id) }, '✖ Annuler'))), { w: 480, x: 300, y: 80 });
}
function restoreDesk(announce) {
  const d = store.get('desk', {});
  // la fenêtre Ajout de QSOs ne s'ouvre jamais d'office au chargement de la page (F2, +QSO ou Affiche › Ajout de QSOs)
  if (announce && d.add?.open) winAdd();
  if (d.stats?.open) winStats(); if (d.compass?.open) winCompass();
  if (announce && !wins.size) alertWin('Aucun bureau sauvegardé.');
}
function alertWin(text, title) {
  const id = 'alert' + Date.now() + Math.random();
  const { win } = makeWin(id, title || 'Message', el('div', {}, el('div', { class: 'msg', style: 'white-space:pre-line' }, title === 'Avertissement' ? el('span', { style: 'font-size:28px;float:left;margin:0 12px 6px 0' }, '⚠️') : '', text), el('div', { class: 'wbtns' }, el('button', { class: 'primary', onclick: () => closeWin(id) }, 'OK'))), { w: 420, x: 300, y: 120 });
  win.querySelector('.wbtns button').focus();
}
const confirmAsk = (text, okLabel) => new Promise((done) => {
  const id = 'confirm' + Date.now();
  makeWin(id, 'Confirmation', el('div', {}, el('div', { class: 'msg' }, text), el('div', { class: 'wbtns' },
    el('button', { class: 'danger', onclick: () => { closeWin(id); done(true); } }, okLabel), el('button', { onclick: () => { closeWin(id); done(false); } }, 'Annuler'))), { w: 460, x: 300, y: 120 });
});
function confirmWin(text, okLabel, ok, no) {
  const id = 'confirm' + Date.now();
  makeWin(id, 'Confirmation', el('div', {}, el('div', { class: 'msg' }, text), el('div', { class: 'wbtns' },
    el('button', { class: 'danger', onclick: async () => { closeWin(id); try { await ok(); } catch (e) { alertWin(e.message); } } }, okLabel),
    no ? el('button', { onclick: () => { closeWin(id); no(); } }, 'Ne pas enregistrer') : '',
    el('button', { onclick: () => closeWin(id) }, 'Annuler'))), { w: 460, x: 300, y: 120 });
}
// ---------------------------------------------------------------- fenêtre QSO (ajout / édition), disposition de Swisslog 5
const STAT_REFS = [['ARLHS', 'app_on6dplog_arlhs'], ['ILLW', 'app_on6dplog_illw'], ['LLOTA', 'app_on6dplog_llota'], ['POTA', 'pota_ref'], ['SOTA', 'sota_ref'],
  ['TOTA', 'app_on6dplog_tota'], ['WCA', 'app_on6dplog_wca'], ['WLOTA', 'app_on6dplog_wlota'], ['WWBOTA', 'app_on6dplog_wwbota'], ['Diplôme 1', 'app_on6dplog_dipl1'],
  ['DIFM', 'app_on6dplog_difm'], ['DPF', 'app_on6dplog_dpf'], ['DPLF', 'app_on6dplog_dplf'], ['DMF', 'app_on6dplog_dmf'], ['DCFC', 'app_on6dplog_dcfc']];
const EXTRA_FIELDS = ['state', 'cnty', 'stx', 'srx', 'operator', 'app_on6dplog_incomplete', ...STAT_REFS.map((r) => r[1])];
const RST_LIST = ['-24', '-20', '-15', '-10', '-05', '+00', '+05', '+10', '599', '579', '559', '59', '57', '55', '53'];
const wpxOf = (call) => { const b = (call || '').split('/').sort((a, c) => c.length - a.length)[0] || ''; const m = b.match(/^([A-Z0-9]*?\d+)[A-Z]/); return m ? m[1] : b.replace(/[A-Z]+$/, '') + (/\d$/.test(b) ? '' : '0'); };
// statistiques de membres (champ spécial C_SPn de la fiche Callbook) : AGCW, CWOPS, FISTS… — liste des définitions, une seule fois
let memberDefs = null;
// ---------------------------------------------------------------- Assistance › Imprime les Cartes QSL : « Aide impression QSL » (assistant)
// Page 1 : Sélection de QSO's (critères) ; page 2 : QSO sélectionnés (en attendant les pages suivantes de Swisslog)
async function winQslPrint() {
  const id = 'qslprint'; if (wins.has(id)) return makeWin(id);
  const kept = await api('/api/qso?grp=-3&limit=1').then((r) => r.total).catch(() => 0);
  const S = store.get('qslprintSel', {}), date = (k) => el('input', { type: 'date', value: S[k] || '', 'aria-label': k === 'from' ? 'Date début' : 'jusqu’au' });
  const yn = (k) => { const o = S[k] || {}, y = el('input', { type: 'checkbox', checked: !!o.oui }), n = el('input', { type: 'checkbox', checked: !!o.non }); return [{ y, n }, el('span', { class: 'qpyn' }, el('label', { class: 'chk' }, y, ' Oui'), el('label', { class: 'chk' }, n, ' Non'))]; };
  const F = { from: date('from'), to: date('to') }, YN = {};
  const ynRow = (k, l) => { const [o, e] = yn(k); YN[k] = o; return [el('b', {}, l), e]; };
  const lst = (k, items) => { const sel = new Set(S[k] || []), cbs = items.map(([v, t]) => [v, el('input', { type: 'checkbox', checked: sel.has(v) })]); F[k] = cbs; return el('div', { class: 'qplist' }, ...cbs.map(([v, c], i) => el('label', { class: 'chk' }, c, ' ' + items[i][1]))); };
  const myq = (CONFIG.myqths || []).map((r) => [r.abbr, r.abbr]); if (!myq.length) myq.push([CONFIG.myqth || 'Home', CONFIG.myqth || 'Home']);
  const acts = [['', ''], ...qslActions().slice().sort((x, y) => x.localeCompare(y, 'fr')).map((x) => [x, x])];
  const modes = [...new Set(MODES)].sort((x, y) => x.localeCompare(y)).map((m) => [m, m]), bands = BANDS.map((b) => b[0]).slice().sort().map((b) => [b, b]);
  const crit = () => { const c = { from: F.from.value, to: F.to.value }; for (const [k, o] of Object.entries(YN)) c[k] = { oui: o.y.checked, non: o.n.checked };
    for (const k of ['myqth', 'action', 'modes', 'bands']) c[k] = F[k].filter(([, e]) => e.checked).map(([v]) => v); c.myqthDef = CONFIG.myqth || ''; return c; };
  const p1 = el('div', { class: 'qpp' }, el('div', { class: 'qph' }, 'Précisez les critères de sélection des QSO’s pour lesquels des cartes QSL ou des étiquettes doivent être imprimées.'),
    el('div', { class: 'qpg' }, el('b', {}, 'Date début :'), F.from, ...ynRow('qslr', 'QSL reçue :'), ...ynRow('lotwr', 'LOTW reçue :'), el('b', {}, 'jusqu’au :'), F.to, ...ynRow('qsls', 'QSL envoyée :'), ...ynRow('eqslr', 'eQSL reçue :')),
    el('div', { class: 'qpcols' }, el('div', {}, el('b', {}, 'Mon QTH :'), lst('myqth', myq)), el('div', {}, el('b', {}, 'Action QSL :'), lst('action', acts)), el('div', {}, el('b', {}, 'Mode :'), lst('modes', modes)), el('div', {}, el('b', {}, 'Bande :'), lst('bands', bands))));
  // ---- page 2 : « Imprimer les cartes QSL » — à gauche la marche à suivre, à droite les QSO du groupe interne « QSL Print intern »
  let page = 0, rows = [], selIds = new Set(), lastIdx = -1;
  const reps = el('select', { 'aria-label': 'Rapport QSL', style: 'flex:1;min-width:0' });
  api('/api/reports').then((r) => { const flat = []; const walk = (l) => { for (const n of l || []) { if (n.kids) walk(n.kids); else if (/\.(rpt|spq|rtm)$/i.test(n.path || n.name || '')) flat.push(n.path || n.name); } }; walk(r.tree);
    reps.replaceChildren(el('option', { value: '' }, ''), ...flat.map((pth) => el('option', { value: pth, selected: pth === store.get('qslRep', '') }, pth))); }).catch(() => {});
  reps.addEventListener('change', () => store.set('qslRep', reps.value));
  const XV = (q, k) => { try { return (q.extra ? JSON.parse(q.extra) : {})[k] || ''; } catch (_) { return ''; } };
  const ck = (v) => el('td', { class: 'c' }, el('span', { class: 'pqck' + (v === 'Y' ? ' on' : '') }));
  const COLSQ = [['Indicatif', (q) => el('td', { class: 'call' }, q.call)], ['Date', (q) => el('td', {}, fmtDate(q.qso_date))], ['Heure', (q) => el('td', {}, String(q.time_on || '').slice(0, 5))],
    ['Bande', (q) => el('td', {}, q.band || '')], ['Mode', (q) => el('td', {}, q.mode || '')], ['QSL Manager', (q) => el('td', {}, q.qsl_via || '')], ['QSL-S', (q) => ck(q.qsl_sent)], ['QSL-R', (q) => ck(q.qsl_rcvd)],
    ['LOTW_envoi', (q) => ck(q.lotw_sent)], ['LOTW_reçu', (q) => ck(q.lotw_rcvd)], ['LOTW_Statut', (q) => el('td', {}, q.lotw_status || '')], ['eQSL-envoi', (q) => ck(q.eqsl_sent)], ['eQSL-Reçue', (q) => ck(q.eqsl_rcvd)],
    ['eQSL-Statut', (q) => el('td', {}, q.eqsl_status || '')], ['RST envoyé', (q) => el('td', {}, q.rst_sent || '')], ['RST reçu', (q) => el('td', {}, q.rst_rcvd || '')], ['QTH', (q) => el('td', {}, q.qth || '')],
    ['QTH-Locator', (q) => el('td', {}, q.gridsquare || '')], ['Commentaires', (q) => el('td', {}, q.comment || '')], ['Opérateur', (q) => el('td', {}, q.name || '')], ['Continent', (q) => el('td', {}, q.cont || '')],
    ['Mon QTH', (q) => el('td', {}, XV(q, 'my_qth'))], ['Indicatif / QTH', (q) => el('td', {}, q.station_callsign || '')]];
  const tb = el('tbody'), cnt = el('span', { class: 'gmsg' });
  const drawRows = () => { tb.replaceChildren(...rows.map((q, i) => { const tr = el('tr', { class: 'clk' + (selIds.has(q.id) ? ' on' : '') }, el('td', { class: 'ind' }, selIds.has(q.id) ? '▶' : ''), ...COLSQ.map(([, f]) => f(q)));
      tr.addEventListener('click', (ev) => { if (ev.shiftKey && lastIdx >= 0) { const [x, y] = [Math.min(lastIdx, i), Math.max(lastIdx, i)]; if (!ev.ctrlKey) selIds.clear(); for (let k = x; k <= y; k++) selIds.add(rows[k].id); }
        else if (ev.ctrlKey || ev.metaKey) { selIds.has(q.id) ? selIds.delete(q.id) : selIds.add(q.id); lastIdx = i; } else { selIds = new Set([q.id]); lastIdx = i; } drawRows(); });
      return tr; }));
    cnt.textContent = `${rows.length.toLocaleString('fr-BE')} QSO dans le groupe « QSL Print intern »${selIds.size ? ` — ${selIds.size} sélectionné(s)` : ''}`; };
  const loadRows = async () => { const r = await api('/api/qso?' + new URLSearchParams({ grp: -3, limit: 5000, sort: 'id', dir: 'desc' })); rows = r.rows; selIds = new Set(); lastIdx = -1; drawRows(); return r.total; };
  // impression avec le rapport choisi : groupe interne entier, ou seulement les QSO sélectionnés à droite (groupe -4)
  const print = async (sel) => { if (!reps.value) return alertWin('1) Choisissez d’abord le rapport QSL (cartes ou étiquettes).');
    let src = 'grp:-3'; if (sel) { if (!selIds.size) return alertWin('Sélectionnez des QSO dans la liste de droite (clic, Ctrl+clic, Maj+clic).'); await jpost('/api/qslprint/group', { ids: [...selIds] }); src = 'grp:-4'; }
    QSLWIZ = true; store.set('repCur', reps.value); closeWin('reports', true); winReports({ show: true, src }); };
  const mark = (sel) => { if (sel && !selIds.size) return alertWin('Sélectionnez des QSO dans la liste de droite (clic, Ctrl+clic, Maj+clic).');
    qslSentWin(!sel, sel ? { ids: [...selIds] } : { grp: -3 }, () => loadRows()); };
  const p2 = el('div', { class: 'qpp2' },
    el('div', { class: 'qpl' }, el('div', { class: 'qph', style: 'white-space:pre-line;flex:1;overflow:auto' }, 'Impression des Cartes QSL :\nLes QSO’s sélectionnés pour l’impression sont affichés dans la fenêtre sur le côté droit. Vous pouvez aussi sélectionner un ou plusieurs QSOs avec la souris. Pour sélectionner plusieurs QSOs maintenez la touche CTRL enfoncée et sélectionnez avec le bouton gauche de la souris.\n\nProcédez comme suit :\n1) Sélectionnez le rapport qui sera utilisé pour imprimer les Cartes QSL / Etiquettes\n2) Vérifiez si vous avez sélectionné le bon rapport et les bons QSO’s en cliquant sur le bouton « Prévisualiser » et imprimez les Cartes QSL / Etiquettes en cliquant sur le bouton « Imprimer »\n3) Si toutes les cartes QSL / Etiquettes sont imprimées correctement, placez l’indicateur de QSL envoyée et la valeur pour l’Action QSL en cliquant sur le bouton « Place QSL Env. »\n4) Si tout a été exécuté correctement cliquez sur « Continue »'),
      el('div', { class: 'qpbx' }, el('div', { class: 'qpr' }, el('b', {}, '1) Rapport QSL'), reps, el('button', { title: 'Rapports (Fichier › Prévisualise…)', onclick: () => winReports() }, '📂')),
        el('div', { class: 'qpg2' }, el('span'), el('b', {}, 'QSO’s sélectionnés'), el('b', {}, 'Tous les QSOs'),
          el('b', {}, '2) Contrôler si OK et imprimer'), el('button', { onclick: () => print(true) }, '🖶 Imprimer'), el('button', { onclick: () => print(false) }, '🖶 Imprimer'),
          el('b', {}, '3) Indicateur QSL envoyée'), el('button', { onclick: () => mark(true) }, '✎ Place QSL Env.'), el('button', { onclick: () => mark(false) }, '✎ Place QSL Env.')))),
    el('div', { class: 'qpright' }, el('div', { class: 'qpgt' }, el('b', {}, 'Affichage : Groupe de QSOs QSL Print intern'), cnt),
      el('div', { class: 'qptw' }, el('table', { class: 'mini-table qpgrid notr' }, el('thead', {}, el('tr', {}, el('th', {}, ''), ...COLSQ.map(([h]) => el('th', {}, h)))), tb))));
  // ---- page 3 / début : « Il y a déjà des QSO's sélectionnés » (Conserver pour plus tard, ou Fin)
  const p3 = el('div', { class: 'qpp' }), p3msg = el('div', { class: 'qph', style: 'white-space:pre-line;min-height:110px' });
  p3.append(p3msg, el('div', { style: 'text-align:center;margin-top:30px' }, el('button', { onclick: () => keep() }, 'Conserver')));
  const keep = () => { if (page === 'start') go(2); else closeWin(id); }; // Conserver : le groupe reste pour une prochaine impression
  const finish = async () => { await jpost('/api/qslprint/group', { ids: [] }).catch(() => {}); await api('/api/qslprint/clear', { method: 'POST' }).catch(() => {}); if (page === 'start') go(0); else closeWin(id); };
  const box = el('div', { class: 'qpbox' }, p1), back = el('button', { disabled: true, onclick: () => go(page === 3 ? 2 : 0) }, '⬅ Retour'), next = el('button', { onclick: () => go(page === 0 ? 1 : 3) }, 'Continuer ➡');
  const fin = el('button', { hidden: true, onclick: () => finish() }, 'Fin ➡');
  const setTitle = (t) => { const w = wins.get(id); if (w) { w.querySelector('.wtitle strong').textContent = t; w.setAttribute('aria-label', t); } };
  const wide = (on) => { const w = wins.get(id); if (!w) return; if (on) { w.style.width = Math.min(innerWidth - 20, 1500) + 'px'; w.style.left = '10px'; w.style.height = Math.min(innerHeight - 90, 760) + 'px'; } else { w.style.width = '760px'; w.style.height = '520px'; } };
  const go = async (n) => {
    if (n === 1) { const c = crit(); store.set('qslprintSel', c); let r; try { r = await jpost('/api/qslprint/group', c); } catch (e) { return alertWin('Erreur : ' + e.message); }
      if (!r.n) return alertWin('Aucun QSO ne correspond à ces critères.'); n = 2; }
    if (n === 2) { try { await loadRows(); } catch (e) { return alertWin('Erreur : ' + e.message); } box.replaceChildren(p2); setTitle('Aide impression QSL: Imprimer les cartes QSL'); wide(true); }
    else if (n === 3 || n === 'start') { const tot = n === 'start' ? kept : await api('/api/qso?grp=-3&limit=1').then((r) => r.total).catch(() => rows.length);
      p3msg.textContent = `${tot.toLocaleString('fr-BE')} QSO’s sélectionnés pour l’impression\n\nSi tous les QSO’s sont imprimés correctement, cliquez sur « Fin »\n\nSi vous désirez imprimer ultérieurement, cliquez sur « Conserver » sinon sur « Fin »`;
      box.replaceChildren(p3); setTitle('Aide impression QSL: Il y a déjà des QSO’s sélectionnés'); wide(false); }
    else { box.replaceChildren(p1); setTitle('Aide impression QSL: Sélection de QSO’s'); wide(false); }
    page = n; back.disabled = page === 0 || page === 'start'; next.hidden = page === 3 || page === 'start'; fin.hidden = !(page === 3 || page === 'start'); };
  makeWin(id, 'Aide impression QSL: Sélection de QSO’s', el('div', { class: 'qpw' }, box, el('div', { class: 'wbtns', style: 'justify-content:center' }, back, next, fin, el('button', { onclick: () => closeWin(id) }, '✖ Annuler'),
    el('button', { onclick: () => alertWin('Page 1 : critères de sélection (rien de coché dans une liste = pas de filtre ; Oui et Non cochés, ou aucun = les deux).\nPage 2 : choisissez le rapport QSL, imprimez (QSO sélectionnés à droite, ou tous), puis « Place QSL Env. ».\nPage 3 : « Fin » vide la sélection, « Conserver » la garde pour une prochaine impression.') }, '❓ Aide'))), { w: 760, h: 520, x: 200, y: 40 });
  if (kept) go('start');
}
// Options › Activer le réseau : avertissement de Swisslog (Oui / Non) avant d'activer
function netToggle() {
  if (prefs.network) return setPref('network', false);
  const id = 'netwarn'; if (wins.has(id)) return makeWin(id);
  makeWin(id, 'Avertissement', el('div', {}, el('div', { class: 'msg', style: 'white-space:pre-line' }, el('span', { style: 'font-size:28px;float:left;margin:0 12px 6px 0' }, '⚠️'),
    'Vous ne devriez pas activer cette option SAUF si vous souhaitez configurer la base de données Swisslog pour qu\u2019elle soit partagée au sein d\u2019un réseau. Cela nécessite une configuration spéciale qui est expliquée dans la documentation.\nVoulez-vous vraiment activer cette fonction ?'),
    el('div', { class: 'wbtns', style: 'justify-content:center' }, el('button', { class: 'primary', onclick: () => { setPref('network', true); closeWin(id); } }, 'Oui'), el('button', { onclick: () => closeWin(id) }, 'Non'))), { w: 640, x: 260, y: 140 });
}
// Options › Statistiques actives : « Veuillez marquer toutes les statistiques qui seront contrôlées lors de l'introduction d'un nouveau QSO »
async function winStatActive() {
  const id = 'statactive'; if (wins.has(id)) return makeWin(id);
  const rows = await api('/api/statdef?type=S').then((r) => r.rows || []).catch(() => []);
  const names = [...new Set(rows.map((r) => String(r.NAME || '').trim()).filter(Boolean))].sort((p, q) => p.localeCompare(q, 'fr', { numeric: true }));
  if (!names.length) return alertWin('Aucune statistique définie dans la base des statistiques (Statistiques › Définitions).');
  const off = new Set(CONFIG.statoff || []), cb = names.map((n) => [n, el('input', { type: 'checkbox', checked: !off.has(n) })]);
  const all = (v) => cb.forEach(([, c]) => (c.checked = v));
  makeWin(id, 'Statistiques actives', el('div', { class: 'saw' }, el('div', { class: 'sah' }, 'Veuillez marquer toutes les statistiques qui seront contrôlées lors de l’introduction d’un nouveau QSO. La désactivation des statistiques améliore les performances.'),
    el('div', { class: 'sal' }, ...cb.map(([n, c]) => el('label', { class: 'chk' }, c, ' ' + n))),
    el('div', { class: 'wbtns' }, el('button', { onclick: () => all(true) }, 'Tout activer'), el('button', { onclick: () => all(false) }, 'Tout désactiver'), el('span', { style: 'flex:1' }),
      el('button', { class: 'ok', onclick: async () => { const l = cb.filter(([, c]) => !c.checked).map(([n]) => n); try { await jpost('/api/config', { statoff: l }, 'PUT'); CONFIG.statoff = l; closeWin(id); } catch (e) { alertWin('Erreur : ' + e.message); } } }, '✔ OK'))),
    { w: 360, h: 560, x: 360, y: 30 });
}
function memberStats() {
  if (!memberDefs) memberDefs = Promise.all(['S', 'P'].map((t) => api('/api/statdef?type=' + t).then((r) => r.rows || []).catch(() => []))).then(([x, y]) => {
    const m = new Map(); for (const r of [...x, ...y]) { const mm = /^(?:C_)?SP(\d+)$/i.exec(String(r.FIELD || '').replace(/^.*\./, '')); if (mm && r.NAME && !m.has(String(r.NAME).trim())) m.set(String(r.NAME).trim(), 'c_sp' + mm[1]); }
    return [...m].sort((p, q) => p[0].localeCompare(q[0], 'fr', { numeric: true })); });
  // Options › Statistiques actives : les statistiques désactivées ne sont pas contrôlées dans l'Ajout de QSO
  return memberDefs.then((l) => l.filter(([n]) => !(CONFIG.statoff || []).includes(n)));
}
// liste des membres d'un club (table d'information INF_… de la statistique), comme « Table Information : INF_AGCW » de Swisslog :
// recherche (l'indicatif du QSO au départ), clic pour choisir, OK met le n° de membre dans la case de la statistique
let memberDefsSrv = null;
async function winInfLookup(stat, call, onPick) {
  if (!memberDefsSrv) memberDefsSrv = api('/api/memberstats').catch(() => []);
  const d = (await memberDefsSrv).find((x) => String(x.name).trim() === stat);
  if (!d) return alertWin(`La statistique ${stat} n’a pas de table d’information (liste des membres).`);
  if (!d.present) return alertWin(`La liste des membres ${d.table} n’est pas encore chargée : Outils › Mettre à jour information de diplômes (internet).`);
  const id = 'inflk'; if (wins.has(id)) closeWin(id, true);
  const find = el('input', { value: call || '', class: 'up', style: 'flex:1', 'aria-label': 'Cherche' }), head = el('thead'), body = el('tbody'), info = el('span', { class: 'hint' });
  let data = null, cur = -1, tm = null;
  const keyIx = () => (data ? data.columns.findIndex((c) => c.toUpperCase() === String(d.key || '').toUpperCase()) : -1);
  const val = (r) => { const k = keyIx(); return k >= 0 ? String(r[k + 1] ?? '').trim() : 'Y'; };
  const sel = (n) => { cur = n; [...body.children].forEach((tr, k) => tr.classList.toggle('sel', k === n)); };
  const ok = () => { if (!data || cur < 0) return alertWin('Choisissez d’abord une ligne.'); const v = val(data.rows[cur]) || 'Y'; if (onPick) onPick(v); closeWin(id); };
  const load = async (fallback) => {
    const q = find.value.trim(); data = await api(`/api/inftable/rows?name=${encodeURIComponent(d.table)}&limit=500&q=${encodeURIComponent(q)}`).catch((e) => { alertWin(e.message); return null; }); if (!data) return;
    if (!data.rows.length && fallback && q) { info.textContent = `${q} : pas dans la liste.`; const all = await api(`/api/inftable/rows?name=${encodeURIComponent(d.table)}&limit=500`).catch(() => null); if (all) data = all; }
    else info.textContent = `${data.total.toLocaleString('fr-BE')} ${q ? 'trouvé(s)' : 'membres'}${data.total > data.rows.length ? ` (${data.rows.length} affichés)` : ''}`;
    head.replaceChildren(el('tr', {}, el('th', { style: 'width:14px' }, ''), ...data.columns.map((c) => el('th', {}, c))));
    body.replaceChildren(...data.rows.map((r, n) => el('tr', { onclick: () => sel(n), ondblclick: () => { sel(n); ok(); } }, el('td', {}, ''), ...r.slice(1).map((v) => el('td', {}, v == null ? '' : String(v))))));
    const exact = call ? data.rows.findIndex((r) => r.slice(1).some((v) => String(v ?? '').toUpperCase().trim() === call)) : -1;
    sel(exact >= 0 ? exact : data.rows.length === 1 ? 0 : -1); if (cur >= 0) body.children[cur].scrollIntoView({ block: 'nearest' });
  };
  find.addEventListener('input', () => { clearTimeout(tm); tm = setTimeout(() => load(false), 300); });
  find.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (cur >= 0) ok(); else load(false); } });
  const copy = async () => { if (!data || cur < 0) return; const t = data.rows[cur].slice(1).map((v) => (v == null ? '' : v)).join('\t'); try { await navigator.clipboard.writeText(t); info.textContent = 'Ligne copiée.'; } catch (_) {} };
  makeWin(id, `Table Information : ${d.table}`, el('div', { class: 'qsw', style: 'gap:6px' },
    info, el('div', { class: 'qptw', style: 'flex:1;min-height:0' }, el('table', { class: 'mini-table inflk' }, head, body)),
    el('div', { class: 'olr' }, el('b', {}, 'Cherche :'), find, el('button', { onclick: copy }, '📋 Copie'), el('button', { class: 'ok', onclick: ok }, '✔ OK'))),
    { w: 560, h: 380, x: 120, y: 330 });
  await load(true); find.focus(); find.select();
}
// liste des références d'une statistique (POTA, SOTA, WCA, DME…) : en tapant (dès 2 caractères) la liste s'ouvre sous la case
// avec les références qui commencent par le texte tapé (ex. « BE- » → BE-0001…) ; ↓ ↑ puis Entrée, ou clic ; bouton ▾ : liste avec recherche
function refPicker(inp, name, dxOf) {
  let t = null;
  inp.addEventListener('input', (e) => { if (e.isTrusted === false) return; clearTimeout(t); const q = inp.value.trim();
    if (q.length < 2) { if (inp._pop) inp._pop.close(); return; }
    t = setTimeout(() => { if (inp._pop && inp._pop.follow) inp._pop.refresh(); else refPopup(inp, name, dxOf(), true); }, 250); });
  inp.addEventListener('keydown', (e) => { const P = inp._pop; if (!P || !P.follow) return;
    const stop = () => { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); }; // la fenêtre QSO ne doit pas recevoir ces touches (Entrée = Sauve)
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { stop(); P.move(e.key === 'ArrowDown' ? 1 : -1); }
    else if (e.key === 'Enter') { if (P.pick()) stop(); } else if (e.key === 'Escape') { stop(); P.close(); } }, true);
  inp.addEventListener('blur', () => setTimeout(() => { if (inp._pop && inp._pop.follow && !inp._pop.el.matches(':hover')) inp._pop.close(); }, 200));
}
function refPopup(inp, name, dx, follow = false) {
  document.querySelectorAll('.refpop').forEach((x) => x._close && x._close());
  const q = el('input', { placeholder: 'Rechercher (référence ou nom)…', 'aria-label': 'Rechercher une référence' }), list = el('div', { class: 'reflist' }), info = el('div', { class: 'hint' });
  const pop = el('div', { class: 'fpop refpop', onclick: (e) => e.stopPropagation(), onmousedown: (e) => { if (follow) e.preventDefault(); } }, el('div', { class: 'fpt' }, `Références ${name}`), follow ? '' : q, info, list,
    el('div', { class: 'wbtns' }, el('button', { onclick: () => { inp.value = ''; inp.dispatchEvent(new Event('input')); P.close(); } }, 'Vider'), el('span', { style: 'flex:1' }), el('button', { onclick: () => P.close() }, 'Fermer')));
  const r0 = inp.getBoundingClientRect(); pop.style.left = Math.max(8, Math.min(innerWidth - 420, r0.right - 400)) + 'px'; pop.style.top = Math.max(8, Math.min(innerHeight - 430, r0.bottom + 4)) + 'px';
  let items = [], cur = -1;
  const choose = (k) => { inp.value = k.toUpperCase(); P.close(); inp.focus(); };
  const hl = () => items.forEach((x, i) => { x.classList.toggle('kb', i === cur); if (i === cur) x.scrollIntoView({ block: 'nearest' }); });
  const off = (e) => { if (!pop.contains(e.target) && e.target !== inp) P.close(); };
  const P = { el: pop, follow,
    close: () => { pop.remove(); removeEventListener('click', off); if (inp._pop === P) inp._pop = null; },
    move: (d) => { if (!items.length) return; cur = (cur + d + items.length) % items.length; hl(); },
    pick: () => { if (cur < 0 || !items[cur]) return false; choose(items[cur].dataset.k); return true; },
    refresh: async () => { const text = (follow ? inp.value : q.value).trim(); info.textContent = 'Recherche…';
      try { const r = await api('/api/statrefs?' + new URLSearchParams({ name, q: text, dx: dx || '', limit: 300 })); if (!pop.isConnected) return;
        items = r.rows.map(([k, d]) => el('div', { class: 'refit' + (k.toUpperCase() === inp.value.trim().toUpperCase() ? ' on' : ''), 'data-k': k, title: d, onclick: () => choose(k) }, el('b', {}, k), d ? ' — ' + d : '')); cur = follow && items.length ? 0 : -1;
        list.replaceChildren(...items); hl();
        info.textContent = r.rows.length ? `${r.rows.length >= 300 ? '300 premières' : r.rows.length} référence(s)${text ? ` pour « ${text} »` : ''}${r.byDx ? ` du pays ${dx}` : ''} — ${follow ? '↓ ↑ puis Entrée, ou clic' : 'cliquez pour choisir'}` : (r.error ? 'Erreur : ' + r.error : text ? `Aucune référence pour « ${text} »` : 'Aucune référence (table d’information vide ? Outils › Mettre à jour information de diplômes)'); }
      catch (e) { info.textContent = 'Erreur : ' + e.message; } } };
  pop._close = P.close; inp._pop = P;
  document.body.append(pop); setTimeout(() => addEventListener('click', off), 0);
  let t = null; q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(P.refresh, 250); });
  q.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); P.move(e.key === 'ArrowDown' ? 1 : -1); } else if (e.key === 'Enter') { e.preventDefault(); P.pick(); } else if (e.key === 'Escape') P.close(); });
  if (!follow) { q.value = inp.value.trim(); q.focus(); q.select(); }
  P.refresh();
}
function qsoForm(mode, data = {}) {
  const f = {}, out = {};
  let extra = {}; try { extra = data.extra ? JSON.parse(data.extra) : {}; } catch (_) {}
  const inp = (k, a = {}) => (f[k] = el('input', { type: 'text', value: data[k] ?? '', 'aria-label': a['aria-label'] || k, ...a }));
  const xin = (k, a = {}) => (f['x:' + k] = el('input', { type: 'text', value: extra[k] ?? '', 'aria-label': a['aria-label'] || k, ...a }));
  const rgList = el('datalist', { id: 'rgl-' + mode }); // régions du pays DXCC (ZS1 = ZS Western Cape…), remplies par lookup()
  const sel = (k, opts, v, a = {}) => (f[k] = el('select', { 'aria-label': a['aria-label'] || k, ...a }, opts.map((o) => el('option', { value: o, selected: o === v }, o))));
  const ro = (k, a = {}) => (out[k] = el('input', { type: 'text', readonly: true, class: 'ro', 'aria-label': a['aria-label'] || k, ...a }));
  const L = (t, cls) => el('span', { class: 'lbl ' + (cls || '') }, t);
  const now = utcNow();
  const modeVal = data.mode || store.get('lastMode', 'FT8');
  const freqVal = data.freq ?? store.get('lastFreq', 7077);
  const rstList = el('datalist', { id: 'rstlist-' + mode }, RST_LIST.map((v) => el('option', { value: v })));
  // --- en-tête (même disposition que Swisslog)
  const head = el('div', { class: 'qhead' },
    L('Indicatif :', 'big'), inp('call', { class: 'callin', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Indicatif' }),
    L('RST_E:'), el('div', { class: 'pair' }, inp('rst_sent', { list: rstList.id, placeholder: rstDef(modeVal, 1), 'aria-label': 'RST envoyé' }), xin('stx', { class: 'nr', title: 'N° envoyé (contest)', 'aria-label': 'Numéro envoyé' })),
    L('RST_R:'), el('div', { class: 'pair' }, inp('rst_rcvd', { list: rstList.id, placeholder: rstDef(modeVal, 2), 'aria-label': 'RST reçu' }), xin('srx', { class: 'nr', title: 'N° reçu (contest)', 'aria-label': 'Numéro reçu' })),
    L('Opérateur:'), inp('name', { 'aria-label': 'Opérateur' }),
    L('No sequ.:'), inp('id', { value: data.id ?? '', disabled: true, placeholder: String((S.info.qsos ?? 0) + 1), 'aria-label': 'Numéro de séquence' }),
    L('QTH-Locator:'), inp('gridsquare', { class: 'up', 'aria-label': 'QTH-Locator' }),
    L('QTH:'), inp('qth', { 'aria-label': 'QTH' }),
    L('Début:'), inp('time_on', { class: 'time', value: (data.time_on || '').slice(0, 8), placeholder: 'hh:mm:ss', 'aria-label': 'Début (UTC)' }),
    L('Fin:'), inp('time_off', { class: 'time', value: (data.time_off || '').slice(0, 8), placeholder: 'hh:mm:ss', 'aria-label': 'Fin (UTC)' }),
    L('Mode:'), el('div', { class: 'pair' }, sel('mode', MODES.includes(modeVal) ? MODES : [modeVal, ...MODES], modeVal, { 'aria-label': 'Mode' }), L('Bande:'), sel('band', BANDS.map((b) => b[0]), data.band || bandOf(freqVal) || '40m', { 'aria-label': 'Bande' })),
    L('QRG:'), inp('freq', { value: fmtFreq(freqVal), inputmode: 'decimal', class: 'num', 'aria-label': 'QRG en kHz' }),
    L('Date:'), inp('qso_date', { class: 'time', value: fmtDate(data.qso_date || now.slice(0, 10)), placeholder: 'jj/mm/aaaa', 'aria-label': 'Date' }),
    rstList);
  const prop = el('div', { class: 'qprop' },
    L('Mode prop.:'), sel('prop_mode', ['', 'SAT', 'ES', 'TR', 'EME', 'MS', 'AUR', 'F2', 'RPT', 'INTERNET'], data.prop_mode ?? (mode === 'add' ? store.get('lastProp', '') : ''), { 'aria-label': 'Mode de propagation' }),
    L('Nom satel.:'), sel('sat_name', ['', 'QO-100', 'AO-91', 'SO-50', 'RS-44', 'ISS', 'IO-117'], data.sat_name ?? (mode === 'add' ? store.get('lastSat', '') : ''), { 'aria-label': 'Nom du satellite' }));
  f.mode.addEventListener('change', () => { f.rst_sent.placeholder = rstDef(f.mode.value, 1); f.rst_rcvd.placeholder = rstDef(f.mode.value, 2); });
  f.freq.addEventListener('change', () => { const k = parseFloat(f.freq.value.replace(/\s/g, '').replace(',', '.')), b = bandOf(k); if (b) f.band.value = b;
    if (k >= 2400000) { f.prop_mode.value = 'SAT'; f.sat_name.value = 'QO-100'; }
    if (AO().modeFromQrg && CONFIG && Array.isArray(CONFIG.bandplan)) { const r = CONFIG.bandplan.find((x) => k >= +x[1] && k <= +x[2] && x[3]); if (r && MODES.includes(r[3])) { f.mode.value = r[3]; f.mode.dispatchEvent(new Event('change')); } } }); // QO-100 : SAT / QO-100 comme pour les QSO existants
  // --- onglet QTH
  const qthList = el('datalist', { id: 'qthn-' + mode }); let qths = [], lastPrev = [], qthAuto = false;
  const clock = el('div', { class: 'clock', title: 'Heure GMT (UTC)' }, '--:--:-- GMT');
  const inc = (f['x:app_on6dplog_incomplete'] = el('input', { type: 'checkbox', checked: extra.app_on6dplog_incomplete === 'Y', 'aria-label': 'Incomplet' }));
  const qthL = el('div', { class: 'qthgrid2' },
    L('Nom QTH:'), el('span', { class: 'qthnw' }, (f['x:qth_name'] = el('input', { 'aria-label': 'Nom QTH', list: 'qthn-' + mode, value: extra.qth_name || '', placeholder: 'HomeQTH', title: 'Nom du QTH de la station (HomeQTH, portable…) : choisir dans la liste ou taper un nouveau nom' })), qthList), el('span'), clock,
    L('Pays:'), inp('country', { 'aria-label': 'Pays' }), L('Continent:'), sel('cont', ['', 'EU', 'NA', 'SA', 'AF', 'AS', 'OC', 'AN'], data.cont || '', { 'aria-label': 'Continent' }),
    L('Longitude:'), ro('lon', { 'aria-label': 'Longitude' }), L('Latitude:'), ro('lat', { 'aria-label': 'Latitude' }),
    L('Distance:'), el('div', { class: 'pair' }, ro('km', { 'aria-label': 'Distance' }), L('L.P'), ro('kmLp', { 'aria-label': 'Distance long path' })),
    L('Azimut:'), el('div', { class: 'pair' }, ro('az', { 'aria-label': 'Azimut' }), L('L.P'), ro('azLp', { 'aria-label': 'Azimut long path' })),
    L('Dif. Heure:'), ro('utc', { 'aria-label': 'Différence horaire' }), L('DXCC:'), ro('dxcc', { 'aria-label': 'Préfixe DXCC' }),
    L('Région:'), el('span', { class: 'rgw' }, xin('state', { 'aria-label': 'Région', list: 'rgl-' + mode, title: 'Région du pays DXCC : tapez ou choisissez dans la liste (table des pays de Swisslog)' }), rgList), L('S/Région:'), xin('cnty', { 'aria-label': 'Sous-région' }),
    L('IOTA:'), inp('iota', { class: 'up', 'aria-label': 'IOTA' }), L('WWFF:'), inp('wwff', { class: 'up', 'aria-label': 'WWFF' }),
    L('ITU:'), el('div', { class: 'pair' }, inp('ituz', { class: 'num', 'aria-label': 'Zone ITU' }), L('WAZ:'), inp('cqz', { class: 'num', 'aria-label': 'Zone WAZ' })),
    L('WAE:'), el('div', { class: 'pair' }, ro('wae', { 'aria-label': 'WAE' }), L('WPX:'), ro('wpx', { 'aria-label': 'WPX' }), L('Incomplet'), inc),
    L('QSL-Manager:'), inp('qsl_via', { class: 'up', 'aria-label': 'QSL-Manager' }));
  // statistiques de références selon le pays du QSO (comme Swisslog) : liste donnée par la base des statistiques (champs P_DIPL_n), sinon liste fixe
  const statBody = el('tbody'), OLDK = Object.fromEntries(STAT_REFS); let statKeys = [], statDx;
  const drawStats = async (call) => {
    let r = null; try { r = await api('/api/qsostats?' + new URLSearchParams({ call: call || '', date: toIsoDate(f.qso_date.value || '') || '' })); } catch (_) {}
    if (r && statDx !== undefined && r.dx === statDx) return; statDx = r ? r.dx : null;
    let defs = r && r.stats.length ? r.stats.filter((d) => !(CONFIG.statoff || []).includes(d.name)) : STAT_REFS.map(([name, key]) => ({ name, key }));
    // on garde aussi les statistiques déjà remplies pour ce QSO
    for (const k of statKeys) if (!defs.some((d) => d.key === k)) { const i = f['x:' + k]; if (i && i.value.trim()) { const lab = i.getAttribute('aria-label'); defs.push({ name: lab, key: k }); } else delete f['x:' + k]; }
    defs.sort((x, y) => x.name.localeCompare(y.name, 'fr', { numeric: true })); statKeys = defs.map((d) => d.key);
    statBody.replaceChildren(...defs.map((d) => { let i = f['x:' + d.key]; if (!i) { i = xin(d.key, { 'aria-label': d.name, class: 'cell up' }); const o = OLDK[d.name]; if (!i.value && o && o !== d.key && extra[o]) i.value = extra[o]; }
      if (d.refs && !i._refs) { i._refs = true; refPicker(i, d.name, () => out.dxcc.value); }
      return el('tr', {}, el('td', {}, d.name + ':'), el('td', { class: 'refcell' }, i, d.refs ? el('button', { class: 'refbtn', type: 'button', title: `Liste des références ${d.name}`, 'aria-label': `Liste des références ${d.name}`, onclick: (e) => { e.stopPropagation(); refPopup(i, d.name, out.dxcc.value); } }, '▾') : '')); }));
  };
  drawStats(data.call || '');
  const qthPane = el('div', { class: 'qthpane' }, qthL, el('div', { class: 'statbox' },
    el('div', { class: 'statscroll' }, el('table', { class: 'mini-table stat' }, el('thead', {}, el('tr', {}, el('th', {}, 'Statistique'), el('th', {}, 'Valeur'))), statBody)),
    el('button', { onclick: () => statKeys.forEach((k) => { if (f['x:' + k]) f['x:' + k].value = ''; }) }, 'Efface')));
  // --- autres onglets
  // --- onglet Mon QTH (comme Swisslog) : QTH courant de votre station — Abréviation QTH, Indicatif, Nom opérateur, Indicatif de l'opérateur, QTH, Locator, Longitude, Latitude, Diff. heure UTC, Station LOTW, eQSL Nick
  const myDefs = () => { const l = (CONFIG && Array.isArray(CONFIG.myqths) ? CONFIG.myqths : []).slice(); if (!l.length) l.push({ abbr: `${S.info.myCall || 'ON6DP'} Home`, call: S.info.myCall || 'ON6DP', grid: S.info.myGrid || '', utc: '1' }); return l; };
  const MQ = { abbr: el('input', { 'aria-label': 'Abréviation QTH' }), opname: el('input', { 'aria-label': 'Nom opérateur' }), qth: el('input', { 'aria-label': 'QTH (mon QTH)' }), lon: el('input', { 'aria-label': 'Longitude (mon QTH)' }),
    lat: el('input', { 'aria-label': 'Latitude (mon QTH)' }), utc: el('input', { 'aria-label': 'Diff. heure UTC', style: 'width:60px' }), lotw: el('input', { 'aria-label': 'Station LOTW' }), eqsl: el('input', { 'aria-label': 'eQSL Nick' }) };
  inp('station_callsign', { class: 'up', value: data.station_callsign || S.info.myCall || 'ON6DP', 'aria-label': 'Indicatif de la station' });
  inp('my_grid', { class: 'up', value: data.my_grid || S.info.myGrid || '', 'aria-label': 'QTH-Locator (mon QTH)' });
  xin('operator', { class: 'up', 'aria-label': 'Indicatif de l’opérateur' }); xin('my_qth', { type: 'hidden' });
  const mySel = el('select', { 'aria-label': 'QTH courant' }), mySt = el('span', { class: 'hint' });
  const fillLL = () => { const ll = loc2ll(f.my_grid.value); if (ll) { MQ.lon.value = ll.lon.toFixed(3); MQ.lat.value = ll.lat.toFixed(3); } };
  f.my_grid.addEventListener('change', fillLL);
  const showDef = (d, apply) => { MQ.abbr.value = d.abbr || ''; for (const k of ['opname', 'qth', 'lon', 'lat', 'utc', 'lotw', 'eqsl']) MQ[k].value = d[k] || '';
    if (apply) { f.station_callsign.value = d.call || f.station_callsign.value; f.my_grid.value = d.grid || f.my_grid.value; f['x:operator'].value = d.opcall || ''; }
    f['x:my_qth'].value = d.abbr || ''; if (!MQ.lon.value) fillLL(); };
  const drawSel = (cur) => mySel.replaceChildren(...myDefs().map((d) => el('option', { value: d.abbr, selected: d.abbr === cur }, d.abbr)));
  const curDef = () => myDefs().find((d) => d.abbr === mySel.value) || myDefs()[0];
  { const ds = myDefs(), want = mode === 'add' ? CONFIG && CONFIG.myqth : extra.my_qth;
    const d = ds.find((x) => x.abbr === want) || (mode === 'edit' ? ds.find((x) => x.call === data.station_callsign && x.grid === data.my_grid) : null) || ds[0];
    drawSel(d.abbr); showDef(d, mode === 'add'); }
  mySel.addEventListener('change', async () => { showDef(curDef(), true); if (mode === 'add') try { await jpost('/api/config', { myqth: mySel.value }, 'PUT'); CONFIG.myqth = mySel.value; } catch (_) {} });
  const saveDef = async (asNew) => {
    const abbr = MQ.abbr.value.trim(); if (!abbr) { mySt.textContent = 'Abréviation QTH obligatoire.'; return; }
    const d = { abbr, call: f.station_callsign.value.trim().toUpperCase(), opname: MQ.opname.value, opcall: f['x:operator'].value.trim().toUpperCase(), qth: MQ.qth.value, grid: f.my_grid.value.trim().toUpperCase(),
      lon: MQ.lon.value, lat: MQ.lat.value, utc: MQ.utc.value, lotw: MQ.lotw.value, eqsl: MQ.eqsl.value };
    const l = myDefs().filter((x) => x.abbr !== (asNew ? abbr : mySel.value) && x.abbr !== abbr); l.push(d); l.sort((x, y) => x.abbr.localeCompare(y.abbr));
    try { await jpost('/api/config', { myqths: l, myqth: abbr }, 'PUT'); CONFIG.myqths = l; CONFIG.myqth = abbr; drawSel(abbr); f['x:my_qth'].value = abbr; mySt.textContent = `QTH « ${abbr} » enregistré.`; } catch (e) { mySt.textContent = 'Erreur : ' + e.message; } };
  const delDef = async () => { const l = myDefs().filter((x) => x.abbr !== mySel.value); if (!l.length) return; try { await jpost('/api/config', { myqths: l, myqth: l[0].abbr }, 'PUT'); CONFIG.myqths = l; CONFIG.myqth = l[0].abbr; drawSel(l[0].abbr); showDef(l[0], true); } catch (e) { mySt.textContent = e.message; } };
  const LQ = (t, e) => el('label', { class: 'agl' }, el('span', {}, t), e);
  const myStation = el('div', { class: 'myqth' }, el('div', { class: 'myqh' }, el('span', {}, 'QTH courant ='), mySel,
      el('button', { onclick: () => { MQ.abbr.value = ''; MQ.abbr.focus(); mySt.textContent = 'Nouveau QTH : remplissez puis « Enregistre ce QTH ».'; } }, '➕ Nouveau'), el('button', { onclick: () => saveDef(false) }, '💾 Enregistre ce QTH'), el('button', { onclick: delDef }, '➖ Supprime')),
    el('div', { class: 'myqg' }, LQ('Abréviation QTH :', MQ.abbr), LQ('Indicatif :', f.station_callsign), LQ('Nom opérateur :', MQ.opname), LQ('Indicatif de l’opérateur:', f['x:operator']),
      el('label', { class: 'agl wide' }, el('span', {}, 'QTH:'), MQ.qth), LQ('QTH-Locator:', f.my_grid), el('div', { class: 'cbrow' }, LQ('Longitude:', MQ.lon), LQ('Latitude:', MQ.lat)), LQ('Diff. heure UTC:', MQ.utc),
      LQ('Station LOTW:', MQ.lotw), LQ('eQSL Nick:', MQ.eqsl)), mySt);
  const prevBox = el('div', {}, el('div', { class: 'msg' }, 'Tapez un indicatif pour voir les QSO précédents.'));
  // --- onglet QSL-Info (comme Swisslog) : Carte QSL / LOTW / eQSL avec cases Envoyée / Reçue et leurs dates, Information QSL pour l'indicatif
  const iso8 = (d) => (/^\d{8}$/.test(d || '') ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : /^\d{4}-\d{2}-\d{2}/.test(d || '') ? d.slice(0, 10) : '');
  const qslResets = [];
  const flagDate = (k, dk, label) => {
    f[k] = el('input', { type: 'hidden', value: data[k] || 'N' }); f['x:' + dk] = el('input', { type: 'hidden', value: extra[dk] || '' });
    // date d'office = date du QSO (case cochée sans date, ou case que l'on coche)
    const qd = () => (toIsoDate(f.qso_date.value) || '').slice(0, 10) || utcNow().slice(0, 10);
    const cb = el('input', { type: 'checkbox', checked: data[k] === 'Y', 'aria-label': label }), di = el('input', { type: 'date', class: 'qsld', value: iso8(extra[dk]), 'aria-label': 'Date ' + label });
    if (data[k] === 'Y' && !di.value && data.qso_date) { di.value = String(data.qso_date).slice(0, 10); f['x:' + dk].value = di.value.replace(/-/g, ''); }
    cb.addEventListener('change', () => { f[k].value = cb.checked ? 'Y' : 'N'; if (cb.checked && !di.value) di.value = qd(); if (!cb.checked) di.value = ''; f['x:' + dk].value = di.value.replace(/-/g, ''); });
    di.addEventListener('change', () => { f['x:' + dk].value = di.value.replace(/-/g, ''); if (di.value && !cb.checked) { cb.checked = true; f[k].value = 'Y'; } });
    qslResets.push(() => { cb.checked = false; di.value = ''; f[k].value = 'N'; f['x:' + dk].value = ''; });
    return el('span', { class: 'qslfd' }, cb, di);
  };
  const xq = (k, attrs = {}) => (f['x:' + k] = el('input', { value: extra[k] || '', ...attrs }));
  const qsl1 = el('fieldset', { class: 'qslfs' }, el('legend', {}, 'Carte QSL'),
    el('div', { class: 'qslr' }, L('Action QSL:'), xq('app_swisslog_qsl_action', { list: 'qslact-' + mode, 'aria-label': 'Action QSL' }), el('datalist', { id: 'qslact-' + mode }, ...qslActions().map((v) => el('option', { value: v }))),
      L('No de carte'), xq('qsl_card_no', { 'aria-label': 'No de carte', class: 'qslno' })),
    el('div', { class: 'qslr' }, L('Envoyée'), flagDate('qsl_sent', 'qslsdate', 'QSL envoyée'), L('Reçue'), flagDate('qsl_rcvd', 'qslrdate', 'QSL reçue')));
  f.lotw_status = el('input', { value: data.lotw_status || '', list: 'lotwst-' + mode, 'aria-label': 'Statut LOTW' });
  const qsl2 = el('fieldset', { class: 'qslfs' }, el('legend', {}, 'LOTW'),
    el('div', { class: 'qslr' }, L('Statut:'), f.lotw_status, el('datalist', { id: 'lotwst-' + mode }, ...['Accepted', 'Rejected', 'Modified', 'Duplicate', 'Pending'].map((v) => el('option', { value: v }))),
      L('Crédits:'), xq('lotw_credits', { 'aria-label': 'Crédits LOTW' })),
    el('div', { class: 'qslr' }, L('Envoyée'), flagDate('lotw_sent', 'lotw_qslsdate', 'LOTW envoyé'), L('Reçue'), flagDate('lotw_rcvd', 'lotw_qslrdate', 'LOTW reçu')));
  f.eqsl_status = el('input', { value: data.eqsl_status || '', list: 'eqslst-' + mode, 'aria-label': 'Statut eQSL' });
  const qsl3 = el('fieldset', { class: 'qslfs' }, el('legend', {}, 'eQSL'),
    el('div', { class: 'qslr' }, L('Statut:'), f.eqsl_status, el('datalist', { id: 'eqslst-' + mode }, ...['Confirmed', 'Uploaded', 'Rejected', 'Pending'].map((v) => el('option', { value: v }))),
      el('a', { class: 'eqslbtn', href: 'https://www.eqsl.cc/qslcard/Index.cfm', target: '_blank', rel: 'noopener', title: 'Ouvrir eQSL.cc' }, 'eQSL')),
    el('div', { class: 'qslr' }, L('Envoyée'), flagDate('eqsl_sent', 'eqsl_qslsdate', 'eQSL envoyée'), L('Reçue'), flagDate('eqsl_rcvd', 'eqsl_qslrdate', 'eQSL reçue')));
  const qslInfoBox = el('div', { class: 'qslinfo' }), qslInfoT = el('div', { class: 'qslit' }, 'Information QSL');
  const mgrIn = el('input', { 'aria-label': 'QSL-Manager (onglet QSL-Info)' }), mgrSt = el('span', { class: 'hint' });
  mgrIn.addEventListener('input', () => { f.qsl_via.value = mgrIn.value; });
  const mgrFind = async () => { const c = f.call.value.trim().toUpperCase(); if (!c) return; mgrSt.textContent = '…';
    try { const r = await api('/api/qslmgr?call=' + encodeURIComponent(c)); const m = r.results.find((x) => x.manager); if (m) { mgrIn.value = f.qsl_via.value = m.manager; mgrSt.textContent = m.source; } else mgrSt.textContent = 'pas trouvé'; } catch (e) { mgrSt.textContent = e.message; } };
  const drawQslInfo = (info) => {
    const c = f.call.value.trim().toUpperCase(); qslInfoT.textContent = 'Information QSL' + (c ? ' pour ' + c : '');
    if (!info || !info.length) { qslInfoBox.replaceChildren(el('div', { class: 'hint', style: 'padding:6px' }, c ? TR_('Aucun QSO précédent.') : '')); return; }
    const bands = [...new Set(info.map((x) => x.band))].sort((x, y) => (CONFIG.bands.findIndex((b) => b[0] === x) - CONFIG.bands.findIndex((b) => b[0] === y))), modes = [...new Set(info.map((x) => x.mode))].sort();
    qslInfoBox.replaceChildren(el('table', { class: 'qslitab' }, el('tr', {}, el('th'), ...modes.map((m) => el('th', {}, m))),
      ...bands.map((b) => el('tr', {}, el('th', {}, b), ...modes.map((m) => { const x = info.find((y) => y.band === b && y.mode === m); if (!x) return el('td');
        // S = QSL envoyée ; reçue : C = carte QSL, L = LoTW, E = eQSL (ex. S/C, S/L, S/E, S/LE)
        const rc = (x.r ? 'C' : '') + (x.l ? 'L' : '') + (x.e ? 'E' : ''), t = [x.s ? 'S' : '', rc].filter(Boolean).join('/') || 'W';
        const how = [x.r && 'carte QSL', x.l && 'LoTW', x.e && 'eQSL'].filter(Boolean).join(' + ');
        return el('td', { class: 'qi-' + (rc ? 'c' : x.s ? 's' : 'w'), title: `${b} ${m} : ${x.s ? 'QSL envoyée' : 'QSL non envoyée'}, ${how ? 'reçue par ' + how : 'pas confirmé'}` }, t); })))));
  };
  const qslPane = el('div', { class: 'qslpane' }, el('div', { class: 'qslleft' }, qsl1, qsl2, qsl3),
    el('div', { class: 'qslright' }, qslInfoT, qslInfoBox, el('div', { class: 'qslr qslmgr' }, L('QSL-Manager'), mgrIn, el('button', { title: 'Rechercher le QSL-Manager', 'aria-label': 'Rechercher le QSL-Manager', onclick: mgrFind }, '🔍'), mgrSt)));
  const comPane = el('div', {}, el('label', { class: 'lblblock' }, 'Commentaires', (f.comment = el('textarea', { rows: 6, 'aria-label': 'Commentaires' }, data.comment || ''))));
  const myPane = el('div', {}, myStation);
  // --- onglet Callbook (comme Swisslog) : fiche QRZ.com de l'indicatif, boutons Copie / Copie tout / Arrêt
  const CB = {}; const cbi = (k, l, a2 = {}) => (CB[k] = el('input', { readOnly: true, 'aria-label': l, ...a2 }));
  CB.addr = el('textarea', { readOnly: true, rows: 2, 'aria-label': 'Nom / QTH' });
  let cbData = null, cbFor = '', cbStop = store.get('cbStop', false);
  const cbMsg = el('span', { class: 'cbmsg' }, cbStop ? 'Recherche automatique arrêtée' : '');
  const cbClear = () => { for (const e of Object.values(CB)) e.value = ''; CB.lon.value = CB.lat.value = CB.tz.value = '0'; };
  const cbShow = (d) => { cbClear(); if (!d) return;
    const name = [d.first, d.middle, d.last].filter(Boolean).join(' '); CB.addr.value = [name, d.addr1, d.qth].filter(Boolean).join(', ');
    Object.assign(CB.state, { value: d.state || '' }); CB.zip.value = d.zip || ''; CB.iota.value = d.iota || ''; CB.county.value = d.county || ''; CB.lon.value = d.lon ?? 0; CB.lat.value = d.lat ?? 0;
    CB.grid.value = d.grid || ''; CB.tz.value = d.utc ?? 0; CB.country.value = d.country || ''; CB.land.value = d.land || ''; CB.born.value = d.born || ''; CB.area.value = d.areacode || ''; CB.lclass.value = d.lclass || '';
    CB.exp.value = d.expdate || ''; CB.email.value = d.email || ''; CB.url.value = d.url || ''; CB.qsl.value = d.qslmgr || ''; };
  async function cbLookup(force) {
    const c = f.call.value.trim().toUpperCase(); if (c.length < 3) { cbFor = ''; cbData = null; cbShow(null); cbMsg.textContent = ''; return; }
    if ((cbStop && !force) || (c === cbFor && !force)) return;
    cbFor = c; cbMsg.textContent = 'Recherche dans QRZ…';
    try { const r = await api('/api/callbook/lookup?call=' + encodeURIComponent(c)); if (cbFor !== c) return; cbData = r.found ? r : null; cbShow(cbData); cbMsg.textContent = r.found ? 'Indicatif trouvé dans QRZ' : 'Indicatif: N’existe pas'; }
    catch (e) { if (cbFor === c) { cbData = null; cbShow(null); cbMsg.textContent = /configur|identifiant|username|password/i.test(e.message) ? 'QRZ.com non configuré : Options › Callbook / Paramètres QRZ.com' : e.message; cbFor = ''; } }
  }
  // Copie : remplit seulement les champs vides du QSO ; Copie tout : remplace ; cp = champs choisis dans Options › Callbook (Instruction de copie des champs)
  const cbCopy = (all, cp) => { const d = cbData; if (!d) return; const on = (k) => !cp || cp[k] !== false; const put = (fe, v) => { if (fe && v !== undefined && v !== null && String(v) !== '' && (all || !fe.value)) fe.value = String(v); };
    if (on('first')) put(f.name, d.nick || d.first); if (on('qth')) put(f.qth, d.qth); if (on('geo')) put(f.gridsquare, d.grid); if (on('iota')) put(f.iota, d.iota); put(f.cqz, d.cqz); put(f.ituz, d.ituz); if (on('state')) put(f['x:state'], d.state); if (on('county')) put(f['x:cnty'], d.county);
    if (on('qslmgr') && d.qslmgr && d.qslmgr.length <= 15 && /^[A-Z0-9/]+$/i.test(d.qslmgr)) put(f.qsl_via, d.qslmgr.toUpperCase());
    if (f.gridsquare.value) lookup(); cbMsg.textContent = all ? 'Toutes les données QRZ copiées dans le QSO' : 'Données QRZ copiées dans les champs vides du QSO'; };
  const bStop = el('button', { class: cbStop ? 'on' : '', onclick: () => { cbStop = !cbStop; store.set('cbStop', cbStop); bStop.classList.toggle('on', cbStop); bStop.textContent = cbStop ? '▶ Reprise' : '⏺ Arrêt'; cbMsg.textContent = cbStop ? 'Recherche automatique arrêtée' : ''; if (!cbStop) cbLookup(true); } }, cbStop ? '▶ Reprise' : '⏺ Arrêt');
  const LC = (t, e, cls) => el('label', { class: 'agl ' + (cls || '') }, el('span', {}, t), e);
  const cbPane = el('div', { class: 'cbpane2' },
    el('div', { class: 'cbbar' }, el('button', { onclick: () => cbCopy(false) }, '📋 Copie'), el('button', { onclick: () => cbCopy(true) }, '📋 Copie tout'), bStop, cbMsg,
      el('button', { class: 'qrzb', title: 'Ouvrir la fiche sur QRZ.com', onclick: () => callbook('qrz') }, 'QRZ'), el('button', { title: 'HamQTH', onclick: () => callbook('hamqth') }, 'HamQTH')),
    el('div', { class: 'cbg' }, LC('Nom / QTH:', CB.addr, 'wide'), LC('Etat :', cbi('state', 'Etat')), LC('CP:', cbi('zip', 'CP')), LC('IOTA:', cbi('iota', 'IOTA (QRZ)')), LC('Comté :', cbi('county', 'Comté')),
      LC('Longitude:', cbi('lon', 'Longitude (QRZ)')), LC('Latitude:', cbi('lat', 'Latitude (QRZ)')), LC('QTH-Locator:', cbi('grid', 'QTH-Locator (QRZ)')), LC('Fuseau horaire:', cbi('tz', 'Fuseau horaire')),
      LC('Pays DXCC:', cbi('country', 'Pays DXCC'), 'w2'), LC('Pays Postal:', cbi('land', 'Pays Postal'), 'w2'), LC('Date naissance :', cbi('born', 'Date naissance')), LC('Area-Code:', cbi('area', 'Area-Code')),
      LC('Classe Licence:', cbi('lclass', 'Classe Licence')), LC('Date expir. :', cbi('exp', 'Date expiration')), LC('e-mail:', cbi('email', 'e-mail'), 'w2'), LC('URL:', cbi('url', 'URL'), 'w2'), LC('QSL Info:', cbi('qsl', 'QSL Info'), 'wide')));
  cbClear();
  // Copie automatique (nouveaux QSO) : après l'indicatif, la fiche Internet remplit les champs vides choisis
  if (mode === 'add') f.call.addEventListener('change', async () => { const o = await cbOpts(); if (!o.copy || !o.copy.auto || !o.hasPassword || !o.internet || cbStop) return; await cbLookup(false); if (cbData) cbCopy(false, o.copy); });
  const newBox = el('div', {});
  const drawNew = async () => {
    const today = utcNow().slice(0, 10);
    const r = await api('/api/qso?' + new URLSearchParams({ from: today, to: today, limit: 500, sort: 'id', dir: 'desc' }));
    newBox.replaceChildren(el('div', { class: 'newbar' }, el('span', {}, `Nbre d'enregistrements: ${r.total}`), el('strong', {}, `QSO's du ${fmtDate(today)}`)),
      el('table', { class: 'mini-table prevtab' }, el('tr', {}, ['Indicatif', 'Opérateur', 'QTH', 'Heure', 'Bande', 'Mode'].map((h) => el('th', {}, h))),
        r.rows.map((q) => el('tr', { class: 'clk', ondblclick: () => winEdit(q.id), title: 'Double-clic : édition' }, el('td', { class: 'call' }, q.call), el('td', {}, q.name || ''), el('td', {}, q.qth || ''),
          el('td', {}, (q.time_on || '').slice(0, 5)), el('td', {}, q.band || ''), el('td', {}, q.mode || '')))));
  };
  // --- onglet Station (comme Swisslog) : fiche Callbook de la station contactée + statistiques de membres (AGCW, CWOPS, FISTS…)
  const SF = { call: el('input', { readOnly: true, 'aria-label': 'Indicatif (Station)', class: 'up' }), mgr: el('input', { class: 'up', 'aria-label': 'QSL-Manager (Station)' }),
    operator: el('input', { 'aria-label': 'Nom (Station)' }), homeqth: el('input', { list: 'qthn-' + mode, 'aria-label': 'Home-QTH' }), homedxcc: el('input', { class: 'up', 'aria-label': 'Home-DXCC', style: 'width:80px' }),
    comment: el('textarea', { rows: 5, 'aria-label': 'Commentaires (Station)' }), name: el('input', { 'aria-label': 'Nom / Prénom' }), street: el('input', { 'aria-label': 'Rue' }), zip: el('input', { 'aria-label': 'Code', style: 'width:90px' }),
    city: el('input', { 'aria-label': 'Ville' }), region: el('input', { 'aria-label': 'Région (adresse)' }), country: el('input', { 'aria-label': 'Pays (adresse)' }) };
  let cbRow = null, cbX = {}, cbDirty = false, cbCall = '';
  const memHint = el('div', { class: 'hint', style: 'font-size:11px;padding:2px 4px' });
  const spIn = new Map(), spBody = el('tbody'), badges = el('div', { class: 'stbadges' }), cbSt = el('span', { class: 'hint' });
  for (const [k, e] of Object.entries(SF)) e.addEventListener('input', () => { cbDirty = true; if (k === 'mgr') f.qsl_via.value = e.value; });
  memberStats().then((defs) => spBody.replaceChildren(...defs.filter(([lab]) => AO().members[lab] !== false).map(([lab, key]) => { const i = el('input', { class: 'cell up', 'aria-label': lab }); i.addEventListener('input', () => { cbDirty = true; drawBadges(); }); spIn.set(key, i);
    const pick = () => winInfLookup(lab, cbCall || f.call.value.trim().toUpperCase(), (v) => { i.value = v; cbDirty = true; drawBadges(); });
    i.addEventListener('dblclick', pick);
    return el('tr', {}, el('td', { class: 'stlab', title: 'Clic : liste des membres (table d’information)', onclick: pick }, lab + ':'), el('td', {}, i)); }))).then(() => fillStation());
  let lists = {};
  const drawBadges = () => { const member = [...spIn.values()].some((i) => i.value.trim());
    badges.replaceChildren(...[member && ['MEMBERSHIP', 'b-mem', 'Membre d’au moins un club (statistiques de membres)'], lists.lotw && AO().members['Logbook of The World (LoTW)'] !== false && ['LoTW', 'b-lotw', 'Utilisateur LoTW'], lists.eqsl && AO().members.eQSL !== false && ['eQSL AG', 'b-eqsl', 'Membre eQSL Authenticity Guaranteed']].filter(Boolean).map(([t, c, tt]) => el('span', { class: 'stbadge ' + c, title: tt }, t))); };
  function fillStation() {
    const r = cbRow || {}; SF.call.value = cbCall; SF.mgr.value = f.qsl_via.value || cbX.qslvia || ''; SF.operator.value = r.operator || r.name || f.name.value || ''; SF.homeqth.value = cbX.homeqth || ''; SF.homedxcc.value = cbX.homedxcc || '';
    SF.comment.value = cbX.comment || ''; for (const k of ['name', 'street', 'zip', 'city', 'region', 'country']) SF[k].value = r[k] || '';
    for (const [k, i] of spIn) i.value = cbX[k] || ''; cbDirty = false; drawBadges();
  }
  async function loadStation(call) {
    cbCall = call; cbRow = null; cbX = {}; lists = {};
    if (call.length >= 3) try { const r = await api('/api/cbtable/' + encodeURIComponent(call)); if (r.call !== cbCall) return; cbRow = r.row; lists = r; try { cbX = cbRow && cbRow.extra ? JSON.parse(cbRow.extra) : {}; } catch (_) { cbX = {}; } } catch (_) {}
    // numéros de membre : fiche Callbook, sinon tables d'information des statistiques (INF_AGCW, INF_EPC…)
    memHint.textContent = '';
    if (call.length >= 3) try { const m = await api('/api/members?diag=1&call=' + encodeURIComponent(call)); if (call !== cbCall) return; for (const [k, v] of Object.entries(m.values || {})) if (!cbX[k]) cbX[k] = v;
      const n = Object.keys(m.values || {}).length;
      memHint.textContent = m.empty && m.empty.length ? `Listes de membres vides : ${m.empty.join(', ')} — Outils › Mettre à jour information de diplômes (internet) › Mise à jour COMPLÈTE.` : n ? '' : `${call} n’est membre d’aucun de ces clubs (d’après les listes chargées).`; } catch (_) {}
    fillStation();
  }
  async function saveStation(call) {
    if (!cbDirty || !call || call !== cbCall) return;
    const b = { qslmgr: !!(cbRow && cbRow.qslmgr), operator: SF.operator.value, name: SF.name.value, street: SF.street.value, zip: SF.zip.value, city: SF.city.value, region: SF.region.value, country: SF.country.value,
      qslvia: SF.mgr.value, homeqth: SF.homeqth.value, homedxcc: SF.homedxcc.value, comment: SF.comment.value, sp: Object.fromEntries([...spIn].map(([k, i]) => [k, i.value])) };
    try { await jpost('/api/cbtable/' + encodeURIComponent(call), b, 'PUT'); cbDirty = false; } catch (e) { alertWin('Fiche Callbook non enregistrée : ' + e.message); }
  }
  const fetchAddr = async () => { cbSt.textContent = 'Recherche QRZ.com…'; try { const q = await api('/api/callbook/lookup?call=' + encodeURIComponent(cbCall)); if (!q || !q.call) { cbSt.textContent = 'Pas trouvé dans QRZ.'; return; }
    SF.name.value = [q.first, q.middle, q.last].filter(Boolean).join(' '); SF.street.value = q.addr1 || ''; SF.zip.value = q.zip || ''; SF.city.value = q.qth || ''; SF.region.value = q.state || ''; SF.country.value = q.country || ''; cbDirty = true; cbSt.textContent = 'Adresse reprise de QRZ.com.'; } catch (e) { cbSt.textContent = 'Erreur : ' + e.message; } };
  const LL = (t, e) => el('label', { class: 'agl' }, el('span', {}, t), e);
  const stC = el('div', { class: 'stsub', hidden: true }, SF.comment), stA = el('div', { class: 'stsub' }, el('div', { class: 'cbrow' }, LL('Nom / Prénom', SF.name), el('button', { onclick: fetchAddr }, 'Récupère adresse')), LL('Rue', SF.street),
    el('div', { class: 'cbrow' }, LL('Code', SF.zip), LL('Ville', SF.city)), el('div', { class: 'cbrow' }, LL('Région', SF.region), LL('Pays', SF.country)), cbSt);
  const tbC = el('button', { class: 'tab', onclick: () => { tbC.classList.add('on'); tbA.classList.remove('on'); stC.hidden = false; stA.hidden = true; } }, 'Commentaires'), tbA = el('button', { class: 'tab on', onclick: () => { tbA.classList.add('on'); tbC.classList.remove('on'); stA.hidden = false; stC.hidden = true; } }, 'Adresse');
  const stationPane = el('div', { class: 'qthpane stpane' }, el('div', { class: 'stleft' },
    el('div', { class: 'cbrow' }, LL('Indicatif :', SF.call), LL('QSL-Manager:', SF.mgr)), LL('Nom', SF.operator), el('div', { class: 'cbrow' }, LL('Home-QTH', SF.homeqth), LL('Home-DXCC', SF.homedxcc)),
    el('div', { class: 'tabs' }, tbC, tbA), stC, stA, badges),
    el('div', { class: 'statbox' }, el('div', { class: 'statscroll' }, el('table', { class: 'mini-table stat' }, el('thead', {}, el('tr', {}, el('th', {}, 'Statistique'), el('th', {}, 'Valeur'))), spBody)), memHint));
  const panes = { 'QTH': qthPane, 'Station': stationPane, 'Préc.QSOs': prevBox, 'QSL-Info': qslPane, 'Commentaires': comPane, 'Mon QTH': myPane, 'Callbook': cbPane, "Nouv.QSOs": newBox };
  const pane = el('div', { class: 'tabpane' });
  const tabs = el('div', { class: 'tabs bottom' });
  let curTab = 'QTH';
  const showTab = (name) => { curTab = name; pane.replaceChildren(panes[name]); if (name === 'QSL-Info') mgrIn.value = f.qsl_via.value; if (name === 'Station') SF.mgr.value = f.qsl_via.value; if (name === 'Callbook') cbLookup(false); tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.t === name)); if (name === 'Nouv.QSOs') drawNew().catch(() => {}); };
  for (const name of Object.keys(panes)) tabs.append(el('button', { 'data-t': name, onclick: () => showTab(name) }, name));
  showTab(mode === 'add' && store.get('addTab', 'QTH') === 'Nouv.QSOs' ? 'Nouv.QSOs' : 'QTH');
  tabs.addEventListener('click', () => mode === 'add' && store.set('addTab', curTab));
  // --- recherche de l'indicatif
  let tmr = null, started = false;
  const clearOut = () => { for (const k of Object.keys(out)) out[k].value = ''; };
  const lookup = async () => {
    const call = f.call.value.trim().toUpperCase();
    if (call.length < 3) { clearOut(); return; }
    out.wpx.value = wpxOf(call);
    try {
      const r = await api('/api/lookup?' + new URLSearchParams({ call, grid: f.gridsquare.value.trim() }));
      if (r.entity) {
        const e = r.entity, force = mode === 'add';
        if (force || !f.country.value) f.country.value = e.country;
        if (force || !f.cont.value) f.cont.value = e.cont;
        if (force || !f.cqz.value) f.cqz.value = e.cqz;
        if (force || !f.ituz.value) f.ituz.value = e.ituz;
        out.utc.value = (e.utc - 1).toFixed(1); out.dxcc.value = e.pfx; out.wae.value = e.pfx;
      }
      rgList.replaceChildren(...(r.regions || []).map((g) => el('option', { value: g.abbr }, `${g.abbr} = ${g.name || ''}`)));
      if (mode === 'add' && r.region && !f['x:state'].value) f['x:state'].value = r.region;
      if (r.geo) {
        S.lastGeo = { call, ...r.geo, country: r.entity && r.entity.country }; updateCompass();
        out.lon.value = r.geo.lon.toFixed(3); out.lat.value = r.geo.lat.toFixed(3); out.km.value = r.geo.km; out.kmLp.value = r.geo.kmLp; out.az.value = r.geo.az.toFixed(2); out.azLp.value = r.geo.azLp.toFixed(2);
      }
      if (mode === 'add') { for (const k of ['name', 'qth', 'gridsquare']) if (!f[k].value && r.last[k]) f[k].value = r.last[k]; }
      try { const cq = await api('/api/callqth?' + new URLSearchParams({ call, exclude: data.id || 0 })); qths = cq.rows; qthList.replaceChildren(...qths.map((x) => el('option', { value: x.name }, [x.qth, x.grid].filter(Boolean).join(' — '))));
        if ((!f['x:qth_name'].value || qthAuto) && qths.length) { f['x:qth_name'].value = cq.last || qths[0].name; qthAuto = true; } else if (qthAuto && !qths.length) { f['x:qth_name'].value = ''; qthAuto = false; } } catch (_) {}
      drawQslInfo(r.qslInfo); drawStats(call); if (call !== cbCall) loadStation(call); if (curTab === 'Callbook') cbLookup(false);
      lastPrev = r.prev.filter((p) => p.id !== data.id);
      { const o = AO(), dup = o.dupe && lastPrev.some((p) => p.band === f.band.value && (!o.dupeMode || p.mode === f.mode.value) && (mode === 'add' ? p.qso_date === toIsoDate(f.qso_date.value || fmtDate(utcNow().slice(0, 10))) : true));
        f.call.classList.toggle('dupe', !!(dup && o.dupeHow === 'color'));
        f.call.style.color = !lastPrev.length && o.firstColor && o.firstColor !== '#000000' ? o.firstColor : '';
        if (dup && o.dupeHow === 'msg') setTimeout(() => { out.status.textContent = `${TR_('QSO EN DOUBLE')} : ${call} ${TR_('déjà contacté sur')} ${f.band.value}${o.dupeMode ? ' ' + TR_('en') + ' ' + f.mode.value : ''}`; out.status.className = 'qstatus new'; }, 0); }
      const prev = r.prev.filter((p) => p.id !== data.id);
      tabs.querySelector('[data-t="Préc.QSOs"]').classList.toggle('hot', prev.length > 0);
      const pk = (v) => el('td', { class: 'c' }, el('span', { class: 'pqck' + (v === 'Y' ? ' on' : '') }));
      prevBox.replaceChildren(prev.length ? el('table', { class: 'mini-table prevtab' }, el('tr', {}, ['Date', 'Heure', 'Bande', 'Mode', 'RST E/R', 'Opérateur', 'QTH', 'QSL_RX', 'LOTW_RX'].map((h) => el('th', {}, h))),
        prev.map((p) => el('tr', {}, el('td', {}, fmtDate(p.qso_date)), el('td', {}, (p.time_on || '').slice(0, 5)), el('td', {}, p.band), el('td', {}, p.mode),
          el('td', {}, `${p.rst_sent || ''} / ${p.rst_rcvd || ''}`), el('td', {}, p.name || ''), el('td', {}, p.qth || ''), pk(p.qsl_rcvd), pk(p.lotw_rcvd)))) : el('div', { class: 'msg' }, `${TR_('Aucun QSO précédent avec')} ${call}.`));
      if (r.worked && r.entity) {
        const band = f.band.value, md = f.mode.value, nb = !r.worked.bands.includes(band), nm = !r.worked.modes.includes(md), nc = r.worked.qsos === 0;
        out.status.textContent = nc ? `${TR_('NOUVEAU PAYS')} : ${r.entity.country}` : nb || nm ? `${r.entity.country} : ${TR_('nouveau')} ${nb ? TR_('sur') + ' ' + band : ''}${nb && nm ? ' ' + TR_('et') + ' ' : ''}${nm ? TR_('en') + ' ' + md : ''}` : `${r.entity.country} : ${r.worked.qsos} ${TR_('QSO dans le log')}`;
        out.status.className = 'qstatus' + (nc || nb || nm ? ' new' : '');
      } else { out.status.textContent = ''; out.status.className = 'qstatus'; }
    } catch (e) { /* silencieux */ }
  };
  out.status = el('span', { class: 'qstatus', 'aria-live': 'polite' });
  f.call.addEventListener('input', () => { clearTimeout(f.call._qi); f.call._qi = setTimeout(() => followCall(f.call.value.trim()), 600); });
  f.call.addEventListener('input', () => {
    f.call.value = f.call.value.toUpperCase();
    if (mode === 'add' && !started && f.call.value && AO().realtime) { started = true; f.time_on.value = utcNow().slice(11, 19); f.qso_date.value = fmtDate(utcNow().slice(0, 10)); }
    if (mode === 'add' && !f.call.value) { started = false; }
    clearTimeout(tmr); tmr = setTimeout(lookup, 300);
  });
  f['x:qth_name'].addEventListener('input', () => { qthAuto = false; });
  f['x:qth_name'].addEventListener('change', () => { const x = qths.find((y) => y.name.toUpperCase() === f['x:qth_name'].value.trim().toUpperCase()); if (x) { f['x:qth_name'].value = x.name; if (x.qth) f.qth.value = x.qth; if (x.grid) { f.gridsquare.value = x.grid; lookup(); } } });
  f.gridsquare.addEventListener('change', lookup);
  f.band.addEventListener('change', lookup); f.mode.addEventListener('change', lookup);
  const collect = () => {
    const q = {}; const x = { ...extra };
    for (const [k, c] of Object.entries(f)) {
      if (k === 'id') continue;
      if (k.startsWith('x:')) { const kk = k.slice(2); let v = c.type === 'checkbox' ? (c.checked ? 'Y' : '') : c.value.trim(); if (c.classList.contains('up')) v = v.toUpperCase(); if (v) x[kk] = v; else delete x[kk]; continue; }
      q[k] = c.classList.contains('up') ? c.value.trim().toUpperCase() : c.value.trim();
    }
    q.call = q.call.toUpperCase(); q.gridsquare = q.gridsquare.toUpperCase();
    q.qso_date = toIsoDate(q.qso_date);
    q.freq = q.freq ? parseFloat(q.freq.replace(/\s/g, '').replace(',', '.')) : null;
    for (const k of ['cqz', 'ituz']) q[k] = q[k] ? parseInt(q[k], 10) : null;
    for (const k of Object.keys(q)) if (q[k] === '') q[k] = null;
    q.extra = Object.keys(x).length ? JSON.stringify(x) : null;
    return q;
  };
  const reset = () => {
    for (const k of ['call', 'rst_sent', 'rst_rcvd', 'name', 'qth', 'gridsquare', 'time_on', 'time_off', 'country', 'cqz', 'ituz', 'iota', 'wwff', 'qsl_via', 'comment']) f[k].value = '';
    f.cont.value = '';
    for (const k of Object.keys(f)) if (k.startsWith('x:')) { if (f[k].type === 'checkbox') f[k].checked = false; else if (k !== 'x:operator' && k !== 'x:my_qth') f[k].value = ''; }
    clearOut(); out.status.textContent = ''; out.status.className = 'qstatus'; extra = {}; qths = []; qthAuto = false; qthList.replaceChildren(); qslResets.forEach((fn) => fn()); drawQslInfo(null); mgrSt.textContent = ''; cbCall = ''; cbRow = null; cbX = {}; lists = {}; fillStation(); cbFor = ''; cbData = null; cbShow(null); if (!cbStop) cbMsg.textContent = '';
    tabs.querySelector('[data-t="Préc.QSOs"]').classList.remove('hot');
    prevBox.replaceChildren(el('div', { class: 'msg' }, 'Tapez un indicatif pour voir les QSO précédents.'));
    f.id.placeholder = String((S.info.qsos ?? 0) + 1);
    started = false; f.call.focus();
    if (curTab === 'Nouv.QSOs') drawNew().catch(() => {});
  };
  const fmenu = (items) => {
    const drop = el('div', { class: 'drop', role: 'menu' });
    // menu reconstruit à chaque ouverture : les coches (Toujours en premier plan…) restent à jour
    const m = el('div', { class: 'menu wmenu' }, el('button', { onclick: (e) => { e.stopPropagation(); const was = m.classList.contains('open'); closeMenus(); if (!was) { drop.replaceChildren(); buildItems(items, drop); m.classList.add('open'); } } }, 'Fonctions'), drop);
    buildItems(items, drop);
    return el('div', { class: 'wmenubar' }, m, out.status);
  };
  // à l'enregistrement : le locator ou le QTH diffère du QTH connu de la station → « nouveau QTH ? » (Oui / Non / Annuler, comme Swisslog)
  async function qthCheck(q) {
    if (!q.call || (!q.qth && !q.gridsquare)) return true;
    let list = []; try { list = (await api('/api/callqth?' + new URLSearchParams({ call: q.call, exclude: data.id || 0 }))).rows; } catch (_) { return true; }
    const x = q.extra ? JSON.parse(q.extra) : {}, typed = (x.qth_name || '').trim();
    const setName = (n) => { x.qth_name = n; q.extra = JSON.stringify(x); f['x:qth_name'].value = n; };
    const put = (name) => jpost('/api/callqth', { call: q.call, name, qth: q.qth, grid: q.gridsquare }, 'PUT');
    const keep = async (v) => { for (const y of list.filter((z) => z.virtual)) await jpost('/api/callqth', { call: q.call, name: y.name, qth: y.qth, grid: y.grid }, 'PUT'); return v; };
    if (!list.length) { const n = typed || 'HomeQTH'; await put(n); setName(n); return true; }
    const cur = list.find((y) => y.name.toUpperCase() === typed.toUpperCase());
    if (typed && !cur) { await keep(); await put(typed); setName(typed); return true; } // nouveau nom tapé par l'opérateur
    const c = cur || list[0], norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const g1 = String(q.gridsquare || '').toUpperCase(), g2 = String(c.grid || '').toUpperCase(), n = Math.min(g1.length, g2.length);
    const diff = (g1 && g2 && g1.slice(0, n) !== g2.slice(0, n)) || (q.qth && c.qth && norm(q.qth) !== norm(c.qth));
    if (!diff) { if ((g1.length > g2.length) || (q.qth && !c.qth) || c.virtual) await put(c.name); setName(c.name); return true; }
    const base = (String(q.qth || '').normalize('NFD').replace(/[̀-ͯ]/g, '').match(/[A-Za-z0-9]+/) || [g1 || 'QTH'])[0];
    let k = 1; while (list.some((y) => y.name.toUpperCase() === (base + k).toUpperCase())) k++;
    const prop = base.charAt(0).toUpperCase() + base.slice(1) + k;
    const ans = await new Promise((done) => {
      const id = 'qthask'; if (wins.has(id)) closeWin(id, true);
      makeWin(id, 'Confirme', el('div', { class: 'qthask' },
        el('p', {}, `❓ Vous avez changé une valeur qui indique que c'est peut-être un nouveau QTH pour ${q.call}. Voulez-vous ajouter un nouveau QTH ?`),
        el('p', { class: 'hint' }, `QTH « ${c.name} » : ${[c.qth, c.grid].filter(Boolean).join(' — ') || '(vide)'}   →   maintenant : ${[q.qth, q.gridsquare].filter(Boolean).join(' — ')}`),
        el('p', {}, `Le log vous propose ${prop}. Si vous acceptez ce nom, pressez « Oui ».`),
        el('p', {}, `Si vous ne voulez pas ajouter un nouveau QTH, pressez « Non » : le QSO reprend le QTH « ${c.name} » des autres QSO avec cette station (${[c.qth, c.grid].filter(Boolean).join(' — ')}).`),
        el('p', {}, 'Si vous voulez un autre nom ou en sélectionner un parmi les QTH existants, cliquez sur « Annuler », modifiez le nom dans « Nom QTH » (onglet QTH) et pressez « Sauve » à nouveau.'),
        el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: () => { closeWin(id, true); done('oui'); } }, 'Oui'), el('button', { onclick: () => { closeWin(id, true); done('non'); } }, 'Non'),
          el('button', { onclick: () => { closeWin(id, true); done('annuler'); } }, 'Annuler'))), { w: 560, x: 260, y: 90 });
      wins.get(id).querySelector('button.ok').focus();
    });
    if (ans === 'annuler') { showTab('QTH'); f['x:qth_name'].focus(); f['x:qth_name'].select(); return false; }
    await keep();
    if (ans === 'oui') { await put(prop); setName(prop); }
    else { // Non : mêmes indications que les autres QSO avec cette station
      if (c.qth) { q.qth = c.qth; f.qth.value = c.qth; } if (c.grid) { q.gridsquare = c.grid; f.gridsquare.value = c.grid; } setName(c.name); }
    return true;
  }
  // options : champs modes spéciaux / satellite, séquence d'entrée (ordre de la touche Tab)
  function applyOpts() {
    const o = AO(); prop.hidden = !o.special;
    for (const [k] of SEQ_FIELDS) if (f[k]) f[k].removeAttribute('tabindex');
    o.seq.forEach((k, i) => { if (f[k]) f[k].tabIndex = i + 1; });
  }
  applyOpts();
  // Règles QSL : Action QSL d'office selon le statut de l'indicatif (1er QSO, 1er dans la bande, 1er dans le mode sur la bande, autres), avec / sans QSL-Manager
  function applyQslRule(q) {
    const x = q.extra ? JSON.parse(q.extra) : {}; if (x.app_swisslog_qsl_action) return;
    const o = AO(), qn = (x.qth_name || '').toUpperCase(), prev = o.qslPerQth && qn ? lastPrev.filter((p) => !p.qth_name || p.qth_name.toUpperCase() === qn) : lastPrev;
    const st = !prev.length ? 'first' : !prev.some((p) => p.band === q.band) ? 'band' : !prev.some((p) => p.band === q.band && p.mode === q.mode) ? 'modeband' : 'other';
    const v = (o.rules[st] || [])[q.qsl_via ? 1 : 0]; if (v) { x.app_swisslog_qsl_action = v; q.extra = JSON.stringify(x); }
  }
  // indicatif douteux : plus de 2 chiffres, ou suffixe de plus de 4 lettres
  async function callCheck(q) {
    if (!AO().callCheck || !q.call) return true;
    const base = q.call.split('/').sort((p, r) => r.length - p.length)[0], digits = (base.match(/\d/g) || []).length, suf = (base.match(/\d([A-Z]+)$/) || ['', ''])[1];
    if (digits <= 2 && suf.length <= 4) return true;
    return confirmAsk(`L’indicatif ${q.call} compte ${digits > 2 ? digits + ' chiffres' : 'un suffixe de ' + suf.length + ' lettres'}. Enregistrer quand même ?`, 'Oui, enregistrer');
  }
  return { head, prop, tabs, pane, f, clock, collect, lookup, reset, fmenu, showTab, qthCheck, saveStation, applyOpts, applyQslRule, callCheck };
}
function qsoBody(Q, buttons, menuItems) {
  return el('div', { class: 'qsobody' }, Q.fmenu(menuItems), Q.head, Q.prop, Q.pane, Q.tabs, el('div', { class: 'wbtns qbtns' }, ...buttons));
}
function winAdd(pre) {
  const fillPre = (w) => { if (!pre || !w) return; const c = w.querySelector('.callin'); if (c && pre.call) { c.value = pre.call; c.dispatchEvent(new Event('input', { bubbles: true })); }
    const n = w.querySelector('input[aria-label="Opérateur"]'); if (n && pre.name && !n.value) n.value = pre.name; };
  if (wins.has('add')) { makeWin('add'); const w = wins.get('add'); fillPre(w); w.querySelector('.callin')?.focus(); return; }
  const Q = qsoForm('add');
  const msg = el('span', { class: 'savemsg', 'aria-live': 'polite' });
  const save = async () => {
    const q = Q.collect();
    if (!q.call) { msg.textContent = 'Indicatif manquant.'; Q.f.call.focus(); return; }
    if (!q.rst_sent) q.rst_sent = rstDef(q.mode, 1) || null;
    if (!q.rst_rcvd) q.rst_rcvd = rstDef(q.mode, 2) || null;
    if (!q.time_on) q.time_on = utcNow().slice(11, 19);
    if (!q.time_off) q.time_off = utcNow().slice(11, 19);
    try {
      if (!(await Q.callCheck(q))) return;
      if (!(await Q.qthCheck(q))) return;
      Q.applyQslRule(q);
      const r = await jpost('/api/qso', q); await Q.saveStation(q.call);
      const stx = Q.f['x:stx'].value.trim();
      store.set('lastMode', q.mode); store.set('lastFreq', q.freq); store.set('lastProp', q.prop_mode || ''); store.set('lastSat', q.sat_name || '');
      msg.textContent = `QSO n° ${r.id} avec ${q.call} sauvé.`;
      $('#lcd-f').textContent = lcdFreq(q.freq); $('#lcd-m').textContent = q.mode || '';
      S.info.qsos = (S.info.qsos || 0) + 1;
      Q.reset(); if (AO().incRst && /^\d+$/.test(stx)) Q.f['x:stx'].value = String(+stx + 1).padStart(stx.length, '0'); if (pref('autoRefresh')) { S.page = 0; load(); }
    } catch (e) { msg.textContent = 'Erreur : ' + e.message; }
  };
  const abandon = () => { Q.reset(); msg.textContent = ''; };
  const body = qsoBody(Q, [msg, el('button', { onclick: abandon }, 'Nouveau'), el('button', { class: 'ok', onclick: save }, 'Sauve'),
    el('button', { class: 'danger', onclick: abandon }, 'Abandon'), el('button', { onclick: () => winHelp() }, 'Aide')],
    [['Options', () => winAddOptions(), { k: 'Ctrl+O' }], SEP, ['Sauve', save, { k: 'Entrée' }], ['Nouveau', abandon, { k: 'Échap' }], SEP, ['QSO précédents', () => Q.showTab('Préc.QSOs')], ['Nouveaux QSO du jour', () => Q.showTab('Nouv.QSOs')], SEP,
      ['Recherche QRZ.com', () => callbook('qrz')], ['Recherche HamQTH', () => callbook('hamqth')], SEP, ['Ferme la fenêtre', () => closeWin('add')]]);
  const { win } = makeWin('add', `${TR_('Ajout de QSOs')}   ${TR_('Cond.tr.')}: ${S.info.myCall || 'ON6DP'} Home/${S.info.myCall || 'ON6DP'} - HomeQTH/HomeQTH`, body, { w: 900, x: Math.max(0, $('#desk').clientWidth - 920), y: 40 });
  body.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName !== 'BUTTON' && e.target.tagName !== 'TEXTAREA') { e.preventDefault(); save(); } if (e.key === 'Escape') abandon(); });
  const t = setInterval(() => { Q.clock.textContent = utcNow().slice(11, 19) + ' GMT'; }, 1000);
  win.onclose = () => clearInterval(t);
  fillPre(win);
  Q.f.call.focus();
}
async function winEdit(id) {
  const q = await api('/api/qso/' + id);
  if (!q.id) return alertWin('QSO introuvable.');
  closeWin('edit');
  const Q = qsoForm('edit', q);
  const msg = el('span', { class: 'savemsg' });
  const save = async () => {
    try { const q = Q.collect(); if (!(await Q.callCheck(q))) return; if (!(await Q.qthCheck(q))) return; await jpost('/api/qso/' + id, q, 'PUT'); await Q.saveStation(q.call); closeWin('edit'); load(); }
    catch (e) { msg.textContent = 'Erreur : ' + e.message; }
  };
  const body = qsoBody(Q, [msg, el('button', { class: 'ok', onclick: save }, 'Sauve'), el('button', { class: 'danger', onclick: () => closeWin('edit') }, 'Abandon'), el('button', { onclick: () => winHelp() }, 'Aide')],
    // menu Fonctions de l'édition de QSO, comme Swisslog
    [['Options', () => winAddOptions(), { k: 'Ctrl+O' }], ["Tourne l'Antenne  (SP)", NA, { k: 'Ctrl+F2' }], ["Tourne l'Antenne  (LP)", NA], ['Imprime le QSO', () => printQso(Q.collect(), id), { k: 'Ctrl+Q' }],
      ['Fenêtre fille', NA, { chkFn: () => true }], ['Toujours en premier plan', () => toggleOnTop('edit'), { chkFn: () => !!wins.get('edit')?.classList.contains('ontop') }]]);
  const { win } = makeWin('edit', `${TR_('Edition de QSO’s')}   ${TR_('Cond.tr.')}: ${q.station_callsign || S.info.myCall} — n° ${id} ${q.call}`, body, { w: 900, x: 100, y: 30 });
  if (store.get('editOnTop', true)) { win.classList.add('ontop'); front(win); }
  win.applyOpts = Q.applyOpts;
  body.addEventListener('keydown', (e) => { if (e.ctrlKey && (e.key === 'o' || e.key === 'O')) { e.preventDefault(); e.stopPropagation(); winAddOptions(); return; } if (e.ctrlKey && (e.key === 'q' || e.key === 'Q')) { e.preventDefault(); e.stopPropagation(); printQso(Q.collect(), id); return; } if (e.key === 'Enter' && e.target.tagName !== 'BUTTON' && e.target.tagName !== 'TEXTAREA') { e.preventDefault(); save(); } });
  const t = setInterval(() => { Q.clock.textContent = utcNow().slice(11, 19) + ' GMT'; }, 1000);
  win.onclose = () => clearInterval(t);
  Q.lookup();
}

// ---------------------------------------------------------------- Fichier > Crée une nouvelle base de données (assistant en 2 étapes, comme Swisslog)
async function winCreate() {
  closeWin('create');
  const dbs = await api('/api/dbs');
  const cur = dbs.list.find((d) => d.name === dbs.current) || { name: dbs.current, qsos: null };
  const exists = (n) => dbs.list.some((d) => d.name.toLowerCase() === n.toLowerCase());
  // ---- étape 1 : nom
  const name = el('input', { 'aria-label': 'Nom de la base de données', maxlength: 40, autocomplete: 'off', spellcheck: 'false' });
  const err = el('div', { class: 'errline', 'aria-live': 'polite' });
  const listBox = el('div', { class: 'bklist', hidden: true });
  const browse = el('button', { class: 'ico2', title: 'Carnets existants', 'aria-label': 'Voir les carnets existants', onclick: () => {
    listBox.hidden = !listBox.hidden;
    listBox.replaceChildren(el('table', { class: 'mini-table' }, el('tr', {}, el('th', {}, 'Carnets existants (dossier ' + dbs.dir + ')'), el('th', {}, 'QSO')),
      dbs.list.map((d) => el('tr', {}, el('td', { class: 'mono' }, d.name + '.db'), el('td', {}, d.qsos != null ? d.qsos.toLocaleString('fr-BE') : '')))));
  } }, el('span', { 'aria-hidden': 'true' }, '📂'));
  const check1 = () => {
    const n = name.value.trim();
    if (!n) return 'Entrez un nom.';
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(n)) return 'Nom invalide : lettres, chiffres, tiret (-) et soulignement (_) seulement, sans espace ni accent.';
    if (exists(n)) return `Le carnet « ${n} » existe déjà.`;
    return '';
  };
  name.addEventListener('input', () => { err.textContent = name.value.trim() ? check1() : ''; });
  const step1 = el('div', { class: 'wiz' }, el('p', { class: 'wizq' }, 'Entrez le nom de la base de données que vous voulez créer'),
    el('label', { class: 'lblblock' }, 'Nom de la base de données:', el('div', { class: 'pair' }, name, browse)), err, listBox);
  // ---- étape 2 : éléments à copier du carnet ouvert (groupes à gauche, tables à droite)
  // tables de Swisslog, dans le même ordre ; key = élément réellement copié par ON6DP Log (null = prochainement)
  const SWT = [['ACTIVEAWARD', null], ['ADDRESS', 'station'], ['AWARD_CTRL', null], ['AWD_DXCC5BANDMODEMIXED', null], ['AWD_DXCCFULL', null], ['BANDPLAN', 'bandplan'],
    ['BANDS', 'bands'], ['BANDXREF', 'bands'], ['CALLBOOK', 'qso'], ['DERESP', null], ['DIGSTAT', null], ['DOKSTAT', null], ['DXCCSTAT', null], ['EVENTS', 'station'],
    ['GRPNAME', null], ['INF_CDM', null], ['INF_DXCCE', null], ['JCC', null], ['LOGBOOK', 'qso'], ['MODES', 'modes'], ['MODEXREF', 'modes'], ['MYQTH', 'station'],
    ['PQTH', 'qso'], ['PRIV_STAT', null], ['QSLINFO', 'qso'], ['QSL-MANAGER', null], ['QSLTEXT', null], ['QSOGRP', null], ['REPBAND', null], ['REPBNAME', null],
    ['REPMNAME', null], ['REPMODE', null], ['RNDNAME', null], ['RNDQSO', null], ['SCHEDULE', null], ['SORTRULE', null], ['STATIOTAEU', null], ['STATREP', null],
    ['TABLE DES ERREURS', null], ['WAIPSTAT', null], ['WCONDS', 'station']];
  const TIP = { bands: 'Table des bandes', bandplan: 'Plan de bande', modes: 'Modes et reports par défaut', station: 'Ma station : indicatif et locator',
    qso: `Les QSO du carnet ${cur.name}${cur.qsos != null ? ' (' + cur.qsos.toLocaleString('fr-BE') + ')' : ''} avec QTH et QSL des correspondants` };
  const T = Object.fromEntries(Object.keys(TIP).map((k) => [k, true]));
  const rows = {};
  const tbox = {};
  const tables = el('div', { class: 'tblist' }, SWT.map(([lab, key]) => {
    // toutes les tables sont sélectionnables, comme dans Swisslog
    const c = el('input', { type: 'checkbox' });
    c.dataset.table = lab;
    (rows[key || '_'] = rows[key || '_'] || []).push(c);
    c.addEventListener('change', () => { if (key) setKey(key, c.checked); syncToGroups(); });
    return el('label', { class: 'trow', title: key ? TIP[key] : 'Table Swisslog : rien à copier tant que ON6DP Log ne la gère pas' }, c, ' ', el('span', {}, lab));
  }));
  // une « clé » regroupe plusieurs tables Swisslog (ex. LOGBOOK + PQTH + QSLINFO + CALLBOOK = les QSO) ; copiée si l'une d'elles est cochée
  const setKey = (key, on) => { for (const c of rows[key]) c.checked = on; };
  for (const k of Object.keys(TIP)) tbox[k] = { get checked() { return rows[k].some((c) => c.checked); }, set checked(v) { setKey(k, v); } };
  const boxOf = {}; tables.querySelectorAll('.trow').forEach((r) => { boxOf[r.textContent.trim()] = r.querySelector('input'); });
  // groupes de Swisslog : cocher un groupe coche ses tables (même grisées), comme dans Swisslog
  const G = {
    bands: ['Bandes', ['BANDPLAN', 'BANDS', 'QSOGRP', 'REPBAND', 'REPBNAME']],
    modes: ['Modes', ['MODES', 'REPMNAME', 'REPMODE']],
    qth: ["Mes QTH's", ['ADDRESS', 'EVENTS']],
    stats: ['Définition de statistiques', ['STATREP', 'WCONDS']],
    info: ['Table Information', ['INF_CDM', 'INF_DXCCE']],
  };
  const gbox = {};
  const groups = el('div', { class: 'grplist' }, Object.entries(G).map(([k, [lab, tabs]]) => el('label', { class: 'chk', title: 'Tables : ' + tabs.join(', ') },
    (gbox[k] = el('input', { type: 'checkbox' })), ' ', lab)));
  const call = el('input', { class: 'up mono', 'aria-label': 'Indicatif de la station', maxlength: 15 });
  const grid = el('input', { class: 'up mono', 'aria-label': 'Locator de la station', maxlength: 8, value: S.info.myGrid || '' });
  const stBox = el('div', { class: 'grid2 stbox' }, el('span', { class: 'lbl' }, 'Indicatif station:'), call, el('span', { class: 'lbl' }, 'QTH-Locator:'), grid);
  const showStation = () => { stBox.hidden = tbox.station.checked; };
  const syncToGroups = () => { for (const [k, [, tabs]] of Object.entries(G)) gbox[k].checked = tabs.every((t) => boxOf[t] && boxOf[t].checked); showStation(); };
  for (const [k, [, tabs]] of Object.entries(G)) gbox[k].addEventListener('change', () => { for (const t of tabs) if (boxOf[t]) boxOf[t].checked = gbox[k].checked; syncToGroups(); });
  syncToGroups();

  const openIt = el('input', { type: 'checkbox', checked: true });
  const info = el('div', { class: 'wizinfo' });
  const step2 = el('div', { class: 'wiz2', hidden: true },
    el('div', { class: 'wizl' }, info,
      el('div', { class: 'wizpanel' }, el('div', { class: 'grptitle' }, 'Groupes :'), groups, stBox),
      el('div', { class: 'wizinfo' }, 'Pour créer la base de données presser ', el('u', {}, 'F'), 'in', el('div', {}, el('label', { class: 'chk' }, openIt, ' Ouvrir la nouvelle base après la création')))),
    el('div', { class: 'wizr' }, el('div', { class: 'sect' }, 'Tables'), el('div', { class: 'sectbox' }, tables)));
  // ---- navigation
  const arrowR = () => el('span', { 'aria-hidden': 'true' }, ' ➜');
  const back = el('button', { hidden: true, onclick: () => { step2.hidden = true; step1.hidden = false; back.hidden = true; next.replaceChildren('Continue', arrowR()); win.style.width = '560px'; name.focus(); } }, el('span', { 'aria-hidden': 'true' }, '⬅ '), 'Retour');
  const next = el('button', { class: 'primary', onclick: async () => {
    if (!step1.hidden) {
      const e = check1(); if (e) { err.textContent = e; name.focus(); return; }
      const n = name.value.trim();
      if (!call.value) call.value = /^[A-Z0-9]{1,3}\d[A-Z0-9]{1,4}$/i.test(n.split(/[-_]/)[0]) ? n.split(/[-_]/)[0].toUpperCase() : (S.info.myCall || '');
      info.replaceChildren('Sélectionne les tables que vous voulez copier de la base de donnée ', el('span', { class: 'mono' }, S.info.dbFile || cur.name), ' vers la nouvelle base ', el('span', { class: 'mono' }, `${dbs.dir}/${n}.db`));
      step1.hidden = true; step2.hidden = false; back.hidden = false; next.replaceChildren(el('u', {}, 'F'), 'in', arrowR()); win.style.width = Math.min(820, $('#desk').clientWidth) + 'px'; fitWin(win); return;
    }
    if (!tbox.station.checked) {
      if (!/^[A-Z0-9/]{3,15}$/i.test(call.value.trim())) return alertWin('Indicatif de la station invalide.');
      if (grid.value.trim() && !/^[A-R]{2}[0-9]{2}([A-X]{2}([0-9]{2})?)?$/i.test(grid.value.trim())) return alertWin('Locator invalide (ex. JO20SM).');
    }
    const n = name.value.trim();
    const copy = Object.fromEntries(Object.keys(T).map((k) => [k, tbox[k].checked]));
    next.disabled = true;
    // même mention que Swisslog pendant la création
    makeWin('creating', 'Création de la base de données', el('div', {}, el('div', { class: 'msg' }, el('strong', {}, `La base de données ${n} est en train de se créer…`),
      tbox.qso.checked ? el('div', { class: 'hint' }, `Copie des QSO de ${cur.name} : cela peut prendre quelques secondes.`) : ''),
      el('div', { class: 'pbar busy', style: 'margin:0 12px 14px' }, el('div', { class: 'pfill', style: 'width:100%' }))), { w: 460, x: 280, y: 120 });
    try {
      const r = await jpost('/api/dbs/create', { name: n, copy, call: call.value.trim().toUpperCase(), grid: grid.value.trim().toUpperCase(), open: openIt.checked });
      closeWin('creating'); closeWin('create');
      if (openIt.checked) { S.page = 0; S.filters = {}; S.source = { label: 'Carnet de trafic' }; await loadConfig(); await load(); }
      const later = (rows._ || []).filter((c) => c.checked).map((c) => c.dataset.table);
      alertWin(`Base de données « ${n} » créée${r.copied.length ? ' ; copié depuis ' + cur.name + ' : ' + r.copied.join(', ') : ''}${openIt.checked ? '. Elle est maintenant ouverte.' : '.'}` +
        (later.length ? ` Tables cochées pas encore gérées par ON6DP Log (rien à copier pour l’instant) : ${later.join(', ')}.` : ''));
    } catch (e) { closeWin('creating'); next.disabled = false; alertWin('Erreur : ' + e.message); }
  } }, 'Continue', arrowR());
  const help = () => alertWin('Une base de données est un carnet séparé (fichier SQLite .db) : par exemple ON6DP, OP0P ou un contest. ' +
    'À la 2e étape, cochez ce qu’il faut reprendre du carnet ouvert : bandes et plan de bande, modes, votre station (Mes QTH’s), et même tous les QSO si vous voulez une copie. ' +
    'Sans « Mes QTH’s », indiquez l’indicatif et le locator de la nouvelle station. Fichier › Ouvre la base de données passe ensuite d’un carnet à l’autre.');
  const body = el('div', { class: 'wizbody' }, step1, step2, el('div', { class: 'wbtns' }, back, next,
    el('button', { class: 'danger', onclick: () => closeWin('create') }, 'Annuler'), el('button', { onclick: help }, 'Aide')));
  body.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type !== 'checkbox') { e.preventDefault(); next.click(); } });
  const { win } = makeWin('create', 'Crée une nouvelle base de données', body, { w: 560, x: 200, y: 40 });
  name.focus();
}

const soon = (what) => alertWin(`« ${what} » : prochaine étape. Envoyez la capture de la fenêtre Swisslog correspondante pour qu’elle soit reproduite.`);

// ---------------------------------------------------------------- Fichier > Importation QSO's > BD SWISSLOG (même fenêtre que Swisslog)
async function winSwl() {
  if (wins.has('swl')) return makeWin('swl');
  let st = await api('/api/swl');
  const fname = el('input', { readonly: true, class: 'mono', 'aria-label': 'Source BD', placeholder: 'base Swisslog (.mdb) ou base convertie (.sqlite)' });
  const pick = el('input', { type: 'file', accept: '.mdb,.MDB,.sqlite,.db', hidden: true });
  const pfill = el('div', { class: 'pfill' }), ptxt = el('span', { class: 'ptxt' }, '0%');
  const pbar = el('div', { class: 'pbar big' }, pfill, ptxt);
  const setP = (p, t, busy) => { pfill.style.width = p + '%'; ptxt.textContent = t || p + '%'; pbar.classList.toggle('busy', !!busy); };
  const status = el('div', { class: 'swlstatus', 'aria-live': 'polite' }, 'Critères de sélection pour déterminer les QSOs à importer');
  // ---- onglet 1 : paramètres
  const dFrom = el('input', { type: 'date', 'aria-label': 'QSO du' }), tFrom = el('input', { type: 'time', 'aria-label': 'heure de début' });
  const dTo = el('input', { type: 'date', 'aria-label': 'jusqu’au' }), tTo = el('input', { type: 'time', 'aria-label': 'heure de fin' });
  const lstB = el('div', { class: 'swllist', 'aria-label': 'Bandes' }), lstM = el('div', { class: 'swllist', 'aria-label': 'Modes' }), lstQ = el('div', { class: 'swllist wide', 'aria-label': 'Mes QTH’s' });
  const fill = (box, items, lab) => box.replaceChildren(...items.map((it) => el('label', { class: 'chk' }, el('input', { type: 'checkbox', checked: true, value: it.id ?? it.name }), ' ', lab(it))));
  const chosen = (box) => { const all = [...box.querySelectorAll('input')]; const on = all.filter((c) => c.checked).map((c) => c.value); return on.length === all.length ? [] : on.length ? on : ['__aucun']; };
  const allNone = (box) => el('span', { class: 'swlall' }, el('button', { onclick: () => box.querySelectorAll('input').forEach((c) => { c.checked = true; }) }, 'Tout'), el('button', { onclick: () => box.querySelectorAll('input').forEach((c) => { c.checked = false; }) }, 'Aucun'));
  const tab1 = el('div', { class: 'swltab' }, el('div', { class: 'swlhead' }, 'Paramètres de sélection de QSO'),
    el('div', { class: 'swlgrid' },
      el('span', { class: 'lbl big2' }, "QSO's  du:"), el('div', { class: 'pair' }, dFrom, tFrom), el('span', { class: 'lbl' }, 'jusqu’au:'), el('div', { class: 'pair' }, dTo, tTo),
      el('span', { class: 'lbl top' }, 'Bandes:', allNone(lstB)), lstB, el('span', { class: 'lbl top' }, 'Modes:', allNone(lstM)), lstM,
      el('span', { class: 'lbl top' }, 'Mes QTH’s:', allNone(lstQ)), el('div', { class: 'span3' }, lstQ)));
  // ---- onglets 2 à 4 : tableaux
  const COLSW = [['id', 'N°'], ['qso_date', 'Date', fmtDate], ['time_on', 'Heure', (t) => (t || '').slice(0, 5)], ['call', 'Indicatif'], ['band', 'Bande'], ['freq', 'Frequ', fmtFreq], ['mode', 'Mode'],
    ['rst_sent', 'RST env.'], ['rst_rcvd', 'RST reçu'], ['name', 'Opérateur'], ['qth', 'QTH'], ['gridsquare', 'Locator'], ['country', 'Pays'], ['lotw_status', 'LoTW'], ['station_callsign', 'Station']];
  const table = (rows) => el('table', { class: 'grid swlgrid2' }, el('thead', {}, el('tr', {}, COLSW.map(([, l]) => el('th', {}, l)))),
    el('tbody', {}, rows.map((q) => el('tr', {}, COLSW.map(([k, , f]) => el('td', { class: k === 'call' ? 'call' : '' }, f ? f(q[k]) : q[k] ?? ''))))));
  const tab2 = el('div', { class: 'swltab' }, el('div', { class: 'msg' }, 'Cliquez sur Lecture pour lister les QSO de la base source qui répondent aux critères.'));
  const tab3 = el('div', { class: 'swltab' }, el('div', { class: 'msg' }, 'Cliquez sur Lecture : cet onglet montre les QSO qui seront ajoutés au carnet ouvert (ceux qui y sont déjà sont écartés).'));
  const tab4 = el('div', { class: 'swltab' }, el('div', { class: 'msg' }, 'Aucune erreur.'));
  const panes = [["Sélection des paramètres", tab1], ["QSO's à importer dans la BD Source", tab2], ["QSO's à importer dans la BD dest. (contrôle)", tab3], ['Liste des erreurs', tab4]];
  const pane = el('div', { class: 'swlpane' });
  const tabs = el('div', { class: 'tabs swltabs' });
  const show = (k) => { pane.replaceChildren(panes[k][1]); tabs.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', i === k)); };
  panes.forEach(([lab], k) => tabs.append(el('button', { onclick: () => show(k) }, lab)));
  show(0);
  // ---- source
  const applyInfo = (src) => {
    fname.value = src ? `${src.name}${src.info ? `   —   ${src.info.total.toLocaleString('fr-BE')} QSO du ${fmtDate(src.info.from)} au ${fmtDate(src.info.to)}` : ''}` : '';
    if (!src || !src.info) { [lstB, lstM, lstQ].forEach((b) => b.replaceChildren()); return; }
    const I = src.info;
    dFrom.value = I.from || ''; dTo.value = I.to || ''; tFrom.value = '00:00'; tTo.value = '23:59';
    fill(lstB, I.bands, (b) => `${b.name}  (${b.n.toLocaleString('fr-BE')})`);
    fill(lstM, I.modes, (m) => `${m.name}  (${m.n.toLocaleString('fr-BE')})`);
    fill(lstQ, I.myqth.length ? I.myqth : [{ id: '', station: '(aucun QTH station)', n: 0 }], (q) => `${q.station || ''}  ${q.call || ''}  ${q.grid || ''}  ${q.qth ? '— ' + q.qth : ''}  (${q.n.toLocaleString('fr-BE')})`);
  };
  applyInfo(st.source);
  const poll = (onDone) => {
    const t = setInterval(async () => {
      const s = await api('/api/swl').catch(() => null); if (!s || !s.job) return;
      const j = s.job;
      if (j.phase === 'erreur') { clearInterval(t); setP(0, 'Erreur'); status.textContent = 'Erreur : ' + j.error; busy(false); return; }
      if (j.phase !== 'terminé') { setP(j.pct || 0, j.text || `${j.action === 'lecture' ? 'Lecture' : j.action === 'import' ? 'Import' : 'Analyse'} : ${j.pct || 0}%${j.n ? ` (${j.n.toLocaleString('fr-BE')} QSO)` : ''}`, !j.pct); return; }
      clearInterval(t); setP(100, '100%'); busy(false); st = s; onDone(s, j);
    }, 400);
  };
  const btnLect = el('button', { onclick: () => run('read') }, el('span', { 'aria-hidden': 'true' }, '📄 '), 'Lecture');
  const btnImp = el('button', { class: 'ok', onclick: () => run('import') }, el('span', { 'aria-hidden': 'true' }, '📥 '), 'Importe');
  const busy = (b) => { btnLect.disabled = btnImp.disabled = searchBtn.disabled = b; };
  pick.addEventListener('change', () => {
    const f = pick.files[0]; if (!f) return;
    busy(true); applyInfo(null); fname.value = f.name; setP(0);
    const x = new XMLHttpRequest();
    x.open('POST', '/api/swl/source?name=' + encodeURIComponent(f.name));
    x.upload.onprogress = (e) => { if (e.lengthComputable) setP(Math.round((e.loaded / e.total) * 100), `Envoi de ${f.name} : ${Math.round((e.loaded / e.total) * 100)}%`); };
    x.onload = () => {
      let r = {}; try { r = JSON.parse(x.responseText); } catch (_) {}
      if (x.status !== 200) { busy(false); setP(0, 'Erreur'); status.textContent = 'Erreur : ' + (r.error || x.status); return; }
      status.textContent = f.name.toLowerCase().endsWith('.mdb') ? 'Conversion de la base Access en SQL sur le serveur…' : 'Analyse de la base…';
      poll((s, j) => { applyInfo(s.source); status.textContent = `Base source chargée : choisissez les critères puis cliquez sur Lecture.${j.warnings && j.warnings.length ? ' Remarques : ' + j.warnings.join(' ; ') : ''}`; });
    };
    x.onerror = () => { busy(false); status.textContent = 'Erreur réseau pendant l’envoi.'; };
    x.send(f); pick.value = '';
  });
  const filter = () => ({
    from: dFrom.value ? `${dFrom.value} ${(tFrom.value || '00:00')}:00` : null, to: dTo.value ? `${dTo.value} ${(tTo.value || '23:59')}:59` : null,
    bands: chosen(lstB), modes: chosen(lstM), myqth: chosen(lstQ),
  });
  const run = async (what) => {
    if (!st.source || !st.source.info) return alertWin('Choisissez d’abord la base source avec recherche...');
    const go = async () => {
      busy(true); setP(0, what === 'read' ? 'Lecture…' : 'Import…', true);
      try { await jpost(what === 'read' ? '/api/swl/read' : '/api/swl/import', { filter: filter() }); } catch (e) { busy(false); setP(0, 'Erreur'); status.textContent = 'Erreur : ' + e.message; return; }
      poll((s, j) => {
        const r = j.result;
        if (what === 'read') {
          tab2.replaceChildren(el('div', { class: 'swlcount' }, `${r.selected.toLocaleString('fr-BE')} QSO de la base source répondent aux critères` + (r.sampleSrc.length < r.selected - r.bad ? ` (les ${r.sampleSrc.length} premiers affichés)` : '')), table(r.sampleSrc));
          tab3.replaceChildren(el('div', { class: 'swlcount' }, `${r.toImport.toLocaleString('fr-BE')} QSO seront ajoutés au carnet ${s.dest.carnet}` + (r.already ? ` — ${r.already.toLocaleString('fr-BE')} déjà présents écartés` : '') + (r.sampleDst.length < r.toImport ? ` (les ${r.sampleDst.length} premiers affichés)` : '')), table(r.sampleDst));
          tab4.replaceChildren(r.errors.length ? el('table', { class: 'grid swlgrid2' }, el('thead', {}, el('tr', {}, ['N°', 'Indicatif', 'Date', 'Heure', 'Erreur'].map((h) => el('th', {}, h)))),
            el('tbody', {}, r.errors.map((e) => el('tr', {}, el('td', {}, e.nr), el('td', {}, e.call), el('td', {}, fmtDate(e.date)), el('td', {}, hhmmss(e.time)), el('td', {}, e.reason))))) : el('div', { class: 'msg' }, 'Aucune erreur.'));
          tabs.children[3].classList.toggle('hot', r.errors.length > 0);
          status.textContent = `Lecture : ${r.selected.toLocaleString('fr-BE')} QSO sélectionnés, ${r.toImport.toLocaleString('fr-BE')} à importer, ${r.already.toLocaleString('fr-BE')} déjà dans ${s.dest.carnet}, ${r.errors.length} erreurs. Cliquez sur Importe pour les ajouter.`;
          show(2);
        } else {
          status.textContent = `Import terminé dans ${j.carnet} : ${r.n.toLocaleString('fr-BE')} QSO ajoutés` + (r.skipped ? `, ${r.skipped.toLocaleString('fr-BE')} déjà présents écartés` : '') + (r.bad ? `, ${r.bad} erreurs (voir la liste)` : '') + (r.dup ? `, ${r.dup} renumérotés` : '') + '.';
          S.page = 0; load();
        }
      });
    };
    if (what === 'import') {
      const s = await api('/api/swl');
      confirmWin(`Importer dans le carnet ouvert ${s.dest.carnet} les QSO de ${st.source.name} qui répondent aux critères ? Les QSO déjà présents sont écartés.`, 'Oui, importer', go);
    } else go();
  };
  const searchBtn = el('button', { onclick: () => pick.click() }, 'recherche...');
  const closeSrc = el('button', { class: 'xbtn', title: 'Fermer la base source', 'aria-label': 'Fermer la base source', onclick: async () => { try { await api('/api/swl/source', { method: 'DELETE' }); } catch (_) {} st = await api('/api/swl'); applyInfo(null); setP(0); status.textContent = 'Critères de sélection pour déterminer les QSOs à importer'; } }, '✖');
  const dxBtn = el('button', { title: 'Numéros DXCC officiels pris dans Swlctry.mdb de Swisslog', onclick: () => dxPick.click() }, `Numéros DXCC… ${st.dxcc ? '(' + st.dxcc + ')' : ''}`);
  const dxPick = el('input', { type: 'file', accept: '.mdb,.MDB,.sqlite', hidden: true });
  dxPick.addEventListener('change', async () => {
    const f = dxPick.files[0]; if (!f) return;
    status.textContent = 'Lecture des numéros DXCC de ' + f.name + '…';
    try { const r = await api('/api/import-swisslog/dxcc', { method: 'POST', body: f }); dxBtn.textContent = `Numéros DXCC… (${r.dxcc})`; status.textContent = `${r.dxcc} numéros DXCC repris de ${f.name}.`; }
    catch (e) { status.textContent = 'Erreur : ' + e.message; }
    dxPick.value = '';
  });
  const body = el('div', { class: 'swlwin' },
    el('div', { class: 'swltop' }, closeSrc, el('span', { class: 'lbl' }, 'Source BD :'), fname, searchBtn, pick, el('span', { class: 'sep' }), dxBtn, dxPick,
      el('span', { class: 'hint' }, `Destination : ${st.dest.carnet}`)),
    tabs, pane,
    el('div', { class: 'swlprog' }, el('span', { class: 'lbl' }, 'Progression:'), pbar),
    el('div', { class: 'wbtns left' }, btnLect, btnImp, el('button', { onclick: () => alertWin('1. recherche... : choisissez la base Swisslog (.mdb, ou .sqlite déjà convertie) ; le serveur la convertit en SQL. 2. Réglez la période, les bandes, les modes et vos QTH. 3. Lecture : contrôle sans rien écrire (onglets 2 à 4). 4. Importe : ajoute les QSO au carnet ouvert ; ceux déjà présents sont écartés (un QSO présent plusieurs fois dans la source est gardé autant de fois). Dans un carnet vide, les N° record Swisslog sont conservés. « Numéros DXCC… » : envoyez une fois Swlctry.mdb pour avoir les numéros DXCC officiels.') }, 'Aide')),
    status);
  const d = $('#desk');
  makeWin('swl', "Importation QSO's — BD SWISSLOG", body, { w: d.clientWidth, h: d.clientHeight, x: 0, y: 0 });
  if (!st.mdbtools) status.textContent = 'Attention : mdbtools / sqlite3 absents du serveur, seules les bases .sqlite déjà converties sont acceptées (sudo apt install -y mdbtools sqlite3).';
  if (st.job && !['terminé', 'erreur'].includes(st.job.phase)) { busy(true); poll((s) => applyInfo(s.source)); }
}

// ---------------------------------------------------------------- import CSV / Texte / Cabrillo / dBase / Access : correspondance des colonnes
const MAP_FIELDS = [['call', 'Indicatif'], ['qso_date', 'Date'], ['time_on', 'Heure (début)'], ['time_off', 'Heure (fin)'], ['band', 'Bande'], ['freq', 'Fréquence'],
  ['mode', 'Mode'], ['submode', 'Sous-mode (FT4, FT2…)'], ['rst_sent', 'RST envoyé'], ['rst_rcvd', 'RST reçu'], ['stx', 'N° envoyé (contest)'], ['srx', 'N° reçu (contest)'],
  ['name', 'Opérateur (nom)'], ['qth', 'QTH'], ['gridsquare', 'QTH-Locator'], ['cont', 'Continent'], ['country', 'Pays'], ['dxcc', 'DXCC (numéro)'], ['cqz', 'WAZ'], ['ituz', 'ITU'],
  ['iota', 'IOTA'], ['wwff', 'WWFF'], ['pota_ref', 'POTA'], ['sota_ref', 'SOTA'], ['state', 'Région'], ['cnty', 'S/Région'],
  ['qsl_sent', 'QSL envoyée (O/N)'], ['qsl_rcvd', 'QSL reçue (O/N)'], ['lotw_sent', 'LoTW envoyé'], ['lotw_rcvd', 'LoTW reçu'], ['eqsl_sent', 'eQSL envoyée'], ['eqsl_rcvd', 'eQSL reçue'],
  ['qsl_via', 'QSL Manager'], ['comment', 'Commentaire'], ['prop_mode', 'Mode prop.'], ['sat_name', 'Satellite'], ['tx_pwr', 'Puissance'], ['contest_id', 'Contest'],
  ['station_callsign', 'Indicatif station'], ['operator', 'Opérateur station'], ['my_grid', 'Mon locator'], ['my_sig_info', 'Ma référence (château, parc…)']];
const noAcc = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const GUESS = {
  call: ['call', 'indicatif', 'callsign', 'lcall', 'dx', 'station'], qso_date: ['qsodate', 'date', 'ldate', 'datum', 'dateon'], time_on: ['timeon', 'time', 'heure', 'ltime', 'utc', 'heuredebut', 'start', 'debut'],
  time_off: ['timeoff', 'heurefin', 'fin', 'ldureation', 'lduration', 'end'], band: ['band', 'bande'], freq: ['freq', 'frequ', 'frequence', 'frequency', 'qrg', 'lqrg', 'mhz', 'khz'], mode: ['mode'], submode: ['submode'],
  rst_sent: ['rstsent', 'rstenvoye', 'rste', 'rsts', 'lrsts', 'sent', 'rst_s', 'his'], rst_rcvd: ['rstrcvd', 'rstrecu', 'rstr', 'lrstr', 'rcvd', 'recu', 'my'], stx: ['stx', 'nrenvoye', 'srtx', 'serialsent', 'lrstsnr'],
  srx: ['srx', 'nrrecu', 'serialrcvd', 'lrstrnr'], name: ['name', 'nom', 'operateur', 'loperator', 'firstname'], qth: ['qth', 'city', 'ville', 'pqth'], gridsquare: ['gridsquare', 'grid', 'locator', 'qthlocator', 'loc'],
  cont: ['cont', 'continent'], country: ['country', 'pays'], dxcc: ['dxcc'], cqz: ['cqz', 'waz', 'cqzone', 'cq'], ituz: ['ituz', 'itu', 'ituzone'], iota: ['iota'], wwff: ['wwff', 'wwffref'], pota_ref: ['pota', 'potaref'],
  sota_ref: ['sota', 'sotaref'], state: ['state', 'region'], cnty: ['cnty', 'county', 'sousregion', 'sregion'], qsl_sent: ['qslsent', 'qsls', 'qslenvoyee'], qsl_rcvd: ['qslrcvd', 'qslr', 'qslrecue'],
  lotw_sent: ['lotwsent', 'lotwqslsent', 'lotwenvoi'], lotw_rcvd: ['lotwrcvd', 'lotwqslrcvd', 'lotwrecu'], eqsl_sent: ['eqslsent', 'eqslqslsent', 'eqslenvoi'], eqsl_rcvd: ['eqslrcvd', 'eqslqslrcvd', 'eqslrecue'],
  qsl_via: ['qslvia', 'qslmanager', 'manager', 'via', 'lqslmgr'], comment: ['comment', 'commentaire', 'remarque', 'note', 'notes', 'lnote'], prop_mode: ['propmode', 'modeprop'], sat_name: ['satname', 'satellite', 'nomsatel'],
  tx_pwr: ['txpwr', 'power', 'puissance', 'pwr'], contest_id: ['contestid', 'contest'], station_callsign: ['stationcallsign', 'mycall', 'indicatifstation'], operator: ['operator'], my_grid: ['mygridsquare', 'mygrid', 'monlocator'], my_sig_info: ['mysiginfo', 'mareference'],
};
function guessField(h) { const n = noAcc(h); for (const [f, keys] of Object.entries(GUESS)) if (keys.includes(n)) return f; return ''; }
function decodeText(buf) { const u = new TextDecoder('utf-8').decode(buf); return u.includes('�') ? new TextDecoder('windows-1252').decode(buf) : u.replace(/^﻿/, ''); }
function parseCsv(text, delim) {
  if (!delim) { const first = text.split(/\r?\n/, 1)[0]; const c = { ';': (first.match(/;/g) || []).length, ',': (first.match(/,/g) || []).length, '\t': (first.match(/\t/g) || []).length, '|': (first.match(/\|/g) || []).length }; delim = Object.entries(c).sort((a, b) => b[1] - a[1])[0][0]; }
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; continue; }
    if (ch === '"' && cur === '') { q = true; continue; }
    if (ch === delim) { row.push(cur); cur = ''; continue; }
    if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.length > 1 || row[0] !== '') rows.push(row); row = []; continue; }
    cur += ch;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return { delim, rows };
}
function parseDbf(buf) {
  const dv = new DataView(buf); const n = dv.getUint32(4, true), hlen = dv.getUint16(8, true), rlen = dv.getUint16(10, true);
  const dec = new TextDecoder('windows-1252'); const fields = [];
  for (let o = 32; o < hlen - 1 && dv.getUint8(o) !== 0x0d; o += 32) fields.push({ name: dec.decode(new Uint8Array(buf, o, 11)).replace(/\0.*$/, '').trim(), type: String.fromCharCode(dv.getUint8(o + 11)), len: dv.getUint8(o + 16) });
  const rows = [];
  for (let r = 0; r < n; r++) {
    const base = hlen + r * rlen; if (base + rlen > buf.byteLength) break;
    if (dv.getUint8(base) === 0x2a) continue; // enregistrement effacé
    let o = base + 1; const row = [];
    for (const f of fields) { let v = dec.decode(new Uint8Array(buf, o, f.len)).trim(); if (f.type === 'D' && /^\d{8}$/.test(v)) v = `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`; if (f.type === 'L') v = /^[YyTt]$/.test(v) ? 'Y' : /^[NnFf]$/.test(v) ? 'N' : ''; row.push(v); o += f.len; }
    rows.push(row);
  }
  return { header: fields.map((f) => f.name), rows };
}
const CBR_MODE = { PH: 'SSB', SSB: 'SSB', CW: 'CW', RY: 'RTTY', RTTY: 'RTTY', FM: 'FM', AM: 'AM', DG: 'DIGI', FT8: 'FT8', FT4: 'FT4', PSK: 'PSK31' };
const CBR_BAND = { 50: '6m', 70: '4m', 144: '2m', 222: '1.25m', 432: '70cm', 902: '33cm', '1.2G': '23cm', '2.3G': '13cm', '3.4G': '9cm', '5.7G': '6cm', '10G': '3cm', '24G': '1.25cm' };
function parseCabrillo(text) {
  const head = { contest: '', call: '' }; const rows = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z-]+):\s*(.*)$/i); if (!m) continue;
    const tag = m[1].toUpperCase(), val = m[2].trim();
    if (tag === 'CONTEST') head.contest = val; else if (tag === 'CALLSIGN') head.call = val.toUpperCase();
    if (tag !== 'QSO' && tag !== 'X-QSO') continue;
    const t = val.split(/\s+/); if (t.length < 7) continue;
    const [fq, mo, date, time, mycall, ...rest] = t;
    let r = rest; if (r.length % 2 === 0 && /^[01]$/.test(r[r.length - 1])) r = r.slice(0, -1); // n° d'émetteur
    const mid = Math.floor(r.length / 2);
    const sent = r.slice(0, mid), call = r[mid], rcvd = r.slice(mid + 1);
    const isRst = (x) => /^[1-5][1-9][1-9]?$/.test(x || '');
    const khz = /^\d+(\.\d+)?$/.test(fq) && +fq >= 1000 ? fq : '';
    rows.push([khz, khz ? '' : (CBR_BAND[fq] || ''), CBR_MODE[mo.toUpperCase()] || mo.toUpperCase(), date, time, (mycall || head.call).toUpperCase(),
      isRst(sent[0]) ? sent[0] : '', (isRst(sent[0]) ? sent.slice(1) : sent).join(' '), (call || '').toUpperCase(), isRst(rcvd[0]) ? rcvd[0] : '', (isRst(rcvd[0]) ? rcvd.slice(1) : rcvd).join(' '), head.contest]);
  }
  return { header: ['freq', 'band', 'mode', 'qso_date', 'time_on', 'station_callsign', 'rst_sent', 'stx', 'call', 'rst_rcvd', 'srx', 'contest_id'], rows };
}
const FILE_KINDS = {
  ADIF: { accept: '.adi,.adif,.ADI,.ADIF,.txt', types: 'ADIF (*.ADI, *.ADIF)' },
  Cabrillo: { accept: '.log,.cbr,.LOG,.CBR,.txt', types: 'Cabrillo (*.LOG, *.CBR)' },
  CSV: { accept: '.csv,.CSV,.txt', types: 'CSV (*.CSV)' },
  Access: { accept: '.mdb,.MDB,.dbf,.DBF,.db,.DB', types: 'Access (*.MDB), dBase (*.DBF), Paradox (*.DB)' },
  Texte: { accept: '.txt,.TXT,.csv,.tsv,.prn', types: 'Texte (*.TXT, *.CSV, *.TSV, *.PRN)' },
};
const pickFile = (accept, kind) => winFileImport(kind === 'Access/DBase/Paradox' ? 'Access' : kind);
// même fenêtre pour tous les types de fichiers, comme dans Swisslog
function winFileImport(kind) {
  const K = FILE_KINDS[kind] || FILE_KINDS.ADIF;
  const id = 'imp-' + kind;
  if (wins.has(id)) return makeWin(id);
  const file = el('input', { type: 'file', accept: K.accept, 'aria-label': 'Fichier ' + kind });
  const dup = el('input', { type: 'checkbox', checked: true });
  const table = el('select', { 'aria-label': 'Table' });
  const tableRow = el('label', { style: 'grid-column:span 4', hidden: true }, 'Table', table);
  const colsBtn = el('button', { hidden: true, onclick: () => openCols() }, 'Colonnes…');
  const bar = el('div', { class: 'pbar', hidden: true }, el('div', { class: 'pfill' }));
  const out = el('div', { class: 'msg', 'aria-live': 'polite' }, kind === 'ADIF' ? 'Exportez votre log en ADIF (Swisslog, JTDX, WSJT-X…), puis choisissez le fichier ici.' : `Choisissez un fichier ${K.types}.`);
  const setP = (pct, busy) => { bar.hidden = false; bar.firstChild.style.width = pct + '%'; bar.classList.toggle('busy', !!busy); };
  let src = null, custom = null, mdbToken = null;
  const ext = () => (file.files[0] ? file.files[0].name.toLowerCase().split('.').pop() : '');
  const isCols = () => kind !== 'ADIF' && !(kind === 'Cabrillo' || (src && src.kind === 'Cabrillo'));
  async function loadSrc() {
    const f = file.files[0]; if (!f) return null;
    const e = ext();
    if (kind === 'ADIF') return null;
    if (e === 'db') throw new Error('Les tables Paradox (.db) ne peuvent pas être lues ici : exportez-les en dBase (.dbf) ou en CSV depuis le logiciel d’origine.');
    if (e === 'mdb') {
      if (!table.value) throw new Error('Choisissez la table.');
      out.textContent = `Lecture de la table ${table.value}…`;
      const res = await fetch(`/api/mdb/table?token=${mdbToken}&name=${encodeURIComponent(table.value)}`);
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.status);
      const p = parseCsv(await res.text(), ',');
      return { name: `${f.name} › ${table.value}`, kind: 'Access', header: p.rows[0] || [], rows: p.rows.slice(1) };
    }
    const buf = await f.arrayBuffer();
    if (e === 'dbf') { const d = parseDbf(buf); return { name: f.name, kind: 'dBase', header: d.header, rows: d.rows }; }
    const text = decodeText(buf);
    if (kind === 'Cabrillo' || /^\s*START-OF-LOG:/im.test(text.slice(0, 2000))) { const d = parseCabrillo(text); if (!d.rows.length) throw new Error('Aucune ligne « QSO: » : est-ce bien un fichier Cabrillo ?'); return { name: f.name, kind: 'Cabrillo', header: d.header, rows: d.rows, fixed: true }; }
    const p = parseCsv(text); if (!p.rows.length) throw new Error('Fichier vide.');
    return { name: f.name, kind: kind === 'Texte' ? 'Texte' : 'CSV', header: p.rows[0], rows: p.rows.slice(1), delim: p.delim };
  }
  file.addEventListener('change', async () => {
    src = null; custom = null; mdbToken = null; tableRow.hidden = true; colsBtn.hidden = true; bar.hidden = true;
    const f = file.files[0]; if (!f) return;
    try {
      if (ext() === 'mdb') {
        out.textContent = `Envoi de ${f.name} au serveur…`;
        const r = await api('/api/mdb/open', { method: 'POST', body: f });
        mdbToken = r.token;
        table.replaceChildren(...r.tables.map((t) => el('option', { value: t }, t)));
        const best = r.tables.find((t) => /^LOGBOOK$/i.test(t)) || r.tables.find((t) => /log|qso/i.test(t)); if (best) table.value = best;
        tableRow.hidden = false; colsBtn.hidden = false;
        out.textContent = `${f.name} : ${r.tables.length} tables. Choisissez la table des QSO, puis Importer.`;
        return;
      }
      if (kind !== 'ADIF') {
        src = await loadSrc();
        const m = autoMap(src);
        colsBtn.hidden = !isCols();
        out.textContent = `${src.rows.length.toLocaleString('fr-BE')} QSO lus dans ${f.name}.` + (isCols() && (!m.includes('call') || !m.includes('qso_date')) ? ' Les colonnes Indicatif et Date n’ont pas été reconnues : cliquez sur Colonnes… pour les indiquer.' : '');
      }
    } catch (e) { out.textContent = 'Erreur : ' + e.message; }
  });
  table.addEventListener('change', () => { src = null; custom = null; });
  async function openCols() {
    try { if (!src) src = await loadSrc(); if (!src) return; } catch (e) { out.textContent = 'Erreur : ' + e.message; return; }
    winMap(src, { map: custom && custom.map, dfmt: custom && custom.dfmt, funit: custom && custom.funit, onOk: (c) => { custom = c; out.textContent = `Correspondance des colonnes enregistrée pour ${src.name}. Cliquez sur Importer.`; } });
  }
  const go = el('button', { class: 'primary', onclick: async () => {
    const f = file.files[0];
    if (!f) { out.textContent = 'Choisissez un fichier.'; return; }
    go.disabled = true; file.disabled = true;
    const done = () => { go.disabled = false; file.disabled = false; bar.classList.remove('busy'); };
    if (kind === 'ADIF') {
      const mo = (f.size / 1048576).toFixed(1); setP(0); out.textContent = `Envoi de ${f.name} (${mo} Mo) : 0 %`;
      const x = new XMLHttpRequest();
      x.open('POST', '/api/import-adif' + (dup.checked ? '' : '?dup=keep'));
      x.upload.onprogress = (e) => { if (e.lengthComputable) { const p = Math.round((e.loaded / e.total) * 100); setP(p); out.textContent = `Envoi de ${f.name} (${mo} Mo) : ${p} %`; } };
      x.upload.onload = () => { setP(100, true); out.textContent = 'Fichier reçu par le serveur : lecture et enregistrement des QSO…'; };
      x.onload = () => {
        done(); let r = {}; try { r = JSON.parse(x.responseText); } catch (_) {}
        if (x.status !== 200) { out.textContent = 'Erreur : ' + (r.error || x.status + ' ' + x.statusText); return; }
        out.textContent = `Terminé : ${r.read} QSO lus, ${r.added} ajoutés` + (r.dup ? `, ${r.dup} déjà présents dans le carnet` : '') + (r.bad ? `, ${r.bad} incomplets (sans indicatif ou date)` : '') +
          (r.multi ? `. Le fichier contient ${r.multi} QSO en plusieurs exemplaires (même indicatif, date, heure, bande et mode) : ils sont tous gardés.` : '.');
        S.page = 0; load();
      };
      x.onerror = () => { done(); out.textContent = 'Erreur réseau pendant l’envoi : réessayez.'; };
      x.send(f);
      return;
    }
    try {
      if (!src) src = await loadSrc();
      const c = custom || { map: autoMap(src), dfmt: 'auto', funit: 'auto' };
      if (!c.map.includes('call') || !c.map.includes('qso_date')) { done(); out.textContent = 'Les colonnes Indicatif et Date n’ont pas été reconnues : indiquez-les avec Colonnes…'; return openCols(); }
      setP(0);
      const r = await sendRows(src.rows, makeConverter(c.map, c.dfmt, c.funit), dup.checked, (n, t) => { setP(Math.round((n / Math.max(1, t)) * 100)); out.textContent = `Import : ${n.toLocaleString('fr-BE')} / ${t.toLocaleString('fr-BE')} QSO`; });
      out.replaceChildren(importSummary(r)); S.page = 0; load();
    } catch (e) { out.textContent = 'Erreur : ' + e.message; }
    done();
  } }, 'Importer');
  makeWin(id, `${TR_('Importer un fichier')} ${kind === 'Access' ? 'Access / dBase / Paradox' : kind}`, el('div', {}, el('div', { class: 'form' },
    el('label', { style: 'grid-column:span 4' }, 'Fichier ' + (kind === 'Access' ? 'Access / dBase' : kind), file),
    el('div', { style: 'grid-column:span 4', class: 'hint' }, 'Types de fichiers : ' + K.types), tableRow,
    el('label', { style: 'grid-column:span 4;flex-direction:row;align-items:center;gap:8px' }, dup, 'Ne pas réimporter les QSO déjà présents dans le carnet')), bar, out,
    el('div', { class: 'wbtns' }, colsBtn, go, el('button', { onclick: () => closeWin(id) }, 'Fermer'))), { w: 600, x: 200, y: 60 });
}
function parseDateStr(v, fmt) {
  v = String(v || '').trim(); if (!v) return null;
  let m;
  if ((fmt === 'auto' || fmt === 'ymd') && (m = v.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  if ((fmt === 'auto' || fmt === 'ymd') && (m = v.match(/^(\d{4})(\d{2})(\d{2})/))) return `${m[1]}-${m[2]}-${m[3]}`;
  if ((m = v.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/))) {
    let [, a, b, y] = m; if (y.length === 2) y = (+y > 50 ? '19' : '20') + y;
    const [d, mo] = fmt === 'mdy' ? [b, a] : [a, b];
    return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  return null;
}
function parseTimeStr(v) {
  v = String(v || '').trim(); if (!v) return null;
  let m = v.match(/(?:^|[ T])(\d{1,2}):(\d{2})(?::(\d{2}))?/); if (m) return `${m[1].padStart(2, '0')}:${m[2]}:${m[3] || '00'}`;
  m = v.match(/^(\d{2})(\d{2})(\d{2})?$/); if (m) return `${m[1]}:${m[2]}:${m[3] || '00'}`;
  return null;
}
// conversion d'une ligne (tableau de valeurs) selon la correspondance map[i] = champ du carnet
function makeConverter(map, dfmt = 'auto', funit = 'auto') {
  return (r) => {
    const q = {};
    map.forEach((f, i) => { const v = r[i]; if (!f || v === undefined || String(v).trim() === '') return; q[f] = String(v).trim(); });
    if (q.qso_date) { if (!q.time_on) { const t = parseTimeStr(q.qso_date); if (t && t !== '00:00:00') q.time_on = t; } q.qso_date = parseDateStr(q.qso_date, dfmt); }
    for (const k of ['time_on', 'time_off']) if (q[k]) q[k] = parseTimeStr(q[k]);
    if (q.freq) { let n = parseFloat(String(q.freq).replace(/\s/g, '').replace(',', '.')); if (Number.isFinite(n)) { if (funit === 'mhz' || (funit === 'auto' && n < 1000)) n *= 1000; else if (funit === 'hz') n /= 1000; q.freq = Math.round(n * 1000) / 1000; } else delete q.freq; }
    if (q.submode) { if (!q.mode || /^(MFSK|DATA|DIGI)$/i.test(q.mode)) q.mode = q.submode; delete q.submode; }
    return q;
  };
}
const autoMap = (src) => { const used = new Set(); return src.header.map((h) => { let g = src.fixed ? String(h) : guessField(h); if (used.has(g)) g = ''; if (g) used.add(g); return g; }); };
// envoi des lignes converties en morceaux ; onProgress(fait, total)
async function sendRows(rows, convert, skipDup, onProgress) {
  const session = 'imp' + Date.now().toString(36), N = 2000; let r = {};
  for (let o = 0; o < rows.length || o === 0; o += N) {
    const part = rows.slice(o, o + N).map(convert), final = o + N >= rows.length;
    r = await jpost('/api/import-rows', { session, rows: part, offset: o, final, skipDup });
    onProgress(Math.min(rows.length, o + part.length), rows.length);
    if (final) break;
  }
  return r;
}
const importSummary = (r) => el('div', {}, el('div', {}, el('strong', {}, 'Terminé : '), `${r.added.toLocaleString('fr-BE')} QSO ajoutés au carnet ${S.info.db}` + (r.dup ? `, ${r.dup.toLocaleString('fr-BE')} déjà présents écartés` : '') +
  (r.bad ? `, ${r.bad} lignes refusées` : '') + (r.multi ? ` ; ${r.multi} QSO en plusieurs exemplaires gardés` : '') + '.'),
  ...(r.errors && r.errors.length ? [el('details', {}, el('summary', {}, `Liste des erreurs (${r.errors.length})`), el('table', { class: 'mini-table' }, el('tr', {}, ['Ligne', 'Indicatif', 'Date', 'Erreur'].map((h) => el('th', {}, h))),
    r.errors.map((e) => el('tr', {}, el('td', {}, e.line + 1), el('td', {}, e.call), el('td', {}, e.date), el('td', {}, e.reason)))))] : []));
function winMap(src, opts = {}) {
  closeWin('map');
  const cols = src.header.map((h, i) => ({ h: String(h || `Colonne ${i + 1}`), i }));
  const sel = {};
  const grid = el('div', { class: 'mapgrid' });
  const sample = (i) => src.rows.slice(0, 3).map((r) => r[i]).filter((x) => x !== undefined && x !== '').join(' | ');
  const fieldOpts = [['', '(ignorer)'], ...MAP_FIELDS];
  const init = opts.map || autoMap(src);
  for (const c of cols) {
    const g = init[c.i] || '';
    sel[c.i] = el('select', { 'aria-label': 'Champ pour ' + c.h }, fieldOpts.map(([k, l]) => el('option', { value: k, selected: k === g }, l)));
    sel[c.i].addEventListener('change', preview);
    grid.append(el('span', { class: 'mono maph' }, c.h), el('span', { class: 'hint mapsample' }, sample(c.i)), sel[c.i]);
  }
  const dfmt = el('select', { 'aria-label': 'Format des dates' }, [['auto', 'automatique (AAAA-MM-JJ, AAAAMMJJ ou JJ/MM/AAAA)'], ['dmy', 'JJ/MM/AAAA (européen)'], ['mdy', 'MM/JJ/AAAA (américain)'], ['ymd', 'AAAA-MM-JJ']].map(([v, l]) => el('option', { value: v, selected: v === (opts.dfmt || 'auto') }, l)));
  const funit = el('select', { 'aria-label': 'Unité des fréquences' }, [['auto', 'automatique (MHz si < 1000, sinon kHz)'], ['mhz', 'MHz'], ['khz', 'kHz'], ['hz', 'Hz']].map(([v, l]) => el('option', { value: v, selected: v === (opts.funit || 'auto') }, l)));
  const skip = el('input', { type: 'checkbox', checked: true });
  [dfmt, funit].forEach((c) => c.addEventListener('change', preview));
  const prev = el('div', { class: 'mapprev' });
  const pfill = el('div', { class: 'pfill' }), ptxt = el('span', { class: 'ptxt' }, '0%');
  const pbar = el('div', { class: 'pbar big' }, pfill, ptxt);
  const out = el('div', { class: 'msg', 'aria-live': 'polite' }, `${src.rows.length.toLocaleString('fr-BE')} lignes lues dans ${src.name}${src.delim ? ` (séparateur « ${src.delim === '\t' ? 'tabulation' : src.delim} »)` : ''}. Vérifiez la correspondance des colonnes, puis Importe.`);
  const convert = (r) => makeConverter(cols.map((c) => sel[c.i].value), dfmt.value, funit.value)(r);
  function preview() {
    const show = ['call', 'qso_date', 'time_on', 'band', 'freq', 'mode', 'rst_sent', 'rst_rcvd', 'name', 'qth', 'gridsquare'];
    const rows = src.rows.slice(0, 8).map(convert);
    prev.replaceChildren(el('table', { class: 'mini-table' }, el('tr', {}, show.map((k) => el('th', {}, MAP_FIELDS.find((f) => f[0] === k)[1]))),
      rows.map((q) => el('tr', {}, show.map((k) => el('td', { class: (k === 'call' ? 'call ' : '') + (['call', 'qso_date'].includes(k) && !q[k] ? 'bad' : '') }, k === 'qso_date' ? fmtDate(q[k]) : k === 'freq' ? fmtFreq(q[k]) : q[k] ?? ''))))));
  }
  preview();
  const go = el('button', { class: 'ok', onclick: async () => {
    const map = cols.map((c) => sel[c.i].value);
    if (!map.includes('call') || !map.includes('qso_date')) return alertWin('Indiquez au moins les colonnes Indicatif et Date.');
    if (opts.onOk) { opts.onOk({ map, dfmt: dfmt.value, funit: funit.value }); closeWin('map'); return; }
    go.disabled = true;
    try {
      const r = await sendRows(src.rows, convert, skip.checked, (n, t) => { const p = Math.round((n / Math.max(1, t)) * 100); pfill.style.width = p + '%'; ptxt.textContent = `${p}% — ${n.toLocaleString('fr-BE')} / ${t.toLocaleString('fr-BE')}`; });
      out.replaceChildren(importSummary(r)); S.page = 0; load();
    } catch (e) { out.textContent = 'Erreur : ' + e.message; }
    go.disabled = false;
  } }, opts.onOk ? 'OK' : 'Importe');
  const body = el('div', { class: 'mapwin' },
    el('div', { class: 'sect' }, `Fichier ${src.kind} : ${src.name}`),
    el('div', { class: 'sectbox' }, el('div', { class: 'mapgridhead' }, el('span', {}, 'Colonne du fichier'), el('span', {}, 'Exemples'), el('span', {}, 'Champ du carnet')), grid),
    el('div', { class: 'sectbox grid2', style: 'margin-top:8px;border-top:1px solid #94a3b8;border-radius:10px' }, el('span', { class: 'lbl' }, 'Dates :'), dfmt, el('span', { class: 'lbl' }, 'Fréquences :'), funit,
      ...(opts.onOk ? [] : [el('span'), el('label', { class: 'chk' }, skip, ' Ne pas réimporter les QSO déjà présents dans le carnet')])),
    el('div', { class: 'sect', style: 'margin-top:8px' }, 'Aperçu des premiers QSO'), el('div', { class: 'sectbox' }, prev),
    ...(opts.onOk ? [] : [el('div', { class: 'sectbox grid2 prog' }, el('span', { class: 'lbl' }, 'Progression:'), pbar), out]),
    el('div', { class: 'wbtns left' }, go, el('button', { class: 'danger', onclick: () => closeWin('map') }, opts.onOk ? 'Annuler' : 'Fermer'),
      el('button', { onclick: () => alertWin('Chaque colonne du fichier est rangée dans le champ choisi à droite (deviné d’après son titre ; « (ignorer) » pour la laisser de côté). Indicatif et Date sont obligatoires. L’aperçu montre le résultat sur les premières lignes : une case rouge signale une valeur illisible. Les QSO sont ajoutés au carnet ouvert ; un QSO présent plusieurs fois dans le fichier est gardé autant de fois.') }, 'Aide')));
  makeWin('map', opts.onOk ? `Correspondance des colonnes — ${src.name}` : `Importation QSO's — ${src.kind}`, body, { w: 860, h: Math.min(820, $('#desk').clientHeight), x: 120, y: 0 });
}

// ---------------------------------------------------------------- Fichier : carnets, sauvegarde, restauration, compression
async function winDbs(createMode) {
  closeWin('dbs');
  const r = await api('/api/dbs');
  const name = el('input', { placeholder: 'ex. OP0P ou ON6DP-contest', maxlength: 40 });
  const msg = el('div', { class: 'msg' });
  const list = el('table', { class: 'mini-table' }, el('tr', {}, el('th', {}, 'Carnet'), el('th', {}, 'Taille'), el('th', {}, 'Modifié'), el('th', {}, '')),
    r.list.map((d) => el('tr', { class: d.name === r.current ? 'cur' : '' }, el('td', {}, d.name + (d.name === r.current ? '  (ouvert)' : '')),
      el('td', {}, fmtSize(d.size)), el('td', {}, new Date(d.mtime).toLocaleString('fr-BE')),
      el('td', {}, d.name === r.current ? '' : el('button', { class: 'primary', onclick: async () => {
        try { await jpost('/api/dbs/open', { name: d.name }); closeWin('dbs'); S.page = 0; S.filters = {}; await load(); } catch (e) { msg.textContent = 'Erreur : ' + e.message; } } }, 'Ouvre'),
      d.name === r.current ? '' : el('button', { title: TR_('Supprimer ce carnet (le fichier est mis de côté dans data/sauvegardes/carnets-supprimes)'), onclick: () => warnYesNo(`${TR_('Supprimer le carnet')} « ${d.name} »${d.qsos != null ? ` (${d.qsos.toLocaleString('fr-BE')} QSO)` : ''} ? ${TR_('Le fichier est mis de côté dans data/sauvegardes/carnets-supprimes : il reste récupérable.')}`, async () => { try { await jpost('/api/dbs/delete', { name: d.name }); winDbs(createMode); } catch (e) { msg.textContent = 'Erreur : ' + e.message; } }) }, '🗑')))));
  const create = async () => {
    try { await jpost('/api/dbs/create', { name: name.value.trim() }); closeWin('dbs'); S.page = 0; S.filters = {}; await load(); alertWin(`Nouveau carnet « ${name.value.trim()} » créé et ouvert.`); }
    catch (e) { msg.textContent = 'Erreur : ' + e.message; }
  };
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') create(); });
  makeWin('dbs', createMode ? 'Crée une nouvelle base de données carnet de trafic' : 'Ouvre la base de données du Carnet de trafic', el('div', {},
    el('div', { class: 'msg' }, list),
    el('div', { class: 'form' }, el('label', { style: 'grid-column:span 3' }, 'Nouveau carnet (nom)', name),
      el('div', { style: 'display:flex;align-items:flex-end' }, el('button', { class: 'ok', onclick: create }, 'Crée'))), msg,
    el('div', { class: 'wbtns' }, el('button', { onclick: () => closeWin('dbs') }, 'Ferme'))), { w: 620, x: 160, y: 30 });
  if (createMode) name.focus();
}
// Fichier > Sauvegarde... (même disposition que Swisslog : base de donnée / fichier de sauvegarde / progression)
async function winBackup() {
  if (wins.has('backup')) return makeWin('backup');
  const dbs = await api('/api/dbs');
  const bk = await api('/api/backups').catch(() => ({ dir: '', list: [] }));
  const stamp = (withTime) => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}` + (withTime ? `_${p(d.getHours())}${p(d.getMinutes())}` : ''); };
  const ext = () => (fmtZip.checked ? '.zip' : '.db.gz');
  const carnet = el('select', { 'aria-label': 'Base de donnée' }, dbs.list.map((d) => el('option', { value: d.name, selected: d.name === dbs.current }, `${d.name}   —   ${S.info.dbFile ? S.info.dbFile.replace(/[^/]+\.db$/, d.name + '.db') : d.name + '.db'}`)));
  const desc = el('textarea', { rows: 3, 'aria-label': 'Description', placeholder: 'ex. avant import du log 2026, avant contest…' });
  const name = el('input', { 'aria-label': 'Nom du fichier de sauvegarde', class: 'mono' });
  let nameTouched = false;
  name.addEventListener('input', () => { nameTouched = true; });
  const single = el('input', { type: 'radio', name: 'bktype', checked: true }), segm = el('input', { type: 'radio', name: 'bktype' });
  const segMo = el('select', { 'aria-label': 'Taille des segments', disabled: true }, [5, 10, 25, 50, 100].map((n) => el('option', { value: n, selected: n === 25 }, `${n} Mo`)));
  const fmtZip = el('input', { type: 'radio', name: 'bkfmt', checked: true }), fmtGz = el('input', { type: 'radio', name: 'bkfmt' });
  const dl = el('input', { type: 'checkbox', checked: true });
  const setName = (withTime) => { name.value = `${carnet.value}_${stamp(withTime)}${ext()}`; nameTouched = false; };
  setName(false);
  carnet.addEventListener('change', () => { if (!nameTouched) setName(false); });
  [fmtZip, fmtGz].forEach((r) => r.addEventListener('change', () => { name.value = name.value.replace(/\.(db\.gz|gz|zip)$/i, '') + ext(); }));
  [single, segm].forEach((r) => r.addEventListener('change', () => { segMo.disabled = !segm.checked; }));
  const pfill = el('div', { class: 'pfill' }), ptxt = el('span', { class: 'ptxt' }, '0%');
  const pbar = el('div', { class: 'pbar big' }, pfill, ptxt);
  const setP = (p, t) => { pfill.style.width = p + '%'; ptxt.textContent = t || p + '%'; };
  const out = el('div', { class: 'msg', 'aria-live': 'polite' });
  const listBox = el('div', { class: 'bklist span2', hidden: true });
  const showList = async () => {
    const r = await api('/api/backups');
    listBox.hidden = !listBox.hidden;
    listBox.replaceChildren(r.list.length ? el('table', { class: 'mini-table' }, el('tr', {}, ['Fichier', 'Carnet', 'QSO', 'Taille', 'Date', 'Description'].map((h) => el('th', {}, h))),
      r.list.map((b) => el('tr', { class: 'clk', title: 'Clic : reprendre ce nom', onclick: () => { name.value = b.name; nameTouched = true; listBox.hidden = true; } },
        el('td', { class: 'mono' }, b.name + (b.files.length > 1 ? ` (${b.files.length} segments)` : '')), el('td', {}, b.carnet || ''), el('td', {}, b.qsos != null ? b.qsos.toLocaleString('fr-BE') : ''),
        el('td', {}, fmtSize(b.size)), el('td', {}, b.mtime ? new Date(b.mtime).toLocaleString('fr-BE') : ''), el('td', {}, b.description || '')))) : el('div', { class: 'msg' }, 'Aucune sauvegarde sur le serveur pour l’instant.'));
  };
  const download = (files) => files.forEach((f, k) => setTimeout(() => { const a = el('a', { href: '/api/backups/file/' + encodeURIComponent(f), download: f }); document.body.append(a); a.click(); a.remove(); }, k * 900));
  const go = el('button', { class: 'ok', onclick: () => start(false) }, 'Sauvegarde...');
  const start = async (overwrite) => {
    out.replaceChildren(); setP(0);
    const body = { carnet: carnet.value, name: name.value.trim(), description: desc.value.trim(), segmented: segm.checked, segMo: +segMo.value, format: fmtZip.checked ? 'zip' : 'gz', overwrite };
    const r = await fetch('/api/backups', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (r.status === 409) return confirmWin(`Le fichier ${j.error ? j.error.replace(/^Le fichier | existe déjà$/g, '') : name.value} existe déjà sur le serveur. Le remplacer ?`, 'Oui, remplacer', () => start(true));
    if (!r.ok) { out.textContent = 'Erreur : ' + (j.error || r.status); return; }
    go.disabled = true; setP(1, 'Copie du carnet…');
    const poll = async () => {
      const s = await api('/api/backups/job/' + j.job).catch((e) => ({ phase: 'erreur', error: e.message }));
      if (s.phase === 'erreur') { go.disabled = false; setP(0, 'Erreur'); out.textContent = 'Erreur : ' + s.error; return; }
      if (s.phase !== 'terminé') { setP(s.pct, `${s.phase === 'copie' ? 'Copie du carnet' : s.phase === 'compression' ? 'Compression' : 'Découpage'} : ${s.pct}%`); return setTimeout(poll, 300); }
      setP(100, '100%'); go.disabled = false;
      out.replaceChildren(el('div', {}, el('strong', {}, 'Sauvegarde terminée : '), `${s.qsos.toLocaleString('fr-BE')} QSO, ${fmtSize(s.dbSize)} compressés en ${fmtSize(s.size)}.`),
        el('div', {}, `Rangée sur le serveur dans ${bk.dir}.`),
        el('div', { class: 'dlinks' }, 'Télécharger : ', s.files.map((f) => el('a', { href: '/api/backups/file/' + encodeURIComponent(f), download: f }, f))));
      if (dl.checked) download(s.files);
    };
    poll();
  };
  const help = () => alertWin('La sauvegarde est une copie complète et cohérente du carnet (fichier SQLite .db, identique sous Linux et Windows), compressée. ' +
    'ZIP : double-clic sous Windows ou « unzip » sous Linux, on obtient ' + carnet.value + '.db, lisible aussi par « DB Browser for SQLite ». ' +
    'Segmenté : pour recoller les morceaux, sous Windows « copy /b nom.zip.001 + nom.zip.002 nom.zip » (7-Zip ouvre aussi directement le .001), sous Linux « cat nom.zip.0* > nom.zip ». ' +
    'Fichier › Restaure... accepte les fichiers .zip, .db.gz et .db.');
  const L = (t) => el('span', { class: 'lbl' }, t);
  const body = el('div', { class: 'bkwin' },
    el('div', { class: 'sect' }, 'Base de donnée'),
    el('div', { class: 'sectbox grid2' }, L('Base de donnée:'), el('div', { class: 'pair' }, carnet, el('button', { onclick: () => { try { carnet.showPicker(); } catch (_) { carnet.focus(); } } }, 'Recherche...')),
      L('Description:'), desc),
    el('div', { class: 'sect' }, 'Fichier de sauvegarde'),
    el('div', { class: 'sectbox grid2' }, L('Nom:'), el('div', { class: 'pair' }, name, el('button', { onclick: showList }, 'Recherche...')),
      listBox,
      L('Type de fichier:'), el('div', { class: 'radios' }, el('label', {}, single, ' Fichier unique'), el('label', {}, segm, ' Segmenté'), segMo),
      L('Format:'), el('div', { class: 'radios' }, el('label', {}, fmtZip, ' ZIP (Windows et Linux)'), el('label', {}, fmtGz, ' GZIP (.db.gz)')),
      el('span'), el('label', { class: 'chk' }, dl, ' Télécharger aussi la sauvegarde sur ce PC'),
      L('Dossier serveur:'), el('span', { class: 'mono hint' }, bk.dir || '')),
    el('div', { class: 'sectbox grid2 prog' }, L('Progression:'), pbar), out,
    el('div', { class: 'wbtns left' }, go, el('button', { onclick: () => { setName(true); setP(0); out.replaceChildren(); } }, 'Nouveau fichier'),
      el('button', { class: 'danger', onclick: () => closeWin('backup') }, 'Fermer'), el('button', { onclick: help }, 'Aide')));
  makeWin('backup', 'Sauvegarde la base de données', body, { w: 640, x: 160, y: 30 });
}
// Fichier > Restaure... (même disposition que Swisslog : gestion des sauvegardes / base cible / fichier / progression)
async function winRestore() {
  if (wins.has('restore')) return makeWin('restore');
  const L = (t) => el('span', { class: 'lbl' }, t);
  const listBox = el('div', { class: 'rslist', role: 'listbox', 'aria-label': 'Fichiers sauvegardés' });
  const target = el('select', { 'aria-label': 'Base de données cible' });
  const newName = el('input', { placeholder: 'nom du nouveau carnet', maxlength: 40, hidden: true, 'aria-label': 'Nom du nouveau carnet' });
  const desc = el('textarea', { rows: 3, readonly: true, 'aria-label': 'Description' });
  const fname = el('input', { readonly: true, class: 'mono', 'aria-label': 'Fichier de sauvegarde' });
  const pick = el('input', { type: 'file', accept: '.zip,.gz,.db,.001,.002,.003,.004,.005,.006,.007,.008,.009', multiple: true, hidden: true });
  const single = el('input', { type: 'radio', name: 'rstype', checked: true }), segm = el('input', { type: 'radio', name: 'rstype' });
  const pfill = el('div', { class: 'pfill' }), ptxt = el('span', { class: 'ptxt' }, '0%');
  const pbar = el('div', { class: 'pbar big' }, pfill, ptxt);
  const setP = (p, t, busy) => { pfill.style.width = p + '%'; ptxt.textContent = t || p + '%'; pbar.classList.toggle('busy', !!busy); };
  const out = el('div', { class: 'msg', 'aria-live': 'polite' });
  let list = [], sel = null, local = null, dbs = { list: [] };
  const fillTargets = (want) => {
    target.replaceChildren(...dbs.list.map((d) => el('option', { value: d.name }, `${d.name}   —   ${d.qsos != null ? d.qsos.toLocaleString('fr-BE') + ' QSO' : fmtSize(d.size)}`)),
      el('option', { value: '__new' }, '(nouveau carnet…)'));
    target.value = dbs.list.some((d) => d.name === want) ? want : want ? '__new' : (dbs.current || '');
    newName.hidden = target.value !== '__new'; if (target.value === '__new' && want) newName.value = want;
  };
  target.addEventListener('change', () => { newName.hidden = target.value !== '__new'; if (!newName.hidden) newName.focus(); });
  const day = (b) => { const d = new Date(b.created || b.mtime); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())}`; };
  const drawList = () => {
    const seen = {};
    listBox.replaceChildren(...(list.length ? list.slice().sort((a, b) => String(a.created || a.mtime).localeCompare(String(b.created || b.mtime))).map((b) => {
      const d = day(b); seen[d] = (seen[d] || 0) + 1;
      const lab = `${d}${seen[d] > 1 ? ' / ' + (seen[d] - 1) : ''}`;
      const row = el('div', { class: 'rsrow' + (sel === b ? ' on' : ''), role: 'option', tabindex: 0, 'aria-selected': sel === b ? 'true' : 'false',
        onclick: () => choose(b), onkeydown: (e) => { if (e.key === 'Enter') choose(b); } },
        el('span', { class: 'rsd' }, lab), el('span', { class: 'mono' }, `DB=${b.carnet || '?'}  File=${S.info.dbFile ? S.info.dbFile.replace(/[^/]+$/, '') : ''}sauvegardes/${b.name}`),
        el('span', { class: 'rsq' }, b.qsos != null ? `${b.qsos.toLocaleString('fr-BE')} QSO` : ''));
      return row;
    }) : [el('div', { class: 'msg' }, 'Aucune sauvegarde sur le serveur. Utilisez Recherche... pour prendre un fichier sur ce PC.')]));
  };
  const choose = (b) => {
    sel = b; local = null; pick.value = '';
    fname.value = b.files.length > 1 ? `${b.files[0]} … ${b.files[b.files.length - 1]}` : b.name;
    desc.value = b.description || '';
    (b.files.length > 1 ? segm : single).checked = true;
    fillTargets(b.carnet || S.info.db); drawList(); setP(0); out.replaceChildren();
  };
  pick.addEventListener('change', () => {
    const fs_ = [...pick.files].sort((a, b) => a.name.localeCompare(b.name));
    if (!fs_.length) return;
    local = fs_; sel = null;
    fname.value = fs_.length > 1 ? `${fs_[0].name} … ${fs_[fs_.length - 1].name} (${fs_.length} morceaux, sur ce PC)` : `${fs_[0].name} (sur ce PC)`;
    (fs_.length > 1 ? segm : single).checked = true;
    desc.value = '';
    const guess = fs_[0].name.replace(/(_\d{8}(_\d{4,6})?)?\.(zip|db\.gz|gz|db)(\.\d{3})?$/i, '');
    fillTargets(/^[A-Za-z0-9_-]{1,40}$/.test(guess) ? guess : S.info.db); drawList(); setP(0); out.replaceChildren();
  });
  const refresh = async () => { [dbs, { list }] = await Promise.all([api('/api/dbs'), api('/api/backups')]).then(([d, b]) => [d, b]); fillTargets(sel ? sel.carnet : S.info.db); drawList(); };
  const del = () => {
    if (!sel) return alertWin('Sélectionnez d’abord une sauvegarde dans la liste.');
    const b = sel;
    confirmWin(`Supprimer définitivement la sauvegarde ${b.name}${b.files.length > 1 ? ` (${b.files.length} morceaux)` : ''} du serveur ?`, 'Oui, supprimer', async () => {
      await api('/api/backups/file/' + encodeURIComponent(b.files[0]), { method: 'DELETE' }); sel = null; fname.value = ''; desc.value = ''; await refresh();
    });
  };
  const go = el('button', { class: 'ok', onclick: () => {
    const name = target.value === '__new' ? newName.value.trim() : target.value;
    if (!sel && !local) return alertWin('Choisissez une sauvegarde dans la liste ou un fichier avec Recherche...');
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(name)) return alertWin('Nom du carnet cible invalide : lettres, chiffres, - et _ seulement.');
    const cur = dbs.list.find((d) => d.name === name);
    const src = sel ? `la sauvegarde ${sel.name}${sel.qsos != null ? ` (${sel.qsos.toLocaleString('fr-BE')} QSO)` : ''}` : `le fichier ${local[0].name}${local.length > 1 ? ` et ses ${local.length - 1} morceaux suivants` : ''}`;
    const msg = cur ? `Remplacer le carnet ${name}${cur.qsos != null ? ` (${cur.qsos.toLocaleString('fr-BE')} QSO actuellement)` : ''} par ${src} ? L’ancien carnet est conservé sur le serveur.`
      : `Créer le carnet ${name} à partir de ${src} ?`;
    confirmWin(msg, cur ? 'Oui, restaurer' : 'Oui, créer', () => run(name));
  } }, 'Restaure');
  const run = (name) => new Promise((resolve) => {
    go.disabled = true; out.replaceChildren();
    const x = new XMLHttpRequest();
    const done = () => { go.disabled = false; resolve(); };
    if (sel) { x.open('POST', `/api/restore?name=${encodeURIComponent(name)}&file=${encodeURIComponent(sel.files[0])}`); setP(50, 'Décompression et vérification…', true); }
    else {
      x.open('POST', `/api/restore?name=${encodeURIComponent(name)}`);
      x.upload.onprogress = (e) => { if (e.lengthComputable) setP(Math.round((e.loaded / e.total) * 90), `Envoi : ${Math.round((e.loaded / e.total) * 100)}%`); };
      x.upload.onload = () => setP(95, 'Décompression et vérification…', true);
    }
    x.onload = async () => {
      let r = {}; try { r = JSON.parse(x.responseText); } catch (_) {}
      if (x.status !== 200) { setP(0, 'Erreur'); out.textContent = 'Erreur : ' + (r.error || x.status); return done(); }
      setP(100, '100%');
      out.replaceChildren(el('div', {}, el('strong', {}, 'Restauration terminée : '), `${r.qsos.toLocaleString('fr-BE')} QSO dans le carnet ${r.current}, maintenant ouvert.`),
        ...(r.kept ? [el('div', { class: 'hint' }, `Ancien carnet conservé sur le serveur : ${r.kept}`)] : []));
      S.page = 0; S.filters = {}; S.source = { label: 'Carnet de trafic' }; await load(); await refresh(); done();
    };
    x.onerror = () => { setP(0, 'Erreur'); out.textContent = 'Erreur réseau : réessayez.'; done(); };
    x.send(sel ? null : new Blob(local));
  });
  const help = () => alertWin('Choisissez une sauvegarde dans la liste (rangées sur le serveur par Fichier › Sauvegarde...) ou, avec Recherche..., un fichier sur ce PC : .zip, .db.gz ou .db. ' +
    'Pour une sauvegarde segmentée venant du PC, sélectionnez tous les morceaux .001, .002… en une fois. La base cible est remplacée après confirmation ; l’ancienne est gardée sur le serveur sous le nom « carnet.db.avant-restauration-… ».');
  const body = el('div', { class: 'bkwin' },
    el('div', { class: 'sect' }, 'Gestion des fichiers sauvegardés'),
    el('div', { class: 'sectbox' }, listBox, el('div', { class: 'wbtns', style: 'justify-content:center;border:0;padding:8px 0 0' }, el('button', { class: 'danger', onclick: del }, 'Supprime l’enreg. sauvé'))),
    el('div', { class: 'sect' }, 'Base de données cible'),
    el('div', { class: 'sectbox grid2' }, L('Base de donnée:'), el('div', { class: 'pair' }, target, newName, el('button', { onclick: () => { try { target.showPicker(); } catch (_) { target.focus(); } } }, 'Recherche...')),
      L('Description:'), desc),
    el('div', { class: 'sect' }, 'Fichier de sauvegarde'),
    el('div', { class: 'sectbox grid2' }, L('Nom:'), el('div', { class: 'pair' }, fname, el('button', { onclick: () => pick.click() }, 'Recherche...'), pick),
      L('Type de fichier:'), el('div', { class: 'radios' }, el('label', {}, single, ' Fichier unique'), el('label', {}, segm, ' Segmenté'))),
    el('div', { class: 'sectbox grid2 prog' }, L('Progression:'), pbar), out,
    el('div', { class: 'wbtns left' }, go, el('button', { class: 'danger', onclick: () => closeWin('restore') }, 'Fermer'), el('button', { onclick: help }, 'Aide')));
  makeWin('restore', 'Restaure la base de données', body, { w: 700, x: 150, y: 20 });
  await refresh();
  if (list.length) choose(list[0]);
}
async function doCompact() {
  try { const r = await api('/api/compact', { method: 'POST' }); alertWin(`Base de données compressée : ${fmtSize(r.before)} → ${fmtSize(r.after)}.`); }
  catch (e) { alertWin('Erreur : ' + e.message); }
}
async function reconnect() { try { const r = await api('/api/reconnect', { method: 'POST' }); memberDefs = null; CB_OPTS = null; await loadConfig(); await loadGroups().catch(() => {}); await load(); infoWin(`Connexion à la base de données rafraîchie : carnet ${S.info.db} (${(r.n || 0).toLocaleString('fr-BE')} QSO), configuration, statistiques et table des pays relus.`); } catch (e) { alertWin('Erreur : ' + e.message); } }
// Sauve le bureau en quittant : aussi quand on ferme l'onglet ou le navigateur (pas seulement Fichier › Quitter)
addEventListener('pagehide', () => { try { if (pref('saveOnQuit') && !WINONLY) saveDesk(); } catch (_) {} });
function quit() {
  if (pref('saveOnQuit')) saveDesk();
  fetch('/api/logout', { method: 'POST' }).catch(() => {});
  document.body.replaceChildren(el('div', { class: 'quit' }, el('h1', {}, 'Session terminée'), el('p', {}, 'Le bureau a été sauvegardé et vous êtes déconnecté. Vous pouvez fermer cet onglet.'),
    el('button', { class: 'primary', onclick: () => location.reload() }, 'Rouvrir le carnet')));
}

// ---------------------------------------------------------------- Fichier › Prévisualise : Imprimer/Voir rapports (requêtes .spq et rapports .rpt de Swisslog)
// format des fichiers (texte Delphi) : « object X ... end », propriétés « Nom = valeur »
const DFM_START = /^(object|inherited|inline)\s/;
function dfmStrLit(v) {
  let out = '', j = 0;
  while (j < v.length) {
    if (v[j] === "'") { j++; while (j < v.length) { if (v[j] === "'") { if (v[j + 1] === "'") { out += "'"; j += 2; } else { j++; break; } } else out += v[j++]; } }
    else if (v[j] === '#') { const m = v.slice(j).match(/^#(\$[0-9A-Fa-f]+|\d+)/); if (!m) { j++; continue; } out += String.fromCharCode(m[1][0] === '$' ? parseInt(m[1].slice(1), 16) : +m[1]); j += m[0].length; }
    else j++;
  }
  return out;
}
function parseDfm(text) {
  const lines = String(text).replace(/^﻿/, '').split(/\r?\n/); let i = 0;
  function obj(header) {
    const m = header.match(/^(object|inherited|inline)\s+(?:(\w+)\s*:\s*)?(\w+)/) || [];
    const o = { kw: m[1] || 'object', name: m[2] || '', type: m[3] || '', props: {}, raw: {}, order: [], kids: [] };
    while (i < lines.length) {
      const l = lines[i++].trim();
      if (!l) continue;
      if (l === 'end') return o;
      if (DFM_START.test(l)) { const k = obj(l); o.kids.push(k); o.order.push({ kid: k }); continue; }
      const eq = l.indexOf('='); if (eq < 0) continue;
      const key = l.slice(0, eq).trim(); let rest = l.slice(eq + 1).trim(); const raw = [rest];
      let val;
      if (rest.startsWith('(')) { // liste de chaînes
        const items = []; let x = rest.slice(1).trim();
        for (;;) { if (x) { const end = x.endsWith(')'); const t = end ? x.slice(0, -1).trim() : x; if (t) items.push(dfmStrLit(t)); if (end) break; } if (i >= lines.length) break; x = lines[i++].trim(); raw.push(x); }
        val = items;
      } else if (rest.startsWith('{')) { // données binaires (images) en hexadécimal
        const parts = [rest.slice(1)];
        while (!parts[parts.length - 1].trimEnd().endsWith('}') && i < lines.length) { const x = lines[i++].trim(); raw.push(x); parts.push(x); }
        val = { hex: parts.join('').replace(/[{}\s]/g, '') };
      } else if (rest.startsWith('[')) { let all = rest; while (!all.includes(']') && i < lines.length) { const x = lines[i++].trim(); raw.push(x); all += ' ' + x; } val = all.slice(1, all.indexOf(']')).split(',').map((s) => s.trim()).filter(Boolean); }
      else if (rest.startsWith("'") || rest.startsWith('#') || rest === '') {
        let s = dfmStrLit(rest); let last = rest;
        while ((last.endsWith('+') || rest === '') && i < lines.length) { last = lines[i++].trim(); raw.push(last); s += dfmStrLit(last); if (rest === '') rest = last; }
        val = s;
      } else if (/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(rest)) val = +rest;
      else if (rest === 'True' || rest === 'False') val = rest === 'True';
      else val = { id: rest };
      o.props[key] = val; o.raw[key] = raw; o.order.push({ key });
    }
    return o;
  }
  while (i < lines.length) { const l = lines[i++].trim(); if (DFM_START.test(l)) return obj(l); }
  throw new Error('fichier de rapport illisible (pas de « object … end »)');
}
function dfmQuote(s) {
  let out = '', lit = '';
  for (const ch of String(s ?? '')) { const c = ch.charCodeAt(0); if (c < 32 || c > 126) { if (lit) { out += "'" + lit + "'"; lit = ''; } out += '#' + c; } else lit += ch === "'" ? "''" : ch; }
  return lit || !out ? out + "'" + lit + "'" : out;
}
const dfmVal = (v) => (Array.isArray(v) ? '[' + v.join(', ') + ']' : typeof v === 'number' ? String(+v.toFixed(6)) : typeof v === 'boolean' ? (v ? 'True' : 'False') : v && v.id ? v.id : dfmQuote(v));
// réécrit l'objet : propriétés inchangées telles quelles (fichier relu par Swisslog), modifiées et nouvelles reformatées
function writeDfm(o, ind = '') {
  const out = [`${ind}${o.kw} ${o.name ? o.name + ': ' : ''}${o.type}`], ind2 = ind + '  ';
  const seen = new Set();
  const prop = (key) => {
    seen.add(key); const v = o.props[key];
    if (v === undefined) return;
    if (o.raw[key] && !(o.dirty && o.dirty.has(key))) { const r = o.raw[key]; out.push(`${ind2}${key} = ${r[0]}`); for (const x of r.slice(1)) out.push(`${ind2}  ${x}`); return; }
    if (v && v.hex !== undefined) { out.push(`${ind2}${key} = {`); for (let k = 0; k < v.hex.length; k += 64) out.push(`${ind2}  ${v.hex.slice(k, k + 64)}${k + 64 >= v.hex.length ? '}' : ''}`); return; }
    out.push(`${ind2}${key} = ${dfmVal(v)}`);
  };
  for (const it of o.order) { if (it.key) prop(it.key); else if (o.kids.includes(it.kid)) out.push(writeDfm(it.kid, ind2)); }
  for (const key of Object.keys(o.props)) if (!seen.has(key)) prop(key);
  for (const k of o.kids) if (!o.order.some((it) => it.kid === k)) out.push(writeDfm(k, ind2));
  out.push(`${ind}end`);
  return out.join('\r\n');
}
const dfmSet = (o, key, v) => { o.props[key] = v; (o.dirty || (o.dirty = new Set())).add(key); };
const dfmNew = (type, props = {}) => ({ kw: 'object', name: '', type, props, raw: {}, order: Object.keys(props).map((key) => ({ key })), kids: [], dirty: new Set(Object.keys(props)) });

// champs des vues Swisslog (Qso, QSLCard) -> champs du carnet ; « x:… » = champ supplémentaire (extra)
const SPQ_FIELDS = { L_QSONR: 'id', QSONR: 'id', CALL: 'call', QSODATE: 'qso_date', QSOTIME: 'time_on', QSOENDTIME: 'time_off', DURATION: 'time_off', BAND: 'band', QRG: 'freq', FREQ: 'freq', MHZ: 'mhz', MODE: 'mode',
  RSTS: 'rst_sent', RSTR: 'rst_rcvd', RSTS_NR: 'x:stx', RSTR_NR: 'x:srx', OPERATOR: 'name', NAME: 'name', QTH: 'qth', QTHLOCATOR: 'gridsquare', LOCATOR: 'gridsquare', CONTINENT: 'cont', DXCC: 'country', COUNTRY: 'country', CTRY: 'country',
  WAZ: 'cqz', CQZONE: 'cqz', ITU: 'ituz', ITUZONE: 'ituz', IOTA: 'iota', WWFF: 'wwff', REGION: 'x:state', SUB_REGION: 'x:cnty',
  QSLS: 'qsl_sent', QSLR: 'qsl_rcvd', QSLA: 'x:app_swisslog_qsl_action', QSLMGR: 'qsl_via', QSL_MGR: 'qsl_via', QSL_SEND_DATE: 'x:qslsdate', QSL_RECEIVED_DATE: 'x:qslrdate',
  LOTW_SEND: 'lotw_sent', LOTW_SENT: 'lotw_sent', LOTW_RECEIVED: 'lotw_rcvd', LOTW_STATUS: 'lotw_status', EQSL_SEND: 'eqsl_sent', EQSL_SENT: 'eqsl_sent', EQSL_RECEIVED: 'eqsl_rcvd', EQSL_STATUS: 'eqsl_status',
  CLUBLOGPROC: 'x:app_swisslog_l_clublogproc', CLUBLOG_QSO_UPLOAD_STATUS: 'x:clublog_qso_upload_status', HRDLOG_QSO_UPLOAD_STATUS: 'x:hrdlog_qso_upload_status', QRZCOM_QSO_UPLOAD_STATUS: 'x:qrzcom_qso_upload_status',
  HAMQTH_QSO_UPLOAD_STATUS: 'x:hamqth_qso_upload_status', HAMLOG_QSO_UPLOAD_STATUS: 'x:hamlogeu_qso_upload_status',
  NOTE: 'comment', REMARK: 'comment', COMMENT: 'comment', SPEZ: 'x:app_swisslog_l_spez', CONTEST: 'x:contest_id', SFI: 'x:sfi', QSOSEQNR: 'x:app_swisslog_l_qsoseqnr',
  SAT_NAME: 'sat_name', SAT_MODE: 'prop_mode', MY_CALL: 'station_callsign', MYCALL: 'station_callsign', STATION: 'station_callsign', MYQTH: 'my_grid', MYLOCATOR: 'my_grid', MY_RIG: 'x:my_rig', MY_ANTENNA: 'x:my_antenna', TX_PWR: 'x:tx_pwr', WPX: 'x:pfx', PFX: 'x:pfx', LOTW_SEND_DATE: 'x:lotw_qslsdate', LOTW_RECEIVED_DATE: 'x:lotw_qslrdate', EQSL_SEND_DATE: 'x:eqsl_qslsdate', EQSL_RECEIVED_DATE: 'x:eqsl_qslrdate',
  MY_STATION: 'station_callsign', MY_QTHLOCATOR: 'my_grid', MY_POWER: 'x:tx_pwr', MY_OPCALL: 'x:operator', INCOMPLETE: 'x:app_on6dplog_incomplete', CLUBLOG_QSO_UPLOAD_DATE: 'x:clublog_qso_upload_date', EQSLAG: 'x:eqsl_ag', WAE: 'x:app_swisslog_p_wae', COUNTY: 'x:cnty', DXCC_NAME: 'country', DISTANCE: 'x:distance', QTHNAME: 'qth', PSEQSL: 'q:pse', PSE_QSL: 'q:pse', TNXQSL: 'q:tnx', TNX_QSL: 'q:tnx', QSLTEXT: 'q:text', QSL_TEXT: 'q:text' };
const SPQ_FLAGS = new Set(['qsl_sent', 'qsl_rcvd', 'lotw_sent', 'lotw_rcvd', 'eqsl_sent', 'eqsl_rcvd']);
const SPQ_LABEL = { ...Object.fromEntries(COLS.map(([k, l]) => [k, l])), mhz: 'Fréquence (MHz)', 'x:stx': 'N° de série envoyé', 'x:srx': 'N° de série reçu', 'x:qslsdate': 'Date QSL envoyée', 'x:qslrdate': 'Date QSL reçue',
  'x:app_swisslog_qsl_action': 'QSL via (Buro, Direct…)', grp: 'Groupe de QSO', 'q:pse': 'Coche PSE QSL', 'q:tnx': 'Coche TNX QSL', 'q:text': 'Texte QSL (PSE/TNX)', 'x:contest_id': 'Concours', 'x:my_rig': 'Mon équipement', 'x:my_antenna': 'Mon antenne', comment: 'Remarque' };
const spqField = (expr) => { const k = String(expr || '').replace(/^.*\./, '').replace(/[\[\]"]/g, '').trim().toUpperCase(); if (SPQ_FIELDS[k]) return SPQ_FIELDS[k]; let m = k.match(/^(?:P_)?DIPL_(\d+)$/); if (m) return 'x:app_swisslog_p_dipl_' + m[1]; m = k.match(/^(?:C_)?SP(\d+)$/); if (m) return 'x:app_swisslog_c_sp' + m[1]; return null; };
const SORT_FIELD = (f) => (f === 'mhz' ? 'freq' : f && !f.startsWith('x:') ? f : null); // tri côté serveur
const ptOf = (px) => Math.abs(px || 11) * 0.75; // hauteur Delphi en pixels (96 dpi) -> points
function repModel(o) {
  const P = o.props, font = (k) => { const st = (P[`Page.${k}Font.Style`] || []); return { name: P[`Page.${k}Font.Name`] || 'Arial', pt: ptOf(P[`Page.${k}Font.Height`]), bold: st.includes('fsBold'), italic: st.includes('fsItalic') }; };
  const q = o.kids.find((k) => k.type === 'TspqQuery') || { kids: [], props: {} };
  const cols = q.kids.filter((k) => k.type === 'TspqQueryValue').map((k) => {
    const v = k.props, field = spqField(v.Expression);
    const show = (v.Show && v.Show.id) || '', fx = String(v.Expression || '').match(/^\(?\s*(YEAR|MONTH|DAY)\s*\(\s*([\w.\[\]]+)\s*\)\s*\)?$/i);
    return { obj: k, alias: v.ValueAlias || v.Expression || '', expr: v.Expression || '', table: v.TableAlias || '', field: fx ? spqField(fx[2]) : field, fn: fx ? fx[1].toLowerCase() : '', show, agg: { spqShowSum: 'sum', spqShowCount: 'count', spqShowAvg: 'avg', spqShowAverage: 'avg', spqShowMin: 'min', spqShowMax: 'max' }[show] || '', group: show === 'spqShowGroup',
      type: (v.DataType && v.DataType.id) || '', width: +v.Width || 0, align: (v.Alignment && v.Alignment.id) || 'taLeftJustify', pos: v.Position ?? 999, format: v.Format || '',
      sort: v.Sort && v.Sort.id === 'spqSortDescending' ? 'desc' : v.Sort && v.Sort.id === 'spqSortAscending' ? 'asc' : '', hidden: v.Visible === false || show === 'spqHide',
      filters: k.kids.filter((f) => f.type === 'TspqQueryFilter').map((f) => ({ pos: f.props.Position || 1, op: (f.props.Operator && f.props.Operator.id) || '', value: String(f.props.Filter || '').replace(/\|$/, '') })) };
  }).sort((a, b) => a.pos - b.pos);
  const lab = P['Labels.Active'] ? { across: P['Labels.NumberAcross'] || 1, down: P['Labels.NumberDown'] || 1, ga: P['Labels.GutterAcross'] || 0, gd: P['Labels.GutterDown'] || 0, w: P['Labels.LabelWidth'] || 2, h: P['Labels.LabelHeight'] || 1 } : null;
  // bandes : chaque TspqSection marque le bas d'une bande (1 entête de page, 2-11 entêtes de groupe, 12 détail, 13-27 pieds de groupe, 28 pied de page)
  const secs = o.kids.filter((k) => k.type === 'TspqSection').map((k) => k.props).sort((x, y) => (x.Position || 0) - (y.Position || 0));
  let prev = 0; const bands = secs.map((s) => { const b = { idx: s.SectionIndex ?? 12, top: prev, bottom: s.Position || 0, group: s.GroupField || '', printed: s.IsPrinted !== false, startPage: !!s.StartPage }; b.h = b.bottom - b.top; prev = b.bottom; return b; });
  // filtre sur un groupe de QSO (table QSOGRP, champ QGRPID, filtre « 5| ») : seuls les QSO de ce groupe
  const gv = q.kids.find((k) => k.type === 'TspqQueryValue' && /^QSOGRP$/i.test(k.props.TableAlias || '') && /QGRPID/i.test(k.props.Expression || ''));
  const gf = gv && gv.kids.find((k) => k.type === 'TspqQueryFilter' && /^\s*-?\d+/.test(k.props.Filter || ''));
  const grpFilter = gf ? parseInt(gf.props.Filter, 10) : null;
  return { obj: o, kind: o.type === 'TsrwReport' ? 'rpt' : 'spq', query: q, cols, labels: lab, grpFilter, ppi: P.PixelsPerInch || 96, bands, aggregate: cols.some((c) => c.group || c.agg),
    objects: o.kids.filter((k) => /^Tspq(Label|Shape|Image|DBText|Memo)$/.test(k.type)),
    sections: o.kids.filter((k) => k.type === 'TspqSection').map((k) => k.props),
    page: { w: +P['Page.PageWidth'] || 8.5, h: +P['Page.PageHeight'] || 11, mt: P['Page.MarginTop'] ?? 0.5, mb: P['Page.MarginBottom'] ?? 0.5, ml: P['Page.MarginLeft'] ?? 0.5, mr: P['Page.MarginRight'] ?? 0.5 },
    fonts: { title: font('Title'), header: font('Header'), record: font('Record'), footer: font('Footer') }, dateOrder: P.DateOrder ?? 1, dateSep: P.DateSeparator || '/', decSep: P.DecimalSeparator || ',' };
}
const spqModel = repModel;
// valeurs : champs du carnet mis en forme comme dans Swisslog (formats Delphi : dd mm yyyy, hh:nn, 0###…)
function fieldRaw(q, f) {
  if (!f) return null;
  if (f === 'id') return q.id;
  if (f === 'mhz') return q.freq ? q.freq / 1000 : null;
  if (f.startsWith('q:')) { const t = (CONFIG && CONFIG.qsltext) || {}, s = /^[YV]/i.test(String(q.qsl_rcvd || '')) ? t.tnx : t.pse; return (s && s[f.slice(2)]) || null; }
  if (f.startsWith('x:')) { if (q._x === undefined) { try { q._x = q.extra ? JSON.parse(q.extra) : {}; } catch (_) { q._x = {}; } } return q._x[f.slice(2)] ?? null; }
  return q[f];
}
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function fmtDateD(ymd, fmt) {
  const [y, mo, d] = ymd.split('-').map(Number);
  return fmt.replace(/yyyy|yy|mmmm|mmm|mm|m|dd|d|"[^"]*"|'[^']*'/gi, (t) => {
    const l = t.toLowerCase();
    if (t[0] === '"' || t[0] === "'") return t.slice(1, -1);
    return l === 'yyyy' ? String(y) : l === 'yy' ? String(y).slice(-2) : l === 'mmmm' ? MONL[mo - 1] : l === 'mmm' ? MON[mo - 1] : l === 'mm' ? String(mo).padStart(2, '0') : l === 'm' ? String(mo) : l === 'dd' ? String(d).padStart(2, '0') : String(d);
  });
}
function fmtTimeD(t, fmt) {
  const [h, mi, s] = String(t).split(':').map((x) => +x || 0);
  return fmt.replace(/hh|h|nn|n|mm|m|ss|s/gi, (k) => { const l = k.toLowerCase(); return l === 'hh' ? String(h).padStart(2, '0') : l === 'h' ? String(h) : l === 'nn' || l === 'mm' ? String(mi).padStart(2, '0') : l === 'n' || l === 'm' ? String(mi) : l === 'ss' ? String(s).padStart(2, '0') : String(s); });
}
function fmtNumD(n, fmt, dec) { // FormatFloat simplifié : 0 = chiffre obligatoire, # = chiffre facultatif
  const [ip, dp = ''] = fmt.replace(/[^0#.]/g, '').split('.');
  const minInt = ip.includes('0') ? ip.length - ip.indexOf('0') : 0, maxDec = dp.length, minDec = (dp.match(/^0*/) || [''])[0].length;
  let s = Math.abs(n).toFixed(maxDec);
  let [a, b = ''] = s.split('.'); b = b.replace(/0+$/, ''); while (b.length < minDec) b += '0';
  if (minInt === 0 && a === '0') a = ''; a = a.padStart(minInt, '0'); // FormatFloat('###', 0) donne une chaîne vide
  return (n < 0 ? '-' : '') + a + (b ? dec + b : '');
}
function spqCell(m, c, q) {
  let v = q.__a ? q[c.alias] : fieldRaw(q, c.field);
  if (!q.__a && (c.field === 'x:stx' || c.field === 'x:srx')) v = v ?? 0; // Swisslog met 0 sans numéro de série
  if (v === null || v === undefined || v === '') return '';
  let s;
  if (!c.fn && (c.field === 'qso_date' || /date$/.test(c.field || ''))) {
    const ymd = /^\d{8}$/.test(v) ? `${String(v).slice(0, 4)}-${String(v).slice(4, 6)}-${String(v).slice(6, 8)}` : String(v).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) s = String(v);
    else if (c.format) s = fmtDateD(ymd, c.format);
    else { const [y, mo, d] = ymd.split('-'); s = m.dateOrder === 0 ? [mo, d, y].join(m.dateSep) : m.dateOrder === 2 ? [y, mo, d].join(m.dateSep) : [d, mo, y].join(m.dateSep); }
  } else if (c.field === 'time_on' || c.field === 'time_off') s = fmtTimeD(v, c.format || 'hh:nn');
  else if (SPQ_FLAGS.has(c.field) && !c.agg) s = v === 'Y' ? 'X' : v === 'N' ? '' : String(v);
  else if (typeof v === 'number' || (/^-?\d+(\.\d+)?$/.test(String(v)) && /int|float|bcd|currency|smallint|word/i.test(c.type))) {
    const n = +v;
    s = c.format && /[0#]/.test(c.format) ? fmtNumD(n, c.format, m.decSep) : /int|smallint|word/i.test(c.type) ? String(Math.round(n)) : String(+n.toFixed(3)).replace('.', m.decSep);
  } else s = String(v);
  return prefs.zero ? s.replace(/0/g, zeroChar()) : s; // Options › Imprime / Affichage le 0 barré
}
const PAPERS = { A4: [8.27, 11.69], Letter: [8.5, 11], A3: [11.69, 16.54] };
// mise en page des listes (.spq) : tailles en points (1/72 pouce)
function spqLayout(m, opt) {
  let [pw, ph] = opt.paper === 'spq' ? [m.page.w, m.page.h] : PAPERS[opt.paper] || PAPERS.A4;
  if ((opt.orient === 'landscape') !== (pw > ph)) [pw, ph] = [ph, pw];
  const L = { W: pw * 72, H: ph * 72, mt: m.page.mt * 72, mb: m.page.mb * 72, ml: m.page.ml * 72, mr: m.page.mr * 72 };
  const rec = m.fonts.record.pt, cw = rec * 0.56;
  const cols = m.cols.filter((c) => !c.hidden);
  // largeur 0 = automatique : la plus grande du contenu habituel et du titre de la colonne
  const chars = (c) => c.width || Math.max({ qso_date: 10, time_on: 5, time_off: 5, id: 6, freq: 10 }[c.field] || (/int/i.test(c.type) ? 4 : 8), c.alias.length * 1.15);
  const wsum = cols.reduce((a, c) => a + chars(c) * cw + 6, 0);
  const avail = L.W - L.ml - L.mr;
  L.scale = opt.fit ? Math.max(0.35, Math.min(1, avail / wsum)) : 1;
  L.cols = cols.map((c) => ({ ...c, w: (chars(c) * cw + 6) * L.scale }));
  L.rec = Math.max(4.5, rec * L.scale); L.rowH = L.rec * 1.32;
  L.headH = m.fonts.header.pt * 1.5; L.colH = L.rec * 1.7; L.footH = m.fonts.footer.pt * 1.7; L.titleH = m.fonts.title.pt * 1.45;
  const body = L.H - L.mt - L.mb - L.headH - L.colH - L.footH;
  L.rpp = Math.max(1, Math.floor(body / L.rowH)); L.rpp1 = Math.max(1, Math.floor((body - L.titleH) / L.rowH));
  L.pages = (n) => (n <= L.rpp1 ? 1 : 1 + Math.ceil((n - L.rpp1) / L.rpp));
  L.offset = (k) => (k === 0 ? 0 : L.rpp1 + (k - 1) * L.rpp);
  L.count = (k) => (k === 0 ? L.rpp1 : L.rpp);
  return L;
}
const fontCss = (f, pt) => `font:${f.italic ? 'italic ' : ''}${f.bold ? '700' : '400'} ${(pt || f.pt).toFixed(2)}pt '${String(f.name).replace(/['"<>;]/g, '')}',Arial,sans-serif`;
const escH = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const alCss = (a) => (a === 'taCenter' ? 'center' : a === 'taRightJustify' ? 'right' : 'left');
function spqPageHtml(m, L, rows, k, n, meta) {
  const colsW = L.cols.map((c) => `<col style="width:${c.w.toFixed(1)}pt">`).join('');
  return `<div class="rpage" style="width:${L.W}pt;height:${L.H}pt;padding:${L.mt}pt ${L.mr}pt ${L.mb}pt ${L.ml}pt">
  <div class="rhead" style="${fontCss(m.fonts.header)};height:${L.headH}pt"><span>${escH(meta.header)}</span><span>${escH(meta.source)}</span></div>
  ${k === 0 ? `<div class="rtitle" style="${fontCss(m.fonts.title)};height:${L.titleH}pt">${escH(meta.title)}</div>` : ''}
  <table class="rtab" style="${fontCss(m.fonts.record, L.rec)};width:${L.cols.reduce((s, c) => s + c.w, 0).toFixed(1)}pt"><colgroup>${colsW}</colgroup>
  <thead><tr style="height:${L.colH}pt">${L.cols.map((c) => `<th style="text-align:${alCss(c.align)}">${escH(c.alias)}</th>`).join('')}</tr></thead>
  <tbody>${rows.map((q) => `<tr style="height:${L.rowH}pt">${L.cols.map((c) => `<td style="text-align:${alCss(c.align)}">${escH(spqCell(m, c, q))}</td>`).join('')}</tr>`).join('')}</tbody></table>
  <div class="rfoot" style="${fontCss(m.fonts.footer)};height:${L.footH}pt"><span>${escH(meta.footer)}</span><span>Page ${k + 1} de ${n}</span></div></div>`;
}
// ---- rapports .rpt : étiquettes (Labels.Active) ou une carte par page ; objets placés en pixels (96 ppp) depuis le coin de la page
const DCOL = { clBlack: '#000000', clMaroon: '#800000', clGreen: '#008000', clOlive: '#808000', clNavy: '#000080', clPurple: '#800080', clTeal: '#008080', clGray: '#808080', clSilver: '#c0c0c0',
  clRed: '#ff0000', clLime: '#00ff00', clYellow: '#ffff00', clBlue: '#0000ff', clFuchsia: '#ff00ff', clAqua: '#00ffff', clWhite: '#ffffff', clMoneyGreen: '#c0dcc0', clSkyBlue: '#a6caf0', clCream: '#fffbf0', clMedGray: '#a0a0a4',
  clWindowText: '#000000', clWindow: '#ffffff', clBtnFace: '#f0f0f0', clBtnText: '#000000', clHighlight: '#0078d7', clHighlightText: '#ffffff', clGrayText: '#6d6d6d', clInfoBk: '#ffffe1', clInfoText: '#000000', clNone: 'transparent' };
function dcolor(v, def) {
  if (v === undefined || v === null) return def;
  if (v && v.id) { if (DCOL[v.id]) return DCOL[v.id]; if (/^\$[0-9A-F]+$/i.test(v.id)) v = parseInt(v.id.slice(1), 16); else return def; }
  if (typeof v === 'number') { if (v < 0) return def; const n = v & 0xffffff; return '#' + [n & 255, (n >> 8) & 255, (n >> 16) & 255].map((x) => x.toString(16).padStart(2, '0')).join(''); }
  return def;
}
const COL_NAME = Object.fromEntries(Object.entries(DCOL).map(([k, v]) => [v, k]));
const imgCache = new WeakMap();
function dfmImageUrl(o) {
  if (imgCache.has(o)) return imgCache.get(o);
  let url = '';
  const h = o.props['Image.Data'] || o.props['Picture.Data'];
  if (h && h.hex) {
    const b = new Uint8Array(h.hex.length >> 1); for (let k = 0; k < b.length; k++) b[k] = parseInt(h.hex.substr(k * 2, 2), 16);
    const sig = [[[0x42, 0x4d], 'image/bmp'], [[0xff, 0xd8, 0xff], 'image/jpeg'], [[0x89, 0x50, 0x4e, 0x47], 'image/png'], [[0x47, 0x49, 0x46, 0x38], 'image/gif']];
    outer: for (let off = 0; off < Math.min(64, b.length); off++) for (const [s, type] of sig) if (s.every((x, j) => b[off + j] === x)) {
      let end = b.length; if (type === 'image/bmp') { const sz = b[off + 2] | (b[off + 3] << 8) | (b[off + 4] << 16) | (b[off + 5] << 24); if (sz > 0 && off + sz <= b.length) end = off + sz; }
      url = URL.createObjectURL(new Blob([b.subarray(off, end)], { type })); break outer;
    }
  }
  imgCache.set(o, url); return url;
}
function rptLayout(m) {
  const L = { W: m.page.w * 72, H: m.page.h * 72, rpt: true };
  if (m.labels) {
    const lb = m.labels; L.slots = lb.across * lb.down;
    L.box = (i) => ({ x: m.page.ml + (i % lb.across) * (lb.w + lb.ga), y: m.page.mt + Math.floor(i / lb.across) * (lb.h + lb.gd), w: lb.w, h: lb.h });
  } else { L.slots = 0; L.box = () => ({ x: m.page.ml, y: m.page.mt, w: m.page.w - m.page.ml - m.page.mr, h: m.page.h - m.page.mt - m.page.mb }); }
  return L;
}
const rptBandOf = (m, ob) => { const t = ob.props.Top || 0; return m.bands.find((b) => t >= b.top && t < b.bottom) || null; };
const bandKind = (b) => (b.idx === 0 ? 'title' : b.idx === 1 ? 'pageHeader' : b.idx >= 2 && b.idx <= 11 ? 'groupHeader' : b.idx === 12 ? 'detail' : b.idx >= 13 && b.idx <= 27 ? 'groupFooter' : b.idx === 28 ? 'pageFooter' : 'summary');
// pages d'un .rpt : étiquettes (une ligne par étiquette, entête en haut, pied en bas) ou bandes répétées sur la page
function rptBuild(m, L, rows, groupsOn = true) {
  const byAlias = (a) => m.cols.find((c) => c.alias.toUpperCase() === String(a || '').toUpperCase());
  const gval = (q, b) => { const c = byAlias(b.group); return c ? String(q.__a ? q[c.alias] : fieldRaw(q, c.field) ?? '') : ''; };
  const gh = m.bands.filter((b) => bandKind(b) === 'groupHeader' && b.group), gf = m.bands.filter((b) => bandKind(b) === 'groupFooter' && b.group);
  const det = m.bands.find((b) => bandKind(b) === 'detail'), ph = m.bands.find((b) => bandKind(b) === 'pageHeader'), pf = m.bands.find((b) => bandKind(b) === 'pageFooter');
  const ppi = m.ppi, pages = [];
  const changedLevel = (q, prev) => (prev ? gh.findIndex((b) => gval(q, b) !== gval(prev, b)) : 0);
  if (m.labels || !m.bands.length) { // étiquettes / cartes : une ligne par emplacement
    const slots = L.slots || 1; let cur = [], prev = null;
    for (const q of rows) {
      const ch = changedLevel(q, prev);
      if (groupsOn && prev && cur.length && ch >= 0 && gh.slice(ch).some((b) => b.startPage)) { pages.push({ slots: cur }); cur = []; }
      cur.push(q); prev = q;
      if (cur.length >= slots) { pages.push({ slots: cur }); cur = []; }
    }
    if (cur.length || !pages.length) pages.push({ slots: cur });
    return pages;
  }
  // rapport en bandes : entête de page, (entêtes de groupe), détail répété, (pieds de groupe), pied de page en bas
  const top0 = ph ? ph.bottom / ppi : m.page.mt, limit = m.page.h - m.page.mb - (pf ? pf.h / ppi : 0);
  let page = null, y = 0, prev = null;
  const newPage = (q) => { page = { items: [], first: q }; pages.push(page); y = top0; };
  const put = (b, q) => { if (!b || !b.printed || b.h <= 0) return; const h = b.h / ppi; if (!page || (y + h > limit + 1e-6 && page.items.length)) newPage(q); page.items.push({ b, q, y }); y += h; };
  for (const q of rows) {
    const ch = changedLevel(q, prev);
    if (prev && ch >= 0) for (const b of [...gf].reverse().slice(0, gf.length - Math.min(ch, gf.length))) put(b, prev);
    if (!page) newPage(q);
    else if (groupsOn && prev && ch >= 0 && gh.slice(ch).some((b) => b.startPage) && page.items.length) newPage(q);
    if (!prev || ch >= 0) for (const b of gh.slice(prev ? ch : 0)) put(b, q);
    put(det, q); prev = q;
  }
  if (prev) for (const b of [...gf].reverse()) put(b, prev);
  if (!pages.length) newPage(null);
  return pages;
}
function rptValue(m, q, name, k, n) {
  const c = m.cols.find((x) => x.alias.toUpperCase() === name.toUpperCase()) || m.cols.find((x) => x.expr.toUpperCase() === name.toUpperCase());
  if (c) return spqCell(m, c, q);
  const u = name.toUpperCase();
  if (u === 'PAGE' || u === 'PAGENUMBER') return String(k + 1);
  if (u === 'PAGES' || u === 'PAGECOUNT') return String(n);
  if (u === 'TODAY' || u === 'SYSDATE') return new Date().toLocaleDateString('fr-BE');
  const f = spqField(name); if (f) return spqCell(m, { field: f, format: '', type: '' }, q);
  return '[' + name + ']';
}
function rptObjHtml(m, ob, q, ox, oy, k, n, sel) {
  const P = ob.props, ppi = m.ppi;
  const x = (P.Left || 0) / ppi - ox, y = (P.Top || 0) / ppi - oy, w = (P.Width || 0) / ppi, h = (P.Height || 0) / ppi;
  const pos = `left:${x.toFixed(4)}in;top:${y.toFixed(4)}in;width:${w.toFixed(4)}in;height:${h.toFixed(4)}in`;
  const tag = sel !== undefined ? ` data-i="${sel}"` : '';
  if (ob.type === 'TspqImage') { const u = dfmImageUrl(ob); return u ? `<img class="robj"${tag} src="${u}" alt="" style="${pos}">` : `<div class="robj noimg"${tag} style="${pos}"></div>`; }
  if (ob.type === 'TspqShape') {
    const t = (P.ObjectType && P.ObjectType.id) || 'spqObjectRectangle', pen = dcolor(P['Pen.Color'], '#000000'), pw = P['Pen.Width'] || 1;
    const clearPen = P['Pen.Style'] && P['Pen.Style'].id === 'psClear', fill = P['Brush.Style'] && P['Brush.Style'].id === 'bsClear' ? 'transparent' : dcolor(P['Brush.Color'], '#ffffff');
    const line = clearPen ? 'none' : `${pw}px solid ${pen}`;
    if (t === 'spqObjectVertLine') return `<div class="robj"${tag} style="${pos}"><div style="position:absolute;left:50%;top:0;bottom:0;border-left:${line}"></div></div>`;
    if (t === 'spqObjectHorzLine') return `<div class="robj"${tag} style="${pos}"><div style="position:absolute;top:50%;left:0;right:0;border-top:${line}"></div></div>`;
    return `<div class="robj"${tag} style="${pos};box-sizing:border-box;border:${line};background:${fill};${t === 'spqObjectEllipse' ? 'border-radius:50%;' : t === 'spqObjectRoundRect' ? 'border-radius:8px;' : ''}"></div>`;
  }
  const st = P['Font.Style'] || [], fpt = (Math.abs(P['Font.Height'] ?? -11) * 72) / ppi;
  const bg = P.Transparent === true ? 'transparent' : dcolor(P.Color, 'transparent');
  const today = () => { const d = new Date(), p2 = (x) => String(x).padStart(2, '0'), sep = m.dateSep || '/'; return m.dateOrder === 0 ? [p2(d.getMonth() + 1), p2(d.getDate()), d.getFullYear()].join(sep) : m.dateOrder === 2 ? [d.getFullYear(), p2(d.getMonth() + 1), p2(d.getDate())].join(sep) : [p2(d.getDate()), p2(d.getMonth() + 1), d.getFullYear()].join(sep); };
  const txt = String(P.Caption ?? '').replace(/\[([^\]\r\n]{1,40})\]/g, (_, nm) => (q ? rptValue(m, q, nm.trim(), k, n) : `[${nm}]`))
    .replace(/@(PageNo|PageCount|Pages|Date|Time)\b/gi, (t, w) => (sel !== undefined ? t : /^pageno$/i.test(w) ? String(k + 1) : /^page(count|s)$/i.test(w) ? String(n) : /^date$/i.test(w) ? today() : new Date().toTimeString().slice(0, 5))).replace(/(\r?\n)+$/, '');
  return `<div class="robj rlab"${tag} style="${pos};background:${bg};color:${dcolor(P['Font.Color'], '#000000')};text-align:${alCss(P.Alignment && P.Alignment.id)};font:${st.includes('fsItalic') ? 'italic ' : ''}${st.includes('fsBold') ? '700' : '400'} ${fpt.toFixed(2)}pt '${String(P['Font.Name'] || 'Arial').replace(/['"<>;]/g, '')}',Arial,sans-serif;${st.includes('fsUnderline') ? 'text-decoration:underline;' : ''}${P.WordWrap ? 'white-space:pre-wrap;' : ''}">${escH(txt)}</div>`;
}
// ordre de dessin : images au fond, puis formes, puis textes (dans l'ordre du fichier pour chaque sorte)
const rptZ = (list) => [...list].sort((a, b) => (a.type === 'TspqImage' ? 0 : a.type === 'TspqShape' ? 1 : 2) - (b.type === 'TspqImage' ? 0 : b.type === 'TspqShape' ? 1 : 2));
function rptPageHtml(m, L, page, k, n, opt = {}) {
  page = page || { slots: [] };
  const ppi = m.ppi, out = [];
  const objsIn = (b) => rptZ(m.objects.filter((ob) => (b ? rptBandOf(m, ob) === b : true)));
  if (page.slots) { // étiquettes ou cartes
    const pf = m.bands.find((b) => bandKind(b) === 'pageFooter');
    for (let i = 0; i < Math.max(1, L.slots); i++) {
      const q = page.slots[i]; if (!q && !opt.empty) continue;
      const bx = L.box(i), html = [];
      // tout le dessin part du coin de la page (marges comprises) ; le pied de page est collé au bas de l'étiquette
      for (const ob of rptZ(m.objects)) {
        const b = m.bands.length ? rptBandOf(m, ob) : null;
        if (m.bands.length && !b) continue;
        const oy = b && b === pf && m.labels ? b.top / ppi - (bx.h - b.h / ppi) : m.page.mt;
        html.push(rptObjHtml(m, ob, q, m.page.ml, oy, k, n));
      }
      out.push(`<div class="rcard${opt.outline ? ' outline' : ''}" style="left:${bx.x}in;top:${bx.y}in;width:${bx.w}in;height:${bx.h}in">${html.join('')}</div>`);
    }
  } else {
    const ph = m.bands.find((b) => bandKind(b) === 'pageHeader'), pf = m.bands.find((b) => bandKind(b) === 'pageFooter');
    const band = (b, q, y) => objsIn(b).map((ob) => rptObjHtml(m, ob, q, 0, b.top / ppi - y, k, n)).join('');
    const q0 = page.first || {};
    if (ph && ph.printed) out.push(band(ph, q0, 0).replace(/^/, '')); // l'entête garde ses coordonnées de page
    for (const it of page.items) out.push(band(it.b, it.q, it.y));
    if (pf && pf.printed) out.push(band(pf, page.items.length ? page.items[page.items.length - 1].q : q0, m.page.h - m.page.mb - pf.h / ppi));
  }
  return `<div class="rpage rptpage" style="width:${L.W}pt;height:${L.H}pt">${out.join('')}</div>`;
}
const REP_CSS = `.rpage{box-sizing:border-box;background:#fff;color:#000;position:relative;display:flex;flex-direction:column;overflow:hidden}
.rhead,.rfoot{display:flex;justify-content:space-between;align-items:center;gap:12pt;white-space:nowrap;overflow:hidden}.rhead{border-bottom:.6pt solid #000}
.rfoot{margin-top:auto;border-top:.6pt solid #000}.rtitle{display:flex;align-items:center;white-space:nowrap;overflow:hidden}
.rtab{border-collapse:collapse;table-layout:fixed;width:auto}.rtab th{border-bottom:.8pt solid #000;padding:0 2pt;white-space:nowrap;overflow:hidden;vertical-align:bottom}
.rtab td{padding:0 2pt;white-space:nowrap;overflow:hidden;text-overflow:clip;border-bottom:.2pt solid #ccc}
.rptpage{display:block}.rcard{position:absolute;overflow:hidden}.rcard.outline{outline:1px solid #e00}
.robj{position:absolute;margin:0;box-sizing:border-box}img.robj{object-fit:fill}.rlab{white-space:pre;overflow:hidden;line-height:1.15;padding:0 1px}`;

// sources de données (Sélectionner la source des données)
let QSLWIZ = false; // Aide impression QSL : groupes internes (-3 / -4) proposés comme sources des rapports
function repSources() {
  const f = currentFilters(), nf = Object.keys(f).length;
  const carnetOn = !document.body.classList.contains('carnet-off');
  return [
    ...[{ id: 'win', label: `QSO's sélectionnés dans la fenêtre: Affichage: Carnet de trafic (${S.source.label}${nf ? ', ' + nf + ' filtre' + (nf > 1 ? 's' : '') : ''})`, params: () => ({ ...currentFilters(), sort: S.group || S.sort, dir: S.group ? 'asc' : S.dir }) }].filter(() => carnetOn),
    { id: 'all', label: "TOUS LES QSO'S (Tout le carnet de trafic)", params: () => ({ sort: 'id', dir: 'asc' }) },
    // ensuite, comme Swisslog : les groupes de QSO (par leur nom) et la sélection des QSL, par ordre alphabétique
    ...[{ id: 'qsl', label: "QSO's sélectionnés pour imprimer les cartes QSL's (QSL envoyée = R)", params: () => ({ qsl_sent: 'R', sort: 'id', dir: 'asc' }) },
      ...(QSLWIZ ? [{ id: 'grp:-3', label: 'Groupe de QSOs QSL Print intern', params: () => ({ grp: -3, sort: 'id', dir: 'asc' }) }, { id: 'grp:-4', label: 'QSL Print intern — QSO’s sélectionnés', params: () => ({ grp: -4, sort: 'id', dir: 'asc' }) }] : []),
      ...GROUPS.map((g) => ({ id: 'grp:' + g.id, label: g.name, title: `Groupe ${g.id} : ${g.n.toLocaleString('fr-BE')} QSO`, params: () => ({ grp: g.id, sort: 'id', dir: 'asc' }) }))]
      .sort((x, y) => x.label.localeCompare(y.label, 'fr', { sensitivity: 'base' })),
  ];
}
// paramètres de la source, triés comme le demande le rapport (Sort = Ascending / Descending)
function repParams(src, m) {
  const p = src.params();
  const s = m ? m.cols.filter((c) => c.sort && SORT_FIELD(c.field)) : [];
  if (s.length) { p.sort = s.map((c) => SORT_FIELD(c.field)).join(','); p.dir = s.map((c) => c.sort).join(','); }
  return p;
}
async function repFetch(params, offset, limit) {
  const p = new URLSearchParams({ ...params, offset, limit });
  for (const [k, v] of [...p]) if (v === '' || v === undefined) p.delete(k);
  return api('/api/qso?' + p);
}
const repRowsCache = new Map();
async function repRows(params, offset, limit) {
  const key = JSON.stringify([params, offset, limit]);
  if (!repRowsCache.has(key)) { if (repRowsCache.size > 60) repRowsCache.clear(); repRowsCache.set(key, repFetch(params, offset, limit)); }
  try { return await repRowsCache.get(key); } catch (e) { repRowsCache.delete(key); throw e; }
}
const RPT_MAX = 20000;
async function repAllRows(params, onProgress) {
  const all = []; let total = 0;
  for (let o = 0; ; o += 5000) { const r = await repRows(params, o, 5000); total = r.total; all.push(...r.rows); if (onProgress) onProgress(all.length, total); if (r.rows.length < 5000 || all.length >= Math.min(total, RPT_MAX)) break; }
  return { rows: all.slice(0, RPT_MAX), total };
}
// Show = Group / Sum / Count… : regroupement calculé par le serveur, une ligne par groupe
async function repAggRows(m, params) {
  const cols = m.cols.filter((c) => c.group || c.agg);
  const groups = cols.filter((c) => c.group).map((c) => ({ alias: c.alias, field: c.field, fn: c.fn, dir: c.sort || 'asc' }));
  const aggs = cols.filter((c) => c.agg).map((c) => ({ alias: c.alias, field: c.field, fn: c.agg, sub: c.fn }));
  const p = { ...params }; delete p.sort; delete p.dir;
  const r = await jpost('/api/report-agg', { params: p, groups, aggs });
  const names = [...groups, ...aggs].map((x) => x.alias);
  const rows = r.rows.map((v) => { const o = { __a: 1 }; names.forEach((nm, i) => { o[nm] = v[i]; }); return o; });
  return { rows, total: rows.length };
}
async function loadRepFile(p) { const r = await fetch('/api/reports/file?path=' + encodeURIComponent(p)); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.status); return parseDfm(await r.text()); }
const isRep = (p) => /\.(spq|rpt)$/i.test(p || '');

function winReports(opt = {}) {
  const id = 'reports';
  if (opt.src) store.set('repSrc', opt.src);
  if (wins.has(id)) { const w = makeWin(id); const sl = opt.src && w.win.querySelector('.replist'); if (sl) { sl.value = opt.src; sl.dispatchEvent(new Event('change')); } if (opt.show) w.win.showReport && w.win.showReport(); return w; }
  if (!document.getElementById('repcss')) document.head.append(el('style', { id: 'repcss' }, REP_CSS));
  const R = { tree: [], open: new Set(store.get('repOpen', [])), cur: store.get('repCur', 'default.spq'), shown: null, model: null, src: null, page: 0, total: 0, L: null, recPage: 0, pages: null, nPages: 1 };
  const prefs0 = store.get('repPrefs', { paper: 'A4', orient: 'auto', fit: true, zoom: 'width', outline: true, groups: true });
  const srcList = el('select', { size: 6, class: 'replist', 'aria-label': 'Source des données' });
  const tree = el('div', { class: 'reptree', role: 'tree', 'aria-label': 'Rapports' });
  const unit = el('select', { 'aria-label': 'Unité' }, el('option', {}, 'Rapports du serveur (data/reports)'));
  const upl = el('input', { type: 'file', accept: '.spq,.rpt,.rtm', multiple: true, hidden: true });
  const aRep = el('span', { class: 'val' }), aSrc = el('span', { class: 'val' });
  const status = el('span', { class: 'repstat', 'aria-live': 'polite' }, 'Prêt');
  const zoom = el('select', { 'aria-label': 'Zoom' }, [['width', 'Largeur de page'], ['page', 'Page entière'], ...[25, 50, 75, 100, 125, 150, 200].map((z) => [String(z), z + '%'])].map(([v, l]) => el('option', { value: v, selected: v === String(prefs0.zoom) }, l)));
  const paper = el('select', { 'aria-label': 'Papier' }, [['A4', 'A4'], ['Letter', 'Letter'], ['A3', 'A3'], ['spq', 'du rapport']].map(([v, l]) => el('option', { value: v, selected: v === prefs0.paper }, l)));
  const orient = el('select', { 'aria-label': 'Orientation' }, [['auto', 'auto'], ['portrait', 'Portrait'], ['landscape', 'Paysage']].map(([v, l]) => el('option', { value: v, selected: v === prefs0.orient }, l)));
  const fit = el('input', { type: 'checkbox', checked: prefs0.fit !== false });
  const outline = el('input', { type: 'checkbox', checked: prefs0.outline !== false });
  const groups = el('input', { type: 'checkbox', checked: prefs0.groups !== false });
  const listOpts = el('span', { class: 'row' }, el('label', { class: 'inl' }, 'Papier', paper), el('label', { class: 'inl' }, 'Orientation', orient), el('label', { class: 'chk' }, fit, ' Ajuster à la largeur'));
  const rptOpts = el('span', { class: 'row', hidden: true }, el('label', { class: 'chk', title: 'Contours des étiquettes à l’écran (non imprimés)' }, outline, ' Contours'), el('label', { class: 'chk', title: 'Nouvelle page quand un groupe « StartPage » change' }, groups, ' Sauts de page des groupes'));
  const pageBox = el('div', { class: 'reppage' });
  const rulerT = el('div', { class: 'ruler rt' }), rulerL = el('div', { class: 'ruler rl' });
  const scroller = el('div', { class: 'repscroll' }, el('div', { class: 'rcorner' }), rulerT, rulerL, el('div', { class: 'reppad' }, pageBox));
  const recBox = el('div', { class: 'reprec', hidden: true });
  const tabP = el('button', { class: 'tab on', onclick: () => tab('p') }, 'Prévisualiser'), tabE = el('button', { class: 'tab', onclick: () => tab('e') }, 'Enregistrements');
  const savePrefs = () => store.set('repPrefs', { paper: paper.value, orient: orient.value, fit: fit.checked, zoom: zoom.value, outline: outline.checked, groups: groups.checked });
  const findNode = (p, list = R.tree) => { for (const n of list) { if (n.path === p) return n; if (n.kids) { const x = findNode(p, n.kids); if (x) return x; } } return null; };
  const idle = (t) => { pageBox.replaceChildren(el('div', { class: 'repmsg' }, t)); pageBox.style.zoom = 1; status.textContent = 'Prêt'; };

  function drawTree() {
    const rows = [];
    const walk = (list, depth) => { for (const n of list) {
      const isOpen = R.open.has(n.path);
      const icon = n.dir ? (isOpen ? '📂' : '📁') : /\.spq$/i.test(n.name) ? '❓' : '🗎';
      const row = el('div', { class: 'trow2' + (n.path === R.cur ? ' on' : ''), role: 'treeitem', title: n.dir ? '' : /\.spq$/i.test(n.name) ? 'Requête Power Query (liste en colonnes)' : 'Rapport (étiquettes, cartes QSL…)', style: `padding-left:${6 + depth * 16}px`,
        onclick: () => { if (n.dir) { isOpen ? R.open.delete(n.path) : R.open.add(n.path); store.set('repOpen', [...R.open]); drawTree(); } else select(n.path); },
        ondblclick: () => { if (!n.dir) { select(n.path); show(); } } },
        el('span', { class: 'tg' }, n.dir ? (isOpen ? '⊟' : '⊞') : ''), el('span', {}, icon), ' ', n.name);
      rows.push(row);
      if (n.dir && isOpen) walk(n.kids, depth + 1);
    } };
    walk(R.tree, 0);
    tree.replaceChildren(el('div', { class: 'trhead' }, 'Rapport'), ...rows);
  }
  async function loadTree() { const r = await api('/api/reports'); R.tree = r.tree; if (!findNode(R.cur)) R.cur = 'default.spq'; drawTree(); aRep.textContent = R.cur; }
  function fillSources() {
    const keep = srcList.value || store.get('repSrc', 'win');
    srcList.replaceChildren(...repSources().map((s) => el('option', { value: s.id, selected: s.id === keep, title: s.title || s.label }, s.label)));
    if (!srcList.value) srcList.selectedIndex = 0;
    R.src = repSources().find((s) => s.id === srcList.value);
    aSrc.textContent = `${R.src.label}, [${R.cur}]`;
  }
  // un clic choisit le rapport actif ; « Afficher rapport » (ou un double-clic) le montre
  function select(p) {
    R.cur = p; store.set('repCur', p); drawTree(); aRep.textContent = p; aSrc.textContent = `${R.src.label}, [${p}]`;
    if (R.shown !== p) idle(`Rapport actif : ${p}. Cliquez sur « Afficher rapport ».`);
  }
  async function show() {
    tab('p', true);
    if (!isRep(R.cur)) return idle(`${R.cur} : format non géré.`);
    status.textContent = 'Lecture du rapport…';
    try { R.model = repModel(await loadRepFile(R.cur)); } catch (e) { R.model = null; return idle('Erreur : ' + e.message); }
    R.shown = R.cur; R.page = 0; R.pages = null;
    for (const x of [paper, orient, fit]) x.disabled = R.model.kind === 'rpt';
    listOpts.hidden = R.model.kind === 'rpt'; rptOpts.hidden = R.model.kind !== 'rpt';
    await render();
  }
  function layout() {
    if (R.model.kind === 'rpt') return rptLayout(R.model);
    const base = { paper: paper.value, fit: fit.checked };
    if (orient.value !== 'auto') return spqLayout(R.model, { ...base, orient: orient.value });
    const pl = spqLayout(R.model, { ...base, orient: 'portrait' });
    return pl.scale >= 0.8 ? pl : spqLayout(R.model, { ...base, orient: 'landscape' }); // beaucoup de colonnes : paysage
  }
  const meta = () => ({ title: `Carnet de trafic ${S.info.myCall || ''}`, header: `${S.info.db || ''} — ${R.cur.replace(/^.*\//, '')}`, source: R.src.label.replace(/ \(.*$/, ''), footer: `${S.info.myCall || ''} · imprimé le ${new Date().toLocaleString('fr-BE')}` });
  function zoomFactor(L) {
    const avail = scroller.clientWidth - 60, availH = scroller.clientHeight - 60, px = 96 / 72;
    if (zoom.value === 'width') return Math.max(0.1, avail / (L.W * px));
    if (zoom.value === 'page') return Math.max(0.1, Math.min(avail / (L.W * px), availH / (L.H * px)));
    return +zoom.value / 100;
  }
  function rulers(L, z) {
    const pxPerCm = (96 / 2.54) * z, wcm = (L.W / 72) * 2.54, hcm = (L.H / 72) * 2.54;
    const mk = (len, horiz) => { const d = []; for (let c = 0; c <= Math.floor(len); c++) d.push(el('span', { class: 'rt-n', style: `${horiz ? 'left' : 'top'}:${c * pxPerCm}px` }, String(c))); return d; };
    rulerT.style.width = wcm * pxPerCm + 'px'; rulerT.style.backgroundSize = `${pxPerCm / 10}px 4px, ${pxPerCm / 2}px 7px, ${pxPerCm}px 10px`; rulerT.replaceChildren(...mk(wcm, true));
    rulerL.style.height = hcm * pxPerCm + 'px'; rulerL.style.backgroundSize = `4px ${pxPerCm / 10}px, 7px ${pxPerCm / 2}px, 10px ${pxPerCm}px`; rulerL.replaceChildren(...mk(hcm, false));
  }
  // pages d'un .rpt : toutes les lignes de la source sont lues (étiquettes, cartes QSL : quelques centaines en général)
  async function rptPages() {
    const params = repParams(R.src, R.model), key = JSON.stringify([params, groups.checked, R.shown]);
    if (R.pages && R.pagesKey === key) return R.pages;
    let r;
    if (R.model.aggregate) { status.textContent = 'Calcul des regroupements…'; r = await repAggRows(R.model, params); }
    else r = await repAllRows(params, (a, t) => { status.textContent = `Lecture des QSO : ${a.toLocaleString('fr-BE')} / ${t.toLocaleString('fr-BE')}…`; });
    R.total = r.total; R.cut = r.total > r.rows.length;
    R.pages = rptBuild(R.model, R.L, r.rows, groups.checked); R.pagesKey = key;
    return R.pages;
  }
  let rendering = 0;
  async function render() {
    if (!R.model || R.shown !== R.cur) return;
    const my = ++rendering;
    R.src = repSources().find((s) => s.id === srcList.value) || repSources()[0];
    aSrc.textContent = `${R.src.label}, [${R.cur}]`;
    const L = R.L = layout();
    status.textContent = 'Préparation…';
    try {
      let html;
      if (R.model.kind === 'rpt') {
        const pages = await rptPages(); if (my !== rendering) return;
        R.nPages = pages.length; R.page = Math.min(R.page, R.nPages - 1);
        html = rptPageHtml(R.model, L, pages[R.page], R.page, R.nPages, { outline: outline.checked });
      } else {
        const first = await repRows(repParams(R.src, R.model), L.offset(R.page), L.count(R.page));
        if (my !== rendering) return;
        R.total = first.total; R.nPages = L.pages(R.total);
        if (R.page > R.nPages - 1) { R.page = R.nPages - 1; return render(); }
        html = spqPageHtml(R.model, L, first.rows, R.page, R.nPages, meta());
      }
      const z = zoomFactor(L);
      pageBox.innerHTML = html; pageBox.style.zoom = z;
      rulers(L, z);
      const det = R.model.bands.find((b) => bandKind(b) === 'detail'), perPage = !R.model.labels && det && det.h / R.model.ppi > (R.model.page.h - R.model.page.mt - R.model.page.mb) / 2;
      status.textContent = `Page ${R.page + 1} de ${R.nPages.toLocaleString('fr-BE')} — ${R.total.toLocaleString('fr-BE')} ${R.model.aggregate ? 'lignes' : 'QSO'}` +
        (R.model.kind === 'rpt' ? (R.model.labels ? ` — ${R.model.labels.across} × ${R.model.labels.down} étiquettes par page` : perPage || !R.model.bands.length ? ' — une carte par page' : ' — rapport en bandes') + (R.cut ? ` (les ${RPT_MAX.toLocaleString('fr-BE')} premiers)` : '')
          : ` — ${L.W > L.H ? 'paysage' : 'portrait'}${L.scale < 1 ? `, réduit à ${Math.round(L.scale * 100)} %` : ''}`);
      const miss = R.model.cols.filter((c) => !c.field && !c.hidden).map((c) => c.alias);
      if (miss.length) status.title = 'Colonnes sans équivalent dans le carnet : ' + miss.join(', '); else status.title = '';
    } catch (e) { status.textContent = 'Erreur : ' + e.message; }
  }
  const go = (k) => { if (!R.model) return; R.page = Math.max(0, Math.min(R.nPages - 1, k)); render(); };
  async function drawRecords() {
    if (!R.model) { recBox.replaceChildren(el('div', { class: 'repmsg' }, 'Cliquez d’abord sur « Afficher rapport ».')); return; }
    R.src = repSources().find((s) => s.id === srcList.value) || repSources()[0];
    const N = 200, r = await repRows(repParams(R.src, R.model), R.recPage * N, N), cols = R.model.cols.filter((c) => !c.hidden), pages = Math.max(1, Math.ceil(r.total / N));
    recBox.replaceChildren(el('div', { class: 'repbar' }, el('button', { onclick: () => { R.recPage = Math.max(0, R.recPage - 1); drawRecords(); } }, '◀'),
      el('strong', {}, `Enregistrements ${(R.recPage * N + 1).toLocaleString('fr-BE')} à ${Math.min(r.total, (R.recPage + 1) * N).toLocaleString('fr-BE')} sur ${r.total.toLocaleString('fr-BE')}`),
      el('button', { onclick: () => { R.recPage = Math.min(pages - 1, R.recPage + 1); drawRecords(); } }, '▶')),
    el('div', { class: 'recscroll' }, el('table', { class: 'mini-table' }, el('thead', {}, el('tr', {}, cols.map((c) => el('th', { title: c.expr }, c.alias)))),
      el('tbody', {}, r.rows.map((q) => el('tr', {}, cols.map((c) => el('td', {}, spqCell(R.model, c, q)))))))));
  }
  function tab(t, quiet) {
    tabP.classList.toggle('on', t === 'p'); tabE.classList.toggle('on', t === 'e');
    scroller.hidden = t !== 'p'; tools.hidden = t !== 'p'; recBox.hidden = t !== 'e';
    if (t === 'e') drawRecords().catch((e) => recBox.replaceChildren(el('div', { class: 'repmsg' }, 'Erreur : ' + e.message))); else if (!quiet) render();
  }
  // impression (et PDF : « Enregistrer au format PDF » dans la fenêtre d'impression du navigateur)
  async function printPages(from, to) {
    if (!R.model) return alertWin('Cliquez d’abord sur « Afficher rapport ».');
    const L = R.L || layout(), n = R.nPages;
    from = Math.max(0, from); to = Math.min(n - 1, to);
    if (to - from + 1 > 400) return alertWin(`${(to - from + 1).toLocaleString('fr-BE')} pages : imprimez par parties de 400 pages au plus (Imprimer rapport › De … à …), ou réduisez la source des données (période, filtres).`);
    status.textContent = 'Préparation de l’impression…';
    const html = [];
    if (R.model.kind === 'rpt') { const pages = await rptPages(); for (let k = from; k <= to; k++) html.push(rptPageHtml(R.model, L, pages[k], k, n)); }
    else {
      const all = [], off0 = L.offset(from), cnt = L.offset(to) + L.count(to) - off0;
      for (let o = 0; o < cnt; o += 5000) { const r = await repFetch(repParams(R.src, R.model), off0 + o, Math.min(5000, cnt - o)); all.push(...r.rows); status.textContent = `Préparation de l’impression : ${all.length.toLocaleString('fr-BE')} QSO…`; if (r.rows.length < Math.min(5000, cnt - o)) break; }
      let p = 0; for (let k = from; k <= to; k++) { const c = L.count(k); html.push(spqPageHtml(R.model, L, all.slice(p, p + c), k, n, meta())); p += c; }
    }
    const fr = el('iframe', { class: 'printframe', title: 'impression' }); document.body.append(fr);
    const d = fr.contentDocument;
    d.open(); d.write(`<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>${escH(R.cur)}</title><style>@page{size:${L.W}pt ${L.H}pt;margin:0}body{margin:0}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}${REP_CSS}.rpage{page-break-after:always;break-after:page}</style></head><body>${html.join('')}</body></html>`); d.close();
    const imgs = [...d.images].map((im) => (im.complete ? 0 : new Promise((ok) => { im.onload = im.onerror = ok; })));
    await Promise.all(imgs);
    setTimeout(() => { fr.contentWindow.focus(); fr.contentWindow.print(); status.textContent = 'Prêt'; setTimeout(() => fr.remove(), 60000); }, 300);
  }
  function printDialog() {
    if (!R.model) return alertWin('Cliquez d’abord sur « Afficher rapport ».');
    const n = R.nPages, did = 'repprint';
    const rAll = el('input', { type: 'radio', name: 'rp', checked: n <= 400 }), rCur = el('input', { type: 'radio', name: 'rp', checked: n > 400 }), rRange = el('input', { type: 'radio', name: 'rp' });
    const a = el('input', { type: 'number', min: 1, max: n, value: 1, style: 'width:90px' }), b = el('input', { type: 'number', min: 1, max: n, value: Math.min(n, 400), style: 'width:90px' });
    makeWin(did, 'Imprimer rapport', el('div', {}, el('div', { class: 'msg' },
      el('label', { class: 'chk' }, rAll, ` Toutes les pages (${n.toLocaleString('fr-BE')})`), el('br'), el('label', { class: 'chk' }, rCur, ` Page actuelle (${R.page + 1})`), el('br'),
      el('label', { class: 'chk' }, rRange, ' Pages de '), a, ' à ', b,
      el('p', { class: 'hint' }, 'Le navigateur ouvre ensuite sa fenêtre d’impression : choisissez l’imprimante (marges : aucune, échelle 100 %), ou « Enregistrer au format PDF ».')),
    el('div', { class: 'wbtns' }, el('button', { class: 'primary', onclick: () => { closeWin(did); if (rAll.checked) printPages(0, n - 1); else if (rCur.checked) printPages(R.page, R.page); else printPages(+a.value - 1, +b.value - 1); } }, 'Imprimer'),
      el('button', { onclick: () => closeWin(did) }, 'Annuler'))), { w: 460, x: 320, y: 120 });
  }
  async function exportDialog() {
    if (!R.model) return alertWin('Cliquez d’abord sur « Afficher rapport ».');
    const did = 'repexp';
    const fmt = el('select', { 'aria-label': 'Format' }, [['csv', 'CSV (Excel, LibreOffice) — valeurs séparées par « ; »'], ['html', 'Page HTML (tableau)'], ['pdf', 'PDF (par la fenêtre d’impression)']].map(([v, l]) => el('option', { value: v }, l)));
    const msg = el('div', { class: 'hint' }, `${R.total.toLocaleString('fr-BE')} QSO de la source « ${R.src.label} », colonnes du rapport ${R.cur}.`);
    makeWin(did, 'Exporter', el('div', {}, el('div', { class: 'msg' }, el('label', {}, el('strong', {}, 'Format '), fmt), msg),
      el('div', { class: 'wbtns' }, el('button', { class: 'primary', onclick: async () => {
        if (fmt.value === 'pdf') { closeWin(did); return printDialog(); }
        const cols = R.model.cols.filter((c) => !c.hidden), all = [];
        for (let o = 0; o < R.total; o += 5000) { const r = await repFetch(repParams(R.src, R.model), o, 5000); all.push(...r.rows); msg.textContent = `Lecture : ${all.length.toLocaleString('fr-BE')} / ${R.total.toLocaleString('fr-BE')}`; if (!r.rows.length) break; }
        const base = R.cur.replace(/^.*\//, '').replace(/\.\w+$/, '');
        let blob;
        if (fmt.value === 'csv') { const q = (v) => (/[;"\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v); blob = new Blob(['﻿' + [cols.map((c) => q(c.alias)).join(';'), ...all.map((r) => cols.map((c) => q(spqCell(R.model, c, r))).join(';'))].join('\r\n')], { type: 'text/csv;charset=utf-8' }); }
        else blob = new Blob([`<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>${escH(base)}</title><style>body{font-family:Arial,sans-serif;font-size:10pt}table{border-collapse:collapse}th,td{border:1px solid #999;padding:1px 5px;white-space:nowrap}th{background:#ddd}</style></head><body><h1>${escH(meta().title)}</h1><p>${escH(R.src.label)}</p><table><thead><tr>${cols.map((c) => `<th>${escH(c.alias)}</th>`).join('')}</tr></thead><tbody>${all.map((r) => `<tr>${cols.map((c) => `<td>${escH(spqCell(R.model, c, r))}</td>`).join('')}</tr>`).join('')}</tbody></table></body></html>`], { type: 'text/html' });
        const a = el('a', { href: URL.createObjectURL(blob), download: `${base}.${fmt.value}` }); document.body.append(a); a.click(); a.remove();
        closeWin(did);
      } }, 'Exporter'), el('button', { onclick: () => closeWin(did) }, 'Annuler'))), { w: 520, x: 300, y: 120 });
  }
  // dossier entier (ex. C:\\Swisslog5\\Reports) : sous-dossiers gardés, seuls les .spq / .rpt / .rtm sont envoyés
  const updir = el('input', { type: 'file', webkitdirectory: '', multiple: true, hidden: true });
  updir.addEventListener('change', async () => {
    const files = [...updir.files].filter((f) => /\.(spq|rpt|rtm)$/i.test(f.name));
    updir.value = '';
    if (!files.length) return alertWin('Aucun rapport (.spq, .rpt) dans ce dossier.');
    const have = new Set(); (function walk(l) { for (const n of l) { if (n.dir) walk(n.kids); else have.add(n.path.toLowerCase()); } })(R.tree);
    const rel = (f) => (f.webkitRelativePath || f.name).split('/').slice(1).join('/') || f.name; // sans le nom du dossier choisi
    const clash = files.filter((f) => have.has(rel(f).toLowerCase())).length;
    const go = async () => {
      let ok = 0, bad = [];
      for (let k = 0; k < files.length; k += 4) {
        await Promise.all(files.slice(k, k + 4).map(async (f) => { try { await api(`/api/reports/file?path=${encodeURIComponent(rel(f))}`, { method: 'PUT', body: f }); ok++; } catch (e) { bad.push(`${rel(f)} : ${e.message}`); } }));
        status.textContent = `Envoi des rapports : ${Math.min(files.length, k + 4)} / ${files.length}…`;
      }
      await loadTree(); status.textContent = 'Prêt';
      alertWin(`${ok} rapports ajoutés.` + (bad.length ? ` ${bad.length} refusés : ${bad.slice(0, 5).join(' ; ')}${bad.length > 5 ? '…' : ''}` : ''));
    };
    if (clash) confirmWin(`${files.length} rapports trouvés, dont ${clash} déjà présents sur le serveur : les remplacer par ceux du dossier ?`, 'Remplacer', go); else go();
  });
  upl.addEventListener('change', async () => {
    const dir = R.cur.includes('/') ? R.cur.replace(/\/[^/]*$/, '') : '';
    let last = null;
    for (const f of upl.files) { const p = (dir ? dir + '/' : '') + f.name; try { await api(`/api/reports/file?path=${encodeURIComponent(p)}`, { method: 'PUT', body: f }); last = p; } catch (e) { alertWin(`${f.name} : ${e.message}`); } }
    upl.value = ''; await loadTree(); if (last) select(last);
  });
  srcList.addEventListener('change', () => { store.set('repSrc', srcList.value); R.page = 0; R.recPage = 0; R.pages = null; fillSources(); tabE.classList.contains('on') ? drawRecords() : render(); });
  for (const x of [paper, orient, fit, outline, groups]) x.addEventListener('change', () => { savePrefs(); if (x !== outline) { R.page = 0; R.pages = null; } render(); });
  zoom.addEventListener('change', () => { savePrefs(); render(); });
  const tools = el('div', { class: 'reptools' },
    el('button', { title: 'Imprimer', 'aria-label': 'Imprimer', onclick: printDialog }, '🖶'),
    el('button', { title: 'Première page', 'aria-label': 'Première page', onclick: () => go(0) }, '⏮'), el('button', { title: 'Page précédente', 'aria-label': 'Page précédente', onclick: () => go(R.page - 1) }, '◀'),
    status, el('button', { title: 'Page suivante', 'aria-label': 'Page suivante', onclick: () => go(R.page + 1) }, '▶'), el('button', { title: 'Dernière page', 'aria-label': 'Dernière page', onclick: () => go(Infinity) }, '⏭'),
    el('label', { class: 'inl' }, 'Zoom', zoom), listOpts, rptOpts);
  const left = el('div', { class: 'repleft' },
    el('div', { class: 'repbtns' }, el('button', { onclick: () => show() }, '🔍 Afficher rapport'), el('button', { onclick: printDialog }, '🖶 Imprimer rapport'),
      el('button', { onclick: () => (isRep(R.cur) ? winWizard(R.cur) : alertWin('Choisissez un rapport .spq ou .rpt.')) }, '✎ Editer rapport'), el('button', { onclick: () => createReport() }, '＋ Créer rapport'), el('button', { onclick: exportDialog }, '⇪ Exporter')),
    el('div', { class: 'sect' }, 'Sélectionner la source des données'), el('div', { class: 'sectbox' }, srcList),
    el('div', { class: 'sect' }, 'Sélectionner le rapport'), el('div', { class: 'sectbox' },
      el('div', { class: 'row' }, el('span', { class: 'lbl' }, 'Unité:'), unit, el('button', { class: 'small', title: 'Relire la liste', 'aria-label': 'Relire la liste', onclick: () => loadTree() }, '⟳')),
      tree, el('div', { class: 'row' }, el('button', { class: 'small', onclick: () => upl.click() }, 'Ajouter des rapports…'), upl,
        el('button', { class: 'small', title: 'Choisissez par ex. C:\\Swisslog5\\Reports : tous les rapports et sous-dossiers sont copiés', onclick: () => updir.click() }, 'Ajouter un dossier…'), updir,
        el('button', { class: 'small', onclick: () => { const n = findNode(R.cur); if (!n || n.dir) return; confirmWin(`Supprimer le rapport ${R.cur} ?`, 'Supprimer', async () => { await api('/api/reports/file?path=' + encodeURIComponent(R.cur), { method: 'DELETE' }); await loadTree(); select('default.spq'); }); } }, 'Supprimer'))));
  const right = el('div', { class: 'repright' },
    el('div', { class: 'repinfo' }, el('span', { class: 'lbl' }, 'Rapport actif:'), aRep, el('span', { class: 'lbl' }, 'Source de données active:'), aSrc),
    el('div', { class: 'tabs' }, tabP, tabE), tools, scroller, recBox);
  const d = $('#desk');
  const { win } = makeWin(id, 'Imprimer/Voir rapports', el('div', { class: 'repwin' }, left, right), { w: d.clientWidth - 8, h: d.clientHeight - 8, x: 2, y: 2 });
  win.classList.add('repframe');
  win.showReport = () => show();
  win.reload = async (p) => { await loadTree(); if (p) select(p); if (R.shown === R.cur || p) await show(); };
  win.source = () => R.src;
  new ResizeObserver(() => { if (!scroller.hidden && R.model && (zoom.value === 'width' || zoom.value === 'page')) { clearTimeout(win._rt); win._rt = setTimeout(render, 150); } }).observe(scroller);
  fillSources();
  loadTree().then(() => { if (opt.show) show(); else idle(`Rapport actif : ${R.cur}. Cliquez sur « Afficher rapport ».`); }).catch((e) => { status.textContent = 'Erreur : ' + e.message; });
}

// ---------------------------------------------------------------- Créer rapport / Editer rapport : « Report Wizard » (Query, Layout, SQL, Preview)
function newSpq() {
  const o = dfmNew('TspqPowerQuery', { 'Page.FooterFont.Height': -13, 'Page.FooterFont.Name': 'Arial', 'Page.FooterFont.Style': [], 'Page.HeaderFont.Height': -15, 'Page.HeaderFont.Name': 'Arial', 'Page.HeaderFont.Style': ['fsBold'],
    'Page.MarginBottom': 0.3, 'Page.MarginLeft': 0.3, 'Page.MarginRight': 0.3, 'Page.MarginTop': 0.3, 'Page.PageHeight': 11.69, 'Page.PageWidth': 8.27,
    'Page.RecordFont.Height': -11, 'Page.RecordFont.Name': 'Arial', 'Page.RecordFont.Style': [], 'Page.TitleFont.Height': -32, 'Page.TitleFont.Name': 'Arial', 'Page.TitleFont.Style': ['fsBold'],
    Version: '4.0 rev E2', DateOrder: 1, DateSeparator: '/', DecimalSeparator: ',' });
  const q = dfmNew('TspqQuery', { QueryName: 'Step 1', QueryType: { id: 'spqSelect' } }); q.kids.push(dfmNew('TspqQueryTable', { TableAlias: 'QSO', TableName: 'Qso' }));
  const REV = { id: 'L_QSONR', freq: 'QRG' }; for (const [k, v] of Object.entries(SPQ_FIELDS)) if (!REV[v]) REV[v] = k;
  shownCols().forEach(([k, l], i) => { if (REV[k]) q.kids.push(dfmNew('TspqQueryValue', { ValueAlias: l, TableAlias: 'QSO', Expression: REV[k], DataType: { id: k === 'qso_date' || k === 'time_on' ? 'ftDateTime' : SPQ_FLAGS.has(k) ? 'ftSmallint' : k === 'id' ? 'ftInteger' : 'ftString' }, Width: 0, Position: i, ...(k === 'time_on' ? { Format: 'HH:MM' } : {}), ...(SPQ_FLAGS.has(k) ? { Alignment: { id: 'taCenter' } } : {}) })); });
  o.kids.push(q); return o;
}
function newRpt() {
  const o = dfmNew('TsrwReport', { 'Page.MarginBottom': 0.5, 'Page.MarginLeft': 0.1, 'Page.MarginRight': 0.1, 'Page.MarginTop': 0.1, 'Page.PageHeight': 11.69, 'Page.PageWidth': 8.27, 'Page.PageSize': { id: 'spqPageA4' },
    'Page.RecordFont.Height': -12, 'Page.RecordFont.Name': 'Arial', 'Page.TitleCaption': 'Report', Version: '4.0 rev E2',
    'Labels.Active': true, 'Labels.NumberAcross': 2, 'Labels.NumberDown': 8, 'Labels.GutterAcross': 0.04, 'Labels.GutterDown': 0.1, 'Labels.LabelHeight': 1.36, 'Labels.LabelWidth': 4.13,
    HasSWLV3Dimensions: false, DateOrder: 1, DateSeparator: '/', DecimalSeparator: '.', PixelsPerInch: 96 });
  const q = dfmNew('TspqQuery', { QueryName: 'Step 1', QueryType: { id: 'spqSelect' } }); q.kids.push(dfmNew('TspqQueryTable', { TableAlias: 'QSO', TableName: 'Qso' }));
  [['CALL', 'CALL', 'ftString', 15, { Sort: { id: 'spqSortAscending' } }], ['DATE', 'QSODATE', 'ftDateTime', 7, { Format: 'dd mm yyyy' }], ['TIME', 'QSOTIME', 'ftDateTime', 7, { Format: 'hh:nn' }],
    ['QRG', 'QRG', 'ftInteger', 0, {}], ['MODE', 'MODE', 'ftString', 7, {}], ['RSTS', 'RSTS', 'ftString', 6, {}]].forEach(([a, e, t, w, x], i) =>
    q.kids.push(dfmNew('TspqQueryValue', { ValueAlias: a, TableAlias: 'QSO', Expression: e, ...x, DataType: { id: t }, Width: w, Position: i })));
  o.kids.push(q);
  const lab = (n, top, left, w, cap, extra = {}) => dfmNew('TspqLabel', { Name: n, Top: top, Left: left, Height: 17, Width: w, Alignment: { id: 'taCenter' }, Caption: cap, 'Font.Name': 'Arial', 'Font.Height': -11, 'Font.Style': ['fsBold'], ...extra });
  o.kids.push(lab('Label1', 14, 17, 200, `${S.info.myCall || 'ON6DP'} confirming QSO with [CALL]`, { Alignment: { id: 'taLeftJustify' }, 'Font.Height': -15 }),
    dfmNew('TspqShape', { Name: 'Rectangle1', Top: 40, Left: 17, Height: 40, Width: 357, 'Brush.Style': { id: 'bsClear' }, ObjectType: { id: 'spqObjectRectangle' } }),
    ...[['Date', '[DATE]', 70], ['UTC', '[TIME]', 60], ['kHz', '[QRG]', 60], ['Mode', '[MODE]', 60], ['RST', '[RSTS]', 60]].flatMap(([h, v, w], i, arr) => { const x = 19 + arr.slice(0, i).reduce((s, a) => s + a[2], 0); return [lab('H' + i, 42, x, w, h, { 'Font.Style': [] }), lab('V' + i, 60, x, w, v)]; }));
  return o;
}
function createReport() {
  const id = 'repnew';
  makeWin(id, 'Créer rapport', el('div', {}, el('div', { class: 'msg' }, el('p', {}, 'Quel genre de rapport ?')),
    el('div', { class: 'wbtns' }, el('button', { class: 'primary', onclick: () => { closeWin(id); winWizard(null, newSpq(), 'nouveau.spq'); } }, 'Liste en colonnes (.spq)'),
      el('button', { class: 'primary', onclick: () => { closeWin(id); winWizard(null, newRpt(), 'nouveau.rpt'); } }, 'Étiquettes / cartes QSL (.rpt)'), el('button', { onclick: () => closeWin(id) }, 'Annuler'))), { w: 520, x: 300, y: 120 });
}
const FILTER_OPS = [['spqFilterGE', '>='], ['spqFilterLE', '<='], ['spqFilterNE', '<>'], ['spqFilterGT', '>'], ['spqFilterLT', '<'], ['spqFilterLike', 'LIKE']];
const filterText = (f) => (f ? `${(FILTER_OPS.find((x) => x[0] === f.op) || [, ''])[1]}${(FILTER_OPS.find((x) => x[0] === f.op) ? ' ' : '')}${f.value}` : '');
async function winWizard(pathRel, created, defName) {
  const id = 'wizard';
  if (wins.has(id)) closeWin(id);
  let o;
  try { o = created || await loadRepFile(pathRel); } catch (e) { return alertWin('Lecture impossible : ' + e.message); }
  const q = o.kids.find((k) => k.type === 'TspqQuery') || (() => { const x = dfmNew('TspqQuery', { QueryName: 'Step 1', QueryType: { id: 'spqSelect' } }); o.kids.unshift(x); return x; })();
  const isRpt = o.type === 'TsrwReport';
  const fileName = el('input', { value: pathRel || defName, 'aria-label': 'Nom du fichier', style: 'min-width:280px' });
  const tables = () => q.kids.filter((k) => k.type === 'TspqQueryTable').map((k) => k.props.TableAlias || k.props.TableName);
  const vals = () => q.kids.filter((k) => k.type === 'TspqQueryValue').sort((a, b) => (a.props.Position ?? 0) - (b.props.Position ?? 0));
  const renumber = () => vals().forEach((k, i) => { if (k.props.Position !== i) dfmSet(k, 'Position', i); });
  const EXPRS = [...new Set(Object.keys(SPQ_FIELDS))];
  const dl = el('datalist', { id: 'wizfields' }, EXPRS.map((x) => el('option', { value: x }, SPQ_LABEL[SPQ_FIELDS[x]] || SPQ_FIELDS[x])));
  let selCol = 0;
  const gridBox = el('div', { class: 'wizgrid' });
  const ROWS = ['Header', 'Table', 'Field', 'Show', 'Sort', 'Filter 1', 'Filter 2', 'Filter 3', 'Filter 4', 'Largeur', 'Alignement', 'Format'];
  function setFilter(k, n, txt) {
    let f = k.kids.find((x) => x.type === 'TspqQueryFilter' && (x.props.Position || 1) === n);
    txt = txt.trim();
    if (!txt) { if (f) k.kids = k.kids.filter((x) => x !== f); return; }
    const m = txt.match(/^(>=|<=|<>|>|<|=|LIKE\s)\s*(.*)$/i); const opTxt = m ? m[1].trim().toUpperCase() : '', val = m ? m[2] : txt;
    const op = (FILTER_OPS.find((x) => x[1] === opTxt) || [])[0];
    if (!f) { f = dfmNew('TspqQueryFilter', { Position: n }); k.kids.push(f); }
    if (op) dfmSet(f, 'Operator', { id: op }); else if (f.props.Operator) dfmSet(f, 'Operator', undefined);
    dfmSet(f, 'Filter', val + '|');
  }
  function drawGrid() {
    const V = vals();
    const cell = (k, row) => {
      const P = k.props;
      const inp = (key, attrs = {}) => el('input', { value: P[key] ?? '', ...attrs, oninput: (e) => dfmSet(k, key, attrs.type === 'number' ? +e.target.value || 0 : e.target.value) });
      const sel = (val, opts, on) => el('select', { onchange: (e) => on(e.target.value) }, opts.map(([v, l]) => el('option', { value: v, selected: v === val }, l)));
      switch (row) {
        case 'Header': return inp('ValueAlias');
        case 'Table': return sel(P.TableAlias || '', [...new Set([P.TableAlias || '', ...tables()])].map((t) => [t, t || '—']), (v) => dfmSet(k, 'TableAlias', v));
        case 'Field': return el('input', { value: P.Expression || '', list: 'wizfields', title: SPQ_LABEL[spqField(P.Expression)] || (spqField(P.Expression) ? '' : 'sans équivalent dans le carnet'), class: spqField(P.Expression) ? '' : 'nofield', oninput: (e) => { dfmSet(k, 'Expression', e.target.value); e.target.classList.toggle('nofield', !spqField(e.target.value)); } });
        case 'Show': return sel(P.Show && P.Show.id === 'spqHide' ? 'hide' : 'show', [['show', 'Show'], ['hide', 'Hide']], (v) => dfmSet(k, 'Show', v === 'hide' ? { id: 'spqHide' } : undefined));
        case 'Sort': return sel(P.Sort ? P.Sort.id : '', [['', ''], ['spqSortAscending', 'Ascending'], ['spqSortDescending', 'Descending']], (v) => dfmSet(k, 'Sort', v ? { id: v } : undefined));
        case 'Largeur': return inp('Width', { type: 'number', min: 0, max: 255 });
        case 'Alignement': return sel(P.Alignment ? P.Alignment.id : 'taLeftJustify', [['taLeftJustify', 'gauche'], ['taCenter', 'centre'], ['taRightJustify', 'droite']], (v) => dfmSet(k, 'Alignment', v === 'taLeftJustify' && !P.Alignment ? undefined : { id: v }));
        case 'Format': return inp('Format', { placeholder: 'dd/mm/yyyy, hh:nn, 0###…' });
        default: { const n = +row.slice(-1); const f = k.kids.find((x) => x.type === 'TspqQueryFilter' && (x.props.Position || 1) === n);
          return el('input', { value: f ? filterText({ op: f.props.Operator && f.props.Operator.id, value: String(f.props.Filter || '').replace(/\|$/, '') }) : '', placeholder: '', title: 'ex. 5   >= 01/11/1995   <> CW', onchange: (e) => setFilter(k, n, e.target.value) }); }
      }
    };
    const head = el('tr', {}, el('th', {}, ''), ...V.map((k, i) => el('th', { class: i === selCol ? 'on' : '', onclick: () => { selCol = i; drawGrid(); } },
      el('button', { class: 'small', title: 'Vers la gauche', 'aria-label': 'Vers la gauche', onclick: (e) => { e.stopPropagation(); if (i > 0) { const a = V[i - 1]; dfmSet(a, 'Position', i); dfmSet(k, 'Position', i - 1); selCol = i - 1; drawGrid(); } } }, '◀'),
      el('button', { class: 'small', title: 'Vers la droite', 'aria-label': 'Vers la droite', onclick: (e) => { e.stopPropagation(); if (i < V.length - 1) { const a = V[i + 1]; dfmSet(a, 'Position', i); dfmSet(k, 'Position', i + 1); selCol = i + 1; drawGrid(); } } }, '▶'),
      el('button', { class: 'small danger', title: 'Supprimer la colonne', 'aria-label': 'Supprimer la colonne', onclick: (e) => { e.stopPropagation(); q.kids = q.kids.filter((x) => x !== k); renumber(); drawGrid(); } }, '✕'))),
    el('th', {}, el('button', { class: 'small', onclick: () => { q.kids.push(dfmNew('TspqQueryValue', { ValueAlias: 'NOUVEAU', TableAlias: tables()[0] || 'QSO', Expression: 'CALL', DataType: { id: 'ftString' }, Width: 0, Position: V.length })); selCol = V.length; drawGrid(); } }, '＋ Colonne')));
    gridBox.replaceChildren(el('table', { class: 'wiztab' }, el('thead', {}, head), el('tbody', {}, ROWS.map((r) => el('tr', {}, el('th', {}, r), ...V.map((k, i) => el('td', { class: i === selCol ? 'on' : '' }, cell(k, r))), el('td'))))));
  }
  const tabsInfo = el('div', { class: 'wiztables' });
  function drawTables() {
    const T = q.kids.filter((k) => k.type === 'TspqQueryTable'), J = q.kids.filter((k) => k.type === 'TspqJoin');
    tabsInfo.replaceChildren(...T.map((t) => el('div', { class: 'wiztable' }, el('div', { class: 'wth' }, t.props.TableAlias || t.props.TableName), el('div', { class: 'hint' }, `table ${t.props.TableName || ''}`))),
      ...J.map((j) => { const f = j.kids.find((x) => x.type === 'TspqJoinField'); return el('div', { class: 'wizjoin hint' }, `${j.props.LeftTableAlias}.${f ? f.props.LeftFieldAlias : '?'} = ${j.props.RightTableAlias}.${f ? f.props.RightFieldAlias : '?'}`); }),
      ...(T.some((t) => /QSOGRP/i.test(t.props.TableName || '')) ? [el('div', { class: 'hint' }, 'Groupe de QSO (QSOGRP) : le groupe vient de la source des données choisie (comme Swisslog), le filtre de groupe enregistré est ignoré.')] : []));
  }
  // Layout : page (et étiquettes) ; pour un .rpt, dessin de l'étiquette ou de la carte avec ses objets
  const layoutBox = el('div', { class: 'wizlayout' });
  let selObj = -1;
  function drawLayout() {
    const P = o.props;
    const num = (k, step = 0.01, w = 80) => el('input', { type: 'number', step, value: P[k] === undefined ? '' : +(+P[k]).toFixed(4), style: `width:${w}px`, 'aria-label': k, oninput: (e) => { dfmSet(o, k, +e.target.value); if (isRpt) drawCanvas(); } });
    const fsz = (k) => el('input', { type: 'number', min: 4, max: 60, value: Math.round(ptOf(P[`Page.${k}Font.Height`]) * 10) / 10, style: 'width:70px', 'aria-label': `Taille ${k} (pt)`, oninput: (e) => dfmSet(o, `Page.${k}Font.Height`, -Math.round((+e.target.value || 8) / 0.75)) });
    const fb = (k) => { const st = P[`Page.${k}Font.Style`] || []; const c = el('input', { type: 'checkbox', checked: st.includes('fsBold'), onchange: () => { const s = (o.props[`Page.${k}Font.Style`] || []).filter((x) => x !== 'fsBold'); if (c.checked) s.unshift('fsBold'); dfmSet(o, `Page.${k}Font.Style`, s); } }); return el('label', { class: 'chk' }, c, ' gras'); };
    const pageBoxEl = el('div', { class: 'sectbox repfonts' },
      el('span', { class: 'lbl' }, 'Page (pouces) :'), el('span', {}, 'largeur ', num('Page.PageWidth'), ' hauteur ', num('Page.PageHeight')),
      el('span', { class: 'lbl' }, 'Marges (pouces) :'), el('span', {}, 'haut ', num('Page.MarginTop'), ' bas ', num('Page.MarginBottom'), ' gauche ', num('Page.MarginLeft'), ' droite ', num('Page.MarginRight')),
      ...(isRpt ? [el('span', { class: 'lbl' }, 'Étiquettes :'), el('span', {}, el('label', { class: 'chk' }, el('input', { type: 'checkbox', checked: !!P['Labels.Active'], onchange: (e) => { dfmSet(o, 'Labels.Active', e.target.checked); drawCanvas(); } }), ' actives'),
        ' par ligne ', num('Labels.NumberAcross', 1, 60), ' par colonne ', num('Labels.NumberDown', 1, 60)),
        el('span', { class: 'lbl' }, 'Étiquette (pouces) :'), el('span', {}, 'largeur ', num('Labels.LabelWidth'), ' hauteur ', num('Labels.LabelHeight'), ' espace horizontal ', num('Labels.GutterAcross'), ' vertical ', num('Labels.GutterDown'))]
        : [el('span', { class: 'lbl' }, 'Titre :'), el('span', {}, fsz('Title'), ' pt ', fb('Title')), el('span', { class: 'lbl' }, 'Entête :'), el('span', {}, fsz('Header'), ' pt ', fb('Header')),
          el('span', { class: 'lbl' }, 'Lignes :'), el('span', {}, fsz('Record'), ' pt ', fb('Record')), el('span', { class: 'lbl' }, 'Pied de page :'), el('span', {}, fsz('Footer'), ' pt ', fb('Footer'))]));
    layoutBox.replaceChildren(el('div', { class: 'sect' }, 'Page'), pageBoxEl, ...(isRpt ? [el('div', { class: 'sect' }, P['Labels.Active'] ? 'Étiquette' : 'Dessin du rapport'), el('div', { class: 'sectbox wizdesign' }, canvasWrap, propBox)] : []));
    if (isRpt) drawCanvas();
  }
  const canvas = el('div', { class: 'wizcanvas' }), canvasWrap = el('div', { class: 'wizcwrap' },
    el('div', { class: 'row' }, ...[['＋ Libellé', 'TspqLabel'], ['＋ Rectangle', 'spqObjectRectangle'], ['＋ Ligne verticale', 'spqObjectVertLine'], ['＋ Ligne horizontale', 'spqObjectHorzLine']].map(([l, t]) => el('button', { class: 'small', onclick: () => addObj(t) }, l)),
      el('button', { class: 'small danger', onclick: () => { if (selObj < 0) return; const ob = objs()[selObj]; o.kids = o.kids.filter((x) => x !== ob); selObj = -1; drawCanvas(); } }, 'Supprimer l’objet')),
    canvas, el('div', { class: 'hint' }, 'Cliquez un objet pour le choisir, faites-le glisser pour le déplacer. Les champs s’écrivent entre crochets, par ex. [CALL].'));
  const propBox = el('div', { class: 'wizprops' });
  const objs = () => o.kids.filter((k) => /^Tspq(Label|Shape|Image)$/.test(k.type));
  function addObj(t) {
    const m = repModel(o), x = Math.round(m.page.ml * m.ppi + 10), y = Math.round(m.page.mt * m.ppi + 10);
    const ob = t === 'TspqLabel' ? dfmNew('TspqLabel', { Name: 'Label' + (objs().length + 1), Top: y, Left: x, Height: 17, Width: 80, Alignment: { id: 'taLeftJustify' }, Caption: '[CALL]', 'Font.Name': 'Arial', 'Font.Height': -12, 'Font.Style': ['fsBold'] })
      : dfmNew('TspqShape', { Name: 'Shape' + (objs().length + 1), Top: y, Left: x, Height: t === 'spqObjectRectangle' ? 30 : 30, Width: t === 'spqObjectRectangle' ? 120 : 10, 'Brush.Style': { id: 'bsClear' }, ObjectType: { id: t } });
    o.kids.push(ob); selObj = objs().indexOf(ob); drawCanvas();
  }
  const sample = null; // dans le dessin, les champs restent affichés entre crochets
  function drawCanvas() {
    const m = repModel(o), L = rptLayout(m); let b = L.box(0);
    // rapport en bandes : tout le dessin (entête, détail, pied…) avec le nom de chaque bande
    if (!m.labels && m.bands.length) b = { ...b, h: Math.max(0.6, m.bands[m.bands.length - 1].bottom / m.ppi - m.page.mt + 0.15) };
    const z = canvas._z = Math.max(0.6, Math.min(1.5, 860 / (b.w * 96)));
    const BN = { title: 'Titre', pageHeader: 'Entête de page', groupHeader: 'Entête de groupe', detail: 'Détail', groupFooter: 'Pied de groupe', pageFooter: 'Pied de page', summary: 'Résumé' };
    const lines = m.labels ? '' : m.bands.map((bd) => `<div class="wband" style="top:${(bd.bottom / m.ppi - m.page.mt).toFixed(3)}in"><span>${BN[bandKind(bd)]}${bd.group ? ' : ' + escH(bd.group) : ''}${bd.printed ? '' : ' (non imprimée)'}</span></div>`).join('');
    canvas.style.width = b.w * 96 * z + 'px'; canvas.style.height = b.h * 96 * z + 'px';
    canvas.innerHTML = `<div class="rcard outline" style="left:0;top:0;width:${b.w}in;height:${b.h}in;zoom:${z}">${lines}${rptZ(m.objects).map((ob) => rptObjHtml(m, ob, sample, m.page.ml, m.page.mt, 0, 1, objs().indexOf(ob))).join('')}</div>`;
    canvas.querySelectorAll('.robj').forEach((d) => { if (+d.dataset.i === selObj) d.classList.add('wsel'); });
    drawProps();
  }
  canvas.addEventListener('mousedown', (e) => {
    const t = e.target.closest('.robj'); if (!t) { selObj = -1; drawCanvas(); return; }
    e.preventDefault(); selObj = +t.dataset.i; const ob = objs()[selObj]; const sx = e.clientX, sy = e.clientY, L0 = ob.props.Left || 0, T0 = ob.props.Top || 0;
    canvas.querySelectorAll('.wsel').forEach((x) => x.classList.remove('wsel')); t.classList.add('wsel'); drawProps();
    const zz = (canvas._z || 1.5) * 96 / repModel(o).ppi; // pixels écran par pixel du dessin
    const mv = (ev) => { const dx = Math.round((ev.clientX - sx) / zz), dy = Math.round((ev.clientY - sy) / zz); t.style.transform = `translate(${dx * 96 / repModel(o).ppi}px,${dy * 96 / repModel(o).ppi}px)`; t._d = [dx, dy]; };
    const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); if (t._d && (t._d[0] || t._d[1])) { dfmSet(ob, 'Left', L0 + t._d[0]); dfmSet(ob, 'Top', T0 + t._d[1]); drawCanvas(); } };
    addEventListener('mousemove', mv); addEventListener('mouseup', up);
  });
  function drawProps() {
    const ob = objs()[selObj];
    if (!ob) { propBox.replaceChildren(el('div', { class: 'hint' }, 'Aucun objet choisi.')); return; }
    const P = ob.props, re = () => drawCanvas();
    const num = (k) => el('input', { type: 'number', value: P[k] ?? 0, style: 'width:80px', oninput: (e) => { dfmSet(ob, k, Math.round(+e.target.value || 0)); re(); } });
    const color = (k, def) => { const cur = dcolor(P[k], def); const i = el('input', { type: 'color', value: cur === 'transparent' ? '#ffffff' : cur, oninput: (e) => { const v = e.target.value.toLowerCase(); dfmSet(ob, k, COL_NAME[v] ? { id: COL_NAME[v] } : parseInt(v.slice(5, 7) + v.slice(3, 5) + v.slice(1, 3), 16)); re(); } }); return i; };
    const rows = [['Nom', el('input', { value: P.Name || '', oninput: (e) => dfmSet(ob, 'Name', e.target.value) })], ['Gauche / haut (px)', el('span', {}, num('Left'), ' ', num('Top'))], ['Largeur / hauteur (px)', el('span', {}, num('Width'), ' ', num('Height'))]];
    if (ob.type === 'TspqLabel') {
      const st = P['Font.Style'] || [];
      const tog = (s, l) => { const c = el('input', { type: 'checkbox', checked: st.includes(s), onchange: () => { const x = (ob.props['Font.Style'] || []).filter((y) => y !== s); if (c.checked) x.push(s); dfmSet(ob, 'Font.Style', x); re(); } }); return el('label', { class: 'chk' }, c, ' ' + l); };
      const cap = el('textarea', { rows: 3, value: P.Caption || '', oninput: (e) => { dfmSet(ob, 'Caption', e.target.value.replace(/\r?\n/g, '\r\n')); re(); } }); cap.value = String(P.Caption || '').replace(/\r\n/g, '\n');
      const ins = el('select', { onchange: (e) => { if (!e.target.value) return; cap.setRangeText(`[${e.target.value}]`, cap.selectionStart, cap.selectionEnd, 'end'); cap.dispatchEvent(new Event('input')); e.target.value = ''; } }, el('option', { value: '' }, 'Insérer un champ…'), ...repModel(o).cols.map((c) => el('option', { value: c.alias }, c.alias)));
      const trans = el('input', { type: 'checkbox', checked: P.Color === undefined || P.Transparent === true, onchange: (e) => { if (e.target.checked) dfmSet(ob, 'Color', undefined); else { dfmSet(ob, 'Color', P.Color || { id: 'clWhite' }); if (P.Transparent === true) dfmSet(ob, 'Transparent', false); } re(); } });
      rows.push(['Texte', el('div', {}, cap, ins)],
        ['Police', el('span', {}, el('input', { value: P['Font.Name'] || 'Arial', style: 'width:150px', oninput: (e) => { dfmSet(ob, 'Font.Name', e.target.value); re(); } }), ' ', el('input', { type: 'number', min: 4, max: 72, value: Math.round(ptOf(P['Font.Height'] ?? -11) * 10) / 10, style: 'width:64px', oninput: (e) => { dfmSet(ob, 'Font.Height', -Math.round((+e.target.value || 8) / 0.75)); re(); } }), ' pt')],
        ['Style', el('span', {}, tog('fsBold', 'gras'), ' ', tog('fsItalic', 'italique'), ' ', tog('fsUnderline', 'souligné'))],
        ['Couleur du texte', color('Font.Color', '#000000')], ['Fond', el('span', {}, color('Color', '#ffffff'), ' ', el('label', { class: 'chk' }, trans, ' transparent'))],
        ['Alignement', el('select', { onchange: (e) => { dfmSet(ob, 'Alignment', { id: e.target.value }); re(); } }, [['taLeftJustify', 'gauche'], ['taCenter', 'centre'], ['taRightJustify', 'droite']].map(([v, l]) => el('option', { value: v, selected: v === ((P.Alignment && P.Alignment.id) || 'taLeftJustify') }, l)))]);
    } else if (ob.type === 'TspqShape') {
      rows.push(['Forme', el('select', { onchange: (e) => { dfmSet(ob, 'ObjectType', { id: e.target.value }); re(); } }, [['spqObjectRectangle', 'rectangle'], ['spqObjectRoundRect', 'rectangle arrondi'], ['spqObjectEllipse', 'ellipse'], ['spqObjectVertLine', 'ligne verticale'], ['spqObjectHorzLine', 'ligne horizontale']].map(([v, l]) => el('option', { value: v, selected: v === ((P.ObjectType && P.ObjectType.id) || 'spqObjectRectangle') }, l)))],
        ['Trait', el('span', {}, color('Pen.Color', '#000000'), ' épaisseur ', el('input', { type: 'number', min: 0, max: 20, value: P['Pen.Width'] || 1, style: 'width:60px', oninput: (e) => { dfmSet(ob, 'Pen.Width', +e.target.value || 1); re(); } }))],
        ['Remplissage', el('span', {}, color('Brush.Color', '#ffffff'), ' ', el('label', { class: 'chk' }, el('input', { type: 'checkbox', checked: P['Brush.Style'] && P['Brush.Style'].id === 'bsClear', onchange: (e) => { dfmSet(ob, 'Brush.Style', e.target.checked ? { id: 'bsClear' } : undefined); re(); } }), ' transparent'))]);
    } else rows.push(['Image', el('span', { class: 'hint' }, 'image du rapport (déplacer / redimensionner)')]);
    propBox.replaceChildren(el('div', { class: 'grid2' }, ...rows.flatMap(([l, c]) => [el('span', { class: 'lbl' }, l), c])));
  }
  // SQL équivalent (lecture seule)
  const sqlBox = el('textarea', { class: 'wizsql', readonly: true, rows: 14, 'aria-label': 'SQL' });
  function drawSql() {
    const V = vals(), T = q.kids.filter((k) => k.type === 'TspqQueryTable'), J = q.kids.filter((k) => k.type === 'TspqJoin');
    const fld = (k) => `${k.props.TableAlias ? k.props.TableAlias + '.' : ''}${k.props.Expression}`;
    const where = V.flatMap((k) => k.kids.filter((f) => f.type === 'TspqQueryFilter').map((f) => `${fld(k)} ${(FILTER_OPS.find((x) => x[0] === (f.props.Operator && f.props.Operator.id)) || [, '='])[1]} '${String(f.props.Filter || '').replace(/\|$/, '')}'`));
    const order = V.filter((k) => k.props.Sort).map((k) => `${fld(k)}${k.props.Sort.id === 'spqSortDescending' ? ' DESC' : ''}`);
    let from = T[0] ? `${T[0].props.TableName} ${T[0].props.TableAlias || ''}`.trim() : 'Qso';
    for (const j of J) { const f = j.kids.find((x) => x.type === 'TspqJoinField'); const t = T.find((x) => x.props.TableAlias === j.props.RightTableAlias); from += `\n  INNER JOIN ${t ? t.props.TableName : j.props.RightTableAlias} ${j.props.RightTableAlias} ON ${j.props.LeftTableAlias}.${f && f.props.LeftFieldAlias} = ${j.props.RightTableAlias}.${f && f.props.RightFieldAlias}`; }
    sqlBox.value = `SELECT ${V.map((k) => `${fld(k)}${k.props.ValueAlias && k.props.ValueAlias !== k.props.Expression ? ` AS "${k.props.ValueAlias}"` : ''}`).join(',\n       ')}\n  FROM ${from}${where.length ? '\n WHERE ' + where.join('\n   AND ') : ''}${order.length ? '\n ORDER BY ' + order.join(', ') : ''}`;
  }
  // Preview : première page avec la source choisie dans Imprimer/Voir rapports
  const prevBox = el('div', { class: 'wizprev' });
  async function drawPreview() {
    const rw = wins.get('reports'), src = (rw && rw.source && rw.source()) || repSources()[0], m = repModel(o);
    prevBox.replaceChildren(el('div', { class: 'hint' }, 'Préparation…'));
    try {
      let html;
      if (m.kind === 'rpt') { const L = rptLayout(m); const r = m.aggregate ? await repAggRows(m, repParams(src, m)) : await repRows(repParams(src, m), 0, L.slots || 60); const pages = rptBuild(m, L, r.rows); html = rptPageHtml(m, L, pages[0], 0, pages.length, { outline: true }); }
      else { const L = spqLayout(m, { paper: 'A4', orient: m.cols.length > 12 ? 'landscape' : 'portrait', fit: true }); const r = await repRows(repParams(src, m), 0, L.count(0)); html = spqPageHtml(m, L, r.rows, 0, L.pages(r.total), { title: `Carnet de trafic ${S.info.myCall || ''}`, header: fileName.value, source: src.label.replace(/ \(.*$/, ''), footer: '' }); }
      const pg = el('div', { class: 'reppage' }); pg.innerHTML = html; pg.style.zoom = Math.min(1, (prevBox.clientWidth - 30) / (pg.firstChild ? parseFloat(pg.firstChild.style.width) * 96 / 72 : 800));
      prevBox.replaceChildren(el('div', { class: 'hint' }, `Source : ${src.label}`), pg);
    } catch (e) { prevBox.replaceChildren(el('div', { class: 'repmsg' }, 'Erreur : ' + e.message)); }
  }
  const panes = { Query: el('div', {}, tabsInfo, gridBox, dl), Layout: layoutBox, SQL: el('div', { class: 'wizpad' }, sqlBox), Preview: prevBox };
  const tabBtns = Object.keys(panes).map((t) => el('button', { class: 'tab' + (t === 'Query' ? ' on' : ''), onclick: () => showTab(t) }, t));
  function showTab(t) {
    tabBtns.forEach((b) => b.classList.toggle('on', (b.dataset.fr || b.textContent) === t));
    for (const [k, p] of Object.entries(panes)) p.hidden = k !== t;
    if (t === 'Query') { drawTables(); drawGrid(); } else if (t === 'Layout') drawLayout(); else if (t === 'SQL') drawSql(); else drawPreview();
  }
  const save = async (asNew) => {
    let f = fileName.value.trim(); const ext = isRpt ? '.rpt' : '.spq';
    if (!new RegExp(`\\${ext}$`, 'i').test(f)) f += ext;
    if (!REP_NAME_OK(f)) return alertWin('Nom de fichier invalide.');
    renumber();
    try {
      await api(`/api/reports/file?path=${encodeURIComponent(f)}${f !== pathRel || asNew ? '&new=1' : ''}`, { method: 'PUT', headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: writeDfm(o) + '\r\n' });
      pathRel = f; wins.get(id).setTitle(`Report Wizard: ${f}`);
      if (f.startsWith('@queries/')) { if (S.view && S.view.path === f) await openView(f); alertWin(`Recherche ${f.slice(9)} enregistrée.`); }
      else { const w = wins.get('reports'); if (w && w.reload) await w.reload(f); else winReports({ show: true }); alertWin(`Rapport ${f} enregistré.`); }
    } catch (e) { alertWin('Enregistrement impossible : ' + e.message + (/existe/.test(e.message) ? ' — changez le nom du fichier.' : '')); }
  };
  makeWin(id, String(pathRel || '').startsWith('@queries/') ? `Power Query: ${pathRel.slice(9)}` : `Report Wizard: ${pathRel || defName}`, el('div', { class: 'wizard' },
    el('div', { class: 'wiztools row' }, el('span', { class: 'lbl' }, 'Fichier:'), fileName,
      el('button', { class: 'primary', onclick: () => save(false) }, '💾 Enregistrer'), el('button', { onclick: () => showTab('Preview') }, '👁 Aperçu'), el('button', { onclick: () => closeWin(id) }, 'Fermer')),
    el('div', { class: 'tabs' }, ...tabBtns), ...Object.values(panes)), { w: Math.min(1250, $('#desk').clientWidth - 20), h: Math.min(720, $('#desk').clientHeight - 20), x: 10, y: 10 });
  showTab('Query');
}
const REP_NAME_OK = (f) => /\.(spq|rpt)$/i.test(f) && f.split('/').every((x) => x && x !== '..' && !x.startsWith('.') && x.trim() === x && !/[\\:*?"<>|\x00-\x1f]/.test(x));

// ---------------------------------------------------------------- impression
async function printPreview(pageOnly) {
  const p = new URLSearchParams({ limit: pageOnly ? S.pageSize : 5000, offset: pageOnly ? S.page * S.pageSize : 0, sort: S.sort, dir: S.dir });
  for (const [k, v] of Object.entries(currentFilters())) if (v) p.set(k, v);
  const w = window.open('', '_blank');
  if (!w) return alertWin('Le navigateur a bloqué la fenêtre d’aperçu : autorisez les fenêtres pop-up pour ce site.');
  w.document.write('<p style="font-family:sans-serif">Préparation…</p>');
  const r = await api('/api/qso?' + p);
  const cols = shownCols().filter(([k]) => !['lotw_status', 'eqsl_status', 'qsl_via'].includes(k));
  const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  w.document.open();
  w.document.write(`<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>${esc(S.info.db)} — carnet de trafic</title><style>
    body{font-family:Arial,sans-serif;font-size:9pt;margin:12mm}h1{font-size:13pt;margin:0 0 4px}p{margin:0 0 8px;color:#333}
    table{border-collapse:collapse;width:100%}th{background:#ddd;text-align:left;border:1px solid #999;padding:2px 4px;font-size:8pt}
    td{border:1px solid #bbb;padding:1px 4px;white-space:nowrap}tr:nth-child(even) td{background:#f4f4f4}
    .bar{margin-bottom:10px}@media print{.bar{display:none}@page{size:landscape;margin:10mm}}</style></head><body>
    <div class="bar"><button onclick="print()">Imprimer…</button> <button onclick="close()">Fermer</button></div>
    <h1>Carnet de trafic ${esc(S.info.myCall)} — ${esc(S.info.db)}</h1>
    <p>${esc(S.source.label)} · ${r.rows.length} QSO${r.total > r.rows.length ? ` sur ${r.total} (les ${r.rows.length} premiers)` : ''} · imprimé le ${new Date().toLocaleString('fr-BE')}</p>
    <table><thead><tr>${cols.map(([, l]) => `<th>${esc(l)}</th>`).join('')}</tr></thead><tbody>
    ${r.rows.map((q) => `<tr>${cols.map(([, , f]) => `<td>${esc(f(q))}</td>`).join('')}</tr>`).join('')}</tbody></table></body></html>`);
  w.document.close();
}
function printTable() { window.print(); }

// ---------------------------------------------------------------- Affiche › Statistique (nouveau) : « Sélectionner statistique / diplôme » puis le tableau par bande et mode
const STAT_ST = [['R', 'Rejected', '#7f1d1d', '#ffffff'], ['-', 'Needed', '#ff0000', '#000000'], ['W', 'Worked', '#ffff00', '#000000'], ['C', 'Confirmed by Card', '#00ff00', '#000000'],
  ['L', 'Confirmed electronically (LoTW / eQSL)', '#c0dcc0', '#000000'], ['CL', 'Confirmed by Card and electronically', '#a3a33a', '#000000'], ['S', 'Selected for submission', '#22c55e', '#000000'],
  ['E', 'Submitted', '#16a34a', '#000000'], ['A', 'Accepted', '#15803d', '#ffffff']];
const statColors = () => { const s = store.get('statColors', {}); return STAT_ST.map(([t, n, bg, fg], i) => ({ id: i, name: n, text: (s[i] && s[i].text) ?? t, bg: (s[i] && s[i].bg) || bg, fg: (s[i] && s[i].fg) || fg, asText: s[i] ? s[i].asText !== false : true })); };
const statCell = (bits) => (!bits ? 1 : (bits & 6) === 6 ? 5 : bits & 2 ? 3 : bits & 4 ? 4 : 2); // index dans STAT_ST
async function winStatNew(classic) {
  const id = 'statnew';
  if (wins.has(id)) return makeWin(id);
  await loadConfig();
  let stats = []; try { stats = (await api('/api/statdb')).stats || []; } catch (_) {}
  if (!stats.some((s) => /^DXCC$/i.test(s.name))) stats.unshift({ type: 'S', name: 'DXCC', description: 'DXCC award' });
  stats.sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true }));
  let reps = JSON.parse(JSON.stringify(CONFIG.statreps || [])), curStat = store.get('statCur', 'DXCC'), cur = reps.find((r) => r.name === store.get('statRep', '')) || reps[0] || null, dirty = false;
  const msg = el('div', { class: 'gmsg', 'aria-live': 'polite' });
  const statList = el('div', { class: 'stlist', role: 'listbox', 'aria-label': 'Sélectionner une statistique' });
  const open = store.get('statOpen', { P: false, S: true });
  const item = (s) => el('div', { class: 'sti' + (s.name === curStat ? ' cur' : ''), role: 'option', tabindex: 0, onclick: () => { curStat = s.name; drawStats(); }, ondblclick: () => ok() },
    el('div', { class: 'stn' }, s.name), s.description ? el('div', { class: 'std' }, s.description) : '');
  const grp = (k, t) => { const l = stats.filter((s) => (s.type === 'P' ? 'P' : 'S') === k); return [el('div', { class: 'stgrp', role: 'button', tabindex: 0, onclick: () => { open[k] = !open[k]; store.set('statOpen', open); drawStats(); } }, `${open[k] ? '⊟' : '⊞'} ${t} (${l.length})`), ...(open[k] ? l.map(item) : [])]; };
  const drawStats = () => statList.replaceChildren(...grp('P', 'Privé'), ...grp('S', 'Standard'));
  const repList = el('div', { class: 'stlist small', role: 'listbox', 'aria-label': 'Sélectionner le rapport' });
  const drawReps = () => repList.replaceChildren(el('div', { class: 'stgrp' }, '⊟ Privé'), ...[...reps].sort((x, y) => x.name.localeCompare(y.name, 'fr', { numeric: true })).map((r) => el('div', { class: 'sti' + (r === cur ? ' cur' : ''), role: 'option', tabindex: 0, onclick: () => { takeForm(); if (cur && !cur.name) reps = reps.filter((x) => x !== cur); cur = r; fill(); drawReps(); } }, r.name || '(sans nom)')));
  const fName = el('input', { 'aria-label': 'Nom', oninput: () => { dirty = true; } }), fDesc = el('input', { 'aria-label': 'Descr', oninput: () => { dirty = true; } });
  const BANDS = [...(CONFIG.bands || []).map((b) => b[0]), ...(CONFIG.repbands || []).map((g) => g.name)], MODES = [...(CONFIG.modes || []).map((m) => m[0]), ...(CONFIG.repmodes || []).map((g) => g.name)];
  const checks = (list) => { const m = new Map(); const box = el('div', { class: 'stchecks' }, ...list.map((n) => { const c = el('input', { type: 'checkbox', onchange: () => { dirty = true; } }); m.set(n, c); return el('label', { class: 'chk' }, c, ' ' + n); })); return { box, m }; };
  const cM = checks(MODES), cB = checks(BANDS);
  const opt = (t) => { const c = el('input', { type: 'checkbox', onchange: () => { dirty = true; } }); return [c, el('label', { class: 'chk' }, c, ' ' + t)]; };
  const [oDet, lDet] = opt('Détail'), [oTot, lTot] = opt('Total'), [oDesc, lDesc] = opt('Description'), [oWant, lWant] = opt('Désiré'), [oDel, lDel] = opt('Supprimé'), [oWOnly, lWOnly] = opt('Désirés seulement');
  oWant.disabled = oWOnly.disabled = true; lWant.title = lWOnly.title = 'Liste des désirés : pas encore reprise';
  const rBM = el('input', { type: 'radio', name: 'storder', onchange: () => { dirty = true; } }), rMB = el('input', { type: 'radio', name: 'storder', onchange: () => { dirty = true; } });
  function fill() {
    const r = cur || {}; fName.value = r.name || ''; fDesc.value = r.desc || '';
    for (const [n, c] of cM.m) c.checked = (r.modes || []).includes(n); for (const [n, c] of cB.m) c.checked = (r.bands || []).includes(n);
    oDet.checked = r.detail !== false; oTot.checked = r.total !== false; oDesc.checked = r.description !== false; oDel.checked = !!r.deleted; (r.order === 'mb' ? rMB : rBM).checked = true; dirty = false;
  }
  function takeForm() {
    if (!cur) return; cur.name = fName.value.trim(); cur.desc = fDesc.value.trim();
    cur.modes = MODES.filter((n) => cM.m.get(n).checked); cur.bands = BANDS.filter((n) => cB.m.get(n).checked);
    cur.detail = oDet.checked; cur.total = oTot.checked; cur.description = oDesc.checked; cur.deleted = oDel.checked; cur.order = rMB.checked ? 'mb' : 'bm';
  }
  const save = async () => { takeForm(); if (cur && !cur.name) { fName.focus(); return (msg.textContent = 'Donnez un nom au rapport.'); } if (cur && reps.some((r) => r !== cur && r.name.toLowerCase() === cur.name.toLowerCase())) return (msg.textContent = `Le rapport « ${cur.name} » existe déjà.`); try { CONFIG = await jpost('/api/config', { statreps: reps }, 'PUT'); dirty = false; drawReps(); msg.textContent = `Rapport « ${cur ? cur.name : ''} » enregistré.`; } catch (e) { msg.textContent = 'Erreur : ' + e.message; } };
  const ok = async () => {
    if (!cur) return (msg.textContent = 'Choisissez ou créez un rapport (bandes et modes).');
    takeForm(); if (!cur.bands.length || !cur.modes.length) return (msg.textContent = 'Cochez au moins une bande et un mode.');
    if (dirty) await save();
    store.set('statCur', curStat); store.set('statRep', cur.name); closeWin(id); winStatShow(curStat, JSON.parse(JSON.stringify(cur)), { classic });
  };
  const upRep = el('input', { type: 'file', hidden: true, accept: '.mdb,.sqlite,.db', onchange: async () => {
    const f = upRep.files[0]; if (!f) return; msg.textContent = `Envoi de ${f.name} et lecture des rapports… (un gros carnet peut prendre quelques minutes)`;
    try { const r = await api('/api/statreps/import', { method: 'POST', body: f }); await loadConfig(); reps = JSON.parse(JSON.stringify(CONFIG.statreps || [])); cur = reps.find((x) => x.name === (cur && cur.name)) || reps[0] || null; fill(); drawReps(); msg.textContent = `${r.n} rapports de statistique repris de Swisslog.`; }
    catch (e) { msg.textContent = 'Erreur : ' + e.message; } upRep.value = ''; } });
  const tabD = el('button', { class: 'tab', onclick: () => tab('d') }, 'Diplômes'), tabS = el('button', { class: 'tab on', onclick: () => tab('s') }, 'Statistiques');
  const tab = (t) => { tabD.classList.toggle('on', t === 'd'); tabS.classList.toggle('on', t === 's'); msg.textContent = t === 'd' ? 'Diplômes : liste pas encore reprise, utilisez l’onglet Statistiques.' : ''; };
  makeWin(id, 'Sélectionner statistique / diplôme', el('div', { class: 'stwin' },
    el('div', { class: 'stleft' }, el('div', { class: 'tabs' }, tabD, tabS), el('div', { class: 'ctcap' }, 'Sélectionner une statistique'), statList, el('div', { class: 'ctcap' }, 'Sélectionner le rapport'), repList),
    el('div', { class: 'stright' },
      el('fieldset', { class: 'srfs' }, el('legend', {}, 'Définition des rapports de statistique'), el('label', { class: 'agl' }, el('span', {}, 'Nom :'), fName), el('label', { class: 'agl' }, el('span', {}, 'Descr :'), fDesc)),
      el('div', { class: 'st2' }, el('fieldset', { class: 'srfs' }, el('legend', {}, 'Modes'), cM.box), el('fieldset', { class: 'srfs' }, el('legend', {}, 'Bandes'), cB.box)),
      el('fieldset', { class: 'srfs' }, el('legend', {}, "Options d'affichage"), el('div', { class: 'st2' },
        el('div', {}, el('div', { class: 'sth' }, 'Modifications'), el('label', { class: 'chk' }, rBM, ' Bande / Mode'), el('label', { class: 'chk' }, rMB, ' Mode / Bande')),
        el('div', { class: 'stopts' }, el('div', { class: 'sth', style: 'grid-column:span 2' }, 'Affichage'), lDet, lWant, lTot, lDel, lDesc, lWOnly))),
      el('div', { class: 'stbtns' }, el('button', { onclick: () => { if (!cur) return; confirmWin(`Supprimer le rapport « ${cur.name} » ?`, 'Supprime', async () => { reps = reps.filter((r) => r !== cur); cur = reps[0] || null; await jpost('/api/config', { statreps: reps }, 'PUT'); fill(); drawReps(); }); } }, '⇆ Supprime'),
        el('button', { onclick: () => { takeForm(); const base = cur ? JSON.parse(JSON.stringify(cur)) : { desc: '', bands: [], modes: [], order: 'bm', detail: true, total: true, description: true, deleted: false };
          // comme Swisslog : le nouveau rapport reprend les bandes, modes et options affichés, avec un nom vide à donner
          cur = { ...base, name: '' }; reps.push(cur); fill(); dirty = true; drawReps(); fName.focus(); msg.textContent = 'Nouveau rapport : donnez-lui un nom, choisissez les bandes et les modes, puis Sauve.'; } }, '⇄ Nouveau'),
        el('button', { onclick: save }, '💾 Sauve')),
      msg, el('div', { class: 'stbtns' }, el('button', { class: 'ok', onclick: ok }, '✔ OK'), el('button', { onclick: () => closeWin(id) }, '✖ Annuler'),
        el('button', { title: 'Reprendre les rapports de statistique (table STATREP) de votre carnet Swisslog .mdb', onclick: () => upRep.click() }, '📂 Rapports de Swisslog')), upRep)),
    { w: 1180, minW: 1100, h: 720, x: 80, y: 10 });
  drawStats(); drawReps(); fill();
  const c = statList.querySelector('.cur'); if (c) c.scrollIntoView({ block: 'center' });
}
// tableau : onglets Contacté / Attendu / Totaux, menu Fonctions (Rafraîchit, Couleurs, Style, Fermer)
// Statistique › clic sur une case : « QSOs pour <référence> — <bande> <mode> » (Statut = type de confirmation)
async function winStatQsos(stat, statName, row, col) {
  const id = 'statqsos';
  const qs = (v) => /^(y|v|1|true)$/i.test(String(v ?? ''));
  // Statut comme dans la statistique : W = contacté, C = carte QSL, L = LoTW / eQSL, CL = carte + LoTW
  const bitsOf = (q) => 1 | (qs(q.qsl_rcvd) ? 2 : 0) | (qs(q.lotw_rcvd) || qs(q.eqsl_rcvd) ? 4 : 0);
  const statut = (q) => ({ 1: 'W', 3: 'C', 5: 'L', 7: 'CL' })[bitsOf(q)];
  const SC = statColors();
  const ex = (q) => { try { return q.extra ? JSON.parse(q.extra) : {}; } catch (_) { return {}; } };
  const ck = (v) => el('td', { class: 'c' }, el('span', { class: 'sqck' + (v ? ' on' : '') }, v ? '✔' : ''));
  const C = [['Statut', (q) => statut(q)], ['Indicatif', (q) => q.call], ['Date', (q) => fmtDate(q.qso_date)], ['Heure', (q) => (q.time_on || '').slice(0, 5)], ['Fin', (q) => (q.time_off || '').slice(0, 5)],
    ['Action QSL', (q, x) => x.app_swisslog_qsl_action || ''], ['QSL Manager', (q) => q.qsl_via || ''], ['Opérateur', (q) => q.name || ''], ['QRG', (q) => q.freq ?? ''],
    ['QSL-R', (q) => qs(q.qsl_rcvd), 1], ['LOTW_Reç', (q) => qs(q.lotw_rcvd), 1], ['eQSL-reçue', (q) => qs(q.eqsl_rcvd), 1], ['eQSL AG', (q, x, ag) => ag, 1], ['QSL-S', (q) => qs(q.qsl_sent), 1],
    ['RST', (q) => q.rst_sent || ''], ['RST e', (q) => q.rst_rcvd || ''], ['Bande', (q) => q.band || ''], ['Mode', (q) => q.mode || ''], ['DXCC', (q) => (String(stat).toUpperCase() === 'DXCC' ? row.key : q.country || '')],
    ['Continent', (q) => q.cont || ''], ['IOTA', (q) => q.iota || ''], ['ITU', (q) => q.ituz ?? ''], ['QT', (q) => q.gridsquare || ''], ['QTH', (q) => q.qth || '']];
  // ordre des colonnes choisi en glissant les titres
  const so = store.get('sqOrder', null); if (Array.isArray(so)) C.sort((x, y) => (so.indexOf(x[0]) + 1 || 99) - (so.indexOf(y[0]) + 1 || 99));
  const thead = () => el('thead', {}, el('tr', {}, ...C.map((c) => el('th', { draggable: 'true', 'data-dt': 'sq', 'data-dk': c[0], title: 'Glisser sur un autre titre pour déplacer la colonne' }, c[0]))));
  let res = null;
  const tb = el('tbody'), st = el('span', { class: 'gmsg' }, 'Lecture…');
  const title = `QSOs ${row.key}${row.desc ? ' (' + row.desc + ')' : ''} — ${col.band} ${col.mode === '*' ? '' : col.mode} — ${statName}`;
  if (wins.has(id)) { const w = wins.get(id); w.setTitle(title); w.querySelector('.sqbody').replaceChildren(el('table', {}, thead(), tb)); w.querySelector('.sqinfo').replaceChildren(st); makeWin(id); }
  else makeWin(id, title, el('div', { class: 'sqwin' }, el('div', { class: 'sttools' }, el('span', { class: 'sqinfo' }, st)),
    el('div', { class: 'sqbody swgrid' }, el('table', {}, thead(), tb))), { w: Math.min(1500, $('#desk').clientWidth - 20), h: 360, x: 10, y: Math.max(0, $('#desk').clientHeight - 380) });
  try {
    const r = (res = await jpost('/api/stat-qsos', { stat, key: row.key, col }));
    render();
    const n = r.rows.length, nc = r.rows.filter((q) => bitsOf(q) > 1).length;
    st.textContent = `${n} QSO${n > 1 ? 's' : ''}, ${nc} confirmé${nc > 1 ? 's' : ''} — double-clic pour éditer un QSO · glisser un titre pour déplacer une colonne`;
  } catch (e) { st.textContent = 'Erreur : ' + e.message; }
  function render() {
    const r = res; if (!r) return; let cur = null;
    tb.replaceChildren(...r.rows.map((q, i) => { const x = ex(q), tr = el('tr', { class: i % 2 ? 'alt' : '', title: 'Double-clic : édite le QSO', onclick: () => { if (cur) cur.classList.remove('cur'); cur = tr; tr.classList.add('cur'); }, ondblclick: () => winEdit(q.id) },
      ...C.map(([h, f, isCk]) => { if (isCk) return ck(f(q, x, r.eqslAg[i])); if (h === 'Statut') { const s = SC[statCell(bitsOf(q))] || {}; return el('td', { class: 'sqst', style: `background:${s.bg};color:${s.fg}` }, statut(q)); }
        return el('td', { class: h === 'QRG' || h === 'ITU' ? 'n' : h === 'Indicatif' ? 'callb' : '' }, String(f(q, x, r.eqslAg[i]) ?? '')); })); return tr; }));
  }
  const w = wins.get(id); w.sqMove = (f, t, af) => { const keys = moveKey(C.map((c) => c[0]), f, t, af); C.sort((x, y) => keys.indexOf(x[0]) - keys.indexOf(y[0])); store.set('sqOrder', keys);
    const tbl = w.querySelector('.sqbody table'); tbl.querySelector('thead').replaceWith(thead()); render(); };
  if (!w.sqDnD) { w.sqDnD = true; colDnD(w, 'sq', (f, t, af) => w.sqMove(f, t, af)); }
}
async function winStatShow(stat, rep, opt = {}) {
  const classic = !!opt.classic, id = classic ? 'statclassic' : 'statshow';
  if (wins.has(id)) closeWin(id);
  const groupOf = (name, kind) => { const g = (kind === 'b' ? CONFIG.repbands : CONFIG.repmodes || []).find((x) => x.name === name); return g ? (kind === 'b' ? g.bands : g.modes) : [name]; };
  // ordre des bandes / modes choisi en glissant les titres (gardé par rapport)
  const ordKey = 'statOrder.' + rep.name, so = store.get(ordKey, null);
  const same = (x, y) => Array.isArray(x) && x.length === y.length && y.every((k) => x.includes(k));
  if (so && same(so.bands, rep.bands) && same(so.modes, rep.modes)) rep = { ...rep, bands: so.bands, modes: so.modes };
  const cols = [];
  const buildCols = () => { cols.length = 0;
    if (rep.order === 'mb') { for (const m of rep.modes) for (const b of rep.bands) cols.push({ band: b, mode: m, bands: groupOf(b, 'b'), modes: groupOf(m, 'm') }); }
    else for (const b of rep.bands) for (const m of rep.modes) cols.push({ band: b, mode: m, bands: groupOf(b, 'b'), modes: groupOf(m, 'm') }); };
  buildCols();
  // glisser un titre de bande (ou de mode) sur un autre : la colonne change de place, sans recalcul
  function moveStat(kind, from, to, after) {
    const old = cols.slice();
    if (kind === 'b') rep = { ...rep, bands: moveKey(rep.bands, from, to, after) }; else rep = { ...rep, modes: moveKey(rep.modes, from, to, after) };
    buildCols(); store.set(ordKey, { bands: rep.bands, modes: rep.modes });
    const map = cols.map((c) => old.findIndex((o) => o.band === c.band && o.mode === c.mode));
    if (data) data.rows.forEach((r) => { if (r.cells) r.cells = map.map((i) => r.cells[i]); });
    draw();
  }
  let data = null, view = 'c', clSearch = '';
  const body = el('div', { class: 'stview' }), info = el('span', { class: 'gmsg' });
  // clic sur une case C / L / CL / W : les QSO de cette référence pour cette bande et ce mode
  body.addEventListener('click', (e) => {
    const td = e.target.closest('td.stc'), tr = td && td.closest('tr[data-k]'); if (!td || !tr || !data) return;
    const lead = classic ? 1 : rep.description ? 2 : 1, i = td.cellIndex - lead, r = data.rows.find((x) => x.key === tr.dataset.k);
    if (!r || !r.cells || !r.cells[i] || !cols[i]) return;
    body.querySelectorAll('td.stsel').forEach((x) => x.classList.remove('stsel')); td.classList.add('stsel');
    winStatQsos(stat, data.def.name, r, cols[i]);
  });
  colDnD(body, 'stb', (f, t, af) => moveStat('b', f, t, af)); colDnD(body, 'stm', (f, t, af) => moveStat('m', f, t, af));
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function matrixHtml(rows) {
    const C = statColors(), top = rep.order === 'mb' ? 'mode' : 'band', sub = top === 'band' ? 'mode' : 'band', g = [];
    for (const c of cols) { if (!g.length || g[g.length - 1].k !== c[top]) g.push({ k: c[top], n: 0 }); g[g.length - 1].n++; }
    const w = store.get('statColW', 16) + 10;
    // trait épais entre deux bandes (ou deux modes)
    const gs = (i) => (i > 0 && cols[i][top] !== cols[i - 1][top] ? ' gs' : '');
    let h = classic ? `<table class="stm classic"><thead><tr><th class="stk kl"></th>${g.map((x, j) => `<th class="stg${j ? ' gs' : ''}" colspan="${x.n}" draggable="true" data-dt="st${top === 'band' ? 'b' : 'm'}" data-dk="${esc(x.k)}" title="Glisser sur une autre ${top === 'band' ? 'bande' : 'colonne'} pour la déplacer">${esc(x.k)}</th>`).join('')}</tr><tr><th class="stk kl"><input class="stsearch" aria-label="Recherche" placeholder="recherche…"></th>${cols.map((c, i) => `<th class="stsub vert${gs(i)}" draggable="true" data-dt="st${sub === 'band' ? 'b' : 'm'}" data-dk="${esc(c[sub])}"><span>${esc(c[sub])}</span></th>`).join('')}</tr></thead><tbody>`
      : `<table class="stm"><thead><tr><th class="stk" ${rep.description ? 'colspan="2"' : ''}></th>${g.map((x, j) => `<th class="stg${j ? ' gs' : ''}" colspan="${x.n}" draggable="true" data-dt="st${top === 'band' ? 'b' : 'm'}" data-dk="${esc(x.k)}" title="Glisser sur une autre ${top === 'band' ? 'bande' : 'colonne'} pour la déplacer">${esc(x.k)}</th>`).join('')}</tr>`
      + `<tr><th class="stk">Clé</th>${rep.description ? '<th class="stdesc">Description</th>' : ''}${cols.map((c, i) => `<th class="stsub${gs(i)}" draggable="true" data-dt="st${sub === 'band' ? 'b' : 'm'}" data-dk="${esc(c[sub])}" style="min-width:${w}px">${esc(c[sub])}</th>`).join('')}</tr></thead><tbody>`;
    for (const r of rows) {
      h += classic ? `<tr data-k="${esc(r.key)}"${r.deleted ? ' class="stdel"' : ''}><td class="stk kl">${esc(r.key)}${rep.description && r.desc ? ' - ' + esc(r.desc) : ''}</td>` : `<tr data-k="${esc(r.key)}"${r.deleted ? ' class="stdel"' : ''}><td class="stk">${esc(r.key)}</td>${rep.description ? `<td class="stdesc">${esc(r.desc)}</td>` : ''}`;
      if (rep.detail !== false) for (let i = 0; i < cols.length; i++) { const v = r.cells ? r.cells[i] : 0;
        if (classic) { h += v & 6 ? `<td class="stc${gs(i)} k-c">C</td>` : v ? `<td class="stc${gs(i)} k-w">W</td>` : `<td class="stc${gs(i)} k-n">-</td>`; continue; }
        const s = C[statCell(v)]; h += `<td class="stc${gs(i)}" style="background:${s.bg};color:${s.fg}">${s.asText ? esc(s.text) : ''}</td>`; }
      h += '</tr>';
    }
    if (rep.total !== false && !classic) {
      const wk = cols.map((_, i) => rows.filter((r) => r.cells && r.cells[i]).length), cf = cols.map((_, i) => rows.filter((r) => r.cells && r.cells[i] & 6).length);
      h += `<tr class="sttot"><td class="stk">Total</td>${rep.description ? '<td class="stdesc">contactés / confirmés</td>' : ''}${cols.map((_, i) => `<td class="stc${gs(i)}">${wk[i]}<br>${cf[i]}</td>`).join('')}</tr>`;
    }
    return h + '</tbody></table>';
  }
  // Totaux : entités distinctes ; la ligne « Total toutes bandes » ne fait pas la somme des bandes mais compte chaque entité une seule fois
  function totalsHtml() {
    const rows = data.rows.filter((r) => r.cells), modes = rep.modes, bands = rep.bands;
    const ix = (b, m) => cols.findIndex((c) => c.band === b && c.mode === m);
    const cnt = (pred) => { let w = 0, c = 0; for (const r of rows) { let ww = false, cc = false; for (const i of pred) { const v = r.cells[i]; if (v) ww = true; if (v & 6) cc = true; } if (ww) w++; if (cc) c++; } return [w, c]; };
    const line = (label, b) => `<tr${b ? '' : ' class="sttot"'}><td class="stk">${esc(classic && !b ? 'Tot.' : label)}</td>${[...modes.map((m) => cnt(b ? [ix(b, m)] : bands.map((x) => ix(x, m)))), cnt(b ? modes.map((m) => ix(b, m)) : cols.map((_, i) => i))].map(([w, c]) => `<td class="stn gs">${w}</td><td class="stn">${c}</td>`).join('')}</tr>`;
    return `<table class="stm tot${classic ? ' classic' : ''}"><thead><tr><th class="stg">${classic ? '' : 'Mode'}</th>${[...modes, classic ? 'Total' : 'Tous modes'].map((m) => `<th class="stg gs" colspan="2"${modes.includes(m) ? ` draggable="true" data-dt="stm" data-dk="${esc(m)}"` : ''}>${esc(m)}</th>`).join('')}</tr><tr><th class="stsub">Bande</th>${[...modes, 'x'].map(() => '<th class="stsub gs">Contacté</th><th class="stsub">confirmé</th>').join('')}</tr></thead><tbody>`
      + bands.map((b) => line(b, b)).join('') + line('Total toutes bandes', null) + '</tbody></table>';
  }
  function draw() {
    if (!data) return;
    if (classic) {
      body.innerHTML = `<div class="stcl-m">${matrixHtml(data.rows)}</div><div class="stcl-t">${totalsHtml()}</div>`;
      const s = body.querySelector('.stsearch'); s.value = clSearch; s.addEventListener('input', () => { clSearch = s.value; const q = s.value.trim().toUpperCase(); const trs = [...body.querySelectorAll('.stcl-m tbody tr')];
        trs.forEach((tr) => tr.classList.remove('hit')); if (!q) return; const tr = trs.find((x) => x.firstChild.textContent.toUpperCase().startsWith(q)) || trs.find((x) => x.firstChild.textContent.toUpperCase().includes(q)); if (tr) { tr.classList.add('hit'); tr.scrollIntoView({ block: 'center' }); } });
      const n = data.rows.filter((r) => r.cells), cf = n.filter((r) => r.cells.some((v) => v & 6));
      info.textContent = `${n.length} ${TR_('contactés')}, ${cf.length} ${TR_('confirmés (carte, LoTW ou eQSL)')}`; return;
    }
    tabs.forEach(([k, b]) => b.classList.toggle('on', k === view));
    if (view === 't') body.innerHTML = totalsHtml();
    else body.innerHTML = matrixHtml(view === 'a' ? data.rows.filter((r) => !(r.cells && r.cells.some((v) => v & 6))) : data.rows);
    const n = data.rows.filter((r) => r.cells), cf = n.filter((r) => r.cells.some((v) => v & 6));
    info.textContent = `${data.def.name} — ${rep.name} : ${n.length} ${TR_('contactés')}, ${cf.length} ${TR_('confirmés')}` + (view === 'a' ? `, ${data.rows.length - cf.length} ${TR_('attendus')}` : '') + (data.warn.length ? ' · ' + data.warn.join(' · ') : '');
  }
  async function refresh() {
    body.innerHTML = '<div class="hint" style="padding:20px">Calcul de la statistique…</div>';
    try { data = await jpost('/api/stat-matrix', { stat, cols, deleted: !!rep.deleted }); draw(); } catch (e) { body.innerHTML = ''; info.textContent = 'Erreur : ' + e.message; }
  }
  function preview(printNow) {
    if (!data) return;
    const w = window.open('', '_blank'); if (!w) return alertWin('Le navigateur a bloqué la fenêtre d’aperçu.');
    const P = statPage(), Fm = statFormat(), now = new Date().toLocaleString('fr-BE').slice(0, 16), title = `${data.def.name} — ${rep.name}`;
    const sub = (s) => String(s || '').replace(/\[Date\]/g, now.slice(0, 10)).replace(/\[Heure\]/g, now.slice(11)).replace(/\[Titre\]/g, title);
    const tbl = body.cloneNode(true); if (!Fm.bands) tbl.querySelectorAll('thead tr:first-child').forEach((x) => x.remove()); if (!Fm.heads) tbl.querySelectorAll('thead').forEach((x) => x.remove());
    w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>@page{size:${P.paper} ${P.orient};margin:${P.mt}mm ${P.mr}mm ${P.mb}mm ${P.ml}mm}body{font:11px Arial;margin:0}
      table{border-collapse:collapse;zoom:${P.scale / 100}}th,td{border:1px solid #888;padding:1px 4px;text-align:center;white-space:nowrap}${P.gray ? 'html{filter:grayscale(1)}' : ''}.stg{background:#f00;color:#fff}.stsub{background:#fc3}.stk,.stdesc{text-align:left}.sttot td{font-weight:bold;background:#dbeafe}.stn{text-align:right}
      *{-webkit-print-color-adjust:exact;print-color-adjust:exact}thead{display:table-header-group}.hd,.ft{display:flex;justify-content:space-between;margin:4px 0}.tt{font-size:15px;font-weight:bold;text-align:center;margin:4px 0}</style></head><body>
      <div class="hd"><span>${esc(sub(P.hl))}</span><span>${esc(sub(P.hc))}</span><span>${esc(sub(P.hr))}</span></div>${Fm.title ? `<div class="tt">${esc(title)}</div>` : ''}${tbl.innerHTML}
      ${Fm.footer ? `<div class="ft"><span>${esc(sub(P.fl))}</span><span>${esc(sub(P.fc))}</span><span>${esc(sub(P.fr))}</span></div>` : ''}${printNow ? '<script>setTimeout(()=>print(),300)<\/script>' : ''}</body></html>`);
    w.document.close();
  }
  const tabs = [['c', 'Contacté'], ['a', 'Attendu'], ['t', 'Totaux']].map(([k, t]) => [k, el('button', { class: 'tab', onclick: () => { view = k; draw(); } }, t)]);
  const fmenu = [['⟳ Rafraîchit les Statistiques', refresh], ['🎨 Couleurs', () => winStatColors(draw)], ['A Style', () => winStatStyle()], SEP, ...(WINONLY ? [] : [['⧉ Fenêtre autonome', () => detachWin(id)]]), ['Fermer', () => closeWin(id)]];
  const fbtn = el('div', { class: 'menu wmenu' }); const drop = el('div', { class: 'drop', role: 'menu' });
  fbtn.append(el('button', { onclick: (e) => { e.stopPropagation(); const was = fbtn.classList.contains('open'); closeMenus(); if (!was) { drop.replaceChildren(); buildItems(fmenu, drop); fbtn.classList.add('open'); } } }, 'Fonctions ▾'), drop);
  makeWin(id, classic ? `Statistique [${stat} / ${rep.name}]` : `${stat} — ${rep.name}`, el('div', { class: 'stshow' + (classic ? ' classic' : '') },
    el('div', { class: 'sttools' }, fbtn, el('button', { onclick: () => winStatColors(draw) }, '🎨 Couleurs'), el('button', { onclick: () => winStatStyle() }, 'A Style'), el('button', { title: 'Rafraîchit les Statistiques', 'aria-label': 'Rafraîchit les Statistiques', onclick: refresh }, '⟳'),
      el('button', { title: 'Imprime', 'aria-label': 'Imprime', onclick: () => preview(true) }, '🖶'), el('button', { title: 'Prévisualise', 'aria-label': 'Prévisualise', onclick: () => preview(false) }, '🔍 Prévisualise'),
      el('button', { title: 'Format de rapport', 'aria-label': 'Format de rapport', onclick: () => winStatFormat() }, '⚙'), el('button', { title: 'Mise en page', 'aria-label': 'Mise en page', onclick: () => winStatPage() }, '📖 Mise en page'), info),
    classic ? '' : el('div', { class: 'tabs' }, ...tabs.map((x) => x[1])), body), { w: Math.min(1400, $('#desk').clientWidth - 20), h: Math.min(820, $('#desk').clientHeight - 20), x: 10, y: 4, detach: { k: 'statshow', a: { stat, rep, opt: { classic } } } });
  document.querySelector(`.win[data-id="${id}"]`)?.classList.add('st-' + (store.get('statStyle', 'standard')));
  refresh();
}
// impression des statistiques : « Mise en page » (livre ouvert) et « Format de rapport » (roue dentée)
const statPage = () => ({ paper: 'A4', orient: 'landscape', ml: 12.7, mt: 12.7, mr: 12.7, mb: 12.7, hl: '[Date] [Heure]', hc: '', hr: '', fl: '', fc: '', fr: '[Titre]', scale: 100, gray: false, ...store.get('statPage', {}) });
const statFormat = () => ({ title: true, bands: true, heads: true, footer: false, ...store.get('statFormat', {}) });
function winStatPage() {
  const id = 'statpage'; if (wins.has(id)) return makeWin(id);
  const P = statPage();
  const PAP = [['A4', 'A4', 210, 297], ['letter', 'Letter', 215.9, 279.4], ['legal', 'Legal', 215.9, 355.6], ['A5', 'A5', 148, 210], ['A3', 'A3', 297, 420], ['B5', 'B5', 176, 250]];
  const paper = el('div', { class: 'stlist small pglist', role: 'listbox', 'aria-label': 'Type de papier' }), dim = el('div', { class: 'hint' });
  const drawP = () => { paper.replaceChildren(...PAP.map(([k, t]) => el('div', { class: 'sti' + (k === P.paper ? ' cur' : ''), role: 'option', tabindex: 0, onclick: () => { P.paper = k; drawP(); } }, '🗎 ' + t))); const p = PAP.find((x) => x[0] === P.paper) || PAP[0]; const [w, h] = P.orient === 'landscape' ? [p[3], p[2]] : [p[2], p[3]]; dim.textContent = `Largeur : ${w.toFixed(2).replace('.', ',')} mm · Hauteur : ${h.toFixed(2).replace('.', ',')} mm`; };
  const rP = el('input', { type: 'radio', name: 'pgo', checked: P.orient === 'portrait', onchange: () => { P.orient = 'portrait'; drawP(); } }), rL = el('input', { type: 'radio', name: 'pgo', checked: P.orient === 'landscape', onchange: () => { P.orient = 'landscape'; drawP(); } });
  const gray = el('input', { type: 'checkbox', checked: P.gray, onchange: () => { P.gray = gray.checked; } });
  const num = (k, lab) => el('label', { class: 'agl' }, el('span', {}, lab), el('input', { type: 'number', step: '0.1', min: 0, value: P[k], style: 'width:90px', oninput: (e) => { P[k] = +e.target.value || 0; } }), ' mm');
  const txt = (k, lab) => el('label', { class: 'agl' }, el('span', {}, lab), el('input', { value: P[k], oninput: (e) => { P[k] = e.target.value; } }));
  const panes = {
    Page: el('div', { class: 'pgpane' }, el('fieldset', { class: 'srfs' }, el('legend', {}, 'Papier'), paper, dim),
      el('div', {}, el('fieldset', { class: 'srfs' }, el('legend', {}, 'Orientation'), el('label', { class: 'chk' }, rP, ' Portrait'), el('label', { class: 'chk' }, rL, ' Paysage')),
        el('fieldset', { class: 'srfs' }, el('legend', {}, 'Ombrage'), el('label', { class: 'chk' }, gray, ' Imprimer en utilisant des niveaux de gris')))),
    Marges: el('div', { class: 'pgcol' }, num('ml', 'Gauche :'), num('mt', 'Haut :'), num('mr', 'Droite :'), num('mb', 'Bas :')),
    'Entête/Pied de page': el('div', { class: 'pgcol' }, el('div', { class: 'sth' }, 'Entête'), txt('hl', 'Gauche :'), txt('hc', 'Centre :'), txt('hr', 'Droite :'), el('div', { class: 'sth' }, 'Pied de page'), txt('fl', 'Gauche :'), txt('fc', 'Centre :'), txt('fr', 'Droite :'),
      el('div', { class: 'hint' }, 'Champs : [Date] [Heure] [Titre]. Le n° de page est ajouté par le navigateur (option « En-têtes et pieds de page » de sa boîte d’impression).')),
    Echelle: el('div', { class: 'pgcol' }, el('label', { class: 'agl' }, el('span', {}, 'Ajuster à :'), el('input', { type: 'number', min: 20, max: 200, value: P.scale, style: 'width:80px', oninput: (e) => { P.scale = Math.max(20, Math.min(200, +e.target.value || 100)); } }), ' % de la taille normale')) };
  const tabs = Object.keys(panes).map((k) => el('button', { class: 'tab', onclick: () => show(k) }, k));
  const show = (k) => { tabs.forEach((b) => b.classList.toggle('on', (b.dataset.fr || b.textContent) === k)); for (const [n, p] of Object.entries(panes)) p.hidden = n !== k; };
  makeWin(id, 'Mise en page : Style standard', el('div', { class: 'pgwin' }, el('div', { class: 'tabs' }, ...tabs), ...Object.values(panes),
    el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: () => { store.set('statPage', P); closeWin(id); } }, '✔ OK'), el('button', { onclick: () => closeWin(id) }, 'Annuler'))), { w: 640, x: 320, y: 60 });
  drawP(); show('Page');
}
function winStatFormat() {
  const id = 'statformat'; if (wins.has(id)) return makeWin(id);
  const F = statFormat();
  const cb = (k, t) => el('label', { class: 'chk' }, el('input', { type: 'checkbox', checked: F[k], onchange: (e) => { F[k] = e.target.checked; } }), ' ' + t);
  makeWin(id, 'Format de rapport', el('div', {}, el('fieldset', { class: 'srfs' }, el('legend', {}, 'Montrer'), cb('title', 'Titre'), cb('bands', 'Bandes'), cb('heads', 'Entêtes'), cb('footer', 'Pied de page')),
    el('div', { class: 'hint' }, 'Les autres réglages du « Format de rapport » de Swisslog (cartes, textures, look…) n’ont pas d’équivalent dans le navigateur.'),
    el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: () => { store.set('statFormat', F); closeWin(id); } }, '✔ OK'), el('button', { onclick: () => closeWin(id) }, 'Annuler'))), { w: 420, x: 360, y: 80 });
}
// Fonctions › Couleurs : « Statistique Couleurs »
function winStatColors(after) {
  const id = 'statcolors'; if (wins.has(id)) return makeWin(id);
  const C = statColors(); let cur = C[4];
  const tb = el('tbody');
  const fText = el('input', { 'aria-label': 'Texte', maxlength: 3, style: 'width:60px' }), fBg = el('input', { type: 'color', 'aria-label': 'Couleur de fond' }), fFg = el('input', { type: 'color', 'aria-label': 'Couleur du texte' });
  const fAs = el('input', { type: 'checkbox', 'aria-label': 'Afficher comme texte' }), fW = el('input', { type: 'number', min: 10, max: 60, value: store.get('statColW', 16), 'aria-label': 'Largeur colonne', style: 'width:70px' });
  const item = el('input', { readOnly: true, 'aria-label': 'Item sélectionné' }), sample = el('span', { class: 'stsample' });
  const take = () => { cur.text = fText.value; cur.bg = fBg.value; cur.fg = fFg.value; cur.asText = fAs.checked; draw(); };
  for (const f of [fText, fBg, fFg, fAs]) f.addEventListener('input', take), f.addEventListener('change', take);
  function show(c) { cur = c; item.value = c.name; fText.value = c.text; fBg.value = c.bg; fFg.value = c.fg; fAs.checked = c.asText; draw(); }
  function draw() { tb.replaceChildren(...C.map((c) => el('tr', { class: c === cur ? 'cur' : '', onclick: () => show(c) }, el('td', {}, c.name), el('td', { class: 'stc', style: `background:${c.bg};color:${c.fg}` }, c.asText ? c.text : '')))); sample.textContent = cur.asText ? cur.text : ''; sample.style.cssText = `background:${cur.bg};color:${cur.fg}`; }
  const ok = () => { store.set('statColors', Object.fromEntries(C.map((c) => [c.id, { text: c.text, bg: c.bg, fg: c.fg, asText: c.asText }]))); store.set('statColW', Math.max(10, Math.min(60, +fW.value || 16))); closeWin(id); if (after) after(); };
  makeWin(id, 'Statistique Couleurs', el('div', { class: 'scwin' },
    el('div', { class: 'sccol' }, el('div', { class: 'ctcap' }, 'Réglages actuels'), el('table', { class: 'mini-table sctab' }, el('thead', {}, el('tr', {}, el('th', {}, 'Statut'), el('th', {}, 'Texte'))), tb)),
    el('div', { class: 'sccol' }, el('fieldset', { class: 'srfs' }, el('legend', {}, 'Item sélectionné'), el('div', { class: 'agl' }, item, sample)),
      el('fieldset', { class: 'srfs' }, el('legend', {}, 'Définir les propriétés de texte'), el('label', { class: 'agl' }, el('span', {}, 'Texte :'), fText), el('label', { class: 'agl' }, el('span', {}, 'Couleur :'), fBg, el('span', {}, 'Texte :'), fFg)),
      el('label', { class: 'chk' }, fAs, ' Afficher comme texte'), el('label', { class: 'agl' }, el('span', {}, 'Largeur colonne'), fW),
      el('div', { class: 'wbtns' }, el('button', { onclick: () => { store.set('statColors', {}); closeWin(id); winStatColors(after); } }, 'Couleurs d’origine'), el('button', { class: 'ok', onclick: ok }, '✔ OK'), el('button', { onclick: () => closeWin(id) }, '✖ Annuler')))), { w: 640, x: 300, y: 60 });
  show(cur);
}
// Fonctions › Style : « Gestionnaire de style de grille » (feuilles de style prédéfinies)
function winStatStyle() {
  const id = 'statstyle'; if (wins.has(id)) return makeWin(id);
  const STY = [['standard', 'Standard'], ['stat', 'Affichage statistique'], ['brique', 'Brique'], ['desert', 'Désert'], ['aubergine', 'Aubergine'], ['lilas', 'Lilac'], ['erable', 'Erable']];
  let cur = store.get('statStyle', 'standard');
  const list = el('div', { class: 'stlist small', role: 'listbox', 'aria-label': 'Feuilles de style prédéfinies' });
  const draw = () => list.replaceChildren(...STY.map(([k, t]) => el('div', { class: 'sti' + (k === cur ? ' cur' : ''), role: 'option', tabindex: 0, onclick: () => { cur = k; draw(); apply(); } }, t)));
  const apply = () => { store.set('statStyle', cur); const w = document.querySelector('.win[data-id="statshow"]'); if (w) { w.className = w.className.replace(/\bst-\w+/g, '').trim(); w.classList.add('st-' + cur); } };
  makeWin(id, 'Gestionnaire de style de grille', el('div', {}, el('div', { class: 'qmh' }, 'Sélectionner / Modifier le style pour la grille sélectionnée'), el('div', { class: 'ctcap' }, 'Feuilles de style prédéfinies'), list,
    el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: () => closeWin(id) }, '✔ OK'))), { w: 420, x: 360, y: 80 });
  draw();
}
// Affiche › Agenda / Rendez-vous / DX Alertes : « Affichage Agenda / DX Alertes » de Swisslog (table SCHEDULE), par carnet
async function winAgenda() {
  const id = 'agenda';
  if (wins.has(id)) return makeWin(id);
  await loadConfig();
  const rows = (CONFIG.agenda || []).map((r) => ({ ...r }));
  let cur = null, editing = false, isNew = false;
  const msg = el('span', { class: 'gmsg', 'aria-live': 'polite' });
  const F = { call: el('input', { class: 'up', 'aria-label': 'Indicatif' }), d1: el('input', { type: 'date', 'aria-label': 'Date début' }), t1: el('input', { type: 'time', 'aria-label': 'Heure début', value: '00:00' }),
    d2: el('input', { type: 'date', 'aria-label': 'Date de fin' }), t2: el('input', { type: 'time', 'aria-label': 'Heure de fin', value: '00:00' }), status: el('input', { 'aria-label': 'Statut' }),
    alert: el('input', { type: 'checkbox', 'aria-label': 'Alerte DX' }), desc: el('input', { 'aria-label': 'Description' }), comment: el('textarea', { rows: 3, 'aria-label': 'Commentaires' }) };
  const dt = (s) => (s ? fmtDate(s.slice(0, 10)) + (s.length > 10 && s.slice(11, 16) !== '00:00' ? ' ' + s.slice(11, 16) : '') : '');
  const g = swGrid([{ label: 'Indicatif', ro: true, w: 100 }, { label: 'Date', ro: true, w: 110 }, { label: 'Date de fin', ro: true, w: 110 }, { label: 'Description', ro: true, w: 240 }, { label: 'Statut', ro: true, w: 90 }, { label: 'Commentaires', ro: true, w: 90 }, { label: 'Alerte DX', ro: true, w: 70 }], [],
    { sort: 1, onSelect: (r) => { if (!editing) show(r ? r.o : null); } });
  const toRow = (r) => Object.assign([r.call, dt(r.start), dt(r.end), r.desc, r.status, r.comment ? '(Memo)' : '', r.alert ? 'Oui' : ''], { o: r });
  const redraw = (keep) => { g.set(rows.map(toRow)); const r = g._rows().find((x) => x.o === keep); if (r) g.select(r); };
  const setEdit = (on) => { editing = on; for (const f of Object.values(F)) { if (f.type === 'checkbox') f.disabled = !on; else f.readOnly = !on; f.classList.toggle('ctedit', on); } bSave.disabled = !on; };
  function show(r) {
    cur = r; const s = (r && r.start) || '', e = (r && r.end) || '';
    F.call.value = r ? r.call : ''; F.d1.value = s.slice(0, 10); F.t1.value = s.slice(11, 16) || '00:00'; F.d2.value = e.slice(0, 10); F.t2.value = e.slice(11, 16) || '00:00';
    F.status.value = r ? r.status : ''; F.alert.checked = !!(r && r.alert); F.desc.value = r ? r.desc : ''; F.comment.value = r ? r.comment : '';
  }
  const collect = () => ({ call: F.call.value.trim().toUpperCase(), start: F.d1.value ? `${F.d1.value} ${F.t1.value || '00:00'}` : '', end: F.d2.value ? `${F.d2.value} ${F.t2.value || '00:00'}` : '',
    status: F.status.value.trim(), alert: F.alert.checked, desc: F.desc.value.trim(), comment: F.comment.value });
  const persist = async () => { CONFIG = await jpost('/api/config', { agenda: rows }, 'PUT'); };
  const nouveau = () => { isNew = true; cur = null; show(null); F.d1.value = new Date().toLocaleDateString('sv'); setEdit(true); F.call.focus(); msg.textContent = 'Nouveau rendez-vous : remplissez puis Sauve.'; };
  const edite = () => { if (!cur) return; isNew = false; setEdit(true); F.call.focus(); };
  const sauve = async () => {
    const r = collect(); if (!r.call && !r.desc) return (msg.textContent = 'Indiquez au moins l’indicatif ou une description.');
    let target = r; if (isNew) rows.push(r); else if (cur) target = Object.assign(cur, r);
    try { await persist(); setEdit(false); isNew = false; redraw(target); show(target); msg.textContent = 'Enregistré.'; } catch (e) { msg.textContent = 'Erreur : ' + e.message; }
  };
  const supprime = () => { if (!cur) return; confirmWin(`Supprimer le rendez-vous ${cur.call || ''} ${cur.desc || ''} ?`, 'Supprime', async () => { rows.splice(rows.indexOf(cur), 1); await persist(); cur = null; redraw(); show(g.current() ? g.current().o : null); }); };
  const bSave = el('button', { onclick: sauve, disabled: true }, '💾 Sauve');
  const L = (t, ...f) => el('label', { class: 'agl' }, el('span', {}, t), ...f);
  makeWin(id, 'Affichage Agenda / DX Alertes', el('div', { class: 'agwin' },
    el('div', { class: 'agform' },
      L('Indicatif', F.call), L('Date début', F.d1, F.t1), L('Statut', F.status),
      el('span'), L('Date de fin', F.d2, F.t2), el('label', { class: 'chk agalert' }, 'Alerte DX ', F.alert),
      el('label', { class: 'agl wide' }, el('span', {}, 'Description'), F.desc), el('label', { class: 'agl wide' }, el('span', {}, 'Commentaires'), F.comment)),
    el('div', { class: 'aggrid' }, g.el), msg,
    el('div', { class: 'agbtns' }, el('button', { onclick: nouveau }, '⇄ Nouveau'), el('button', { onclick: edite }, '📝 Edite'), bSave, el('button', { onclick: supprime }, '⇆ Supprime'),
      el('button', { class: 'ok', onclick: async () => { if (editing) await sauve(); closeWin(id); } }, '✔ OK'), el('button', { onclick: () => closeWin(id) }, '✖ Annuler'))), { w: 760, h: 560, x: 260, y: 40 });
  redraw(); setEdit(false); show(g.current() ? g.current().o : null);
}
// ---------------------------------------------------------------- Affiche › Tour de Table : participants enregistrés par tour de table, stations actives de la séance
async function winNet() {
  const id = 'net';
  if (wins.has(id)) return makeWin(id);
  await loadConfig();
  let nets = JSON.parse(JSON.stringify(CONFIG.nets || [])), cur = null, dirty = false;
  const msg = el('span', { class: 'gmsg', 'aria-live': 'polite' }), say = (t) => { msg.textContent = t || ''; };
  const hm = () => utcNow().slice(11, 16);
  const sesKey = () => 'net_' + (cur ? cur.name : '');
  let ses = { active: [], on: -1 };
  const sel = el('select', { 'aria-label': 'Tour de Table', onchange: () => choose(sel.value) });
  const gA = swGrid([{ label: 'Indicatif', ro: true, w: 110 }, { label: 'Nom', ro: true, w: 180 }, { label: 'Heure début:', ro: true, w: 90 }, { label: 'Dernier actif', ro: true, w: 90 }], [], {});
  const gP = swGrid([{ label: 'Au T.de T.', type: 'c', w: 70 }, { label: 'Indicatif', w: 110 }, { label: 'Nom', w: 160 }], [], { sort: 1, onChange: () => { dirty = true; } });
  const saveSes = () => store.set(sesKey(), ses);
  function drawActive(keepCall) {
    gA.set(ses.active.map((s, i) => Object.assign([s.call, s.name || '', s.start || '', s.last || ''], { o: s, i })));
    const r = gA._rows().find((x) => x.o.call === (keepCall || (ses.active[ses.on] || {}).call)); if (r) gA.select(r);
    gA.el.querySelectorAll('tbody tr').forEach((tr, k) => tr.classList.toggle('onair', k === ses.on));
  }
  function choose(name) {
    cur = nets.find((n) => n.name === name) || null; store.set('netCur', cur ? cur.name : '');
    sel.replaceChildren(el('option', { value: '' }, ''), ...nets.map((n) => el('option', { value: n.name }, n.name))); sel.value = cur ? cur.name : '';
    gP.set(cur ? cur.members.map((m) => [!!m.on, m.call, m.name || '']) : []); dirty = false;
    ses = cur ? store.get(sesKey(), { active: [], on: -1 }) : { active: [], on: -1 }; drawActive();
  }
  const members = () => gP._rows().map((r) => ({ on: !!r[0], call: String(r[1] || '').trim().toUpperCase(), name: String(r[2] || '').trim() })).filter((m) => m.call);
  async function saveNets(text) {
    if (cur) cur.members = members();
    try { CONFIG = await jpost('/api/config', { nets }, 'PUT'); dirty = false; say(text || `Tour de table « ${cur ? cur.name : ''} » enregistré.`); } catch (e) { say('Erreur : ' + e.message); }
  }
  const addActive = (m) => { if (!m || !m.call || ses.active.some((s) => s.call === m.call)) return false; ses.active.push({ call: m.call, name: m.name, start: hm(), last: '' }); return true; };
  const newNet = () => {
    const wid = 'netnew', inp = el('input', { 'aria-label': 'Nom du tour de table', style: 'width:100%' });
    const ok = async () => { const n = inp.value.trim(); if (!n) return; if (nets.some((x) => x.name.toLowerCase() === n.toLowerCase())) return alertWin('Ce tour de table existe déjà.'); closeWin(wid); nets.push({ name: n, members: [] }); cur = nets[nets.length - 1]; await saveNets(`Tour de table « ${n} » créé : ajoutez les participants à droite (Nouveau).`); choose(n); };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
    makeWin(wid, 'Nouveau Tour de Table', el('div', {}, el('div', { class: 'form' }, el('label', { class: 's2', style: 'grid-column:span 4' }, 'Nom du tour de table', inp)),
      el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: ok }, '✔ OK'), el('button', { onclick: () => closeWin(wid) }, 'Annuler'))), { w: 440, x: 320, y: 120 }); inp.focus();
  };
  const delNet = () => { if (!cur) return; confirmWin(`Supprimer le tour de table « ${cur.name} » et sa liste de participants ?`, 'Supprime', async () => { store.set(sesKey(), null); nets = nets.filter((n) => n !== cur); cur = null; await saveNets('Tour de table supprimé.'); choose(nets[0] ? nets[0].name : ''); }); };
  const need = () => { if (!cur) { say('Choisissez ou créez d’abord un tour de table.'); return false; } return true; };
  // flèches du milieu : ⬅ participant choisi vers les stations actives, ➡ station active retirée, ⇇ tous les participants cochés « Au T.de T. »
  const toActive = () => { if (!need()) return; const r = gP.current(); if (!r) return; if (addActive({ call: String(r[1] || '').trim().toUpperCase(), name: r[2] })) { saveSes(); drawActive(String(r[1]).toUpperCase()); } };
  const toPart = () => { const r = gA.current(); if (!r) return; ses.active.splice(r.i, 1); if (ses.on >= ses.active.length) ses.on = ses.active.length - 1; saveSes(); drawActive(); };
  const allActive = () => { if (!need()) return; let n = 0; for (const m of members().filter((x) => x.on)) if (addActive(m)) n++; saveSes(); drawActive(); say(n ? `${n} stations ajoutées au tour de table.` : 'Aucun participant coché « Au T.de T. » à ajouter.'); };
  // bas gauche : Suivant / Précédent passent la parole, Sur l'Air note l'heure et ouvre la saisie du QSO
  const move = (d) => { if (!ses.active.length) return; ses.on = ses.on < 0 ? 0 : (ses.on + d + ses.active.length) % ses.active.length; saveSes(); drawActive(); say(`À l'écoute : ${ses.active[ses.on].call}`); };
  const onAir = () => { const r = gA.current(); if (!r) return say('Choisissez une station active.'); ses.on = r.i; r.o.last = hm(); saveSes(); drawActive(r.o.call); winAdd({ call: r.o.call, name: r.o.name }); };
  const delActive = () => toPart();
  const delAll = () => { if (!ses.active.length) return; confirmWin('Retirer toutes les stations actives du tour de table ?', 'Sup. tout', () => { ses = { active: [], on: -1 }; saveSes(); drawActive(); }); };
  const btn = (t, f, tip) => el('button', { onclick: f, title: tip || t }, t);
  makeWin(id, 'Tour de Table', el('div', { class: 'netwin' },
    el('div', { class: 'nettop' }, el('strong', {}, 'Tour de Table'), sel, btn('⇄ Nouv. Tour de T.', newNet), btn('⇆ Supp.Tour de T.', delNet)),
    el('div', { class: 'netbody' },
      el('div', { class: 'netcol grow' }, el('div', { class: 'ctcap' }, 'Stations actives dans le Tour de Table'), el('div', { class: 'netgrid' }, gA.el),
        el('div', { class: 'netbtns' }, btn('⬇ Suivant', () => move(1)), btn('⬆ Précédent', () => move(-1)), btn("💡 Sur l'Air", onAir, "Note l'heure et ouvre la saisie du QSO"), btn('⇆ Supprimer', delActive), btn('⇆ Sup.tout', delAll), msg)),
      el('div', { class: 'netarrows' }, el('button', { class: 'red', title: 'Ajoute le participant choisi aux stations actives', 'aria-label': 'Ajoute aux stations actives', onclick: toActive }, '⬅'),
        el('button', { class: 'red', title: 'Retire la station active choisie', 'aria-label': 'Retire des stations actives', onclick: toPart }, '➡'),
        el('button', { class: 'red', title: 'Ajoute tous les participants cochés « Au T.de T. »', 'aria-label': 'Ajoute tous les participants cochés', onclick: allActive }, '⇇')),
      el('div', { class: 'netcol' }, el('div', { class: 'ctcap' }, 'Participants'), el('div', { class: 'netgrid' }, gP.el),
        el('div', { class: 'netbtns' }, btn('⇄ Nouveau', () => { if (!need()) return; const r = [true, '', '']; gP.add(r); dirty = true; }), btn('⇆ Supprimer', () => { const r = gP.current(); if (r) { gP.remove(r); dirty = true; } }), btn('💾 Sauve Tour de T.', () => need() && saveNets()))))),
    { w: 1100, h: 620, x: 30, y: 10 });
  wins.get(id).onclose = () => { if (dirty && cur) saveNets(); };
  choose(store.get('netCur', '') || (nets[0] && nets[0].name) || '');
}
// ---------------------------------------------------------------- Fonctions › Charge de nouvelles définitions : le carnet affiché d'après une recherche Swisslog (.spq)
async function openView(path) {
  const o = await loadRepFile(path), m = repModel(o), warn = [], used = new Set();
  const cols = m.cols.filter((c) => !c.hidden && !/^QSOGRP$/i.test(c.table)).map((c, i) => {
    const std = c.field && !c.fn && !c.format && !used.has(c.field) && COLS.find((x) => x[0] === c.field);
    if (std) used.add(c.field);
    const cls = c.align === 'taRightJustify' ? 'r' : c.align === 'taCenter' ? 'c' : SPQ_FLAGS.has(c.field) ? 'c' : '';
    if (!c.field) warn.push(c.alias || c.expr);
    return [std ? c.field : 'v:' + i, (!c.agg && !c.fn && COL_RENAME[c.field]) || c.alias || c.expr, std ? std[2] : (q) => spqCell(m, c, q), std ? std[3] : cls, c];
  });
  const qf = [];
  for (const c of m.cols) for (const f of c.filters) {
    if (/^QSOGRP$/i.test(c.table)) continue;
    if (!c.field || f.op === 'spqFilterSubSelect') { warn.push(`filtre ${c.alias || c.expr}`); continue; }
    qf.push({ row: f.pos, field: c.field, fn: c.fn, op: f.op, value: f.value });
  }
  const sc = m.cols.find((c) => c.sort && SORT_FIELD(c.field));
  // le groupe de QSO (QSOGRP) vient de la source choisie (Fonctions › Source des QSO's), pas du filtre enregistré dans la recherche
  // ordre des colonnes choisi en glissant les titres
  const ord = store.get('viewOrder.' + path, null); if (Array.isArray(ord) && ord.length === cols.length && cols.every((c) => ord.includes(c[0]))) cols.sort((x, y) => ord.indexOf(x[0]) - ord.indexOf(y[0]));
  S.view = { path, name: path.split('/').pop(), model: m, cols, qf, grp: null, warn: [...new Set(warn)] };
  if (sc) { S.sort = SORT_FIELD(sc.field); S.dir = sc.sort; }
  S.page = 0; S.filters = {}; store.set('viewPath', path);
  await load();
  if (S.view.warn.length) $('#st-left').textContent = `Recherche ${S.view.name} : non repris (champs Swisslog inconnus) : ${S.view.warn.join(', ')}`;
}
// Affiche › Visualisation du log (sélection) : ouvre le carnet puis le choix de la recherche (.spq) qui le définit
function viewSelect() { openCarnet(); winOpenQuery(); }
function closeView() { S.view = null; store.set('viewPath', ''); S.sort = store.get('sort', 'id'); S.dir = store.get('dir', 'desc'); S.page = 0; load(); }
// « Ouvrir rapport ou recherche » : dossiers à gauche, recherches (.spq) à droite
async function winOpenQuery() {
  const id = 'openquery';
  if (wins.has(id)) return makeWin(id);
  let tree = [], dir = store.get('queryDir', ''), cur = null;
  const where = el('select', { 'aria-label': 'Chercher dans', onchange: () => { dir = where.value; draw(); } });
  const tdirs = el('div', { class: 'oqtree', role: 'tree', 'aria-label': 'Répertoire' }), tfiles = el('div', { class: 'oqfiles', role: 'listbox', 'aria-label': 'Rapports / Recherche' });
  const msg = el('div', { class: 'gmsg', 'aria-live': 'polite' });
  const node = (p) => { let l = tree; if (!p) return { kids: tree }; let n = null; for (const s of p.split('/')) { n = l.find((x) => x.dir && x.name === s); if (!n) return null; l = n.kids; } return n; };
  const open = async (p) => { try { closeWin(id); await openView('@queries/' + p); } catch (e) { alertWin('Lecture impossible : ' + e.message); } };
  function draw() {
    if (!node(dir)) dir = '';
    store.set('queryDir', dir);
    const all = []; const walk = (l, depth, pre) => { for (const n of l) if (n.dir) { all.push([pre + n.name, depth]); walk(n.kids, depth + 1, pre + n.name + '/'); } }; walk(tree, 1, '');
    where.replaceChildren(el('option', { value: '' }, 'Queries\\'), ...all.map(([p]) => el('option', { value: p }, 'Queries\\' + p.replace(/\//g, '\\') + '\\'))); where.value = dir;
    tdirs.replaceChildren(el('div', { class: 'cti' + (dir === '' ? ' cur' : ''), role: 'treeitem', tabindex: 0, onclick: () => { dir = ''; draw(); } }, '📂 Queries'),
      ...all.map(([p, d]) => el('div', { class: 'cti' + (dir === p ? ' cur' : ''), role: 'treeitem', tabindex: 0, style: `padding-left:${d * 18 + 6}px`, onclick: () => { dir = p; draw(); } }, (dir === p ? '📂 ' : '📁 ') + p.split('/').pop())));
    const files = (node(dir).kids || []).filter((n) => !n.dir);
    tfiles.replaceChildren(...files.map((n) => el('div', { class: 'cti' + (cur === n.path ? ' cur' : ''), role: 'option', tabindex: 0, onclick: () => { cur = n.path; draw(); }, ondblclick: () => open(n.path) }, '?{} ' + n.name)));
    if (!files.length) tfiles.append(el('div', { class: 'hint' }, tree.length ? 'Aucune recherche (.spq) dans ce dossier.' : 'Aucune recherche sur le serveur : envoyez votre dossier C:\\Swisslog5\\Queries avec le bouton ci-dessous.'));
  }
  async function reload() { tree = (await api('/api/queries')).tree; draw(); }
  const up = el('input', { type: 'file', webkitdirectory: '', multiple: true, hidden: true, onchange: async () => {
    const fl = [...up.files].filter((f) => /\.spq$/i.test(f.name)); let ok = 0; const bad = [];
    for (const f of fl) { const rel = (f.webkitRelativePath || f.name).split('/').slice(1).join('/') || f.name; msg.textContent = `Envoi ${ok + 1} / ${fl.length}…`; try { await api(`/api/reports/file?path=${encodeURIComponent('@queries/' + rel)}`, { method: 'PUT', body: f }); ok++; } catch (e) { bad.push(rel + ' : ' + e.message); } }
    msg.textContent = `${ok} recherches envoyées` + (bad.length ? `, ${bad.length} refusées (${bad.slice(0, 3).join(' ; ')})` : '.'); up.value = ''; reload(); } });
  makeWin(id, 'Ouvrir rapport ou recherche', el('div', { class: 'gwin oqwin' },
    el('div', { class: 'oqtop' }, el('strong', {}, 'Chercher dans :'), where, el('button', { title: 'Relire', 'aria-label': 'Relire', onclick: reload }, '⟳')),
    el('div', { class: 'oqbody' }, el('div', { class: 'oqcol' }, el('div', { class: 'ctcap' }, 'Répertoire'), tdirs), el('div', { class: 'oqcol grow' }, el('div', { class: 'ctcap' }, 'Rapports / Recherche'), tfiles)),
    msg, el('div', { class: 'oqbtns' }, el('button', { title: 'Envoyer le dossier C:\\Swisslog5\\Queries (ou un sous-dossier)', onclick: () => up.click() }, '📂 Envoyer le dossier Queries'), up,
      S.view ? el('button', { onclick: () => { closeWin(id); closeView(); } }, '↺ Vue standard') : '', el('span', { class: 'spacer' }),
      el('button', { class: 'ok', onclick: () => (cur ? open(cur) : (msg.textContent = 'Choisissez une recherche dans la liste de droite.')) }, '✔ Ouvrir'), el('button', { onclick: () => closeWin(id) }, '✖ Annuler'))),
    { w: 760, h: 520, x: 260, y: 60 });
  reload().catch((e) => { msg.textContent = 'Erreur : ' + e.message; });
}
// ---------------------------------------------------------------- Fonctions : source, export, champs
function winPeriod() {
  openCarnet();
  const from = el('input', { type: 'date', value: S.source.from || '' }), to = el('input', { type: 'date', value: S.source.to || '' });
  const call = el('input', { value: S.filters.call || '', placeholder: 'ex. ON* ou F1PBZ' });
  const band = el('select', {}, el('option', { value: '' }, '(Toutes)'), BANDS.map((b) => el('option', { value: b[0], selected: S.filters.band === b[0] }, b[0])));
  const mode = el('select', {}, el('option', { value: '' }, '(Tous)'), MODES.map((m) => el('option', { value: m, selected: S.filters.mode === m }, m)));
  const apply = () => {
    for (const [k, v] of [['call', call.value.trim().toUpperCase()], ['band', band.value], ['mode', mode.value]]) { if (v) S.filters[k] = v; else delete S.filters[k]; }
    const label = from.value || to.value ? `QSO du ${from.value ? fmtDate(from.value) : '…'} au ${to.value ? fmtDate(to.value) : '…'}` : 'Tous les QSO';
    S.source = { label, from: from.value || undefined, to: to.value || undefined };
    closeWin('period'); S.page = 0; load();
  };
  makeWin('period', 'Visualisation du log (sélection)', el('div', {}, el('div', { class: 'form' },
    el('label', { class: 's2' }, 'Du', from), el('label', { class: 's2' }, 'Au', to),
    el('label', { class: 's2' }, 'Indicatif', call), el('label', {}, 'Bande', band), el('label', {}, 'Mode', mode)),
    el('div', { class: 'wbtns' }, el('button', { class: 'primary', onclick: apply }, 'Affiche'),
      el('button', { onclick: () => { S.filters = {}; S.source = { label: 'Carnet de trafic' }; closeWin('period'); load(); } }, 'Tout le carnet'),
      el('button', { onclick: () => closeWin('period') }, 'Annule'))), { w: 560, x: 180, y: 40 });
}
function doExport(filters, fmt, filename) {
  const p = new URLSearchParams({ fmt }); for (const [k, v] of Object.entries(filters)) if (v) p.set(k, v);
  if (filename) p.set('filename', filename);
  location.href = '/api/export?' + p;
}
// Fonctions › Exporte les données : « … éléments d'exportation » de Swisslog (export de la grille du carnet)
const EXP_FORMATS = [['html', 'HTML Document', 'html'], ['xml', 'XML Document', 'xml'], ['xlsx', 'Microsoft Excel', 'xlsx'], ['txt', 'Texte', 'txt'], ['rtf', 'Texte Rich', 'rtf'],
  ['csv', 'Texte délimité par virgules (CSV)', 'csv'], ['tab', 'Texte délimité par tabulations', 'txt'], ['dif', 'Data Interchange Format (DIF)', 'dif'], ['adif', 'ADIF: Amateur Data Interchange Format', 'adi'],
  ['sylk', 'Format SYLK', 'slk'], ['clip', 'Presse-papier', ''], ['dos', 'Version DOS de SWISSLOG', '']];
// petit fichier ZIP sans compression (pour .xlsx)
function zipStore(files) {
  const crcT = zipStore.t || (zipStore.t = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; }));
  const crc = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = crcT[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const enc = new TextEncoder(), parts = [], cen = []; let off = 0;
  for (const [name, text] of files) {
    const nb = enc.encode(name), data = enc.encode(text), c = crc(data);
    const h = new DataView(new ArrayBuffer(30)); h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint32(14, c, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, nb.length, true);
    parts.push(new Uint8Array(h.buffer), nb, data);
    const e = new DataView(new ArrayBuffer(46)); e.setUint32(0, 0x02014b50, true); e.setUint16(4, 20, true); e.setUint16(6, 20, true); e.setUint16(8, 0x0800, true); e.setUint32(16, c, true); e.setUint32(20, data.length, true); e.setUint32(24, data.length, true); e.setUint16(28, nb.length, true); e.setUint32(42, off, true);
    cen.push(new Uint8Array(e.buffer), nb); off += 30 + nb.length + data.length;
  }
  const size = cen.reduce((s, x) => s + x.length, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, off, true);
  return new Blob([...parts, ...cen, new Uint8Array(end.buffer)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
function expBuild(fmt, head, rows) {
  const xe = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const all = head ? [head, ...rows] : rows;
  if (fmt === 'csv') return all.map((r) => r.map((v) => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\r\n');
  if (fmt === 'tab' || fmt === 'clip') return all.map((r) => r.map((v) => String(v ?? '').replace(/[\t\r\n]/g, ' ')).join('\t')).join('\r\n');
  if (fmt === 'txt') { const w = []; all.forEach((r) => r.forEach((v, i) => { w[i] = Math.max(w[i] || 0, String(v ?? '').length); })); return all.map((r) => r.map((v, i) => String(v ?? '').padEnd(w[i])).join('  ').trimEnd()).join('\r\n'); }
  if (fmt === 'html') return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Carnet ${xe(S.info.db)}</title><style>body{font-family:Arial,sans-serif;font-size:12px}table{border-collapse:collapse}td,th{border:1px solid #999;padding:2px 6px;white-space:nowrap}th{background:#dde}</style></head><body><table>`
    + (head ? '<thead><tr>' + head.map((h) => `<th>${xe(h)}</th>`).join('') + '</tr></thead>' : '') + '<tbody>' + rows.map((r) => '<tr>' + r.map((v) => `<td>${xe(v)}</td>`).join('') + '</tr>').join('\n') + '</tbody></table></body></html>';
  if (fmt === 'xml') { const tag = (h, i) => (String(h || 'Colonne' + (i + 1)).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9_]/g, '_').replace(/^(\d)/, '_$1')); const names = (head || rows[0] || []).map((h, i) => (head ? tag(h, i) : 'Colonne' + (i + 1)));
    return '<?xml version="1.0" encoding="UTF-8"?>\r\n<QSOS>\r\n' + rows.map((r) => '  <QSO>' + r.map((v, i) => `<${names[i]}>${xe(v)}</${names[i]}>`).join('') + '</QSO>').join('\r\n') + '\r\n</QSOS>\r\n'; }
  if (fmt === 'rtf') { const re = (s) => String(s ?? '').replace(/[\\{}]/g, '\\$&').replace(/[^\x00-\x7f]/g, (c) => `\\u${c.charCodeAt(0)}?`); const n = (all[0] || []).length;
    const row = (r, b) => '\\trowd\\trgaph60' + Array.from({ length: n }, (_, i) => `\\clbrdrt\\brdrs\\clbrdrb\\brdrs\\clbrdrl\\brdrs\\clbrdrr\\brdrs\\cellx${(i + 1) * 1500}`).join('') + r.map((v) => `\\pard\\intbl${b ? '\\b' : ''} ${re(v)}${b ? '\\b0' : ''}\\cell`).join('') + '\\row';
    return '{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Arial;}}\\fs18\r\n' + (head ? row(head, true) + '\r\n' : '') + rows.map((r) => row(r)).join('\r\n') + '\r\n}'; }
  if (fmt === 'dif') { const cell = (v) => { const s = String(v ?? ''); return /^-?\d+([.,]\d+)?$/.test(s) ? `0,${s.replace(',', '.')}\r\nV` : `1,0\r\n"${s.replace(/"/g, '""')}"`; };
    return `TABLE\r\n0,1\r\n""\r\nVECTORS\r\n0,${(all[0] || []).length}\r\n""\r\nTUPLES\r\n0,${all.length}\r\n""\r\nDATA\r\n0,0\r\n""\r\n` + all.map((r) => '-1,0\r\nBOT\r\n' + r.map(cell).join('\r\n')).join('\r\n') + '\r\n-1,0\r\nEOD\r\n'; }
  if (fmt === 'sylk') return 'ID;PON6DP-Log\r\n' + all.map((r, y) => r.map((v, x) => { const s = String(v ?? ''); return `C;Y${y + 1};X${x + 1};K${/^-?\d+(\.\d+)?$/.test(s) ? s : '"' + s.replace(/;/g, ';;') + '"'}`; }).join('\r\n')).join('\r\n') + '\r\nE\r\n';
  if (fmt === 'xlsx') {
    const col = (i) => { let s = ''; for (i++; i; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };
    const data = all.map((r, y) => `<row r="${y + 1}">` + r.map((v, x) => { const s = String(v ?? ''); if (s === '') return ''; return /^-?\d+(\.\d+)?$/.test(s) && s.length < 15 && !/^0\d/.test(s) ? `<c r="${col(x)}${y + 1}"><v>${s}</v></c>` : `<c r="${col(x)}${y + 1}" t="inlineStr"${y === 0 && head ? ' s="1"' : ''}><is><t xml:space="preserve">${xe(s)}</t></is></c>`; }).join('') + '</row>').join('');
    return zipStore([
      ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'],
      ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
      ['xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Carnet" sheetId="1" r:id="rId1"/></sheets></workbook>'],
      ['xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'],
      ['xl/styles.xml', '<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="10"/><name val="Arial"/></font><font><b/><sz val="10"/><name val="Arial"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf/><xf fontId="1" applyFont="1"/></cellXfs></styleSheet>'],
      ['xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${head ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' : ''}<sheetData>${data}</sheetData></worksheet>`]]);
  }
  return '';
}
async function winExport() {
  const id = 'export';
  if (wins.has(id)) return makeWin(id);
  const f0 = currentFilters();
  let total = S.total;
  const fmt = el('select', { 'aria-label': "Format d'exportation" }, ...EXP_FORMATS.map(([v, t]) => el('option', { value: v, disabled: v === 'dos', title: v === 'dos' ? 'Ancien format de Swisslog pour DOS : pas repris' : '' }, t)));
  fmt.value = store.get('expFmt', 'adif');
  const rView = el('input', { type: 'radio', name: 'expdest', value: 'view' }), rFile = el('input', { type: 'radio', name: 'expdest', value: 'file' });
  (store.get('expDest', 'view') === 'file' ? rFile : rView).checked = true;
  const o = (k, t) => { const c = el('input', { type: 'checkbox', checked: !!store.get('exp_' + k, false), onchange: () => store.set('exp_' + k, c.checked) }); return [c, el('label', { class: 'chk' }, c, ' ' + t)]; };
  const [oNum, lNum] = o('num', 'N° de lignes'), [oSel, lSel] = o('sel', 'Sélectionne les lignes seulement'), [oHead, lHead] = o('head', 'Exporter le titre des colonnes'), [oDet, lDet] = o('det', 'Mode détail');
  const icon = el('div', { class: 'expico', 'aria-hidden': 'true' }, '🗎');
  const adHint = el('div', { class: 'hint', style: 'margin-top:4px' }, 'Avec ADIF, tous les champs de chaque QSO sont exportés : N° de lignes, titre des colonnes et Mode détail servent aux autres formats (CSV, Excel, texte, HTML…). Choisissez un de ces formats pour les activer.');
  const msg = el('div', { class: 'gmsg', 'aria-live': 'polite' });
  const sync = () => { const ad = fmt.value === 'adif', bin = fmt.value === 'xlsx', clip = fmt.value === 'clip'; rView.disabled = bin || clip; rFile.disabled = clip; if (bin && rView.checked) rFile.checked = true;
    for (const c of [oNum, oHead, oDet]) c.disabled = ad; adHint.style.display = ad ? '' : 'none'; icon.textContent = clip ? '📋' : bin ? '📊' : '🗎'; };
  fmt.addEventListener('change', () => { store.set('expFmt', fmt.value); sync(); });
  rView.addEventListener('change', () => store.set('expDest', 'view')); rFile.addEventListener('change', () => store.set('expDest', 'file'));
  const filters = () => (oSel.checked ? { ids: [...(S.selIds.size ? S.selIds : S.selId ? [S.selId] : [])] } : f0);
  const ok = async () => {
    const F = fmt.value, view = rView.checked && !rView.disabled, sel = oSel.checked;
    if (sel && !filters().ids.length) return (msg.textContent = 'Aucun QSO sélectionné dans le carnet.');
    const name = `${S.info.db || 'carnet'}.${(EXP_FORMATS.find((x) => x[0] === F) || [])[2] || 'txt'}`;
    try {
      if (F === 'adif') {
        const fl = filters(), p = new URLSearchParams({ fmt: 'adif' }); for (const [k, v] of Object.entries(fl)) if (v && (!Array.isArray(v) || v.length)) p.set(k, Array.isArray(v) ? v.join(',') : v);
        closeWin(id);
        const n = fl.ids ? fl.ids.length : total, t = await adifProgress('/api/export?' + p, n);
        if (t === null) return; // annulé
        if (view) return expView('ADIF', t);
        const a = el('a', { href: URL.createObjectURL(new Blob([t], { type: 'text/plain;charset=utf-8' })), download: name.replace(/\.[^.]*$/, '') + '.adi' }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
        return;
      }
      // autres formats : colonnes de la grille du carnet (toutes en mode détail), dans l'ordre affiché
      const cols = oDet.checked ? COLS : shownCols();
      let qs;
      if (sel) { const ids = new Set(filters().ids); qs = S.rows.filter((q) => ids.has(q.id)); if (qs.length < ids.size) { const r = await api('/api/qso?' + new URLSearchParams({ ids: [...ids].join(','), limit: 5000, sort: S.sort, dir: S.dir })); qs = r.rows; } }
      else { qs = []; for (let off = 0; ; off += 5000) { msg.textContent = `Lecture des QSO… ${qs.length.toLocaleString('fr-BE')} / ${total.toLocaleString('fr-BE')}`; const p = new URLSearchParams({ limit: 5000, offset: off, sort: S.group || S.sort, dir: S.group ? 'asc' : S.dir }); for (const [k, v] of Object.entries(f0)) if (v) p.set(k, v); const r = await api('/api/qso?' + p); qs.push(...r.rows); total = r.total; if (r.rows.length < 5000) break; } }
      const head = oHead.checked ? [...(oNum.checked ? ['N°'] : []), ...cols.map((c) => c[1])] : null;
      const rows = qs.map((q, i) => [...(oNum.checked ? [i + 1] : []), ...cols.map((c) => { const v = c[2](q); return v === '☑' ? 'Y' : v === '☐' ? 'N' : v ?? ''; })]);
      const out = expBuild(F, head, rows);
      if (F === 'clip') { await navigator.clipboard.writeText(out); closeWin(id); return alertWin(`${rows.length.toLocaleString('fr-BE')} QSO copiés dans le presse-papier (colonnes séparées par des tabulations).`); }
      if (view) { closeWin(id); return expView(EXP_FORMATS.find((x) => x[0] === F)[1], out, F === 'html'); }
      const blob = out instanceof Blob ? out : new Blob([F === 'csv' || F === 'tab' || F === 'txt' ? '\ufeff' + out : out], { type: 'text/plain;charset=utf-8' });
      const a = el('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      closeWin(id);
    } catch (e) { msg.textContent = 'Erreur : ' + e.message; }
  };
  makeWin(id, `${total.toLocaleString('fr-BE')} ${TR_('éléments d’exportation')}`, el('div', { class: 'expwin' },
    el('fieldset', { class: 'srfs' }, el('legend', {}, "Veuillez choisir un format d'exportation"), fmt,
      el('div', { class: 'exprow' }, el('div', { class: 'expdest' }, el('label', { class: 'chk' }, rView, " Vue sur l'écran"), el('label', { class: 'chk' }, rFile, ' Exportation vers le Fichier')), icon)),
    el('fieldset', { class: 'srfs' }, el('legend', {}, "Options d'exportation"), lNum, lSel, lHead, lDet, adHint), msg,
    el('div', { class: 'expbtns' }, el('button', { class: 'ok', onclick: ok }, '✔ Ok'), el('button', { onclick: () => closeWin(id) }, '✖ Annuler'),
      el('button', { onclick: () => alertWin("Vue sur l'écran : le résultat s'affiche dans une fenêtre. Exportation vers le Fichier : le fichier est téléchargé. ADIF exporte tous les champs ; les autres formats exportent les colonnes affichées du carnet (toutes les colonnes en Mode détail). « Sélectionne les lignes seulement » : seulement les QSO sélectionnés (Ctrl+clic, Maj+clic).") }, '? Aide'))),
    { w: 420, x: 300, y: 60 });
  sync();
}
// export ADIF avec une petite fenêtre de progression (QSO lus / total, %, Annuler) ; renvoie le texte, ou null si annulé
async function adifProgress(url, total) {
  const id = 'expprog'; if (wins.has(id)) closeWin(id, true);
  const ctl = new AbortController(), fmt = (x) => x.toLocaleString('fr-BE');
  const pfill = el('div', { class: 'pfill' }), ptxt = el('span', { class: 'ptxt' }, '0 %'), pbar = el('div', { class: 'pbar big' }, pfill, ptxt);
  const info = el('div', { class: 'gmsg', style: 'font-weight:700' }, `0 / ${fmt(total)} QSO`);
  makeWin(id, 'Exportation ADIF', el('div', { class: 'qsw', style: 'gap:10px;padding:12px' }, el('b', {}, 'Exportation des QSO au format ADIF…'), pbar, info,
    el('div', { class: 'wbtns' }, el('span', { style: 'flex:1' }), el('button', { onclick: () => ctl.abort() }, '✖ Annuler'))), { w: 440, h: 200, x: 320, y: 140 });
  const t0 = Date.now(); let n = 0, tail = '', last = 0; const parts = [];
  const show = (done) => { const pc = total ? Math.min(100, Math.floor((n * 100) / total)) : 0, s = (Date.now() - t0) / 1000;
    pfill.style.width = (done ? 100 : pc) + '%'; ptxt.textContent = (done ? 100 : pc) + ' %';
    const left = !done && n > 50 && total > n ? Math.round(((total - n) * s) / n) : 0;
    info.textContent = `${fmt(n)} / ${fmt(total)} QSO` + (left ? ` — encore ± ${left < 60 ? left + ' s' : Math.round(left / 60) + ' min'}` : '') + (done ? ` — terminé en ${s < 60 ? s.toFixed(1) + ' s' : Math.round(s / 60) + ' min'}` : ''); };
  try {
    const r = await fetch(url, { signal: ctl.signal }); if (!r.ok) throw new Error('HTTP ' + r.status);
    const rd = r.body.getReader(), dec = new TextDecoder();
    for (;;) { const { done, value } = await rd.read(); if (done) break;
      const chunk = dec.decode(value, { stream: true }); parts.push(chunk);
      const m = (tail + chunk).match(/<EOR>/gi); n += m ? m.length : 0; tail = chunk.slice(-4);
      if (Date.now() - last > 120) { last = Date.now(); show(false); } }
    parts.push(dec.decode()); show(true);
    setTimeout(() => closeWin(id), 1200);
    return parts.join('');
  } catch (e) { closeWin(id); if (e.name === 'AbortError') { infoWin('Exportation ADIF annulée.'); return null; } alertWin('Exportation ADIF : ' + e.message); return null; }
}
function expView(title, text, html) {
  const id = 'expview', MAX = 2_000_000, cut = text.length > MAX;
  const body = html ? el('iframe', { class: 'expframe', sandbox: '', srcdoc: cut ? text.slice(0, MAX) : text, title }) : el('pre', { class: 'expview' }, cut ? text.slice(0, MAX) : text);
  makeWin(id, 'Exportation : ' + title, el('div', { class: 'gwin' }, cut ? el('div', { class: 'msg' }, `Affichage limité aux ${MAX.toLocaleString('fr-BE')} premiers caractères : exportez vers un fichier pour tout avoir.`) : '', body,
    el('div', { class: 'wbtns' }, el('button', { onclick: () => navigator.clipboard.writeText(text).then(() => alertWin('Copié dans le presse-papier.')) }, '📋 Copier'), el('button', { onclick: () => closeWin(id) }, 'Ferme'))), { w: 900, h: 620, x: 80, y: 20 });
}
function winFields() {
  let order = [...visible, ...COLS.map((c) => c[0]).filter((k) => !visible.includes(k))];
  const chosen = new Set(visible);
  const listBox = el('div', { class: 'fieldlist' });
  const size = el('select', {}, [100, 200, 500, 1000].map((n) => el('option', { value: n, selected: S.pageSize === n }, `${n} QSO par page`)));
  const draw = () => listBox.replaceChildren(...order.map((k, i) => {
    const c = COLS.find((x) => x[0] === k);
    return el('div', { class: 'frow' }, el('label', {}, el('input', { type: 'checkbox', checked: chosen.has(k), onchange: (e) => { e.target.checked ? chosen.add(k) : chosen.delete(k); } }), ' ', c[1]),
      el('span', {}, el('button', { 'aria-label': 'Monter ' + c[1], disabled: i === 0, onclick: () => { [order[i - 1], order[i]] = [order[i], order[i - 1]]; draw(); } }, '▲'),
        el('button', { 'aria-label': 'Descendre ' + c[1], disabled: i === order.length - 1, onclick: () => { [order[i + 1], order[i]] = [order[i], order[i + 1]]; draw(); } }, '▼')));
  }));
  draw();
  makeWin('fields', 'Modifier les critères de recherche / sélection des champs', el('div', {}, el('div', { class: 'msg' }, 'Cochez les colonnes à afficher et réglez leur ordre. Les filtres se posent avec le bouton ▾ de chaque colonne.'),
    listBox, el('div', { class: 'form' }, el('label', { class: 's2' }, 'Taille des pages', size)),
    el('div', { class: 'wbtns' },
      el('button', { onclick: () => { order = [...DEFAULT_VISIBLE, ...COLS.map((c) => c[0]).filter((k) => !DEFAULT_VISIBLE.includes(k))]; chosen.clear(); DEFAULT_VISIBLE.forEach((k) => chosen.add(k)); draw(); } }, 'Par défaut'),
      el('button', { class: 'primary', onclick: () => { visible = order.filter((k) => chosen.has(k)); if (!visible.length) visible = DEFAULT_VISIBLE; store.set('cols', visible); S.pageSize = +size.value; store.set('pageSize', S.pageSize); closeWin('fields'); load(); } }, 'OK'),
      el('button', { onclick: () => closeWin('fields') }, 'Annule'))), { w: 460, h: 640, x: 220, y: 10 });
}

// ---------------------------------------------------------------- Edite : bandes, plan de bande, modes, table des pays
function tableEditor(id, title, headers, rows, kinds, save, help) {
  const data = rows.map((r) => [...r]);
  const tbody = el('tbody');
  const draw = () => tbody.replaceChildren(...data.map((r, i) => el('tr', {}, ...headers.map((_, j) => el('td', {}, el('input', { value: r[j] ?? '', type: kinds[j] === 'n' ? 'number' : 'text', step: 'any', 'aria-label': headers[j],
    oninput: (e) => { r[j] = kinds[j] === 'n' ? e.target.value : e.target.value; } }))),
    el('td', {}, el('button', { class: 'danger', 'aria-label': 'Supprimer la ligne', onclick: () => { data.splice(i, 1); draw(); } }, '✕')))));
  draw();
  const msg = el('span', { style: 'margin-right:auto;align-self:center' });
  makeWin(id, title, el('div', {}, help ? el('div', { class: 'msg' }, help) : null,
    el('div', { class: 'msg' }, el('table', { class: 'mini-table edit' }, el('thead', {}, el('tr', {}, headers.map((h) => el('th', {}, h)), el('th', {}, ''))), tbody)),
    el('div', { class: 'wbtns' }, msg, el('button', { onclick: () => { data.push(headers.map(() => '')); draw(); tbody.lastChild.querySelector('input').focus(); } }, '+ Ajoute une ligne'),
      el('button', { class: 'ok', onclick: async () => { try { await save(data); msg.textContent = 'Enregistré.'; } catch (e) { msg.textContent = 'Erreur : ' + e.message; } } }, 'Sauve'),
      el('button', { onclick: () => closeWin(id) }, 'Ferme'))), { w: 620, h: 600, x: 180, y: 10 });
}
// grille éditable façon Swisslog : tri au clic sur l'entête, filtre ▾, ligne courante ▶, couleurs alternées
// cols : [{ label, type: 't' | 'n', w, align }] ; rows : tableaux de valeurs (modifiés sur place)
function swGrid(cols, rows, opt = {}) {
  const st = { sort: opt.sort ?? null, dir: 1, filt: {}, cur: rows[0] || null };
  const tbody = el('tbody'), thead = el('thead');
  const shown = () => {
    let r = rows.filter((x) => Object.entries(st.filt).every(([j, f]) => String(x[j] ?? '').toLowerCase().includes(f.toLowerCase())));
    if (st.sort !== null) { const j = st.sort, n = cols[j].type === 'n'; r = [...r].sort((a, b) => st.dir * (n ? (+a[j] || 0) - (+b[j] || 0) : String(a[j] ?? '').localeCompare(String(b[j] ?? ''), 'fr', { numeric: true }))); }
    return r;
  };
  function head() {
    thead.replaceChildren(el('tr', {}, el('th', { class: 'ind' }), ...cols.map((c, j) => el('th', { style: c.w ? `width:${c.w}px` : '' },
      el('div', { class: 'gh' }, el('span', { class: 'gl', title: 'Trier', onclick: () => { st.dir = st.sort === j ? -st.dir : 1; st.sort = j; draw(); } }, c.label + (st.sort === j ? (st.dir > 0 ? ' △' : ' ▽') : '')),
        el('button', { class: 'gf' + (st.filt[j] ? ' on' : ''), title: 'Filtre', 'aria-label': `Filtre ${c.label}`, onclick: (e) => filter(e, j) }, '▾'))))));
  }
  function filter(e, j) {
    e.stopPropagation(); document.querySelectorAll('.gpop').forEach((x) => x.remove());
    const vals = [...new Set(rows.map((r) => String(r[j] ?? '')))].sort((a, b) => a.localeCompare(b, 'fr', { numeric: true })).slice(0, 200);
    const inp = el('input', { value: st.filt[j] || '', placeholder: 'contient…' });
    const apply = (v) => { if (v) st.filt[j] = v; else delete st.filt[j]; pop.remove(); draw(); };
    const pop = el('div', { class: 'fpop gpop' }, inp, el('div', { class: 'gvals' }, el('button', { onclick: () => apply('') }, '(Tous)'), ...vals.map((v) => el('button', { onclick: () => apply(v) }, v || '(vide)'))));
    inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') apply(inp.value.trim()); if (ev.key === 'Escape') pop.remove(); });
    const r = e.target.getBoundingClientRect(); pop.style.left = r.left - 160 + 'px'; pop.style.top = r.bottom + 2 + 'px';
    document.body.append(pop); inp.focus();
    setTimeout(() => addEventListener('mousedown', function close(ev) { if (!pop.contains(ev.target)) { pop.remove(); removeEventListener('mousedown', close); } }), 0);
  }
  function draw() {
    head();
    const r = shown();
    if (st.cur && !r.includes(st.cur)) st.cur = r[0] || null;
    tbody.replaceChildren(...r.map((row, k) => {
      const pick = () => { if (st.cur !== row) { st.cur = row; tbody.querySelectorAll('tr.cur').forEach((x) => { x.classList.remove('cur'); x.firstChild.textContent = ''; }); tr.classList.add('cur'); tr.firstChild.textContent = '▶'; if (opt.onSelect) opt.onSelect(row); } };
      const tr = el('tr', { class: (k % 2 ? 'alt' : '') + (row === st.cur ? ' cur' : '') }, el('td', { class: 'ind' }, row === st.cur ? '▶' : ''),
        ...cols.map((c, j) => el('td', { class: c.type === 'c' ? 'cbx' : '' }, c.type === 'c' ? el('input', { type: 'checkbox', checked: !!row[j], 'aria-label': c.label, onfocus: () => pick(), onchange: (e) => { row[j] = e.target.checked; if (opt.onChange) opt.onChange(); } }) : c.ro ? el('div', { class: 'ro', tabindex: 0, role: 'button', onclick: () => pick(), onfocus: () => pick() }, String(row[j] ?? '')) : el('input', { value: row[j] ?? '', type: c.type === 'n' ? 'number' : 'text', step: 'any', class: c.align === 'right' || c.type === 'n' ? 'num' : '', 'aria-label': c.label,
          onfocus: () => pick(),
          oninput: (e) => { row[j] = c.type === 'n' ? (e.target.value === '' ? '' : +e.target.value) : e.target.value; if (opt.onChange) opt.onChange(); } }))));
      return tr;
    }));
  }
  draw();
  const box = el('div', { class: 'swgrid' }, el('table', {}, thead, tbody));
  return {
    el: box, redraw: draw, current: () => st.cur, _rows: () => rows,
    select(row) { st.cur = row; draw(); if (opt.onSelect) opt.onSelect(row); },
    add(row) { rows.push(row); st.cur = row; st.filt = {}; draw(); if (opt.onSelect) opt.onSelect(row); const tr = tbody.querySelector('tr.cur'); if (tr) { tr.scrollIntoView({ block: 'nearest' }); const f = tr.querySelector('input'); if (f) f.focus(); } },
    remove(row) { const i = rows.indexOf(row); if (i >= 0) rows.splice(i, 1); st.cur = null; draw(); },
    set(newRows) { rows.length = 0; rows.push(...newRows); st.cur = rows[0] || null; draw(); },
  };
}
// onglets « Rapport de bandes » / « Modes de rapport » : listes nommées (5Band, PHONE…), éléments cochés, règle
function repGroupPane({ what, groups, items, cfgKey, key, msg, onSaved }) {
  const reps = (groups || []).map((r) => [r.name, (r[key] || []).slice(), r.rule || 'any']);
  let dirty = false;
  const rName = el('input', { 'aria-label': `Nom du rapport de ${what}`, oninput: () => { const r = rg.current(); if (r) { r[0] = rName.value; dirty = true; rg.redraw(); } } });
  const checks = el('div', { class: 'bchecks' });
  const nm = 'rule' + cfgKey;
  const ruleAny = el('input', { type: 'radio', name: nm }), ruleAll = el('input', { type: 'radio', name: nm });
  for (const x of [ruleAny, ruleAll]) x.addEventListener('change', () => { const r = rg.current(); if (r) { r[2] = ruleAll.checked ? 'all' : 'any'; dirty = true; } });
  function show(r) {
    rName.value = r ? r[0] : ''; rName.disabled = !r;
    const names = items(), all = r && r[1].includes('*');
    checks.replaceChildren(...names.map((n) => { const c = el('input', { type: 'checkbox', checked: !!r && (all || r[1].includes(n)), disabled: !r, onchange: () => { if (!r) return; let l = r[1].includes('*') ? names.slice() : r[1].slice(); l = c.checked ? [...new Set([...l, n])] : l.filter((x) => x !== n); r[1] = l; dirty = true; } }); return el('label', { class: 'chk' }, c, ' ' + n); }));
    ruleAny.checked = !r || r[2] !== 'all'; ruleAll.checked = !!r && r[2] === 'all';
  }
  const rg = swGrid([{ label: 'Nom', type: 't', ro: true }], reps, { sort: 0, onSelect: show });
  const save = async () => {
    const seen = new Set();
    for (const r of reps) { const n = String(r[0] || '').trim(); if (!n) { msg.textContent = `Un rapport de ${what} n’a pas de nom.`; return false; } if (seen.has(n.toLowerCase())) { msg.textContent = `Le rapport ${n} existe deux fois.`; return false; } seen.add(n.toLowerCase()); }
    try { CONFIG = await jpost('/api/config', { [cfgKey]: reps.map((r) => ({ name: String(r[0]).trim(), [key]: r[1], rule: r[2] })) }, 'PUT'); dirty = false; msg.textContent = `Rapports de ${what} enregistrés.`; if (onSaved) onSaved(); return true; }
    catch (e) { msg.textContent = 'Erreur : ' + e.message; return false; }
  };
  const Sel = what === 'bandes' ? 'Bandes de QSO sélectionnées' : 'Modes de QSO sélectionnés';
  const pane = el('div', { class: 'repbands', hidden: true },
    el('div', { class: 'rbleft' }, el('div', { class: 'sect' }, what === 'bandes' ? 'Rapport de bandes' : 'Modes de rapport'), el('div', { class: 'sectbox rbgrid' }, rg.el),
      el('div', { class: 'sectbox rbname' }, el('span', { class: 'lbl' }, `Nom du rapport de ${what} :`), rName)),
    el('div', { class: 'rbright' }, el('div', { class: 'sect' }, Sel), el('div', { class: 'sectbox rbchecks' }, checks),
      el('div', { class: 'sectbox' }, el('span', { class: 'lbl' }, 'Règle :'),
        el('label', { class: 'chk' }, ruleAny, what === 'bandes' ? ' Une bande en-dehors de la liste est demandée' : ' Un mode en-dehors de la liste est demandé'),
        el('label', { class: 'chk' }, ruleAll, what === 'bandes' ? ' Besoin de toutes les bandes de la liste' : ' Besoin de tous les modes de la liste'))));
  return {
    pane, save, dirty: () => dirty, show: () => show(rg.current()),
    del() { const r = rg.current(); if (!r) return; confirmWin(`Supprimer le rapport ${r[0]} ?`, 'Supprime', () => { rg.remove(r); dirty = true; show(rg.current()); }); },
    add() { rg.add(['Nouveau', [], 'any']); dirty = true; rName.focus(); rName.select(); },
  };
}
// numéros de bande de Swisslog (Band-ID) pour les bandes courantes
const SWL_BAND_ID = { '160m': 1, '80m': 2, '40m': 3, '30m': 4, '20m': 5, '17m': 6, '15m': 7, '12m': 8, '10m': 9, '6m': 10, '2m': 11, '70cm': 12, '4m': 30, '60m': 32, '13cm': 33 };
async function winBands() {
  const id = 'bands';
  if (wins.has(id)) return makeWin(id);
  await loadConfig();
  const fromCfg = () => { const r = CONFIG.bands.map((b) => [b[0], b[1], b[2], b[3] ?? SWL_BAND_ID[b[0]] ?? '']); let mx = Math.max(40, ...r.map((x) => +x[3] || 0)); for (const x of r) if (x[3] === '') x[3] = ++mx; return r; };
  const rows = fromCfg();
  let dirty = false;
  const g = swGrid([{ label: 'Bande', type: 't' }, { label: 'Fréquence inférieure', type: 'n', w: 150 }, { label: 'Fréquence supérieure', type: 'n', w: 150 }, { label: 'Band-ID', type: 'n', w: 90 }], rows, { sort: 1, onChange: () => { dirty = true; } });
  const msg = el('span', { class: 'gmsg', 'aria-live': 'polite' });
  const check = () => {
    const names = new Set(), ids = new Set();
    for (const r of rows) {
      if (!String(r[0] || '').trim()) return 'Une bande n’a pas de nom.';
      if (!(+r[1] < +r[2])) return `${r[0]} : la fréquence inférieure doit être plus petite que la supérieure.`;
      const n = String(r[0]).trim().toLowerCase(); if (names.has(n)) return `La bande ${r[0]} existe deux fois.`; names.add(n);
      if (r[3] !== '' && ids.has(+r[3])) return `Band-ID ${r[3]} utilisé deux fois.`; ids.add(+r[3]);
    }
    return '';
  };
  const save = async () => {
    const err = check(); if (err) { msg.textContent = err; return false; }
    try { CONFIG = await jpost('/api/config', { bands: rows.map((r) => [String(r[0]).trim(), +r[1], +r[2], r[3] === '' ? null : +r[3]]) }, 'PUT'); BANDS = CONFIG.bands; dirty = false; msg.textContent = 'Bandes enregistrées pour le carnet ' + (CONFIG.carnet || S.info.db) + '.'; return true; }
    catch (e) { msg.textContent = 'Erreur : ' + e.message; return false; }
  };
  const tabQ = el('button', { class: 'tab on', onclick: () => tab('q') }, 'Bandes du QSO'), tabR = el('button', { class: 'tab', onclick: () => tab('r') }, 'Rapport de bandes');
  const bandNames = () => rows.map((b) => String(b[0] || '').trim()).filter(Boolean).sort((x, y) => { const f = (n) => +((rows.find((b) => b[0] === n) || [])[1]) || 0; return f(x) - f(y); });
  const RP = repGroupPane({ what: 'bandes', groups: CONFIG.repbands, items: bandNames, cfgKey: 'repbands', key: 'bands', msg });
  const paneR = RP.pane, saveRep = RP.save;
  const paneQ = el('div', { class: 'gpane' }, g.el);
  const btnsR = el('div', { class: 'gbtns one', hidden: true },
    el('button', { onclick: () => RP.del() }, '⇆ Supprime'),
    el('button', { onclick: () => RP.add() }, '⇄ Nouveau'),
    el('button', { onclick: () => saveRep() }, '💾 Sauve'),
    el('button', { class: 'ok', onclick: async () => { if ((!RP.dirty() || await saveRep()) && (!dirty || await save())) close(); } }, '✔ OK'));
  let btnsQ;
  function tab(t) { tabQ.classList.toggle('on', t === 'q'); tabR.classList.toggle('on', t === 'r'); paneQ.hidden = t !== 'q'; paneR.hidden = t !== 'r'; btnsQ.hidden = t !== 'q'; btnsR.hidden = t !== 'r'; if (t === 'r') RP.show(); }
  const close = () => closeWin(id);
  makeWin(id, 'Ajoute ou Edite des définitions de bandes', el('div', { class: 'gwin' }, el('div', { class: 'tabs' }, tabQ, tabR), paneQ, paneR, msg, btnsR,
    btnsQ = el('div', { class: 'gbtns' },
      el('button', { onclick: () => { const mx = Math.max(0, ...rows.map((x) => +x[3] || 0)); g.add(['', '', '', mx + 1]); dirty = true; } }, '⇄ Nouveau'),
      el('button', { onclick: () => { const r = g.current(); if (!r) return; confirmWin(`Supprimer la bande ${r[0] || '(sans nom)'} ?`, 'Supprime', () => { g.remove(r); dirty = true; }); } }, '⇆ Supprime'),
      el('button', { onclick: () => save() }, '💾 Sauve'),
      el('button', { onclick: async () => { await loadConfig(); g.set(fromCfg()); dirty = false; msg.textContent = 'Table relue.'; } }, '⟳ Rafraîchit'),
      el('button', { class: 'ok', onclick: async () => { if ((!dirty || await save()) && (!RP.dirty() || await saveRep())) close(); } }, '✔ OK'),
      el('button', { class: 'danger', onclick: close }, '✖ Annuler'))), { w: 660, h: 580, x: 200, y: 20 });
}
async function winBandplan() {
  const id = 'bandplan';
  if (wins.has(id)) return makeWin(id);
  await loadConfig();
  // Swisslog n'affiche que le mode et les fréquences ; la bande est déduite de la fréquence (table des bandes)
  const fromCfg = () => CONFIG.bandplan.map((p) => [p[3] || '', p[1], p[2]]);
  const rows = fromCfg();
  let dirty = false;
  const g = swGrid([{ label: 'Mode', type: 't' }, { label: 'Fréquence inférieure', type: 'n', w: 150 }, { label: 'Fréquence supérieure', type: 'n', w: 150 }], rows, { sort: 1, onChange: () => { dirty = true; } });
  const msg = el('span', { class: 'gmsg', 'aria-live': 'polite' });
  const save = async () => {
    for (const r of rows) {
      if (!String(r[0] || '').trim()) { msg.textContent = 'Une entrée n’a pas de mode.'; return false; }
      if (!(+r[1] < +r[2])) { msg.textContent = `${r[0]} ${r[1]} : la fréquence inférieure doit être plus petite que la supérieure.`; return false; }
    }
    const bandAt = (k) => (BANDS.find(([, lo, hi]) => k >= lo && k <= hi) || [''])[0];
    try { CONFIG = await jpost('/api/config', { bandplan: rows.map((r) => [bandAt((+r[1] + +r[2]) / 2), +r[1], +r[2], String(r[0]).trim().toUpperCase()]) }, 'PUT'); dirty = false; msg.textContent = 'Plan de bande enregistré.'; return true; }
    catch (e) { msg.textContent = 'Erreur : ' + e.message; return false; }
  };
  const close = () => closeWin(id);
  makeWin(id, 'Ajouter ou modifier les entrées du plan de bande', el('div', { class: 'gwin' }, el('div', { class: 'gpane' }, g.el), msg,
    el('div', { class: 'gbtns g3' },
      el('button', { onclick: () => { const c = g.current(); g.add(['', c ? c[2] : '', '']); dirty = true; } }, '⇄ Nouveau'),
      el('button', { onclick: () => save() }, '💾 Sauve'),
      el('button', { onclick: () => { const r = g.current(); if (!r) return; confirmWin(`Supprimer l’entrée ${r[0] || ''} ${r[1]}–${r[2]} kHz ?`, 'Supprime', () => { g.remove(r); dirty = true; }); } }, '⇆ Supprime'),
      el('button', { onclick: async () => { await loadConfig(); g.set(fromCfg()); dirty = false; msg.textContent = 'Plan de bande relu.'; } }, '⟳ Rafraîchit'),
      el('button', { class: 'ok', onclick: async () => { if (!dirty || await save()) close(); } }, '✔ OK'),
      el('button', { class: 'danger', onclick: close }, '✖ Annuler'))), { w: 600, h: 520, x: 220, y: 30 });
}
// numéros de mode de Swisslog (ID) connus
const SWL_MODE_ID = {"AM": 1, "ATV": 2, "CW": 3, "FM": 4, "FAX": 5, "PACKET": 6, "PACTOR": 7, "RTTY": 8, "SSB": 9, "SSTV": 10, "AMTORFEC": 11, "PSK31": 12, "MT63": 13, "HELL": 14, "OLIVIA": 15, "PSK63": 16, "MFSK": 17, "PSK125": 18, "ROS": 19, "PSK250": 20, "PSK500": 21, "QPSK31": 22, "QPSK63": 23, "QPSK125": 24, "QPSK250": 25, "QPSK500": 26, "FT8": 28, "FT8CALL": 29, "FT2": 30, "DOMINO": 104, "FSK31": 105, "FSK441": 106, "HFSK": 109, "JT4": 111, "JT65": 112, "JT6M": 113, "JT9": 114, "MFSK16": 115, "MFSK8": 116, "PSK10": 122, "PSK2K": 124, "RTTYM": 135, "THOR": 136, "THRBX": 137, "WSPR": 140, "FSQCALL": 141, "IFKP": 142, "8PSK": 143, "PSKR": 144, "SIM31": 145, "SIM63": 146, "ARDOP": 147, "DIGITALVOICE": 148, "DSTAR": 149, "JT44": 150, "MSK144": 151, "QRA64": 152, "V4": 153, "T10": 154, "PSK1000": 155, "PSKAM10": 156, "PSKAM31": 157, "PSKAM50": 158, "MFSK4": 159, "MFSK11": 160, "MFSK22": 161, "MFSK31": 162, "MFSK32": 163, "MFSK64": 164, "MFSK128": 165, "FMHELL": 166, "FSKHELL": 167, "HELL80": 168, "PSKHELL": 169, "C4FM": 170, "JS8": 171, "FT4": 172, "FST4": 173, "Q65": 174, "FST4W": 175, "JTMS": 176, "DMR": 177, "VARA HF": 178, "VARA SATELLITE": 179, "VARA FM 1200": 180, "VARA FM 9600": 181, "FREEDV": 182, "M17": 183, "FSKH105": 184, "FSKH245": 185, "HELLX5": 186, "HELLX9": 187, "RIBBIT_PIX": 188, "RIBBIT_SMS": 189, "JTTY": 190};
async function winModes() {
  const id = 'modes';
  if (wins.has(id)) return makeWin(id);
  await loadConfig();
  const fromCfg = () => { const r = CONFIG.modes.map((m) => [m[0], m[3] ?? SWL_MODE_ID[String(m[0]).toUpperCase()] ?? '', m[1] || '', m[2] || '']); let mx = Math.max(200, ...r.map((x) => +x[1] || 0)); for (const x of r) if (x[1] === '') x[1] = ++mx; return r; };
  const rows = fromCfg();
  let dirty = false;
  const g = swGrid([{ label: 'Mode', type: 't' }, { label: 'ID', type: 'n', w: 90 }, { label: 'RST env. par défaut', type: 't', w: 130 }, { label: 'RST reçu par défaut', type: 't', w: 130 }], rows, { sort: 0, onChange: () => { dirty = true; } });
  const msg = el('span', { class: 'gmsg', 'aria-live': 'polite' });
  const save = async () => {
    const names = new Set(), ids = new Set();
    for (const r of rows) {
      const n = String(r[0] || '').trim().toUpperCase();
      if (!n) { msg.textContent = 'Un mode n’a pas de nom.'; return false; }
      if (names.has(n)) { msg.textContent = `Le mode ${n} existe deux fois.`; return false; } names.add(n);
      if (r[1] !== '' && ids.has(+r[1])) { msg.textContent = `ID ${r[1]} utilisé deux fois.`; return false; } ids.add(+r[1]);
    }
    try { CONFIG = await jpost('/api/config', { modes: rows.map((r) => [String(r[0]).trim().toUpperCase(), r[2], r[3], r[1] === '' ? null : +r[1]]) }, 'PUT'); MODES = CONFIG.modes.map((m) => m[0]); dirty = false; msg.textContent = 'Modes enregistrés pour le carnet ' + (CONFIG.carnet || S.info.db) + '.'; return true; }
    catch (e) { msg.textContent = 'Erreur : ' + e.message; return false; }
  };
  const tabQ = el('button', { class: 'tab on', onclick: () => tab('q') }, 'Modes du QSO'), tabR = el('button', { class: 'tab', onclick: () => tab('r') }, 'Modes de rapport');
  const RP = repGroupPane({ what: 'modes', groups: CONFIG.repmodes, items: () => rows.map((m) => String(m[0] || '').trim().toUpperCase()).filter(Boolean).sort((x, y) => x.localeCompare(y)), cfgKey: 'repmodes', key: 'modes', msg });
  const paneQ = el('div', { class: 'gpane' }, g.el), paneR = RP.pane;
  const btnsR = el('div', { class: 'gbtns one', hidden: true }, el('button', { onclick: () => RP.del() }, '⇆ Supprime'), el('button', { onclick: () => RP.add() }, '⇄ Nouveau'),
    el('button', { onclick: () => RP.save() }, '💾 Sauve'), el('button', { class: 'ok', onclick: async () => { if ((!RP.dirty() || await RP.save()) && (!dirty || await save())) close(); } }, '✔ OK'));
  let btnsQ;
  function tab(t) { tabQ.classList.toggle('on', t === 'q'); tabR.classList.toggle('on', t === 'r'); paneQ.hidden = t !== 'q'; paneR.hidden = t !== 'r'; btnsQ.hidden = t !== 'q'; btnsR.hidden = t !== 'r'; if (t === 'r') RP.show(); }
  const close = () => closeWin(id);
  makeWin(id, 'Ajoute ou Edite des Définitions de Modes', el('div', { class: 'gwin' }, el('div', { class: 'tabs' }, tabQ, tabR), paneQ, paneR, msg, btnsR,
    btnsQ = el('div', { class: 'gbtns' },
      el('button', { onclick: () => { const mx = Math.max(0, ...rows.map((x) => +x[1] || 0)); g.add(['', mx + 1, '', '']); dirty = true; } }, '⇄ Nouveau'),
      el('button', { onclick: () => { const r = g.current(); if (!r) return; confirmWin(`Supprimer le mode ${r[0] || '(sans nom)'} ?`, 'Supprime', () => { g.remove(r); dirty = true; }); } }, '⇆ Supprime'),
      el('button', { onclick: () => save() }, '💾 Sauve'),
      el('button', { onclick: async () => { await loadConfig(); g.set(fromCfg()); dirty = false; msg.textContent = 'Table relue.'; } }, '⟳ Rafraîchit'),
      el('button', { class: 'ok', onclick: async () => { if ((!dirty || await save()) && (!RP.dirty() || await RP.save())) close(); } }, '✔ OK'),
      el('button', { class: 'danger', onclick: close }, '✖ Annuler'))), { w: 660, h: 580, x: 220, y: 20 });
}
// ---------------------------------------------------------------- Edite › Editer QSL Pse/Tnx : « Texte QSL pour les cartes QSL » de Swisslog
async function winQslText() {
  const id = 'qsltext';
  if (wins.has(id)) return makeWin(id);
  await loadConfig();
  const t = CONFIG.qsltext || { pse: { pse: 'X', tnx: '', text: 'PSE QSL' }, tnx: { pse: '', tnx: 'X', text: 'TNX QSL' } };
  const msg = el('div', { class: 'gmsg', 'aria-live': 'polite' });
  const F = {};
  const box = (k, title) => {
    F[k] = { pse: el('input', { 'aria-label': `${title} : Veuillez marquer SVP`, value: t[k].pse || '', maxlength: 10, class: 'qtc' }), tnx: el('input', { 'aria-label': `${title} : Coche Thanks`, value: t[k].tnx || '', maxlength: 10, class: 'qtc' }),
      text: el('input', { 'aria-label': `${title} : Texte QSL`, value: t[k].text || '', maxlength: 80 }) };
    return el('div', { class: 'qtbox' }, el('div', { class: 'qth' }, title),
      el('div', { class: 'qtrow' }, el('label', {}, el('span', {}, 'Veuillez marquer SVP :'), F[k].pse), el('label', {}, el('span', {}, 'Coche "Thanks" :'), F[k].tnx)),
      el('label', { class: 'qtt' }, el('span', {}, 'Texte QSL :'), F[k].text));
  };
  const ok = async () => {
    const val = (k) => ({ pse: F[k].pse.value.trim(), tnx: F[k].tnx.value.trim(), text: F[k].text.value.trim() });
    try { CONFIG = await jpost('/api/config', { qsltext: { pse: val('pse'), tnx: val('tnx') } }, 'PUT'); closeWin(id); }
    catch (e) { msg.textContent = 'Erreur : ' + e.message; }
  };
  makeWin(id, 'Texte QSL pour les cartes QSL', el('div', { class: 'qtwin' },
    el('div', { class: 'qtinfo' }, el('div', {}, 'Spécifie le texte à employer sur les cartes QSLs dépendant du statut QSL-Reçue.'),
      el('div', {}, 'Les coches sont employées pour définir les champs PSE QSL et TNX QSL, QSLText peut être employé pour imprimer le texte voulu sur la carte.')),
    box('pse', "Texte à employer si une carte QSL n'est pas reçue"), box('tnx', 'Texte à employer si une carte QSL est reçue'), msg,
    el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: ok }, '✔ OK'), el('button', { onclick: () => closeWin(id) }, 'Annuler'))), { w: 600, x: 280, y: 80 });
}
// ---------------------------------------------------------------- Edite › Editer les règles de tri : « Définir les règles de tri » de Swisslog (tri des QSL par DXCC)
const SORT_QSL = [['alpha', 'Totalement alphabétique'], ['area', "Par région d'indicatif (par la partie numérique du call, p.ex. 4 dans W4AA ou WA4AA"], ['len', "Par le nombre de caractères dans l'indicatif"]];
const SORT_MGR = [['first', 'Au début de la liste des pays'], ['alpha', 'Alphabétiquement au sein de la liste des pays'], ['last', 'A la fin de la liste des pays']];
// clé de tri d'un indicatif selon la règle QSL de son DXCC (pour le tri des QSL à imprimer)
function qslSortKey(call, rule) {
  const c = String(call || '').toUpperCase(), base = c.split('/').sort((a, b) => b.length - a.length)[0] || c;
  if (rule === 'area') { const m = base.match(/^(.*?)(\d)(?!.*\d)/); return (m ? m[2] : '~') + '|' + c; }
  if (rule === 'len') return String(base.length).padStart(2, '0') + '|' + c;
  return c;
}
async function winSortRules() {
  const id = 'sortrules';
  if (wins.has(id)) return makeWin(id);
  await loadConfig();
  const rows = (CONFIG.sortrules || []).map((r) => Object.assign([r.type || 'QSL', r.dxcc || ''], { o: { ...r } }));
  let dirty = false, cur = null;
  const msg = el('span', { class: 'gmsg', 'aria-live': 'polite' });
  const g = swGrid([{ label: 'Règle', ro: true, w: 70 }, { label: 'DXCC', ro: true }], rows, { sort: 1, onSelect: (r) => show(r) });
  const fType = el('select', { 'aria-label': 'Type de règle', onchange: () => edit() }, el('option', { value: 'QSL' }, 'QSL'));
  const dl = el('datalist', { id: 'srdxcc' });
  const fDx = el('input', { 'aria-label': 'DXCC', list: 'srdxcc', class: 'up', oninput: () => edit() });
  const radios = (name, opts) => opts.map(([v, t]) => { const r = el('input', { type: 'radio', name, value: v, onchange: () => edit() }); return { v, r, l: el('label', { class: 'srr' }, r, el('span', {}, t)) }; });
  const rQ = radios('srq', SORT_QSL), rM = radios('srm', SORT_MGR);
  const pick = (l, v) => l.forEach((x) => { x.r.checked = x.v === v; });
  const val = (l) => (l.find((x) => x.r.checked) || l[0]).v;
  function show(r) {
    cur = r || null; const o = (r && r.o) || {};
    if (o.type && ![...fType.options].some((x) => x.value === o.type)) fType.append(el('option', { value: o.type }, o.type));
    fType.value = o.type || 'QSL'; fDx.value = o.dxcc || ''; pick(rQ, o.qsl || 'alpha'); pick(rM, o.mgr || 'alpha');
    for (const f of [fType, fDx, ...rQ.map((x) => x.r), ...rM.map((x) => x.r)]) f.disabled = !r;
  }
  function edit() {
    if (!cur) return;
    cur.o = { type: fType.value, dxcc: fDx.value.trim().toUpperCase(), qsl: val(rQ), mgr: val(rM) };
    cur[0] = cur.o.type; cur[1] = cur.o.dxcc; dirty = true; g.redraw();
  }
  const save = async () => {
    const seen = new Set();
    for (const r of rows) {
      if (!r.o.dxcc) { msg.textContent = 'Une règle n’a pas de DXCC.'; return false; }
      const k = r.o.type + '|' + r.o.dxcc; if (seen.has(k)) { msg.textContent = `Deux règles ${r.o.type} pour le DXCC ${r.o.dxcc}.`; return false; } seen.add(k);
    }
    try { CONFIG = await jpost('/api/config', { sortrules: rows.map((r) => r.o) }, 'PUT'); dirty = false; msg.textContent = 'Règles de tri enregistrées pour le carnet ' + (CONFIG.carnet || S.info.db) + '.'; return true; }
    catch (e) { msg.textContent = 'Erreur : ' + e.message; return false; }
  };
  const close = () => { if (!dirty) return closeWin(id); confirmWin('Les règles de tri ont été modifiées. Les enregistrer ?', 'Enregistrer', async () => { if (await save()) closeWin(id); }, () => closeWin(id)); };
  makeWin(id, 'Définir les règles de tri', el('div', { class: 'gwin srwin' },
    el('div', { class: 'srbody' }, el('div', { class: 'srlist' }, g.el),
      el('div', { class: 'srright' },
        el('div', { class: 'srtop' }, el('label', {}, el('span', {}, 'Type de règle :'), fType), el('label', {}, el('span', {}, 'DXCC :'), fDx), dl),
        el('fieldset', { class: 'srfs' }, el('legend', {}, 'Règle de tri QSL'), ...rQ.map((x) => x.l)),
        el('fieldset', { class: 'srfs' }, el('legend', {}, 'Règle de tri du QSL Manager'), ...rM.map((x) => x.l)))),
    msg,
    el('div', { class: 'gbtns' },
      el('button', { onclick: () => { const r = Object.assign(['QSL', ''], { o: { type: 'QSL', dxcc: '', qsl: 'alpha', mgr: 'alpha' } }); g.add(r); g.select(r); dirty = true; fDx.focus(); msg.textContent = 'Nouvelle règle : indiquez le DXCC.'; } }, '📄 Nouveau'),
      el('button', { onclick: () => save() }, '💾 Enregistrer'),
      el('button', { onclick: () => { if (!cur) return; confirmWin(`Supprimer la règle ${cur.o.type} du DXCC ${cur.o.dxcc || '(vide)'} ?`, 'Supprime', () => { g.remove(cur); dirty = true; show(g.current()); }); } }, '⇆ Supprimer'),
      el('button', { onclick: close }, '🚪 Ferme'))), { w: 640, h: 440, x: 260, y: 60 });
  show(g.current());
  try { const l = await api('/api/ctry/dxcc'); dl.replaceChildren(...l.filter((d) => d.deleted !== 'D').map((d) => el('option', { value: d.abbr }, d.name || ''))); } catch (_) {}
}
// ---------------------------------------------------------------- Edite › Définit les Statistiques : « Crée / Modifie définition des statistiques » de Swisslog
const SDEF_COLS = [['STATID', 'STATID', 70], ['NAME', 'Nom', 110], ['STATTYPE', 'STATTYPE', 70], ['DBTABLE', 'DBTABLE', 100], ['FIELD', 'FIELD', 100], ['PROMPT', 'PROMPT', 80],
  ['STATTABLE', 'STATTABLE', 100], ['DESCDB', 'DESCDB', 100], ['DESCTABLE', 'DESCTABLE', 100], ['DESCKEY', 'DESCKEY', 100], ['DESCFIELD', 'DESCFIELD', 110], ['KEYLENGTH', 'KEYLENGTH', 76],
  ['KEYSTART', 'KEYSTART', 70], ['CHECKSQL', 'CHECKSQL', 200], ['REPORTSRC', 'REPORTSRC', 200], ['STATSTATUS', 'STATSTATUS', 80], ['DESCCALL', 'DESCCALL', 100], ['DESCRIPTION', 'Description', 260],
  ['LOTW', 'LOTW', 50], ['EQSL', 'eQSL', 50]];
const yes = (v) => /^(1|-1|y|o|t|true|oui|yes)$/i.test(String(v ?? '').trim());
async function winStatDef() {
  const id = 'statdef';
  if (wins.has(id)) return makeWin(id);
  let type = 'P', data = null, cur = null, dirty = new Set(), quiet = false;
  const msg = el('span', { class: 'ctmsg', 'aria-live': 'polite' }), say = (t) => { msg.textContent = t || ''; };
  const K = SDEF_COLS.map((c) => c[0]), ix = (k) => K.indexOf(k);
  const toRow = (r) => Object.assign(K.map((k) => r[k] ?? ''), { o: r.STATID, isNew: false });
  const rowObj = (row) => Object.fromEntries(K.map((k, i) => [k, row[i]]));
  const rows = [];
  const gcols = SDEF_COLS.map(([k, l, w]) => ({ label: l, w, ro: k === 'STATID', type: k === 'STATID' || k === 'KEYLENGTH' || k === 'KEYSTART' ? 'n' : 't' }));
  const g = swGrid(gcols, rows,
    { sort: 1, onChange: () => { const r = g.current(); if (r) dirty.add(r); }, onSelect: async (r) => { if (quiet) return; await flush(); cur = r; tabName.textContent = r ? r[ix('NAME')] || '(sans nom)' : ''; fillForm(); } });
  // ---------- table d'information (bas de l'Aperçu)
  const infoHost = el('div', { class: 'sdinfo' });
  const infoLbl = el('div', { class: 'sdbar' }, 'Affiche la table statistique (presser affiche)');
  async function showInfo() {
    if (!cur) return;
    await flush();
    const t = cur[ix('DESCTABLE')]; if (!t) { infoHost.replaceChildren(); return say('Cette statistique n’a pas de table d’information (DESCTABLE).'); }
    const r = await api('/api/statdef/table?name=' + encodeURIComponent(t));
    if (!r.exists) { infoHost.replaceChildren(); return say(`La table ${t} n’existe pas dans la base des statistiques.`); }
    const gi = swGrid(r.columns.map((c) => ({ label: c, ro: true })), r.rows);
    infoHost.replaceChildren(gi.el);
    infoLbl.textContent = `Table ${r.table} : ${r.total.toLocaleString('fr-BE')} lignes` + (r.total > r.rows.length ? ` (${r.rows.length} premières affichées)` : '');
    say('');
  }
  // ---------- enregistrement automatique (comme la grille de Swisslog) : en quittant la ligne, l'onglet ou la fenêtre
  async function saveRow(r) {
    const o = rowObj(r); if (r.isNew) delete o.STATID;
    const saved = await jpost('/api/statdef', { type, row: o, oldId: r.isNew ? null : r.o }, 'PUT');
    r.o = saved.STATID; r[ix('STATID')] = saved.STATID; r.isNew = false; dirty.delete(r);
  }
  async function flush() {
    if (type === 'S') { dirty.clear(); return true; }
    for (const r of [...dirty]) {
      try { await saveRow(r); say(`Statistique ${r[ix('NAME')]} enregistrée.`); }
      catch (e) { say('Erreur : ' + e.message); return false; }
    }
    g.redraw(); return true;
  }
  // ---------- onglet détail (nom de la statistique)
  const F = {};
  const inp = (k, w, attrs = {}) => (F[k] = el('input', { 'aria-label': k, style: w ? `width:${w}px` : '', ...attrs }));
  const area = (k, h) => (F[k] = el('textarea', { 'aria-label': k, rows: h, spellcheck: 'false' }));
  const chk = (k, label) => { F[k] = el('input', { type: 'checkbox', 'aria-label': label }); return el('label', { class: 'chk' }, F[k], ' ' + label); };
  const fieldsList = el('datalist', { id: 'sdfields' }), tablesList = el('datalist', { id: 'sdtables' }), colsList = el('datalist', { id: 'sdcols' });
  const dbTable = el('select', { 'aria-label': 'Table-Log' }, ...['PQTH', 'CALLBOOK', 'QSO'].map((t) => el('option', { value: t }, t))); F.DBTABLE = dbTable;
  inp('NAME', 220); inp('FIELD', 120, { list: 'sdfields' }); inp('KEYSTART', 50, { class: 'num' }); inp('KEYLENGTH', 50, { class: 'num' }); inp('STATTABLE', 220); inp('PROMPT', 240);
  area('CHECKSQL', 4); area('DESCRIPTION', 4);
  inp('DESCTABLE', 160, { list: 'sdtables' }); inp('DESCKEY', 160, { list: 'sdcols' }); inp('DESCFIELD', 160, { list: 'sdcols' }); inp('DESCCALL', 160, { list: 'sdcols' });
  const cVar = chk('VAR', 'Statistique variable'), cSub = chk('SUB', 'Sous-statistique'), cLotw = chk('LOTW', 'LOTW'), cEqsl = chk('EQSL', 'eQSL'), cCall = chk('CALL', 'Recherche par Indicatif');
  const bSave = el('button', { disabled: true, onclick: () => saveForm() }, '💾 Sauve');
  const bCalc = el('button', { disabled: true, title: 'Le calcul des statistiques viendra avec Affiche › Statistiques' }, '🧮 Calcule');
  let formDirty = false;
  const markForm = () => { if (type === 'S') return; formDirty = true; bSave.disabled = false; };
  async function loadCols() { const t = F.DESCTABLE.value.trim(); colsList.replaceChildren(); if (!t) return; try { const r = await api(`/api/statdef/table?limit=0&name=${encodeURIComponent(t)}`); colsList.replaceChildren(...r.columns.map((c) => el('option', { value: c }))); } catch (_) {} }
  F.DESCTABLE.addEventListener('change', loadCols);
  // STATTYPE : V = variable, S = sous-statistique, M = recherche par indicatif (liste de membres)
  function fillForm() {
    const r = cur, v = (k) => (r ? r[ix(k)] ?? '' : '');
    for (const k of ['NAME', 'FIELD', 'KEYSTART', 'KEYLENGTH', 'STATTABLE', 'PROMPT', 'CHECKSQL', 'DESCRIPTION', 'DESCTABLE', 'DESCKEY', 'DESCFIELD', 'DESCCALL']) F[k].value = v(k);
    const db = String(v('DBTABLE') || 'PQTH'); if (![...dbTable.options].some((o) => o.value === db)) dbTable.append(el('option', { value: db }, db)); dbTable.value = db;
    const st = String(v('STATTYPE')).toUpperCase();
    F.VAR.checked = st.includes('V'); F.SUB.checked = st.includes('S'); F.CALL.checked = st.includes('M'); F.LOTW.checked = yes(v('LOTW')); F.EQSL.checked = yes(v('EQSL'));
    formDirty = false; bSave.disabled = true;
    for (const f of Object.values(F)) f.disabled = type === 'S' || !r;
    loadCols();
  }
  for (const f of Object.values(F)) { f.addEventListener('input', markForm); f.addEventListener('change', markForm); }
  async function saveForm() {
    if (!cur || type === 'S') return;
    for (const k of ['NAME', 'FIELD', 'KEYSTART', 'KEYLENGTH', 'STATTABLE', 'PROMPT', 'CHECKSQL', 'DESCRIPTION', 'DESCTABLE', 'DESCKEY', 'DESCFIELD', 'DESCCALL']) cur[ix(k)] = F[k].value.trim();
    cur[ix('NAME')] = cur[ix('NAME')].toUpperCase();
    cur[ix('DBTABLE')] = dbTable.value;
    const old = String(cur[ix('STATTYPE')] || '').toUpperCase().replace(/[VSM]/g, '');
    cur[ix('STATTYPE')] = old + (F.VAR.checked ? 'V' : '') + (F.SUB.checked ? 'S' : '') + (F.CALL.checked ? 'M' : '');
    cur[ix('LOTW')] = F.LOTW.checked ? '1' : '0'; cur[ix('EQSL')] = F.EQSL.checked ? '1' : '0';
    try { await saveRow(cur); formDirty = false; bSave.disabled = true; tabName.textContent = cur[ix('NAME')]; g.redraw(); say(`Statistique ${cur[ix('NAME')]} enregistrée.`); }
    catch (e) { say('Erreur : ' + e.message); }
  }
  // bouton Création : construit le contrôle SQL (champ = valeur) dans la forme de Swisslog
  function sqlBuilder() {
    if (!cur || type === 'S') return;
    const wid = 'sdsql', t = dbTable.value;
    const fld = el('input', { list: 'sdfields', value: 'P_DXCC' }), op = el('select', {}, ...['=', '<>', 'LIKE', '>=', '<='].map((o) => el('option', { value: o }, o))), val = el('input', { placeholder: "ex. I" });
    const ok = () => { const f = fld.value.trim().toUpperCase(), x = val.value.trim().replace(/'/g, "''"); if (!f) return;
      F.CHECKSQL.value = `SELECT ${t}.${f}\r\n FROM ${t}\r\n WHERE (((${t}.${f} ${op.value} '${x}')))`; markForm(); closeWin(wid); };
    makeWin(wid, 'Création du contrôle SQL', el('div', {}, el('div', { class: 'msg' }, `Seuls les QSO de la table ${t} qui remplissent cette condition comptent pour la statistique.`),
      el('div', { class: 'form' }, el('label', {}, 'Champ', fld), el('label', {}, 'Opérateur', op), el('label', { class: 's2' }, 'Valeur', val)),
      el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: ok }, '✔ OK'), el('button', { onclick: () => closeWin(wid) }, 'Annuler'))), { w: 520, x: 320, y: 160 });
    val.focus();
  }
  const L = (t, ...f) => el('label', { class: 'ctf' }, el('span', {}, t), ...f);
  const paneD = el('div', { class: 'sdform', hidden: true },
    el('div', { class: 'sdrow' }, L('Nom :', F.NAME), cVar, cSub),
    el('div', { class: 'sdrow' }, L('Table-Log :', dbTable), L('Champ :', F.FIELD), L('Début champ :', F.KEYSTART), L('Long. champ :', F.KEYLENGTH)),
    el('div', { class: 'sdrow' }, L('Table statistique :', F.STATTABLE), L('Prompt :', F.PROMPT)),
    el('div', { class: 'sdrow' }, el('span', { class: 'sdl' }, 'QSL acceptée :'), cLotw, cEqsl),
    el('div', { class: 'sdrow top' }, el('div', { class: 'sdl col' }, el('span', {}, 'Contrôle SQL :'), el('button', { onclick: sqlBuilder }, '🛠 Création')), F.CHECKSQL),
    el('div', { class: 'sdrow top' }, el('span', { class: 'sdl' }, 'Description :'), F.DESCRIPTION),
    el('div', { class: 'sdrow top' }, el('div', { class: 'sdl col' }, bCalc, bSave),
      el('fieldset', { class: 'sdfs' }, el('legend', {}, 'Information sur la description'),
        el('div', { class: 'sdgrid' }, L('Table :', F.DESCTABLE), L('Clé du champ :', F.DESCKEY), cCall, L('Description :', F.DESCFIELD), el('span'), L('Champ Indicatif :', F.DESCCALL)))),
    fieldsList, tablesList, colsList);
  // ---------- onglets du haut : Aperçu | <nom>
  const tabA = el('button', { class: 'on', onclick: () => tab('a') }, 'Aperçu'), tabName = el('button', { onclick: () => tab('d') }, '');
  const std = el('input', { type: 'checkbox', onchange: async () => { await flush(); type = std.checked ? 'S' : 'P'; await load(); } });
  const bDel = el('button', { onclick: () => { if (!cur) return; if (type === 'S') return say('Les statistiques standard ne se suppriment pas ici.');
    confirmWin(`Supprimer la définition de la statistique ${cur[ix('NAME')]} ? (sa table d’information reste dans la base)`, 'Supprime', async () => {
      if (!cur.isNew) await api(`/api/statdef?type=${type}&statid=${encodeURIComponent(cur.o)}`, { method: 'DELETE' }); dirty.delete(cur); g.remove(cur); cur = g.current(); fillForm(); say('Définition supprimée.'); }); } }, '⇆ Supprime');
  const bNew = el('button', { onclick: async () => { if (type === 'S') return say('Cochez d’abord « Statistique standard » pour revenir aux statistiques privées.'); if (!(await flush())) return;
    const r = toRow({ NAME: '', DBTABLE: 'PQTH', DESCDB: 'SWISSLOG', CHECKSQL: '', STATSTATUS: '0' }); r.isNew = true; quiet = true; g.add(r); quiet = false; cur = r; tabName.textContent = '(nouvelle)'; await tab('d'); F.NAME.focus(); say('Nouvelle statistique : donnez-lui un nom puis Sauve.'); } }, '⇄ Nouveau');
  const close = async () => { if (formDirty) await saveForm(); if (await flush()) closeWin(id); };
  const paneA = el('div', { class: 'sdpane' }, el('div', { class: 'sdgridbox' }, g.el), infoLbl, infoHost,
    el('div', { class: 'sdbtns' }, el('button', { onclick: close }, '🚪 Fermer'), bDel, bNew, el('button', { onclick: showInfo }, '🔍 Affiche'), el('label', { class: 'chk' }, std, ' Statistique standard')));
  async function tab(k) {
    if (k === 'd' && !(await flush())) return;
    if (k === 'a' && formDirty) await saveForm();
    tabA.classList.toggle('on', k === 'a'); tabName.classList.toggle('on', k === 'd'); paneA.hidden = k !== 'a'; paneD.hidden = k !== 'd';
    if (k === 'd') fillForm();
  }
  async function load() {
    data = await api('/api/statdef?type=' + type);
    fieldsList.replaceChildren(...data.fields.map((f) => el('option', { value: f })));
    tablesList.replaceChildren(...data.tables.map((t) => el('option', { value: t })));
    gcols.forEach((c, i) => { c.ro = SDEF_COLS[i][0] === 'STATID' || type === 'S'; });
    quiet = true; g.set(data.rows.map(toRow)); quiet = false; dirty.clear();
    cur = g.current(); tabName.textContent = cur ? cur[ix('NAME')] : ''; infoHost.replaceChildren(); infoLbl.textContent = 'Affiche la table statistique (presser affiche)';
    fillForm();
    say(type === 'S' ? `${data.rows.length} statistiques standard (lecture seule : elles viennent de Swlstat.mdb).` : `${data.rows.length} statistiques privées.`);
  }
  const { win } = makeWin(id, 'Crée / Modifie définition des statistiques', el('div', { class: 'ctwin' },
    el('div', { class: 'tabs swltabs sdtabs' }, tabA, tabName), el('div', { class: 'ctbody' }, paneA, paneD), el('div', { class: 'ctstatus' }, msg)), { w: 1180, h: 720, x: 40, y: 4 });
  win.onclose = () => { flush(); };
  try { await load(); } catch (e) { say('Erreur : ' + e.message); }
}
// ---------------------------------------------------------------- Edite › Table des pays : « Maintenance de la table des pays » de Swisslog (Swlctry)
async function winSwlCtryLoad(st, reopen) {
  const id = 'swlctry';
  closeWin(id);
  const file = el('input', { type: 'file', accept: '.mdb,.sqlite,.db' });
  const msg = el('div', { class: 'msg', 'aria-live': 'polite' });
  const send = async () => {
    if (!file.files[0]) { msg.textContent = 'Choisissez Swlctry.mdb (ou Swlctry.sqlite).'; return; }
    msg.textContent = 'Envoi et conversion…';
    try { await api('/api/ctry/source', { method: 'POST', body: file.files[0] }); closeWin(id); winSwlCtry(); }
    catch (e) { msg.textContent = 'Erreur : ' + e.message; }
  };
  makeWin(id, 'Maintenance de la table des pays', el('div', {},
    el('div', { class: 'msg' }, st && st.loaded ? el('span', {}, 'Remplacer la table des pays Swisslog du serveur (l’ancienne est gardée à côté, avec la date dans son nom).')
      : el('span', {}, el('strong', {}, 'Table des pays Swisslog absente. '), 'Envoyez ', el('strong', {}, 'C:\\Swisslog5\\Swlctry.mdb'), ' (ou sa copie Swlctry.sqlite).')),
    st && !st.loaded && !st.mdbtools ? el('div', { class: 'msg' }, 'mdbtools absent du serveur : seul un fichier .sqlite est accepté (sudo apt install -y mdbtools sqlite3).') : '',
    msg, el('div', { class: 'wbtns' }, file, el('button', { class: 'primary', onclick: send }, 'Envoie'), reopen ? el('button', { onclick: () => { closeWin(id); winSwlCtry(); } }, 'Retour') : '', el('button', { onclick: () => closeWin(id) }, 'Ferme'))),
    { w: 620, x: 200, y: 60 });
}
async function winSwlCtry() {
  const id = 'swlctry';
  if (wins.has(id)) return makeWin(id);
  let st0;
  try { st0 = await api('/api/ctry-swl'); } catch (e) { return alertWin(e.message); }
  if (!st0.loaded) return winSwlCtryLoad(st0);
  const CONT = st0.continents;
  const S2 = { tab: 'def', dx: null, edit: false, isNew: false, reg: null, pat: null, rpat: null, nameField: null, selDx: [], selReg: [], pats: [] };
  const msg = el('span', { class: 'ctmsg', 'aria-live': 'polite' });
  const say = (t) => { msg.textContent = t || ''; };
  const inp = (label, w, attrs = {}) => el('input', { 'aria-label': label, style: w ? `width:${w}px` : '', ...attrs });
  const L = (t, f, cls = '') => el('label', { class: 'ctf ' + cls }, el('span', {}, t), f);
  const dmy = (d) => fmtDate(String(d || '').slice(0, 10));
  const fill = (row, ...kids) => el('div', { class: 'ctrow ' + (row || '') }, ...kids);
  // ---------- bande d'informations (continent, zones, position, heure) : DXCC (onglet 1, 2) ou région (onglet 3)
  const iCont = el('select', { 'aria-label': 'Continent' }, el('option', { value: '' }, ''), ...CONT.map((c) => el('option', { value: c.id }, c.abbr)));
  const iItu = inp('ITU', 76, { class: 'num' }), iWae = inp('WAE', 76), iWaz = inp('WAZ', 56, { class: 'num' }), iLon = inp('Longitude', 76, { class: 'num' }), iLat = inp('Latitude', 76, { class: 'num' }), iUtc = inp("Diff. d'heure", 56, { class: 'num' });
  const iTag = el('span', { class: 'cttag' }, '');
  const num = (v, d) => (v === null || v === undefined || v === '' ? '' : d === undefined ? String(v) : (+v).toFixed(d).replace('.', ','));
  const setInfo = (i) => { i = i || {}; iCont.value = i.cont ?? ''; iItu.value = num(i.itu); iWae.value = i.wae || ''; iWaz.value = num(i.waz); iLon.value = num(i.lon, i.lon % 1 ? 2 : 1).replace(/,(\d)0$/, ',$1'); iLat.value = num(i.lat, i.lat % 1 ? 2 : 1).replace(/,(\d)0$/, ',$1'); iUtc.value = num(i.utc, 2); };
  const dec = (v) => String(v).trim().replace(',', '.');
  const getInfo = () => ({ cont: iCont.value, itu: dec(iItu.value), wae: iWae.value.trim().toUpperCase(), waz: dec(iWaz.value), lon: dec(iLon.value), lat: dec(iLat.value), utc: dec(iUtc.value) });
  const infoBar = el('div', { class: 'ctinfo' },
    el('div', { class: 'ctic' }, L('Continent :', iCont), iTag),
    el('div', { class: 'ctig' }, L('ITU :', iItu), L('WAE :', iWae), L('WAZ :', iWaz), L('Longitude :', iLon), L('Latitude :', iLat), L("Diff. d'heure :", iUtc)));
  // ---------- toolbar
  const bNew = el('button', { onclick: () => act('new') }, '⇄ Nouveau'), bDel = el('button', { onclick: () => act('del') }, '⇆ Supprime'),
    bEdit = el('button', { onclick: () => act('edit') }, '📝 Edite'), bSave = el('button', { onclick: () => act('save') }, '💾 Sauve');
  const tDx = inp('DXCC', 90, { class: 'ctdx', onkeydown: (e) => { if (e.key === 'Enter') { const a = tDx.value.trim().toUpperCase(); const r = list.find((x) => x.abbr === a); if (r) loadDx(r.id); else say(`DXCC ${a} inconnu.`); } } });
  const tDxBox = el('span', { class: 'ctdxbox' }, el('strong', {}, 'DXCC :'), tDx, el('button', { onclick: () => pickDx() }, '🔍 Recherche'));
  const toolbar = el('div', { class: 'toolbar blue' }, bNew, bDel, bEdit, bSave, tDxBox, el('span', { class: 'spacer' }),
    el('button', { title: 'Remplacer Swlctry sur le serveur', onclick: () => winSwlCtryLoad(st0, true) }, '📂 Charge Swlctry.mdb'));
  // ---------- liste des DXCC (onglets 1 et 2) : un seul tableau, déplacé d'un onglet à l'autre
  let list = [];
  const dxRow = (d) => Object.assign([d.abbr, d.name || '', d.country || '', d.deleted, d.ctryinfoid, d.id, d.code ?? '', d.bureau], { o: d });
  let quiet = false;
  const gDx = swGrid([{ label: 'Abrév. DXCC', ro: true, w: 86 }, { label: 'Nom DXCC', ro: true, w: 330 }, { label: 'Nom de Pays', ro: true, w: 170 }, { label: 'deleted', ro: true, w: 52 },
    { label: 'ctryinfoid', ro: true, type: 'n', w: 70 }, { label: 'DXCCID', ro: true, type: 'n', w: 60 }, { label: 'DXCC_Code', ro: true, type: 'n', w: 74 }, { label: 'BUREAU', ro: true, w: 56 }], [],
  { sort: 0, onSelect: (r) => { if (!quiet && r) loadDx(r.o.id); } });
  const dxSearch = inp('rech. DXCC', 0, { oninput: () => { const q = dxSearch.value.trim().toUpperCase(); if (!q) return; const r = list.find((x) => String(x.abbr).toUpperCase().startsWith(q)) || list.find((x) => String(x.name || '').toUpperCase().includes(q)); if (r) { showDxInGrid(r.id); loadDx(r.id); } } });
  const scrollCur = (g) => { const tr = g.el.querySelector('tr.cur'); if (tr && g.el.clientHeight) g.el.scrollTop = Math.max(0, tr.offsetTop - g.el.clientHeight / 2); };
  const showDxInGrid = (dxid) => { quiet = true; const ar = gDx.el.querySelector('tbody'); const rows = gDx._rows(); const r = rows.find((x) => x.o.id === dxid); if (r) { gDx.select(r); scrollCur(gDx); } quiet = false; };
  const dxTop = el('div', { class: 'ctdxtop' }, el('div', { class: 'ctsrch' }, el('div', { class: 'ctcap' }, 'rech. DXCC'), dxSearch), gDx.el);
  // ---------- Nom-Chaîne disponibles (onglets 1 et 3)
  const sQ = inp('recherche', 0, { oninput: () => { clearTimeout(sQ.t); sQ.t = setTimeout(loadStr, 250); } });
  const gStr = swGrid([{ label: 'Nom-Chaîne', ro: true }], [], { onSelect: (r) => { if (r && S2.edit && S2.nameField && !quiet) { S2.nameField.value = r.o.str; say(`« ${r.o.str} » repris.`); } } });
  async function loadStr() { quiet = true; gStr.set((await api('/api/ctry/strings?q=' + encodeURIComponent(sQ.value.trim()))).map((x) => Object.assign([x.str], { o: x }))); quiet = false; }
  const editStr = () => {
    const r = gStr.current(); if (!r) return say('Choisissez une chaîne dans la liste.');
    const t = el('input', { value: r.o.str, style: 'width:100%' }), wid = 'ctrystr';
    const ok = async () => { try { await jpost('/api/ctry/op', { op: 'str.save', id: r.o.id, str: t.value }); closeWin(wid); await loadStr(); await reloadAll(); say('Chaîne modifiée.'); } catch (e) { alertWin(e.message); } };
    t.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
    makeWin(wid, 'Edite la chaîne', el('div', {}, el('div', { class: 'msg' }, el('strong', {}, `Chaîne n° ${r.o.id} : `), 'le texte change partout où cette chaîne est utilisée.'), el('div', { class: 'form' }, el('label', { class: 's2', style: 'grid-column:span 4' }, 'Texte', t)),
      el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: ok }, '✔ OK'), el('button', { onclick: () => closeWin(wid) }, 'Annuler'))), { w: 520, x: 320, y: 160 });
    t.focus();
  };
  const strBox = el('div', { class: 'ctstr' }, el('div', { class: 'ctstrl' }, el('div', { class: 'ctcap' }, 'Nom-Chaîne disponibles :'), el('span', {}, 'recherche'), sQ, el('button', { onclick: editStr }, '📝 Edite')), gStr.el);
  // ---------- onglet 1 : Définitions DXCC
  const fAbbr = inp('Abrév.', 90), fName = inp('Nom DXCC', 0), fCode = inp('ADIF', 60, { class: 'num' }), fCountry = inp('Nom de Pays', 0);
  const fDel = el('select', { 'aria-label': 'Supprimé' }, el('option', { value: 'N' }, 'N'), el('option', { value: 'D' }, 'D')), fBur = el('select', { 'aria-label': 'Bureau' }, el('option', { value: 'Y' }, 'Y'), el('option', { value: 'N' }, 'N'));
  for (const f of [fName, fCountry]) f.addEventListener('focus', () => { S2.nameField = f; });
  const defForm = el('div', { class: 'ctform' }, L('Abrév. :', fAbbr), L('Nom DXCC :', fName, 'grow'), L('ADIF :', fCode), L('Supprimé :', fDel), L('Nom de Pays :', fCountry, 'grow'), L('Bureau :', fBur));
  const paneDef = el('div', { class: 'ctpane' }, el('div', { class: 'cthost1' }), defForm);
  // ---------- onglet 2 : Argument de recherche DXCC
  const selDxList = el('div', { class: 'ctlist', role: 'listbox', 'aria-label': "DXCC's sélectionnés" });
  let selDxCur = null;
  const drawSelDx = () => selDxList.replaceChildren(...S2.selDx.map((d) => el('div', { class: 'cti' + (d === selDxCur ? ' cur' : ''), role: 'option', tabindex: 0, onclick: () => { selDxCur = d; drawSelDx(); } }, `${d.abbr} ${d.name || ''}`)));
  const arrows = (add, rem, clr, linkLabel, link) => el('div', { class: 'ctarrows' }, el('button', { class: 'ctlink', onclick: link }, linkLabel),
    el('button', { title: 'Ajoute à la sélection', 'aria-label': 'Ajoute à la sélection', class: 'red', onclick: add }, '➜'), el('button', { title: 'Retire de la sélection', 'aria-label': 'Retire de la sélection', onclick: rem }, '⇦'), el('button', { title: 'Vide la sélection', 'aria-label': 'Vide la sélection', onclick: clr }, '⇇'));
  const dxArrows = arrows(() => { if (S2.dx && !S2.selDx.some((d) => d.id === S2.dx.id)) S2.selDx.push(S2.dx); drawSelDx(); }, () => { S2.selDx = S2.selDx.filter((d) => d !== selDxCur); selDxCur = null; drawSelDx(); }, () => { S2.selDx = []; drawSelDx(); },
    'DXCC → Arg.', async () => {
      if (!S2.pat) return say('Choisissez un argument de recherche.'); if (!S2.selDx.length) return say("Ajoutez d'abord des DXCC à la sélection (➜).");
      for (const d of S2.selDx) await jpost('/api/ctry/op', { op: 'pat.link', pat: S2.pat.id, dxcc: d.id });
      say(`${S2.pat.pattern} relié à ${S2.selDx.map((d) => d.abbr).join(', ')}.`); await reloadPats(); if (S2.dx) await loadDx(S2.dx.id, true);
    });
  const pat = (p) => Object.assign([p.pattern, dmy(p.from), dmy(p.to)], { o: p });
  const gPat = swGrid([{ label: 'Arg. recherche:', ro: true, w: 180 }, { label: 'Valide depuis', ro: true, w: 92 }, { label: "Valide jusqu'au", ro: true, w: 92 }], [], { onSelect: (r) => { if (!quiet && r) showPat(r.o); } });
  const dxPats = el('div', { class: 'ctlist', role: 'listbox', 'aria-label': 'Arguments de recherche pour le DXCC' });
  const pArg = inp('Arg. recherche', 0), pFrom = inp('du', 0, { type: 'date' }), pTo = inp("jusqu'au", 0, { type: 'date' });
  function showPat(p) {
    S2.pat = p; S2.isNew = false; setEdit(false);
    pArg.value = p ? p.pattern : ''; pFrom.value = p ? p.from : ''; pTo.value = p ? p.to : '';
    if (p) { const ids = String(p.dxcc || '').split(',').filter(Boolean).map(Number); say(`${p.pattern} : ` + (ids.length ? 'DXCC ' + ids.map((i) => (list.find((x) => x.id === i) || {}).abbr || i).join(', ') : 'relié à aucun DXCC')); }
    drawDxPats();
  }
  const selPat = (pid) => { const r = gPat._rows().find((x) => x.o.id === pid); if (r) { quiet = true; gPat.select(r); quiet = false; showPat(r.o); scrollCur(gPat); } };
  const drawDxPats = () => dxPats.replaceChildren(...(S2.dx ? S2.dx.rules : []).map((r) => el('div', { class: 'cti' + (S2.pat && S2.pat.id === r.id ? ' cur' : ''), role: 'option', tabindex: 0, onclick: () => selPat(r.id) }, `${r.pattern}   ${dmy(r.from)} – ${dmy(r.to)}`)));
  const unlinkPat = async () => { if (!S2.dx || !S2.pat || !S2.dx.rules.some((r) => r.id === S2.pat.id)) return say("Choisissez un argument de la liste de droite."); await jpost('/api/ctry/op', { op: 'pat.unlink', dxcc: S2.dx.id, pat: S2.pat.id }); say(`${S2.pat.pattern} n'est plus relié à ${S2.dx.abbr}.`); await reloadPats(); await loadDx(S2.dx.id, true); };
  const paneArg = el('div', { class: 'ctpane' },
    el('div', { class: 'cttop2' }, el('div', { class: 'cthost2' }), dxArrows, el('div', { class: 'ctside' }, el('div', { class: 'ctcap' }, "DXCC's sélectionnés"), selDxList)),
    el('div', { class: 'ctbar' }, el('span', {}, 'Arguments de recherche disponibles'), el('span', { class: 'r' }, 'Arguments de recherche pour le DXCC')),
    el('div', { class: 'ctmid' }, el('div', { class: 'ctpat' }, gPat.el), el('div', { class: 'ctside' }, dxPats, el('button', { onclick: unlinkPat }, '⇦ Retire le lien'))),
    el('div', { class: 'ctform' }, L('Arg. recherche :', pArg, 'grow'), L('du :', pFrom), L("jusqu'au :", pTo)));
  // ---------- régions (onglets 3 et 4)
  const regRow = (g) => Object.assign([g.abbr || '', g.name || '', g.type || '', g.ctryinfoid, g.nr || ''], { o: g });
  const gReg = swGrid([{ label: 'Abréviation Région:', ro: true, w: 120 }, { label: 'Nom de Région:', ro: true, w: 330 }, { label: 'Type de Région', ro: true, w: 260 }, { label: 'CtryInfoID', ro: true, type: 'n', w: 76 }, { label: 'N°', ro: true, type: 'n', w: 50 }], [],
    { sort: 0, onSelect: (r) => { if (!quiet) showReg(r ? r.o : null); } });
  const rAbbr = inp('Abréviation Région', 110), rName = inp('Nom de Région', 0), rNr = inp('N° de Région', 56, { class: 'num' }), rType = inp('Type de Région', 0);
  for (const f of [rName, rType]) f.addEventListener('focus', () => { S2.nameField = f; });
  function showReg(g) {
    S2.reg = g; if (S2.tab === 'reg') { S2.isNew = false; setEdit(false); }
    rAbbr.value = g ? g.abbr || '' : ''; rName.value = g ? g.name || '' : ''; rNr.value = g ? g.nr || '' : ''; rType.value = g ? g.type || '' : '';
    if (S2.tab === 'reg') setInfo(g ? g.info : null);
    drawRegPats();
  }
  const paneReg = el('div', { class: 'ctpane' }, el('div', { class: 'ctform' }, L('Abréviation Région :', rAbbr), L('Nom de Région :', rName, 'grow'), L('N° de Région :', rNr), L('Type de Région :', rType, 'grow')), el('div', { class: 'cthost3' }));
  // ---------- onglet 4 : Argument de recherche Région
  const selRegList = el('div', { class: 'ctlist', role: 'listbox', 'aria-label': 'Régions sélectionnées' });
  let selRegCur = null;
  const drawSelReg = () => selRegList.replaceChildren(...S2.selReg.map((g) => el('div', { class: 'cti' + (g === selRegCur ? ' cur' : ''), role: 'option', tabindex: 0, onclick: () => { selRegCur = g; drawSelReg(); } }, `${g.abbr} ${g.name || ''}`)));
  const regArrows = arrows(() => { if (S2.reg && !S2.selReg.some((g) => g.id === S2.reg.id)) S2.selReg.push(S2.reg); drawSelReg(); }, () => { S2.selReg = S2.selReg.filter((g) => g !== selRegCur); selRegCur = null; drawSelReg(); }, () => { S2.selReg = []; drawSelReg(); },
    'Reg → Arg.', async () => {
      if (!S2.rpat) return say('Choisissez un argument de recherche.'); if (!S2.selReg.length) return say("Ajoutez d'abord des régions à la sélection (➜).");
      for (const g of S2.selReg) await jpost('/api/ctry/op', { op: 'rpat.link', rpat: S2.rpat.id, region: g.id });
      say(`${S2.rpat.pattern} relié à ${S2.selReg.map((g) => g.abbr).join(', ')}.`); await loadDx(S2.dx.id, true);
    });
  const gRpat = swGrid([{ label: 'Arg. recherche:', ro: true, w: 260 }, { label: 'Régions', ro: true }], [], { sort: 0, onSelect: (r) => { if (!quiet) showRpat(r ? r.o : null); } });
  const regPats = el('div', { class: 'ctlist', role: 'listbox', 'aria-label': 'Arguments de recherche pour les régions' });
  const rpArg = inp('Argument préfixe', 0);
  function showRpat(p) { S2.rpat = p; if (S2.tab === 'rarg') { S2.isNew = false; setEdit(false); } rpArg.value = p ? p.pattern : ''; drawRegPats(); }
  const drawRegPats = () => {
    const links = S2.dx ? S2.dx.regionLinks.filter((l) => S2.reg && l.region === S2.reg.id).map((l) => l.rpat) : [];
    regPats.replaceChildren(...(S2.dx ? S2.dx.regionRules : []).filter((p) => links.includes(p.id)).map((p) => el('div', { class: 'cti' + (S2.rpat && S2.rpat.id === p.id ? ' cur' : ''), role: 'option', tabindex: 0, onclick: () => { const r = gRpat._rows().find((x) => x.o.id === p.id); if (r) { quiet = true; gRpat.select(r); quiet = false; showRpat(r.o); } } }, p.pattern)));
  };
  const unlinkRpat = async () => { if (!S2.reg || !S2.rpat) return say('Choisissez une région et un argument de la liste de droite.'); await jpost('/api/ctry/op', { op: 'rpat.unlink', region: S2.reg.id, rpat: S2.rpat.id }); say(`${S2.rpat.pattern} n'est plus relié à ${S2.reg.abbr}.`); await loadDx(S2.dx.id, true); };
  const paneRarg = el('div', { class: 'ctpane' },
    el('div', { class: 'cttop2' }, el('div', { class: 'cthost4' }), regArrows, el('div', { class: 'ctside' }, el('div', { class: 'ctcap' }, 'Régions sélectionnées'), selRegList)),
    el('div', { class: 'ctbar' }, el('span', {}, 'Arguments de recherche disponibles'), el('span', { class: 'r' }, 'Arguments de recherche pour les régions')),
    el('div', { class: 'ctmid' }, el('div', { class: 'ctpat' }, gRpat.el), el('div', { class: 'ctside' }, regPats, el('button', { onclick: unlinkRpat }, '⇦ Retire le lien'))),
    el('div', { class: 'ctform' }, L('Argument préfixe :', rpArg, 'grow')));
  // ---------- onglet 5 : Test en cours
  const xCall = inp('Indicatif', 140, { onkeydown: (e) => { if (e.key === 'Enter') runTest(); }, oninput: () => { clearTimeout(xCall.t); xCall.t = setTimeout(runTest, 350); } });
  const xDate = inp('Date', 150, { type: 'date', value: new Date().toLocaleDateString('sv'), onchange: () => runTest() });
  const xNd = inp('DXCC(s)', 40, { readOnly: true, class: 'num' }), xNr = inp('Région(s)', 40, { readOnly: true, class: 'num' });
  const xDl = el('div', { class: 'ctlist small' }), xRl = el('div', { class: 'ctlist small' });
  const xo = {}; for (const k of ['ITU', 'WAZ', 'WAE', 'Dif. Heure', 'Longitude', 'Latitude', 'Continent']) xo[k] = inp(k, 90, { readOnly: true, class: k === 'WAE' || k === 'Continent' ? '' : 'num' });
  const gX = swGrid([{ label: 'Argument de recherche', ro: true, w: 190 }, { label: 'Res', ro: true, w: 36 }, { label: 'Quali.', ro: true, type: 'n', w: 44 }, { label: 'DXCC', ro: true, w: 60 }, { label: 'DXCC_Nom', ro: true, w: 260 }, { label: 'valid de', ro: true, w: 80 }, { label: 'valid vers', ro: true, w: 80 }, { label: 'De', ro: true, w: 26 }, { label: 'Pays-Nom', ro: true }], []);
  const gXr = swGrid([{ label: 'Argument de recherche', ro: true, w: 190 }, { label: 'Res', ro: true, w: 36 }, { label: 'Quali.', ro: true, type: 'n', w: 44 }, { label: 'Région', ro: true, w: 90 }, { label: 'Nom de Région', ro: true }, { label: 'N°', ro: true, type: 'n', w: 44 }], []);
  const xTabD = el('button', { class: 'tab on', onclick: () => xTab('d') }, 'DXCC'), xTabR = el('button', { class: 'tab', onclick: () => xTab('r') }, 'Région');
  const xTab = (t) => { xTabD.classList.toggle('on', t === 'd'); xTabR.classList.toggle('on', t === 'r'); gX.el.hidden = t !== 'd'; gXr.el.hidden = t !== 'r'; };
  gXr.el.hidden = true;
  async function runTest() {
    const c = xCall.value.trim().toUpperCase(); if (!c) return;
    const t = await api(`/api/ctry/test?call=${encodeURIComponent(c)}&date=${xDate.value}`);
    xNd.value = t.found ? 1 : 0; xNr.value = t.found ? t.regions.length : 0;
    xDl.replaceChildren(...(t.found ? [el('div', { class: 'cti cur' }, `${t.dxcc.abbr},${t.dxcc.name || ''},${t.dxcc.deleted || 'N'},`)] : []));
    xRl.replaceChildren(...(t.found ? t.regions.map((r, k) => el('div', { class: 'cti' + (k ? '' : ' cur') }, `${r.abbr || ''},${r.name || ''},${r.nr ?? 0},`)) : []));
    const i = t.info || {};
    xo.ITU.value = num(i.itu ?? 0); xo.WAZ.value = num(i.waz ?? 0); xo.WAE.value = i.wae || ''; xo['Dif. Heure'].value = num(i.utc ?? 0, 2); xo.Longitude.value = num(i.lon ?? 0, 2); xo.Latitude.value = num(i.lat ?? 0, 2);
    xo.Continent.value = i.contName || (CONT.find((x) => x.id === i.cont) || {}).abbr || '';
    gX.set(t.dxccRows.map((r) => [r.pattern, r.res, r.quali, r.dxcc, r.name || '', dmy(r.from), dmy(r.to), r.del, r.country || '']));
    gXr.set(t.regionRows.map((r) => [r.pattern, r.res, r.quali, r.abbr || '', r.name || '', r.nr || '']));
    say(t.found ? `${c} → ${t.dxcc.abbr} ${t.dxcc.name} (règle ${t.rule}${t.used !== c ? ', testé comme ' + t.used : ''})` : `${c} : aucune règle ne correspond à cette date.`);
  }
  const paneTest = el('div', { class: 'ctpane' },
    el('div', { class: 'cttest' },
      el('div', { class: 'cttl' }, el('div', { class: 'ctrow' }, L('Indicatif :', xCall), L('Date :', xDate)), el('div', { class: 'ctrow' }, L('DXCC(s) :', xNd), xDl), el('div', { class: 'ctrow' }, L('Région(s) :', xNr), xRl)),
      el('div', { class: 'cttr' }, ...Object.entries(xo).map(([k, f]) => L(k + ' :', f)))),
    el('div', { class: 'tabs ctx' }, xTabD, xTabR), gX.el, gXr.el);
  // ---------- onglets du bas
  const panes = { def: paneDef, arg: paneArg, reg: paneReg, rarg: paneRarg, test: paneTest };
  const TABS = [['def', 'Définitions DXCC'], ['arg', 'Argument de recherche DXCC'], ['reg', 'Définition de Régions'], ['rarg', 'Argument de recherche Région'], ['test', 'Test en cours']];
  const tabBtns = TABS.map(([k, t]) => el('button', { class: k === 'def' ? 'on' : '', onclick: () => tab(k) }, t));
  const strHost = el('div', { class: 'cthoststr' });
  function tab(k) {
    S2.tab = k; S2.isNew = false; setEdit(false);
    TABS.forEach(([x], i) => { tabBtns[i].classList.toggle('on', x === k); panes[x].hidden = x !== k; });
    if (k === 'def') paneDef.querySelector('.cthost1').append(dxTop); if (k === 'arg') paneArg.querySelector('.cthost2').append(dxTop);
    if (k === 'reg') paneReg.querySelector('.cthost3').append(gReg.el); if (k === 'rarg') paneRarg.querySelector('.cthost4').append(gReg.el);
    if (k === 'def' || k === 'reg') { strHost.append(strBox); strHost.hidden = false; } else strHost.hidden = true;
    infoBar.hidden = k === 'rarg' || k === 'test';
    tDxBox.hidden = !(k === 'reg' || k === 'rarg');
    for (const b of [bNew, bDel, bEdit, bSave]) b.disabled = k === 'test';
    setInfo(k === 'reg' ? S2.reg && S2.reg.info : S2.dx && S2.dx.info);
    if (k === 'test') xCall.focus();
    requestAnimationFrame(() => { scrollCur(gDx); scrollCur(gPat); scrollCur(gReg); scrollCur(gRpat); });
  }
  // ---------- mode édition (Edite / Nouveau) : champs en lecture seule sinon
  const editable = { def: [fAbbr, fName, fCode, fDel, fCountry, fBur], arg: [pArg, pFrom, pTo], reg: [rAbbr, rName, rNr, rType], rarg: [rpArg], test: [] };
  const infoF = [iCont, iItu, iWae, iWaz, iLon, iLat, iUtc];
  function setEdit(on) {
    S2.edit = on;
    for (const [k, l] of Object.entries(editable)) for (const f of l) { const e = on && k === S2.tab; if (f.tagName === 'SELECT') f.disabled = !e; else f.readOnly = !e; f.classList.toggle('ctedit', e); }
    for (const f of infoF) { const e = on && (S2.tab === 'def' || S2.tab === 'reg'); if (f.tagName === 'SELECT') f.disabled = !e; else f.readOnly = !e; f.classList.toggle('ctedit', e); }
    bSave.classList.toggle('ok', on);
  }
  // ---------- chargement
  async function reloadList() { list = await api('/api/ctry/dxcc'); quiet = true; gDx.set(list.map(dxRow)); quiet = false; }
  async function reloadPats() { const keep = S2.pat && S2.pat.id; S2.pats = await api('/api/ctry/patterns'); quiet = true; gPat.set(S2.pats.map(pat)); quiet = false; const p = keep && S2.pats.find((x) => x.id === keep); if (p) selPat(p.id); else showPat(S2.pats[0] || null); }
  async function loadDx(dxid, keep) {
    const d = await api('/api/ctry/dxcc/' + dxid); S2.dx = d;
    showDxInGrid(d.id);
    fAbbr.value = d.abbr || ''; fName.value = d.name || ''; fCode.value = d.code ?? ''; fDel.value = d.deleted === 'D' ? 'D' : 'N'; fCountry.value = d.country || ''; fBur.value = d.bureau === 'Y' ? 'Y' : 'N';
    iTag.textContent = 'DXCC:' + d.abbr; tDx.value = d.abbr;
    const kr = keep && S2.reg && S2.reg.id, kp = keep && S2.rpat && S2.rpat.id;
    quiet = true; gReg.set(d.regions.map(regRow)); gRpat.set(d.regionRules.map((p) => Object.assign([p.pattern, p.regions || ''], { o: p }))); quiet = false;
    const r = gReg._rows().find((x) => x.o.id === kr) || gReg._rows()[0];
    if (r) { quiet = true; gReg.select(r); quiet = false; } showReg(r ? r.o : null);
    const p = gRpat._rows().find((x) => x.o.id === kp) || gRpat._rows()[0];
    if (p) { quiet = true; gRpat.select(p); quiet = false; } showRpat(p ? p.o : null);
    if (!keep) { S2.isNew = false; setEdit(false); }
    setInfo(S2.tab === 'reg' ? S2.reg && S2.reg.info : d.info);
    drawDxPats();
  }
  async function reloadAll() { await reloadList(); await reloadPats(); if (S2.dx) await loadDx(S2.dx.id, true); }
  // ---------- boutons Nouveau / Supprime / Edite / Sauve
  const op = (b) => jpost('/api/ctry/op', b);
  async function act(a) {
    const T = S2.tab;
    try {
      if (a === 'edit') { if (T === 'def' && !S2.dx) return; if ((T === 'reg' || T === 'rarg') && !S2.dx) return say('Choisissez le DXCC (Recherche).'); setEdit(true); (editable[T][T === 'def' ? 1 : 0] || {}).focus?.(); return say('Edition : modifiez puis Sauve.'); }
      if (a === 'new') {
        if ((T === 'reg' || T === 'rarg') && !S2.dx) return say('Choisissez le DXCC (Recherche).');
        S2.isNew = true; setEdit(true);
        if (T === 'def') { for (const f of [fAbbr, fName, fCode, fCountry]) f.value = ''; fDel.value = 'N'; fBur.value = 'Y'; setInfo({}); iTag.textContent = 'DXCC:'; fAbbr.focus(); }
        if (T === 'arg') { pArg.value = ''; pFrom.value = '1900-01-01'; pTo.value = '2999-12-31'; pArg.focus(); }
        if (T === 'reg') { for (const f of [rAbbr, rName, rNr, rType]) f.value = ''; setInfo(S2.dx.info); rAbbr.focus(); }
        if (T === 'rarg') { rpArg.value = ''; rpArg.focus(); }
        return say('Nouveau : remplissez puis Sauve.');
      }
      if (a === 'del') {
        if (T === 'def' && S2.dx) return confirmWin(`Supprimer le DXCC ${S2.dx.abbr} ${S2.dx.name || ''} avec ses régions ? (ses arguments de recherche restent dans la liste)`, 'Supprime', async () => { await op({ op: 'dxcc.delete', id: S2.dx.id }); S2.dx = null; await reloadList(); await reloadPats(); const f = list[0]; if (f) await loadDx(f.id); say('DXCC supprimé.'); });
        if (T === 'arg' && S2.pat) return confirmWin(`Supprimer l'argument de recherche ${S2.pat.pattern} (${dmy(S2.pat.from)} – ${dmy(S2.pat.to)}) ?`, 'Supprime', async () => { await op({ op: 'pat.delete', id: S2.pat.id }); S2.pat = null; await reloadPats(); if (S2.dx) await loadDx(S2.dx.id, true); say('Argument supprimé.'); });
        if (T === 'reg' && S2.reg) return confirmWin(`Supprimer la région ${S2.reg.abbr} ${S2.reg.name || ''} ?`, 'Supprime', async () => { await op({ op: 'reg.delete', id: S2.reg.id }); S2.reg = null; await loadDx(S2.dx.id, true); say('Région supprimée.'); });
        if (T === 'rarg' && S2.rpat) return confirmWin(`Supprimer l'argument de recherche ${S2.rpat.pattern} ?`, 'Supprime', async () => { await op({ op: 'rpat.delete', id: S2.rpat.id }); S2.rpat = null; await loadDx(S2.dx.id, true); say('Argument supprimé.'); });
        return;
      }
      if (a === 'save') {
        if (!S2.edit) return say('Rien à sauver : cliquez d’abord sur Edite ou Nouveau.');
        if (T === 'def') {
          const r = await op({ op: 'dxcc.save', id: S2.isNew ? null : S2.dx && S2.dx.id, abbr: fAbbr.value, name: fName.value, code: fCode.value.trim(), deleted: fDel.value, country: fCountry.value, bureau: fBur.value, info: getInfo() });
          await reloadList(); await loadDx(r.id); say(`DXCC ${fAbbr.value.toUpperCase()} enregistré.`);
        }
        if (T === 'arg') {
          const isNew = S2.isNew, r = await op({ op: 'pat.save', id: isNew ? null : S2.pat && S2.pat.id, pattern: pArg.value, from: pFrom.value, to: pTo.value, link: isNew && S2.dx ? S2.dx.id : null });
          S2.pat = { id: r.id }; await reloadPats(); if (S2.dx) await loadDx(S2.dx.id, true); selPat(r.id);
          say(`Argument ${pArg.value.toUpperCase()} enregistré` + (isNew && S2.dx ? ` et relié à ${S2.dx.abbr}.` : '.'));
        }
        if (T === 'reg') {
          const r = await op({ op: 'reg.save', id: S2.isNew ? null : S2.reg && S2.reg.id, dxcc: S2.dx.id, abbr: rAbbr.value, name: rName.value, nr: rNr.value, type: rType.value, info: getInfo() });
          S2.reg = { id: r.id }; await loadDx(S2.dx.id, true); say(`Région ${rAbbr.value} enregistrée.`);
        }
        if (T === 'rarg') {
          const isNew = S2.isNew, r = await op({ op: 'rpat.save', id: isNew ? null : S2.rpat && S2.rpat.id, dxcc: S2.dx.id, pattern: rpArg.value });
          if (isNew && S2.reg) await op({ op: 'rpat.link', rpat: r.id, region: S2.reg.id });
          S2.rpat = { id: r.id }; await loadDx(S2.dx.id, true); say(`Argument ${rpArg.value.toUpperCase()} enregistré` + (isNew && S2.reg ? ` et relié à ${S2.reg.abbr}.` : '.'));
        }
        S2.isNew = false; setEdit(false);
      }
    } catch (e) { say('Erreur : ' + e.message); }
  }
  // ---------- Sélection DXCC (bouton Recherche des onglets Régions)
  function pickDx() {
    const wid = 'ctrysel';
    if (wins.has(wid)) return makeWin(wid);
    const rows = list.map((d) => Object.assign([d.abbr, d.deleted, d.name || ''], { o: d }));
    let letter = '';
    const g = swGrid([{ label: 'Abrév. DXCC', ro: true, w: 90 }, { label: 'suppr.', ro: true, w: 50 }, { label: 'Nom DXCC', ro: true }], rows.slice(), { sort: 0 });
    const keys = ['Tout', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'];
    const lb = keys.map((k) => el('button', { class: k === 'Tout' ? 'on' : '', onclick: () => { letter = k === 'Tout' ? '' : k; lb.forEach((b) => b.classList.toggle('on', (b.dataset.fr || b.textContent) === k)); g.set(rows.filter((r) => !letter || String(r[0]).startsWith(letter))); } }, k));
    const ok = () => { const r = g.current(); if (r) { closeWin(wid); loadDx(r.o.id); } };
    g.el.addEventListener('dblclick', ok);
    makeWin(wid, 'Sélection DXCC', el('div', { class: 'gwin' }, el('div', { class: 'gpane', style: 'min-height:260px' }, g.el), el('div', { class: 'tabs bottom ctletters' }, ...lb),
      el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: ok }, '✔ OK'))), { w: 680, h: 460, x: 380, y: 140 });
    if (S2.dx) { const r = rows.find((x) => x.o.id === S2.dx.id); if (r) { g.select(r); const tr = g.el.querySelector('tr.cur'); if (tr) g.el.scrollTop = Math.max(0, tr.offsetTop - g.el.clientHeight / 2); } }
  }
  // ---------- fenêtre
  const { win } = makeWin(id, `Maintenance de la table des pays (${st0.file.split('/').pop()})`, el('div', { class: 'ctwin' }, toolbar,
    el('div', { class: 'ctbody' }, ...Object.values(panes)), infoBar, el('div', { class: 'tabs bottom swltabs ctabs' }, ...tabBtns), strHost, el('div', { class: 'ctstatus' }, msg,
      el('span', {}, `${st0.dxcc} DXCC · ${st0.rules} arguments · ${st0.regions} régions`))), { w: 1180, h: 760, x: 40, y: 4 });
  tab('def');
  await Promise.all([reloadList(), reloadPats(), loadStr()]);
  const first = list.find((d) => d.abbr === (S.info && S.info.myDxcc)) || list.find((d) => d.abbr === 'ON') || list[0];
  if (first) await loadDx(first.id);
  say('');
  dxSearch.focus();
}
async function winCty(updateMode) {
  closeWin('cty');
  const q = el('input', { placeholder: 'Pays ou préfixe (ex. Belg, ON, VP8)' });
  const info = el('div', { class: 'msg' });
  const tbody = el('tbody');
  const file = el('input', { type: 'file', accept: '.dat' });
  const upMsg = el('span', { style: 'margin-right:auto;align-self:center' });
  const search = async () => {
    const r = await api('/api/cty?q=' + encodeURIComponent(q.value.trim()));
    info.textContent = r.loaded ? `Table des pays AD1C${r.version ? ' version du ' + fmtDate(r.version.replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3')) : ''} : ${r.total} pays, ${r.prefixes} préfixes, ${r.exact} indicatifs exacts. ${r.list.length < r.total ? r.list.length + ' affichés.' : ''}`
      : 'Table des pays absente : envoyez un fichier cty.dat ci-dessous.';
    tbody.replaceChildren(...r.list.map((e) => el('tr', {}, el('td', {}, e.pfx + (e.waedc ? ' *' : '')), el('td', {}, e.country), el('td', {}, e.cont), el('td', {}, e.cqz), el('td', {}, e.ituz),
      el('td', {}, e.lat.toFixed(2)), el('td', {}, e.lon.toFixed(2)), el('td', {}, (e.utc >= 0 ? '+' : '') + e.utc))));
  };
  q.addEventListener('input', () => { clearTimeout(q.t); q.t = setTimeout(search, 250); });
  const upload = async () => {
    if (!file.files[0]) { upMsg.textContent = 'Choisissez un fichier cty.dat.'; return; }
    try { const r = await api('/api/cty', { method: 'POST', body: file.files[0] }); upMsg.textContent = `Table mise à jour : ${r.entities} pays, ${r.prefixes} préfixes.`; search(); loadInfo(); }
    catch (e) { upMsg.textContent = 'Erreur : ' + e.message; }
  };
  makeWin('cty', 'Table des pays', el('div', { style: 'display:flex;flex-direction:column;height:100%' },
    el('div', { class: 'form' }, el('label', { style: 'grid-column:span 4' }, 'Recherche', q)), info,
    el('div', { class: 'msg', style: 'flex:1;min-height:120px;overflow:auto' }, el('table', { class: 'mini-table' }, el('thead', {}, el('tr', {},
      ['Préfixe', 'Pays', 'Cont.', 'WAZ', 'ITU', 'Lat.', 'Long.', 'UTC'].map((h) => el('th', {}, h)))), tbody)),
    el('div', { class: 'msg' }, el('strong', {}, 'Mise à jour de la table des pays : '), 'téléchargez le dernier cty.dat sur country-files.com avec votre navigateur, puis envoyez-le ici.'),
    el('div', { class: 'wbtns' }, upMsg, file, el('button', { class: 'primary', onclick: upload }, 'Envoie le fichier'), el('button', { onclick: () => closeWin('cty') }, 'Ferme'))),
    { w: 760, h: 620, x: 140, y: 10 });
  await search();
  if (updateMode) file.focus(); else q.focus();
}

// ---------------------------------------------------------------- Options : polices et couleurs
// police propre à une fenêtre (Options › Police de caractère pour la fenêtre active)
// couleurs propres à une fenêtre (🎨 de sa barre de titre) : fond, caractères, et si voulu les cadres et tableaux intérieurs ; gardées par fenêtre
function applyWinColor(w) {
  const c = (prefs.winColors || {})[w.dataset.id], b = w.id === 'carnet' ? w.querySelector('#gridwrap') : w.querySelector('.wbody'); if (!b) return;
  w.classList.toggle('wcol', !!(c && c.bg)); w.classList.toggle('wcolall', !!(c && c.bg && c.all)); w.classList.toggle('wcolfg', !!(c && c.fg));
  if (c && c.bg) b.style.setProperty('--wbg', c.bg); else b.style.removeProperty('--wbg');
  if (c && c.fg) b.style.setProperty('--wfg', c.fg); else b.style.removeProperty('--wfg');
}
function winColorDlg(target) {
  const id = 'wincolor'; if (wins.has(id)) closeWin(id, true);
  const key = target.dataset.id, old = (prefs.winColors || {})[key] || null, cur = { bg: '#ffffff', fg: '#0f172a', all: true, ...(old || {}) };
  const bg = el('input', { type: 'color', value: cur.bg, 'aria-label': 'Couleur de fond' }), fg = el('input', { type: 'color', value: cur.fg, 'aria-label': 'Couleur des caractères' });
  const useBg = el('input', { type: 'checkbox', checked: !old || !!old.bg }), useFg = el('input', { type: 'checkbox', checked: !!(old && old.fg) }), all = el('input', { type: 'checkbox', checked: cur.all !== false });
  const every = el('input', { type: 'checkbox' });
  const val = () => ({ bg: useBg.checked ? bg.value : '', fg: useFg.checked ? fg.value : '', all: all.checked });
  const put = (v, k = key) => { const m = { ...(prefs.winColors || {}) }; if (v && (v.bg || v.fg)) m[k] = v; else delete m[k]; prefs.winColors = m; store.set('prefs', prefs); };
  const live = () => { put(val()); applyWinColor(target); };
  [bg, fg, useBg, useFg, all].forEach((c) => c.addEventListener('input', live)); bg.addEventListener('input', () => { useBg.checked = true; live(); }); fg.addEventListener('input', () => { useFg.checked = true; live(); });
  const ok = () => { if (every.checked) { const v = val(); for (const w of wins.values()) if (w.dataset.id !== id) { put(v, w.dataset.id); applyWinColor(w); } prefs.winColorsDefault = v; store.set('prefs', prefs); } closeWin(id); };
  const cancel = () => { put(old); applyWinColor(target); closeWin(id); };
  const reset = () => { put(null); applyWinColor(target); closeWin(id); };
  const title = target.id === 'carnet' ? TR_('Carnet de trafic') : target.querySelector('.wtitle strong') ? target.querySelector('.wtitle strong').textContent : key;
  makeWin(id, TR_('Couleurs de la fenêtre') + ' : ' + title, el('div', { class: 'qsw', style: 'gap:10px;padding:8px 4px' },
    el('div', { class: 'olr' }, el('label', { class: 'chk' }, useBg, el('b', {}, ' ' + TR_('Couleur de fond :'))), bg),
    el('div', { class: 'olr' }, el('label', { class: 'chk' }, useFg, el('b', {}, ' ' + TR_('Couleur des caractères :'))), fg),
    el('label', { class: 'chk' }, all, ' ' + TR_(target.id === 'carnet' ? 'Aussi les barres d’outils et le cadre du carnet' : 'Aussi les cadres, bandeaux et tableaux à l’intérieur de la fenêtre')),
    el('label', { class: 'chk' }, every, ' ' + TR_('Appliquer à toutes les fenêtres ouvertes')),
    el('p', { class: 'hint' }, TR_('L’aperçu est immédiat. La police et la taille des caractères : Options › Police de caractère pour la fenêtre active.')),
    el('div', { class: 'wbtns' }, el('button', { onclick: reset }, '↺ ' + TR_('Couleurs d’origine')), el('span', { style: 'flex:1' }), el('button', { onclick: cancel }, '✖ ' + TR_('Annuler')), el('button', { class: 'ok', onclick: ok }, '✔ OK'))),
    { w: 470, x: Math.max(20, target.offsetLeft + 40), y: Math.max(60, target.offsetTop + 40) });
}
function applyWinFont(w) {
  const f = (prefs.winFonts || {})[w.dataset.id], b = w.querySelector('.wbody'); if (!b) return;
  if (!f) { b.style.fontFamily = b.style.fontSize = b.style.fontWeight = b.style.fontStyle = b.style.color = b.style.textDecoration = ''; return; }
  b.style.fontFamily = f.family; b.style.fontSize = Math.round(f.size * 4 / 3) + 'px'; b.style.fontWeight = f.bold ? 800 : 400; b.style.fontStyle = f.italic ? 'italic' : 'normal'; b.style.color = f.color || '';
  b.style.textDecoration = [f.under && 'underline', f.strike && 'line-through'].filter(Boolean).join(' ') || 'none';
}
// boîte « Police » comme Windows : Police, Style, Taille, Effets (Barré, Souligné, Couleur), Aperçu, Script
const FONT_LIST = ['Arial', 'Arial Rounded MT Bold', 'Bahnschrift', 'Calibri', 'Cambria', 'Candara', 'Comic Sans MS', 'Consolas', 'Constantia', 'Corbel', 'Courier New', 'Georgia', 'Inter', 'Lucida Console',
  'Lucida Sans Unicode', 'Microsoft Sans Serif', 'Palatino Linotype', 'Segoe UI', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana'];
async function winFontDlg(scope) {
  const id = 'fontdlg'; if (wins.has(id)) closeWin(id, true);
  const target = scope === 'active' ? $('.win.front:not([data-id="fontdlg"])') || [...wins.values()].filter((w) => w.dataset.id !== id).pop() : null;
  if (scope === 'active' && !target) return alertWin('Aucune fenêtre active : cliquez d’abord dans la fenêtre dont vous voulez changer la police.');
  const famOf = (s) => String(s || '').split(',')[0].replace(/["']/g, '').trim();
  const cur = scope === 'active' ? (prefs.winFonts || {})[target.dataset.id] || { family: famOf(prefs.font), size: Math.round(prefs.fontSize * 3 / 4), bold: (prefs.fontWeight || 600) >= 600, italic: !!prefs.fontItalic, color: prefs.fontColor || '#111827' }
    : { family: famOf(prefs.font), size: Math.round(prefs.fontSize * 3 / 4), bold: (prefs.fontWeight || 600) >= 600, italic: !!prefs.fontItalic, under: !!prefs.fontUnder, strike: !!prefs.fontStrike, color: prefs.fontColor || '#111827' };
  let fonts = [...new Set([...FONT_LIST, cur.family])].sort((x, y) => x.localeCompare(y));
  const STY = [['Normal', 0, 0], ['Italique', 0, 1], ['Gras', 1, 0], ['Italique gras', 1, 1]], SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 36, 48, 72];
  const fIn = el('input', { value: cur.family, 'aria-label': 'Police' }), sIn = el('input', { value: (STY.find((s) => s[1] === +!!cur.bold && s[2] === +!!cur.italic) || STY[0])[0], 'aria-label': 'Style', readOnly: true }), zIn = el('input', { value: cur.size, 'aria-label': 'Taille', type: 'number', min: 6, max: 72 });
  const fL = el('div', { class: 'fdl', role: 'listbox', 'aria-label': 'Polices' }), sL = el('div', { class: 'fdl', role: 'listbox', 'aria-label': 'Styles' }), zL = el('div', { class: 'fdl', role: 'listbox', 'aria-label': 'Tailles' });
  const strike = el('input', { type: 'checkbox', checked: !!cur.strike }), under = el('input', { type: 'checkbox', checked: !!cur.under }), col = el('input', { type: 'color', value: cur.color || '#111827', 'aria-label': 'Couleur' });
  const prev = el('div', { class: 'fdprev' }, 'AaBbYyZz'), script = el('select', { 'aria-label': 'Script' }, ...['Occidental', 'Grec', 'Turc', 'Baltique', 'Europe centrale', 'Cyrillique'].map((t) => el('option', {}, t)));
  const st = () => STY.find((s) => s[0] === sIn.value) || STY[0];
  const upd = () => { const s = st(); Object.assign(prev.style, { fontFamily: `"${fIn.value}", sans-serif`, fontSize: Math.round((+zIn.value || 10) * 4 / 3) + 'px', fontWeight: s[1] ? 800 : 400, fontStyle: s[2] ? 'italic' : 'normal', color: col.value,
    textDecoration: [under.checked && 'underline', strike.checked && 'line-through'].filter(Boolean).join(' ') || 'none' }); draw(); };
  const item = (t, on, fn, style) => el('div', { class: 'fdi' + (on ? ' on' : ''), role: 'option', tabindex: 0, style: style || '', onclick: fn }, t);
  function draw() {
    fL.replaceChildren(...fonts.map((f) => item(f, f === fIn.value, () => { fIn.value = f; upd(); }, `font-family:"${f}",sans-serif`)));
    sL.replaceChildren(...STY.map(([t, b, i]) => item(t, t === sIn.value, () => { sIn.value = t; upd(); }, `font-weight:${b ? 800 : 400};font-style:${i ? 'italic' : 'normal'}`)));
    zL.replaceChildren(...SIZES.map((n) => item(String(n), n === +zIn.value, () => { zIn.value = n; upd(); })));
    const on = fL.querySelector('.on'); if (on) on.scrollIntoView({ block: 'nearest' });
  }
  [fIn, zIn, strike, under, col].forEach((e) => e.addEventListener('input', upd));
  const more = el('button', { title: 'Lire la liste des polices installées sur ce PC (Chrome / Edge demandent l’autorisation)', onclick: async () => {
    if (!window.queryLocalFonts) return alertWin('Ce navigateur ne donne pas la liste des polices du PC : tapez le nom de la police.');
    try { const l = await window.queryLocalFonts(); fonts = [...new Set([...fonts, ...l.map((f) => f.family)])].sort((x, y) => x.localeCompare(y)); draw(); } catch (e) { alertWin(e.message); } } }, '⟳ Polices du PC');
  const ok = () => { const s = st(), size = Math.max(6, Math.min(72, +zIn.value || 10));
    if (scope === 'active') { prefs.winFonts = { ...(prefs.winFonts || {}), [target.dataset.id]: { family: `"${fIn.value}", sans-serif`, size, bold: !!s[1], italic: !!s[2], under: under.checked, strike: strike.checked, color: col.value } }; store.set('prefs', prefs); applyWinFont(target); }
    else { Object.assign(prefs, { font: `"${fIn.value}", "Segoe UI", sans-serif`, fontSize: Math.round(size * 4 / 3), fontWeight: s[1] ? 700 : 400, fontItalic: !!s[2], fontUnder: under.checked, fontStrike: strike.checked, fontColor: col.value }); store.set('prefs', prefs); applyPrefs(); }
    closeWin(id); };
  const reset = () => { if (scope === 'active') { const m = { ...(prefs.winFonts || {}) }; delete m[target.dataset.id]; prefs.winFonts = m; store.set('prefs', prefs); applyWinFont(target); }
    else { for (const k of ['font', 'fontSize']) prefs[k] = PREFS_DEFAULT[k]; for (const k of ['fontWeight', 'fontItalic', 'fontUnder', 'fontStrike', 'fontColor']) delete prefs[k]; store.set('prefs', prefs); applyPrefs(); } closeWin(id); };
  const col3 = (t, i, l) => el('div', { class: 'fdcol' }, el('span', {}, t), i, l);
  makeWin(id, scope === 'active' ? 'Police — ' + (target.getAttribute('aria-label') || target.dataset.id) : 'Police', el('div', { class: 'fdwin' },
    el('div', { class: 'fdtop' }, col3('Police :', fIn, fL), col3('Style :', sIn, sL), col3('Taille :', zIn, zL),
      el('div', { class: 'fdbtn' }, el('button', { class: 'ok', onclick: ok }, 'OK'), el('button', { onclick: () => closeWin(id) }, 'Annuler'), el('button', { onclick: reset, title: 'Revenir à la police d’origine' }, 'Par défaut'), more)),
    el('div', { class: 'fdbot' }, el('fieldset', { class: 'srfs' }, el('legend', {}, 'Effets'), el('label', { class: 'chk' }, strike, ' Barré'), el('label', { class: 'chk' }, under, ' Souligné'), el('label', { class: 'agl' }, el('span', {}, 'Couleur :'), col)),
      el('div', { class: 'fdcol' }, el('fieldset', { class: 'srfs' }, el('legend', {}, 'Aperçu'), prev), el('span', {}, 'Script :'), script))), { w: 560, x: 300, y: 60 });
  upd();
}
// Options › Couleur de fond d'écran
// Boîte « Couleurs » comme celle de Windows : 48 couleurs de base, 16 couleurs personnalisées (gardées), « Définir les couleurs personnalisées >> »
const WIN_COLORS = ['#ff8080', '#ffff80', '#80ff80', '#00ff80', '#80ffff', '#0080ff', '#ff80c0', '#ff80ff', '#ff0000', '#ffff00', '#80ff00', '#00ff40', '#00ffff', '#0080c0', '#8080c0', '#ff00ff',
  '#804040', '#ff8040', '#00ff00', '#008080', '#004080', '#8080ff', '#800040', '#ff0080', '#800000', '#ff8000', '#008000', '#008040', '#0000ff', '#0000a0', '#800080', '#8000ff',
  '#400000', '#804000', '#004000', '#004040', '#000080', '#000040', '#400040', '#400080', '#000000', '#808000', '#808040', '#808080', '#408080', '#c0c0c0', '#400040', '#ffffff'];
function colorDlg(value, onOk, onLive) {
  const id = 'colordlg'; if (wins.has(id)) closeWin(id, true);
  let cur = String(value || '#000000').toLowerCase(), slot = 0; const cust = store.get('custColors', Array(16).fill('#000000'));
  const sw = (c, i, isCust) => el('button', { class: 'cdsw' + (c === cur ? ' on' : ''), style: `background:${c}`, title: c, 'aria-label': c, onclick: () => { cur = c; if (isCust) slot = i; pick.value = c; draw(); if (onLive) onLive(c); } });
  const base = el('div', { class: 'cdg' }), cg = el('div', { class: 'cdg' }), pick = el('input', { type: 'color', value: cur, 'aria-label': 'Couleur personnalisée' }), more = el('div', { class: 'cdmore', hidden: true });
  const prev = el('span', { class: 'cdprev' });
  const draw = () => { base.replaceChildren(...WIN_COLORS.map((c, i) => sw(c, i))); cg.replaceChildren(...cust.map((c, i) => sw(c, i, true))); prev.style.background = cur; };
  pick.addEventListener('input', () => { cur = pick.value; draw(); if (onLive) onLive(cur); });
  more.append(el('div', { class: 'olr' }, el('b', {}, 'Couleur :'), pick, prev), el('button', { onclick: () => { cust[slot] = cur; slot = (slot + 1) % 16; store.set('custColors', cust); draw(); } }, 'Ajouter aux couleurs personnalisées'));
  draw();
  makeWin(id, 'Couleurs', el('div', { class: 'cdw' }, el('div', { class: 'cdl' }, 'Couleurs de base :'), base, el('div', { class: 'cdl' }, 'Couleurs personnalisées :'), cg,
    el('button', { onclick: (ev) => { more.hidden = !more.hidden; ev.target.disabled = true; } }, 'Définir les couleurs personnalisées >>'), more,
    el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: () => { closeWin(id); onOk(cur); } }, 'OK'), el('button', { onclick: () => { closeWin(id); if (onLive) onLive(value); } }, 'Annuler'))), { w: 260, x: 420, y: 80 });
}
// Options › Couleurs Windows : couleur de la barre de titre de la fenêtre active (texte blanc ou noir selon la couleur)
function contrastOn(h) { const n = parseInt(String(h).slice(1), 16); return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 > 150 ? '#111827' : '#ffffff'; }
function winWinColor() { const old = prefs.winTitle || '#1d4ed8'; colorDlg(old, (c) => setPref('winTitle', c), (c) => setPref('winTitle', c)); }
// Options › Couleur de fond d'écran : boîte « Couleurs » (aperçu direct, Annuler remet l'ancienne)
function winDeskBg() { colorDlg(prefs.deskBg, (c) => setPref('deskBg', c), (c) => setPref('deskBg', c)); }
function winFonts() {
  const fonts = [['Inter, "Segoe UI", system-ui, sans-serif', 'Segoe UI / Inter (par défaut)'], ['Arial, Helvetica, sans-serif', 'Arial'], ['Tahoma, Verdana, sans-serif', 'Tahoma'],
    ['Verdana, sans-serif', 'Verdana'], ['Consolas, "Courier New", monospace', 'Consolas'], ['"Courier New", monospace', 'Courier New']];
  const font = el('select', {}, fonts.map(([v, l]) => el('option', { value: v, selected: prefs.font === v }, l)));
  const size = el('select', {}, [11, 12, 13, 14, 15, 16, 18].map((n) => el('option', { value: n, selected: prefs.fontSize === n }, n + ' px')));
  const bg = el('input', { type: 'color', value: prefs.deskBg });
  const apply = () => { setPref('font', font.value); setPref('fontSize', +size.value); setPref('deskBg', bg.value); };
  [font, size, bg].forEach((c) => c.addEventListener('input', apply));
  makeWin('fonts', 'Polices de caractères et couleur de fond', el('div', {}, el('div', { class: 'form' },
    el('label', { class: 's2' }, 'Police de toutes les fenêtres', font), el('label', {}, 'Taille', size), el('label', {}, 'Couleur de fond d’écran', bg)),
    el('div', { class: 'wbtns' }, el('button', { onclick: () => { font.value = PREFS_DEFAULT.font; size.value = PREFS_DEFAULT.fontSize; bg.value = PREFS_DEFAULT.deskBg; apply(); } }, 'Par défaut'),
      el('button', { class: 'primary', onclick: () => closeWin('fonts') }, 'OK'))), { w: 560, x: 220, y: 60 });
}

// ---------------------------------------------------------------- Affiche : indicateur de direction
function compassSvg(az, azLp) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg'); svg.setAttribute('viewBox', '-110 -110 220 220'); svg.setAttribute('width', '230'); svg.setAttribute('height', '230');
  svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', az == null ? 'Aucun azimut' : `Azimut ${az} degrés`);
  const add = (tag, a) => { const e = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); svg.append(e); return e; };
  add('circle', { r: 100, fill: '#0f172a' }); add('circle', { r: 92, fill: 'none', stroke: '#475569', 'stroke-width': 1 });
  for (let d = 0; d < 360; d += 10) { const r1 = d % 30 ? 86 : 80, a = (d - 90) * Math.PI / 180; add('line', { x1: Math.cos(a) * r1, y1: Math.sin(a) * r1, x2: Math.cos(a) * 92, y2: Math.sin(a) * 92, stroke: '#94a3b8', 'stroke-width': d % 30 ? 1 : 2 }); }
  for (const [t, d] of [['N', 0], ['E', 90], ['S', 180], ['O', 270]]) { const a = (d - 90) * Math.PI / 180; const tx = add('text', { x: Math.cos(a) * 66, y: Math.sin(a) * 66 + 6, fill: '#fde047', 'font-size': 18, 'font-weight': 700, 'text-anchor': 'middle' }); tx.textContent = t; }
  const needle = (deg, color, w) => { const a = (deg - 90) * Math.PI / 180; add('line', { x1: 0, y1: 0, x2: Math.cos(a) * 84, y2: Math.sin(a) * 84, stroke: color, 'stroke-width': w, 'stroke-linecap': 'round' }); };
  if (az != null) { needle(azLp, '#64748b', 3); needle(az, '#f97316', 5); }
  add('circle', { r: 6, fill: '#e2e8f0' });
  return svg;
}
function updateCompass() {
  const w = wins.get('compass'); if (!w) return;
  const g = S.lastGeo, box = w.querySelector('.compass');
  box.replaceChildren(compassSvg(g ? g.az : null, g ? g.azLp : null),
    el('div', { class: 'cinfo' }, g ? [el('div', { class: 'ccall' }, g.call), el('div', {}, g.country || ''), el('div', {}, `Azimut ${g.az}° · L.P ${g.azLp}°`), el('div', {}, `${g.km} km · L.P ${g.kmLp} km`)]
      : 'Tapez un indicatif dans Ajout de QSOs ou ouvrez un QSO.'));
}
function winCompass() {
  makeWin('compass', 'Indicateur de direction (Azimut)', el('div', { class: 'compass' }), { w: 300, x: 20, y: 20 });
  updateCompass();
}
const winImport = () => winFileImport('ADIF');
async function winStats() {
  const body = el('div', { class: 'msg' }, 'Calcul…');
  makeWin('stats', 'Statistiques', body, { w: 620, h: 520, x: 160, y: 40 });
  try {
    const s = await api('/api/stats');
    const tbl = (title, rows, key) => el('div', { style: 'margin-bottom:12px' }, el('div', { style: 'font-weight:700;margin-bottom:4px' }, title),
      el('table', { class: 'mini-table' }, el('tr', {}, el('th', {}, key === 'band' ? 'Bande' : 'Mode'), el('th', {}, 'QSO'), el('th', {}, 'Pays DXCC')),
        rows.map((r) => el('tr', {}, el('td', {}, r[key] || '—'), el('td', {}, r.n.toLocaleString('fr-BE')), el('td', {}, r.dxcc)))));
    body.replaceChildren(el('div', { style: 'margin-bottom:10px' }, `Pays DXCC contactés : ${s.dxcc} · confirmés LoTW : ${s.dxccLotw}`),
      el('div', { style: 'display:flex;gap:16px;flex-wrap:wrap' }, el('div', { style: 'flex:1 1 240px' }, tbl('Par bande', s.byBand, 'band')), el('div', { style: 'flex:1 1 240px' }, tbl('Par mode', s.byMode, 'mode'))));
  } catch (e) { body.textContent = 'Erreur : ' + e.message; }
}

// ---------------------------------------------------------------- Aide
// Aide › Information… : « A propos » comme Swisslog (onglets Version, Enregistrement, Crédits)
function winAbout() {
  const id = 'about'; if (wins.has(id)) return makeWin(id);
  const I = S.info || {}, reg = store.get('regCall', '') || I.defaultCall || I.myCall || 'ON6DP', row = (l, v) => el('div', { class: 'abr' }, el('span', {}, l), el('b', {}, v));
  const link = el('a', { href: 'https://swisslogforwindows.com', target: '_blank', rel: 'noopener', class: 'ablink' }, 'www.swisslogforwindows.com');
  const P = [
    ['Version', el('div', { class: 'abp' }, el('div', { class: 'abl' }, row('Version :', I.version || ''), row('Date :', fmtDate(I.versionDate || '')), row('Enregistrement', reg)),
      el('div', { class: 'abimg' }, el('img', { src: 'splash.png', alt: '' }), link))],
    ['Enregistrement', (() => { const c = el('input', { class: 'abcall up', value: reg, 'aria-label': 'Indicatif' });
      return el('div', { class: 'abp', style: 'flex-direction:column;justify-content:center;gap:24px' }, el('div', { class: 'olr' }, el('span', { style: 'min-width:100px' }, 'Indicatif :'), c),
        el('button', { class: 'abreg', onclick: () => { const v = c.value.trim().toUpperCase(); if (!v) return; store.set('regCall', v); $('#tb-title').textContent = `SWISSLOG Web ${I.version} ${TR_('licence à')} : ${v}`; alertWin(`Enregistrement : ${v}`); } }, 'Ajoute l’enregistrement')); })()],
    ['Crédits', el('div', { class: 'abp abc' }, el('div', { class: 'abcr' },
      el('h4', {}, 'Auteur original :'), el('div', {}, 'Walter Baur, HB9BJS'), el('h4', {}, 'Développeur actuel :'), el('div', {}, 'Jordi Quintero, EA3GCV'),
      el('h4', {}, 'Traducteurs :'), el('div', { class: 'abtr' }, el('i', {}, 'Français :'), el('span', {}, 'Guy Falcoz, F6DKQ'), el('i', {}, 'Allemand :'), el('span', {}, 'Kuno Zierholz, DF1SD'), el('i', {}, ''), el('span', {}, 'Michael (Mike) Ahlgrimm, DJ9BX'), el('i', {}, 'Italien :'), el('span', {}, 'Gabriele Riva, IU2RON')),
      el('h4', {}, 'Gestionnaire de la table des pays :'), el('div', {}, 'Erik Carling, EI4KF'),
      el('h4', {}, 'Log web :'), el('div', {}, 'ON6DP — cty.dat de Jim Reisert AD1C, carte du monde D3.js et Natural Earth')))],
  ];
  const box = el('div', { class: 'abbox' }, P[0][1]);
  const tabs = P.map(([t], i) => el('button', { class: 'tab' + (i ? '' : ' on'), onclick: () => { tabs.forEach((b, j) => b.classList.toggle('on', i === j)); box.replaceChildren(P[i][1]); } }, t));
  makeWin(id, 'A propos de SWISSLOG Web', el('div', { class: 'abw' }, el('div', { class: 'abh' }, el('div', { class: 'abt' }, 'SWISSLOG Web'),
      el('div', {}, 'D’après SWISSLOG pour Windows — © 1987-2026 Walter Baur, HB9BJS'), el('div', {}, 'Développeur actuel de Swisslog : Jordi Quintero, EA3GCV')),
    el('div', { class: 'tabs' }, ...tabs), box,
    el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: () => closeWin(id) }, '✔ OK'), el('button', { onclick: () => closeWin(id) }, '✖ Annuler'), el('button', { onclick: () => { closeWin(id); winHelp(); } }, '❓ Aide'))),
    { w: 580, x: 260, y: 50 });
}
// ---------------------------------------------------------------- Fichier › Importe / Exporte Statistiques
// lecture d'un fichier de références (texte, CSV, Excel, dBase) -> { sheets: [{ name, rows }] }
async function readInfoFile(f) {
  const buf = await f.arrayBuffer(), ext = f.name.toLowerCase().split('.').pop();
  if (ext === 'xls' || ext === 'xlsx') return { sheets: (await Sheets.readWorkbook(buf)).filter((s) => s.rows.some((r) => r.some((c) => String(c).trim()))) };
  if (ext === 'dbf') { const d = parseDbf(buf); return { sheets: [{ name: f.name, rows: [d.header, ...d.rows] }] }; }
  let text = decodeText(buf).replace(/^﻿/, '').replace(/<\/?pre>/gi, '');
  const p = parseCsv(text.split(/\r?\n/).find((l) => l.trim() && !/^\s*#/.test(l)) ? text : text);
  // le séparateur se déduit d'une vraie ligne de données (pas d'un commentaire)
  const sample = text.split(/\r?\n/).filter((l) => l.trim() && !/^\s*#/.test(l)).slice(0, 20).join('\n');
  const delim = parseCsv(sample).delim;
  return { sheets: [{ name: f.name, rows: parseCsv(text, delim || p.delim).rows }] };
}
const cellTxt = (v) => { const s = String(v ?? '').replace(/<[^>]+>/g, '').trim(); return s === '\\N' ? '' : s; };
const filled = (r) => r.filter((c) => cellTxt(c) !== '').length;
// première ligne de données et ligne d'entêtes probables (titres, commentaires et lignes vides au début des listes)
function guessLayout(rows) {
  const cnt = new Map(); for (const r of rows.slice(0, 3000)) { const n = filled(r); if (n) cnt.set(n, (cnt.get(n) || 0) + 1); }
  const W = [...cnt.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] || 1;
  const ok = (r) => filled(r) >= Math.max(1, W - 1) && !/^\s*#/.test(cellTxt(r[0]));
  let start = rows.findIndex((r, i) => ok(r) && rows.slice(i, i + 5).filter(ok).length >= Math.min(5, rows.length - i));
  if (start < 0) start = 0;
  let header = -1;
  const noDigit = (r) => filled(r) > 0 && r.every((c) => !/\d/.test(cellTxt(c)));
  if (noDigit(rows[start] || []) && rows[start + 1] && !noDigit(rows[start + 1])) { header = start; start++; }
  else if (start > 0 && noDigit(rows[start - 1]) && filled(rows[start - 1]) >= Math.max(1, W - 1)) header = start - 1;
  return { start, header };
}
function headerNames(rows, header, width) {
  const h = header >= 0 ? rows[header] : [];
  return Array.from({ length: width }, (_, i) => cellTxt(h[i]).replace(/^#\s*/, '') || `Colonne ${i + 1}`);
}
const normCol = (s) => String(s).toUpperCase().replace(/[^A-Z0-9]/g, '');
function winStatImport() {
  const id = 'statimp';
  if (wins.has(id)) return makeWin(id);
  let info = null, desc = null, ins = null, data = null;
  const insFile = el('input', { type: 'file', accept: '.ins,.INS,.txt', 'aria-label': 'Fichier de définition (.INS)' });
  const insBox = el('div', { class: 'statbox insbox hint' }, 'Définition de statistique (.INS) : facultatif. Pour une simple mise à jour de la liste, indiquez la statistique et la table d’information à droite.');
  const stat = el('input', { class: 'up', list: 'statlist', 'aria-label': 'Statistique', autocomplete: 'off' });
  const statList = el('datalist', { id: 'statlist' });
  const statHint = el('div', { class: 'hint' });
  const dataFile = el('input', { type: 'file', accept: '.txt,.csv,.tsv,.xls,.xlsx,.dbf,.TXT,.CSV,.XLS,.XLSX,.DBF', hidden: true, 'aria-label': 'Table d’information' });
  const dataName = el('input', { readonly: true, 'aria-label': 'Fichier de la table d’information', placeholder: '(aucun fichier)' });
  const sheet = el('select', { 'aria-label': 'Feuille' });
  const sheetRow = el('label', { hidden: true }, 'Feuille', sheet);
  const start = el('input', { type: 'number', min: 1, value: 1, style: 'width:90px', 'aria-label': 'Première ligne de données' });
  const header = el('input', { type: 'number', min: 0, value: 0, style: 'width:90px', 'aria-label': 'Ligne des entêtes (0 : aucune)' });
  const mRep = el('input', { type: 'radio', name: 'statmode', value: 'replace', checked: true });
  const mAdd = el('input', { type: 'radio', name: 'statmode', value: 'add' });
  const mapBox = el('div', { class: 'statmap' });
  const bar = el('div', { class: 'pbar', hidden: true }, el('div', { class: 'pfill' }));
  const out = el('div', { class: 'msg', 'aria-live': 'polite' });
  const base = el('div', { class: 'hint' });
  let sels = [];
  const curRows = () => (data ? data.sheets[+sheet.value || 0].rows : []);
  const width = () => Math.max(0, ...curRows().slice(0, 2000).map((r) => r.length));
  function targets() {
    if (desc && desc.exists) return desc.columns;
    const D = (ins && ins.def) || (desc && desc.def) || {};
    const fromDef = [D.DESCKEY, D.DESCCALL, D.DESCFIELD].filter(Boolean).filter((c, i, a) => a.indexOf(c) === i);
    if (fromDef.length) return fromDef;
    const h = headerNames(curRows(), +header.value - 1, width()).map((x, i) => (x.startsWith('Colonne ') ? 'COL' + (i + 1) : x.replace(/[^A-Za-z0-9_]/g, '_')));
    return h.length ? h : ['REFERENCE', 'DESCRIPTION'];
  }
  const tableName = () => (desc && desc.table) || (ins && ins.def && ins.def.DESCTABLE) || 'INF_' + stat.value.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
  async function refreshInfo() {
    info = await api('/api/statdb');
    statList.replaceChildren(...info.stats.map((s) => el('option', { value: s.name }, `${s.type === 'P' ? 'Privée' : 'Standard'} — ${s.description || s.desctable || ''}`)));
    base.replaceChildren(el('strong', {}, 'Base des statistiques : '), info.std + info.priv ? `${info.std} standard, ${info.priv} privées. ` : 'vide (chargez Swlstat.mdb de Swisslog). ', srcBtn);
  }
  let descP = Promise.resolve();
  const refreshDesc = () => (descP = loadDesc());
  async function loadDesc() {
    const n = stat.value.trim(); let d = null;
    if (n) try { d = await api('/api/statdb/def?name=' + encodeURIComponent(n)); } catch (_) {}
    if (n !== stat.value.trim()) return; // la saisie a changé entre-temps
    desc = d;
    const t = tableName();
    statHint.textContent = !n ? '' : desc && desc.found ? `Statistique ${desc.type === 'P' ? 'privée' : 'standard'}${desc.def.DESCRIPTION ? ' « ' + desc.def.DESCRIPTION + ' »' : ''} — table ${t} : ${desc.exists ? desc.rows.toLocaleString('fr-BE') + ' lignes, colonnes ' + desc.columns.join(', ') : 'pas encore créée'}.`
      : `Statistique inconnue de la base : ${ins ? 'elle sera créée depuis le fichier .INS' : 'la table ' + t + ' sera créée (statistique à définir ensuite)'}.`;
    buildMap();
  }
  function buildMap() {
    sels = [];
    if (!data) { mapBox.replaceChildren(); return; }
    const rows = curRows(), W = width(), T = targets(), hn = headerNames(rows, +header.value - 1, W);
    const saved = store.get('statmap', {})[normCol(stat.value)] || null;
    // correspondance proposée : celle retenue la dernière fois, sinon par nom de colonne, puis la colonne des indicatifs, puis dans l'ordre
    const auto = new Array(W).fill('');
    if (saved && saved.width === W) saved.map.forEach((t, i) => { if (T.includes(t)) auto[i] = t; });
    else {
      const free = new Set(T), take = (i, t) => { auto[i] = t; free.delete(t); };
      for (let i = 0; i < W; i++) { const t = T.find((x) => free.has(x) && normCol(x) && (normCol(x) === normCol(hn[i]) || (normCol(hn[i]).length > 2 && normCol(x).startsWith(normCol(hn[i]))) || (normCol(x).length > 2 && normCol(hn[i]).startsWith(normCol(x))))); if (t) take(i, t); }
      const SYN = { CALL: ['RUFZ', 'CALLSIGN', 'INDICATIF', 'INDICATIVO', 'NOMINATIVO'], NAME: ['VORNAME', 'NOM', 'NOMBRE', 'NOME', 'DESCRIPTION'] };
      for (const [t, l] of Object.entries(SYN)) { const tt = T.find((x) => free.has(x) && normCol(x) === t); if (!tt) continue; const i = hn.findIndex((h, k) => !auto[k] && l.includes(normCol(h))); if (i >= 0) take(i, tt); }
      const tc = T.find((x) => free.has(x) && /^(CALL|CALLSIGN|INDICATIF)$/i.test(x));
      if (tc) { // colonne dont les valeurs ressemblent le plus à des indicatifs
        const s0 = Math.max(0, +start.value - 1), smp = rows.slice(s0, s0 + 200);
        const score = (i) => smp.filter((r) => /^(?=.*\d)(?=.*[A-Z])[A-Z0-9]{1,4}\d[A-Z0-9]*[A-Z](\/[A-Z0-9]+)?$/i.test(cellTxt(r[i]))).length;
        let best = -1, bs = smp.length * 0.5; for (let i = 0; i < W; i++) if (!auto[i] && score(i) > bs) { bs = score(i); best = i; }
        if (best >= 0) take(best, tc);
      }
      for (let i = 0; i < W && free.size; i++) if (!auto[i] && cellTxt((rows[Math.max(0, +start.value - 1)] || [])[i]) !== '') take(i, [...free][0]);
    }
    const head = el('tr', {}, el('th', {}, 'Ligne'), ...Array.from({ length: W }, (_, i) => {
      const g = auto[i];
      const s = el('select', { 'aria-label': `Colonne ${i + 1} du fichier`, onchange: preview }, el('option', { value: '' }, '(ignorer)'), ...T.map((t) => el('option', { value: t, selected: t === g }, t)));
      sels.push(s);
      return el('th', {}, el('div', { class: 'hint small' }, hn[i]), s);
    }));
    const body = el('tbody'), count = el('div', { class: 'lbl' });
    function preview() {
      const s0 = Math.max(0, +start.value - 1);
      body.replaceChildren(...rows.slice(s0, s0 + 8).map((r, k) => el('tr', {}, el('td', { class: 'hint' }, s0 + k + 1), ...Array.from({ length: W }, (_, i) => el('td', { class: sels[i].value ? '' : 'off' }, cellTxt(r[i]))))));
      const n = rows.length - s0;
      count.textContent = `${n.toLocaleString('fr-BE')} lignes à importer dans ${tableName()}` + (data.sheets.length > 1 ? ` (feuille « ${data.sheets[+sheet.value].name} »)` : '') + '.';
    }
    mapBox.replaceChildren(el('div', { class: 'sect' }, 'Correspondance des colonnes  (fichier → table d’information)'),
      el('div', { class: 'sectbox' }, el('div', { class: 'mapscroll' }, el('table', { class: 'mini-table statprev' }, el('thead', {}, head), body)),
        count, el('div', { class: 'hint' }, 'Choisissez au-dessus de chaque colonne du fichier la colonne de la table qui la reçoit. La correspondance est retenue pour la prochaine mise à jour de cette statistique.')));
    preview();
  }
  insFile.addEventListener('change', async () => {
    const f = insFile.files[0]; ins = null; if (!f) return;
    const txt = decodeText(await f.arrayBuffer());
    const p = (() => { // même format que l'exportation : lignes CLÉ=valeur
      const def = {}; let type = 'P';
      for (const l of txt.split(/\r?\n/)) { const m = l.match(/^\s*([A-Za-z_]+)\s*=(.*)$/); if (!m) continue; const k = m[1].toUpperCase(), v = m[2].replace(/\\(\\|n)/g, (_, c) => (c === 'n' ? '\n' : '\\')); if (k === 'TYPE') type = /^s/i.test(v) ? 'S' : 'P'; else def[k] = v; }
      return { type, def };
    })();
    if (!p.def.NAME) { insBox.textContent = `${f.name} : aucune définition de statistique reconnue (ligne NAME=… absente).`; return; }
    ins = p; stat.value = p.def.NAME;
    insBox.replaceChildren(el('div', {}, el('strong', {}, f.name)), el('div', {}, `Statistique ${p.def.NAME} (${p.type === 'S' ? 'standard' : 'privée'})`),
      el('div', {}, `Champ ${p.def.FIELD || '—'} · table ${p.def.DESCTABLE || '—'}`), el('div', {}, p.def.DESCRIPTION || ''));
    await refreshDesc();
  });
  stat.addEventListener('change', refreshDesc);
  dataFile.addEventListener('change', async () => {
    const f = dataFile.files[0]; data = null; if (!f) return;
    dataName.value = f.name; out.textContent = `Lecture de ${f.name}…`;
    try { data = await readInfoFile(f); } catch (e) { out.textContent = 'Erreur : ' + e.message; return; }
    if (!data.sheets.length) { out.textContent = 'Fichier vide.'; data = null; return; }
    sheet.replaceChildren(...data.sheets.map((s, i) => el('option', { value: i }, `${s.name} (${s.rows.length} lignes)`)));
    sheetRow.hidden = data.sheets.length < 2;
    out.textContent = '';
    if (!stat.value.trim() && info) { // statistique devinée d'après le nom du fichier (ex. 30MDGmembers.csv -> 30MDG)
      const fn = normCol(f.name.replace(/\.[^.]+$/, ''));
      const m = info.stats.filter((s) => fn.startsWith(normCol(s.name))).sort((a, b) => normCol(b.name).length - normCol(a.name).length)[0];
      stat.value = m ? m.name : f.name.replace(/\.[^.]+$/, '').replace(/members?$/i, '').toUpperCase();
    }
    applyLayout(); await refreshDesc();
  });
  function applyLayout() { let saved = store.get('statmap', {})[normCol(stat.value)]; if (saved && saved.file !== (dataFile.files[0] || {}).name) saved = null; const g = guessLayout(curRows()); start.value = (saved && saved.start) || g.start + 1; header.value = saved && saved.header !== undefined ? saved.header : g.header + 1; }
  sheet.addEventListener('change', () => { applyLayout(); buildMap(); });
  start.addEventListener('change', buildMap); header.addEventListener('change', buildMap);
  const srcFile = el('input', { type: 'file', accept: '.mdb,.MDB,.sqlite,.db', hidden: true });
  const srcBtn = el('button', { class: 'small', onclick: () => srcFile.click() }, 'Charge Swlstat.mdb…');
  srcFile.addEventListener('change', async () => {
    const f = srcFile.files[0]; if (!f) return;
    out.textContent = `Envoi de ${f.name}…`; bar.hidden = false; bar.classList.add('busy');
    try {
      await api('/api/statdb/source?name=' + encodeURIComponent(f.name), { method: 'POST', body: f });
      for (;;) {
        await new Promise((ok) => setTimeout(ok, 1000));
        const j = (await api('/api/statdb')).job;
        if (!j) break;
        out.textContent = j.text || j.phase;
        if (j.phase === 'erreur') throw new Error(j.error);
        if (j.phase === 'terminé') { out.textContent = j.result + (j.warnings.length ? ` (${j.warnings.length} avertissements)` : '') + '.'; break; }
      }
      await refreshInfo(); await refreshDesc();
    } catch (e) { out.textContent = 'Erreur : ' + e.message; }
    bar.hidden = true; bar.classList.remove('busy'); srcFile.value = '';
  });
  const go = el('button', { class: 'primary', onclick: async () => {
    await descP; // description de la statistique à jour (saisie terminée juste avant le clic)
    const name = stat.value.trim();
    if (!name) { out.textContent = 'Indiquez la statistique.'; return; }
    if (!data && !ins) { out.textContent = 'Choisissez un fichier .INS ou la table d’information (Recherche…).'; return; }
    const body = { name, type: ins ? ins.type : undefined, def: ins ? ins.def : undefined, table: tableName(), mode: mAdd.checked ? 'add' : 'replace' };
    let map = [];
    if (data) {
      map = sels.map((s) => s.value);
      const T = targets(), cols = T.filter((t) => map.includes(t));
      if (!cols.length) { out.textContent = 'Indiquez au moins une colonne de la table.'; return; }
      const idx = cols.map((c) => map.indexOf(c)), s0 = Math.max(0, +start.value - 1);
      body.columns = cols;
      body.rows = curRows().slice(s0).filter((r) => !/^\s*#/.test(String(r[0] ?? ''))).map((r) => idx.map((i) => cellTxt(r[i])));
      if (body.mode === 'replace' && desc && desc.exists && desc.rows > 0 && !confirm(`Remplacer les ${desc.rows.toLocaleString('fr-BE')} lignes de ${desc.table} par les ${body.rows.length.toLocaleString('fr-BE')} lignes du fichier ?`)) return;
    }
    go.disabled = true; bar.hidden = false; bar.firstChild.style.width = '0%';
    const x = new XMLHttpRequest();
    x.open('POST', '/api/statdb/import'); x.setRequestHeader('Content-Type', 'application/json');
    x.upload.onprogress = (e) => { if (e.lengthComputable) bar.firstChild.style.width = Math.round((e.loaded / e.total) * 100) + '%'; };
    x.upload.onload = () => { bar.classList.add('busy'); out.textContent = 'Enregistrement dans la base des statistiques…'; };
    x.onloadend = async () => {
      go.disabled = false; bar.classList.remove('busy'); bar.hidden = true;
      let r = {}; try { r = JSON.parse(x.responseText); } catch (_) {}
      if (x.status !== 200) { out.textContent = 'Erreur : ' + (r.error || x.status || 'réseau'); return; }
      if (data) { const all = store.get('statmap', {}); all[normCol(name)] = { width: width(), map, start: +start.value, header: +header.value, file: (dataFile.files[0] || {}).name }; store.set('statmap', all); }
      out.replaceChildren(el('strong', {}, 'Terminé : '), [r.defSaved ? `définition de ${r.name} enregistrée` : '',
        r.table ? `table ${r.table} : ${r.added.toLocaleString('fr-BE')} lignes ${body.mode === 'add' ? 'ajoutées' + (r.skipped ? `, ${r.skipped.toLocaleString('fr-BE')} déjà présentes` : '') : 'importées'} (avant : ${r.before.toLocaleString('fr-BE')}, maintenant : ${r.after.toLocaleString('fr-BE')})` : ''].filter(Boolean).join(' ; ') + '.');
      await refreshInfo(); await refreshDesc();
    };
    x.send(JSON.stringify(body));
  } }, 'Importe');
  const help = () => alertWin('Importation statistique : indiquez la statistique (ex. 30MDG), puis avec Recherche… le fichier de la table d’information (liste des membres ou des références : texte, CSV, Excel .xls/.xlsx ou dBase). ' +
    'Vérifiez la première ligne de données et la correspondance des colonnes, puis Importe. « Remplace » met la table à jour avec la nouvelle liste ; « Ajoute » ne reprend que les références absentes. ' +
    'Un fichier .INS (Exporte Statistiques) apporte en plus la définition de la statistique.');
  makeWin(id, 'Importation statistique', el('div', {}, el('div', { class: 'statimp' },
    el('div', {}, el('div', { class: 'lbl' }, 'Fichier Import'), insFile, insBox),
    el('div', { class: 'grid2' },
      el('span', { class: 'lbl' }, 'Statistique:'), el('div', {}, stat, statList),
      el('span'), statHint,
      el('span', { class: 'lbl' }, 'Table d’information'), el('div', { class: 'row' }, dataName, el('button', { onclick: () => dataFile.click() }, 'Recherche...'), dataFile),
      el('span'), el('div', {}, sheetRow),
      el('span', { class: 'lbl' }, 'Données:'), el('div', { class: 'row' }, el('label', { class: 'inl' }, 'première ligne', start), el('label', { class: 'inl' }, 'ligne des entêtes (0 : aucune)', header)),
      el('span', { class: 'lbl' }, 'Mise à jour:'), el('div', { class: 'row' }, el('label', { class: 'chk' }, mRep, ' Remplace le contenu de la table'), el('label', { class: 'chk' }, mAdd, ' Ajoute les nouvelles références')))),
    mapBox, el('div', { class: 'sectbox prog stbase' }, base), bar, out,
    el('div', { class: 'wbtns' }, go, el('button', { class: 'danger', onclick: () => closeWin(id) }, 'Fermer'), el('button', { onclick: help }, 'Aide'))), { w: 900, x: 120, y: 20 });
  refreshInfo().catch((e) => { out.textContent = 'Erreur : ' + e.message; });
}
const STAT_GRID = [['statid', 'STATID'], ['name', 'Nom'], ['field', 'FIELD'], ['keystart', 'KEYSTART'], ['keylength', 'KEYLENGTH'], ['dbtable', 'DBTABLE'], ['desctable', 'Table d’info'], ['description', 'Description']];
function winStatExport() {
  const id = 'statexp';
  if (wins.has(id)) return makeWin(id);
  let info = null, cur = null;
  const title = el('strong', { class: 'big' }, '—');
  const file = el('input', { 'aria-label': 'Fichier de définition' });
  const finfo = el('input', { 'aria-label': 'Fichier Info', placeholder: '(vide : la table d’information n’est pas exportée)' });
  const tP = el('input', { type: 'radio', name: 'stattype', value: 'P' }), tS = el('input', { type: 'radio', name: 'stattype', value: 'S', checked: true });
  const body = el('tbody');
  const out = el('div', { class: 'msg', 'aria-live': 'polite' });
  const type = () => (tP.checked ? 'P' : 'S');
  function pick(s, tr) {
    cur = s; title.textContent = s.name;
    file.value = s.name.replace(/[^\w.\- ]/g, '_') + '.INS';
    if (finfo.value) finfo.value = s.name.replace(/[^\w.\- ]/g, '_') + '.txt';
    body.querySelectorAll('tr.cur').forEach((x) => x.classList.remove('cur')); tr && tr.classList.add('cur');
    out.textContent = `Table d’information : ${s.desctable || '—'}`;
  }
  function fill() {
    const l = info.stats.filter((s) => s.type === type());
    body.replaceChildren(...l.map((s) => { const tr = el('tr', { class: 'srow', onclick: () => pick(s, tr), ondblclick: () => exp() }, ...STAT_GRID.map(([k]) => el('td', {}, s[k] ?? ''))); return tr; }));
    if (!l.length) body.append(el('tr', {}, el('td', { colspan: STAT_GRID.length, class: 'hint' }, type() === 'P' ? 'Aucune statistique privée.' : 'Aucune statistique standard : chargez Swlstat.mdb (Fichier › Importe Statistiques).')));
    const first = body.querySelector('tr.srow'); if (first && (!cur || cur.type !== type())) pick(l[0], first);
  }
  tP.addEventListener('change', fill); tS.addEventListener('change', fill);
  const dl = (url) => { const a = el('a', { href: url, download: '' }); document.body.append(a); a.click(); a.remove(); };
  function exp() {
    if (!cur) { out.textContent = 'Sélectionnez une statistique.'; return false; }
    const q = `name=${encodeURIComponent(cur.name)}&type=${cur.type}`;
    dl(`/api/statdb/export?${q}&what=ins&file=${encodeURIComponent(file.value || cur.name + '.INS')}`);
    if (finfo.value.trim()) setTimeout(() => dl(`/api/statdb/export?${q}&what=info&file=${encodeURIComponent(finfo.value.trim())}`), 600);
    out.textContent = `Exporté : ${file.value}` + (finfo.value.trim() ? ` et ${finfo.value.trim()} (table ${cur.desctable || ''})` : '') + ' — dans le dossier de téléchargement du navigateur.';
    return true;
  }
  makeWin(id, 'Définition Exportation Statistique', el('div', {}, el('div', { class: 'grid2 statexp' },
    el('span', { class: 'lbl' }, 'Statistique:'), title,
    el('span', { class: 'lbl' }, 'Fichier:'), file,
    el('span', { class: 'lbl' }, 'Fichier Info:'), el('div', { class: 'row' }, finfo, el('button', { onclick: () => { if (cur) finfo.value = cur.name.replace(/[^\w.\- ]/g, '_') + '.txt'; } }, 'Recherche...'))),
    el('div', { class: 'sect' }, 'Type de statistique'), el('div', { class: 'sectbox row center' }, el('label', { class: 'chk' }, tP, ' Privé'), el('label', { class: 'chk' }, tS, ' Standard')),
    el('div', { class: 'lbl pad' }, 'Sélection statistique :'),
    el('div', { class: 'statgrid' }, el('table', { class: 'mini-table' }, el('thead', {}, el('tr', {}, ...STAT_GRID.map(([, h]) => el('th', {}, h)))), body)), out,
    el('div', { class: 'wbtns' }, el('button', { onclick: () => exp() }, 'Exporter'), el('button', { class: 'primary', onclick: () => { if (exp()) setTimeout(() => closeWin(id), 1200); } }, 'OK'),
      el('button', { class: 'danger', onclick: () => closeWin(id) }, 'Annuler'),
      el('button', { onclick: () => alertWin('Exportation : choisissez Privé ou Standard, cliquez sur la statistique, puis Exporter. Le fichier .INS contient sa définition ; si « Fichier Info » est rempli (Recherche… propose un nom), la table d’information est aussi exportée (une ligne par référence, valeurs séparées par « ; »). Les deux fichiers se réimportent par Fichier › Importe Statistiques.') }, 'Aide'))),
  { w: 860, x: 140, y: 20 });
  api('/api/statdb').then((r) => { info = r; fill(); }).catch((e) => { out.textContent = 'Erreur : ' + e.message; });
}
// Aide › Contenu : guide de l'utilisateur (public/guide.html), avec sommaire ; s'ouvre aussi dans un onglet pour l'imprimer
function winHelp(anchor) {
  const id = 'help'; if (wins.has(id)) { const f = wins.get(id).querySelector('iframe'); if (anchor && f) f.src = '/guide?lang=' + langCode() + '&v=' + S.info.version + '#' + anchor; return makeWin(id); }
  const src = '/guide?lang=' + langCode() + '&v=' + (S.info.version || '') + (anchor ? '#' + anchor : '');
  makeWin(id, 'Aide SWISSLOG Web — Guide de l’utilisateur', el('div', { class: 'helpw' }, el('iframe', { src, title: 'Guide de l’utilisateur', class: 'helpf' }),
    el('div', { class: 'wbtns' }, el('button', { onclick: () => window.open(src, '_blank', 'noopener') }, '🗗 Ouvrir dans un onglet (impression)'), el('span', { style: 'flex:1' }), el('button', { class: 'ok', onclick: () => closeWin(id) }, 'Fermer'))),
    { w: 1000, h: 680, x: 120, y: 10 });
}
// Aide › Nouveautés dans Version 5.xxx : « Nouvelles et historique » de SWISSLOG pour Windows, lues chaque jour sur swisslogforwindows.com par le VPS.
// Les versions plus récentes que celle reproduite (base) sont signalées « à ajouter au log web » ; « Marquer comme reproduite » avance la base.
let SWV = { base: '5.118' };
const swvLoad = async (refresh) => { try { SWV = await api('/api/swisslog-releases' + (refresh ? '?refresh=1' : '')); } catch (_) {} return SWV; };
setTimeout(async () => { const s = await swvLoad(); if (s.newer && s.newer.length && store.get('swvSeen', '') !== s.newer[0].version) { store.set('swvSeen', s.newer[0].version);
  const st = $('#st-right'); if (st) st.textContent = `Nouvelle version de SWISSLOG : ${s.newer[0].version} (Aide › Nouveautés)`; alertWin(`SWISSLOG pour Windows ${s.newer[0].version} est publié (${s.newer[0].date}).\nVoir Aide › Nouveautés dans Version… pour la liste des nouveautés à ajouter au log web.`); } }, 4000);
async function winSwNews() {
  const id = 'swnews'; if (wins.has(id)) closeWin(id, true);
  const s = await swvLoad(), box = el('div', { class: 'swn' }), msg = el('span', { class: 'gmsg' });
  const item = (t) => { const m = t.match(/^([A-Za-zÀ-ÿ ]{2,20}):\s*(.*)$/); return el('li', {}, ...(m ? [el('b', {}, m[1] + ':'), ' ' + m[2]] : [t])); };
  const draw = () => { const newer = new Set((SWV.newer || []).map((r) => r.version));
    box.replaceChildren(el('p', { class: 'swni' }, 'Cette page renseigne brièvement sur les modifications et les nouvelles fonctions ajoutées dans les diverses versions de SWISSLOG pour Windows.'),
      ...(SWV.recent || []).flatMap((r) => [el('div', { class: 'swnh' + (newer.has(r.version) ? ' new' : '') }, `Version  ${r.version}  ${r.date.replace(/\//g, '.')}`, newer.has(r.version) ? el('span', { class: 'swntag' }, 'à ajouter au log web') : ''),
        el('p', {}, 'Cette version inclut les corrections/améliorations suivantes :'), el('ul', {}, ...r.items.map(item))]),
      (SWV.recent || []).length ? '' : el('p', {}, SWV.error ? `Lecture impossible : ${SWV.error}` : 'Pas encore lu : cliquez sur « Vérifier maintenant ».'));
    msg.textContent = `Version reproduite dans le log web : ${SWV.base}` + (SWV.checked ? ` — dernière vérification : ${new Date(SWV.checked).toLocaleString('fr-BE')}` : '') + (SWV.error ? ` — erreur : ${SWV.error}` : ''); };
  draw();
  // mise à jour automatique des données Swisslog (table des pays, statistiques, listes de membres) chaque nuit
  const auto = el('div', { class: 'olr awbar', style: 'flex-wrap:wrap' });
  const drawAuto = async (A) => { if (S.info.tenant) return auto.remove(); try { A = A || await api('/api/autoupdate'); } catch (_) { return auto.remove(); }
    const cb = el('input', { type: 'checkbox', checked: A.enabled, onchange: async () => drawAuto(await jpost('/api/autoupdate', { enabled: cb.checked }, 'PUT')) });
    const last = A.last ? `Dernière vérification : ${new Date(A.last).toLocaleString('fr-BE')} — ${A.done && A.done.length ? 'mis à jour : ' + A.done.join(', ') : 'rien de nouveau'}${A.errors && A.errors.length ? ' — erreur : ' + A.errors.join(' ; ') : ''}` : 'Pas encore vérifié.';
    auto.replaceChildren(el('label', { class: 'chk' }, cb, el('b', {}, ' Mise à jour automatique des données Swisslog chaque nuit (table des pays, base des statistiques, listes de membres / références)')),
      el('span', { class: 'hint', style: 'flex-basis:100%' }, A.running ? 'Mise à jour en cours…' : last),
      el('button', { disabled: A.running, onclick: async () => { drawAuto(await jpost('/api/autoupdate', {})); const t = setInterval(async () => { const B = await api('/api/autoupdate').catch(() => null); if (B && !B.running) { clearInterval(t); drawAuto(B); } }, 3000); } }, '⟳ Mettre à jour les données maintenant')); };
  drawAuto();
  makeWin(id, 'Aide Swisslog pour Windows version 5 — Nouvelles et historique', el('div', { class: 'swnw' }, box, auto, msg,
    el('div', { class: 'wbtns' }, el('button', { onclick: async () => { msg.textContent = 'Lecture de swisslogforwindows.com…'; await swvLoad(true); draw(); } }, '⟳ Vérifier maintenant'),
      el('button', { onclick: () => window.open(SWV.url || 'https://swisslogforwindows.com/releasenotes.html', '_blank', 'noopener') }, '🌐 Page du site'),
      el('button', { title: 'Quand les nouveautés d’une version ont été ajoutées au log web', onclick: async () => { const v = SWV.latest && SWV.latest.version; if (!v) return; SWV = await jpost('/api/swisslog-releases', { base: v }, 'PUT'); draw(); } }, '✔ Marquer la dernière version comme reproduite'),
      el('span', { style: 'flex:1' }), el('button', { class: 'ok', onclick: () => closeWin(id) }, 'Fermer'))), { w: 900, h: 640, x: 160, y: 20 });
}
function winNews() {
  makeWin('news', `${TR_('Nouveautés du log web — version')} ${S.info.version}`, el('div', { class: 'msg helptext' },
    el('h3', {}, 'Version 2.80'),
    el('ul', {}, ['Fichier › Ouvre la base de données › Nouveau carnet : le carnet reçoit l’indicatif tiré de son nom (OP0P → OP0P, ON6DP-contest → ON6DP) au lieu de l’indicatif par défaut'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.79'),
    el('ul', {}, ['Synchroniser avec un SWISSLOG Web en ligne : plus de carnet « par défaut » — sans carnet choisi, la synchronisation s’arrête au lieu de remplir le carnet ouvert (un nouveau carnet OP0P ne reçoit plus le log ON6DP)', 'Garde-fou : la synchronisation refuse un carnet dont l’indicatif n’est pas celui du log en ligne (ex. carnet OP0P ↔ log en ligne ON6DP)', 'Supprimer le carnet synchronisé arrête la synchronisation jusqu’au choix d’un autre carnet'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.78'),
    el('ul', {}, ['Fenêtre QSO : l’horloge s’affiche en bleu foncé sur fond clair, suivie de « GMT » (ex. 23:04:45 GMT), lisible aussi avec une couleur de fenêtre 🎨'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.77'),
    el('ul', {}, ['Fenêtre QSO, tableau « Statistique / Valeur » : titres en noir, lignes de séparation noires et trait entre les deux colonnes (lisible aussi avec une couleur de fenêtre 🎨)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.76'),
    el('ul', {}, ['Synchroniser avec un SWISSLOG Web en ligne : la synchronisation est liée à UN carnet (choix « Carnet : », ON6DP par défaut) ; ouvrir ou créer un autre carnet (OP0P…) ne le remplit plus avec les QSO du log en ligne', 'Fichier › Ouvre / Crée une base de données : bouton 🗑 pour supprimer un carnet (pas celui qui est ouvert) ; le fichier est mis de côté dans data/sauvegardes/carnets-supprimes'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.75'),
    el('ul', {}, ['Synchronisation PC : quand la base des statistiques ou la table des pays arrive du log en ligne, la page la prend en compte tout de suite (liste « Statistique / Valeur » de la fenêtre QSO), sans devoir la recharger'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.74'),
    el('ul', {}, ['Couleurs par fenêtre : les menus déroulants (Fonctions…) et les listes de suggestions restent opaques et lisibles quand la fenêtre a une couleur de fond'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.73'),
    el('ul', {}, ['Synchroniser avec un SWISSLOG Web en ligne : les tables de référence du log en ligne (base des statistiques avec les listes de membres des clubs, table des pays de Swisslog, cty.dat) sont recopiées sur le PC au premier passage, puis une fois par jour'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.72'),
    el('ul', {}, ['Synchroniser avec un SWISSLOG Web en ligne : refus clair si l’adresse est ce log-ci (réglage fait par erreur sur le log en ligne au lieu du SWISSLOG Web du PC)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.71'),
    el('ul', {}, ['Programmes externes (API) : plusieurs clés, une par programme (JTDX-ON, SWISSLOG Web du PC…), chacune avec son nom, sa date de dernier usage et son nombre de QSO ; on en crée, renomme ou supprime une sans toucher aux autres. La clé existante est gardée (première de la liste)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.70'),
    el('ul', {}, ['Fichier › Synchroniser avec un SWISSLOG Web en ligne : un SWISSLOG Web installé sur le PC (installateur Windows) et swisslog.on6dp.be s’échangent leurs nouveaux QSO toutes les minutes (adresse + clé de Fichier › Programmes externes (API) du log en ligne) ; premier passage : tout le log en ligne est recopié ; doublons ignorés ; les QSO faits sur le PC partent vers LoTW, eQSL… par le log en ligne', 'API : relève des QSO (GET /api/ext/qso?after=…) pour cette synchronisation'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.69'),
    el('ul', {}, ['Installateur Windows beaucoup plus léger (les vidéos du guide ne sont plus dedans : le lien « Guide vidéo » ouvre celles de swisslog.on6dp.be)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.68'),
    el('ul', {}, ['Installateur Windows d’essai (SWISSLOG-Web-Setup-….exe, Releases du dépôt GitHub) : SWISSLOG Web sur un PC Windows, avec Node.js 24 et la base SQLite compris, en service Windows, icône « SWISSLOG Web » (http://localhost:9100)', 'Windows : chemin de TQSL par défaut C:\\Program Files (x86)\\TrustedQSL\\tqsl.exe'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.67'),
    el('ul', {}, ['Carnet de trafic : bouton 🎨 dans sa barre d’outils bleue, à droite (et dans sa barre de titre quand il est réduit) — couleur de fond des lignes, couleur des caractères, et si voulu les barres d’outils et le cadre du carnet ; les lignes sélectionnées et les couleurs des règles (doublons…) restent visibles'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.66'),
    el('ul', {}, ['Guides (Aide › Contenu) dans les 7 langues : nouveau chapitre 23 « Autres fonctions » — confirmations en ligne → Swisslog, programmes externes (API), carnets en ligne (nouvel essai, HamQTH, colonnes d’envoi, CallBook), mots de passe 👁, régions, membres de club, couleurs par fenêtre 🎨, export WSJT-X / JTDX 📁, co-administrateurs', 'Traductions (anglais, allemand, espagnol, italien, portugais, néerlandais) des fenêtres ajoutées depuis la version 2.35'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.65'),
    el('ul', {}, ['Export de log vers WSJT-X/JTDX : bouton 📁 à côté de chaque répertoire — choisissez une fois le dossier de WSJT-X, JTDX, JTDX-ON… ; ensuite « Exporter » écrit wsjtx_log.adi directement dans tous les dossiers choisis (Chrome / Edge), sans téléchargement ni copie. Correction : la boîte « Enregistrer sous » était refusée par le navigateur après un long export (le fichier était alors téléchargé)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.64'),
    el('ul', {}, ['Couleurs par fenêtre : bouton 🎨 dans la barre de titre de chaque fenêtre (ou Options › Couleurs de la fenêtre active) — couleur de fond, couleur des caractères, avec ou sans les cadres et tableaux intérieurs, aperçu immédiat, « Appliquer à toutes les fenêtres ouvertes », « Couleurs d’origine » ; gardées pour chaque fenêtre. La police reste dans Options › Police de caractère pour la fenêtre active'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.63'),
    el('ul', {}, ['Club Log › Définir le DXCC : si Club Log répond HTTP 500 sur un lot de 100 indicatifs, le lot est coupé en deux jusqu’à trouver l’indicatif en cause (noté dans la liste d’erreurs), et le travail continue ; si plus rien ne passe, le message dit clairement que l’API de Club Log est en panne. Dates antérieures à 1945 : recherche sans date'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.62'),
    el('ul', {}, ['Co-administrateurs : dans Options › Comptes des utilisateurs, le bouton « ★ Co-administrateur oui / non » donne à un compte inscrit la gestion des inscriptions (accepter, refuser, désactiver, supprimer, voir les inscrits) et des réglages du site ; il reçoit aussi les e-mails d’inscription. Son log reste le sien et il ne voit jamais vos carnets ; seul le propriétaire nomme les co-administrateurs'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.61'),
    el('ul', {}, ['Table d’information : Export / Import / Edition — les boutons ⏮ ◀ ▶ ⏭ amènent maintenant la ligne choisie à l’écran (elle changeait, mais hors de la partie visible) ; le numéro de la ligne s’affiche sous la grille ; lignes classées dans l’ordre de la première colonne (n° de membre…)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.60'),
    el('ul', {}, ['Fenêtre QSO (ajout / édition) : le champ Région propose la liste des régions du pays DXCC de l’indicatif, comme Swisslog (ex. Afrique du Sud : ZS1 = Western Cape, ZS1-I1 = W.Cape South West AF-064…), d’après la table des pays de Swisslog ; nouveau QSO : la région déduite de l’indicatif est remplie d’office'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.59'),
    el('ul', {}, ['Opérations LoTW : quand « Signer et envoyer à LoTW avec TQSL de mon PC » est coché, le journal le dit (« le programme du PC les signe et les envoie au prochain passage ») au lieu de demander de télécharger le fichier .adi et de le signer à la main'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.58'),
    el('ul', {}, ['HamQTH : envoi des QSO par la nouvelle API v2 de HamQTH — une seule connexion par heure (jeton) au lieu d’une connexion par QSO, ce qui provoquait « Too many failed login attempts » ; si HamQTH bloque quand même un moment, les QSO sont renvoyés automatiquement plus tard. Une clé d’API HamQTH (hqk_…, créée dans HamQTH › Apps and API keys) peut être collée à la place du mot de passe'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.57'),
    el('ul', {}, ['Club Log › Obtenir les confirmations : si Club Log répond HTTP 500 pour tout l’historique (gros log), nouvel essai sur la dernière année, puis sur les 60 derniers jours, avant d’abandonner'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.56'),
    el('ul', {}, ['Carnet : nouvelles colonnes QRZ_TX, HAMLOG.ONLINE_TX, HAMLOG.EU_TX, HAMQTH_TX et HRDLOG_TX (à ajouter par le choix des colonnes) — case cochée = QSO envoyé à ce carnet en ligne (automatiquement ou par « Télécharger le log »), date d’envoi dans l’infobulle ; un clic coche / décoche'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.55'),
    el('ul', {}, ['Bouton 👁 sur un mot de passe ou une clé déjà enregistré(e) (carnets en ligne : Club Log, eQSL, HamQTH, HRDLOG, LoTW ; Callbook : QRZ, QRZCQ, HamQTH) : après votre mot de passe de connexion à SWISSLOG Web, la valeur enregistrée s’affiche dans le champ. 5 erreurs → 15 minutes d’attente'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.54'),
    el('ul', {}, ['HAMQTH › 🧪 Tester vérifie le mot de passe que vous venez de taper, avant de l’enregistrer (champ vide : celui qui est enregistré) ; la réponse dit lequel a été testé'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.53'),
    el('ul', {}, ['Bouton 👁 des mots de passe et clés : il montre ce que vous tapez ; le mot de passe déjà enregistré n’est jamais renvoyé au navigateur (sécurité), et le champ vide l’indique désormais (« Caché (sécurité) : retapez-le ») au lieu de ne rien faire'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.52'),
    el('ul', {}, ['HamQTH : si HamQTH refuse la connexion (mot de passe faux, « Too many failed login attempts »), l’envoi automatique vers HamQTH est désactivé au lieu de réessayer à chaque QSO (ce qui bloquait le compte) ; nouveau bouton 🧪 Tester dans Options › Carnets de trafic en ligne › HAMQTH'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.51'),
    el('ul', {}, ['Envoi automatique aux carnets en ligne : un service trop lent ou injoignable (souvent eQSL, « délai dépassé ») est réessayé seul après 2, 10 puis 30 minutes ; l’avertissement n’apparaît plus qu’après le dernier essai manqué', 'eQSL : au moins 30 secondes d’attente de la réponse (au lieu de 5) ; un QSO déjà présent sur eQSL n’est plus signalé comme une erreur'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.50'),
    el('ul', {}, ['QO-100 : fréquence au kHz près, sans décimales (2400042 au lieu de 2400041.811), dans le carnet, la fenêtre d’édition et les QSO qui arrivent (WSJT-X, Ultimate Remote, ADIF…)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.49'),
    el('ul', {}, ['QSO arrivés d’un programme (WSJT-X, JTDX, N1MM, Ultimate Remote, API) : la fiche du CallBook (QRZ.com…) remplit d’elle-même les champs vides — QTH, nom, état, comté, IOTA, QSL-Manager — comme la copie automatique de la fenêtre Ajout de QSO (Options › Callbook, « Instruction de copie des champs »). Le locator transmis n’est pas modifié. Pour les QSO déjà enregistrés : Outils › Rafraîchit les QSOs sélectionnés, avec le CallBook'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.48'),
    el('ul', {}, ['Confirmations en ligne → Swisslog : la liste des 60 derniers jours est reprise une fois de plus, pour corriger avec la valeur 1 les cases « LoTW reçue » écrites avec -1 par la version 12 juste avant sa mise à jour (dont E75AA)', 'Programme du PC version 14 : le journal affiche toujours le résultat des confirmations, même quand tout était déjà coché'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.47'),
    el('ul', {}, ['Programme du PC version 13 : « LoTW reçue » est écrite avec la valeur 1, comme Swisslog (avec -1, Swisslog n’affiche pas la croix) ; « eQSL reçue » avec -1, comme Swisslog ; les cases LoTW déjà écrites avec -1 sont corrigées'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.46'),
    el('ul', {}, ['Programme du PC version 12 : la case « LoTW reçue » / « eQSL reçue » est remplie avec la valeur que Swisslog utilise lui-même (lue sur ses QSO confirmés) — avant, le statut passait à « Confirmed » mais la case restait vide dans Swisslog ; les QSO déjà traités sont corrigés'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.45'),
    el('ul', {}, ['Programme du PC version 11 : journal.txt indique aussi combien de statuts LoTW / eQSL ont été mis à « Confirmed » (avant, ces passages n’écrivaient rien dans le journal)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.44'),
    el('ul', {}, ['Confirmations en ligne → Swisslog : nouvelle reprise, pour mettre aussi le statut « Confirmed » sur les QSO cochés par la version 9 du programme du PC'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.43'),
    el('ul', {}, ['Confirmations en ligne → Swisslog, programme du PC version 10 : le statut LoTW / eQSL passe aussi à « Confirmed » dans Swisslog (comme après une synchronisation LoTW dans Swisslog) ; les confirmations les plus récentes passent en premier'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.42'),
    el('ul', {}, ['Confirmations en ligne → Swisslog, programme du PC version 9 : correction de la vraie cause des « introuvables » (deux variables du programme portaient le même nom aux majuscules près, ce que PowerShell confond) ; nouvelle reprise de toutes les confirmations'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.41'),
    el('ul', {}, ['Confirmations en ligne → Swisslog, programme du PC version 8 : les colonnes « LoTW reçue » / « eQSL reçue » de la base Swisslog sont trouvées d’après leur vrai nom (il n’était pas reconnu : 199 « introuvables » sur 200) ; nouvelle reprise de toutes les confirmations'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.40'),
    el('ul', {}, ['Confirmations en ligne → Swisslog : programme du PC version 7 — un QSO introuvable sur le PC n’est plus abandonné en silence : la raison est notée (QSO du PC à cette date, bande, heure), visible dans Fichier › Synchroniser avec Swisslog (PC) et dans journal.txt ; les confirmations déjà passées sont reprises ; 200 par passage pour ne pas ralentir Swisslog'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.39'),
    el('ul', {}, ['Ajout / Edition de QSO, onglet Station : un clic sur le nom d’un club (AGCW, CWOPS, HSC…), ou un double-clic dans sa case, ouvre la liste des membres « Table Information : INF_… » comme dans Swisslog — recherche (l’indicatif du QSO au départ), 📋 Copie, OK met le n° de membre dans la case'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.38'),
    el('ul', {}, ['Synchronisation avec Swisslog (PC) : les QSL LoTW et eQSL reçues par le log en ligne sont maintenant cochées aussi dans la base Swisslog (cases « reçue » et leur date, seulement si elles ne le sont pas déjà) ; copie de sécurité de la base avant, une fois par jour (dossier copies-base) ; la 1re fois, les confirmations des 60 derniers jours', 'Programme du PC version 6 (mise à jour automatique) ; pour ne jamais écrire dans la base : "ecrireConfirmations": false dans config.json'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.37'),
    el('ul', {}, ['Liste des QSL LoTW / eQSL : le mode affiché est celui du QSO dans votre carnet (FT4, et non « MFSK » comme LoTW l’écrit) ; le mode du QSO n’est jamais modifié par une confirmation'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.36'),
    el('ul', {}, ['Synchronisation LOTW / eQSL, onglet « Liste des QSL » : toutes les confirmations reçues sont listées, les nouvelles en vert en tête, celles déjà cochées (par exemple venues de Swisslog sur le PC) avec « déjà cochée » ; le compte (nouvelles / total) est dans le nom de l’onglet ; en rouvrant la fenêtre, les listes de la dernière synchronisation réapparaissent'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.35'),
    el('ul', {}, ['Fichier › Programmes externes (API) : un logiciel (JTDX-ON, script…) envoie ses QSO en ADIF par HTTPS — POST /api/ext/qso avec l’en-tête « Authorization: Bearer <clé> » ; test : GET /api/ext/ping ; doublons ignorés, envoi automatique vers les carnets en ligne'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.34'),
    el('ul', {}, ['Guides vidéo commentés à voix haute en anglais (Ryan), allemand (Conrad), néerlandais (Arnaud, voix belge) et italien (Diego) : les 6 vidéos de /video ont maintenant une voix'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.33'),
    el('ul', {}, ['Guide vidéo en italien : /video?lang=it (le guide écrit italien y renvoie)', 'Commentaire audio prêt en anglais, allemand, néerlandais et italien : tools/voix-guide/voix-guide.sh tous (sur le VPS)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.32'),
    el('ul', {}, ['Guide vidéo espagnol commenté à voix haute (voix es-ES-AlvaroNeural, 10 min 47) : /video?lang=es'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.31'),
    el('ul', {}, ['Guide vidéo français commenté à voix haute (voix belge naturelle, 10 min 24) : /video?lang=fr'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.30'),
    el('ul', {}, ['Guide vidéo complet en ligne, sans connexion : /video (français, anglais, allemand, espagnol, néerlandais), lecture dans le navigateur ou téléchargement MP4 ; lien en tête du guide écrit'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.29'),
    el('ul', {}, ['Guide (7 langues) mis à jour : HAMLOG.ONLINE, QRZ / HamQTH / Club Log (tests des clés, doublons, 🗑), choix du port COM (VSPE), progression de l’export ADIF, comptes (➕ Ajouter un compte, e-mail de bienvenue)', 'Traductions : barre de titre et barre d’état, fenêtres Ajout / Edition de QSO, import de fichier, statistiques (contactés / confirmés), HAMLOG.ONLINE, boutons de test, « Choisir un port COM », fenêtre d’ajout de QSO (nouveau pays, QSO dans le log, QSO en double), menus « Synchroniser avec… », titres Exportation / Nouveautés, WSJT-X Actif / Inactif ; « Italien » n’est plus traduit par « italique »'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.28'),
    el('ul', {}, ['HAMLOG.ONLINE › Télécharger le log : un gros log est découpé en fichiers ADIF de 40 Mo au plus (HAMLOG.ONLINE refuse au-delà de 50 Mo), importés l’un après l’autre ; chaque fichier importé est marqué « envoyé », on peut donc arrêter et reprendre'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.27'),
    el('ul', {}, ['HAMLOG.ONLINE exige une connexion WWPass pour approuver l’association : le bouton « Connexion sans WWPass » est retiré', 'HAMLOG.ONLINE : chaque clic sur « 🔗 Associer » demande un nouveau code (avant, le même code revenait tant qu’il était valable, et rien ne semblait changer) ; le code s’affiche en surbrillance, et une erreur éventuelle s’affiche dans la fenêtre'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.26'),
    el('ul', {}, ['HAMLOG.ONLINE : bouton « 🔑 Connexion sans WWPass » (hamlog.online/account/loginold.php) pendant l’association'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.25'),
    el('ul', {}, ['HAMLOG.ONLINE ajouté, en plus de HAMLOG.EU : Options › Carnets de trafic en ligne › HAMLOG.ONLINE › « 🔗 Associer » (code à approuver sur hamlog.online avec WWPass, pas de mot de passe gardé)', 'Envoi automatique de chaque nouveau QSO vers HAMLOG.ONLINE (case « Télécharger les QSO automatiquement »)', 'Outils › HAMLOG.ONLINE › Télécharger le log : paquets de 50 QSO, ou un fichier ADIF importé en arrière-plan au-delà de 500 QSO ; les doublons sont reconnus par HAMLOG.ONLINE', 'Menu Outils : « HAMLOG » devient « HAMLOG.EU » pour ne pas confondre les deux sites'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.24'),
    el('ul', {}, ['QRZ : un QSO « Unable to add QSO to database: duplicate » compte comme déjà présent dans le logbook QRZ (plus une erreur, plus d’arrêt après 5)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.23'),
    el('ul', {}, ['Options › Carnets de trafic en ligne › QRZ : bouton « 🧪 Tester les clés QRZ » (pour chaque indicatif : clé valable ou non, à quel logbook QRZ elle appartient, nombre de QSO) ; bouton 🗑 sur chaque ligne pour effacer une clé (aussi pour HAMLOG)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.22'),
    el('ul', {}, ['HamQTH : un QSO « already exists in the log » compte comme déjà envoyé (plus une erreur, plus d’arrêt)', 'Outils › HAMQTH › Télécharger le log avec « Renvoyer aussi les QSO déjà envoyés » (sans fourchette de dates) : tout le log part en un seul fichier compressé par la nouvelle API HamQTH, qui remplace le log présent sur HamQTH, au lieu de 165 000 envois un par un'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.21'),
    el('ul', {}, ['Retour au nom HAMLOG.EU, comme dans Swisslog : hamlog.eu et hamlog.online sont deux sites différents'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.20'),
    el('ul', {}, ['HAMLOG.EU s’appelle désormais HAMLOG.ONLINE dans les fenêtres'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.19'),
    el('ul', {}, ['Carnets de trafic en ligne : après 🗑, le champ reste utilisable — on peut y coller tout de suite la nouvelle valeur (le nouveau token Club Log, par exemple), qui remplace l’ancienne'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.18'),
    el('ul', {}, ['Club Log : 🗑 sur le Token l’efface vraiment — une copie du token restée dans « Clé API » ou « Mot de passe » était reprise comme token ; un token collé dans ces champs est maintenant rangé dans « Token Club Log »'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.17'),
    el('ul', {}, ['Options › Carnets de trafic en ligne : fenêtre plus haute, et le bouton ✔ OK reste toujours visible en bas (le contenu défile au-dessus)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.16'),
    el('ul', {}, ['Options › Carnets de trafic en ligne : bouton 🗑 à côté de chaque mot de passe, clé ou token enregistré, pour l’effacer (prend effet avec OK)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.15'),
    el('ul', {}, ['Tester le Token Club Log : affiche aussi la réponse brute de Club Log, son numéro de requête et l’heure UTC du test, à transmettre au helpdesk de Club Log'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.14'),
    el('ul', {}, ['Options › Carnets de trafic en ligne › CLUBLOG : bouton « 🧪 Tester le Token Club Log » — vérifie le token, une recherche DXCC et la lecture des confirmations, et dit si une erreur vient de Club Log (HTTP 5xx) ou du token / de l’indicatif'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.13'),
    el('ul', {}, ['Club Log › Obtenir les confirmations : demande conforme à la documentation de la nouvelle API (paramètres since et limit, pages de 500), nouvel essai en pages de 100 si Club Log répond HTTP 500 ; les passages suivants ne lisent que les correspondances trouvées depuis le dernier passage réussi'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.12'),
    el('ul', {}, ['Outils › Club Log › Obtenir les confirmations : quand la nouvelle API de Club Log répond « HTTP 500 » (panne chez Club Log), l’ancienne méthode (getmatches.php) prend le relais si l’e-mail, le mot de passe d’application et la clé API Club Log sont enregistrés ; sinon, un message clair explique la panne'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.11'),
    el('ul', {}, ['Télécharger vers Club Log : à la fin, le journal liste les QSO refusés (indicatif, date, heure, bande, mode et raison donnée par Club Log)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.10'),
    el('ul', {}, ['Outils › Club Log / HAMLOG / HAMQTH / HRDLOG / QRZ › Télécharger le log : case « Renvoyer aussi les QSO déjà envoyés » (tout le log ou la fourchette de dates)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.09'),
    el('ul', {}, ['Synchronisation eQSL : quand eQSL.cc refuse, le journal affiche son vrai message (« Error: … ») au lieu du début de la page web, avec une explication en français (utilisateur / mot de passe, QTH Nickname, aucune QSL…)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.08'),
    el('ul', {}, ['Barre d’outils du transceiver : boutons de mode et liste des bandes plus grands et en gras, précédés de « Modes » et « Bandes » en jaune vif'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.07'),
    el('ul', {}, ['Options › Interface Transceiver : le bouton s’appelle « 🔁 Choisir un port COM »'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.06'),
    el('ul', {}, ['Interface Transceiver : « Accès refusé » s’affiche correctement (plus de caractères bizarres) et le message explique que le port COM est déjà ouvert par un autre programme (JTDX, WSJT-X, un autre onglet…), avec la solution du répartiteur de port (VSPE)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.05'),
    el('ul', {}, ['Options › Interface Transceiver : bouton « 🔁 Choisir un port COM » — oublie le port retenu par le navigateur et rouvre la liste des ports du PC (COM3, COM5…), pour changer de port ou de câble'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.04'),
    el('ul', {}, ['Comptes des inscrits : à l’ouverture de leur log, ils reçoivent comme modèles les recherches (Affiche › Visualisation du log (sélection)) et les rapports de l’administrateur, avec leurs dossiers — sauf les fichiers qui portent l’indicatif de l’administrateur ; leurs propres fichiers ne sont jamais écrasés, et la reprise ne se fait qu’une fois'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.03'),
    el('ul', {}, ['Exporter en ADIF : petite fenêtre de progression (QSO exportés / total, pourcentage, temps restant estimé, bouton Annuler), pour la vue à l’écran comme pour le fichier'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.02'),
    el('ul', {}, ['Exporter : quand le format ADIF est choisi, une ligne explique pourquoi N° de lignes, titre des colonnes et Mode détail sont grisés (ADIF exporte déjà tous les champs) ; ils s’activent avec CSV, Excel, texte, HTML…'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.01'),
    el('ul', {}, ['Options › Comptes des utilisateurs : bouton « ➕ Ajouter un compte » — l’administrateur crée lui-même un compte (indicatif, nom, e-mail, locator, mot de passe proposé, langue), actif tout de suite, avec l’e-mail de bienvenue dans la langue choisie (sans le mot de passe, à communiquer soi-même)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 2.00'),
    el('ul', {}, ['Inscriptions : e-mails dans la langue choisie à l’inscription (7 langues) — e-mail de confirmation plus complet (étapes suivantes, lien du guide) et nouvel e-mail de bienvenue quand le compte devient actif : lien de connexion, guide dans sa langue, premiers pas (import ADIF, Mon QTH, transceiver, WSJT-X/JTDX, LoTW/eQSL/Club Log, synchronisation avec Swisslog, sauvegarde)', 'Options › Comptes des utilisateurs › Réglages : « Envoyer un e-mail d’essai » envoie le texte de bienvenue, pour le relire'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.99'),
    el('ul', {}, ['Envoi des e-mails : l’adresse IPv4 du serveur SMTP est cherchée d’abord, puis la connexion se fait directement sur elle (plus aucun passage par IPv6)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.98'),
    el('ul', {}, ['Envoi des e-mails (inscriptions) : le serveur se connecte au serveur SMTP en IPv4 ; one.com refusait l’adresse IPv6 du VPS (« temporarily blacklisted »), d’où « L’e-mail de confirmation n’a pas pu être envoyé »'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.97'),
    el('ul', {}, ['Fichier › Synchroniser avec Ultimate Remote : clé pour qu’Ultimate Remote (pilotage à distance de la station) relève les QSO de ce log — toutes les minutes les nouveaux, et au premier passage tout le log s’il le demande ; sans toucher à la synchronisation du PC. Dans l’autre sens, Ultimate Remote envoie ses QSO par UDP (Réglages UDP, « SEULEMENT les requêtes de mise en log de QSO »)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.96'),
    el('ul', {}, ['Statistique (vue Swisslog) : caractères un peu plus grands (14 au lieu de 12)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.95'),
    el('ul', {}, ['Statistique : les modes (ou bandes) sous chaque bande sont de nouveau côte à côte, une colonne chacun, au lieu d’être empilés dans une seule case'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.94'),
    el('ul', {}, ['Sélectionner statistique / diplôme : nom du diplôme et description sur la même ligne, un trait entre chaque diplôme, liste et fenêtre plus larges'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.93'),
    el('ul', {}, ['Programme du PC version 5 (mise à jour automatique) : la reprise des statuts ne lit plus tout le log d’un coup (ce qui ralentissait Swisslog utilisé en réseau depuis un 2e PC) ; à chaque passage, les 500 derniers QSO et une tranche de 3000 QSO à tour de rôle — tout le log est revu en quelques heures'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.92'),
    el('ul', {}, ['Programme du PC version 4 (mise à jour automatique) : pendant la comparaison quotidienne de tout le log, le journal et la fenêtre noire montrent l’avancement tous les 10 000 QSO'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.91'),
    el('ul', {}, ['Synchronisation avec Swisslog (PC) : le message en bas à droite dit combien de QSO ont reçu leurs statuts à chaque paquet (« Statuts repris de Swisslog (PC) : N QSO mis à jour ») au lieu de « terminée », car le premier passage compare tout le log par paquets de 1000 ; la fenêtre Fichier › Synchroniser avec Swisslog (PC), si elle est ouverte, se met à jour toute seule'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.90'),
    el('ul', {}, ['Synchronisation avec Swisslog (PC) : un QSO est aussi vu « LoTW envoyé » / « eQSL envoyé » quand Swisslog a rempli la date d’envoi (et plus seulement la case ou le statut) ; noms de colonnes Swisslog reconnus quelle que soit leur écriture (majuscules / minuscules)', 'Fichier › Synchroniser avec Swisslog (PC) : détail des 5 derniers QSO reçus pour les statuts (champs LoTW / eQSL tels que Swisslog les donne), pour vérifier'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.89'),
    el('ul', {}, ['Fichier › Synchroniser avec Swisslog (PC) : nouvelle ligne d’état « Statuts QSL / LoTW / eQSL repris de Swisslog » (date du dernier passage et nombre de QSO mis à jour) ; en rouge si le programme du PC n’a jamais envoyé de statuts, c’est-à-dire s’il n’est pas encore en version 3'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.88'),
    el('ul', {}, ['Synchronisation avec Swisslog (PC), programme version 3 : les statuts cochés dans Swisslog (QSL envoyée / reçue, LoTW, eQSL, envois Club Log, QRZ, HRDLOG, HamQTH, HAMLOG) sont repris par les QSO déjà en ligne — à chaque passage pour les QSO récents (3 jours), une fois par jour pour tout le log ; rien n’est décoché en ligne. Le carnet se rafraîchit tout seul'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.87'),
    el('ul', {}, ['Carnet : clic droit sur une ligne = menu Fonctions comme Swisslog (Source des QSO\'s, Créer un groupe, Exporte les données, critères de recherche, Rafraîchit la liste, Imprime, Supprime, Edite, Place l\'indicateur QSL Envoyée, Rafraîchit les QSOs, réglages, Fenêtre autonome) ; la ligne cliquée est sélectionnée (la sélection multiple est gardée si on clique dedans)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.86'),
    el('ul', {}, ['Page de connexion : l’indicatif s’écrit tout seul en majuscules (Se connecter et S’inscrire), avec la mention « en majuscules, ex. ON6DP » ; rappel que le mot de passe tient compte des majuscules et minuscules (7 langues)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.85'),
    el('ul', {}, ['Guide de l’utilisateur (7 langues) mis à jour : transceiver à 2 VFO (choix du VFO, split TX / RX, VFO grisé, TX 1 / TX 2, A ⇄ B), Club Log avec Token (envoi, DXCC, confirmations, colonnes CLUBLOG_TX / RX, quotas), LoTW / eQSL (Arrêt, rafraîchissement, Page Request Limit)', 'Traductions des nouvelles fenêtres et options (transceiver, Club Log, eQSL)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.84'),
    el('ul', {}, ['Outils › Club Log › Obtenir les confirmations Club Log : les QSO trouvés aussi dans le log du correspondant (« matches » de Club Log, à 15 minutes près) sont cochés CLUBLOG_RX ; avec le Token Club Log'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.83'),
    el('ul', {}, ['Carnet : colonnes CLUBLOG_TX (QSO envoyé à Club Log) et CLUBLOG_RX (reçu / confirmé par Club Log, à cocher à la main), à droite de LOTW_Statut ; un clic coche ou décoche, comme LOTW_TX. CLUBLOG_TX se coche tout seul à chaque envoi vers Club Log'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.82'),
    el('ul', {}, ['Club Log : un token (cl_…) collé par erreur dans « Clé API » ou « Mot de passe » est reconnu et utilisé comme token'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.81'),
    el('ul', {}, ['Télécharger vers Club Log : le journal indique si l’envoi se fait avec le Token (nouvelle API) ou, faute de Token enregistré, avec l’ancienne méthode'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.80'),
    el('ul', {}, ['Club Log : nouvelle API avec Token (cl_…, créé dans Club Log › Settings › API) — champ « Token Club Log » dans Options › Carnets de trafic en ligne › CLUBLOG ; envoi en temps réel, envoi en lot par paquets de 100 QSO (1 requête par paquet) et définition du DXCC par 100 indicatifs à la fois ; quotas Club Log respectés (60 / minute, 500 recherches / jour, 10 000 envois / jour) ; un token refusé coupe l’envoi automatique'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.79'),
    el('ul', {}, ['Club Log : au premier refus (HTTP 403) d’un envoi en temps réel, l’envoi automatique vers Club Log est désactivé, comme Club Log le demande aux programmes (pour ne pas faire bloquer l’adresse du serveur) ; à recocher dans Options › Carnets de trafic en ligne › CLUBLOG une fois les identifiants corrigés'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.78'),
    el('ul', {}, ['Club Log : un refus (HTTP 403) affiche un message clair (e-mail, mot de passe d’application, clé API, ou adresse du serveur bloquée) au lieu de la page HTML ; la définition du DXCC s’arrête au premier refus pour ne pas faire bloquer le serveur par Club Log'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.77'),
    el('ul', {}, ['LoTW / eQSL : le carnet se rafraîchit tout seul à la fin de chaque synchronisation, aussi pour la synchronisation automatique (confirmations toutes les X heures) et pour l’envoi par TQSL du PC — plus besoin de rafraîchir à la main'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.76'),
    el('ul', {}, ['Synchronisation eQSL : « Démarrer sync » fait l’étape choisie et toutes les suivantes (avant : seulement « Obtenir les QSLs eQSL », puis plus rien) — comme « Synchronisation eQSL » quand la 1re étape est choisie'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.75'),
    el('ul', {}, ['Synchronisation eQSL : les dates « QSOs depuis » et « QSO jusqu’au » se remplissent toujours ; choisir une date décoche « Obtenir les QSL seulement depuis la dernière synchronisation » (avant : champs bloqués sans que ce soit visible)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.74'),
    el('ul', {}, ['Listes d’erreur (LoTW, eQSL, importation) : l’heure s’affiche 20:06:00 au lieu de 200600'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.73'),
    el('ul', {}, ['Obtenir les QSOs LOTW : message clair quand LoTW répond « Page Request Limit » (une demande précédente est encore en cours chez LoTW) ; délai porté à 15 minutes pour les gros rapports ; sans date « Confirmations depuis le », reprise de la dernière confirmation LoTW du carnet (moins 7 jours) au lieu de 1990 ; en automatique, nouvel essai 30 minutes après un échec'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.72'),
    el('ul', {}, ['LoTW automatique : le programme de synchronisation du PC signe et envoie à LoTW, avec TQSL et le certificat du PC, les QSO pas encore « LOTW envoyé » à partir d’une date choisie, puis ils sont marqués « LOTW envoyé » (Uploaded) ; réglage dans Outils › Synchronisation LOTW › Configuration › Automatique, avec l’état du dernier envoi',
      'LoTW automatique : téléchargement et import des confirmations toutes les X heures sur le serveur (identifiant / mot de passe LoTW de la Configuration)',
      'Programme du PC (version 2) : signature LoTW avec TQSL, et mise à jour automatique depuis le serveur ; Fichier › Synchroniser avec Swisslog (PC) › « Programme seul (mise à jour) » pour remplacer l’ancien sans changer de clé'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.71'),
    el('ul', {}, ['Synchronisation LOTW / eQSL : en rouvrant la fenêtre pendant une synchronisation, son journal s’affiche et « Arrêt » est actif (avant : « Une synchronisation est déjà en cours » sans pouvoir l’arrêter)',
      '« Arrêt » interrompt vraiment le téléchargement en cours (LoTW, eQSL) ou TQSL, au plus tard après 3 secondes ; une synchronisation bloquée depuis 30 minutes est abandonnée d’elle-même'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.70'),
    el('ul', {}, ['Transceiver en split (le VFO d’émission n’est pas le VFO choisi) : « TX » en rouge sur le VFO qui émet et « RX » en vert sur celui qui reçoit, dans la barre d’outils et dans l’Interface Transceiver ; hors split, pas d’étiquette',
      'Transceiver : l’afficheur 2 (VFO B / SUB) devient gris quand le récepteur SUB est coupé sur le TRX (réception simple) ; pareil pour l’afficheur 1 si le MAIN est coupé (commande FR des Yaesu FTDX101 / FTX-1)',
      'TX 1 / TX 2 : seulement les commandes FT2 / FT3 (choix de l’émetteur MAIN / SUB) ; FT0 / FT1, qui allument ou éteignent l’émetteur sur le FTDX101, ne sont plus envoyées'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.69'),
    el('ul', {}, ['Transceiver : le cadre du VFO choisi est maintenant rouge et plus épais (plus visible)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.68'),
    el('ul', {}, ['Transceiver à 2 VFO : un clic sur l’afficheur 1 ou 2 (barre d’outils ou Interface Transceiver) choisit le VFO ; son cadre devient vert, l’autre reste gris ; la fréquence du VFO 2 a la même police et la même taille que le VFO 1. Les boutons de mode, la bande et la carte de bande règlent le VFO choisi, et c’est sa fréquence qui suit dans l’Ajout de QSO. Double-clic sur l’afficheur : Interface Transceiver',
      'Interface Transceiver : boutons TX 1 / TX 2 (VFO d’émission, split), A ⇄ B (échange des VFO) et A → B (copie du VFO A dans le B)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.67'),
    el('ul', {}, ['Interface Transceiver : le VFO B / SUB (2) est à droite du VFO A (1), sur la même ligne'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.66'),
    el('ul', {}, ['Transceiver à 2 VFO (FTDX101, FTDX10, FT-710, FTX-1…) : afficheur « 2 » avec la fréquence, le mode et le S-mètre du VFO B / SUB dans la barre d’outils et dans l’Interface Transceiver ; « TX » marque le VFO qui émet (split). Option « 2 VFO » dans la configuration du transceiver (cochée par défaut ; l’afficheur 2 n’apparaît que si le TRX répond)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.65'),
    el('ul', {}, ['Transceiver : les boutons de mode (USB, LSB, CW-U, CW-L, AM, FM, DATA-U, DATA-L, RTTY-U, RTTY-L, DATA-FM, D-FM-N) et le choix de la bande sont aussi dans la barre d’outils, sur la ligne de la fréquence, du S-mètre et de l’heure ; ils apparaissent quand le TRX est connecté, le mode actif est en bleu'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.64'),
    el('ul', {}, ['Guide de l’utilisateur (Aide › Contenu, et https://swisslog.on6dp.be/guide) dans les 7 langues : français, nederlands, english, deutsch, español, italiano, português — il s’ouvre dans la langue choisie, boutons de langue en haut du sommaire ; mis à jour avec la synchronisation du PC (installation, 2 PC en réseau, changement de PC, clé), la recherche des QSO en double, le choix des références, les numéros de membre, le filtre par lettre, les pages et la touche Suppr',
      'Fenêtres traduites : recherche des QSO en double, synchronisation avec Swisslog (PC), comptes des utilisateurs, aide impression QSL, choix des références, mise à jour automatique des données',
      'Transceiver : la fréquence de la barre d’outils est plus grande et en gras (10 102,61, comme l’Interface Transceiver) ; un clic dessus ouvre l’Interface Transceiver',
      'Transceiver : Options › Interface Transceiver propose aussi « Afficher / connecter le transceiver » (comme Affiche › Interface Transceiver), et la configuration a un bouton « OK + Connecte le TRX »',
      'Transceiver : le port choisi est retenu ; sur ce PC, le log se reconnecte tout seul au démarrage et quand le câble USB est rebranché (⛔ Déconnecte arrête la reconnexion automatique). Message plus clair si le port est déjà pris (Swisslog, WSJT-X…)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.63'),
    el('ul', {}, ['QSO en double créés par la synchronisation du PC : chaque copie est appariée à son QSO d’origine (le plus proche dans le temps) ; option « Garder le mode précis de Swisslog » : PSK31, PSK63, PSK125… remplace le mode général PSK du QSO gardé (qui garde ses statuts LoTW / eQSL / QSL), puis la copie est supprimée', 'Synchronisation du PC : quand un QSO est déjà en ligne avec un mode général (PSK) et que Swisslog a le mode précis (PSK63…), ce mode précis est repris dans le QSO en ligne'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.62'),
    el('ul', {}, ['Fonctions › Supprime › Rechercher / supprimer les QSO en double : même indicatif, date, bande (et mode), heure identique ou à quelques minutes près ; liste des doubles, groupes « QSO en double » / « … à supprimer » à voir dans le carnet, puis suppression des exemplaires en trop (on garde de préférence celui qui n’a pas été ajouté par la synchronisation du PC)',
      'Synchronisation avec Swisslog (PC) : comparaison souple pour ne plus recopier un QSO déjà présent — même indicatif, date et bande, heure à 2 minutes près, mode ignoré (avant : il fallait exactement la même heure et le même mode, d’où des QSO en double)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.61'),
    el('ul', {}, ['Programme de synchronisation PC : lecture de la base Swisslog par paquets de 1000 QSO avec progression affichée (« 3000 / 165320 … ») — avant, tout le log était lu d’un coup, très long et trop lourd en mémoire'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.60'),
    el('ul', {}, ['Synchronisation avec Swisslog (PC) : correction « Syntax error (missing operator) in query expression BAND » (BAND et MODE sont des mots réservés d’Access) ; le programme affiche le message du serveur en cas d’erreur (clé invalide…)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.59'),
    el('ul', {}, ['Assistance › Imprime les Cartes QSL, page 2 « Imprimer les cartes QSL » comme Swisslog : à gauche la marche à suivre, 1) rapport QSL, 2) Imprimer (QSO sélectionnés ou tous), 3) Place QSL Env. ; à droite le groupe « QSL Print intern » (clic, Ctrl+clic, Maj+clic). Page 3 « Il y a déjà des QSO’s sélectionnés » : Fin ou Conserver (la sélection est reproposée à la prochaine ouverture)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.58'),
    el('ul', {}, ['Onglet Station : sous la liste des clubs, un message dit si les listes de membres ne sont pas encore chargées (et lesquelles), ou si l’indicatif n’est membre d’aucun club'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.57 / 1.56'),
    el('ul', {}, ['Ajout / Edition de QSO, onglet QTH : bouton ▾ à côté de chaque statistique (POTA, SOTA, WCA, ILLW, DME…) — liste des références de sa table d’information, d’abord celles du pays du QSO, avec recherche par référence ou par nom ; un clic la met dans le QSO. En tapant 2 caractères ou plus dans la case (ex. « BE- » pour POTA), la liste des références qui commencent ainsi s’ouvre sous la case : ↓ ↑ puis Entrée, ou clic'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.55'),
    el('ul', {}, ['Carnet : touche Suppr = supprimer le ou les QSO sélectionnés (avec confirmation), comme Fonctions › Supprime › Supprime les QSOs sélectionnés'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.54'),
    el('ul', {}, ['Carnet : navigation par pages à côté de « Page x / y » — ⏮ première, ◄ précédente, numéro de page à taper (Entrée), ► suivante, ⏭ dernière ; touches Page préc. / Page suiv. du clavier'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.53'),
    el('ul', {}, ['Carnet : les boutons A…Z / 0…9 n’affichent plus que les QSO dont la colonne de tri commence par ce caractère (ex. J : seulement les indicatifs en J) ; le bouton choisi est en rouge, un 2e clic réaffiche tout. Pour les colonnes numériques (N° record, date, fréquence), le bouton saute toujours au premier QSO'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.52'),
    el('ul', {}, ['Numéros de membre des clubs : après une mise à jour des listes (Outils › Mettre à jour information de diplômes, ou la mise à jour automatique de nuit), ils sont recopiés tout seuls dans les QSO et les fiches Callbook — visibles dans l’onglet Station de l’Ajout / Edition de QSO', 'Fichier › Synchroniser avec Swisslog (PC) : synchronisation dans les deux sens avec Swisslog sur le PC — petit programme Windows à télécharger (clé personnelle) : nouveaux QSO de la base Swisslog envoyés au log en ligne sans doublon, QSO du log en ligne déposés en fichier ADIF à importer dans Swisslog ; toutes les X minutes'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.51'),
    el('ul', {}, ['E-mail d’essai : choix de l’adresse de destination et réponse du serveur d’envoi affichée (ex. « 250 Ok: queued as … »)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.50 / 1.49'),
    el('ul', {}, ['Comptes des utilisateurs › Réglages : le champ Serveur est prérempli avec send.one.com (avant, le texte gris n\'était qu\'un exemple, le champ restait vide) ; boutons Enregistrer et E-mail d\'essai dans la barre du bas (plus coupés par la ligne)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.48'),
    el('ul', {}, ['Page de connexion et log : la traduction automatique du navigateur (Chrome / Edge) est désactivée — elle changeait « Connexion » en « Rapport » et « S’inscrire » en « Registre » ; le log a ses propres langues (boutons de langue)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.47'),
    el('ul', {}, ['Mise à jour automatique des données Swisslog chaque nuit vers 03:30 : quand swisslogforwindows.com publie une nouvelle table des pays ou une nouvelle base des statistiques (avec les listes de membres / références), elles sont rechargées et un e-mail est envoyé à l’administrateur ; réglage et bouton « Mettre à jour maintenant » dans Aide › Nouveautés de la version. Les logs des inscrits reçoivent ces données à leur ouverture (leurs statistiques privées sont gardées)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.46'),
    el('ul', {}, ['Comptes des utilisateurs : e-mail à l’administrateur (on6dp@on6dp.be par défaut) quand une inscription attend son accord ; un compte sans aucune activité depuis 30 jours (réglable) est suspendu, l’inscrit et l’administrateur reçoivent un e-mail ; « Réactiver » le remet en service'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.45'),
    el('ul', {}, ['Page de connexion : « Se connecter » ou « S’inscrire ». Inscription avec indicatif, nom, e-mail, locator, mot de passe et captcha ; confirmation par e-mail puis accord de l\'administrateur. Chaque inscrit reçoit son propre log, séparé des autres',
      'Options › Comptes des utilisateurs (inscriptions) : accepter, refuser, désactiver, changer le mot de passe, supprimer ; réglages des inscriptions et du serveur d\'envoi des e-mails (SMTP)', 'Nom : « SWISSLOG Web » au lieu de « SWISSLOG pour le Web »'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.44'),
    el('ul', {}, ['Outils › Mettre à jour information de diplômes (internet) : une ligne par liste de membres / références (30MDG, AGCW, ARLHS, FT8DMC, HSC…) et « Mise à jour COMPLÈTE » ; barre de progression « Importation de la liste des membres … vers la base » comme Swisslog. Les listes viennent de la dernière base des statistiques publiée par Swisslog (Swlstat.zip)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.43'),
    el('ul', {}, ['Ajout / Edition de QSO, onglet QTH : la liste des statistiques (diplômes) dépend du pays du QSO, comme Swisslog — par ex. JCG, JIIA, WAKU pour une station japonaise — d\'après la base des statistiques (champs P_DIPL)',
      'Onglet Station : numéro de membre des clubs (AGCW, EPC, FT8DMC, NDG…) repris des tables d\'information quand la fiche Callbook ne l\'a pas'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.42'),
    el('ul', {}, ['Traduction des fenêtres dans les 7 langues de la page de connexion (anglais, allemand, espagnol, italien, portugais, néerlandais) : titres, libellés, boutons, messages et bulles d\'aide'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.41'),
    el('ul', {}, ['Outils › Résoudre les conflits de champ de statistique : statistiques privées sur un champ d\'une statistique standard, champ proposé, « Modifier champ » déplace les valeurs des QSO concernés — le menu Outils est complet'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.39'),
    el('ul', {}, ['Pour experts seulement › Définir DXCC dans le Callbook et Ajouter les entrées QSL Manager : fenêtres de progression comme Swisslog'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.37'),
    el('ul', {}, ['Outils › Pour experts seulement : Ouvrir Stat BD, Ouvre la table des pays, Exécuter le script SQL (choix du fichier .sql comme Swisslog), Définir DXCC dans le Callbook, Ajouter les entrées QSL Manager'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.35'),
    el('ul', {}, ['Outils › Simulation Date / Heure : Manuel, Automatique (Pas / Intervalle) ou Temps réel, pour saisir un log papier ; « ⏱ SIMULATION » en rouge dans la barre de titre tant qu\'elle est active'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.34'),
    el('ul', {}, ['Outils › Rafraîchit la connexion de la base de données : rouvre le carnet, relit la configuration, la base des statistiques et la table des pays (après une modification faite en dehors du log)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.33'),
    el('ul', {}, ['Outils › Mise à zéro du compteur de BD : après suppression des derniers QSO, le prochain QSO reprend le numéro qui suit le plus grand N° existant'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.32'),
    el('ul', {}, ['Outils › Séquencer à nouveau les QSOs : avertissement Oui / Non, fenêtre de progression « Les QSOs sont à nouveau séquencés » puis « La table du Carnet de trafic a été triée avec succès ! » comme Swisslog ; les QSO des diplômes (Administration des diplômes) suivent la renumérotation'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.29'),
    el('ul', {}, ['Outils › Définir DME de DCE, DEE, DEFE, DMVE, DMVEA, DVGE et EA PUENTES (colonne DME des tables INF_…) et Définir TPEA et Région de DME (INF_DME : TPEA → Région, PROVINCIA → Sous-région)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.28'),
    el('ul', {}, ['Outils › Créer / Modifier définitions de diplôme : « Créer / Modifier diplôme » (Nom, Descr, Stat., Modes, Bandes dont 5Band / Challenge, Mes QTH\'s, options d\'affichage ; Supprime, Nouveau, Sauve ; diplômes standard en lecture seule)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.27'),
    el('ul', {}, ['Outils › Administration des diplômes : « Sélectionner un diplôme » (Privé / Standard) et fenêtre d\'administration (Sélectionner QSOs pour diplôme, Organiser les QSOs avec Soumis / Crédité / Rejeté / Supprimer, Statistique Contacté / Attendu / Totaux, Rapports) ; reprise des diplômes de Swisslog : sudo node tools/import-awards.js /home/on6dp/on6dp.sqlite'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.26'),
    el('ul', {}, ['Outils › Diplômes des Châteaux : WCA → références DCE, DCI, DCFP, DFCF, DMHP, BCA (et l\'inverse) d\'après la table INF_WCA (WCA / HOME_REF)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.25'),
    el('ul', {}, ['Outils › Diplômes des Châteaux : sous-menu comme Swisslog (Définir DCE, DCI, DCFP, DFCF, DMHP et BCA de WCA ; Définir WCA de …)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.24'),
    el('ul', {}, ['Outils › Mise à jour de la table des pays : comme la base des statistiques, le serveur télécharge Swlctry.zip sur swisslogforwindows.com et remplace la table des pays de Swisslog (l\'ancienne est gardée) ; date de la dernière version dans le menu'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.23'),
    el('ul', {}, ['Outils › Mise à jour de la base de données statistiques : le serveur télécharge Swlstat.zip sur swisslogforwindows.com et remplace la base des statistiques (vos statistiques privées sont gardées) ; la date de la dernière version s\'affiche dans le menu ; à la fin, message Information puis rechargement du log (au lieu du redémarrage de Swisslog)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.22'),
    el('ul', {}, ['Outils › Table Information › Attribue les tables d\'information : « Table Information pour champs » (C_SP1…20, L_SPEZ, P_DIPL_1…30 → table INF_…), gardé par carnet'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.21'),
    el('ul', {}, ['Outils › Table Information › Export / Import / Edition : choix de la table INF_…, grille éditable avec navigateur (premier, précédent, suivant, dernier, insérer, supprimer, enregistrer, annuler, rafraîchir), recherche, Exporter (CSV) et Importe'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.20'),
    el('ul', {}, ['Mise à jour des QSO\'s basés sur la statistique du call : comme Swisslog, seules les statistiques dont la table d\'information existe sont listées'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.19'),
    el('ul', {}, ['Outils › Table Information › Création / Supprime : « Création d\'une table d\'Information » (source délimitée, Développe, Test en cours, Création, Efface ; onglets Définitions, SQL, Erreur)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.18'),
    el('ul', {}, ['Outils › Mise à jour des QSO\'s basés sur la statistique du call : membres (AGCW, DIG, HSC, SKCC, CWOPS, FISTS…) repris des tables d\'information INF_… dans les QSO et les fiches Callbook'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.17'),
    el('ul', {}, ['Outils › Club Log › Définir le DXCC à partir de Club Log : avertissement puis « Définition du DXCC à partir de Club Log » (Tous / jamais traités / fourchette de date, liste des corrections, Sauver dans le fichier) — clé API Club Log requise'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.16'),
    el('ul', {}, ['Outils › Club Log, HAMLOG, HAMQTH, HRDLOG, QRZ › Télécharger le log : fenêtres « Télécharger vers … » (Détails, Traitement) ; seuls les QSO pas encore envoyés partent et sont marqués envoyés (comme les envois en temps réel)', 'Outils › Export de log vers WSJT-X/JTDX : indicatif, sélection des modes, enregistrement de wsjtx_log.adi dans le répertoire choisi', 'Outils › Définit les groupes de QSOs : fenêtre « Sélection d\'un groupe de QSOs »'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.15'),
    el('ul', {}, ['Outils › Synchronisation LOTW : « Opérations LOTW » comme Swisslog (étapes Obtenir / Importer les QSOs LOTW, Exporter, Signer, Téléchargement vers LOTW, Statut ; onglets Configuration, Fichiers, Liste d\'erreur, Liste des QSL). Signature : TQSL sur le serveur s\'il est installé, sinon fichier à signer avec TQSL sur le PC', 'Outils › Synchronisation eQSL : Obtenir les QSLs eQSL, Téléchargement vers eQSL, Importer, Terminé ; seulement les confirmées / depuis la dernière synchronisation'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.14'),
    el('ul', {}, ['Outils › Enregistre les cartes QSL comme Swisslog : panneau au-dessus du carnet (Indicatif, Recherche Date, champs du QSO, Action QSL, QSL CardNr, QSL Reçue / Envoyée) ; Entrée ou F10 enregistre ; onglet Règles QSL'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.13'),
    el('ul', {}, ['Aide › Guide de l\'utilisateur : ouvre le guide public (https://swisslog.on6dp.be/guide) dans un nouvel onglet'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.12'),
    el('ul', {}, ['Langues : le néerlandais (Nederlands) est ajouté — page de connexion, menus, barre d\'état, Options › Langue', 'Guide de l\'utilisateur public : https://swisslog.on6dp.be/guide (lien sur la page de connexion, sans mot de passe)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.11'),
    el('ul', {}, ['Aide › Contenu : nouveau guide de l\'utilisateur complet avec sommaire (19 chapitres), imprimable dans un onglet', 'Langues : boutons de langue sur la page de connexion (Français, English, Deutsch, Español, Italiano, Português) ; la page de connexion, les menus et la barre d\'état s\'affichent dans la langue choisie (Options › Langue aussi) — les fenêtres suivront'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.10'),
    el('ul', {}, ['Aide › Nouveautés dans Version 5.118 : « Nouvelles et historique » de SWISSLOG pour Windows, lues chaque jour sur swisslogforwindows.com par le VPS ; une nouvelle version de Swisslog est signalée au démarrage (à ajouter au log web)', 'Aide › Nouveautés du log web : cette liste'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.09'),
    el('ul', {}, ['Aide › Information… : fenêtre « A propos » comme Swisslog (onglets Version, Enregistrement avec Ajoute l\'enregistrement, Crédits)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.08'),
    el('ul', {}, ['Aide › Home Page SWISSLOG ouvre https://swisslogforwindows.com et Forum SWISSLOG ouvre https://www.swisslogforwindows.com/forum/'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.06'),
    el('ul', {}, ['Fenêtre › Réduit tout : toutes les fenêtres et le carnet deviennent de petites icônes en bas à gauche, comme Swisslog (□ ou double-clic pour restaurer)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.05'),
    el('ul', {}, ['Affiche › Interface Rotor : pupitre comme Swisslog (flèches, arrêt, AZ en afficheur rouge, azimut à atteindre + Entrée) ; commande des rotors Yaesu GS-232A/B branchés sur le PC (Options › Interface Rotor › Rotor 1 › Début)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.04'),
    el('ul', {}, ['Assistance › Imprime les Cartes QSL : assistant « Aide impression QSL », page Sélection de QSO\'s (dates, QSL reçue/envoyée, LOTW, eQSL, Mon QTH, Action QSL, Mode, Bande) puis liste des QSO sélectionnés'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.03'),
    el('ul', {}, ['Configuration eQSL : champs alignés'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.02'),
    el('ul', {}, ['Réglages UDP WSJT-X / JTDX : les titres « Principale » et « SEULEMENT les requêtes… » sont au-dessus des cadres bleus'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.01'),
    el('ul', {}, ['Petite marge à gauche et à droite dans les fenêtres ; champs moins longs dans les fenêtres simples (ex. Interface Transceiver : configuration)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 1.00'),
    el('ul', {}, ['Options › Sauve le bureau… / Rappelle le bureau… : bureaux nommés (« Sauve les propriétés du bureau », « Sélectionner le bureau SVP » avec Défaut)', 'Options › Statistiques actives : liste des statistiques à contrôler lors de l\'introduction d\'un nouveau QSO (Tout activer, Tout désactiver)', 'Options › Activer le réseau : avertissement Oui / Non avant activation'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.99'),
    el('ul', {}, ['Options › Sauve le bureau en quittant (case à cocher) : le bureau est aussi sauvé quand on ferme l\'onglet ou le navigateur'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.98'),
    el('ul', {}, ['Options › Carnets de trafic en ligne comme Swisslog (CLUBLOG, eQSL, HAMLOG, HAMQTH, HRDLOG, QRZ, UDP) : chaque nouveau QSO est envoyé automatiquement ; mots de passe et clés restent sur le serveur ; HRDLOG « Statut sur l\'air » quand le CAT est connecté', 'Transférer les nouveaux QSO vers QSOMAP.COM : case à cocher ; lignes Packet supprimées', 'Options › Sauve les propriétés des fenêtres… : « Sauve les propriétés de la fenêtre » active (Défaut, Nouveau, Supprime, Description)', 'Options › Couleur de fond d\'écran et Couleurs Windows (barre de titre de la fenêtre active) : boîte « Couleurs » comme Windows (couleurs de base et personnalisées)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.97'),
    el('ul', {}, ['WSJT-X / JTDX / MSHV / JS8Call Réglages UDP comme Swisslog : Principale (Actif, adresse, port, Redirection vers un autre programme) et 5 emplacements « SEULEMENT les requêtes de mise en log de QSO » (UDP, TCP pour le 1er)', 'Enregistrement en temps réel : les QSO mis en log par WSJT-X / JTDX / MSHV / JS8Call arrivent directement dans le carnet (doublons ignorés)', 'Digital Master 780 / N1MM : réception des QSO en UDP (port 12060), avec l\'avertissement de Swisslog si le port est déjà pris', 'Activer la liaison vers DX Atlas, Recherche des activateurs LLOTA et POTA : cases à cocher ; SIM PSK retiré du menu'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.96'),
    el('ul', {}, ['Options › Interface Modes Numériques : HamScope Options (5 options) ; MixW, FLDIGI, TrueTTY, MultiPSK Options (2 options et emplacement du programme)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.94'),
    el('ul', {}, ['Options › Interface Modes Numériques : HamScope, MixW, TrueTTY, FLDIGI, MultiPSK (le programme choisi est coché, fenêtre « HamScope Options »), Digital Master 780 / N1MM, JT65-HF HB9HQX Edition, WSJT-X / JTDX / MSHV / JS8Call Réglages UDP, SIM PSK'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.93'),
    el('ul', {}, ['Options › Interface Rotor › Rotor 1…4 : fenêtre « Interface contrôle Rotor » (interface, nom, départ automatique, port de communication, bandes gérées, Début / Arrêt)', 'Options › Interface Transceiver : 8 transceivers (FTX-1, GUOHETEC PMR-171, Transceiver 3…8), le transceiver actif est coché', 'Options › Interface CW : CWType, K1EL WinKeyer, CWGet, CW Skimmer, MRP40, SDC Skimmer, Aucun ; fenêtres CW Interface (CWType) et CW-GET Interface (CWGET) avec le fichier INI, Options CWSkimmer / MRP40 / SDC Skimmer (répertoire)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.92'),
    el('ul', {}, ['Options › Callbook CD / Bases de donnés Internet comme Swisslog : type de Callbook, base de données Internet (HAMQTH gratuit, QRZ, QRZCQ ; HamCall pas encore), identifiants (les mots de passe restent sur le serveur), proxy, temporisation ; onglet « Instruction de copie des champs » avec Copie automatique dans l\'Ajout de QSO', 'Options › Définitions QSL-Manager ; Options › Interface Rotor › Rotor 1…4 (à venir)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.91'),
    el('ul', {}, ['Options › Définir les polices de caractères pour toutes les fenêtres : boîte « Police » comme Windows (Police, Style, Taille, Effets Barré / Souligné / Couleur, Aperçu, Script ; ⟳ Polices du PC) ; Options › Police de caractère pour la fenêtre active : même boîte pour la seule fenêtre active ; Options › Couleur de fond d\'écran : sa propre fenêtre'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.90'),
    el('ul', {}, ['Options › Imprime / Affichage le 0 barré : fenêtre « Caractère utilisé pour le zéro barré » (case à cocher, valeur décimale — 216 = Ø —, caractère sélectionné)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.89'),
    el('ul', {}, ['Options › Langue : fenêtre « Sélectionne la langue » (Allemand, Anglais, Espagnol, Français, Italien, Portugais) ; le log web est pour l\'instant en français'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.88'),
    el('ul', {}, ['Fenêtre du carnet : largeur et hauteur réglables aussi par le bord droit et le bord du bas (ils s\'éclairent en bleu au survol), en plus du coin ◢'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.87'),
    el('ul', {}, ['La ligne « Groupe cible » n\'est plus là d\'office : elle apparaît avec Fonctions › Créer un groupe de QSO\'s ou Affiche › Groupe de QSOs, et ✕ (à gauche de la ligne) la cache'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.86'),
    el('ul', {}, ['La fenêtre « Affichage: Carnet de trafic » contient maintenant ses barres d\'outils (icônes du carnet et groupes de QSO), comme dans Swisslog : elles se déplacent avec le carnet réduit'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.85'),
    el('ul', {}, ['Affiche › Table de relations croisées (Ctrl+K) : reprend les définitions .PVT de Swisslog (📂) — champs des lignes (DXCC, Bande, Date, IOTA, Locator…), champ des colonnes (Bande, Mode, Continent…), valeur des cases (premier indicatif, nombre de QSL reçues…), colonnes de totaux, statistique DXCC / GRIDSQUARE / IOTA, liste de bandes ; 📝 Définition pour en créer ; impression et export CSV ; limite de 400 colonnes au lieu de l\'erreur « Too many crosstab column headers »', 'Affiche › Affichage rapide des statistiques (Ctrl+U) : Info statistique de l\'indicatif de la ligne sélectionnée', 'Carnet réduit (poignée ◢ ou Fenêtre › Carnet : moitié…) : il devient une fenêtre « Affichage: Carnet de trafic » que l\'on déplace par sa barre de titre ; ☐ ou double-clic = plein écran'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.84'),
    el('ul', {}, ['WinKeyer, 2e icône ⚙ « Réglages de Winkeyer de K1EL » : port, mode de manip (Iambic B / A, Ultimatic, Bug), mode Ultimatic, vitesse, point de commutation, pondération, pot min / max, délais PTT, temps intercalaire, Farnsworth, broche 5, espacements, inversion des pédales, échos, watchdog, vitesse par le pot, 1ère extension, compensation, rapport point/trait, tonalité locale, couleurs — envoyés au WinKeyer', 'WinKeyer, 3e icône 📝 « Editeur de macros CW » comme Swisslog : Nom de Macro, Raccourci (F1…F12), Répéter, Etiquette de bouton, Champs de variable (%CALL%, %MY_CALL%, %RSTS%, %MY_QTH%… et [L] = enregistre le QSO) ; macros CQ (F1), Reply (F2), QRZ (F3), TU + LOG QSO (F4, bouton 73)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.83'),
    el('ul', {}, ['Affiche › K1EL WinKeyer : manipulateur CW par le port USB du PC (Chrome / Edge) — Break-in, vitesse (curseur et mpm), Tune, effacer, boutons CQ / Reply / QRZ / 73 et liste Macros (CQ, QRZ, Reply, TU + LOG QSO qui enregistre le QSO ; variables {MYCALL}, {CALL}, {RST}, {NAME}, {LOG}…), zones « Entrée CW » et « Echo CW Winkeyer » ; Échap vide le tampon'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.82'),
    el('ul', {}, ['Affiche › S-Meter (case à cocher) : petit S-mètre à côté de l\'afficheur de fréquence, lu sur le transceiver 1 par le CAT ; décoché, il ne s\'affiche pas'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.81'),
    el('ul', {}, ['Affiche › Carte du Monde (« Mappemonde ») : projection sphérique (on la tourne à la souris), azimutale équidistante centrée sur le QTH, plate, Mercator ou naturelle ; frontières des pays, nuit et ligne grise en direct, méridiens ; DXCC\'s par bande (vert confirmé, jaune contacté, rouge pas contacté), carrés QTH Locator contactés, filtre Modes, spots du DX-Cluster ; clic = chemin (grand cercle) avec Azimut et Distance, échelle en km ; Objets (Pays, DXCC, Locators, Spots : clic = centrer)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.80'),
    el('ul', {}, ['Affiche › Interface Transceiver : pilotage du transceiver 1 (FTX-1 et autres Yaesu récents) par le port USB du PC, depuis Chrome / Edge — fréquence, mode, S-mètre ; boutons USB, LSB, CW-U, CW-L, AM, FM, DATA-U, DATA-L, RTTY-U, RTTY-L, DATA-FM, D-FM-N ; choix de bande ; ⬇ reporte QRG et mode dans l\'Ajout de QSO ; la Carte de bande (CAT) et les spots règlent le TRX ; Options › Interface Transceiver › Configuration'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.79'),
    el('ul', {}, ['Fenêtre de contrôle Telnet comme Swisslog : onglets « Serveurs actifs » (console de la connexion) et « Serveurs disponibles » (Type, Départ autom., Nom, Host, Description, Port, AltHost) ; Connecte, Déconnecte, Edite, Ajoute, Supprimer ; cocher Départ autom. ou double-cliquer un serveur y connecte le log'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.78'),
    el('ul', {}, ['Affiche › Carte de bande WSJTX / JTDX / MSHV : le serveur reçoit en UDP les décodages de WSJT-X, JTDX ou MSHV (Réglages → Compte rendu → Serveur UDP = adresse du log, port 2237) ; titre « Programme: Actif / Inactif », choix du programme, échelle audio en Hz, stations décodées à leur fréquence audio (CQ surlignés, couleurs DXCC, SNR), flèches Rx DF (rouge) et Tx DF (verte), zoom, double-clic = Ajout de QSO avec la QRG exacte', 'Menu Affiche : ligne « Fenêtre moniteur packet » retirée'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.77'),
    el('ul', {}, ['Carte de bande : indicatifs en gras (un nouveau DXCC un peu plus gras)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.76'),
    el('ul', {}, ['Toutes les fenêtres : poignées de taille bien visibles — coin en bas à droite, bord droit et bord du bas — pour agrandir ou rétrécir (en plus de les déplacer par la barre de titre) ; la Carte de bande peut devenir très étroite ou très large'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.75'),
    el('ul', {}, ['Affichage du carnet réductible : glisser la poignée ◢ en bas à droite du carnet pour le rétrécir (en largeur et en hauteur) et laisser la place au DX-Cluster, à la Carte de bande… ; double-clic sur la poignée ou Fenêtre › Carnet : plein écran pour revenir ; Fenêtre › Carnet : moitié gauche / deux tiers à gauche ; la taille est gardée'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.74'),
    el('ul', {}, ['Affiche › Carte de bande comme Swisslog : boutons de bande 1.8 … 432, CAT (un clic sur un indicatif règle la QRG — celle du log tant que l\'interface transceiver n\'existe pas), échelle des fréquences, indicatifs du DX-Cluster à leur QRG (traits de rappel quand ils se serrent), flèche rouge = QRG courante ; rouge = nouveau DXCC, orange = nouvelle bande, bleu = pas encore confirmé ; zoom (boutons ou Ctrl+molette), âge des spots ; clic = infos, double-clic = Ajout de QSO ; fenêtre autonome ⧉'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.73'),
    el('ul', {}, ['Options pour l\'ajout de QSO\'s : fenêtre plus large et plus haute (onglets sur une ligne, sans retours à la ligne ni ascenseur, OK / Annuler toujours visibles)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.72'),
    el('ul', {}, ['Fenêtres d\'ajout et d\'édition de QSO agrandissables (coin en bas à droite, ou ☐) : la partie des onglets s\'agrandit avec la fenêtre ; la taille est gardée'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.71'),
    el('ul', {}, ['Fenêtre QSO, onglet Nouv.QSOs (QSO du jour) : même quadrillage que Préc.QSOs'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.70'),
    el('ul', {}, ['Information QSL : cases reçues (S/C, S/L, S/E, S/LE, S/CL, S/CLE…) en vert au lieu de bleu'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.69'),
    el('ul', {}, ['Information QSL (onglet QSL-Info) : S = QSL envoyée ; reçue C = carte QSL, L = LoTW, E = eQSL — ex. S/C, S/L, S/E, S/LE'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.68'),
    el('ul', {}, ['Fenêtre QSO, onglet Callbook comme Swisslog : la fiche QRZ.com de l\'indicatif se charge d\'elle-même (« Indicatif trouvé dans QRZ » / « Indicatif: N\'existe pas ») — Nom / QTH, Etat, CP, IOTA, Comté, Longitude, Latitude, QTH-Locator, Fuseau horaire, Pays DXCC, Pays Postal, Date naissance, Area-Code, Classe Licence, Date expir., e-mail, URL, QSL Info ; Copie (champs vides du QSO), Copie tout, Arrêt / Reprise de la recherche automatique, bouton QRZ'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.67'),
    el('ul', {}, ['Fenêtre QSO, onglet Mon QTH comme Swisslog : « QTH courant » de votre station (Abréviation QTH, Indicatif, Nom opérateur, Indicatif de l\'opérateur, QTH, QTH-Locator, Longitude, Latitude, Diff. heure UTC, Station LOTW, eQSL Nick) ; plusieurs QTH possibles (Nouveau / Enregistre / Supprime), le QTH choisi sert aux QSO suivants et est noté dans le QSO'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.66'),
    el('ul', {}, ['QO-100 par défaut : tout QSO avec une QRG ≥ 2 400 000 reçoit SAT_MODE = SAT et SAT_NAME = QO-100 quand ces champs sont vides — automatiquement pour les QSO déjà dans le carnet (à l\'ouverture), les nouveaux, les modifiés et les importés'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.65'),
    el('ul', {}, ['Carnet : filtre ▾ des colonnes comme Swisslog — (Tout), (Personnaliser…) et la liste des valeurs avec leur nombre de QSO ; on tape pour chercher. Colonne Date : un jour (JJ/MM/AAAA), un mois (MM/AAAA), une année ou une période Du / Au. Colonne Indicatif : un indicatif choisi dans la liste, ou le début tapé (F5*, *\/P…)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.64'),
    el('ul', {}, ['Carnet : largeur des colonnes réglable en glissant le bord droit du titre (double-clic : largeur automatique), gardée aussi pour chaque recherche .spq'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.63'),
    el('ul', {}, ['Onglet QSL-Info : la date mise d\'office est toujours la date du QSO (case cochée sans date, ou case que l\'on coche) ; idem pour les cases du carnet'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.62'),
    el('ul', {}, ['Fenêtre QSO, onglet Préc.QSOs : lignes de séparation entre colonnes et lignes, colonnes QSL_RX et LOTW_RX'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.61'),
    el('ul', {}, ['Fenêtre QSO › Fonctions › Options (Ctrl+O) : « Options pour l\'ajout de QSO\'s » comme Swisslog — Ajout de QSO\'s (saisie en temps réel, champs satellite, QSO en double par couleur ou message, mode d\'après la QRG, couleur de l\'indicatif au 1er QSO, N° RST incrémenté, contrôle de l\'indicatif, RST standard), Règles QSL (Action QSL d\'office selon 1er QSO / 1er dans la bande / 1er dans le mode / autres, avec ou sans QSL-Manager), Action QSL (liste modifiable), Séquence d\'entrée (ordre de la touche Tab), Panneau Membership (clubs montrés dans l\'onglet Station)', 'Fenêtres QSO : intitulés des champs en gras'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.60'),
    el('ul', {}, ['Ajout / édition de QSO, onglet Station comme Swisslog : fiche Callbook de la station (Indicatif, QSL-Manager, Nom, Home-QTH, Home-DXCC, Commentaires, Adresse avec Récupère adresse) et, à droite, les statistiques de membres (30MDG, AGCW, CWOPS, FISTS…) ; repères MEMBERSHIP, LoTW, eQSL AG ; la fiche est enregistrée avec le QSO', 'Indicatif, locator et opérateur de votre station passent dans l\'onglet Mon QTH', 'Edition de QSO › Fonctions comme Swisslog : Options, Tourne l\'Antenne (SP / LP), Imprime le QSO (Ctrl+Q), Fenêtre fille, Toujours en premier plan (coché d\'office)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.59'),
    el('ul', {}, ['Outils › Compléter les QSO QO-100 : tous les QSO avec une QRG ≥ 2 400 000 reçoivent SAT_MODE = SAT et SAT_NAME = QO-100 (après confirmation) ; à la saisie, une QRG ≥ 2 400 000 remplit d\'office Mode prop. = SAT et Nom satel. = QO-100'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.58'),
    el('ul', {}, ['Ajout / édition de QSO : la partie basse des onglets est plus haute — la ligne QSL-Manager / WWFF de l\'onglet QTH est de nouveau visible'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.57'),
    el('ul', {}, ['Ajout / édition de QSO, onglet QSL-Info comme Swisslog : cadres Carte QSL (Action QSL, No de carte), LOTW (Statut, Crédits) et eQSL (Statut), chacun avec Envoyée / Reçue et leur date (la date du QSO se met en cochant) ; à droite « Information QSL pour … » (par bande et mode : S envoyée ; reçue C carte, L LoTW, E eQSL) et QSL-Manager avec recherche 🔍'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.56'),
    el('ul', {}, ['Ajout / édition de QSO : Nom QTH de la station (onglet QTH). À l\'enregistrement, si le locator ou le QTH diffère du QTH connu (déménagement, portable), le log demande comme Swisslog « nouveau QTH ? » : Oui = nouveau QTH avec le nom proposé (ex. Looe1), Non = le QSO reprend le QTH et le locator des autres QSO avec cette station, Annuler = choisir un autre nom'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.55'),
    el('ul', {}, ['Carnet : cases QSL / LoTW / eQSL un peu plus petites'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.54'),
    el('ul', {}, ['Indicatifs en gras dans le carnet, la liste des QSO d\'une statistique et la Vue du Callbook'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.53'),
    el('ul', {}, ['Carnet : colonnes renommées LOTW_RX, LOTW_TX, eQSL_RX, eQSL_TX (aussi pour LOTW_RECEIVED, LOTW_Send, eQSL_RECEIVED, eQSL_Send des recherches .spq)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.52'),
    el('ul', {}, ['Carnet : un clic dans la case QSL-R, QSL-S, LOTW reçu / envoi ou eQSL reçue / envoi marque ou démarque la confirmation (date du jour enregistrée comme dans Swisslog) ; cases plus grandes'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.51'),
    el('ul', {}, ['Fenêtres : elles montent jusque sous la barre de menus (par-dessus les barres d\'outils) ; bouton ☐ ou double-clic sur la barre de titre pour agrandir / restaurer', 'Colonnes déplaçables en glissant leur titre sur un autre titre (repère bleu à gauche ou à droite) : carnet (ordre gardé, aussi pour chaque recherche .spq), statistiques (bandes et modes, ordre gardé par rapport, aussi dans Totaux) et liste des QSO d\'une case'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.50'),
    el('ul', {}, ['Statistiques : un clic sur une case C, L, CL ou W montre les QSO de cette référence pour cette bande et ce mode (Statut W, C, L ou CL dans les couleurs de la statistique, Indicatif, Date, Heure, Fin, Action QSL, QSL Manager, Opérateur, QRG, QSL-R, LOTW_Reç, eQSL-reçue, eQSL AG, QSL-S, RST, Bande, Mode, DXCC, Continent, IOTA, ITU, QT, QTH) ; double-clic pour éditer le QSO'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.49'),
    el('ul', {}, ['Page de connexion comme l\'écran de démarrage de Swisslog : la connexion se fait sous l\'image, avec le numéro de version du log web à jour (remplace la petite fenêtre de connexion du navigateur)', 'Fichier › Quitte déconnecte la session'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.48'),
    el('ul', {}, ['Fenêtre autonome pour les fenêtres : bouton ⧉ dans la barre de titre (statistiques, DX-Cluster, Telnet, Vue du Callbook, Infos statistique rapide, Prédiction) et Fonctions › Fenêtre autonome dans les statistiques — la fenêtre sort du navigateur, on la place et la dimensionne où l\'on veut (autre écran…)', 'Statistiques : trait épais entre deux bandes (ou deux modes), aussi dans l\'onglet Totaux'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.47'),
    el('ul', {}, ['Messages DX-Cluster : tri en cliquant sur DX de, QRG, Station DX, Commentaires (par mode) ou Heure — 1er clic croissant △, 2e décroissant ▽, 3e retour à l\'ordre d\'arrivée ; le tri est mémorisé'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.46'),
    el('ul', {}, ['Messages DX-Cluster : lecture des annonces du CC-Cluster (OP0P / VE7CC) — zone CQ après l\'heure, pas d\'espace après « : » — elles n\'apparaissaient pas dans la liste ; plus de caractère □ (bip) dans la fenêtre Telnet'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.45'),
    el('ul', {}, ['Affiche › Messages DX-Cluster (Ctrl+D) : « Messages DX DXCluster » (DX de, QRG, Station DX, Commentaires, Heure, LoTW, eQSL, DXCC). Le serveur reste connecté au cluster en Telnet ; L = utilisateur LoTW, E = membre eQSL AG, C vert = DXCC confirmé, W = contacté, rouge = nouveau DXCC ; double-clic = Ajout de QSO avec l\'indicatif et la QRG ; pause, son', 'Affiche › Fenêtre de contrôle Telnet (Alt+T) : ce que dit le cluster, et envoi de commandes'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.44'),
    el('ul', {}, ['Vue du Callbook : bande jaune de regroupement « IsQSLMgr », tri en cliquant sur le titre d\'une colonne (△ / ▽), confirmation « Les modifications dans Callbook n’ont pas été sauvées, doit-on fermer quand même ? »'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.43'),
    el('ul', {}, ['Affiche › Vue du Callbook : « Indicatifs dans la table Callbook » (IsQSLMgr, Indicatif, Opérateur, DXCC, Nom, Street, CP, City, Région, Pays), filtres, « Editer une entrée Callbook » (QSL-Manager, Home-DXCC, Commentaires, Adresse, Récupère adresse depuis QRZ.com), reprise de la table CALLBOOK de Swisslog ; ses champs spéciaux (C_SP…) servent aux statistiques de membres'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.42'),
    el('ul', {}, ['Affiche › Prédiction de propagation : courbes par fréquence (dBm, uV/m, MUF), S9 / S5 / S1, heures de soleil à l\'origine et chez le partenaire, UTC / Local / Partenaire, Long Path ; Paramètres (taches, flux NOAA, probabilité, fréquences, gain, angle, puissance) ; modèle simplifié'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.41'),
    el('ul', {}, ['Affiche › Infos statistique rapide (Ctrl+Alt+V) : suit la ligne choisie dans le carnet et l\'indicatif tapé dans Ajout de QSOs ; DXCC et régions, pays, distance et direction d\'antenne, zones, WAE, WPX, situation DXCC par bande (C / W) et QSO précédents avec l\'indicatif ; « Cacher QSOs »'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.40'),
    el('ul', {}, ['Affiche › Affichage rapide des statistiques : grisé pour l\'instant'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.39'),
    el('ul', {}, ['Affiche › Statistique (Ctrl+S) : tableau classique de Swisslog « Statistique [DXCC / …] » : C = confirmé (carte ou LoTW / eQSL ensemble), W = contacté, - ; recherche ; totaux en bas (Tot. = entités distinctes)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.38'),
    el('ul', {}, ['Statistique : Nouveau reprend les bandes, modes et options affichés avec un nom à donner ; Sauve l\'ajoute à la liste des rapports', 'Affiche › Statistique (Ctrl+S) : même fenêtre « Sélectionner statistique / diplôme », statistiques rangées en Privé / Standard ; bouton « Rapports de Swisslog » pour reprendre les rapports (table STATREP) du carnet .mdb'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.36'),
    el('ul', {}, ['Statistiques : Mise en page (papier, orientation, marges, entête / pied de page, échelle), Format de rapport (titre, bandes, entêtes, pied de page), Imprime et Prévisualise'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.35'),
    el('ul', {}, ['Affiche › Statistique (nouveau) : « Sélectionner statistique / diplôme » (statistiques, rapports de bandes et modes, options d\'affichage) puis le tableau Contacté / Attendu / Totaux (W, C, L, CL) ; la ligne « Total toutes bandes » compte chaque entité une seule fois',
      'Couleur des statistiques (« Statistique Couleurs »), Style, Prévisualise / imprime le tableau'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.34'),
    el('ul', {}, ['Affiche › Agenda / Rendez-vous / DX Alertes : « Affichage Agenda / DX Alertes » (Indicatif, dates et heures de début et de fin, Statut, Alerte DX, Description, Commentaires), enregistré dans le carnet'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.33'),
    el('ul', {}, ['Affiche › QSL Manager (Ctrl+M) : « Définitions QSL-Manager » (fichiers RACB / DF6EX, bases Internet QRZ.COM et IK3QAR dans l\'ordre choisi) ; le bouton Rech. QSL-Manager du Callbook les utilise'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.32'),
    el('ul', {}, ['Affiche › Callbook (Ctrl+B) : fenêtre « Callbook Radio Amateur » de Swisslog avec QRZ.com (Nom / QTH, Etat, Comté, Date naissance, coordonnées, locator, pays, zones, IOTA, e-mail, URL, QSL Info) et Rech. QSL-Manager'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.31'),
    el('ul', {}, ['Groupes : un nouveau groupe peut être créé vide puis rempli avec « Groupe ⬅ » (QSO sélectionnés) ou « Groupe ⇇ » (QSO affichés)', 'Affiche › Groupe de QSOs (Ctrl+G) : le carnet affiche le groupe choisi dans « Groupe : » (comme Swisslog) ; changer de groupe dans la liste change l\'affichage'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.30'),
    el('ul', {}, ['Affiche › Visualisation du log (sélection) : ouvre le carnet avec le choix de la recherche (.spq), comme Swisslog', 'Affiche › Rapports : source « TOUS LES QSO\'S » ; sans carnet affiché, la source « QSO\'s sélectionnés dans la fenêtre » disparaît', 'Affiche › Tour de Table : tours de table enregistrés avec leurs participants, stations actives (heure de début, dernier actif), Suivant / Précédent / Sur l\'Air (ouvre la saisie du QSO)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.29'),
    el('ul', {}, ['Affiche › Rapports (Ctrl+R) et Groupe de QSOs (Ctrl+G)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.28'),
    el('ul', {}, ['Ferme : sans autre fenêtre ouverte, ferme l\'affichage du carnet (et le menu Fonctions disparaît, comme dans Swisslog) ; Affiche › Affichage du Log (Ctrl+L) ou Visualisation du log le rouvre'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.27'),
    el('ul', {}, ['Fenêtre autonome : le carnet sort de la fenêtre principale (qui ne le montre plus derrière) ; « Ramener le carnet ici » ou fermer la fenêtre autonome le remet en place'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.26'),
    el('ul', {}, ['Fonctions › Charge de nouvelles définitions : « Ouvrir rapport ou recherche » ; le carnet s\'affiche d\'après la recherche Swisslog choisie (.spq) : colonnes, titres, formats, tri et filtres (Filter 1…n, valeurs a|b, BLANK, %, >Date()-180…)',
      'Modifier les critères de recherche : ouvre Power Query sur la recherche affichée',
      'Fenêtre autonome : le carnet s\'ouvre dans une fenêtre séparée à placer et dimensionner où l\'on veut'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.25'),
    el('ul', {}, ['Rafraîchit les QSOs : « CD CallBook » remplacé par QRZ.COM dans le menu, le titre et le cadre'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.24'),
    el('ul', {}, ['Rafraîchit les QSOs : ligne « CallBook QRZ.com configuré » en gras et en noir'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.23'),
    el('ul', {}, ['Rafraîchit les QSOs : le bouton « Paramètres QRZ.com » n’est plus grisé quand le CallBook n’est pas encore configuré'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.22'),
    el('ul', {}, ['Rafraîchit les QSOs : cadre « CallBook / base de donnés internet » avec QRZ.com (Prénom, Second Prénom, Nom de famille, Ville, Etat, Comté, Fuseau horaire, Coordonnées, WAZ, ITU, IOTA, QSL Manager) ; bouton Paramètres QRZ.com'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.21'),
    el('ul', {}, ['Fonctions › Rafraîchit les QSOs… : fenêtre de Swisslog ; Continent, Coordonnées, Distance, DXCC, ITU, Régions, Fuseau horaire, WAE, WAZ et WPX depuis la table des pays de Swisslog (Swlctry), avec « Remplace les valeurs existantes »'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.20'),
    el('ul', {}, ['Fonctions › Exporte les données comme Swisslog (« … éléments d\'exportation ») : HTML, XML, Excel, Texte, Texte Rich, CSV, tabulations, DIF, ADIF, SYLK, presse-papier ; vue sur l\'écran ou fichier ; N° de lignes, lignes sélectionnées, titre des colonnes, mode détail',
      'Fonctions › Rafraîchit les QSOs : les QSOs sélectionnés / tous les QSOs'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.19'),
    el('ul', {}, ['Fonctions › Supprime et Place l\'indicateur QSL Envoyée : libellés de Swisslog, QSO sélectionnés ou tous les QSOs, avec « Sélectionnez Action QSL » (Buro, Direct, eQSL…)', 'Fonctions › Edite : Modifie les QSO\'s sélectionnés / Modifier tous les QSOs (traitement par lots sur la colonne cliquée) ; sélection de plusieurs QSO par Ctrl+clic et Maj+clic'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.18'),
    el('ul', {}, ['Groupes de QSO comme Swisslog : Fonctions › Créer un groupe de QSO\'s et Source des QSO\'s › Groupe… (« Sélection d\'un groupe de QSOs »), barre « Groupe cible » du carnet (Nouv. grpe, Groupe ⬅, Groupe ⇇, Numéro, Affich. du groupe), reprise des groupes d\'un carnet Swisslog (.mdb)',
      'Source des QSO\'s : Carnet de trafic / Groupe …, et Imprime le rapport : les QSOs sélectionnés (Ctrl+Q) / tous les QSOs (Ctrl+P), comme Swisslog',
      'Rapports : les groupes sont des sources de données'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.17'),
    el('ul', {}, ['Edite › Editer les règles de tri : « Définir les règles de tri » (règle QSL et règle du QSL Manager par DXCC), enregistrées dans le carnet',
      'Edite › Editition QSL Pse/Tnx : « Texte QSL pour les cartes QSL » ; champs PSEQSL, TNXQSL et QSLTEXT utilisables dans les rapports et les étiquettes QSL'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.16'),
    el('ul', {}, ['Edite › Définit les Statistiques : « Crée / Modifie définition des statistiques » — onglet Aperçu (toutes les colonnes, table d’information avec Affiche, Statistique standard) et onglet de la statistique (Nom, Table-Log, Champ, Contrôle SQL avec Création, Information sur la description)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.15'),
    el('ul', {}, ['Test en cours : la grille ne montre plus que les règles qui correspondent à l’indicatif (X = retenue, « date » = hors période)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.14'),
    el('ul', {}, ['Table des pays › Test en cours comme Swisslog : toutes les règles valides de la même première lettre avec Res < = >, listes « VR,Hongkong,N, », position et zones de la première région trouvée, nom du continent'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.13'),
    el('ul', {}, ['Edite › Table des pays : maintenance de la table des pays de Swisslog (Swlctry.mdb) avec ses 5 onglets — Définitions DXCC, Argument de recherche DXCC, Définition de Régions, Argument de recherche Région, Test en cours',
      'Les règles de préfixes Swisslog (*, #, >, @, +, (A..Z), dates de validité) sont appliquées pour trouver DXCC et régions d’un indicatif'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.12'),
    el('ul', {}, ['Bandes, modes, rapports de bandes et modes de rapport par défaut repris des tables de Swisslog ON6DP (15 bandes, 94 modes avec leurs ID ; 5Band, Challenge, HF… ; DATA, IMAGE, MIXED, PHONE…)',
      'Edite › Modes › onglet Modes de rapport'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.11'),
    el('ul', {}, ['Edite › Bandes › onglet Rapport de bandes : listes nommées (5Band, HF, VHF…), bandes cochées, règle (une bande ou toutes les bandes de la liste)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.10'),
    el('ul', {}, ['Edite › Ajoute / Edite les Modes : fenêtre comme Swisslog (Mode, ID ; RST par défaut gardés à droite)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.9'),
    el('ul', {}, ['Edite › Ajoute / Edite les Bandes : fenêtre comme Swisslog (Bande, Fréquence inférieure / supérieure, Band-ID ; tri, filtre ▾, Nouveau, Supprime, Sauve, Rafraîchit, OK, Annuler)', 'Edite › Modifier le plan de bande : Mode, Fréquence inférieure / supérieure, plan par défaut repris de Swisslog (CW, RTTY, LSB, USB)', 'Edite › Ajoute / Edite les Modes : Mode, ID Swisslog (et RST par défaut), onglets Modes du QSO / Modes de rapport'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.8'),
    el('ul', {}, ['Outils › Séquencer à nouveau les QSOs : renumérotation chronologique (n° 1 = le plus ancien), avec sauvegarde automatique avant',
      'Import ADIF : les QSO sont ajoutés dans l’ordre chronologique, même si le fichier va du plus récent au plus ancien'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.7'),
    el('ul', {}, ['Rapports en bandes (entête de page, entêtes et pieds de groupe, détail répété, pied de page) : par ex. « Nr of QSOs worked, confirmed by year, Band, mode »',
      'Regroupements et totaux (Show = Group, Sum, Count, Avg, Min, Max) calculés sur le serveur, expressions YEAR / MONTH / DAY, champs @PageNo et @Date',
      'Anciens rapports Swisslog 3 (120 points par pouce) ; dans l’éditeur, le dessin montre les bandes'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.6'),
    el('ul', {}, ['Imprimer/Voir rapports : « Ajouter un dossier… » copie tout C:\\Swisslog5\\Reports (sous-dossiers compris) ; noms de rapports avec virgules, accents… acceptés'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.5'),
    el('ul', {}, ['Rapports .rpt de Swisslog : étiquettes QSL (QSL ON6DP.rpt) et cartes QSL avec images (QSL ON6DP-1.rpt), champs [CALL], [DATE]…, formats de date et de nombre, 0 barré',
      'Un clic choisit le rapport, « Afficher rapport » (ou un double-clic) le montre, comme dans Swisslog ; tri du rapport (Ascending / Descending) et sauts de page des groupes',
      'Editer rapport : Report Wizard avec onglets Query (Header, Table, Field, Show, Sort, Filter 1 à 4…), Layout (page, étiquettes, dessin des objets), SQL et Preview'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.4'),
    el('ul', {}, ['Fichier › Prévisualise : fenêtre Imprimer/Voir rapports comme dans Swisslog (sources des données, arbre des rapports, aperçu page par page avec zoom et règles, onglet Enregistrements)',
      'Requêtes Power Query de Swisslog (.spq) lues et réécrites : default.spq = la mise en page du carnet ON6DP ; vos autres .spq s’ajoutent avec « Ajouter des rapports… »',
      'Imprimer rapport (toutes les pages, page actuelle ou de … à …, PDF par la fenêtre d’impression), Exporter en CSV / HTML / PDF, Editer et Créer rapport (colonnes, largeurs, alignement, marges, polices)'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.3'),
    el('ul', {}, ['Fichier › Importation QSO’s : BD SWISSLOG, ADIF, Cabrillo, CSV, Access / dBase et Texte dans la même fenêtre',
      'Fichier › Importe / Exporte Statistiques : base des statistiques (Swlstat), tables d’information depuis des fichiers texte, CSV, Excel .xls / .xlsx ou dBase, définitions .INS',
      'Le numéro de version est augmenté à chaque mise à jour : le navigateur recharge alors tout seul la nouvelle version'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.2'),
    el('ul', {}, ['Menus complets dans l’ordre de Swisslog 5 (entrées grisées = prévues)', 'Plusieurs carnets : ouvre, crée, sauvegarde, restaure, compresse',
      'Barres d’outils, barre de groupement, filtres ▾ par colonne, index 0…9 / A…Z et sauts 1…10000000, onglets de tri',
      'Choix et ordre des colonnes, sélection par période, export ADIF / CSV de la sélection', 'Traitements par lot : QSL envoyée, suppression, recalcul des pays',
      'Édition des bandes, des modes et du plan de bande ; table des pays consultable et mise à jour depuis le navigateur',
      'Indicateur de direction, polices et couleur de fond, 0 barré, aperçu et impression', 'La fenêtre Ajout de QSOs reste entièrement visible à l’écran'].map((t) => el('li', {}, t))),
    el('h3', {}, 'Version 0.1'), el('p', {}, 'Carnet de trafic, Ajout / Edition de QSO, import / export ADIF, statistiques par bande et par mode.')), { w: 620, h: 520, x: 220, y: 30 });
}

// Affiche › Affichage rapide des statistiques (Ctrl+U) : « Info statistique » de l'indicatif de la ligne sélectionnée du carnet
function quickStatsSel() { const q = S.rows && S.rows.find((r) => r.id === S.selId); winQuickInfo(q ? q.call : selCall()); }
// Options › Imprime / Affichage le 0 barré : « Caractère utilisé pour le zéro barré » (valeur décimale, par défaut 216 = Ø)
const zeroChar = () => String.fromCharCode(+store.get('zeroCode', 216) || 216);
function winZero() {
  const id = 'zero'; if (wins.has(id)) return makeWin(id);
  const ck = el('input', { type: 'checkbox', checked: !!prefs.zero, 'aria-label': 'Imprime / Affichage Zéro barré' }), code = el('input', { type: 'number', min: 33, max: 65535, value: +store.get('zeroCode', 216) || 216, 'aria-label': 'Valeur décimale pour le zéro barré', style: 'width:90px' });
  const ch = el('input', { readOnly: true, value: zeroChar(), 'aria-label': 'Caractère sélectionné', style: 'width:90px;font-weight:800' });
  code.addEventListener('input', () => { const n = +code.value; ch.value = n >= 33 ? String.fromCharCode(n) : ''; });
  ch.readOnly = false; ch.addEventListener('input', () => { if (ch.value) { code.value = ch.value.codePointAt(ch.value.length - 1); ch.value = ch.value.slice(-1); } });
  const R = (t, e) => el('div', { class: 'zrow' }, el('span', {}, t), e);
  makeWin(id, 'Caractère utilisé pour le zéro barré', el('div', { class: 'cbedit' }, el('label', { class: 'chk' }, ck, ' Imprime / Affichage Zéro barré'), R('Valeur décimale pour le zéro barré :', code), R('Caractère sélectionné :', ch),
    el('p', { class: 'hint' }, 'À l’écran, les 0 sont barrés par la police ; à l’impression des rapports, les 0 sont remplacés par ce caractère.'),
    el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: () => { store.set('zeroCode', +code.value || 216); setPref('zero', ck.checked); closeWin(id); if (typeof renderRows === 'function') renderRows(); } }, '✔ OK'), el('button', { onclick: () => closeWin(id) }, '✖ Annuler'))), { w: 420, x: 420, y: 140 });
}
// Options › Langue : « Sélectionne la langue » (le log web est en français ; le choix est gardé pour les traductions à venir)
function winLang() {
  const id = 'lang'; if (wins.has(id)) return makeWin(id);
  const L = ['Allemand', 'Anglais', 'Espagnol', 'Français', 'Italien', 'Néerlandais', 'Portugais'], CODE = { Allemand: 'de', Anglais: 'en', Espagnol: 'es', Français: 'fr', Italien: 'it', Néerlandais: 'nl', Portugais: 'pt' };
  let cur = Object.keys(CODE).find((k) => CODE[k] === langCode()) || 'Français';
  const msg = el('p', { class: 'hint' }), list = el('div', { class: 'ctlist langlist', role: 'listbox', 'aria-label': 'Langue' });
  const draw = () => { list.replaceChildren(...L.map((l) => el('div', { class: 'cti' + (l === cur ? ' on' : ''), role: 'option', tabindex: 0, 'aria-selected': l === cur, onclick: () => { cur = l; draw(); }, ondblclick: ok }, l)));
    msg.textContent = cur === 'Français' ? '' : TR_('Quelques textes (aide, nouveautés) restent en français.'); };
  function ok() { const c = CODE[cur]; closeWin(id); if (c !== langCode()) { setLang(c); if (pref('saveOnQuit')) saveDesk(); location.reload(); } }
  makeWin(id, 'Sélectionne la langue', el('div', { class: 'langwin' }, list, el('div', { class: 'langb' }, el('button', { class: 'ok', onclick: ok }, 'OK'), el('button', { onclick: () => closeWin(id) }, 'Annuler')), msg), { w: 380, x: 400, y: 120 });
  draw();
}
// ---------------------------------------------------------------- Affiche › Table de relations croisées (Ctrl+K) : définitions .PVT de Swisslog
async function winPivot() {
  const id = 'pivot'; if (wins.has(id)) return makeWin(id);
  let meta = await api('/api/pivots').catch(() => ({ list: [], funcs: [], fields: [], bands: [] }));
  let def = { fields: ['DXCC'], pivot: 'BAND', calc: 'CALL', func: 1, sums: [['CALL', 0], ['QSLR', 3]], statistic: 'DXCC', statField: 'DXCC', bandList: [] }, name = store.get('pivotName', ''), res = null;
  const sel = el('select', { 'aria-label': 'Définition' }), body = el('div', { class: 'pvbody swgrid' }), st = el('span', { class: 'gmsg' });
  const fillSel = () => sel.replaceChildren(el('option', { value: '' }, '(nouvelle définition)'), ...meta.list.map((n) => el('option', { value: n, selected: n === name }, n.replace(/\.pvt$/i, ''))));
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const lab = (f) => (meta.fields.find((x) => x[0] === String(f).toUpperCase()) || [0, f])[1];
  const fmt = (v, field) => { if (v === null || v === undefined) return ''; const k = String(field).toUpperCase(); if (/DATE/.test(k) && /^\d{4}-\d{2}-\d{2}/.test(v)) return fmtDate(String(v).slice(0, 10)); return String(v); };
  function draw() {
    if (!res) { body.innerHTML = ''; return; }
    const desc = res.desc, f0 = String(def.fields[0]).toUpperCase();
    let h = `<table class="pvt"><thead><tr>${def.fields.map((f) => `<th class="pvk">${esc(lab(f))}</th>`).join('')}${desc ? '<th class="pvk">Description</th>' : ''}${res.cols.map((c) => `<th>${esc(fmt(c, def.pivot))}</th>`).join('')}${res.sumHeads.map((s) => `<th class="pvs">${esc(s)}</th>`).join('')}</tr></thead><tbody>`;
    for (const r of res.rows) h += `<tr>${r.keys.map((k, i) => `<td class="pvk">${esc(fmt(k, def.fields[i]))}</td>`).join('')}${desc ? `<td class="pvk pvd">${esc(desc[r.keys[0]] || '')}</td>` : ''}${r.cells.map((v) => `<td${v === null ? ' class="pve"' : ''}>${esc(fmt(v, def.calc))}</td>`).join('')}${r.sums.map((v) => `<td class="pvs">${esc(v ?? '')}</td>`).join('')}</tr>`;
    body.innerHTML = h + '</tbody></table>';
    st.textContent = `${res.rows.length.toLocaleString('fr-BE')} lignes × ${res.cols.length} colonnes — ${res.qsos.toLocaleString('fr-BE')} QSO`; void f0;
  }
  async function runIt() { st.textContent = 'Calcul en cours…'; body.innerHTML = ''; try { res = await jpost('/api/pivot/run', { def }); draw(); } catch (e) { res = null; st.textContent = 'Erreur : ' + e.message; } }
  async function openDef(n) { name = n; store.set('pivotName', n); if (!n) { res = null; draw(); editDef(); return; } try { def = (await api('/api/pivot?name=' + encodeURIComponent(n))).def; runIt(); } catch (e) { st.textContent = e.message; } }
  sel.addEventListener('change', () => openDef(sel.value));
  // définition : champs des lignes, champ des colonnes, valeur des cases, totaux, statistique, bandes
  function editDef() {
    const wid = 'pivotdef'; if (wins.has(wid)) closeWin(wid, true);
    const d = JSON.parse(JSON.stringify(def));
    const fsel = (v, l, empty) => { const s = el('select', { 'aria-label': l }, ...(empty ? [el('option', { value: '' }, '—')] : []), ...meta.fields.map(([k, t]) => el('option', { value: k, selected: k === String(v).toUpperCase() }, t)));
      if (v && !meta.fields.some(([k]) => k === String(v).toUpperCase())) s.prepend(el('option', { value: v, selected: true }, v)); return s; };
    const fnsel = (v, l) => el('select', { 'aria-label': l }, ...meta.funcs.map((t, i) => el('option', { value: i, selected: i === +v }, t)));
    const rowsS = [0, 1, 2].map((i) => fsel(d.fields[i] || '', 'Champ des lignes ' + (i + 1), i > 0)), pv = fsel(d.pivot, 'Champ des colonnes', true), calc = fsel(d.calc, 'Valeur des cases'), fn = fnsel(d.func, 'Fonction');
    const sums = el('div', { class: 'pvsums' }); const sumRow = (f, s) => { const a = fsel(f, 'Total : champ'), b = fnsel(s, 'Total : fonction'); const r = el('div', { class: 'cbrow' }, a, b, el('button', { 'aria-label': 'Retire', onclick: () => r.remove() }, '✖')); r.get = () => [a.value, +b.value]; return r; };
    d.sums.forEach(([f, s]) => sums.append(sumRow(f, s)));
    const statS = el('select', { 'aria-label': 'Statistique' }, ...[['', 'Aucune'], ['DXCC', 'DXCC'], ['GRIDSQUARE', 'GRIDSQUARE (locator à 4 caractères)'], ['IOTA', 'IOTA']].map(([k, t]) => el('option', { value: k, selected: k === String(d.statistic).toUpperCase() }, t)));
    const bands = meta.bands.filter((b) => b[3] !== undefined && b[3] !== null), bandBox = el('div', { class: 'pvbands' }, ...bands.map((b) => el('label', { class: 'chk' }, el('input', { type: 'checkbox', value: b[3], checked: d.bandList.includes(+b[3]) }), ' ' + b[0])));
    const nm = el('input', { value: name.replace(/\.pvt$/i, ''), 'aria-label': 'Nom de la définition', placeholder: 'nom' });
    const collect = () => ({ fields: rowsS.map((s) => s.value).filter(Boolean), pivot: pv.value, calc: calc.value, func: +fn.value, sums: [...sums.children].map((r) => r.get()), statistic: statS.value, statField: statS.value === 'GRIDSQUARE' ? 'QTHLOCATOR' : statS.value,
      bandList: [...bandBox.querySelectorAll('input:checked')].map((x) => +x.value) });
    const L = (t, e) => el('label', { class: 'agl' }, el('span', {}, t), e);
    makeWin(wid, 'Définition de la table de relations croisées', el('div', { class: 'cbedit pvdef' },
      L('Lignes :', el('div', { class: 'cbrow' }, ...rowsS)), L('Colonnes :', pv), L('Cases :', el('div', { class: 'cbrow' }, calc, fn)),
      el('fieldset', { class: 'srfs' }, el('legend', {}, 'Totaux (colonnes à droite)'), sums, el('button', { onclick: () => sums.append(sumRow('CALL', 0)) }, '➕ Total')),
      L('Statistique :', statS), el('fieldset', { class: 'srfs' }, el('legend', {}, 'Bandes (aucune cochée = toutes)'), bandBox), L('Nom :', nm),
      el('div', { class: 'wbtns' }, el('button', { onclick: () => { def = collect(); closeWin(wid); runIt(); } }, '▶ Calcule'),
        el('button', { class: 'ok', onclick: async () => { def = collect(); const n = nm.value.trim(); if (!n) { nm.focus(); return; } try { const r = await jpost('/api/pivot', { name: n, def }, 'PUT'); name = r.name; store.set('pivotName', name); meta = await api('/api/pivots'); fillSel(); closeWin(wid); runIt(); } catch (e) { alertWin(e.message); } } }, '💾 Enregistre'),
        el('button', { onclick: () => closeWin(wid) }, 'Annuler'))), { w: 640, x: 280, y: 40 });
  }
  const up = el('input', { type: 'file', hidden: true, multiple: true, accept: '.pvt,.PVT', onchange: async () => { let n = 0; for (const f of up.files) { try { await jpost('/api/pivot', { name: f.name, text: await f.text() }, 'PUT'); n++; } catch (_) {} } up.value = '';
    meta = await api('/api/pivots'); fillSel(); st.textContent = `${n} définition(s) .PVT reprise(s) de Swisslog`; } });
  const exportCsv = () => { if (!res) return; const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [[...def.fields.map(lab), ...(res.desc ? ['Description'] : []), ...res.cols, ...res.sumHeads].map(q).join(';'), ...res.rows.map((r) => [...r.keys, ...(res.desc ? [res.desc[r.keys[0]] || ''] : []), ...r.cells, ...r.sums].map(q).join(';'))];
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv' }); const a = el('a', { href: URL.createObjectURL(blob), download: (name || 'relations-croisees').replace(/\.pvt$/i, '') + '.csv' }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };
  const printIt = () => { if (!res) return; const w = window.open('', '_blank'); if (!w) return; w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(name)}</title><style>@page{size:landscape}body{font:10px Arial}table{border-collapse:collapse}th,td{border:1px solid #888;padding:1px 4px}th{background:#ddd}</style></head><body><h3>${esc(name.replace(/\.pvt$/i, ''))}</h3>${body.innerHTML}<script>setTimeout(()=>print(),300)<\/script></body></html>`); w.document.close(); };
  fillSel();
  makeWin(id, 'Table de relations croisées', el('div', { class: 'pvwin' }, el('div', { class: 'sttools' }, el('span', { class: 'wkl' }, 'Définition :'), sel,
      el('button', { onclick: () => editDef() }, '📝 Définition'), el('button', { title: 'Reprendre des fichiers .PVT de Swisslog (dossier Reports)', onclick: () => up.click() }, '📂 .PVT de Swisslog'), up,
      el('button', { title: 'Supprime la définition', onclick: () => { if (!name) return; confirmWin(`Supprimer la définition « ${name} » ?`, 'Supprimer', async () => { await fetch('/api/pivot?name=' + encodeURIComponent(name), { method: 'DELETE' }); meta = await api('/api/pivots'); name = ''; fillSel(); res = null; draw(); }); } }, '➖'),
      el('button', { title: 'Recalcule', onclick: runIt }, '⟳'), el('button', { title: 'Imprime', onclick: printIt }, '🖶'), el('button', { title: 'Exporte en CSV (Excel)', onclick: exportCsv }, '⇩ CSV'), st), body),
    { w: Math.min(1300, $('#desk').clientWidth - 20), h: Math.min(700, $('#desk').clientHeight - 20), x: 10, y: 4 });
  if (name && meta.list.includes(name)) openDef(name); else st.textContent = meta.list.length ? 'Choisissez une définition' : 'Aucune définition : « 📂 .PVT de Swisslog » ou « 📝 Définition »';
}
// ---------------------------------------------------------------- Affiche › Carte du Monde (« Mappemonde ») : projection sphérique ou autre, jour / nuit, DXCC et locators contactés, spots, chemin
let d3Loading = null, worldTopo = null;
const loadD3 = () => (window.d3 ? Promise.resolve() : (d3Loading ||= new Promise((ok, ko) => { const s = el('script', { src: 'vendor/d3.min.js' }); s.onload = ok; s.onerror = () => ko(new Error('d3 introuvable')); document.head.append(s); })));
// TopoJSON → GeoJSON (frontières world-atlas)
function topoFeatures(topo, name) {
  const tf = topo.transform, arcs = topo.arcs.map((a) => { let x = 0, y = 0; return a.map((p) => (tf ? (x += p[0], y += p[1], [x * tf.scale[0] + tf.translate[0], y * tf.scale[1] + tf.translate[1]]) : p)); });
  const arc = (i) => (i < 0 ? arcs[~i].slice().reverse() : arcs[i]), ring = (ix) => { const pts = []; ix.forEach((i, k) => { const a = arc(i); pts.push(...(k ? a.slice(1) : a)); }); return pts; };
  return topo.objects[name].geometries.map((g) => ({ type: 'Feature', id: g.id, properties: g.properties || {},
    geometry: g.type === 'Polygon' ? { type: 'Polygon', coordinates: g.arcs.map(ring) } : g.type === 'MultiPolygon' ? { type: 'MultiPolygon', coordinates: g.arcs.map((p) => p.map(ring)) } : null })).filter((f) => f.geometry);
}
// point subsolaire (à ±0,5° près) pour la ligne jour / nuit
function subSolar(t = Date.now()) {
  const n = t / 864e5 + 2440587.5 - 2451545.0, rad = Math.PI / 180, L = (280.46 + 0.9856474 * n) % 360, g = ((357.528 + 0.9856003 * n) % 360) * rad;
  const lam = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad, eps = (23.439 - 4e-7 * n) * rad;
  const dec = Math.asin(Math.sin(eps) * Math.sin(lam)), ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam)) / rad, gmst = ((18.697374558 + 24.06570982441908 * n) % 24) * 15;
  let lon = ra - gmst; lon = ((lon + 540) % 360) - 180; return [lon, dec / rad];
}
const azimuth = (a, b) => { const r = Math.PI / 180, f1 = a[1] * r, f2 = b[1] * r, dl = (b[0] - a[0]) * r; return ((Math.atan2(Math.sin(dl) * Math.cos(f2), Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl)) / r) + 360) % 360; };
const ll2loc = (lon, lat) => { const L = 'ABCDEFGHIJKLMNOPQR', l = 'abcdefghijklmnopqrstuvwx'; lon += 180; lat += 90;
  return L[Math.floor(lon / 20)] + L[Math.floor(lat / 10)] + Math.floor((lon % 20) / 2) + Math.floor(lat % 10) + l[Math.floor((lon % 2) * 12)] + l[Math.floor((lat % 1) * 24)]; };
async function winWorldMap() {
  const id = 'worldmap'; if (wins.has(id)) return makeWin(id);
  try { await loadD3(); } catch (e) { return alertWin('Carte du Monde : ' + e.message); }
  if (!worldTopo) try { const r = await fetch('vendor/countries-50m.json'); worldTopo = r.ok ? await r.json() : null; } catch (_) { worldTopo = null; }
  const countries = worldTopo ? topoFeatures(worldTopo, 'countries') : [];
  let W = await api('/api/worldmap?dxcc=0').catch(() => ({ ents: [], grids: [], bands: [], modes: [] }));
  const home = W.home ? [W.home.lon, W.home.lat] : [4.35, 50.5];
  const O = { grid: store.get('wmGrid', true), path: store.get('wmPath', true), spots: store.get('wmSpots', false), proj: store.get('wmProj', 'ortho'), dxcc: store.get('wmDxcc', ''), loc: store.get('wmLoc', ''), mode: store.get('wmMode', ''), names: store.get('wmNames', true) };
  let rot = store.get('wmRot', [-home[0], -home[1] + 20]), k = store.get('wmScale', 1), pan = [0, 0], target = null, spots = [], ents = W.ents, grids = [];
  const cv = el('canvas', { class: 'wmcv', 'aria-label': 'Carte du monde' }), ctx = cv.getContext('2d');
  const sAz = el('span', {}, 'Azimut :'), sDist = el('span', {}, 'Distance :'), sLoc = el('span', {}), sObj = el('span', { class: 'wmobj' }), msg = el('span', { class: 'gmsg' }, worldTopo ? '' : 'Frontières absentes : relancez install.sh sur le VPS (téléchargement de la carte)');
  const PROJ = { ortho: 'Sphérique', azeq: 'Azimutale équidistante (centrée sur le QTH)', equi: 'Plate (équirectangulaire)', merc: 'Mercator', nat: 'Naturelle' };
  const proj = () => { const w = cv.width, h = cv.height, s = Math.min(w, h) / 2.1 * k, c = [w / 2 + pan[0], h / 2 + pan[1]];
    if (O.proj === 'ortho') return d3.geoOrthographic().scale(s).translate(c).rotate(rot).clipAngle(90);
    if (O.proj === 'azeq') return d3.geoAzimuthalEquidistant().scale(s / 3.15).translate(c).rotate([-home[0], -home[1]]).clipAngle(179.9);
    if (O.proj === 'merc') return d3.geoMercator().scale(s / 3.3).translate(c).rotate([rot[0], 0]);
    if (O.proj === 'nat') return d3.geoNaturalEarth1().scale(s / 2.9).translate(c).rotate([rot[0], 0]);
    return d3.geoEquirectangular().scale(s / 3.3).translate(c).rotate([rot[0], 0]); };
  const COL = { conf: '#16a34a', wrk: '#facc15', none: '#dc2626' };
  function draw() {
    const P = proj(), path = d3.geoPath(P, ctx), w = cv.width, h = cv.height; ctx.clearRect(0, 0, w, h); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
    ctx.beginPath(); path({ type: 'Sphere' }); ctx.fillStyle = '#2b7fa3'; ctx.fill();
    ctx.beginPath(); countries.forEach((f) => path(f)); ctx.fillStyle = '#e9e4cf'; ctx.fill(); ctx.lineWidth = 0.6; ctx.strokeStyle = '#475569'; ctx.stroke();
    // carrés locator contactés (4 caractères)
    if (O.loc) for (const g of grids) { const lo = (g.g.charCodeAt(0) - 65) * 20 - 180 + +g.g[2] * 2, la = (g.g.charCodeAt(1) - 65) * 10 - 90 + +g.g[3];
      ctx.beginPath(); path({ type: 'Polygon', coordinates: [[[lo, la], [lo, la + 1], [lo + 2, la + 1], [lo + 2, la], [lo, la]]] }); ctx.fillStyle = g.c || g.l ? 'rgba(22,163,74,.55)' : 'rgba(250,204,21,.6)'; ctx.fill(); }
    if (O.grid) { ctx.beginPath(); path(d3.geoGraticule().step([20, 10])()); ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 0.6; ctx.stroke(); }
    // nuit et pénombre (ligne grise)
    const ss = subSolar(), anti = [ss[0] + 180, -ss[1]];
    for (const [r, a] of [[90, 0.28], [96, 0.12], [102, 0.08]]) { ctx.beginPath(); path(d3.geoCircle().center(anti).radius(r)()); ctx.fillStyle = `rgba(0,0,30,${a})`; ctx.fill(); }
    ctx.beginPath(); path({ type: 'Sphere' }); ctx.strokeStyle = '#94a3b8'; ctx.lineWidth = 1; ctx.stroke();
    // entités DXCC
    if (O.dxcc) for (const e of ents) { const p = P([e.lon, e.lat]); if (!p || (O.proj === 'ortho' && d3.geoDistance([e.lon, e.lat], [-rot[0], -rot[1]]) > Math.PI / 2)) continue;
      ctx.beginPath(); ctx.arc(p[0], p[1], 4, 0, 7); ctx.fillStyle = e.st & 6 ? COL.conf : e.st ? COL.wrk : COL.none; ctx.fill(); ctx.strokeStyle = '#111'; ctx.lineWidth = 0.7; ctx.stroke();
      if (O.names && k >= 1.8) { ctx.font = '700 10px Arial'; ctx.fillStyle = '#111'; ctx.fillText(e.abbr, p[0] + 5, p[1] - 4); } }
    // spots du DX-Cluster
    if (O.spots) { ctx.font = '700 11px Consolas,monospace'; for (const s of spots) { const e = ents.find((x) => x.abbr === s.dxcc); if (!e) continue; const p = P([e.lon, e.lat]);
      if (!p || (O.proj === 'ortho' && d3.geoDistance([e.lon, e.lat], [-rot[0], -rot[1]]) > Math.PI / 2)) continue;
      ctx.fillStyle = '#1d4ed8'; ctx.fillRect(p[0] - 3, p[1] - 3, 6, 6); ctx.fillStyle = '#fff'; ctx.strokeStyle = '#000'; ctx.lineWidth = 3; ctx.strokeText(s.call, p[0] + 6, p[1] + 4); ctx.fillText(s.call, p[0] + 6, p[1] + 4); } }
    // QTH et chemin (grand cercle) vers la cible
    const hp = P(home); if (hp) { ctx.beginPath(); ctx.arc(hp[0], hp[1], 5, 0, 7); ctx.fillStyle = '#dc2626'; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke(); }
    if (O.path && target) { ctx.beginPath(); path({ type: 'LineString', coordinates: [home, target] }); ctx.strokeStyle = '#facc15'; ctx.lineWidth = 2.2; ctx.setLineDash([7, 4]); ctx.stroke(); ctx.setLineDash([]);
      const tp = P(target); if (tp) { ctx.beginPath(); ctx.arc(tp[0], tp[1], 4.5, 0, 7); ctx.fillStyle = '#facc15'; ctx.fill(); ctx.strokeStyle = '#000'; ctx.stroke(); } }
    // échelle (km)
    const c0 = P.invert([w / 2 - 50, h / 2]), c1 = P.invert([w / 2 + 50, h / 2]); // échelle mesurée au centre de la carte
    if (c0 && c1 && !isNaN(c0[0]) && !isNaN(c1[0])) { const km = Math.round(d3.geoDistance(c0, c1) * 6371); ctx.strokeStyle = '#ef4444'; ctx.fillStyle = '#ef4444'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(w - 160, h - 26); ctx.lineTo(w - 60, h - 26); ctx.stroke();
      ctx.font = '700 11px Arial'; ctx.fillText('0', w - 163, h - 32); ctx.fillText(km + ' KM', w - 92, h - 32); }
  }
  const setTarget = (ll, label) => { target = ll; const d = Math.round(d3.geoDistance(home, ll) * 6371), az = azimuth(home, ll); sAz.textContent = `Azimut : ${az.toFixed(1)}°`; sDist.textContent = `Distance : ${d} km`; sObj.textContent = label || ll2loc(ll[0], ll[1]); draw(); };
  const fit = () => { const r = cv.parentElement.getBoundingClientRect(); cv.width = Math.max(200, Math.floor(r.width)); cv.height = Math.max(150, Math.floor(r.height)); draw(); };
  const save = () => { store.set('wmRot', rot); store.set('wmScale', k); };
  // rotation (sphère) ou déplacement (autres projections) à la souris ; molette = zoom
  let drag = null;
  cv.addEventListener('mousedown', (e) => { drag = { x: e.clientX, y: e.clientY, rot: rot.slice(), pan: pan.slice(), moved: false }; });
  addEventListener('mouseup', () => { if (drag) { if (drag.moved) save(); drag = null; } });
  cv.addEventListener('mousemove', (e) => {
    const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    if (drag) { const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      if (O.proj === 'ortho') { const s = 90 / (Math.min(cv.width, cv.height) / 2.1 * k) * 1.3; rot = [drag.rot[0] + dx * s, Math.max(-90, Math.min(90, drag.rot[1] - dy * s))]; } else if (O.proj === 'azeq') pan = [drag.pan[0] + dx, drag.pan[1] + dy]; else { rot = [drag.rot[0] + dx * 0.3, 0]; pan = [drag.pan[0], drag.pan[1] + dy]; }
      draw(); return; }
    const ll = proj().invert([x, y]); if (!ll || isNaN(ll[0]) || (O.proj === 'ortho' && d3.geoDistance(ll, [-rot[0], -rot[1]]) > Math.PI / 2)) { sLoc.textContent = ''; return; }
    const d = Math.round(d3.geoDistance(home, ll) * 6371), az = azimuth(home, ll); sLoc.textContent = `${ll2loc(ll[0], ll[1])}  ${Math.abs(ll[1]).toFixed(2)}${ll[1] >= 0 ? 'N' : 'S'} ${Math.abs(ll[0]).toFixed(2)}${ll[0] >= 0 ? 'E' : 'W'}`;
    if (!target) { sAz.textContent = `Azimut : ${az.toFixed(1)}°`; sDist.textContent = `Distance : ${d} km`; }
    let best = null, bd = 64; if (O.dxcc || O.spots) for (const en of ents) { const p = proj()([en.lon, en.lat]); if (!p) continue; const q = (p[0] - x) ** 2 + (p[1] - y) ** 2; if (q < bd) { bd = q; best = en; } }
    cv.title = best ? `${best.abbr} — ${best.name} : ${best.st & 6 ? 'confirmé' : best.st ? 'contacté' : 'pas contacté'}` : '';
  });
  cv.addEventListener('click', (e) => { if (drag && drag.moved) return; const r = cv.getBoundingClientRect(), ll = proj().invert([e.clientX - r.left, e.clientY - r.top]); if (ll && !isNaN(ll[0])) setTarget(ll); });
  cv.addEventListener('wheel', (e) => { e.preventDefault(); k = Math.min(40, Math.max(0.5, k * (e.deltaY < 0 ? 1.2 : 1 / 1.2))); draw(); save(); }, { passive: false });
  const zoom = (f) => { k = Math.min(40, Math.max(0.5, k * f)); draw(); save(); };
  const tog = (key, b) => { O[key] = !O[key]; store.set({ grid: 'wmGrid', path: 'wmPath', spots: 'wmSpots', names: 'wmNames' }[key], O[key]); b.classList.toggle('on', O[key]); if (key === 'spots' && O.spots) loadSpots(); draw(); };
  const tb = (t, key, tip) => { const b = el('button', { class: 'wmb' + (O[key] ? ' on' : ''), title: tip, onclick: () => tog(key, b) }, t); return b; };
  const sel = (opts, v, l, fn) => { const s = el('select', { 'aria-label': l }, ...opts.map(([x, t]) => el('option', { value: x, selected: x === v }, t))); s.addEventListener('change', () => fn(s.value)); return s; };
  const bandOpts = [['', '—'], ['*', 'Toutes'], ...W.bands.map((b) => [b, b])];
  const reload = async () => { const q = new URLSearchParams({ band: (O.dxcc === '*' ? '' : O.dxcc) || (O.loc === '*' ? '' : O.loc) || '', mode: O.mode, dxcc: O.dxcc ? 1 : 0 });
    msg.textContent = 'Lecture du log…'; try { const r = await api('/api/worldmap?' + q); ents = r.ents; grids = O.loc ? (await api('/api/worldmap?' + new URLSearchParams({ band: O.loc === '*' ? '' : O.loc, mode: O.mode, dxcc: 0 }))).grids : []; msg.textContent = worldTopo ? '' : msg.textContent; } catch (e) { msg.textContent = e.message; } draw(); };
  const loadSpots = async () => { try { spots = (await api('/api/cluster/spots?n=300')).spots.filter((s) => Date.now() - s.at < 30 * 60e3); } catch (_) { spots = []; } draw(); };
  const bHome = el('button', { class: 'wmb', title: 'Centrer sur mon QTH', onclick: () => { rot = [-home[0], -home[1]]; pan = [0, 0]; draw(); save(); } }, 'QTH');
  const bDx = el('button', { class: 'wmb', title: 'Station DX de la fenêtre Ajout de QSO (ou dernier indicatif consulté)', onclick: () => { const g = S.lastGeo; if (!g) return (msg.textContent = 'Tapez un indicatif dans l’Ajout de QSO'); rot = [-g.lon, -g.lat]; setTarget([g.lon, g.lat], `${g.call} ${g.country || ''}`); save(); } }, 'DX');
  makeWin(id, 'Mappemonde', el('div', { class: 'wmwin' }, el('div', { class: 'wmtools' },
    tb('▦', 'grid', 'Méridiens et parallèles'), bHome, tb('⟋', 'path', 'Chemin (grand cercle) vers le point cliqué'), bDx, el('button', { class: 'wmb', title: 'Zoom avant', 'aria-label': 'Zoom avant', onclick: () => zoom(1.4) }, '🔍+'),
    el('button', { class: 'wmb', title: 'Zoom arrière', 'aria-label': 'Zoom arrière', onclick: () => zoom(1 / 1.4) }, '🔍−'), el('button', { class: 'wmb', title: 'Vue d’ensemble', onclick: () => { k = 1; pan = [0, 0]; draw(); save(); } }, '🌍'),
    tb('Spots', 'spots', 'Spots du DX-Cluster (30 min)'), tb('Noms', 'names', 'Préfixes DXCC sur la carte (zoom)'),
    el('label', { class: 'wml' }, 'DXCC’s :', sel(bandOpts, O.dxcc, 'DXCC', (v) => { O.dxcc = v; store.set('wmDxcc', v); reload(); })),
    el('label', { class: 'wml' }, 'QTH Locator :', sel(bandOpts, O.loc, 'QTH Locator', (v) => { O.loc = v; store.set('wmLoc', v); reload(); })),
    el('label', { class: 'wml' }, 'Modes :', sel([['', 'Tous'], ...W.modes.map((m) => [m, m])], O.mode, 'Modes', (v) => { O.mode = v; store.set('wmMode', v); reload(); })),
    el('label', { class: 'wml' }, 'Projection :', sel(Object.entries(PROJ), O.proj, 'Projection', (v) => { O.proj = v; store.set('wmProj', v); pan = [0, 0]; draw(); })),
    el('button', { class: 'wmb', onclick: () => winWmObjects() }, 'Objets')),
    el('div', { class: 'wmbox' }, cv), el('div', { class: 'wmstat' }, sObj, sAz, sDist, sLoc, el('span', { class: 'wmleg' }, el('i', { style: 'background:#16a34a' }), 'confirmé ', el('i', { style: 'background:#facc15' }), 'contacté ', el('i', { style: 'background:#dc2626' }), 'pas contacté'), msg)),
    { w: Math.min(1300, $('#desk').clientWidth - 20), h: Math.min(660, $('#desk').clientHeight - 20), x: 10, y: 4 });
  const w = wins.get(id); w.wm = { center: (ll, label) => { if (O.proj === 'ortho') rot = [-ll[0], -ll[1]]; else rot = [-ll[0], 0]; pan = [0, 0]; setTarget(ll, label); save(); }, ents: () => ents, countries, grids: () => grids, spots: () => spots };
  new ResizeObserver(() => fit()).observe(cv.parentElement);
  const tick = setInterval(draw, 60e3); w.onclose = () => clearInterval(tick);
  fit(); if (O.dxcc || O.loc) reload(); if (O.spots) loadSpots();
}
// Carte du Monde › Objets : couches (Pays, DXCC, Locators contactés, Spots) et leurs objets ; clic = centrer la carte
function winWmObjects() {
  const id = 'wmobjects'; if (wins.has(id)) return makeWin(id);
  const wm = () => wins.get('worldmap') && wins.get('worldmap').wm; if (!wm()) return;
  const LAY = { pays: 'Pays (frontières)', dxcc: 'DXCC', loc: 'Locators contactés', spots: 'Spots du DX-Cluster' };
  const lay = el('select', { 'aria-label': 'Couche' }, ...Object.entries(LAY).map(([k, t]) => el('option', { value: k }, t))), q = el('input', { 'aria-label': 'Recherche', placeholder: 'recherche…' }), list = el('div', { class: 'ctlist wmlist', role: 'listbox' });
  let sortAZ = true;
  const items = () => { const m = wm(); if (!m) return [];
    if (lay.value === 'pays') return m.countries.map((f) => { const c = d3.geoCentroid(f); return { t: f.properties.name || String(f.id), ll: c }; });
    if (lay.value === 'dxcc') return m.ents().map((e) => ({ t: `${e.abbr} — ${e.name}${e.st & 6 ? ' (confirmé)' : e.st ? ' (contacté)' : ''}`, ll: [e.lon, e.lat] }));
    if (lay.value === 'loc') return m.grids().map((g) => ({ t: `${g.g} — ${g.n} QSO${g.c || g.l ? ', confirmé' : ''}`, ll: [(g.g.charCodeAt(0) - 65) * 20 - 180 + +g.g[2] * 2 + 1, (g.g.charCodeAt(1) - 65) * 10 - 90 + +g.g[3] + 0.5] }));
    return m.spots().map((s) => { const e = m.ents().find((x) => x.abbr === s.dxcc); return e ? { t: `${s.call} — ${s.qrg} ${s.mode || ''}`, ll: [e.lon, e.lat] } : null; }).filter(Boolean); };
  const drawL = () => { const f = q.value.trim().toLowerCase(); let it = items().filter((x) => !f || x.t.toLowerCase().includes(f)); if (sortAZ) it.sort((a, b) => a.t.localeCompare(b.t, 'fr'));
    list.replaceChildren(...it.slice(0, 2000).map((x) => el('div', { class: 'cti', role: 'option', tabindex: 0, onclick: () => wm() && wm().center(x.ll, x.t) }, x.t))); };
  lay.addEventListener('change', drawL); q.addEventListener('input', drawL);
  makeWin(id, 'Objets couche', el('div', { class: 'wmobjwin' }, el('label', { class: 'agl' }, el('span', {}, 'Couche :'), lay), list, el('label', { class: 'agl' }, el('span', {}, 'Recherche :'), q),
    el('div', { class: 'wbtns' }, el('button', { onclick: () => { sortAZ = !sortAZ; drawL(); } }, 'Tri'), el('button', { onclick: () => closeWin(id) }, '✖ Fermer'))), { w: 380, h: 520, x: 60, y: 60 });
  drawL();
}
// ---------------------------------------------------------------- Affiche › K1EL WinKeyer : manipulateur CW branché en USB sur le PC (Web Serial, 1200 bauds 8N2)
const WK = { port: null, writer: null, reader: null, ok: false, ver: 0, subs: new Set(), echo: '' };
// macros comme Swisslog : nom, raccourci (F1…F12), répéter, étiquette de bouton, texte (%MY_CALL%, %CALL%, %RSTS%… ; [L] = enregistre le QSO)
const WK_MACROS = [{ n: 'CQ', key: 'F1', rep: 3, btn: 'CQ', t: 'CQ CQ CQ DE %MY_CALL% %MY_CALL% %MY_CALL% K' }, { n: 'QRZ', key: 'F3', rep: 1, btn: 'QRZ', t: 'QRZ DE %MY_CALL% K' },
  { n: 'Reply', key: 'F2', rep: 1, btn: 'Reply', t: '%CALL% DE %MY_CALL% UR %RSTS% %RSTS% IN %MY_QTH% %MY_QTH% BK' }, { n: 'TU + LOG QSO', key: 'F4', rep: 1, btn: '73', t: 'DE %MY_CALL% [L]' }];
const WK_VARS = [['%CALL%', 'Indicatif'], ['%MY_CALL%', 'Mon indicatif'], ['%RSTS%', 'RST envoyé (9 → N)'], ['%RSTR%', 'RST reçu'], ['%NAME%', 'Opérateur'], ['%QTH%', 'QTH'], ['%LOC%', 'QTH-Locator'],
  ['%MY_QTH%', 'Mon QTH'], ['%MY_LOC%', 'Mon locator'], ['%MY_NAME%', 'Mon prénom'], ['%NR%', 'N° envoyé'], ['[L]', 'Enregistre le QSO']];
const WK_OPT_DEF = { keyMode: 0, ultimatic: 0, weight: 50, switchpoint: 50, potMin: 5, potMax: 25, pttLead: 0, pttTail: 0, letterSpace: '1.0', farns: 18, farnsOff: true, pin5: 'sidetone', sidetone: 752,
  autospace: true, contest: false, swap: false, paddleEcho: true, watchdog: true, serialEcho: true, potSpeed: false, firstExt: 0, comp: 0, ratio: 3, colWait: '#ffffff', colWk: '#2563eb', colTx: '#ffffff' };
const wkConf = () => { const s = store.get('wk', {}); let m = Array.isArray(s.macros) && s.macros.length && s.macros[0].t !== undefined && s.macros[0].key !== undefined ? s.macros : WK_MACROS.map((x) => ({ ...x }));
  return { wpm: 16, breakin: true, ...s, macros: m, opt: { ...WK_OPT_DEF, ...(s.opt || {}) } }; };
const wkSave = (patch) => store.set('wk', { ...store.get('wk', {}), ...patch });
const wkNotify = () => { for (const f of WK.subs) f(); };
async function wkWrite(bytes) { if (WK.writer) await WK.writer.write(bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes)); }
async function wkConnect() {
  if (!('serial' in navigator)) return alertWin('Ce navigateur ne permet pas de piloter le WinKeyer : utilisez Chrome ou Edge (Web Serial).');
  try {
    WK.port = await navigator.serial.requestPort(); await WK.port.open({ baudRate: 1200, dataBits: 8, stopBits: 2, parity: 'none' });
    WK.writer = WK.port.writable.getWriter(); WK.ok = true;
    (async () => { const rd = WK.port.readable.getReader(); WK.reader = rd;
      try { for (;;) { const { value, done } = await rd.read(); if (done) break;
        for (const b of value) { if (!WK.ver && b >= 10 && b <= 40) { WK.ver = b; continue; } if ((b & 0xc0) === 0xc0 || (b & 0xc0) === 0x80) continue; WK.echo += String.fromCharCode(b); }
        if (WK.echo.length > 5000) WK.echo = WK.echo.slice(-4000); wkNotify(); } } catch (_) {} finally { try { rd.releaseLock(); } catch (_) {} } })();
    await wkWrite([0x00, 0x02]); // Admin : Host Open (le WinKeyer répond par sa version)
    await new Promise((r) => setTimeout(r, 300)); await wkApply(); wkNotify();
  } catch (e) { if (e.name !== 'NotFoundError') alertWin('Connexion au WinKeyer impossible : ' + e.message); WK.ok = false; wkNotify(); }
}
// envoie les « Réglages de Winkeyer » (protocole WK2 / WK3) au boîtier
async function wkApply() {
  if (!WK.ok) return; const c = wkConf(), o = c.opt, B = (n) => Math.max(0, Math.min(255, Math.round(+n || 0)));
  const mode = (o.watchdog ? 0 : 0x80) | (o.paddleEcho ? 0x40 : 0) | ((+o.keyMode & 3) << 4) | (o.swap ? 0x08 : 0) | (o.serialEcho ? 0x04 : 0) | (o.autospace ? 0x02 : 0) | (o.contest ? 0x01 : 0);
  const pin = ((+o.ultimatic & 3) << 6) | 0x08 | (o.pin5 === 'sidetone' ? 0x02 : 0x01); // sortie de manip 1, broche 5 = tonalité locale ou PTT
  const st = WK.ver >= 30 ? B(62500 / Math.max(200, +o.sidetone || 752)) : Math.max(1, Math.min(10, Math.round(4000 / Math.max(400, +o.sidetone || 750))));
  const cmds = [[0x0e, mode], [0x09, pin], [0x01, st], [0x03, B(o.weight)], [0x12, B(o.switchpoint)], [0x04, B(o.pttLead / 10), B(o.pttTail / 10)], [0x05, B(o.potMin), B(Math.max(1, o.potMax - o.potMin)), 0],
    [0x0d, o.farnsOff ? 0 : B(o.farns)], [0x10, B(o.firstExt)], [0x11, B(o.comp)], [0x17, B(Math.max(33, Math.min(66, (+o.ratio || 3) * 50 / 3)))], [0x02, o.potSpeed ? 0 : Math.max(5, Math.min(99, +c.wpm || 16))]];
  for (const x of cmds) await wkWrite(x);
}
async function wkDisconnect() {
  try { await wkWrite([0x00, 0x03]); } catch (_) {} // Admin : Host Close
  WK.ok = false; try { if (WK.reader) await WK.reader.cancel(); } catch (_) {} try { if (WK.writer) WK.writer.releaseLock(); } catch (_) {} try { if (WK.port) await WK.port.close(); } catch (_) {}
  WK.port = WK.writer = WK.reader = null; WK.ver = 0; wkNotify();
}
// texte → caractères CW acceptés par le WinKeyer (majuscules ; les autres signes sont ignorés)
const wkText = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9 .,?/=+\-:'()"@!&;_$]/g, '');
async function wkSend(t) { const s = wkText(t); if (!s || !WK.ok) return false; await wkWrite(new TextEncoder().encode(s)); return true; }
// champs de variable (fenêtre Ajout de QSO, Mon QTH)
function wkExpand(t) {
  const w = wins.get('add'), v = (l) => (w && w.querySelector(`[aria-label="${l}"]`) ? w.querySelector(`[aria-label="${l}"]`).value.trim() : '');
  const mq = (CONFIG && (CONFIG.myqths || []).find((x) => x.abbr === CONFIG.myqth)) || {}, cut = (r) => String(r || '').replace(/9/g, 'N');
  const map = { '%CALL%': v('Indicatif') || '?', '%MY_CALL%': S.info.myCall || 'ON6DP', '%RSTS%': cut(v('RST envoyé') || '599'), '%RSTR%': v('RST reçu'), '%NAME%': v('Opérateur'), '%QTH%': v('QTH'), '%LOC%': v('QTH-Locator'),
    '%MY_QTH%': String(mq.qth || '').replace(/\s*\(.*\)$/, ''), '%MY_LOC%': (mq.grid || S.info.myGrid || ''), '%MY_NAME%': mq.opname || '', '%NR%': v('Numéro envoyé'),
    '{MYCALL}': S.info.myCall || 'ON6DP', '{CALL}': v('Indicatif') || '?', '{RST}': cut(v('RST envoyé') || '599'), '{NAME}': v('Opérateur'), '{QTH}': v('QTH'), '{LOC}': (S.info.myGrid || '').slice(0, 4) };
  return t.replace(/%[A-Z_]+%|\{[A-Z]+\}/g, (k) => (k in map ? map[k] : k));
}
let wkPlay = null; // envoie une macro (utilisée aussi par les touches F1…F12)
function winKeyer() {
  const id = 'winkeyer'; if (wins.has(id)) return makeWin(id);
  const c = wkConf();
  const inp = el('textarea', { class: 'wkin', 'aria-label': 'Entrée CW', spellcheck: 'false' }), echo = el('div', { class: 'wkecho', 'aria-live': 'polite' }), st = el('span', { class: 'gmsg' });
  const sp = el('input', { type: 'range', min: 5, max: 50, value: c.wpm, 'aria-label': 'Vitesse' }), spn = el('input', { type: 'number', min: 5, max: 99, value: c.wpm, 'aria-label': 'Vitesse (mpm)', style: 'width:56px' });
  const setWpm = (n) => { n = Math.max(5, Math.min(99, +n || 16)); sp.value = n; spn.value = n; wkSave({ wpm: n }); if (WK.ok) wkWrite([0x02, n]); };
  sp.addEventListener('input', () => setWpm(sp.value)); spn.addEventListener('change', () => setWpm(spn.value));
  let breakin = c.breakin; const bBrk = el('button', { class: 'wkbrk' + (breakin ? ' on' : ''), title: 'Break-in : les caractères partent dès qu’on les tape (sinon : la ligne part avec Entrée)', onclick: () => { breakin = !breakin; bBrk.classList.toggle('on', breakin); wkSave({ breakin }); } }, 'Break-in');
  inp.addEventListener('beforeinput', (e) => { if (!breakin || !WK.ok) return; if (e.inputType === 'insertText' && e.data) wkSend(e.data); });
  inp.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); wkWrite([0x0a]); }
    if (e.key === 'Enter' && !e.shiftKey) { if (!breakin) { e.preventDefault(); const lines = inp.value.split('\n'); wkSend(lines[lines.length - 1] + ' '); inp.value += '\n'; } else if (WK.ok) wkSend(' '); } });
  const play = (m) => { if (!m) return; const log = /\[L\]|\{LOG\}/.test(m.t), one = wkExpand(m.t.replace(/\[L\]|\{LOG\}/g, '')).trim(), s = Array(Math.max(1, +m.rep || 1)).fill(one).join(' ');
    if (!WK.ok) { st.textContent = 'WinKeyer non connecté'; return; } wkSend(s + ' ');
    inp.value += (inp.value && !inp.value.endsWith('\n') ? '\n' : '') + s + '\n'; inp.scrollTop = inp.scrollHeight;
    if (log) { const w = wins.get('add'), b = w && [...w.querySelectorAll('button')].find((x) => (x.dataset.fr || x.textContent) === 'Sauve'); if (b) { b.click(); st.textContent = 'QSO enregistré'; } else st.textContent = 'Pas de fenêtre Ajout de QSO ouverte : QSO non enregistré'; } };
  wkPlay = play;
  const macros = el('select', { 'aria-label': 'Macros' }, el('option', { value: '' }, ''), ...c.macros.map((m, i) => [m, i]).sort((x, y) => x[0].n.localeCompare(y[0].n, 'fr', { numeric: true })).map(([m, i]) => el('option', { value: i, title: m.t }, m.n)));
  macros.addEventListener('change', () => { if (macros.value !== '') { play(wkConf().macros[+macros.value]); macros.value = ''; } });
  const tune = el('button', { title: 'Accord : porteuse (clé enfoncée) — cliquer encore pour arrêter', onclick: () => { const on = !tune.classList.contains('on'); tune.classList.toggle('on', on); if (WK.ok) wkWrite([0x0b, on ? 1 : 0]); } }, '⎍ Tune');
  const bConn = el('button', { onclick: () => (WK.ok ? wkDisconnect() : wkConnect()) });
  const mBtns = el('div', { class: 'wkmb' }, ...c.macros.filter((m) => m.btn).map((m) => el('button', { title: `${m.n}${m.key ? ' (' + m.key + ')' : ''} : ${m.t}`, onclick: () => play(m) }, m.btn)));
  const draw = () => { const w = wins.get(id); if (w) w.setTitle(`K1EL WinKeyer: ${WK.ok ? 'Connecté' + (WK.ver ? ' (v' + WK.ver + ')' : '') : 'Déconnecté'}`); bConn.textContent = WK.ok ? '⛔ Déconnecte' : '🔌 Connecte';
    echo.textContent = WK.echo; echo.scrollTop = echo.scrollHeight; const o = wkConf().opt; inp.style.background = o.colWait; echo.style.color = o.colWk; };
  makeWin(id, 'K1EL WinKeyer: Déconnecté', el('div', { class: 'wkwin' },
    el('div', { class: 'wktools' }, bBrk, el('span', { class: 'wkl' }, 'Vitesse'), sp, spn, el('span', {}, 'mpm'),
      el('button', { title: 'Efface l’entrée et vide le tampon du WinKeyer', onclick: () => { inp.value = ''; WK.echo = ''; draw(); if (WK.ok) wkWrite([0x0a]); } }, '🧽'),
      el('button', { title: 'Réglages de Winkeyer (port, mode de manip, pondération, PTT, tonalité…)', onclick: () => winKeyerOpts() }, '⚙'),
      el('button', { title: 'Editeur de macros CW', onclick: () => winKeyerMacros(() => { closeWin(id); winKeyer(); }) }, '📝'), tune,
      el('span', { class: 'wkl' }, 'Macros'), macros, el('button', { title: 'Envoie la macro choisie', onclick: () => { if (macros.value !== '') play(wkConf().macros[+macros.value]); } }, '▶'), bConn),
    mBtns, el('div', { class: 'wkhead' }, 'Entrée CW'), inp, el('div', { class: 'wkhead' }, 'Echo CW Winkeyer'), echo, st), { w: 860, h: 440, x: 240, y: 80 });
  WK.subs.add(draw); wins.get(id).onclose = () => { WK.subs.delete(draw); wkPlay = null; }; draw(); inp.focus();
}
// touches F1…F12 = macros (fenêtres WinKeyer et Ajout de QSO)
addEventListener('keydown', (e) => {
  if (!/^F([1-9]|1[0-2])$/.test(e.key) || e.ctrlKey || e.altKey || !wkPlay) return; const w = e.target.closest && e.target.closest('.win'); if (!w || !['winkeyer', 'add'].includes(w.dataset.id)) return;
  const m = wkConf().macros.find((x) => x.key === e.key); if (m) { e.preventDefault(); e.stopPropagation(); wkPlay(m); }
}, true);
// Réglages de Winkeyer de K1EL (2e icône)
function winKeyerOpts() {
  const id = 'wkopts'; if (wins.has(id)) return makeWin(id);
  const o = { ...wkConf().opt }, F = {};
  const num = (k, l, mn, mx, st) => (F[k] = el('input', { type: 'number', value: o[k], min: mn, max: mx, step: st || 1, 'aria-label': l, style: 'width:80px' }));
  const sel = (k, l, opts) => (F[k] = el('select', { 'aria-label': l }, ...opts.map(([v, t]) => el('option', { value: v, selected: String(o[k]) === String(v) }, t))));
  const ck = (k, l) => el('label', { class: 'wkck' }, el('span', {}, l), (F[k] = el('input', { type: 'checkbox', checked: !!o[k], 'aria-label': l })));
  const R = (l, e, e2) => el('div', { class: 'wkor' }, el('span', {}, l), e, e2 || '');
  const col = (k, l) => el('div', { class: 'wkcol' }, el('div', { class: 'wkcolh', style: k === 'colWk' ? 'background:#1d4ed8;color:#fff' : k === 'colTx' ? 'color:#dc2626' : '' }, l), (F[k] = el('input', { type: 'color', value: o[k], 'aria-label': l })));
  const port = el('span', { class: 'wkport' }, WK.ok ? `WinKeyer connecté${WK.ver ? ' (v' + WK.ver + ')' : ''}` : 'NONE');
  const wpm = el('input', { type: 'number', value: wkConf().wpm, min: 5, max: 99, 'aria-label': 'Vitesse de manip', style: 'width:80px' }), farnsOff = el('input', { type: 'checkbox', checked: !!o.farnsOff, 'aria-label': 'Désactiver Farnsworth' });
  makeWin(id, 'Réglages de Winkeyer de K1EL', el('div', { class: 'wkopt' }, el('div', { class: 'wkog' },
    el('div', {}, R('Port COM :', port, el('button', { onclick: async () => { if (WK.ok) await wkDisconnect(); await wkConnect(); port.textContent = WK.ok ? 'WinKeyer connecté' : 'NONE'; } }, '🔌 Choisir…')),
      R('Mode de manip :', sel('keyMode', 'Mode de manip', [[0, 'Iambic B'], [1, 'Iambic A'], [2, 'Ultimatic'], [3, 'Bug']])), R('Mode Ultimatic :', sel('ultimatic', 'Mode Ultimatic', [[0, 'Normal'], [1, 'Priorité trait'], [2, 'Priorité point']])),
      R('Vitesse de manip (mpm) :', wpm), R('Point de commutation (%) :', num('switchpoint', 'Point de commutation', 10, 90)), R('Pondération (%) :', num('weight', 'Pondération', 10, 90)),
      R('Vitesse minimale pot (mpm) :', num('potMin', 'Vitesse minimale pot', 5, 99), el('span', {}, ' max : ', num('potMax', 'Vitesse maximale pot', 5, 99))),
      R('Délai ouverture PTT (ms) :', num('pttLead', 'Délai ouverture PTT', 0, 2550, 10)), R('Délai fermeture PTT (ms) :', num('pttTail', 'Délai fermeture PTT', 0, 2550, 10)),
      R('Temps intercalaire :', sel('letterSpace', 'Temps intercalaire', ['1.0', '1.5', '2.0', '2.5', '3.0'].map((x) => [x, x]))), R('Farnsworth :', num('farns', 'Farnsworth', 10, 99), el('label', { class: 'chk' }, ' Désactiver ', farnsOff)),
      R('Configuration des broches :', sel('pin5', 'Configuration des broches', [['sidetone', 'Pin 5 = Tonalité locale'], ['ptt', 'Pin 5 = PTT']]))),
    el('div', {}, ck('autospace', 'Espacement automatique'), ck('contest', 'Espacement pour les contest'), ck('swap', 'Inverser les pédales de manip'), ck('paddleEcho', 'Echo du manip'), ck('watchdog', 'Supervision manip - watchdog'),
      ck('serialEcho', 'Echo série en retour'), ck('potSpeed', 'Vitesse déterminée par le pot'), R('1ère extension (ms) :', num('firstExt', '1ère extension', 0, 250)), R('Compensation (ms) :', num('comp', 'Compensation', 0, 250)),
      R('Rapport point/trait = 1 / ', num('ratio', 'Rapport point trait', 2, 4, 0.1)), R('Tonalité locale (Hz) :', num('sidetone', 'Tonalité locale', 300, 2000, 1)))),
    el('fieldset', { class: 'wkfs' }, el('legend', {}, 'Apparence des caractères dans la fenêtre TX'), el('div', { class: 'wkcols' }, col('colWait', 'En attente de transmission'), col('colWk', 'En WinKeyer'), col('colTx', 'En cours de transmission'))),
    el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: async () => {
      const n = { ...o, farnsOff: farnsOff.checked }; for (const [k, e] of Object.entries(F)) n[k] = e.type === 'checkbox' ? e.checked : e.type === 'number' ? +e.value : e.tagName === 'SELECT' && /^\d+$/.test(e.value) && k !== 'letterSpace' ? +e.value : e.value;
      wkSave({ wpm: +wpm.value || 16, opt: n }); await wkApply(); closeWin(id); wkNotify(); } }, '✔ OK'), el('button', { onclick: () => closeWin(id) }, '✖ Annuler'))), { w: 780, x: 240, y: 40 });
}
// Editeur de macros CW (3e icône) : Nom de Macro, Raccourci, Répéter, Etiquette de bouton, Champs de variable, Texte de Macro
function winKeyerMacros(done) {
  const id = 'wkmacros'; if (wins.has(id)) return makeWin(id);
  const list = wkConf().macros.map((m) => ({ ...m })); let cur = list.length ? 0 : -1;
  const F = { n: el('input', { 'aria-label': 'Nom de Macro' }), key: el('select', { 'aria-label': 'Raccourci' }, el('option', { value: '' }, '—'), ...Array.from({ length: 12 }, (_, i) => el('option', { value: 'F' + (i + 1) }, 'F' + (i + 1)))),
    rep: el('input', { type: 'number', min: 1, max: 20, 'aria-label': 'Répéter', style: 'width:70px' }), btn: el('input', { 'aria-label': 'Etiquette de bouton' }), t: el('textarea', { rows: 3, 'aria-label': 'Texte de Macro', spellcheck: 'false' }) };
  const varSel = el('select', { 'aria-label': 'Champs de variable' }, ...WK_VARS.map(([v, l]) => el('option', { value: v }, `${l} ${v}`)));
  const tb = el('tbody');
  const show = () => { const m = list[cur] || { n: '', key: '', rep: 1, btn: '', t: '' }; F.n.value = m.n; F.key.value = m.key || ''; F.rep.value = m.rep || 1; F.btn.value = m.btn || ''; F.t.value = m.t; };
  const drawT = () => tb.replaceChildren(...list.map((m, i) => el('tr', { class: i === cur ? 'cur' : '', onclick: () => { cur = i; show(); drawT(); } }, el('td', {}, m.n), el('td', {}, m.key || ''), el('td', {}, m.btn || ''), el('td', { class: 'n' }, m.rep || 1), el('td', {}, m.t))));
  for (const [k, e] of Object.entries(F)) e.addEventListener('input', () => { if (cur < 0) return; const m = list[cur]; m[k] = k === 'rep' ? +e.value || 1 : e.value; if (k === 'key' && e.value) list.forEach((x, j) => { if (j !== cur && x.key === e.value) x.key = ''; }); drawT(); });
  F.key.addEventListener('change', () => F.key.dispatchEvent(new Event('input')));
  const ins = () => { const v = varSel.value, a = F.t.selectionStart ?? F.t.value.length; F.t.value = F.t.value.slice(0, a) + v + F.t.value.slice(F.t.selectionEnd ?? a); F.t.focus(); F.t.selectionStart = F.t.selectionEnd = a + v.length; F.t.dispatchEvent(new Event('input')); };
  const L = (t, e) => el('label', { class: 'agl' }, el('span', {}, t), e);
  makeWin(id, 'Editeur de macros CW', el('div', { class: 'wkmed' },
    el('div', { class: 'sttools' }, el('button', { onclick: () => { list.push({ n: 'Macro ' + (list.length + 1), key: '', rep: 1, btn: '', t: '' }); cur = list.length - 1; show(); drawT(); F.n.focus(); } }, '➕ Nouvelle'),
      el('button', { onclick: () => { if (cur < 0) return; list.splice(cur, 1); cur = Math.min(cur, list.length - 1); show(); drawT(); } }, '➖ Supprime'),
      el('button', { onclick: () => { if (cur > 0) { [list[cur - 1], list[cur]] = [list[cur], list[cur - 1]]; cur--; drawT(); } } }, '▲'), el('button', { onclick: () => { if (cur >= 0 && cur < list.length - 1) { [list[cur + 1], list[cur]] = [list[cur], list[cur + 1]]; cur++; drawT(); } } }, '▼'),
      el('button', { onclick: () => { wkSave({ macros: WK_MACROS.map((x) => ({ ...x })) }); closeWin(id); done && done(); } }, '↺ Macros d’origine')),
    el('div', { class: 'wkmg' }, el('div', {}, L('Nom de Macro :', F.n), L('Raccourci :', F.key), L('Répéter :', F.rep), L('Etiquette de bouton :', F.btn)),
      el('div', {}, L('Champs de variable :', varSel), el('button', { onclick: ins }, 'Insérez le champ sélectionné'))),
    el('div', { class: 'wkhead' }, 'Texte de Macro'), F.t,
    el('div', { class: 'wkmtab swgrid' }, el('table', {}, el('thead', {}, el('tr', {}, ...['Nom de Macro', 'Raccourci', 'Etiquette bouton', 'Répéter', 'Texte de Macro'].map((h) => el('th', {}, h)))), tb)),
    el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: () => { wkSave({ macros: list.filter((m) => m.n.trim()) }); closeWin(id); done && done(); } }, '✔ OK'), el('button', { onclick: () => closeWin(id) }, 'Annuler'))), { w: 720, h: 560, x: 300, y: 50 });
  show(); drawT();
}
// ---------------------------------------------------------------- Interface Transceiver (CAT) : le navigateur parle au TRX par le port USB série (Web Serial, Chrome / Edge)
// transceiver 1 ; protocole Yaesu « nouvelle génération » (FTX-1, FTDX10, FT-710, FTDX101) : FA (VFO A), MD0 (mode), SM0 (S-mètre)
const TRX_MODES = [['LSB', '1'], ['USB', '2'], ['CW-U', '3'], ['FM', '4'], ['AM', '5'], ['RTTY-L', '6'], ['CW-L', '7'], ['DATA-L', '8'], ['RTTY-U', '9'], ['DATA-FM', 'A'], ['FM-N', 'B'], ['DATA-U', 'C'], ['AM-N', 'D'], ['PSK', 'E'], ['D-FM-N', 'F']];
const TRX_FT8 = { '160m': 1840, '80m': 3573, '60m': 5357, '40m': 7074, '30m': 10136, '20m': 14074, '17m': 18100, '15m': 21074, '12m': 24915, '10m': 28074, '6m': 50313, '4m': 70154, '2m': 144174 }; // bande choisie : fréquence d'appel FT8
const TRX_BTNS = ['USB', 'LSB', 'CW-U', 'CW-L', 'AM', 'FM', 'DATA-U', 'DATA-L', 'RTTY-U', 'RTTY-L', 'DATA-FM', 'D-FM-N'];
const TRX = { port: null, writer: null, reader: null, buf: '', freq: 0, mode: '', smeter: 0, freqB: 0, modeB: '', smeterB: 0, tx: 0, vs: 0, muteA: false, muteB: false, ok: false, poll: null, subs: new Set() }; // freqB / modeB : VFO B (SUB) ; tx : VFO d'émission (0 = A, 1 = B)
// 8 transceivers (Options › Interface Transceiver) ; celui choisi comme actif est piloté par le CAT
const TRX_NAMES = ['FTX-1', 'GUOHETEC PMR-171', 'Transceiver 3', 'Transceiver 4', 'Transceiver 5', 'Transceiver 6', 'Transceiver 7', 'Transceiver 8'];
const trxActive = () => +store.get('trxActive', 1) || 1;
const trxConfN = (n) => ({ name: TRX_NAMES[n - 1], baud: 38400, poll: 400, follow: true, vfoB: true, ...store.get('trx' + n, {}) });
const trxConf = () => trxConfN(trxActive());
const trxLogMode = (m) => (/^(USB|LSB)$/.test(m) ? 'SSB' : /^CW/.test(m) ? 'CW' : /^RTTY/.test(m) ? 'RTTY' : /^(AM|AM-N)$/.test(m) ? 'AM' : /^(FM|FM-N)$/.test(m) ? 'FM' : '');
async function trxSend(cmd) { if (!TRX.writer) return; await TRX.writer.write(new TextEncoder().encode(cmd)); }
// afficheur 2 de la barre d'outils : VFO B (SUB) des TRX à deux VFO ; « TX » marque le VFO d'émission (split)
// split (le VFO d'émission n'est pas le VFO choisi) : « TX » sur le VFO qui émet, « RX » sur celui qui reçoit ; hors split, rien
const trxSplit = () => trxTwo() && TRX.tx !== TRX.vs;
function trxBadge(e, two, v) { const sp = two && trxSplit(); e.hidden = !sp; if (sp) { const tx = TRX.tx === v; e.textContent = tx ? 'TX' : 'RX'; e.classList.toggle('rx', !tx); } }
function lcdB() {
  const b = document.getElementById('lcd2'); if (!b) return; const on = TRX.ok && TRX.freqB > 0 && trxConf().vfoB !== false; b.hidden = !on;
  if (on) { $('#lcd2-f').textContent = lcdFreq(TRX.freqB); $('#lcd2-m').textContent = TRX.modeB; }
  const a1 = document.getElementById('lcd1'); if (a1) { a1.classList.toggle('vsel', TRX.ok && (!on || TRX.vs === 0)); a1.classList.toggle('voff', TRX.ok && TRX.muteA); } b.classList.toggle('vsel', on && TRX.vs === 1); b.classList.toggle('voff', on && TRX.muteB);
  const s2 = document.getElementById('smeter2'); if (s2) s2.classList.toggle('voff', on && TRX.muteB);
  const ta = document.getElementById('lcd-tx'), tb = document.getElementById('lcd2-tx'); if (ta) trxBadge(ta, on, 0); if (tb) trxBadge(tb, on, 1);
}
function trxNotify() { for (const f of TRX.subs) f(); smeterDraw(); lcdB(); const tb = document.getElementById('tbtrx'); if (tb) { tb.hidden = !TRX.ok; const cm = trxCur().mode; tb.querySelectorAll('.trxmb').forEach((x) => x.classList.toggle('on', x.dataset.m === cm)); } const b = document.querySelector('.lcdbox'); if (b) { b.title = TRX.ok ? `VFO A / MAIN (${trxConf().name}) — clic : choisir ce VFO ; double-clic : Interface Transceiver` : 'Fréquence / mode du dernier QSO saisi — clic : Interface Transceiver'; b.classList.toggle('cat', TRX.ok); } }
// valeur Yaesu SM0 0…255 : 0 = S0, ~130 = S9, 255 = S9+60 dB
const sText = (r) => (r <= 130 ? 'S' + Math.round(r / 130 * 9) : 'S9+' + Math.round((r - 130) / 125 * 60));
function smeterDraw() {
  const i = document.getElementById('smeter-i'), v = document.getElementById('smeter-v'); if (!i || !v) return;
  const r = TRX.ok ? TRX.smeter : 0; i.style.width = Math.min(100, r / 2.55) + '%'; i.classList.toggle('over', r > 130);
  v.textContent = !TRX.ok ? 'S-' : sText(r);
  // S-mètre du VFO B / SUB, à côté de l'afficheur 2
  const b = document.getElementById('smeter2'); if (!b) return; const on = TRX.ok && TRX.freqB > 0 && trxConf().vfoB !== false; b.hidden = !on || !prefs.smeter;
  if (on) { const r2 = TRX.smeterB, i2 = document.getElementById('smeter2-i'); i2.style.width = Math.min(100, r2 / 2.55) + '%'; i2.classList.toggle('over', r2 > 130); document.getElementById('smeter2-v').textContent = '2 ' + sText(r2); }
}
function trxParse(r) {
  let m;
  if ((m = /^FA(\d{8,11})$/.exec(r))) { const f = +m[1] / 1000; if (f !== TRX.freq) { TRX.freq = f; trxFollow(); } }
  else if ((m = /^MD0([0-9A-F])$/.exec(r))) { const md = (TRX_MODES.find((x) => x[1] === m[1]) || [''])[0]; if (md !== TRX.mode) { TRX.mode = md; trxFollow(); } }
  else if ((m = /^SM0(\d{3})$/.exec(r))) TRX.smeter = +m[1];
  else if ((m = /^FB(\d{8,11})$/.exec(r))) { const f = +m[1] / 1000; if (f !== TRX.freqB) { TRX.freqB = f; if (TRX.vs) trxFollow(); } }
  else if ((m = /^MD1([0-9A-F])$/.exec(r))) { const md = (TRX_MODES.find((x) => x[1] === m[1]) || [''])[0]; if (md !== TRX.modeB) { TRX.modeB = md; if (TRX.vs) trxFollow(); } }
  else if ((m = /^VS([01])$/.exec(r))) { if (+m[1] !== TRX.vs) { TRX.vs = +m[1]; trxFollow(); } }
  else if ((m = /^SM1(\d{3})$/.exec(r))) TRX.smeterB = +m[1];
  else if ((m = /^FT([01])$/.exec(r))) TRX.tx = +m[1];
  else if ((m = /^FR([01])([01])$/.exec(r))) { TRX.muteA = m[1] === '1'; TRX.muteB = m[2] === '1'; } // récepteur MAIN / SUB coupé (« mute »)
  trxNotify();
}
// la QRG du TRX suit dans le log : afficheur, Ajout de QSO (tant que l'indicatif n'est pas tapé)
// VFO actif (choisi par un clic sur l'afficheur 1 ou 2) : c'est lui que règlent les boutons de mode, la bande et la carte de bande, et lui qui suit dans l'Ajout de QSO
const trxTwo = () => TRX.ok && TRX.freqB > 0 && trxConf().vfoB !== false;
const trxCur = () => (TRX.vs && trxTwo() ? { freq: TRX.freqB, mode: TRX.modeB } : { freq: TRX.freq, mode: TRX.mode });
function trxSelVfo(v) { if (!TRX.ok) return; if (v && !trxTwo()) v = 0; trxSend('VS' + v + ';'); TRX.vs = v; trxFollow(); trxNotify(); }
// FT2 = émission sur MAIN, FT3 = émission sur SUB (FT0 / FT1 basculent l'émetteur ON / OFF : jamais utilisés)
function trxSetTx(v) { if (!TRX.ok) return; trxSend('FT' + (v ? 3 : 2) + ';'); }
function trxFollow() {
  if (TRX.freq) { const l = $('#lcd-f'); if (l) l.textContent = lcdFreq(TRX.freq); const lm = $('#lcd-m'); if (lm) lm.textContent = trxLogMode(TRX.mode) || TRX.mode; }
  const C = trxCur(); if (!C.freq) return; store.set('lastFreq', C.freq);
  const w = wins.get('add'); if (!w || !trxConf().follow) return; const call = w.querySelector('.callin'); if (call && call.value.trim()) return;
  const fq = w.querySelector('input[aria-label="QRG en kHz"]'); if (fq && fq.value !== String(C.freq)) { fq.value = String(C.freq); fq.dispatchEvent(new Event('change', { bubbles: true })); }
  const md = w.querySelector('[aria-label="Mode"]'), lm2 = trxLogMode(C.mode); if (md && lm2 && md.value !== lm2 && [...md.options].some((o) => o.value === lm2)) { md.value = lm2; md.dispatchEvent(new Event('change', { bubbles: true })); }
}
// port du TRX : celui déjà autorisé et retenu (même câble USB) sans redemander ; sinon la liste des ports du navigateur
async function trxPickPort(auto) {
  const saved = store.get('trxPort' + trxActive(), null), ports = await navigator.serial.getPorts().catch(() => []);
  const same = saved ? ports.filter((p) => { const i = p.getInfo(); return i.usbVendorId === saved.v && i.usbProductId === saved.p; }) : [];
  if (same.length) return same[Math.min(saved.i || 0, same.length - 1)];
  if (auto) return null;
  const port = await navigator.serial.requestPort(); const i = port.getInfo(), all = (await navigator.serial.getPorts()).filter((x) => { const j = x.getInfo(); return j.usbVendorId === i.usbVendorId && j.usbProductId === i.usbProductId; });
  store.set('trxPort' + trxActive(), { v: i.usbVendorId, p: i.usbProductId, i: Math.max(0, all.indexOf(port)) }); return port;
}
async function trxConnect(auto) {
  if (!('serial' in navigator)) return auto ? null : alertWin('Ce navigateur ne permet pas de piloter un transceiver : utilisez Chrome ou Edge (Web Serial).');
  try {
    const c = trxConf(); TRX.port = await trxPickPort(auto); if (!TRX.port) return; await TRX.port.open({ baudRate: +c.baud || 38400, dataBits: 8, stopBits: 1, parity: 'none' });
    TRX.writer = TRX.port.writable.getWriter(); TRX.ok = true; trxNotify();
    (async () => { const rd = TRX.port.readable.getReader(); TRX.reader = rd; const dec = new TextDecoder();
      try { for (;;) { const { value, done } = await rd.read(); if (done) break; TRX.buf += dec.decode(value); let i; while ((i = TRX.buf.indexOf(';')) >= 0) { const r = TRX.buf.slice(0, i).trim(); TRX.buf = TRX.buf.slice(i + 1); if (r) trxParse(r); } if (TRX.buf.length > 500) TRX.buf = ''; } }
      catch (_) {} finally { try { rd.releaseLock(); } catch (_) {} } })();
    clearInterval(TRX.poll); TRX.freqB = 0; TRX.modeB = ''; TRX.smeterB = 0; TRX.tx = 0; TRX.vs = 0; TRX.muteA = TRX.muteB = false; TRX.poll = setInterval(() => trxSend('FA;MD0;SM0;' + (c.vfoB !== false ? 'FB;MD1;SM1;FT;VS;FR;' : '')).catch(() => trxDisconnect()), Math.max(150, +c.poll || 400));
    store.set('trxAuto', true);
  } catch (e) { const em = String(e.message || e).replace(/Acc\uFFFDs refus\uFFFD/g, 'Accès refusé'); if (!auto && e.name !== 'NotFoundError') alertWin('Connexion au transceiver impossible : ' + em + (/open|busy|access|refus|denied|\(128\)|\(5\)/i.test(em) ? '\nLe port est déjà ouvert par un autre programme (JTDX, WSJT-X, Swisslog, VSPE…) ou un autre onglet.\nAvec un répartiteur (VSPE), choisissez son port virtuel : Options › Interface Transceiver › « 🔁 Choisir un port COM ».' : '')); TRX.port = null; TRX.ok = false; trxNotify(); }
}
async function trxDisconnect() {
  clearInterval(TRX.poll); TRX.ok = false;
  try { if (TRX.reader) await TRX.reader.cancel(); } catch (_) {} try { if (TRX.writer) TRX.writer.releaseLock(); } catch (_) {} try { if (TRX.port) await TRX.port.close(); } catch (_) {}
  TRX.port = TRX.writer = TRX.reader = null; trxNotify();
}
// utilisée par la Carte de bande (CAT) et les clics sur les spots : règle le TRX sur la QRG (kHz) et le mode
function trxTune(khz, logMode) {
  if (!TRX.ok) return false; const hz = Math.round(khz * 1000), b = TRX.vs && trxTwo() ? 1 : 0; trxSend((b ? 'FB' : 'FA') + String(hz).padStart(9, '0') + ';');
  const want = logMode === 'CW' ? 'CW-U' : logMode === 'SSB' ? (khz < 10000 ? 'LSB' : 'USB') : logMode === 'AM' ? 'AM' : logMode === 'FM' ? 'FM' : logMode === 'RTTY' ? 'RTTY-L' : /^(FT8|FT4|JT65|JT9|PSK|MFSK|Q65|FT2|JS8|OLIVIA)/.test(logMode || '') ? 'DATA-U' : '';
  const code = (TRX_MODES.find((x) => x[0] === want) || [])[1]; if (code) trxSend('MD' + b + code + ';'); return true;
}
function trxSetMode(m) { const code = (TRX_MODES.find((x) => x[0] === m) || [])[1]; if (code) trxSend('MD' + (TRX.vs && trxTwo() ? 1 : 0) + code + ';'); }
function winTrx() {
  const id = 'trx'; if (wins.has(id)) return makeWin(id);
  const c = trxConf();
  const l2f = el('span', { class: 'trxf2' }), l2m = el('span', { class: 'trxm2' }), l2t = el('span', { class: 'lcdtx' }, 'TX'), l1t = el('span', { class: 'lcdtx' }, 'TX'), l2s = el('div', { class: 'trxbar trxbar2' }, el('i')), l2 = el('div', { class: 'trxl2', title: 'VFO B (SUB)' }, el('div', { class: 'trxl2a' }, el('span', { class: 'trxnr2' }, '2'), l2f, el('span', { class: 'trxmw' }, l2m, l2t)), el('div', { class: 'trxl2b' }, el('span', { class: 'trxs2' }, 'S'), l2s));
  const nr = el('span', { class: 'trxnr' }, '1'), fr = el('span', { class: 'trxf' }, '— — —'), md = el('span', { class: 'trxm' }), sm = el('div', { class: 'trxs' }, el('span', {}, 'S'), el('div', { class: 'trxbar' }, el('i')));
  const bConn = el('button', { onclick: () => (TRX.ok ? (store.set('trxAuto', false), trxDisconnect()) : trxConnect()) });
  const btns = TRX_BTNS.map((m) => el('button', { class: 'trxmb', 'data-m': m, onclick: () => trxSetMode(m) }, m));
  const band = el('select', { 'aria-label': 'Bande', title: 'Aller sur la bande (fréquence d’appel FT8 si connue, sinon début de bande)' }, el('option', { value: '' }, 'Bande…'), ...(CONFIG ? CONFIG.bands : []).map((b) => el('option', { value: b[0] }, b[0])));
  const FT8 = TRX_FT8;
  band.addEventListener('change', () => { const b = CONFIG.bands.find((x) => x[0] === band.value); if (b) trxTune(FT8[b[0]] || +b[1], ''); band.value = ''; });
  const toLog = el('button', { class: 'trxdown', title: 'Reporter la QRG et le mode du TRX dans la fenêtre Ajout de QSO', onclick: () => { if (!TRX.freq) return; winAdd(); setTimeout(() => { const w = wins.get('add'); const fq = w && w.querySelector('input[aria-label="QRG en kHz"]'); if (fq) { fq.value = String(TRX.freq); fq.dispatchEvent(new Event('change', { bubbles: true })); } const lm = trxLogMode(TRX.mode), mm = w && w.querySelector('[aria-label="Mode"]'); if (mm && lm) { mm.value = lm; mm.dispatchEvent(new Event('change', { bubbles: true })); } }, 80); } }, '⬇');
  const p1 = el('div', { class: 'trxpane trxp1', title: 'VFO A / MAIN — clic : choisir ce VFO', onclick: () => trxSelVfo(0) }, nr, fr, el('span', { class: 'trxmw' }, md, l1t), sm);
  l2.title = 'VFO B / SUB — clic : choisir ce VFO'; l2.classList.add('trxpane'); l2.addEventListener('click', () => trxSelVfo(1));
  const tx1 = el('button', { class: 'trxmb', title: 'Émettre sur le VFO A / MAIN', onclick: () => trxSetTx(0) }, 'TX 1'), tx2 = el('button', { class: 'trxmb', title: 'Émettre sur le VFO B / SUB (split)', onclick: () => trxSetTx(1) }, 'TX 2');
  const vfoBtns = el('span', { class: 'trxvb' }, tx1, tx2, el('button', { class: 'trxmb', title: 'Échanger les VFO A et B', onclick: () => trxSend('SV;') }, 'A ⇄ B'), el('button', { class: 'trxmb', title: 'Copier le VFO A dans le VFO B', onclick: () => trxSend('AB;') }, 'A → B'));
  const draw = () => {
    fr.textContent = TRX.freq ? TRX.freq.toLocaleString('fr-BE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : TRX.ok ? '…' : '— — —'; md.textContent = TRX.mode;
    sm.querySelector('i').style.width = Math.min(100, TRX.smeter / 2.55) + '%'; bConn.textContent = TRX.ok ? '⛔ Déconnecte' : '🔌 Connecte le TRX';
    const cm = trxCur().mode; btns.forEach((b) => b.classList.toggle('on', b.dataset.m === cm));
    const two = TRX.ok && TRX.freqB > 0 && trxConf().vfoB !== false; l2.hidden = !two; if (two) { l2f.textContent = lcdFreq(TRX.freqB); l2m.textContent = TRX.modeB; l2s.firstChild.style.width = Math.min(100, TRX.smeterB / 2.55) + '%'; } trxBadge(l1t, two, 0); trxBadge(l2t, two, 1);
    p1.classList.toggle('vsel', TRX.ok && (!two || TRX.vs === 0)); l2.classList.toggle('vsel', two && TRX.vs === 1); p1.classList.toggle('voff', TRX.ok && TRX.muteA); l2.classList.toggle('voff', two && TRX.muteB);
    p1.title = TRX.muteA ? 'VFO A / MAIN : récepteur coupé sur le TRX' : 'VFO A / MAIN — clic : choisir ce VFO'; l2.title = TRX.muteB ? 'VFO B / SUB : récepteur coupé sur le TRX (réception simple)' : 'VFO B / SUB — clic : choisir ce VFO'; vfoBtns.hidden = !two; tx1.classList.toggle('on', two && TRX.tx === 0); tx2.classList.toggle('on', two && TRX.tx === 1); const w = wins.get(id); if (w) w.setTitle(trxConf().name + (TRX.ok ? '' : ' (non connecté)'));
  };
  makeWin(id, c.name, el('div', { class: 'trxwin' }, el('div', { class: 'trxlcd' }, p1, l2, toLog), el('div', { class: 'trxbtns' }, ...btns),
    el('div', { class: 'trxbot' }, bConn, vfoBtns, band, el('button', { title: 'Configuration de l’interface transceiver', onclick: () => winTrxConf() }, '⚙'))), { w: 860, x: Math.max(0, $('#desk').clientWidth - 880), y: 40 });
  TRX.subs.add(draw); wins.get(id).onclose = () => TRX.subs.delete(draw); draw();
}
// Options › Interface CW : CWType, K1EL WinKeyer, CWGet, CW Skimmer, MRP40, SDC Skimmer, Aucun
// Options › Interface Modes Numériques : programme choisi (coché) ; WSJT-X / JTDX / MSHV / JS8Call → réglages UDP
function digIface(k, t) {
  if (['hamscope', 'mixw', 'truetty', 'fldigi', 'multipsk'].includes(k)) { store.set('digIface', k); return winDigOpts(k, t); }
  alertWin(`${t} : programme choisi pour les modes numériques. C\u2019est un programme qui tourne sur le PC de la station ; le log web reçoit déjà les QSO de WSJT-X / JTDX / MSHV / JS8Call par UDP (Réglages UDP). Pour ${t}, envoyez-moi la capture de sa fenêtre d\u2019options dans Swisslog et je la reproduis.`);
}
// « HamScope Options » (même fenêtre pour MixW, TrueTTY, FLDIGI, MultiPSK) : options gardées dans ce navigateur
function winDigOpts(k, t) {
  const id = 'digopt' + k; if (wins.has(id)) return makeWin(id);
  const c = { warn: k === 'fldigi', time: k === 'fldigi', txdata: true, setcall: true, setname: true, path: k === 'fldigi' ? 'C:\\Program Files\\Fldigi\\fldigi.exe' : '', ...store.get('digopt_' + k, {}) };
  const L = [['warn', 'Prévenir si un nouvel indicatif est entré sans enregistrer le QSO courant'], ['time', 'Enregistrer l\u2019heure du QSO au moment de son enregistrement'], ['txdata', 'Obtenir les données d\u2019émission du programme de Modes Numériques'],
    ['setcall', `Définir l\u2019indicatif dans ${t} à partir de SWISSLOG quand l\u2019indicatif est modifié`], ['setname', `Définir le nom dans ${t} à partir de SWISSLOG quand l\u2019indicatif est modifié`]];
  if (k !== 'hamscope') L.splice(2); // MixW, FLDIGI… : seulement les 2 premières options (comme Swisslog)
  const F = Object.fromEntries(L.map(([x]) => [x, el('input', { type: 'checkbox', checked: !!c[x] })]));
  const path = el('input', { value: c.path, 'aria-label': 'Emplacement du programme', placeholder: 'C:\\Program Files\\…\\programme.exe', style: 'flex:1' });
  const pick = el('input', { type: 'file', accept: '.exe', style: 'display:none', onchange: () => { const f = pick.files[0]; if (f && !path.value.trim()) path.value = f.name; } });
  makeWin(id, t + ' Options', el('div', { class: 'cwdw' }, el('div', { class: 'cwdh' }, 'Sélectionnez les Options HamScope'),
    el('div', { class: 'digp' }, ...L.map(([x, l]) => el('label', { class: 'chk' }, F[x], ' ' + l)),
      el('div', { class: 'cwir', style: `margin-top:${L.length < 5 ? 110 : 14}px` }, el('b', {}, 'Empl. du Programme :'), path, el('button', { title: 'Le navigateur ne donne que le nom du fichier : complétez le chemin', onclick: () => pick.click() }, 'recherche...'), pick)),
    el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: () => { store.set('digopt_' + k, { ...c, ...Object.fromEntries(L.map(([x]) => [x, F[x].checked])), path: path.value.trim() }); closeWin(id); } }, '✔ OK'), el('button', { onclick: () => closeWin(id) }, '✖ Annuler'))),
    { w: 560, x: 280, y: 90 });
}
function cwIface(k, t) {
  store.set('cwIface', k);
  if (k === 'winkeyer') return winKeyerOpts();
  if (k === 'none') return;
  if (k === 'cwtype' || k === 'cwget') return winCwIni(k, t);
  if (k === 'cwskimmer' || k === 'mrp40' || k === 'sdc') return winCwDir(k, t);
  alertWin(`${t} est un programme Windows qui dialogue avec Swisslog sur le même PC. Le log web tourne sur le VPS et ne peut pas le piloter : pour la CW, utilisez le K1EL WinKeyer (Affiche › K1EL WinKeyer), branché en USB sur le PC du navigateur.`);
}
// CWSkimmer / MRP40 / SDC Skimmer Options : « Sélectionnez les Options HamScope » — Choix du répertoire
function winCwDir(k, t) {
  const id = 'cwdir' + k; if (wins.has(id)) return makeWin(id);
  const T = { cwskimmer: 'CWSkimmer', mrp40: 'MRP40', sdc: 'SDC' }[k] || t;
  const port = el('input', { value: store.get('cwport_' + k, '7701'), 'aria-label': 'Port', style: 'width:80px' });
  const dir = el('input', { value: store.get('cwdir_' + k, ''), 'aria-label': 'Choix du répertoire', style: 'flex:1' });
  makeWin(id, T + ' Options', el('div', { class: 'cwdw' }, el('div', { class: 'cwdh' }, 'Sélectionnez les Options HamScope'),
    el('div', { class: 'cwdp' }, el('b', {}, 'Choix du répertoire :'), dir), k === 'sdc' ? el('div', { class: 'cwdp', style: 'padding-top:0;margin-top:-6px' }, el('b', { style: 'width:150px;text-align:right' }, 'Port :'), port, el('span', { style: 'flex:1' })) : '',
    el('p', { class: 'hint' }, 'Chemin du programme sur le PC Windows de la station (le navigateur ne peut pas parcourir les dossiers du PC : tapez ou collez le chemin).'),
    el('div', { class: 'wbtns', style: 'justify-content:center' }, el('button', { class: 'ok', onclick: () => { store.set('cwdir_' + k, dir.value.trim()); if (k === 'sdc') store.set('cwport_' + k, port.value.trim() || '7701'); closeWin(id); } }, '✔ OK'), el('button', { onclick: () => closeWin(id) }, '✖ Annuler'))),
    { w: 620, x: 260, y: 120 });
}
// CW Interface (CWType) / CW-GET Interface (CWGET) : répertoire du programme + fichier .INI (gardés dans ce navigateur)
function winCwIni(k, t) {
  const id = 'cwini' + k; if (wins.has(id)) return makeWin(id);
  const U = k === 'cwget' ? 'CWGET' : 'CWType', c = store.get('cwini_' + k, { dir: '', ini: '' });
  const dir = el('input', { value: c.dir, 'aria-label': U + ' Répertoire', style: 'flex:1' }), ini = el('textarea', { class: 'cwini', spellcheck: 'false', wrap: 'off', 'aria-label': U + '.INI' }, c.ini);
  const save = () => store.set('cwini_' + k, { dir: dir.value.trim(), ini: ini.value });
  const imp = el('input', { type: 'file', accept: '.ini,.txt', style: 'display:none', onchange: async () => { const f = imp.files[0]; if (f) ini.value = await f.text(); } });
  makeWin(id, k === 'cwget' ? 'CW-GET Interface (CWGET)' : 'CW Interface (CWType)', el('div', { class: 'cwiw' },
    el('div', { class: 'cwih' }, el('div', { class: 'cwil' }, el('div', { class: 'cwir' }, el('b', {}, U + '  Répertoire :'), dir, el('button', { title: 'Ouvrir un fichier ' + U + '.INI', onclick: () => imp.click() }, '📂'), imp),
      el('div', { class: 'cwit' }, U.toUpperCase() === 'CWGET' ? 'CWGET.INI Fichier. -  Référez-vous à la documentation de CWGET pour la syntaxe du fichier INI' : 'CWType.INI Fichier. -  Référez-vous à la documentation de CWType pour la syntaxe du fichier INI')),
      el('div', { class: 'cwiby' }, 'Interface pour CWType, TrueTTY et CWGet par Sergei, UA9OSV')), ini,
    el('p', { class: 'hint' }, t + ' tourne sous Windows sur le PC de la station : le log web garde ici le répertoire et le fichier INI, mais ne peut pas lancer le programme depuis le serveur.'),
    el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: () => { save(); closeWin(id); } }, '✔ OK'), el('button', { onclick: () => closeWin(id) }, '✖ Annuler'),
      el('button', { onclick: () => { save(); const u = URL.createObjectURL(new Blob([ini.value.replace(/\r?\n/g, '\r\n')], { type: 'text/plain' })); el('a', { href: u, download: U + '.INI' }).click(); setTimeout(() => URL.revokeObjectURL(u), 3000); } }, '💾 Enregistrer'))),
    { w: 780, h: 470, x: 220, y: 50 });
}
// ---------------------------------------------------------------- Options › Interface Rotor › Rotor 1…4 : « Interface contrôle Rotor n » (port série via Web Serial)
const ROT_IF = ['Aucun', 'ARSWIN (EA4TX)', 'ARS-USB (EA4TX)', 'Green Heron RT-21', 'Hy-Gain DCU-1', 'Hamlib rotctld', 'M2 RC2800', 'Prosistel', 'PstRotator', 'RotorEZ / Idiom Press', 'SPID ROT1PROG / ROT2PROG', 'Yaesu GS-232A', 'Yaesu GS-232B'];
const ROT_BANDS = ['80m', '60m', '40m', '30m', '20m', '17m', '15m', '12m', '10m', '6m', '4m', '2m', '70cm', '23cm', '13cm'];
const ROT = {}; const rotConf = (n) => ({ iface: 'Aucun', name: '', auto: false, tb: false, baud: 9600, bands: [], ...store.get('rotor' + n, {}) });
async function rotStart(n) {
  if (!('serial' in navigator)) throw new Error('Le port série demande Chrome ou Edge (Web Serial).');
  const c = rotConf(n); if (c.iface === 'Aucun') throw new Error('Choisissez d’abord l’interface rotor utilisée.');
  if (ROT[n] && ROT[n].port) return; const port = await navigator.serial.requestPort(); await port.open({ baudRate: +c.baud || 9600 }); ROT[n] = { port };
}
async function rotStop(n) { const r = ROT[n]; if (!r || !r.port) return; try { await r.port.close(); } catch (_) {} delete ROT[n]; }
// Affiche › Interface Rotor : petit pupitre (flèches, arrêt, AZ en afficheur rouge, azimut à atteindre) — protocole Yaesu GS-232A/B sur le Rotor 1
const rotGs = (c) => /GS-232/.test(c.iface);
async function rotSend(n, cmd) { const r = ROT[n]; if (!r || !r.port || !r.port.writable) throw new Error('Rotor non connecté : Options › Interface Rotor › Rotor 1 › Début');
  const w = r.port.writable.getWriter(); try { await w.write(new TextEncoder().encode(cmd + '\r')); } finally { w.releaseLock(); } }
function rotRead(n, on) { const r = ROT[n]; if (!r || !r.port || r.reading) return; r.reading = true; (async () => { let buf = '';
  while (ROT[n] && r.port.readable) { const rd = r.port.readable.getReader(); r.reader = rd; try { for (;;) { const { value, done } = await rd.read(); if (done) break; buf += new TextDecoder().decode(value);
    let m; while ((m = buf.match(/(?:AZ=|\+0)(\d{3})/))) { on(+m[1]); buf = buf.slice(m.index + m[0].length); } if (buf.length > 200) buf = ''; } } catch (_) { break; } finally { rd.releaseLock(); } } r.reading = false; })(); }
function winRotorCtl() {
  const id = 'rotorctl'; if (wins.has(id)) return makeWin(id);
  const n = 1, c = rotConf(n), az = el('div', { class: 'rotaz' }, '000'), to = el('input', { 'aria-label': 'Azimut à atteindre', class: 'rotto', maxlength: 3, inputmode: 'numeric' }), st = el('div', { class: 'rotst' });
  const show = (v) => { az.textContent = String(Math.round(v) % 360).padStart(3, '0'); };
  const cmd = async (k) => { if (!rotGs(rotConf(n))) { st.textContent = 'Commande : protocole GS-232 seulement pour l’instant'; return; } try { await rotSend(n, k); st.textContent = ''; } catch (e) { st.textContent = e.message; } };
  to.addEventListener('keydown', (e) => { if (e.key !== 'Enter') return; const v = parseInt(to.value, 10); if (v >= 0 && v <= 360) cmd('M' + String(v).padStart(3, '0')); });
  const B = (t, k, l) => el('button', { class: 'rotb ' + l, title: t, onclick: () => cmd(k) });
  const pad = el('div', { class: 'rotpad' }, B('Haut (élévation +)', 'U', 'up'), B('Gauche (sens anti-horaire)', 'L', 'lf'), B('Arrêt', 'A', 'stp'), B('Droite (sens horaire)', 'R', 'rt'), B('Bas (élévation −)', 'D', 'dn'));
  makeWin(id, 'Interface Rotor', el('div', { class: 'rotctl' }, pad, el('div', { class: 'rotr' }, el('b', {}, 'AZ'), az, to), st), { w: 230, x: Math.max(0, innerWidth - 300), y: 40 });
  if (ROT[n] && ROT[n].port && rotGs(c)) { rotRead(n, show); const t = setInterval(() => { if (!wins.has(id) || !ROT[n]) return clearInterval(t); rotSend(n, /GS-232B/.test(c.iface) ? 'C2' : 'C').catch(() => {}); }, 1500); }
  else st.textContent = c.iface === 'Aucun' ? 'Configurez le rotor : Options › Interface Rotor › Rotor 1' : '';
}
function winRotor(n) {
  const id = 'rotor' + n; if (wins.has(id)) return makeWin(id);
  const c = rotConf(n), F = { iface: el('select', { 'aria-label': 'Interface rotor utilisée' }, ...ROT_IF.map((x) => el('option', { selected: x === c.iface }, x))), name: el('input', { value: c.name, 'aria-label': 'Nom' }),
    auto: el('input', { type: 'checkbox', checked: c.auto }), tb: el('input', { type: 'checkbox', checked: c.tb }), baud: el('select', { 'aria-label': 'Vitesse' }, ...[1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200].map((b) => el('option', { selected: b === +c.baud }, b))) };
  const bk = Object.fromEntries(ROT_BANDS.map((b) => [b, el('input', { type: 'checkbox', checked: c.bands.includes(b) })]));
  const st = el('span', { class: 'gmsg' }, ROT[n] && ROT[n].port ? 'Port ouvert' : ''), portBox = el('div', { class: 'rotport', hidden: true }, el('label', { class: 'agl' }, el('span', {}, 'Vitesse (bauds) :'), F.baud));
  const get = () => ({ iface: F.iface.value, name: F.name.value.trim(), auto: F.auto.checked, tb: F.tb.checked, baud: +F.baud.value, bands: ROT_BANDS.filter((b) => bk[b].checked) });
  const order = [0, 4, 8, 12, 1, 5, 9, 13, 2, 6, 10, 14, 3, 7, 11]; // colonnes comme Swisslog : 80m 60m 40m 30m | 20m 17m 15m 12m | …
  makeWin(id, `Interface contrôle Rotor ${n}`, el('div', { class: 'rotw' }, el('div', { class: 'tabs' }, el('button', { class: 'tab on' }, 'Sélection')),
    el('div', { class: 'rotp' }, el('b', {}, 'Interface rotor utilisée :'), F.iface, el('b', {}, 'Nom :'), F.name, el('label', { class: 'chk' }, F.auto, ' Départ automatique'), el('label', { class: 'chk' }, F.tb, ' Affiche les caractéristiques du rotor dans la barre d’outils'),
      el('div', { style: 'height:30px' }), el('button', { class: 'rotpb', onclick: () => { portBox.hidden = !portBox.hidden; } }, 'Port de Communication'), portBox,
      el('div', {}, 'Sélectionnez les bandes que ce rotor gère :'), el('div', { class: 'rotb' }, ...order.map((i) => el('label', { class: 'chk' }, bk[ROT_BANDS[i]], ' ' + ROT_BANDS[i]))),
      el('div', { class: 'wbtns', style: 'justify-content:center' }, el('button', { onclick: async () => { store.set('rotor' + n, get()); try { await rotStart(n); st.textContent = 'Port ouvert'; } catch (e) { st.textContent = e.message; } } }, 'Début'),
        el('button', { onclick: async () => { await rotStop(n); st.textContent = 'Port fermé'; } }, 'Arrêt')), st,
      el('p', { class: 'hint' }, 'La commande du rotor (azimut vers la station DX) viendra plus tard ; cette fenêtre enregistre déjà la configuration.')),
    el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: () => { store.set('rotor' + n, get()); closeWin(id); } }, '✔ OK'), el('button', { onclick: () => closeWin(id) }, '✖ Annuler'), el('button', { onclick: () => closeWin(id) }, '⊗ Fermer'))),
    { w: 450, x: 300 + n * 20, y: 40 + n * 20 });
}
function winTrxConf(n) {
  n = n || trxActive(); const id = 'trxconf'; if (wins.has(id)) closeWin(id, true);
  const c = trxConfN(n), F = { name: el('input', { value: c.name, 'aria-label': 'Nom du transceiver' }), baud: el('select', { 'aria-label': 'Vitesse' }, ...[4800, 9600, 19200, 38400, 57600, 115200].map((b) => el('option', { value: b, selected: +c.baud === b }, b + ' bauds'))),
    poll: el('input', { value: c.poll, 'aria-label': 'Interrogation (ms)', style: 'width:90px' }), follow: el('input', { type: 'checkbox', checked: !!c.follow }), vfoB: el('input', { type: 'checkbox', checked: c.vfoB !== false }) };
  const act = el('input', { type: 'checkbox', checked: trxActive() === n });
  const save = () => { if (act.checked) store.set('trxActive', n); store.set('trx' + n, { name: F.name.value.trim() || TRX_NAMES[n - 1], baud: +F.baud.value, poll: +F.poll.value || 400, follow: F.follow.checked, vfoB: F.vfoB.checked }); };
  makeWin(id, `${t('Interface Transceiver')} ${n} : ${t('configuration')}`, el('div', { class: 'cbedit' }, el('label', { class: 'agl' }, el('span', {}, `Transceiver ${n} :`), F.name), el('label', { class: 'chk' }, act, ' Transceiver actif (piloté par le log)'),
    el('label', { class: 'agl' }, el('span', {}, 'Protocole :'), el('span', { style: 'font-weight:700' }, 'Yaesu CAT (FTX-1, FTDX10, FT-710, FTDX101)')), el('label', { class: 'agl' }, el('span', {}, 'Vitesse :'), F.baud),
    el('label', { class: 'agl' }, el('span', {}, 'Interrogation (ms) :'), F.poll), el('label', { class: 'chk' }, F.follow, ' La QRG et le mode du TRX suivent dans la fenêtre Ajout de QSO (avant de taper l’indicatif)'),
    el('label', { class: 'chk' }, F.vfoB, ' 2 VFO : afficher aussi le VFO B / SUB (afficheur « 2 », « TX » sur le VFO d’émission en split)'),
    el('p', { class: 'hint' }, 'Le TRX est branché en USB sur le PC où le navigateur est ouvert (Chrome ou Edge). « Connecte le TRX » demande le port série : pour les Yaesu à deux ports (FTDX101, FTDX10, FT-710, FTX-1), choisissez « Enhanced COM Port ». Réglage du TRX : CAT RATE = la même vitesse. Ensuite, le log se reconnecte tout seul sur ce PC.'),
    el('div', { class: 'wbtns' }, el('button', { class: 'ok', onclick: () => { save(); closeWin(id); trxNotify(); } }, '✔ OK'),
      el('button', { title: 'Enregistre, ouvre l’afficheur du transceiver et se connecte (comme Affiche › Interface Transceiver)', onclick: () => { act.checked = true; save(); closeWin(id); winTrx(); if (!TRX.ok) trxConnect(); } }, '🔌 OK + Connecte le TRX'),
      el('button', { title: 'Oublie le port retenu et ouvre la liste des ports du PC (COM3, COM5…) pour en choisir un autre', onclick: async () => { act.checked = true; save(); store.set('trxPort' + trxActive(), null); if (TRX.ok) await trxDisconnect(); closeWin(id); winTrx(); trxConnect(); } }, '🔁 Choisir un port COM'),
      el('button', { onclick: () => closeWin(id) }, 'Annuler'))), { w: 560, x: 320, y: 80 });
}
// ---------------------------------------------------------------- taille de l'affichage du carnet : on le réduit pour laisser la place à d'autres fenêtres (DX-Cluster, Carte de bande…)
// taille gardée en fraction du bureau (w, h entre 0.2 et 1) ; null = plein écran
function carnetSize(sz, keep) {
  const c = $('#carnet'); if (!c) return;
  if (!sz || (sz.w >= 0.995 && sz.h >= 0.995)) { c.classList.remove('sized'); c.style.width = c.style.height = c.style.left = c.style.top = ''; if (!keep) { store.set('carnetSize', null); store.set('carnetPos', null); } return; }
  const d = $('#desk'); c.classList.add('sized'); c.style.width = Math.round(d.clientWidth * sz.w) + 'px'; c.style.height = Math.round(d.clientHeight * sz.h) + 'px'; if (!keep) store.set('carnetSize', sz);
  // le carnet devient une fenêtre que l'on déplace par sa barre de titre (comme la fenêtre « Affichage: Carnet de trafic » de Swisslog)
  const pos = store.get('carnetPos', null) || { x: 0, y: 0 }; c.style.left = Math.max(0, Math.min(d.clientWidth - 120, pos.x)) + 'px'; c.style.top = Math.max(0, Math.min(d.clientHeight - 60, pos.y)) + 'px';
}
{
  const g = $('#carnet-rsz');
  // poignée du coin, bord droit (largeur) et bord du bas (hauteur)
  const grab = (el0, dx, dy, cls) => el0.addEventListener('mousedown', (e) => {
    e.preventDefault(); e.stopPropagation(); const c = $('#carnet'), d = $('#desk'), r0 = c.getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY;
    document.body.classList.add(cls);
    const mv = (ev) => carnetSize({ w: dx ? Math.min(1, Math.max(0.2, (r0.width + ev.clientX - x0) / d.clientWidth)) : r0.width / d.clientWidth, h: dy ? Math.min(1, Math.max(0.25, (r0.height + ev.clientY - y0) / d.clientHeight)) : r0.height / d.clientHeight });
    const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); document.body.classList.remove(cls); };
    addEventListener('mousemove', mv); addEventListener('mouseup', up);
  });
  grab(g, 1, 1, 'carnetrsz'); grab($('#carnet-rr'), 1, 0, 'carnetrsz-w'); grab($('#carnet-rb'), 0, 1, 'carnetrsz-h');
  g.addEventListener('dblclick', () => carnetSize(null));
  const t = $('#carnet-title');
  t.addEventListener('mousedown', (e) => {
    if (e.target.closest('button') || !$('#carnet').classList.contains('sized')) return; e.preventDefault();
    const c = $('#carnet'), d = $('#desk'), x0 = e.clientX, y0 = e.clientY, l0 = c.offsetLeft, t0 = c.offsetTop; document.body.classList.add('carnetmove');
    const mv = (ev) => { const x = Math.max(-c.offsetWidth + 120, Math.min(d.clientWidth - 120, l0 + ev.clientX - x0)), y = Math.max(0, Math.min(d.clientHeight - 40, t0 + ev.clientY - y0)); c.style.left = x + 'px'; c.style.top = y + 'px'; };
    const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); document.body.classList.remove('carnetmove'); store.set('carnetPos', { x: c.offsetLeft, y: c.offsetTop }); };
    addEventListener('mousemove', mv); addEventListener('mouseup', up);
  });
  t.addEventListener('dblclick', (e) => { if (!e.target.closest('button')) carnetSize(null); });
  $('#carnet-max').addEventListener('click', () => carnetSize(null));
  { const c = $('#carnet'); c.dataset.id = 'carnet'; applyWinColor(c); $('#carnet-col').addEventListener('click', (e) => { e.stopPropagation(); winColorDlg(c); }); }
  addEventListener('resize', () => { const s = store.get('carnetSize', null); if (s) carnetSize(s, true); });
  if (!WINONLY && !AUTONOME_EARLY()) carnetSize(store.get('carnetSize', null), true);
}

// ---------------------------------------------------------------- démarrage
const gb = $('#groupbar');
gb.addEventListener('dragover', (e) => { e.preventDefault(); gb.classList.add('over'); });
gb.addEventListener('dragleave', () => gb.classList.remove('over'));
gb.addEventListener('drop', (e) => { e.preventDefault(); gb.classList.remove('over'); const k = e.dataTransfer.getData('text/plain'); if (COLS.some((c) => c[0] === k)) { S.group = k; S.page = 0; load(); } });
setInterval(() => { const u = $('#utc'); if (u) u.textContent = utcNow().slice(11, 19); }, 1000);
// ---------------------------------------------------------------- Fonctions › Fenêtre autonome : le carnet sort de la fenêtre principale
//  la fenêtre autonome (?autonome=1) ne montre que le carnet ; la fenêtre principale garde menus et barre d'outils, sans le carnet derrière
const AUTONOME = new URLSearchParams(location.search).has('autonome');
const carnetBus = 'BroadcastChannel' in window ? new BroadcastChannel('on6dp-carnet') : null;
let carnetWin = null;
function setDetached(on) {
  if (AUTONOME || WINONLY) return;
  document.body.classList.toggle('detached', on);
  $('#detached').hidden = !on;
  if (!on) load();
}
function detachCarnet() {
  if (AUTONOME) return;
  const w = Math.min(1400, screen.availWidth - 80), h = Math.min(900, screen.availHeight - 80);
  carnetWin = window.open(location.pathname + '?autonome=1', 'on6dp-carnet', `popup,width=${w},height=${h},left=40,top=40`);
  if (!carnetWin) return alertWin('Le navigateur a bloqué la fenêtre autonome : autorisez les fenêtres pop-up pour ce site.');
  setDetached(true);
  const t = setInterval(() => { if (!carnetWin || carnetWin.closed) { clearInterval(t); carnetWin = null; setDetached(false); } }, 1000);
}
if (carnetBus) carnetBus.onmessage = (e) => {
  if (AUTONOME) { if (e.data === 'ping') carnetBus.postMessage('opened'); if (e.data === 'reattach') window.close(); return; }
  if (e.data === 'opened') setDetached(true);
  if (e.data === 'closed') setDetached(false);
};
if (AUTONOME) {
  document.body.classList.add('autonome');
  document.title = 'Carnet de trafic';
  if (carnetBus) { carnetBus.postMessage('opened'); addEventListener('pagehide', () => carnetBus.postMessage('closed')); }
} else if (carnetBus && !WINONLY) carnetBus.postMessage('ping');
$('#btn-reattach').addEventListener('click', () => { if (carnetWin && !carnetWin.closed) carnetWin.close(); else if (carnetBus) carnetBus.postMessage('reattach'); setDetached(false); });

if (WINONLY) {
  document.body.classList.add('winonly'); applyPrefs();
  let a = {}; try { a = JSON.parse(new URLSearchParams(location.search).get('a') || '{}'); } catch (_) {}
  loadConfig().then(() => (DETACH[WINONLY] ? DETACH[WINONLY](a) : alertWin('Fenêtre inconnue : ' + WINONLY)));
} else {
applyPrefs();
buildMenus();
buildToolbars();
// TRX déjà connecté une fois sur ce PC : reconnexion automatique au démarrage et quand le câble USB est rebranché (port déjà autorisé, sans fenêtre)
if ('serial' in navigator) { if (store.get('trxAuto', false)) setTimeout(() => { if (!TRX.ok) trxConnect(true); }, 1500);
  navigator.serial.addEventListener('connect', () => { if (store.get('trxAuto', false) && !TRX.ok) setTimeout(() => trxConnect(true), 800); }); }
loadConfig().then(async () => { const vp = store.get('viewPath', ''); if (vp) { try { await openView(vp); return; } catch (_) { store.set('viewPath', ''); } } await load(); }).then(() => restoreDesk());
}
