// Fichiers ZIP minimaux (un seul fichier dedans), lisibles par l'Explorateur Windows, 7-Zip et unzip sous Linux.
// Écriture en flux (avec descripteur de données) pour ne pas tout charger en mémoire ; ZIP64 non géré (limite 4 Go).
'use strict';
const fs = require('node:fs');
const zlib = require('node:zlib');

function dosDateTime(d = new Date()) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

// Compresse le fichier srcPath dans le ZIP dstPath sous le nom entryName. onProgress(octetsLus, total)
function zipFile(srcPath, dstPath, entryName, onProgress) {
  return new Promise((resolve, reject) => {
    const total = fs.statSync(srcPath).size;
    if (total >= 0xffffffff) return reject(new Error('Fichier trop gros pour un ZIP simple (4 Go)'));
    const name = Buffer.from(entryName, 'utf8');
    const { time, date } = dosDateTime();
    const out = fs.createWriteStream(dstPath);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0808, 6); // bit 3 : descripteur ; bit 11 : nom UTF-8
    lh.writeUInt16LE(8, 8); lh.writeUInt16LE(time, 10); lh.writeUInt16LE(date, 12);
    lh.writeUInt16LE(name.length, 26);
    out.write(lh); out.write(name);
    let crc = 0, read = 0, csize = 0;
    const rd = fs.createReadStream(srcPath, { highWaterMark: 1 << 20 });
    const def = zlib.createDeflateRaw({ level: 6 });
    rd.on('data', (c) => { crc = zlib.crc32(c, crc); read += c.length; if (onProgress) onProgress(read, total); });
    def.on('data', (c) => { csize += c.length; if (!out.write(c)) { def.pause(); out.once('drain', () => def.resume()); } });
    def.on('end', () => {
      const dd = Buffer.alloc(16);
      dd.writeUInt32LE(0x08074b50, 0); dd.writeUInt32LE(crc >>> 0, 4); dd.writeUInt32LE(csize, 8); dd.writeUInt32LE(total, 12);
      out.write(dd);
      const cdOff = 30 + name.length + csize + 16;
      const cd = Buffer.alloc(46);
      cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(0x031e, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(0x0808, 8); cd.writeUInt16LE(8, 10);
      cd.writeUInt16LE(time, 12); cd.writeUInt16LE(date, 14); cd.writeUInt32LE(crc >>> 0, 16); cd.writeUInt32LE(csize, 20); cd.writeUInt32LE(total, 24);
      cd.writeUInt16LE(name.length, 28); cd.writeUInt32LE((0o100644 << 16) >>> 0, 38); cd.writeUInt32LE(0, 42);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10);
      eocd.writeUInt32LE(46 + name.length, 12); eocd.writeUInt32LE(cdOff, 16);
      out.write(cd); out.write(name); out.end(eocd);
    });
    out.on('finish', () => resolve({ size: fs.statSync(dstPath).size, crc: crc >>> 0 }));
    for (const s of [rd, def, out]) s.on('error', reject);
    rd.pipe(def);
  });
}

