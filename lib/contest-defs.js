'use strict';
// Bibliothèque des contests intégrés. Chaque fiche : échange envoyé / reçu, points, multiplicateurs, doublons, résumé du règlement et lien officiel.
// Les dates et règles changent : le lien officiel fait foi (les fiches sont des résumés).
// Clés de condition (when) : me_dxcc, him_dxcc, me_cont, him_cont, same_dxcc, same_cont, band, mode (CW/PH/RY/DG), same_field, him_field ; listes « @EU27 », « @RUBY », « @WVE ».
const HF6 = ['160m', '80m', '40m', '20m', '15m', '10m'], HF5 = ['80m', '40m', '20m', '15m', '10m'], LOW = ['160m', '80m', '40m'];
const ON = ['ON'], ONX = { him_dxcc: ON };

const cqww = (mode, cab, period) => ({
  id: cab, cat: 'dx', name: `CQ World Wide DX Contest ${mode}`, cab, sponsor: 'CQ Magazine', url: 'https://www.cqww.com/rules/', period, modes: [mode], bands: HF6,
  sent: ['rst', 'zone'], rcvd: ['rst', 'zone'], zone: 'cq', dupe: 'band',
  points: [{ when: { same_dxcc: true }, p: 0 }, { when: { same_cont: false }, p: 3 }, { when: { me_cont: ['NA'], him_cont: ['NA'] }, p: 2 }, { p: 1 }],
  mults: [{ name: 'Zone', key: 'f:zone', per: 'band' }, { name: 'Pays', key: 'wae', per: 'band' }],
  summary: 'Échange : RS(T) + zone CQ (ON = 14). Points : autre continent 3, même continent 1 (Amérique du Nord entre eux 2), même pays 0. Multis : zones CQ et pays DXCC/WAE par bande. Score = points × (zones + pays).',
});
const wpx = (mode, cab, period) => ({
  id: cab, cat: 'dx', name: `CQ WPX Contest ${mode}`, cab, sponsor: 'CQ Magazine', url: 'https://cqwpx.com/rules/', period, modes: [mode], bands: HF6,
  sent: ['rst', 'nr'], rcvd: ['rst', 'nr'], dupe: 'band',
  points: [{ when: { same_dxcc: true }, p: 1 }, { when: { same_cont: false, band: LOW }, p: 6 }, { when: { same_cont: false }, p: 3 }, { when: { me_cont: ['NA'], him_cont: ['NA'], band: LOW }, p: 4 }, { when: { me_cont: ['NA'], him_cont: ['NA'] }, p: 2 }, { when: { band: LOW }, p: 2 }, { p: 1 }],
  mults: [{ name: 'Préfixe', key: 'wpx', per: 'once' }],
  summary: 'Échange : RS(T) + n° de série. Points : autre continent 3 (6 sur 160/80/40 m), même continent 1 (2 sur 160/80/40 m ; Amérique du Nord 2/4), même pays 1. Multi : chaque préfixe WPX une seule fois. Score = points × préfixes.',
});
const arrldx = (mode, cab, period) => ({
  id: cab, cat: 'dx', name: `ARRL International DX Contest ${mode}`, cab, sponsor: 'ARRL', url: 'https://www.arrl.org/arrl-dx', period, modes: [mode], bands: HF6,
  sent: [{ when: { me_dxcc: ['@WVE'] }, f: ['rst', 'state'] }, { f: ['rst', 'pwr'] }], rcvd: [{ when: { him_dxcc: ['@WVE'] }, f: ['rst', 'state'] }, { f: ['rst', 'pwr'] }], dupe: 'band',
  valid: [{ me_dxcc: ['@WVE'], not_him_dxcc: ['@WVE'] }, { not_me_dxcc: ['@WVE'], him_dxcc: ['@WVE'] }],
  points: [{ p: 3 }],
  mults: [{ name: 'État/Prov.', key: 'f:state', per: 'band', when: { him_dxcc: ['@WVE'] } }, { name: 'Pays', key: 'dxcc', per: 'band', when: { me_dxcc: ['@WVE'] } }],
  summary: 'Les stations DX ne contactent que les USA (48 États) et le Canada. Échange : RS(T) + puissance (ex. 100) ; W/VE envoient leur État ou province. 3 points par QSO. Multis : États + provinces par bande. Score = points × multis.',
});
const ubadx = (mode, cab, period) => ({
  id: cab, cat: 'on', name: `UBA DX Contest ${mode}`, cab, sponsor: 'UBA', url: 'https://www.uba.be/en/hf/contest-rules/uba-dx-contest', period, modes: [mode], bands: HF5,
  sent: [{ when: { me_dxcc: ON }, f: ['rst', 'nr', 'sect'] }, { f: ['rst', 'nr'] }], rcvd: [{ when: ONX, f: ['rst', 'nr', 'sect'] }, { f: ['rst', 'nr'] }], dupe: 'band',
  points: [{ when: { him_dxcc: ['@RUBY'] }, p: 0 }, { when: { me_dxcc: ON, him_dxcc: ON }, p: 1 }, { when: { me_dxcc: ON, him_dxcc: ['@EU27'] }, p: 2 }, { when: { me_dxcc: ON }, p: 3 }, { when: ONX, p: 10 }, { when: { him_dxcc: ['@EU27'] }, p: 3 }, { p: 1 }],
  mults: [
    { name: 'Section UBA', key: 'f:sect', per: 'band', when: ONX, exclude: ['XXX'] },
    { name: 'Pays', key: 'dxcc', per: 'band', when: { me_dxcc: ON, not_him_dxcc: ['@RUBY'] } },
    { name: 'Préfixe ON', key: 'wpx', per: 'band', when: { not_me_dxcc: ON, him_dxcc: ON } },
    { name: 'Pays UE', key: 'dxcc', per: 'band', when: { not_me_dxcc: ON, him_dxcc: ['@EU27'] } },
  ],
  summary: 'Échange : ON = RS(T) + n° + section UBA (XXX si non membre) ; autres = RS(T) + n°. Points depuis la Belgique : ON 1, pays UE 2, autres 3. Depuis l’étranger : ON 10, pays UE 3, autres 1 ; Russie et Bélarus 0. Multis par bande : ON = pays DXCC + sections UBA ; étranger = sections UBA + préfixes belges + pays UE. Bonus étranger calculé par l’UBA après contrôle.',
});
const oncontest = (part, cab, period, modes, bands) => ({
  id: cab, cat: 'on', name: `ON Contest ${part}`, cab: 'ON-CONTEST', sponsor: 'UBA (section MCL)', url: 'https://www.uba.be/en/hf/contest-rules/on-contest', period, modes, bands,
  sent: [{ when: { me_dxcc: ON }, f: ['rst', 'nr', 'sect'] }, { f: ['rst', 'nr'] }], rcvd: [{ when: ONX, f: ['rst', 'nr', 'sect'] }, { f: ['rst', 'nr'] }], dupe: modes.length > 1 ? 'bandmode' : 'band',
  points: [{ p: 3 }],
  mults: [
    { name: 'Section UBA', key: 'f:sect', per: 'band', when: { me_dxcc: ON, him_dxcc: ON }, exclude: ['XXX'] },
    { name: 'Pays', key: 'dxcc', per: 'bandmode', when: { me_dxcc: ON, not_him_dxcc: ON } },
    { name: 'Section UBA', key: 'f:sect', per: 'bandmode', when: { not_me_dxcc: ON, him_dxcc: ON }, exclude: ['XXX'] },
  ],
  summary: 'Échange : ON = RS(T) + n° + section UBA (XXX si non membre ; ON4UB, ON4UBA, ON4DIG, ON4YLC : UBA) ; étranger = RS(T) + n°. 3 points par QSO. Multis : ON = sections UBA par bande + pays DXCC (hors ON) par bande et mode ; étranger = sections UBA par bande et mode. XXX ne compte pas.',
});
const spring = (part, cab, period, modes, bands) => ({
  id: cab, cat: 'on', name: `UBA Spring Contest ${part}`, cab: 'UBA-SPRING', sponsor: 'UBA (section DST)', url: 'https://www.uba.be/en/hf/contest-rules/spring-contest-dst', period, modes, bands,
  sent: [{ when: { me_dxcc: ON }, f: ['rst', 'nr', 'sect'] }, { f: ['rst', 'nr'] }], rcvd: [{ when: ONX, f: ['rst', 'nr', 'sect'] }, { f: ['rst', 'nr'] }], dupe: modes.length > 1 ? 'bandmode' : 'band',
  valid: [{ me_dxcc: ON }, ONX], points: [{ p: 3 }],
  mults: [{ name: 'Section UBA', key: 'f:sect', per: 'band', when: ONX }],
  summary: 'Échange : ON = RS(T) + n° + section UBA (XXX si non membre) ; étranger = RS(T) + n° (seuls les QSO avec ON comptent). 3 points par QSO. Multis : sections UBA, XXX compris. Score = points × multis.',
});
const iaruvhf = (id, name, period, bands, modes) => ({
  id, cat: 'vhf', name, cab: id, sponsor: 'IARU Région 1 (UBA pour ON)', url: 'https://www.iaru-r1.org/', period, modes, bands,
  sent: ['rst', 'nr', 'loc'], rcvd: ['rst', 'nr', 'loc'], dupe: 'band', edi: true,
  points: [{ p: 'km' }], score: 'sum', mults: [],
  summary: 'Échange : RS(T) + n° de série + locator à 6 caractères. Points : 1 par km (distance tronquée + 1). Un seul QSO par station et par bande. Score = total des km. Log au format EDI (REG1TEST).',
});

