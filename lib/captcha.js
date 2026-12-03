// Captcha de la page d'inscription : image PNG faite sur le serveur (aucun service extérieur), 5 caractères à recopier.
// Les caractères sont dessinés pixel par pixel (police 5×7), tournés et déformés, avec du bruit : ils ne figurent pas en texte dans l'image.
'use strict';
const crypto = require('crypto');
const zlib = require('zlib');

const FONT = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'], B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'], D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'], F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01111'], H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  J: ['00111', '00010', '00010', '00010', '00010', '10010', '01100'], K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'], M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'], P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'], R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'], T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'], V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '10101', '01010'], X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'], Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  2: ['01110', '10001', '00001', '00010', '00100', '01000', '11111'], 3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'], 5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  6: ['00110', '01000', '10000', '11110', '10001', '10001', '01110'], 7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'], 9: ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
};
const CH = Object.keys(FONT).join('');
const R = (a, b) => a + (crypto.randomInt(0, 1e6) / 1e6) * (b - a);

// PNG (RGB, sans dépendance)
const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = (b) => { let c = -1; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([l, td, c]); };
function png(W, H, px) {
  const raw = Buffer.alloc((W * 3 + 1) * H); for (let y = 0; y < H; y++) { raw[y * (W * 3 + 1)] = 0; px.copy(raw, y * (W * 3 + 1) + 1, y * W * 3, (y + 1) * W * 3); }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(W, 0); ih.writeUInt32BE(H, 4); ih[8] = 8; ih[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

function draw(txt) {
  const W = 200, H = 64, px = Buffer.alloc(W * H * 3);
  for (let i = 0; i < W * H; i++) { px[i * 3] = 244; px[i * 3 + 1] = 249; px[i * 3 + 2] = 255; }
  const put = (x, y, c) => { x = Math.round(x); y = Math.round(y); if (x < 0 || y < 0 || x >= W || y >= H) return; const i = (y * W + x) * 3; px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; };
  const col = () => [crypto.randomInt(0, 90), crypto.randomInt(0, 90), crypto.randomInt(90, 200)];
  for (let i = 0; i < 260; i++) put(R(0, W), R(0, H), [crypto.randomInt(90, 200), crypto.randomInt(90, 200), crypto.randomInt(150, 230)]);
  [...txt].forEach((ch, k) => {
    const g = FONT[ch], s = R(4.2, 5.4), a = R(-0.45, 0.45), cx = 22 + k * 37 + R(-3, 3), cy = 32 + R(-5, 5), c = col(), cos = Math.cos(a), sin = Math.sin(a), wav = R(0, 6.28);
    // chaque « pixel » de la police devient un petit carré tourné ; léger tremblement sinusoïdal
    for (let r = 0; r < 7; r++) for (let q = 0; q < 5; q++) if (g[r][q] === '1')
      for (let dy = 0; dy < s; dy += 0.5) for (let dx = 0; dx < s; dx += 0.5) {
        const lx = (q - 2.5) * s + dx, ly = (r - 3.5) * s + dy;
        put(cx + lx * cos - ly * sin + Math.sin(ly / 6 + wav) * 1.5, cy + lx * sin + ly * cos, c);
      }
  });
  for (let n = 0; n < 4; n++) { // lignes de bruit
    let x = R(0, 20), y = R(5, H - 5); const x2 = R(W - 20, W), y2 = R(5, H - 5), c = col(), steps = 400;
    for (let i = 0; i <= steps; i++) { const t = i / steps; put(x + (x2 - x) * t, y + (y2 - y) * t + Math.sin(t * 9 + n) * 6, c); put(x + (x2 - x) * t, y + (y2 - y) * t + Math.sin(t * 9 + n) * 6 + 1, c); }
  }
  return png(W, H, px);
}

class Captcha {
  constructor() { this.m = new Map(); }
  make() {
    for (const [k, v] of this.m) if (v.exp < Date.now()) this.m.delete(k);
    if (this.m.size > 5000) this.m.clear();
    const txt = Array.from({ length: 5 }, () => CH[crypto.randomInt(0, CH.length)]).join(''), id = crypto.randomBytes(16).toString('hex');
    this.m.set(id, { txt, exp: Date.now() + 10 * 60e3 });
    return { id, img: 'data:image/png;base64,' + draw(txt).toString('base64') };
  }
  // une seule vérification par image (réussie ou non)
  check(id, ans) {
    const v = this.m.get(String(id || '')); this.m.delete(String(id || ''));
    return !!v && v.exp > Date.now() && String(ans || '').trim().toUpperCase().replace(/\s/g, '') === v.txt;
  }
}
module.exports = { Captcha };
