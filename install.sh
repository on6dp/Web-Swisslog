#!/usr/bin/env bash
# Installation de ON6DP Log sur le VPS VEX (Debian 13, nginx, Node.js 24)
# Usage :  bash install.sh [nom-de-domaine]      (par défaut : swisslog.on6dp.be)
set -euo pipefail
DOMAIN="${1:-swisslog.on6dp.be}"
APP=/opt/on6dp-log
PORT=9100
SRC="$(cd "$(dirname "$0")" && pwd)"

echo "== ON6DP Log : installation pour $DOMAIN (port interne $PORT)"

# 1. vérifications
NODE_MAJ=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
if [ "$NODE_MAJ" -lt 22 ]; then echo "Node.js 22 ou plus est requis (trouvé : $(node -v 2>/dev/null || echo aucun))"; exit 1; fi
if ! systemctl is-active --quiet on6dp-log && ss -ltn | grep -q ":$PORT "; then echo "Le port $PORT est déjà utilisé : modifiez PORT dans ce script et dans on6dp-log.service"; exit 1; fi

# 1b. conversion des bases Swisslog (.mdb) depuis le navigateur
if ! command -v mdb-export >/dev/null || ! command -v sqlite3 >/dev/null; then sudo apt-get install -y mdbtools sqlite3 || echo "ATTENTION : mdbtools / sqlite3 non installés (import BD SWISSLOG .mdb indisponible)"; fi

# 2. fichiers de l'application
sudo id on6dplog >/dev/null 2>&1 || sudo useradd --system --home "$APP" --shell /usr/sbin/nologin on6dplog
sudo mkdir -p "$APP/data" "$APP/public"
sudo cp "$SRC/server.js" "$APP/"
sudo mkdir -p "$APP/lib" "$APP/tools"
sudo cp -r "$SRC/lib/." "$APP/lib/"
sudo cp -r "$SRC/tools/." "$APP/tools/"
sudo mkdir -p "$APP/pc-sync" && sudo cp -r "$SRC/pc-sync/." "$APP/pc-sync/"
sudo cp -r "$SRC/public/." "$APP/public/"
# carte du monde (Affiche › Carte du Monde) : frontières des pays (Natural Earth 1:50m, world-atlas), téléchargées une fois
sudo mkdir -p "$APP/public/vendor"
if [ ! -s "$APP/public/vendor/countries-50m.json" ]; then
  sudo curl -fsSL -o "$APP/public/vendor/countries-50m.json" https://cdn.jsdelivr.net/npm/world-atlas@2/countries-50m.json \
    || echo "ATTENTION : carte des pays non téléchargée (Carte du Monde sans frontières) — relancez install.sh plus tard"
fi
sudo mkdir -p "$APP/reports" && sudo cp -r "$SRC/reports/." "$APP/reports/"
sudo mkdir -p "$APP/queries" && sudo cp -r "$SRC/queries/." "$APP/queries/"  # recherches livrées (QTH-Locator de Swisslog 7…)
sudo mkdir -p "$APP/pivots" && sudo cp -r "$SRC/pivots/." "$APP/pivots/"  # exemples de tables de relations croisées (Reports\Pivot Tables de Swisslog)

# 3. table des pays (cty.dat de AD1C) : country-files.com bloque les téléchargements hors navigateur,
#    on reprend donc une copie déjà présente sur le VPS (Remote Station, DXSpider...)
if ! sudo head -1 "$APP/data/cty.dat" 2>/dev/null | grep -q '^[^<].*:.*:.*:'; then
  for C in /opt/remote-station/lib/data/cty.dat /home/sysop/spider/data/cty.dat "$SRC/cty.dat"; do
    if [ -s "$C" ] && head -1 "$C" | grep -q '^[^<].*:.*:.*:'; then sudo cp "$C" "$APP/data/cty.dat"; echo "cty.dat repris de $C"; break; fi
  done
  sudo head -1 "$APP/data/cty.dat" 2>/dev/null | grep -q '^[^<].*:.*:.*:' || echo "ATTENTION : pas de cty.dat valide ; copiez-en un dans $APP/data/ (recherche de pays désactivée en attendant)"
