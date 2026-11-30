# ON6DP Log v0.2 — installation sur le VPS VEX

Logger web inspiré de l'ergonomie de Swisslog : barre de menus, carnet de trafic en tableau, fenêtres flottantes.
Serveur Node.js sans dépendance (base SQLite intégrée à Node 22+), derrière nginx avec mot de passe et HTTPS.

## Mise à jour depuis la v0.1 (déjà installée)
```
cd ~ && tar xzf on6dp-log-v0.2.tar.gz && cd on6dp-log
bash install.sh
```
Le nom swisslog.on6dp.be, le mot de passe et le certificat sont conservés. Le carnet `log.db` est renommé automatiquement en `ON6DP.db`.

## Ce que fait la version
- Carnet de trafic : tri en cliquant sur les en-têtes, filtres (Indicatif, Bande, Mode, Continent, Locator, Pays), pages de 100 / 200 / 1000 QSO.
- Fenêtre « Ajout de QSOs » (F2) : heure de début mise automatiquement à la 1re lettre de l'indicatif, pays / zones / distance / azimut depuis JO20SM, QSO précédents, « nouveau pays sur cette bande / ce mode », Entrée = Sauve.
- Double-clic sur une ligne = fenêtre d'édition du QSO.
- Import ADIF (votre export Swisslog) avec détection des doublons, export ADIF complet.
- Statistiques par bande et par mode, nombre de pays DXCC.
- Fenêtres déplaçables, redimensionnables, réductibles ; positions retenues (Options › Sauve le bureau).

Les entrées de menu grisées sont prévues pour les versions suivantes.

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
