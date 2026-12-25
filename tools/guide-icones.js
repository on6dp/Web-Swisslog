// Ajoute aux guides (7 langues) la section « Menus et icônes » : chaque entrée des menus avec son icône de Swisslog 7,
// pour comparer visuellement avec Swisslog 7. Les icônes viennent de public/menuicons.png (intégrée dans la page :
// le guide est public, sans connexion). Usage : node tools/guide-icones.js
// La liste ci-dessous suit les menus de public/app.js (MENUS, MENU_ICONS, SUB_ICONS) : à tenir à jour avec eux.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const PUB = path.join(__dirname, '..', 'public');
const ctx = { document: { cookie: '', body: null, addEventListener() {} }, window: {}, console };
vm.createContext(ctx);
for (const f of ['i18n.js', 'i18n-ca.js', 'i18n-win.js']) vm.runInContext(fs.readFileSync(path.join(PUB, f), 'utf8').replace(/^const /gm, 'var '), ctx);
const IX = { en: 0, de: 1, es: 2, it: 3, pt: 4, nl: 5 };
const tr = (lg, s) => { if (lg === 'fr') return s; const g = (k) => (ctx.I18N[k] || [])[IX[lg]];
  if (g(s)) return g(s);
  const m = s.match(/^(.*?)(…|\.\.\.)$/); if (m && g(m[1])) return g(m[1]) + m[2]; // « … » final
  for (const k of ['Nouveautés dans Version', 'Nouveautés du log web (version']) if (s.startsWith(k + ' ') && g(k)) return g(k) + s.slice(k.length);
  return s; };