fi
# 3b. base des statistiques (Swlstat de Swisslog) : reprise au premier passage si Swlstat.mdb / .sqlite est à côté du dépôt
if [ ! -s "$APP/data/swlstat.db" ]; then
  PARENT="$(dirname "$SRC")"
  for S in "$PARENT/Swlstat.sqlite" "$PARENT/Swlstat.mdb" "$PARENT/swlstat.mdb"; do
    if [ -s "$S" ]; then
      C=""; for K in "$PARENT/on6dp.sqlite" "$PARENT/on6dp.mdb"; do [ -s "$K" ] && C="--carnet $K" && break; done
      sudo node --disable-warning=ExperimentalWarning "$APP/tools/statdb-init.js" --data "$APP/data" --swlstat "$S" $C || echo "ATTENTION : base des statistiques non créée (voir ci-dessus)"
      break
    fi
  done
fi
# 3c. table des pays de Swisslog (Swlctry) : reprise au premier passage si Swlctry.sqlite est à côté du dépôt
if [ ! -s "$APP/data/swlctry.db" ] && [ -s "$(dirname "$SRC")/Swlctry.sqlite" ]; then
  sudo cp "$(dirname "$SRC")/Swlctry.sqlite" "$APP/data/swlctry.db" && echo "Table des pays Swisslog reprise de $(dirname "$SRC")/Swlctry.sqlite"
fi
# 3d. recherches Swisslog (C:\Swisslog5\Queries) : reprises au premier passage si un dossier Queries est à côté du dépôt
if [ ! -d "$APP/data/queries" ] && [ -d "$(dirname "$SRC")/Queries" ]; then
  sudo mkdir -p "$APP/data/queries" && sudo cp -r "$(dirname "$SRC")/Queries/." "$APP/data/queries/" && echo "Recherches Swisslog reprises de $(dirname "$SRC")/Queries"
fi
sudo chown -R on6dplog:on6dplog "$APP"

# 4. service systemd
sudo cp "$SRC/on6dp-log.service" /etc/systemd/system/on6dp-log.service
sudo systemctl daemon-reload
sudo systemctl enable on6dp-log
sudo systemctl restart on6dp-log
sleep 1
sudo systemctl --no-pager --lines=3 status on6dp-log || true

# 5. mot de passe d'accès (le log n'est pas public)
if [ ! -f /etc/nginx/on6dp-log.htpasswd ]; then
  echo "Choisissez le mot de passe d'accès au log (utilisateur : ON6DP)"
  HASH=$(openssl passwd -apr1)
  echo "ON6DP:$HASH" | sudo tee /etc/nginx/on6dp-log.htpasswd >/dev/null
  sudo chmod 640 /etc/nginx/on6dp-log.htpasswd
  sudo chown root:www-data /etc/nginx/on6dp-log.htpasswd
fi

# 6. site nginx + 7. certificat HTTPS (une mise à jour garde le site et le certificat déjà en place)
SITE=/etc/nginx/sites-available/on6dp-log
if [ -f "$SITE" ] && grep -qE "server_name $DOMAIN[ ;]" "$SITE" && grep -q "ssl_certificate" "$SITE"; then
  echo "Site nginx $DOMAIN déjà en place (HTTPS actif) : conservé"
  # bases Swisslog de plusieurs centaines de Mo : limite d'envoi portée à 2 Go
  if grep -q "client_max_body_size 300m" "$SITE"; then sudo sed -i "s/client_max_body_size 300m/client_max_body_size 2048m/" "$SITE" && sudo nginx -t && sudo systemctl reload nginx; fi
else
  sed "s/__DOMAIN__/$DOMAIN/g; s/__PORT__/$PORT/g" "$SRC/nginx-on6dp-log.conf" | sudo tee "$SITE" >/dev/null
  sudo ln -sf "$SITE" /etc/nginx/sites-enabled/on6dp-log
  sudo nginx -t
  sudo systemctl reload nginx
  if command -v certbot >/dev/null; then
    sudo certbot --nginx -d "$DOMAIN" --redirect --non-interactive --agree-tos --register-unsafely-without-email || \
      echo "certbot a échoué : vérifiez que $DOMAIN pointe bien vers ce VPS, puis relancez : sudo certbot --nginx -d $DOMAIN"
  fi