module.exports = [
  // ---------- grands contests DX HF
  cqww('SSB', 'CQ-WW-SSB', 'Dernier week-end complet d’octobre, sam. 00:00 – dim. 23:59 UTC'),
  cqww('CW', 'CQ-WW-CW', 'Dernier week-end complet de novembre, sam. 00:00 – dim. 23:59 UTC'),
  {
    id: 'CQ-WW-RTTY', cat: 'dig', name: 'CQ World Wide DX Contest RTTY', cab: 'CQ-WW-RTTY', sponsor: 'CQ Magazine', url: 'https://www.cqwwrtty.com/', period: 'Dernier week-end complet de septembre, sam. 00:00 – dim. 23:59 UTC', modes: ['RTTY'], bands: ['80m', '40m', '20m', '15m', '10m'],
    sent: ['rst', 'zone'], rcvd: [{ when: { him_dxcc: ['@WVE'] }, f: ['rst', 'zone', 'state'] }, { f: ['rst', 'zone'] }], zone: 'cq', dupe: 'band',
    points: [{ when: { same_dxcc: true }, p: 1 }, { when: { same_cont: true }, p: 2 }, { p: 3 }],
    mults: [{ name: 'Zone', key: 'f:zone', per: 'band' }, { name: 'Pays', key: 'wae', per: 'band' }, { name: 'État/Prov.', key: 'f:state', per: 'band', when: { him_dxcc: ['@WVE'] } }],
    summary: 'Échange : RST + zone CQ (USA/Canada : + État/province). Points : même pays 1, même continent 2, autre continent 3. Multis par bande : zones, pays DXCC/WAE, États US et provinces VE.',
  },
  wpx('SSB', 'CQ-WPX-SSB', 'Dernier week-end complet de mars, sam. 00:00 – dim. 23:59 UTC'),
  wpx('CW', 'CQ-WPX-CW', 'Dernier week-end complet de mai, sam. 00:00 – dim. 23:59 UTC'),
  ...['CW', 'SSB'].map((m) => ({
    id: `CQ-160-${m}`, cat: 'dx', name: `CQ WW 160-Meter Contest ${m}`, cab: `CQ-160-${m}`, sponsor: 'CQ Magazine', url: 'https://www.cq160.com/', period: m === 'CW' ? 'Dernier week-end complet de janvier, ven. 22:00 – dim. 22:00 UTC' : 'Dernier week-end complet de février, ven. 22:00 – dim. 22:00 UTC', modes: [m], bands: ['160m'],
    sent: [{ when: { me_dxcc: ['@WVE'] }, f: ['rst', 'state'] }, { f: ['rst', 'zone'] }], rcvd: [{ when: { him_dxcc: ['@WVE'] }, f: ['rst', 'state'] }, { f: ['rst', 'zone'] }], zone: 'cq', dupe: 'band',
    points: [{ when: { same_dxcc: true }, p: 2 }, { when: { same_cont: true }, p: 5 }, { p: 10 }],
    mults: [{ name: 'État/Prov.', key: 'f:state', per: 'once', when: { him_dxcc: ['@WVE'] } }, { name: 'Pays', key: 'wae', per: 'once', when: { not_him_dxcc: ['@WVE'] } }],
    summary: 'Échange : RS(T) + zone CQ (USA/Canada : État ou province). Points : même pays 2, même continent 5, autre continent 10. Multis : États US, provinces VE et pays DXCC/WAE (une fois). Score = points × multis.',
  })),
  arrldx('CW', 'ARRL-DX-CW', '3ᵉ week-end complet de février, sam. 00:00 – dim. 23:59 UTC'),
  arrldx('SSB', 'ARRL-DX-SSB', '1ᵉʳ week-end complet de mars, sam. 00:00 – dim. 23:59 UTC'),
  {
    id: 'ARRL-10', cat: 'dx', name: 'ARRL 10-Meter Contest', cab: 'ARRL-10', sponsor: 'ARRL', url: 'https://www.arrl.org/files/file/Contest%20Rules%20PDFs/2026/10%20Meter%20Rules%20v%202_0%20-%202026.pdf', period: '2ᵉ week-end complet de décembre, sam. 00:00 – dim. 23:59 UTC', modes: ['CW', 'SSB'], bands: ['10m'],
    sent: [{ when: { me_dxcc: ['@WVEXE'] }, f: ['rst', 'state'] }, { f: ['rst', 'nr'] }], rcvd: [{ when: { him_dxcc: ['@WVEXE'] }, f: ['rst', 'state'] }, { f: ['rst', 'nr'] }], dupe: 'bandmode',
    points: [{ when: { mode: ['CW'] }, p: 4 }, { p: 2 }],
    mults: [{ name: 'État/Prov.', key: 'f:state', per: 'mode', when: { him_dxcc: ['@WVEXE'] } }, { name: 'Pays', key: 'dxcc', per: 'mode', when: { not_him_dxcc: ['@WVEXE'] } }],
    summary: 'Échange : RS(T) + n° de série (USA, Canada, Mexique : État/province). Points : phonie 2, CW 4. Multis une fois en phonie et une fois en CW : États US, provinces VE, États mexicains, pays DXCC.',
  },
  {
    id: 'IARU-HF', cat: 'dx', name: 'IARU HF World Championship', cab: 'IARU-HF', sponsor: 'IARU / ARRL', url: 'https://contests.arrl.org/ContestRules/IARU-HF-Rules.pdf', period: '2ᵉ week-end complet de juillet, sam. 12:00 – dim. 12:00 UTC', modes: ['CW', 'SSB'], bands: HF6,
    sent: ['rst', 'zone'], rcvd: ['rst', 'zone'], zone: 'itu', dupe: 'bandmode',
    points: [{ when: { him_field: { zone: '[A-Z]' } }, p: 1 }, { when: { same_field: 'zone' }, p: 1 }, { when: { same_cont: true }, p: 3 }, { p: 5 }],
    mults: [{ name: 'Zone ITU / HQ', key: 'f:zone', per: 'band' }],
    summary: 'Échange : RS(T) + zone ITU (ON = 27) ; stations siège IARU : abréviation de l’association (ex. UBA). Points : même zone ou siège 1, même continent 3, autre continent 5. Multis : zones ITU + sièges IARU par bande.',
  },
  ...[['CW', 'WAEDC-CW', '2ᵉ week-end complet d’août'], ['SSB', 'WAEDC-SSB', '2ᵉ week-end complet de septembre']].map(([m, cab, w]) => ({
    id: cab, cat: 'dx', name: `WAE DX Contest ${m}`, cab: m === 'CW' ? 'DARC-WAEDC-CW' : 'DARC-WAEDC-SSB', sponsor: 'DARC', url: 'https://www.darc.de/der-club/referate/conteste/wae-dx-contest/en/wae-rules/', period: `${w}, sam. 00:00 – dim. 23:59 UTC`, modes: [m], bands: HF5,
    sent: ['rst', 'nr'], rcvd: ['rst', 'nr'], dupe: 'band',
    valid: [{ me_cont: ['EU'], not_him_cont: ['EU'] }, { not_me_cont: ['EU'], him_cont: ['EU'] }], points: [{ p: 1 }],
    mults: [{ name: 'Pays', key: 'wae', per: 'band', weight: { '80m': 4, '40m': 3, '20m': 2, '15m': 2, '10m': 2 } }],
    summary: 'L’Europe contacte le reste du monde. Échange : RS(T) + n°. 1 point par QSO (+ 1 par QTC, non géré ici). Multis : pays par bande, pondérés ×4 sur 80 m, ×3 sur 40 m, ×2 sur 20/15/10 m. Pour l’Europe, les districts W, VE, VK, ZL, ZS, JA, PY et UA9 comptent séparément (non géré ici).',
  })),
  {
    id: 'RSGB-IOTA', cat: 'dx', name: 'RSGB IOTA Contest', cab: 'RSGB-IOTA', sponsor: 'RSGB', url: 'https://www.rsgbcc.org/', period: 'Dernier week-end complet de juillet, sam. 12:00 – dim. 12:00 UTC', modes: ['CW', 'SSB'], bands: HF5,
    sent: ['rst', 'nr', 'iota'], rcvd: ['rst', 'nr', 'iota'], dupe: 'bandmode',
    points: [{ when: { same_field: 'iota' }, p: 3 }, { when: { him_field: { iota: '^[A-Z]{2}-?\\d{3}$' } }, p: 15 }, { p: 3 }],
    mults: [{ name: 'IOTA', key: 'f:iota', per: 'bandmode' }],
    summary: 'Échange : RS(T) + n° + référence IOTA si vous êtes sur une île. Points : station sur une île 15, autres 3 (même référence IOTA que vous : 3). Multis : références IOTA par bande et par mode.',
  },
  {
    id: 'EUHFC', cat: 'eu', name: 'European HF Championship', cab: 'EUHFC', sponsor: 'ZRS (S5)', url: 'https://euhf.s5cc.eu/rules/euhfc_rules_latest.pdf', period: '1ᵉʳ samedi d’août, 12:00 – 23:59 UTC', modes: ['CW', 'SSB'], bands: HF6,
    sent: ['rst', 'year'], rcvd: ['rst', 'year'], dupe: 'bandmode',
    points: [{ p: 1 }], mults: [{ name: 'Année', key: 'f:year', per: 'band' }],
    summary: 'Échange : RS(T) + les deux derniers chiffres de l’année de la première licence de l’opérateur. 1 point par QSO. Multis : chaque année différente, par bande (tous modes). Score = points × multis.',
  },
  // ---------- Belgique (UBA)
  ubadx('SSB', 'UBA-DX-SSB', 'Dernier week-end complet de janvier, sam. 13:00 – dim. 13:00 UTC'),
  ubadx('CW', 'UBA-DX-CW', 'Dernier week-end complet de février, sam. 13:00 – dim. 13:00 UTC'),
  oncontest('80/40 m SSB', 'ON-CONTEST-SSB', 'Début octobre, dimanche 06:00 – 10:00 UTC (2026 : 4 octobre)', ['SSB'], ['80m', '40m']),
  oncontest('80/40 m CW', 'ON-CONTEST-CW', 'Octobre, dimanche 06:00 – 10:00 UTC (2026 : 11 octobre)', ['CW'], ['80m', '40m']),
  oncontest('2 m', 'ON-CONTEST-2M', 'Octobre, dimanche 07:00 – 10:00 UTC (2026 : 18 octobre)', ['SSB', 'CW', 'FM'], ['2m']),
  oncontest('6 m', 'ON-CONTEST-6M', 'Fin septembre, dimanche 07:00 – 10:00 UTC (2026 : 27 septembre)', ['SSB', 'CW'], ['6m']),
  spring('80 m CW', 'UBA-SPRING-CW', 'Mars, dimanche 07:00 – 11:00 UTC', ['CW'], ['80m']),
  spring('80 m SSB', 'UBA-SPRING-SSB', 'Mars, dimanche 07:00 – 11:00 UTC', ['SSB'], ['80m']),
  spring('2 m', 'UBA-SPRING-2M', 'Mars, dimanche 07:00 – 11:00 UTC', ['SSB', 'CW', 'FM'], ['2m']),
  spring('6 m', 'UBA-SPRING-6M', 'Mars, dimanche 06:00 – 10:00 UTC', ['SSB', 'CW'], ['6m']),
  // ---------- contests nationaux européens
  {
    id: 'WAG', cat: 'eu', name: 'Worked All Germany (WAG)', cab: 'WAG', sponsor: 'DARC', url: 'https://www.darc.de/der-club/referate/conteste/wag-contest/en/rules/', period: '3ᵉ week-end complet d’octobre, sam. 15:00 – dim. 14:59 UTC', modes: ['CW', 'SSB'], bands: HF5,
    sent: [{ when: { me_dxcc: ['DL'] }, f: ['rst', 'dok'] }, { f: ['rst', 'nr'] }], rcvd: [{ when: { him_dxcc: ['DL'] }, f: ['rst', 'dok'] }, { f: ['rst', 'nr'] }], dupe: 'bandmode',
    valid: [{ me_dxcc: ['DL'] }, { him_dxcc: ['DL'] }],
    points: [{ when: { not_me_dxcc: ['DL'] }, p: 3 }, { when: { him_dxcc: ['DL'] }, p: 1 }, { when: { him_cont: ['EU'] }, p: 3 }, { p: 5 }],
    mults: [{ name: 'District DL', key: 'f1:dok', per: 'bandmode', when: { not_me_dxcc: ['DL'], him_dxcc: ['DL'] }, exclude: ['NM'] }, { name: 'Pays', key: 'dxcc', per: 'bandmode', when: { me_dxcc: ['DL'] } }],
    summary: 'Les stations hors DL ne contactent que l’Allemagne. Échange : DL = RS(T) + DOK (NM si non membre) ; autres = RS(T) + n°. Points : 3 par QSO (DL : DL 1, Europe 3, DX 5). Multis hors DL : districts allemands (1ʳᵉ lettre du DOK) par bande, une fois en CW et une fois en SSB.',
  },
  {
    id: 'DARC-10M', cat: 'eu', name: 'DARC 10m Contest', cab: 'DARC-10', sponsor: 'DARC', url: 'https://www.darc.de/der-club/referate/conteste/darc-10m-contest/rules', period: '2ᵉ dimanche de janvier, 09:00 – 10:59 UTC', modes: ['CW', 'SSB'], bands: ['10m'],
    sent: [{ when: { me_dxcc: ['DL'] }, f: ['rst', 'nr', 'dok'] }, { f: ['rst', 'nr'] }], rcvd: [{ when: { him_dxcc: ['DL'] }, f: ['rst', 'nr', 'dok'] }, { f: ['rst', 'nr'] }], dupe: 'once',
    points: [{ p: 1 }], mults: [{ name: 'Pays', key: 'wae', per: 'mode' }, { name: 'DOK', key: 'f:dok', per: 'mode', when: { him_dxcc: ['DL'] }, exclude: ['NM'] }],
    summary: 'Échange : RS(T) + n° (+ DOK pour DL, NM si aucun). Chaque station une seule fois. 1 point par QSO. Multis : pays DXCC/WAE et DOK, par mode. Score = points × multis.',
  },
  {
    id: 'DARC-XMAS', cat: 'eu', name: 'DARC XMAS Contest', cab: 'XMAS', sponsor: 'DARC', url: 'https://www.darc.de/der-club/referate/conteste/weihnachtswettbewerb/rules', period: '26 décembre, 08:30 – 10:59 UTC', modes: ['CW', 'SSB'], bands: ['80m', '40m'],
    sent: [{ when: { me_dxcc: ['DL'] }, f: ['rst', 'dok'] }, { f: ['rst', 'nr'] }], rcvd: [{ when: { him_dxcc: ['DL'] }, f: ['rst', 'dok'] }, { f: ['rst', 'nr'] }], dupe: 'bandmode',
    points: [{ p: 1 }], mults: [{ name: 'DOK', key: 'f:dok', per: 'bandmode', when: { him_dxcc: ['DL'] }, exclude: ['NM'] }, { name: 'Préfixe', key: 'wpx', per: 'bandmode' }],
    summary: 'Échange : DL = RS(T) + DOK (NM si non membre) ; autres = RS(T) + n°. 1 point par QSO. Multis : DOK et préfixes par bande (classe mixte : par bande et par mode).',
  },
  {
    id: 'HA-DX', cat: 'eu', name: 'HA DX Contest', cab: 'HA-DX', sponsor: 'MRASZ', url: 'https://www.ha-dx.com/', period: '3ᵉ week-end complet de janvier, sam. 12:00 – dim. 12:00 UTC', modes: ['CW', 'SSB'], bands: HF6,
    sent: [{ when: { me_dxcc: ['HA'] }, f: ['rst', 'county'] }, { f: ['rst', 'nr'] }], rcvd: [{ when: { him_dxcc: ['HA'] }, f: ['rst', 'county'] }, { f: ['rst', 'nr'] }], dupe: 'bandmode',
    points: [{ when: { him_dxcc: ['HA'] }, p: 10 }, { when: { same_cont: true }, p: 2 }, { p: 5 }],
    mults: [{ name: 'Pays', key: 'wae', per: 'band', when: { not_him_dxcc: ['HA'] } }, { name: 'Comitat HA', key: 'f:county', per: 'band', when: { him_dxcc: ['HA'] } }],
    summary: 'Échange : HA = RS(T) + comitat (BA, BE, BN, BO, BP, CS, FE, GY, HB, HE, SZ, KO, NG, PE, SO, SA, TO, VA, VE, ZA) ; autres = RS(T) + n°. Points (à vérifier dans le règlement de l’année) : station HA 10, même continent 2, autre continent 5. Multis par bande : pays DXCC/WAE (sauf HA) et comitats.',
  },
  {
    id: 'SPDX', cat: 'eu', name: 'SP DX Contest', cab: 'SPDX', sponsor: 'PZK', url: 'https://www.contestcalendar.com/', period: '1ᵉʳ week-end complet d’avril, sam. 12:00 – dim. 12:00 UTC', modes: ['CW', 'SSB'], bands: HF6,
    sent: [{ when: { me_dxcc: ['SP'] }, f: ['rst', 'prov'] }, { f: ['rst', 'nr'] }], rcvd: [{ when: { him_dxcc: ['SP'] }, f: ['rst', 'prov'] }, { f: ['rst', 'nr'] }], dupe: 'bandmode',
    valid: [{ me_dxcc: ['SP'] }, { him_dxcc: ['SP'] }],
    points: [{ when: { not_me_dxcc: ['SP'] }, p: 3 }, { when: { same_cont: true }, p: 1 }, { p: 3 }],
    mults: [{ name: 'Province SP', key: 'f:prov', per: 'band', when: { not_me_dxcc: ['SP'] } }, { name: 'Pays', key: 'dxcc', per: 'band', when: { me_dxcc: ['SP'] } }],
    summary: 'Les stations hors SP ne contactent que la Pologne. Échange : SP = RS(T) + lettre de la voïvodie ; autres = RS(T) + n°. Points : 3 par QSO avec SP (à vérifier). Multis : voïvodies polonaises (16) par bande.',
  },
  {
    id: 'PACC', cat: 'eu', name: 'PACC Contest', cab: 'PACC', sponsor: 'VERON', url: 'https://www.contestcalendar.com/', period: '2ᵉ week-end complet de février, sam. 12:00 – dim. 12:00 UTC', modes: ['CW', 'SSB'], bands: HF6,
    sent: [{ when: { me_dxcc: ['PA'] }, f: ['rst', 'prov'] }, { f: ['rst', 'nr'] }], rcvd: [{ when: { him_dxcc: ['PA'] }, f: ['rst', 'prov'] }, { f: ['rst', 'nr'] }], dupe: 'bandmode',
    valid: [{ me_dxcc: ['PA'] }, { him_dxcc: ['PA'] }], points: [{ p: 1 }],
    mults: [{ name: 'Province PA', key: 'f:prov', per: 'band', when: { not_me_dxcc: ['PA'] } }, { name: 'Pays', key: 'dxcc', per: 'band', when: { me_dxcc: ['PA'] } }],
    summary: 'Les stations hors PA ne contactent que les Pays-Bas. Échange : PA = RS(T) + province (GR, FR, DR, OV, GD, UT, NH, ZH, ZL, NB, LB, FL) ; autres = RS(T) + n°. 1 point par QSO. Multis : provinces néerlandaises par bande.',
  },
  // ---------- VHF / UHF (IARU Région 1)
  iaruvhf('IARU-R1-50', 'IARU R1 50 MHz Contest', '3ᵉ week-end de juin, sam. 14:00 – dim. 14:00 UTC', ['6m'], ['SSB', 'CW']),
  iaruvhf('IARU-R1-144', 'IARU R1 144 MHz Contest', '1ᵉʳ week-end de septembre, sam. 14:00 – dim. 14:00 UTC', ['2m'], ['SSB', 'CW', 'FM']),
  iaruvhf('IARU-R1-UHF', 'IARU R1 UHF/Microwaves Contest', '1ᵉʳ week-end d’octobre, sam. 14:00 – dim. 14:00 UTC', ['70cm', '23cm', '13cm', '9cm', '6cm', '3cm'], ['SSB', 'CW', 'FM']),
  iaruvhf('MARCONI-CW', 'Marconi Memorial Contest (144 MHz CW)', '1ᵉʳ week-end de novembre, sam. 14:00 – dim. 14:00 UTC', ['2m'], ['CW']),
  // ---------- numériques
  {
    id: 'WW-DIGI', cat: 'dig', name: 'World Wide Digi DX Contest', cab: 'WW-DIGI', sponsor: 'CQ Magazine / WWROF', url: 'https://ww-digi.com/', period: 'Fin août, sam. 12:00 – dim. 23:59 UTC', modes: ['FT8', 'FT4'], bands: HF6,
    sent: ['grid'], rcvd: ['grid'], dupe: 'band',
    points: [{ p: { base: 1, per: 3000 } }],
    mults: [{ name: 'Champ (2 lettres)', key: 'grid2:grid', per: 'band' }],
    summary: 'Échange : locator à 4 caractères (FT8/FT4). Points : 1 + 1 par tranche de 3000 km entre les centres des carrés. Multis : champs de locator (2 premières lettres) par bande. Score = points × champs.',
  },
  {
    id: 'ARRL-RTTY', cat: 'dig', name: 'ARRL RTTY Roundup', cab: 'ARRL-RTTY', sponsor: 'ARRL', url: 'https://arrl.org/files/file/Contest%20Rules%20PDFs/2022/RTTY%20Roundup%20Rules%20-%202_2%20-%202022.pdf', period: '1ᵉʳ week-end complet de janvier, sam. 18:00 – dim. 23:59 UTC', modes: ['RTTY', 'FT8', 'FT4', 'PSK'], bands: ['80m', '40m', '20m', '15m', '10m'],
    sent: [{ when: { me_dxcc: ['@WVE'] }, f: ['rst', 'state'] }, { f: ['rst', 'nr'] }], rcvd: [{ when: { him_dxcc: ['@WVE'] }, f: ['rst', 'state'] }, { f: ['rst', 'nr'] }], dupe: 'band',
    points: [{ p: 1 }],
    mults: [{ name: 'État/Prov.', key: 'f:state', per: 'once', when: { him_dxcc: ['@WVE'] } }, { name: 'Pays', key: 'dxcc', per: 'once', when: { not_him_dxcc: ['@WVE'] } }],
    summary: 'Échange : RST + n° de série (USA/Canada : État ou province). 1 point par QSO, chaque station une fois par bande. Multis une seule fois : États US, provinces VE et pays DXCC (hors W/VE).',
  },
  // ---------- générique
  {
    id: 'GENERIC-NR', cat: 'gen', name: 'Contest générique (RS(T) + n° de série)', cab: 'GENERIC', sponsor: '', url: '', period: '', modes: ['CW', 'SSB', 'RTTY', 'FT8', 'FT4'], bands: ['160m', '80m', '40m', '20m', '15m', '10m', '6m', '2m', '70cm'],
    sent: ['rst', 'nr'], rcvd: ['rst', 'nr'], dupe: 'band', points: [{ p: 1 }], mults: [{ name: 'Pays', key: 'dxcc', per: 'band' }],
    summary: 'Pour un contest absent de la liste : RS(T) + n° de série, 1 point par QSO, multis = pays DXCC par bande. Importez plutôt son fichier .udc de N1MM si l’organisateur en publie un.',
  },
  {
    id: 'GENERIC-KM', cat: 'gen', name: 'Contest VHF générique (locator, points au km)', cab: 'GENERIC-VHF', sponsor: '', url: '', period: '', modes: ['SSB', 'CW', 'FM', 'FT8'], bands: ['6m', '4m', '2m', '70cm', '23cm', '13cm'],
    sent: ['rst', 'nr', 'loc'], rcvd: ['rst', 'nr', 'loc'], dupe: 'band', edi: true, points: [{ p: 'km' }], score: 'sum', mults: [],
    summary: 'Pour les contests VHF/UHF nationaux : RS(T) + n° + locator, 1 point par km, export EDI.',
  },
];