// [libellé, icône, sous-entrées [[libellé, icône]…]]
const M = [
  ['Fichier', [
    ['Ouvre la base de données du Carnet de trafic', 0], ['Sauvegarde...', 1], ['Restaure...', 2], ['Crée une nouvelle base de données carnet de trafic', 3], ['Compresse la base de données', 4],
    ["Importation QSO's ...", 5, [['BD SWISSLOG', 138], ['Fichier ADIF', 79], ['Fichier Cabrillo', 110], ['Fichier CSV', 128], ['Importe fichiers Access/DBase/Paradox', 5], ['Importe fichiers Texte', 26]]],
    ['Importe / Exporte...Statistiques', 6, [['Importe des statistiques...', 5], ['Exporte des statistiques...', 6]]],
    ['Synchroniser avec Swisslog (PC)…', 138], ['Synchroniser avec Ultimate Remote…', 137], ['Synchroniser avec un SWISSLOG Web en ligne…', 101], ['Programmes externes (API)…', 59],
    ['Prévisualise...', 7], ["Configuration de l'imprimante...", 8], ['Aperçu', 9], ['Ferme', 10], ['Quitte', 11]]],
  ['Edite', [
    ['Ajoute / Edite les Bandes', 12], ['Modifier le plan de bande', 13], ['Ajoute / Edite les Modes', 14], ['Table des pays', 15], ['Définit les Statistiques', 16], ['Editer les règles de tri', 17],
    ['Editition QSL Pse/Tnx', 18], ['Coupe', 19], ['Copie', 20], ['Insère', 21]]],
  ['Fonctions', [
    ["Source des QSO's...", 129, [['Carnet de trafic', 24], ['Groupe ...', 27]]], ["Créer un groupe de QSO's...", 131], ['Exporte les données...', 128],
    ['Modifier les critères de recherche / sélection des champs', 130], ['Rafraîchit la liste', 132], ['Charge de nouvelles définitions', 127],
    ['Imprime le rapport', 125, [['Imprime les QSOs sélectionnés', 7], ['Imprime tous les QSOs', 134]]], ['Imprime le tableau', 135],
    ['Edite', 126, [['Edite le QSO sélectionné', 126], ["Modifie les QSO's sélectionnés", 18], ['Modifier tous les QSOs', 17]]],
    ['Supprime', 142, [['Supprime les QSOs sélectionnés', 142], ['Supprime tous les QSOs', 10], ['Déplacer les QSOs sélectionnés vers un autre carnet…', 6], ['Rechercher / supprimer les QSO en double…', 9]]],
    ["Place l'indicateur QSL Envoyée", 136, [["Place l'indicateur QSL Envoyée dans les QSOs sélectionnés", 136], ["Place l'indicateur de QSL envoyée pour tous les QSOs", 136]]],
    ["Place l'indicateur « envoyé » des carnets en ligne", 60, [['Dans les QSOs sélectionnés', 60], ['Dans tous les QSOs affichés', 60]]],
    ['Rafraîchit les QSOs depuis les données de la Table des Pays et/ou de QRZ.COM', 137, [['Rafraîchit les QSOs sélectionnés', 137], ['Rafraîchit tous les QSOs', 81]]],
    ['Appliquer automatiquement le meilleur ajustement', 107], ['Mise à jour automatique des Statistiques rapides', 34], ['Rafraîchit la vue automatiquement', 81], ['Fenêtre autonome', 61], ['Ferme', 10]]],
  ['Affiche', [
    ['Ajout de QSOs', 22], ['Bandeau DX News (expéditions annoncées)', 115], ['Tour de Table', 23], ['Affichage du Log (dernier)', 24], ['Visualisation du log (sélection)', 25], ['Rapports', 26],
    ['Groupe de QSOs', 27], ['Callbook', 28], ['QSL Manager', 29], ['Agenda / Rendez-vous / DX Alertes', 30], ['Statistique (nouveau)', 31], ['Couleur des statistiques', 32], ['Statistique', 33],
    ['Affichage rapide des statistiques', 34], ['Infos statistique rapide', 35], ['Prédiction de propagation', 36], ['Table de relations croisées', 37], ['Vue du Callbook', 38],
    ['Messages DX-Cluster', 39], ['Carte de bande', 40], ['Carte de bande WSJTX / JTDX / MSHV / MSDP', 41], ['Fenêtre de contrôle Telnet', 42], ['Carte azimutale (direction depuis mon locator)', 123],
    ['Indicateur de direction (Azimut)', 44], ['Interface Rotor', 45], ['Interface Transceiver', 46], ['K1EL WinKeyer', 47], ['Carte du Monde', 48], ['S-Meter', 49]]],
  ['Options', [
    ['Options pour la fenêtre active', 50], ['Langue', 51], ['Imprime / Affichage le 0 barré...', 52], ['Définir les polices de caractères pour toutes les fenêtres', 53],
    ['Callbook CD / Bases de donnés Internet', 54], ['Définitions QSL-Manager', 55], ['Interface Rotor', 56, [['Rotor 1 … 4', 45]]],
    ['Interface Transceiver', 57, [['Afficher / connecter le transceiver', 46], ['Transceiver 1 … 8', 57]]], ['Interface CW', 58, [['CWType, K1EL WinKeyer, CWGet, CW Skimmer, MRP40, SDC Skimmer', 58]]],
    ['Interface Modes Numériques', 59, [['HamScope, MixW, TrueTTY, FLDIGI, MultiPSK, Digital Master 780 / N1MM, JT65-HF, WSJT-X / JTDX / JTDX-ON / MSHV / MSDP / JS8Call', 59]]],
    ['Activer la liaison vers DX Atlas', 48], ["Rechercher l'état américain dans la base de données FCC pour les fenêtres de message DX et de cartes de bande", 153],
    ['Recherche des activateurs (BOTA, IOTA, LLOTA, POTA, SOTA, WWFF)', 112, [['Tous les programmes', 112], ['BOTA, IOTA, LLOTA, POTA, SOTA, WWFF (un par un)', 112]]], ['Synchronisation listes (IOTA, WWFF, POTA, BOTA, LLOTA, SOTA)', 81], ['Carnets de trafic en ligne', 60],
    ['Transférer les nouveaux QSO vers QSOMAP.COM', 36], ['Sauve les propriétés des fenêtres...', 62], ["Couleur de fond d'écran", 63], ['Couleurs Windows', 64],
    ['Police de caractère pour la fenêtre active', 65], ['Couleurs de la fenêtre active (fond et caractères)', 106], ['Sauve le bureau en quittant', 62], ['Sauve le bureau...', 66],
    ['Rappelle le bureau...', 67], ['Statistiques actives', 68], ['Activer le réseau', 151], ['Comptes des utilisateurs (inscriptions)', 27]]],
  ['Assistance', [['Imprime les Cartes QSL', 69], ['Création Table de relations croisées', 70]]],
  ['Outils', [
    ['Enregistre les cartes QSL', 71], ['Synchronisation LOTW', 72], ['Synchronisation eQSL', 73],
    ['Club Log', 74, [['Obtenir les confirmations Club Log (CLUBLOG_RX)', 74], ['Obtenir les confirmations Club Log — tout l’historique', 89], ['Définir le DXCC à partir de Club Log', 15], ['Télécharger le log', 110], ['Traiter le fichier ADIF OQRS', 79]]],
    ['HAMLOG.EU', 156, [['Télécharger le log', 110]]], ['HAMLOG.ONLINE', 154, [['Télécharger le log', 110]]], ['HAMQTH', 76, [['Télécharger le log', 110]]],
    ['HAM365 / HRDLOG', 155, [['Télécharger le log', 110]]], ['QRZ', 78, [['Télécharger le log', 110]]],
    ['Export de log vers WSJT-X / JTDX / JTDX-ON / MSHV / MSDP', 79],
    ['Compléter les QSO QO-100 (QRG ≥ 2 400 000 : SAT / QO-100)', 56], ['Corriger le pays des indicatifs avec préfixe (MM/DL7AAA = Écosse…)', 15],
    ['Compléter nom et QTH par le CallBook (QSO des 30 derniers jours)', 28], ['Reprendre DOK / JCC / JCG / DME / DCI / DLI / DFCF / ARLHS (Swisslog 7 ou autre carnet)…', 83],
    ['QO-100 : fréquence IF du transverter → fréquence montante…', 57], ['QO-100 Dx Club', 123, [['Télécharger le log', 110], ['Exporter un fichier ADIF pour QO-100 Dx Club…', 128]]],
    ['Définit les groupes de QSOs', 80], ["Mise à jour des QSO's basés sur la statistique du call", 81],
    ['Table Information', 82, [['Création / Supprime', 82], ['Export / Import / Edition', 81], ["Attribue les tables d'information", 80]]],
    ['Mettre à jour information de diplômes (internet)…', 83], ['Mise à jour de la base de données statistiques', 84], ['Mise à jour de la table des pays', 85],
    ['Administration des diplômes', 86], ['Créer / Modifier définitions de diplôme', 87],
    ['Diplômes des Châteaux', 88, [['Définir DCE,DCI,DCFP,DFCF,DMHP and BCA de WCA', 88], ['Définir WCA de DCE,DCI,DCFP,DFCF,DMHP et BCA', 88]]],
    ['Définir DME de DCE, DEE, DEFE, DMVE, DMVEA, DVGE et EA PUENTES', 87], ['Définir TPEA et Région de DME', 82],
    ['Séquencer à nouveau les QSOs', 89], ['Mise à zéro du compteur de BD', 90], ['Rafraîchit la connexion de la base de données', 91], ['Simulation Date / Heure', 92],
    ['Pour experts seulement', 93, [['Ouvrir Stat BD', 84], ['Ouvre la table des pays', 15], ['Exécuter le script SQL', 26], ['Définir DXCC dans le Callbook', 28], ['Ajouter les entrées QSL Manager', 29]]],
    ['Résoudre les conflits de champ de statistique', 94]]],
  ['Contest', [
    ['Nouveau log de contest…', 3], ['Ouvrir un log de contest…', 0], ['Fenêtre de saisie du contest', 22], ['Score du contest', 109], ['Configuration du log de contest…', 50],
    ['Règlement du contest', 24], ['Générer le fichier Cabrillo / EDI', 110], ['Copier les QSO du contest dans le carnet de trafic', 20], ['Importer un contest N1MM (.udc)…', 5]]],
  ['Fenêtre', [['Cascade', 95], ['Mosaïque', 96], ['Réorganise les icônes', 97], ['Réduit tout', 98], ['Carnet : plein écran', 157], ['Carnet : moitié gauche', 158], ['Carnet : deux tiers à gauche', 159]]],
  ['Aide', [['Contenu', 99], ['Guide de l’utilisateur', 104], ['Nouveautés dans Version 7.0.0', 100], ['Nouveautés du log web (version …)', 100], ['Home Page SWISSLOG', 101], ['Forum SWISSLOG', 102], ['Information...', 103]]],
];
const T = {
  fr: ['Menus et icônes (comme Swisslog 7)', 'Depuis la version 4.71, les menus de SWISSLOG Web ont les mêmes icônes que Swisslog 7 (reprises de Swisslog.exe) : vous retrouvez chaque commande au même endroit et avec la même image. Les entrées propres à SWISSLOG Web ont l’icône de Swisslog 7 la plus proche. Une entrée cochée montre son icône dans un carré gris.', 'sous-menu'],
  en: ['Menus and icons (as in Swisslog 7)', 'Since version 4.71, the SWISSLOG Web menus have the same icons as Swisslog 7 (taken from Swisslog.exe): you find each command in the same place and with the same picture. Items that only exist in SWISSLOG Web have the closest Swisslog 7 icon. A ticked item shows its icon in a grey box.', 'sub-menu'],
  de: ['Menüs und Symbole (wie in Swisslog 7)', 'Seit Version 4.71 haben die Menüs von SWISSLOG Web dieselben Symbole wie Swisslog 7 (aus Swisslog.exe): Sie finden jeden Befehl an derselben Stelle und mit demselben Bild. Einträge, die es nur in SWISSLOG Web gibt, haben das nächstliegende Symbol von Swisslog 7. Ein angehakter Eintrag zeigt sein Symbol in einem grauen Kästchen.', 'Untermenü'],
  es: ['Menús e iconos (como en Swisslog 7)', 'Desde la versión 4.71, los menús de SWISSLOG Web tienen los mismos iconos que Swisslog 7 (tomados de Swisslog.exe): encuentra cada orden en el mismo lugar y con la misma imagen. Las entradas propias de SWISSLOG Web tienen el icono de Swisslog 7 más parecido. Una entrada marcada muestra su icono en un cuadro gris.', 'submenú'],
  it: ['Menu e icone (come in Swisslog 7)', 'Dalla versione 4.71, i menu di SWISSLOG Web hanno le stesse icone di Swisslog 7 (prese da Swisslog.exe): ritrovate ogni comando nello stesso posto e con la stessa immagine. Le voci proprie di SWISSLOG Web hanno l’icona di Swisslog 7 più simile. Una voce spuntata mostra la sua icona in un riquadro grigio.', 'sottomenu'],
  pt: ['Menus e ícones (como no Swisslog 7)', 'Desde a versão 4.71, os menus do SWISSLOG Web têm os mesmos ícones do Swisslog 7 (tirados do Swisslog.exe): encontra cada comando no mesmo sítio e com a mesma imagem. As entradas próprias do SWISSLOG Web têm o ícone do Swisslog 7 mais parecido. Uma entrada marcada mostra o seu ícone num quadrado cinzento.', 'submenu'],
  nl: ['Menu’s en pictogrammen (zoals in Swisslog 7)', 'Sinds versie 4.71 hebben de menu’s van SWISSLOG Web dezelfde pictogrammen als Swisslog 7 (uit Swisslog.exe): u vindt elke opdracht op dezelfde plaats en met hetzelfde beeld. Items die alleen in SWISSLOG Web bestaan, hebben het meest gelijkende pictogram van Swisslog 7. Een aangevinkt item toont zijn pictogram in een grijs vakje.', 'submenu'],
};
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const sprite = 'data:image/png;base64,' + fs.readFileSync(path.join(PUB, 'menuicons.png')).toString('base64');
const ic = (i) => `<span class="mi" style="background-position:-${(i % 4) * 24}px -${Math.floor(i / 4) * 24}px"></span>`;
function section(lg) {
  const [title, intro, subw] = T[lg];
  const L = (s) => esc(tr(lg, s));
  let h = `<!--ICONES-->\n<style>.mi{display:inline-block;width:24px;height:24px;vertical-align:middle;background:url(${sprite}) no-repeat;margin-right:8px;flex:0 0 24px}`
    + '.migrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(330px,1fr));gap:12px;margin:10px 0}.mibox{border:1px solid #cbd5e1;border-radius:12px;padding:8px 10px;background:#fff}'
    + '.mibox h3{margin:2px 0 6px;font-size:15px}.mibox div{display:flex;align-items:center;padding:2px 0;font-weight:600}.mibox div.sub{padding-left:34px;font-weight:500;font-size:13px;color:#334155}.mibox div.sub .mi{transform:scale(.8);margin-right:6px}</style>\n';
  h += `<h2 id="icones">${esc(title)}</h2>\n<p>${esc(intro)}</p>\n<div class="migrid">\n`;
  for (const [menu, items] of M) {
    h += `<div class="mibox"><h3>${L(menu)}</h3>\n`;
    for (const [lab, i, sub] of items) {
      h += `<div>${ic(i)}${L(lab)}</div>\n`;
      for (const [sl, si] of sub || []) h += `<div class="sub" title="${esc(subw)}">${ic(si)}${L(sl)}</div>\n`;
    }
    h += '</div>\n';
  }
  return h + '</div>\n<!--/ICONES-->\n';
}
for (const [lg, f] of Object.entries({ fr: 'guide.html', en: 'guide-en.html', de: 'guide-de.html', es: 'guide-es.html', it: 'guide-it.html', pt: 'guide-pt.html', nl: 'guide-nl.html' })) {
  const p = path.join(PUB, f); let s = fs.readFileSync(p, 'utf8');
  s = s.replace(/<!--ICONES-->[\s\S]*?<!--\/ICONES-->\n?/, '');
  const at = s.indexOf('<h2 id="saisie">'); if (at < 0) throw new Error(f + ' : section saisie introuvable');
  s = s.slice(0, at) + section(lg) + s.slice(at);
  // lien dans le sommaire, juste après « 2. … » (écran principal)
  if (!s.includes('href="#icones"')) s = s.replace(/(<a href="#ecran">[^<]*<\/a>)/, `$1\n<a href="#icones">${esc(T[lg][0])}</a>`);
  fs.writeFileSync(p, s); console.log(f, 'ok');
}