fi
# 7b. autres noms de domaine du même log (swisslogweb.org…) : ajoutés au même site nginx et au même certificat HTTPS,
#     seulement s'ils pointent déjà vers ce VPS (sinon ignorés : relancez install.sh quand le DNS est à jour)
#     autre liste :  EXTRA_DOMAINS="a.org b.org" bash install.sh   (EXTRA_DOMAINS="" = aucun)
EXTRA="${EXTRA_DOMAINS-swisslogweb.org www.swisslogweb.org}"
MYIPS="$(hostname -I 2>/dev/null) $(curl -4fs --max-time 6 https://api.ipify.org 2>/dev/null || true)"
ADD=""
for d in $EXTRA; do
  [ "$d" = "$DOMAIN" ] && continue
  ip=$(getent ahostsv4 "$d" 2>/dev/null | awk 'NR==1{print $1}')
  if [ -z "$ip" ]; then echo "Domaine $d : pas (encore) dans le DNS, ignoré"; continue; fi
  case " $MYIPS " in *" $ip "*) ADD="$ADD $d" ;; *) echo "Domaine $d pointe vers $ip, pas vers ce VPS : ignoré" ;; esac
done
if [ -n "$ADD" ] && [ -f "$SITE" ]; then
  CH=""
  for d in $ADD; do
    if ! grep -qE "server_name[^;]*[[:space:]]$d[[:space:];]" "$SITE"; then sudo sed -i -E "s/(server_name[^;]*[[:space:]]$DOMAIN)([[:space:];])/\1 $d\2/" "$SITE"; CH=1; fi
  done
  [ -n "$CH" ] && sudo nginx -t && sudo systemctl reload nginx && echo "Site nginx : ajouté$ADD"
  if command -v certbot >/dev/null; then
    CERT=/etc/letsencrypt/live/$DOMAIN/fullchain.pem; NEED=""
    for d in $ADD; do sudo openssl x509 -in "$CERT" -noout -ext subjectAltName 2>/dev/null | grep -q "DNS:$d\([,[:space:]]\|$\)" || NEED=1; done
    if [ -n "$NEED" ]; then
      ARGS="-d $DOMAIN"; for d in $ADD; do ARGS="$ARGS -d $d"; done
      if sudo certbot --nginx --cert-name "$DOMAIN" $ARGS --expand --redirect --non-interactive --agree-tos --register-unsafely-without-email; then echo "Certificat HTTPS : $DOMAIN$ADD"
      else echo "certbot a échoué pour$ADD : vérifiez le DNS puis relancez  bash install.sh"; fi
    else echo "Certificat HTTPS déjà valable pour$ADD"; fi
  fi
fi
# 8. connexion par la page de démarrage du log (sous l'image Swisslog) au lieu de la fenêtre du navigateur :
#    le log lit lui-même le mot de passe d'accès ; nginx ne demande plus rien une fois que le log refuse bien l'accès sans connexion
sudo install -m 600 -o on6dplog -g on6dplog /etc/nginx/on6dp-log.htpasswd "$APP/data/access.htpasswd"
sudo systemctl restart on6dp-log
# le log peut mettre plusieurs secondes à démarrer (gros carnets, mise à jour de la base) : on attend jusqu'à 60 s qu'il réponde
CODE=000; for i in $(seq 1 60); do sleep 1; CODE=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/api/info" 2>/dev/null); [ -z "$CODE" ] && CODE=000; [ "$CODE" != "000" ] && break; done
if [ "$CODE" = "401" ]; then
  if grep -q "auth_basic" "$SITE"; then sudo sed -i '/auth_basic/d' "$SITE" && sudo nginx -t && sudo systemctl reload nginx && echo "Connexion : page de démarrage du log (fenêtre du navigateur retirée)"; fi
else
  echo "ATTENTION : le log ne protège pas encore l'accès (code $CODE) : la fenêtre de connexion de nginx est gardée"
fi
# changer le mot de passe :  sudo htpasswd /etc/nginx/on6dp-log.htpasswd ON6DP  puis  bash install.sh
echo "== Terminé : https://$DOMAIN"
