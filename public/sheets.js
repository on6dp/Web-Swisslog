// Lecture des classeurs Excel dans le navigateur, sans bibliothèque externe :
//   .xlsx (Excel 2007+, ZIP + XML)  et  .xls (Excel 97-2003, BIFF8 dans un fichier OLE)
// readWorkbook(ArrayBuffer) -> Promise<[{ name, rows: [[texte, ...], ...] }]>
'use strict';
const Sheets = (() => {
  const numText = (n) => (Number.isInteger(n) ? String(n) : String(+n.toPrecision(15)));

  // ---------------------------------------------------------------- XLSX
  async function unzip(buf) {
    const dv = new DataView(buf), u8 = new Uint8Array(buf);
    let e = -1;
    for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 70000); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
    if (e < 0) throw new Error('fichier .xlsx illisible (archive ZIP incomplète)');
    const n = dv.getUint16(e + 10, true); let o = dv.getUint32(e + 16, true);
    const files = new Map(), dec = new TextDecoder();
    for (let k = 0; k < n; k++) {
      const method = dv.getUint16(o + 10, true), csize = dv.getUint32(o + 20, true);
      const nl = dv.getUint16(o + 28, true), xl = dv.getUint16(o + 30, true), cl = dv.getUint16(o + 32, true), lho = dv.getUint32(o + 42, true);
      const name = dec.decode(u8.subarray(o + 46, o + 46 + nl));
      files.set(name, { method, csize, lho });
      o += 46 + nl + xl + cl;
    }
    const read = async (name) => {
      const f = files.get(name); if (!f) return null;
      const start = f.lho + 30 + dv.getUint16(f.lho + 26, true) + dv.getUint16(f.lho + 28, true);
      const data = u8.subarray(start, start + f.csize);
      if (f.method === 0) return dec.decode(data);
      if (f.method !== 8) throw new Error('compression ZIP non gérée');
      const ds = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new Response(ds).text();
    };
    return { files, read };
  }
  const xml = (t) => new DOMParser().parseFromString(t, 'application/xml');
  const kids = (n, tag) => Array.from(n.getElementsByTagName(tag));
  const colIndex = (ref) => { let c = 0; for (const ch of ref.replace(/\d+/g, '')) c = c * 26 + (ch.charCodeAt(0) - 64); return c - 1; };
  async function readXlsx(buf) {
    const z = await unzip(buf);
    const wb = xml(await z.read('xl/workbook.xml') || '');
    const rels = xml(await z.read('xl/_rels/workbook.xml.rels') || '<r/>');
    const target = new Map(kids(rels, 'Relationship').map((r) => [r.getAttribute('Id'), r.getAttribute('Target')]));
    const sst = [];
    const ss = await z.read('xl/sharedStrings.xml');
    if (ss) for (const si of kids(xml(ss), 'si')) sst.push(kids(si, 't').filter((t) => !t.closest || !t.closest('rPh')).map((t) => t.textContent).join(''));
    const out = [];
    for (const s of kids(wb, 'sheet')) {
      const rid = s.getAttribute('r:id') || s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
      let t = target.get(rid) || ''; t = t.startsWith('/') ? t.slice(1) : 'xl/' + t.replace(/^\.\//, '');
      const doc = await z.read(t); if (!doc) continue;
      const rows = [];
      for (const r of kids(xml(doc), 'row')) {
        const ri = (parseInt(r.getAttribute('r'), 10) || rows.length + 1) - 1;
        const row = [];
        for (const c of kids(r, 'c')) {
          const ty = c.getAttribute('t'), v = (c.getElementsByTagName('v')[0] || {}).textContent;
          let val = '';
          if (ty === 's') val = sst[+v] ?? '';
          else if (ty === 'inlineStr') val = kids(c, 't').map((x) => x.textContent).join('');
          else if (ty === 'b') val = v === '1' ? 'VRAI' : 'FAUX';
          else if (v !== undefined) val = ty === 'str' || ty === 'e' ? v : numText(parseFloat(v));
          row[c.getAttribute('r') ? colIndex(c.getAttribute('r')) : row.length] = val;
        }
        rows[ri] = Array.from(row, (x) => x ?? '');
      }
      out.push({ name: s.getAttribute('name') || 'Feuille', rows: Array.from(rows, (x) => x || []) });
    }
    return out;
  }

  // ---------------------------------------------------------------- XLS (OLE + BIFF8)
  function oleStream(buf, wanted) {
    const dv = new DataView(buf);
    if (dv.getUint32(0, true) !== 0xe011cfd0) throw new Error('ce fichier .xls n’est pas un classeur Excel 97-2003');
    const ss = 1 << dv.getUint16(0x1e, true), mss = 1 << dv.getUint16(0x20, true);
    const off = (sid) => (sid + 1) * ss;
    const difat = [];
    for (let i = 0; i < 109; i++) { const v = dv.getUint32(0x4c + i * 4, true); if (v < 0xfffffffa) difat.push(v); }
    let ds = dv.getUint32(0x44, true), nd = dv.getUint32(0x48, true);
    while (nd-- > 0 && ds < 0xfffffffa) { for (let i = 0; i < ss / 4 - 1; i++) { const v = dv.getUint32(off(ds) + i * 4, true); if (v < 0xfffffffa) difat.push(v); } ds = dv.getUint32(off(ds) + ss - 4, true); }
    const fat = [];
    for (const s of difat) for (let i = 0; i < ss / 4; i++) fat.push(dv.getUint32(off(s) + i * 4, true));
    const chain = (start, table) => { const c = []; let s = start; while (s < 0xfffffffa && c.length <= table.length) { c.push(s); s = table[s]; } return c; };
    const readChain = (start, size) => {
      const out = new Uint8Array(size); let p = 0;
      for (const s of chain(start, fat)) { const n = Math.min(ss, size - p); if (n <= 0) break; out.set(new Uint8Array(buf, off(s), Math.min(n, buf.byteLength - off(s))), p); p += n; }
      return out;
    };
    const dirSecs = chain(dv.getUint32(0x30, true), fat);
    const entries = [];
    for (const s of dirSecs) for (let k = 0; k < ss / 128; k++) {
      const o = off(s) + k * 128; if (o + 128 > buf.byteLength) break;
      const nl = dv.getUint16(o + 0x40, true);
      let name = ''; for (let i = 0; i < Math.max(0, nl / 2 - 1); i++) name += String.fromCharCode(dv.getUint16(o + i * 2, true));
      entries.push({ name, type: dv.getUint8(o + 0x42), start: dv.getUint32(o + 0x74, true), size: dv.getUint32(o + 0x78, true) });
    }
    const root = entries[0];
    const e = entries.find((x) => x.type === 2 && wanted.includes(x.name));
    if (!e) return null;
    if (e.size >= dv.getUint32(0x38, true)) return { name: e.name, data: readChain(e.start, e.size) };
    // petit flux : dans le mini-flux de l'entrée racine
    const mini = readChain(root.start, root.size);
    const mfat = []; for (const s of chain(dv.getUint32(0x3c, true), fat)) for (let i = 0; i < ss / 4; i++) mfat.push(dv.getUint32(off(s) + i * 4, true));
    const out = new Uint8Array(e.size); let p = 0;
    for (const s of chain(e.start, mfat)) { const n = Math.min(mss, e.size - p); if (n <= 0) break; out.set(mini.subarray(s * mss, s * mss + n), p); p += n; }
    return { name: e.name, data: out };
  }
  // lecteur d'octets sur des morceaux (enregistrement SST + CONTINUE)
  class Chunks {
    constructor(parts) { this.parts = parts; this.i = 0; this.p = 0; }
    left() { return this.parts[this.i].length - this.p; }
    next() { this.i++; this.p = 0; }
    byte() { while (this.i < this.parts.length && this.left() <= 0) this.next(); if (this.i >= this.parts.length) throw new Error('fin des données'); return this.parts[this.i][this.p++]; }
    u16() { const a = this.byte(); return a | (this.byte() << 8); }
    u32() { const a = this.u16(); return (a | (this.u16() << 16)) >>> 0; }
    skip(n) { while (n > 0) { while (this.left() <= 0) this.next(); const k = Math.min(n, this.left()); this.p += k; n -= k; } }
    str() {
      const cch = this.u16(); let fl = this.byte(), high = fl & 1;
      const rich = fl & 8 ? this.u16() : 0, ext = fl & 4 ? this.u32() : 0;
      let s = '';
      for (let k = 0; k < cch; k++) {
        if (this.left() <= 0) { this.next(); high = this.byte() & 1; } // nouvelle option au début d'un CONTINUE
        s += String.fromCharCode(high ? this.u16() : this.byte());
      }
      this.skip(rich * 4 + ext);
      return s;
    }
  }
  function biffStr(d, o, cpDec) { // XLUnicodeString dans un enregistrement (LABEL, BOUNDSHEET...)
    const cch = d[o] | (d[o + 1] << 8), fl = d[o + 2]; let p = o + 3;
    if (fl & 8) p += 2; if (fl & 4) p += 4;
    if (fl & 1) { let s = ''; for (let k = 0; k < cch; k++) s += String.fromCharCode(d[p + k * 2] | (d[p + k * 2 + 1] << 8)); return s; }
    return cpDec.decode(d.subarray(p, p + cch));
  }
  const rkNum = (rk) => {
    let n;
    if (rk & 2) n = rk >> 2;
    else { const b = new DataView(new ArrayBuffer(8)); b.setUint32(4, rk & 0xfffffffc, true); n = b.getFloat64(0, true); }
    return rk & 1 ? n / 100 : n;
  };
  function readXls(buf) {
    const st = oleStream(buf, ['Workbook', 'Book']);
    if (!st) throw new Error('ce fichier .xls ne contient pas de classeur');
    if (st.name === 'Book') throw new Error('ancien format Excel 5/95 : ouvrez-le dans Excel et enregistrez-le en .xlsx ou en .csv');
    const d = st.data, dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
    const cpDec = new TextDecoder('windows-1252');
    const recs = [];
    for (let o = 0; o + 4 <= d.length;) { const t = dv.getUint16(o, true), l = dv.getUint16(o + 2, true); recs.push({ t, o: o + 4, l }); o += 4 + l; }
    const sheets = [], sst = [];
    for (let i = 0; i < recs.length; i++) {
      const r = recs[i];
      if (r.t === 0x0085) { // nom court : longueur sur 1 octet
        const cch = d[r.o + 6], hi = d[r.o + 7] & 1, p = r.o + 8;
        let name = ''; if (hi) for (let k = 0; k < cch; k++) name += String.fromCharCode(d[p + k * 2] | (d[p + k * 2 + 1] << 8)); else name = cpDec.decode(d.subarray(p, p + cch));
        sheets.push({ pos: dv.getUint32(r.o, true), hidden: d[r.o + 4] & 3, kind: d[r.o + 5], name });
      }
      if (r.t === 0x00fc) {
        const parts = [d.subarray(r.o + 8, r.o + r.l)];
        for (let k = i + 1; k < recs.length && recs[k].t === 0x003c; k++) parts.push(d.subarray(recs[k].o, recs[k].o + recs[k].l));
        const ch = new Chunks(parts), n = dv.getUint32(r.o + 4, true);
        try { for (let k = 0; k < n; k++) sst.push(ch.str()); } catch (_) { /* SST tronquée : on garde ce qui a été lu */ }
      }
      if (r.t === 0x000a) break; // fin du bloc global
    }
    const byPos = new Map(recs.map((r, i) => [r.o - 4, i]));
    const out = [];
    for (const sh of sheets) {
      if (sh.kind !== 0) continue; // feuilles de calcul seulement
      const rows = []; const put = (row, col, v) => { (rows[row] || (rows[row] = []))[col] = v; };
      let i = byPos.get(sh.pos); if (i === undefined) continue;
      let pendingStr = null;
      for (i++; i < recs.length; i++) {
        const { t, o, l } = recs[i];
        if (t === 0x000a) break;
        const row = dv.getUint16(o, true), col = dv.getUint16(o + 2, true);
        if (t === 0x00fd) put(row, col, sst[dv.getUint32(o + 6, true)] ?? '');
        else if (t === 0x0203) put(row, col, numText(dv.getFloat64(o + 6, true)));
        else if (t === 0x027e) put(row, col, numText(rkNum(dv.getUint32(o + 6, true))));
        else if (t === 0x00bd) { const last = dv.getUint16(o + l - 2, true); for (let c = col, p = o + 4; c <= last; c++, p += 6) put(row, c, numText(rkNum(dv.getUint32(p + 2, true)))); }
        else if (t === 0x0204 || t === 0x00d6) put(row, col, biffStr(d, o + 6, cpDec));
        else if (t === 0x0205) put(row, col, d[o + 7] ? '' : d[o + 6] ? 'VRAI' : 'FAUX');
        else if (t === 0x0006) {
          if (dv.getUint16(o + 12, true) === 0xffff) { const ty = d[o + 6]; if (ty === 0) pendingStr = [row, col]; else if (ty === 1) put(row, col, d[o + 8] ? 'VRAI' : 'FAUX'); }
          else put(row, col, numText(dv.getFloat64(o + 6, true)));
        } else if (t === 0x0207 && pendingStr) { put(pendingStr[0], pendingStr[1], biffStr(d, o, cpDec)); pendingStr = null; }
      }
      out.push({ name: sh.name, hidden: !!sh.hidden, rows: Array.from(rows, (r) => Array.from(r || [], (x) => x ?? '')) });
    }
    return out;
  }

  async function readWorkbook(buf) {
    const u = new Uint8Array(buf, 0, 4);
    if (u[0] === 0x50 && u[1] === 0x4b) return readXlsx(buf);
    if (u[0] === 0xd0 && u[1] === 0xcf) return readXls(buf);
    throw new Error('ce fichier n’est pas un classeur Excel (.xls ou .xlsx)');
  }
  return { readWorkbook, readXls, readXlsx };
})();
