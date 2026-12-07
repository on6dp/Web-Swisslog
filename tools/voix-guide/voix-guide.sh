#!/bin/bash
# SWISSLOG Web — voix naturelle (voix neuronales Microsoft, via edge-tts) pour le guide vidéo
#   bash tools/voix-guide/voix-guide.sh essai [fr|es]          → une phrase d'essai avec 5 voix, pour choisir
#   bash tools/voix-guide/voix-guide.sh <voix> [vitesse]       → toutes les phrases (vitesse : -10%, +0%…)
#      ex. fr-BE-GerardNeural (texte commentaire-fr.txt), es-ES-AlvaroNeural (texte commentaire-es.txt)
# Résultat : ~/voix-guide/voix-<langue>.zip (à télécharger avec WinSCP et à envoyer à Claude)
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"; D="$HOME/voix-guide"; mkdir -p "$D"
if [ ! -x "$D/venv/bin/edge-tts" ]; then
  echo "Installation d'edge-tts (une seule fois)…"
  python3 -m venv "$D/venv" 2>/dev/null || { sudo apt-get install -y python3-venv >/dev/null; python3 -m venv "$D/venv"; }
  "$D/venv/bin/pip" install -q --upgrade pip edge-tts
fi
TTS="$D/venv/bin/edge-tts"
if [ "${1:-essai}" = "essai" ]; then
  LG="${2:-fr}"; mkdir -p "$D/essais"
  if [ "$LG" = "es" ]; then
    T="Capítulo 4: registrar un Q S O. Teclee el indicativo: el país, el continente, las zonas C Q e I T U, la distancia y el azimut se rellenan solos."
    VV="es-ES-AlvaroNeural es-ES-ElviraNeural es-ES-XimenaNeural es-MX-JorgeNeural es-MX-DaliaNeural"
  else
    T="Chapitre 4 : saisir un Q S O. Tapez l'indicatif : le pays, le continent, les zones C Q et I T U, la distance et l'azimut se remplissent tout seuls."
    VV="fr-BE-CharlineNeural fr-BE-GerardNeural fr-FR-DeniseNeural fr-FR-HenriNeural fr-FR-VivienneMultilingualNeural"
  fi
  for V in $VV; do "$TTS" --voice "$V" --text "$T" --write-media "$D/essais/$V.mp3" </dev/null && echo "  $D/essais/$V.mp3" || echo "  ($V indisponible)"; done
  echo; echo "Écoutez ces fichiers (WinSCP → dossier voix-guide/essais), puis lancez par exemple :"
  echo "  bash $HERE/voix-guide.sh ${VV%% *}"
  exit 0
fi
V="$1"; R="${2:-+0%}"; LG="${V%%-*}"; TXT="$HERE/commentaire-$LG.txt"
[ -f "$TXT" ] || { echo "Pas de texte pour la langue « $LG » ($TXT)"; exit 1; }
O="$D/voix-$LG"; rm -rf "$O"; mkdir -p "$O"; n=0
while IFS='|' read -r id txt; do
  [[ "$id" =~ ^[0-9]{2}-[0-9]{2}$ ]] || continue
  "$TTS" --voice "$V" --rate="$R" --text "$txt" --write-media "$O/$id.mp3" </dev/null; n=$((n+1)); echo "  $id"
done < "$TXT"
echo "$V | vitesse $R" > "$O/voix.txt"
rm -f "$D/voix-$LG.zip"; (cd "$D" && python3 -m zipfile -c "voix-$LG.zip" "voix-$LG")
echo; echo "$n fichiers créés. Téléchargez avec WinSCP : $D/voix-$LG.zip, puis envoyez-le à Claude."
