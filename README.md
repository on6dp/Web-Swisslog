# SWISSLOG Web

**Logger de radioamateur dans le navigateur, qui reprend les menus, les fenêtres et l’ergonomie de SWISSLOG pour Windows 5.**
Le carnet est sur un serveur (VPS) : on l’utilise depuis n’importe quel PC, tablette ou téléphone.
Projet de **ON6DP** — en service sur **https://swisslog.on6dp.be**.

> *English: SWISSLOG Web is a browser-based amateur radio logger that reproduces the menus, windows and workflow of SWISSLOG for Windows 5.
> The log lives on a server; the interface is available in 7 languages. User guide: https://swisslog.on6dp.be/guide?lang=en*

## Guide de l’utilisateur (7 langues)

| Langue | Lien |
|---|---|
| Français | https://swisslog.on6dp.be/guide?lang=fr |
| Nederlands | https://swisslog.on6dp.be/guide?lang=nl |
| English | https://swisslog.on6dp.be/guide?lang=en |
| Deutsch | https://swisslog.on6dp.be/guide?lang=de |
| Español | https://swisslog.on6dp.be/guide?lang=es |
| Italiano | https://swisslog.on6dp.be/guide?lang=it |
| Português | https://swisslog.on6dp.be/guide?lang=pt |

Fichiers : `public/guide.html` (français) et `public/guide-xx.html`. Dans l’application : Aide › Contenu.

## Fonctions

- **Carnet de trafic** : tri, filtres, groupes, colonnes déplaçables, pages, filtre par lettre, plusieurs carnets ; cases QSL, LOTW, eQSL, CLUBLOG.
- **Ajout / édition de QSO** comme Swisslog : pays, zones, distance, statistiques du pays de la station avec choix des références (POTA, SOTA, WWFF, IOTA…), numéros de membre des clubs, Callbook (QRZ, HamQTH, QRZCQ).
- **Statistiques et diplômes** de Swisslog (Swlstat), table des pays (Swlctry), tables croisées, listes de membres / références mises à jour chaque nuit.
- **DX-Cluster**, cartes de bande, carte du monde, azimut.
- **WSJT-X, JTDX, MSHV, JS8Call, N1MM** : QSO reçus en direct par UDP.
- **Contests façon N1MM** (menu Contest) : un log séparé par contest, saisie rapide (doublons, nouveaux multis, n° de série), score en direct, export Cabrillo / EDI, copie vers le carnet ; bibliothèque de contests (CQ WW, WPX, ARRL DX, IARU HF, WAE, IOTA, EU HF, UBA DX, ON Contest, Spring Contest, WAG, HA DX, SP DX, PACC, IARU R1 VHF/UHF, WW Digi…) avec résumé du règlement, plus toute la liste de N1MM Logger+ (566 contests au total, dont 527 en fiche simplifiée) et lien officiel, et import des fichiers .udc de N1MM.
- **Transceiver par CAT** (Web Serial, Chrome / Edge) : fréquence, mode, S-mètre, 2 VFO, split ; WinKeyer ; rotor.
- **Carnets en ligne** : LoTW (avec signature TQSL automatique par le PC), eQSL, Club Log (API à token), QRZ, HamQTH, HRDLOG, HAMLOG.EU, HAMLOG.ONLINE, QO-100 Dx Club (QSO QO-100 convertis au format du club) — **comptes propres à chaque carnet** (ex. ON6DP et OP0P : LoTW, eQSL… séparés ; un carnet sans réglages n’envoie rien).
- **Programmes externes (API)** : plusieurs clés nommées (JTDX-ON, PC…), chacune pouvant être liée à un carnet.
- **Synchronisation avec Swisslog sur le PC**, dans les deux sens (petit programme Windows, mise à jour automatique).
- **Comptes** : inscription avec confirmation par e-mail, un log séparé par inscrit, accord de l’administrateur.
- **7 langues** : français, nederlands, english, deutsch, español, italiano, português.

## Technique

