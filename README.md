# SWISSLOG pour le Web (log web ON6DP) — installation sur le VPS

Logger web qui reprend les menus, les fenêtres et l'ergonomie de SWISSLOG pour Windows 5 : carnet de trafic,
Ajout de QSO, statistiques, DX-Cluster, cartes de bande, WSJT-X / JTDX en UDP, CAT, WinKeyer, rotor, carnets en ligne…
Serveur Node.js sans dépendance (SQLite intégré à Node 22+), derrière nginx en HTTPS.

**Guide de l'utilisateur** : dans l'application, Aide › Contenu (fichier `public/guide.html`, imprimable).
**Nouveautés** : Aide › Nouveautés du log web ; les nouvelles versions de Swisslog pour Windows sont suivies
automatiquement (Aide › Nouveautés dans Version 5.xxx, lu chaque jour sur swisslogforwindows.com).

## Mise à jour (habituelle)
```
cd /home/on6dp/web-swisslog && git pull && bash install.sh
```
puis Ctrl+F5 dans le navigateur. La version s'affiche dans la barre de titre.

## Langues
Boutons de langue sur la page de connexion (Français, Nederlands, English, Deutsch, Español, Italiano, Português) et Options › Langue.
Traductions dans `public/i18n.js` (clé = texte français) ; la page de connexion, les menus et la barre d'état sont traduits,
les fenêtres suivent progressivement.

## Ports réseau à ouvrir sur le VPS (selon les fonctions utilisées)
```
sudo ufw allow 2237/udp    # WSJT-X / JTDX / MSHV / JS8Call (Réglages UDP, Principale)
sudo ufw allow 12060/udp   # Digital Master 780 / N1MM
```
plus les ports choisis pour les emplacements « SEULEMENT les requêtes de mise en log de QSO ».

## Fichiers de données (`data/`)
`*.db` carnets · `swlstat.db` statistiques · `swlctry.db` table des pays · `callbook.json`, `onlinelogs.json`
(identifiants, mode 600, jamais renvoyés au navigateur) · `wsjtx.json`, `n1mm.json` (UDP) · `swisslog-releases.json`
(suivi des versions Swisslog) · `access.htpasswd` (mot de passe de connexion).

## Installation (une seule fois)
1. **DNS chez one.com** : créez un enregistrement A `swisslog.on6dp.be` → `57.131.159.97`.
   (Autre nom ? Donnez-le en argument au script à l'étape 4.)
2. **WinSCP** : copiez `on6dp-log-v0.2.tar.gz` dans `/home/on6dp/` sur le VPS VEX.
3. **PuTTY** (compte on6dp) :
   ```
   cd ~ && tar xzf on6dp-log-v0.2.tar.gz && cd on6dp-log
   ```
4. Lancez l'installation :
   ```
   bash install.sh swisslog.on6dp.be
   ```
   Le script vous demande le mot de passe d'accès au log (utilisateur `ON6DP`), crée le service `on6dp-log`
   (port interne 9100, à côté de Vexillum 8080 et de Remote Station 9000), le site nginx et le certificat HTTPS.
5. Ouvrez **https://swisslog.on6dp.be** et connectez-vous.

## Importer votre log Swisslog
Dans Swisslog : exportez tout le carnet en ADIF. Dans ON6DP Log : Fichier › Importer un fichier ADIF.
Un log de 165 000 QSO s'importe en quelques secondes. Les champs propres à Swisslog que la v0.1 n'affiche pas
encore sont conservés et ressortent à l'export ADIF.

## Mise à jour plus tard
Recopiez la nouvelle archive, décompressez-la, relancez `bash install.sh swisslog.on6dp.be` : la base `/opt/on6dp-log/data/log.db`
n'est pas touchée.

## Commandes utiles
```
sudo systemctl status on6dp-log        # état du service
sudo journalctl -u on6dp-log -n 50     # journal
sudo cp /opt/on6dp-log/data/log.db ~/log-$(date +%F).db   # sauvegarde de la base
```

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
