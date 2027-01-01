#!/bin/bash
# SWISSLOG Web — voix de femme (voix neuronales Microsoft, via edge-tts) pour la vidéo de présentation YouTube
#   bash tools/voix-promo/voix-promo.sh essai [fr|en|de|nl]   → une phrase d'essai avec plusieurs voix de femme, pour choisir
#   bash tools/voix-promo/voix-promo.sh                        → les 4 langues avec les voix par défaut (FR Charline, EN Sonia, DE Katja, NL Dena)
#   bash tools/voix-promo/voix-promo.sh <voix> [<voix>…]       → avec les voix choisies, ex. fr-FR-DeniseNeural en-US-AvaNeural
#   Vitesse : VITESSE=-5% bash tools/voix-promo/voix-promo.sh …
# Résultat : ~/voix-promo/voix-promo.zip (à télécharger avec WinSCP et à envoyer à Claude)
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"; D="$HOME/voix-promo"; mkdir -p "$D"
if [ ! -x "$D/venv/bin/edge-tts" ]; then
  echo "Installation d'edge-tts (une seule fois)…"
  python3 -m venv "$D/venv" 2>/dev/null || { sudo apt-get install -y python3-venv >/dev/null; python3 -m venv "$D/venv"; }
  "$D/venv/bin/pip" install -q --upgrade pip edge-tts
fi
TTS="$D/venv/bin/edge-tts"; R="${VITESSE:-+0%}"
if [ "${1:-}" = "essai" ]; then
  LG="${2:-fr}"; mkdir -p "$D/essais"
  case "$LG" in
    en) T="Type the callsign. Straight away, the country, the continent, the distance and the azimuth fill in by themselves."; VV="en-GB-SoniaNeural en-GB-LibbyNeural en-US-AvaNeural en-US-JennyNeural en-US-EmmaMultilingualNeural";;
    de) T="Tippen Sie das Rufzeichen ein. Sofort füllen sich Land, Kontinent, Entfernung und Azimut von selbst."; VV="de-DE-KatjaNeural de-DE-AmalaNeural de-DE-SeraphinaMultilingualNeural de-AT-IngridNeural de-CH-LeniNeural";;
    nl) T="Typ de roepnaam. Meteen vullen het land, het continent, de afstand en het azimut zichzelf in."; VV="nl-BE-DenaNeural nl-NL-FennaNeural nl-NL-ColetteNeural";;
    *) T="Tapez l'indicatif. Aussitôt, le pays, le continent, la distance et l'azimut se remplissent tout seuls."; VV="fr-BE-CharlineNeural fr-FR-DeniseNeural fr-FR-VivienneMultilingualNeural fr-FR-EloiseNeural fr-CH-ArianeNeural";;
  esac
  for V in $VV; do "$TTS" --voice "$V" --text "$T" --write-media "$D/essais/$V.mp3" </dev/null && echo "  $D/essais/$V.mp3" || echo "  ($V indisponible)"; done
  echo; echo "Écoutez ces fichiers (WinSCP → dossier voix-promo/essais), puis lancez par exemple :"
  echo "  bash $HERE/voix-promo.sh ${VV%% *} …"
  exit 0
fi
[ $# -eq 0 ] && set -- fr-BE-CharlineNeural en-GB-SoniaNeural de-DE-KatjaNeural nl-BE-DenaNeural
DIRS=()
for V in "$@"; do
  LG="${V%%-*}"; TXT="$HERE/commentaire-$LG.txt"
  [ -f "$TXT" ] || { echo "Pas de texte pour la langue « $LG » ($TXT)"; exit 1; }
  O="$D/voix-$LG"; rm -rf "$O"; mkdir -p "$O"; n=0; echo "== $V"
  while IFS='|' read -r id txt; do
    [[ "$id" =~ ^[0-9]{2}-[0-9]{2}$ ]] || continue
    for essai in 1 2 3; do "$TTS" --voice "$V" --rate="$R" --text "$txt" --write-media "$O/$id.mp3" </dev/null && break || { echo "  $id : nouvel essai…"; sleep 5; }; done
    n=$((n+1)); printf '  %s' "$id"; [ $((n % 10)) -eq 0 ] && echo
  done < "$TXT"
  echo; echo "$V | vitesse $R" > "$O/voix.txt"; echo "  $n fichiers"; DIRS+=("voix-$LG")
done
rm -f "$D/voix-promo.zip"; (cd "$D" && python3 -m zipfile -c voix-promo.zip "${DIRS[@]}")
echo; echo "Terminé. Téléchargez avec WinSCP : $D/voix-promo.zip, puis envoyez-le à Claude."