- Serveur **Node.js 22+** sans dépendance externe (SQLite intégré à Node), derrière **nginx** en HTTPS (Let’s Encrypt).
- Interface en JavaScript sans framework (`public/`).
- Données dans `data/` (hors du dépôt) : carnets `*.db`, statistiques, table des pays, réglages.
  Mots de passe, tokens et clés restent sur le serveur (fichiers en mode 600) et ne sont jamais renvoyés au navigateur.

```
server.js            serveur HTTP, API, tâches (mises à jour, synchronisations)
lib/                 modules (import Swisslog, statistiques, LoTW / eQSL, Club Log, comptes, e-mail, CAT…)
public/              interface (app.js, style.css, i18n*.js, guides)
pc-sync/             programme Windows de synchronisation avec Swisslog (PowerShell)
tools/               outils en ligne de commande (import de la base Swisslog, des diplômes…)
reports/             rapport par défaut (.spq)
install.sh           installation / mise à jour sur le VPS (service systemd, nginx, HTTPS)
```

## Installation sur un VPS (Debian / Ubuntu)

```
git clone https://github.com/on6dp/Web-Swisslog.git web-swisslog
cd web-swisslog
bash install.sh swisslog.mondomaine.be
```
Prérequis : **Node.js 22 ou plus** (ex. dépôt NodeSource) et nginx. Le script crée l’utilisateur et le service `on6dp-log` (port interne 9100), le site nginx et le
certificat HTTPS, et demande le mot de passe du compte propriétaire. Un enregistrement DNS A doit d’abord pointer vers le VPS.

## Mise à jour

```
cd /home/on6dp/web-swisslog && git pull && bash install.sh
```
puis Ctrl+F5 dans le navigateur. La version s’affiche dans la barre de titre ; l’historique est dans Aide › Nouveautés du log web.
Les données Swisslog (table des pays, statistiques, listes de membres) se mettent à jour seules chaque nuit.

## Version Windows (PC)

Un installateur Windows (`SWISSLOG-Web-Setup-<version>.exe`, onglet **Releases** du dépôt) installe SWISSLOG Web sur un PC, sans VPS :
Node.js et SQLite inclus, service Windows « SWISSLOG Web », adresse `http://localhost:9100` (joignable seulement depuis ce PC),
données dans `C:\ProgramData\SWISSLOG Web\data`. Il est reconstruit à chaque version par GitHub Actions (`.github/workflows/windows.yml`).

**Fichier › Synchroniser avec un SWISSLOG Web en ligne** relie la version PC au log en ligne (adresse + clé de *Programmes externes (API)*) :
une ligne par carnet (ex. ON6DP ↔ ON6DP, OP0P ↔ OP0P), échange des nouveaux QSO **et des modifications** toutes les minutes dans les deux sens et entre plusieurs PC
(la modification la plus récente gagne, une confirmation n’est jamais retirée ; identifiant stable par QSO), doublons ignorés,
carnet en ligne créé au premier passage s’il n’existe pas, refus d’un carnet dont l’indicatif n’est pas celui du carnet en ligne,
tables de référence (statistiques, table des pays, cty.dat) recopiées une fois par jour.

## Ports réseau (selon les fonctions utilisées)
```
sudo ufw allow 2237/udp    # WSJT-X / JTDX / JTDX-ON / MSHV / JS8Call
sudo ufw allow 12060/udp   # Digital Master 780 / N1MM
```

## Commandes utiles
```
sudo systemctl status on6dp-log        # état du service
sudo journalctl -u on6dp-log -n 50     # journal
```

## Remerciements

Ergonomie, menus et données (table des pays, statistiques, listes de diplômes) d’après **SWISSLOG pour Windows** —
https://www.swisslogforwindows.com. SWISSLOG Web est un projet indépendant de ON6DP.

## Import direct de la base Swisslog (.mdb)
Plus complet que l'ADIF : les N° record, les QSL / LoTW / eQSL avec leurs dates, les envois Club Log, QRZ, HRDLOG, HamQTH, HAMLOG
et toutes les colonnes propres à Swisslog sont repris (colonnes sans équivalent gardées sous `APP_SWISSLOG_*`).

