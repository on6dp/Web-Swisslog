#!/bin/bash
# SWISSLOG Web — voix naturelle (voix neuronales Microsoft, via edge-tts) pour le guide vidéo français
#   bash tools/voix-guide/voix-guide.sh essai            → une phrase d'essai avec 5 voix, pour choisir
#   bash tools/voix-guide/voix-guide.sh fr-BE-CharlineNeural [vitesse]   → toutes les phrases (vitesse : -10%, +0%…)
# Résultat : ~/voix-guide/voix-fr.zip (à télécharger avec WinSCP et à envoyer à Claude)
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"; D="$HOME/voix-guide"; mkdir -p "$D"
if [ ! -x "$D/venv/bin/edge-tts" ]; then
  echo "Installation d'edge-tts (une seule fois)…"
  python3 -m venv "$D/venv" 2>/dev/null || { sudo apt-get install -y python3-venv >/dev/null; python3 -m venv "$D/venv"; }
  "$D/venv/bin/pip" install -q --upgrade pip edge-tts
fi
TTS="$D/venv/bin/edge-tts"
if [ "${1:-essai}" = "essai" ]; then
  mkdir -p "$D/essais"; T="Chapitre 4 : saisir un Q S O. Tapez l'indicatif : le pays, le continent, les zones C Q et I T U, la distance et l'azimut se remplissent tout seuls."
  for V in fr-BE-CharlineNeural fr-BE-GerardNeural fr-FR-DeniseNeural fr-FR-HenriNeural fr-FR-VivienneMultilingualNeural; do
    "$TTS" --voice "$V" --text "$T" --write-media "$D/essais/$V.mp3" && echo "  $D/essais/$V.mp3"
  done
  echo; echo "Écoutez ces fichiers (WinSCP → dossier voix-guide/essais), puis lancez par exemple :"
  echo "  bash $HERE/voix-guide.sh fr-BE-CharlineNeural"
  exit 0
fi
V="$1"; R="${2:-+0%}"; rm -rf "$D/voix-fr"; mkdir -p "$D/voix-fr"; n=0
while IFS='|' read -r id txt; do
  [[ "$id" =~ ^[0-9]{2}-[0-9]{2}$ ]] || continue
  "$TTS" --voice "$V" --rate="$R" --text "$txt" --write-media "$D/voix-fr/$id.mp3" </dev/null; n=$((n+1)); echo "  $id"
done < "$HERE/commentaire-fr.txt"
echo "$V | vitesse $R" > "$D/voix-fr/voix.txt"
rm -f "$D/voix-fr.zip"; (cd "$D" && python3 -m zipfile -c voix-fr.zip voix-fr)
echo; echo "$n fichiers créés. Téléchargez avec WinSCP : $D/voix-fr.zip, puis envoyez-le à Claude."
