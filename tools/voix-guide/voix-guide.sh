#!/bin/bash
# SWISSLOG Web — voix naturelle (voix neuronales Microsoft, via edge-tts) pour le guide vidéo
#   bash tools/voix-guide/voix-guide.sh essai [fr|es|en|de|nl|it]   → une phrase d'essai avec plusieurs voix, pour choisir
#   bash tools/voix-guide/voix-guide.sh <voix> [<voix>…]             → tout le commentaire, une langue par voix
#      ex. fr-BE-GerardNeural (commentaire-fr.txt), es-ES-AlvaroNeural (commentaire-es.txt)
#   bash tools/voix-guide/voix-guide.sh tous                         → anglais, allemand, néerlandais et italien d'un coup
#   bash tools/voix-guide/voix-guide.sh nouveautes                   → seulement les passages nouveaux (v3.99), dans les 6 langues
#   Seulement certains passages : SEULEMENT="01-02 12 15" bash tools/voix-guide/voix-guide.sh …  (un n° de scène = tous ses passages)
#   Vitesse : VITESSE=-10% bash tools/voix-guide/voix-guide.sh …
# Résultat : ~/voix-guide/voix-<langue>.zip, ou ~/voix-guide/voix-langues.zip pour plusieurs voix (à envoyer à Claude)
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"; D="$HOME/voix-guide"; mkdir -p "$D"
if [ ! -x "$D/venv/bin/edge-tts" ]; then
  echo "Installation d'edge-tts (une seule fois)…"
  python3 -m venv "$D/venv" 2>/dev/null || { sudo apt-get install -y python3-venv >/dev/null; python3 -m venv "$D/venv"; }
  "$D/venv/bin/pip" install -q --upgrade pip edge-tts
fi
TTS="$D/venv/bin/edge-tts"; R="${VITESSE:-+0%}"
if [ "${1:-essai}" = "essai" ]; then
  LG="${2:-fr}"; mkdir -p "$D/essais"
  case "$LG" in
    es) T="Capítulo 4: registrar un Q S O. Teclee el indicativo: el país, el continente, la distancia y el azimut se rellenan solos."; VV="es-ES-AlvaroNeural es-ES-ElviraNeural es-ES-XimenaNeural es-MX-JorgeNeural es-MX-DaliaNeural";;
    en) T="Chapter 4: logging a Q S O. Type the callsign: country, continent, distance and azimuth fill in by themselves."; VV="en-GB-RyanNeural en-GB-SoniaNeural en-US-GuyNeural en-US-AndrewNeural en-US-AvaNeural";;
    de) T="Kapitel 4: ein Q S O eingeben. Tippen Sie das Rufzeichen ein: Land, Kontinent, Entfernung und Azimut füllen sich von selbst."; VV="de-DE-ConradNeural de-DE-KatjaNeural de-DE-FlorianMultilingualNeural de-AT-JonasNeural de-CH-JanNeural";;
    nl) T="Hoofdstuk 4: een Q S O invoeren. Typ de roepnaam: land, continent, afstand en azimut vullen zich vanzelf in."; VV="nl-BE-ArnaudNeural nl-BE-DenaNeural nl-NL-MaartenNeural nl-NL-FennaNeural nl-NL-ColetteNeural";;
    it) T="Capitolo 4: inserire un Q S O. Digitate il nominativo: paese, continente, distanza e azimut si compilano da soli."; VV="it-IT-DiegoNeural it-IT-ElsaNeural it-IT-IsabellaNeural it-IT-GiuseppeMultilingualNeural";;
    *) T="Chapitre 4 : saisir un Q S O. Tapez l'indicatif : le pays, le continent, la distance et l'azimut se remplissent tout seuls."; VV="fr-BE-CharlineNeural fr-BE-GerardNeural fr-FR-DeniseNeural fr-FR-HenriNeural fr-FR-VivienneMultilingualNeural";;
  esac
  for V in $VV; do "$TTS" --voice "$V" --text "$T" --write-media "$D/essais/$V.mp3" </dev/null && echo "  $D/essais/$V.mp3" || echo "  ($V indisponible)"; done
  echo; echo "Écoutez ces fichiers (WinSCP → dossier voix-guide/essais), puis lancez par exemple :"
  echo "  bash $HERE/voix-guide.sh ${VV%% *}"
  exit 0
fi
# voix par défaut pour « tous » : homme, comme le français (Gérard) et l'espagnol (Alvaro)
[ "$1" = "tous" ] && set -- en-GB-RyanNeural de-DE-ConradNeural nl-BE-ArnaudNeural it-IT-DiegoNeural
# passages nouveaux de la version 3.99 (sommaire, chapitre 11 refait, chapitres 14 à 16, fin), dans les 6 langues des vidéos
if [ "$1" = "nouveautes" ]; then SEULEMENT="${SEULEMENT:-01-02 12 15 16 17 18}"; set -- fr-BE-GerardNeural es-ES-AlvaroNeural en-GB-RyanNeural de-DE-ConradNeural nl-BE-ArnaudNeural it-IT-DiegoNeural; fi
garde() { [ -z "$SEULEMENT" ] && return 0; for s in $SEULEMENT; do [[ "$1" == "$s"* ]] && return 0; done; return 1; }
DIRS=()
for V in "$@"; do
  LG="${V%%-*}"; TXT="$HERE/commentaire-$LG.txt"
  [ -f "$TXT" ] || { echo "Pas de texte pour la langue « $LG » ($TXT)"; exit 1; }
  O="$D/voix-$LG"; rm -rf "$O"; mkdir -p "$O"; n=0; echo "== $V"
  while IFS='|' read -r id txt; do
    [[ "$id" =~ ^[0-9]{2}-[0-9]{2}$ ]] || continue
    garde "$id" || continue
    for essai in 1 2 3; do "$TTS" --voice "$V" --rate="$R" --text "$txt" --write-media "$O/$id.mp3" </dev/null && break || { echo "  $id : nouvel essai…"; sleep 5; }; done
    n=$((n+1)); printf '  %s' "$id"; [ $((n % 10)) -eq 0 ] && echo
  done < "$TXT"
  echo; echo "$V | vitesse $R" > "$O/voix.txt"; echo "  $n fichiers"; DIRS+=("voix-$LG")
done
if [ ${#DIRS[@]} -eq 1 ]; then Z="voix-${DIRS[0]#voix-}.zip"; else Z="voix-langues.zip"; fi
rm -f "$D/$Z"; (cd "$D" && python3 -m zipfile -c "$Z" "${DIRS[@]}")
echo; echo "Terminé. Téléchargez avec WinSCP : $D/$Z, puis envoyez-le à Claude."