1. Copier `on6dp.mdb` et `Swlctry.mdb` (dossier `C:\Swisslog5\DB\…`) dans `/home/on6dp/` avec WinSCP, Swisslog fermé.
2. Les convertir en SQLite :
   ```
   sudo apt install -y mdbtools sqlite3
   cd /home/on6dp
   for DB in on6dp Swlctry; do
     rm -f $DB.sqlite; mdb-schema $DB.mdb sqlite | sqlite3 $DB.sqlite
     mdb-tables -1 $DB.mdb | while read -r T; do
       ( echo "BEGIN;"; mdb-export -I sqlite -b strip "$DB.mdb" "$T"; echo "COMMIT;" ) | sqlite3 $DB.sqlite
     done
   done
   ```
3. Essai (n'écrit rien), puis import :
   ```
   cd /opt/on6dp-log
   sudo node tools/import-swisslog.js /home/on6dp/on6dp.sqlite --ctry /home/on6dp/Swlctry.sqlite --essai
   sudo systemctl stop on6dp-log
   sudo node tools/import-swisslog.js /home/on6dp/on6dp.sqlite --ctry /home/on6dp/Swlctry.sqlite --remplace
   sudo chown -R on6dplog:on6dplog /opt/on6dp-log/data
   sudo systemctl start on6dp-log
   ```
   `--carnet OP0P` importe dans un autre carnet ; `--remplace` vide le carnet cible après en avoir fait une copie de sécurité.

## Statistiques (Fichier › Importe / Exporte Statistiques)

La base des statistiques (équivalent de `Swlstat.mdb`) est `data/swlstat.db` : définitions standard (STD_STAT),
privées (PRIV_STAT) et tables d'information INF_… (listes de membres, de références…).

- **Au premier `install.sh`**, si `Swlstat.sqlite` ou `Swlstat.mdb` se trouve à côté du dépôt (ex. `/home/on6dp/`),
  la base est créée automatiquement ; les statistiques privées de `on6dp.sqlite` / `on6dp.mdb` sont reprises.
- Sinon : Fichier › Importe Statistiques › **Charge Swlstat.mdb…**
- Mise à jour d'une liste : Importe Statistiques → Statistique (ex. 30MDG) → Recherche… (fichier .txt, .csv, .xls, .xlsx ou .dbf)
  → vérifier la première ligne et la correspondance des colonnes → Importe. La correspondance est retenue pour la fois suivante.
- Exporte Statistiques : fichier .INS (définition) et, si « Fichier Info » est rempli, la table d'information (valeurs séparées par « ; »).

Le numéro de version (barre de titre) augmente à chaque mise à jour publiée ; le navigateur recharge alors tout seul les fichiers.

## Table des pays Swisslog (Edite › Table des pays)

La fenêtre « Maintenance de la table des pays » travaille sur la base `Swlctry.mdb` de Swisslog,
gardée sur le serveur dans `data/swlctry.db`. Au premier passage, `install.sh` reprend
`Swlctry.sqlite` s'il est posé à côté du dépôt (ex. `/home/on6dp/Swlctry.sqlite`).
Sinon, le bouton « Charge Swlctry.mdb » de la fenêtre accepte le `.mdb` (mdbtools) ou le `.sqlite`.

Onglets : Définitions DXCC · Argument de recherche DXCC · Définition de Régions ·
Argument de recherche Région · Test en cours (indicatif + date → DXCC, régions, zones).

## Rapports (Fichier › Prévisualise)

Les rapports sont dans `data/reports/` (sous-dossiers permis). `default.spq` est la requête Power Query de Swisslog
utilisée par défaut (colonnes du carnet ON6DP). D'autres `.spq` de `C:\Swisslog5\Reports\` s'ajoutent avec
« Ajouter des rapports… », ou tout le dossier avec « Ajouter un dossier… » (sous-dossiers compris) ; les `.rpt` (étiquettes, cartes QSL avec images) sont lus aussi. Editer rapport ouvre le Report Wizard (Query, Layout, SQL, Preview).