// Extrait le premier fichier .db (ou le premier fichier) d'un ZIP en mémoire ; vérifie le CRC.
function unzipFirst(buf, prefer = /\.(db|sqlite|sqlite3)$/i) {
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('ZIP illisible (fin de répertoire absente)');
  const n = buf.readUInt16LE(e + 10);
  let off = buf.readUInt32LE(e + 16);
  const entries = [];
  for (let i = 0; i < n; i++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) throw new Error('ZIP illisible (répertoire central)');
    const method = buf.readUInt16LE(off + 10), crc = buf.readUInt32LE(off + 16), csize = buf.readUInt32LE(off + 20), usize = buf.readUInt32LE(off + 24);
    const nl = buf.readUInt16LE(off + 28), xl = buf.readUInt16LE(off + 30), cl = buf.readUInt16LE(off + 32), lho = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nl);
    entries.push({ name, method, crc, csize, usize, lho });
    off += 46 + nl + xl + cl;
  }
  const ent = entries.find((x) => prefer.test(x.name) && !x.name.endsWith('/')) || entries.find((x) => !x.name.endsWith('/'));
  if (!ent) throw new Error('ZIP vide');
  if (buf.readUInt32LE(ent.lho) !== 0x04034b50) throw new Error('ZIP illisible (en-tête local)');
  const start = ent.lho + 30 + buf.readUInt16LE(ent.lho + 26) + buf.readUInt16LE(ent.lho + 28);
  const data = buf.subarray(start, start + ent.csize);
  let out;
  if (ent.method === 0) out = Buffer.from(data);
  else if (ent.method === 8) out = zlib.inflateRawSync(data);
  else throw new Error('Méthode de compression ZIP non gérée (' + ent.method + ')');
  if ((zlib.crc32(out) >>> 0) !== ent.crc) throw new Error('ZIP abîmé (CRC différent)');
  return { name: ent.name, data: out };
}


// ZIP en mémoire de plusieurs petits fichiers [{ name, data }] (paquet du programme de synchronisation pour le PC)
function zipBuffers(files) {
  const { time, date } = dosDateTime(); const parts = [], cds = []; let off = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8'), data = Buffer.isBuffer(f.data) ? f.data : Buffer.from(String(f.data), 'utf8');
    const crc = zlib.crc32(data) >>> 0, comp = zlib.deflateRawSync(data, { level: 9 });
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(time, 10); lh.writeUInt16LE(date, 12); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(name.length, 26);
    const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(0x031e, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(0x0800, 8); cd.writeUInt16LE(8, 10);
    cd.writeUInt16LE(time, 12); cd.writeUInt16LE(date, 14); cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(comp.length, 20); cd.writeUInt32LE(data.length, 24); cd.writeUInt16LE(name.length, 28);
    cd.writeUInt32LE((0o100644 << 16) >>> 0, 38); cd.writeUInt32LE(off, 42);
    parts.push(lh, name, comp); cds.push(cd, name); off += 30 + name.length + comp.length;
  }
  const cdBuf = Buffer.concat(cds), eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(files.length, 8); eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12); eocd.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cdBuf, eocd]);
}
// Extrait tous les fichiers d'un ZIP en mémoire (CRC vérifié) ; max : taille totale décompressée permise
function unzipAll(buf, max = 50e6) {
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('ZIP illisible (fin de répertoire absente)');
  const n = buf.readUInt16LE(e + 10); let off = buf.readUInt32LE(e + 16), tot = 0; const out = [];
  for (let i = 0; i < n; i++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) throw new Error('ZIP illisible (répertoire central)');
    const method = buf.readUInt16LE(off + 10), crc = buf.readUInt32LE(off + 16), csize = buf.readUInt32LE(off + 20), usize = buf.readUInt32LE(off + 24);
    const nl = buf.readUInt16LE(off + 28), xl = buf.readUInt16LE(off + 30), cl = buf.readUInt16LE(off + 32), lho = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nl); off += 46 + nl + xl + cl;
    if (name.endsWith('/')) continue; tot += usize; if (tot > max) throw new Error('ZIP trop gros');
    if (buf.readUInt32LE(lho) !== 0x04034b50) throw new Error('ZIP illisible (en-tête local)');
    const start = lho + 30 + buf.readUInt16LE(lho + 26) + buf.readUInt16LE(lho + 28), data = buf.subarray(start, start + csize);
    const d = method === 0 ? Buffer.from(data) : method === 8 ? zlib.inflateRawSync(data) : null; if (!d) throw new Error('Méthode de compression ZIP non gérée (' + method + ')');
    if ((zlib.crc32(d) >>> 0) !== crc) throw new Error('ZIP abîmé (CRC différent) : ' + name);
    out.push({ name: name.replace(/\\/g, '/'), data: d });
  }
  return out;
}
module.exports = { zipBuffers, zipFile, unzipFirst, unzipAll };
