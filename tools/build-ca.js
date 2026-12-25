// Construit public/i18n-ca.js (traduction catalane, clé = texte français) à partir de fichiers « n<TAB>texte »
// numérotés dans l'ordre des clés de i18n.js puis i18n-win.js (liste figée dans le fichier des clés).
// Usage : node tools/build-ca.js <clés.json> <dossier des traductions>
'use strict';
const fs = require('fs'), path = require('path');
const [keysFile, dir] = process.argv.slice(2);
const keys = JSON.parse(fs.readFileSync(keysFile, 'utf8'));
const out = path.join(__dirname, '..', 'public', 'i18n-ca.js');
let old = {}; try { const m = { exports: {} }; new Function('module', 'exports', fs.readFileSync(out, 'utf8'))(m, m.exports); old = m.exports.I18N_CA || {}; } catch (_) {}
const ca = { ...old };
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.txt')).sort())
  for (const l of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) { const m = l.match(/^(\d+)\t(.*)$/); if (!m) continue; const k = keys[+m[1]]; if (k === undefined) throw new Error(`${f} : n° ${m[1]} inconnu`); ca[k] = m[2].replace(/\\n/g, '\n'); }
const body = Object.entries(ca).map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)}`).join(',\n');
fs.writeFileSync(out, `// Traduction catalane (Swisslog 7) : clé = texte français. Un texte absent ici est montré en espagnol.\n'use strict';\nvar I18N_CA = {\n${body}\n};\nif (typeof I18N !== 'undefined') for (const [k, v] of Object.entries(I18N_CA)) if (I18N[k]) I18N[k][6] = v;\nif (typeof module !== 'undefined') module.exports = { I18N_CA };\n`);
console.log(Object.keys(ca).length, 'textes catalans →', out);
