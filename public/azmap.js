// azmap.js — carte azimutale équidistante centrée sur le QRA locator de la station (SWISSLOG Web et Ultimate Remote)
// Toutes les directions partent du centre en ligne droite (grand cercle) : l'angle est l'azimut d'antenne, la distance au centre
// est la vraie distance. Terres : Natural Earth 1:110m (domaine public), fichier world-110m.json (chemin SVG équirectangulaire 720 × 360).
// AzMap.draw(canvas, { center: { lat, lon }, target: { lat, lon, label }, heading: degrés (rotor), world }) ; AzMap.loadWorld(url) ;
// AzMap.grid(locator) → { lat, lon } ; AzMap.toLatLon(canvas, x, y, center) → point cliqué ; AzMap.bearing(a, b) → { az, km }.
(function () {
  'use strict';
  const R = Math.PI / 180, RE = 6371;
  function grid(g) {
    g = String(g || '').trim().toUpperCase();
    if (!/^[A-R]{2}[0-9]{2}([A-X]{2})?([0-9]{2})?$/.test(g)) return null;
    let lon = (g.charCodeAt(0) - 65) * 20 - 180, lat = (g.charCodeAt(1) - 65) * 10 - 90;
    lon += +g[2] * 2; lat += +g[3];
    if (g.length >= 6) { lon += (g.charCodeAt(4) - 65) * (2 / 24); lat += (g.charCodeAt(5) - 65) * (1 / 24);
      if (g.length >= 8) { lon += +g[6] * (2 / 240) + 1 / 240; lat += +g[7] * (1 / 240) + 0.5 / 240; } else { lon += 1 / 24; lat += 0.5 / 24; } }
    else { lon += 1; lat += 0.5; }
    return { lat, lon };
  }
  function bearing(a, b) {
    const p1 = a.lat * R, p2 = b.lat * R, dl = (b.lon - a.lon) * R;
    const c = Math.min(1, Math.max(-1, Math.sin(p1) * Math.sin(p2) + Math.cos(p1) * Math.cos(p2) * Math.cos(dl))), d = Math.acos(c);
    const az = (Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)) / R + 360) % 360;
    return { az, d, km: d * RE };
  }
  // point (lat, lon) → pixel (rayon = π pour l'antipode)
  function proj(c, p, cx, cy, rad) { const b = bearing(c, p), r = b.d / Math.PI * rad; return [cx + r * Math.sin(b.az * R), cy - r * Math.cos(b.az * R), b.d]; }
  function toLatLon(cv, x, y, c) {
    const w = cv.width, h = cv.height, cx = w / 2, cy = h / 2, rad = Math.min(w, h) / 2 - 22, dx = x - cx, dy = cy - y, r = Math.hypot(dx, dy);
    if (r > rad) return null; const d = r / rad * Math.PI, az = Math.atan2(dx, dy), p1 = c.lat * R;
    const lat = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(az));
    const lon = c.lon * R + Math.atan2(Math.sin(az) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(lat));
    return { lat: lat / R, lon: ((lon / R + 540) % 360) - 180 };
  }
  // chemin SVG (M/m, L/l, Z) de world-110m.json → liste de polylignes en degrés
  function parsePath(d, W, H) {
    const out = []; let cur = null, x = 0, y = 0, sx = 0, sy = 0;
    const tok = String(d || '').match(/[MmLlZzHhVv]|-?\d*\.?\d+(?:e-?\d+)?/g) || []; let cmd = 'M', i = 0;
    const push = () => { if (cur && cur.length > 1) out.push(cur); };
    const pt = () => [x / W * 360 - 180, 90 - y / H * 180];
    while (i < tok.length) {
      const t = tok[i];
      if (/[A-Za-z]/.test(t)) { cmd = t; i++; if (cmd === 'Z' || cmd === 'z') { if (cur) cur.push(cur[0]); push(); cur = null; x = sx; y = sy; } continue; }
      const n = (k) => +tok[i + k];
      if (cmd === 'M' || cmd === 'm') { push(); if (cmd === 'm') { x += n(0); y += n(1); } else { x = n(0); y = n(1); } sx = x; sy = y; cur = [pt()]; i += 2; cmd = cmd === 'm' ? 'l' : 'L'; }
      else if (cmd === 'L' || cmd === 'l') { if (cmd === 'l') { x += n(0); y += n(1); } else { x = n(0); y = n(1); } (cur || (cur = [])).push(pt()); i += 2; }
      else if (cmd === 'H' || cmd === 'h') { x = cmd === 'h' ? x + n(0) : n(0); (cur || (cur = [])).push(pt()); i++; }
      else if (cmd === 'V' || cmd === 'v') { y = cmd === 'v' ? y + n(0) : n(0); (cur || (cur = [])).push(pt()); i++; }
      else i++;
    }
    push(); return out;
  }
  let WORLD = null, WORLD_P = null;
  function loadWorld(url) {
    if (WORLD) return Promise.resolve(WORLD); if (WORLD_P) return WORLD_P;
    WORLD_P = fetch(url, { cache: 'force-cache' }).then((r) => r.json()).then((w) => { WORLD = { land: parsePath(w.land, w.w || 720, w.h || 360), borders: parsePath(w.borders, w.w || 720, w.h || 360) }; return WORLD; }).catch(() => null);
    return WORLD_P;
  }
  function line(g, c, pts, cx, cy, rad) {
    let prev = null; g.beginPath();
    for (const [lo, la] of pts) { const p = proj(c, { lat: la, lon: lo }, cx, cy, rad);
      if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > rad * 0.35 || p[2] > Math.PI * 0.985) g.moveTo(p[0], p[1]); else g.lineTo(p[0], p[1]); prev = p; }
    g.stroke();
  }
  function draw(cv, o) {
    const g = cv.getContext('2d'), w = cv.width, h = cv.height, cx = w / 2, cy = h / 2, rad = Math.min(w, h) / 2 - 22, c = o.center || { lat: 50.5, lon: 5.5 };
    const css = (v, d) => { try { return getComputedStyle(cv).getPropertyValue(v).trim() || d; } catch (_) { return d; } };
    g.clearRect(0, 0, w, h);
    g.fillStyle = css('--az-sea', '#cfe3f5'); g.beginPath(); g.arc(cx, cy, rad, 0, 2 * Math.PI); g.fill();
    const W = o.world || WORLD;
    if (W) { g.save(); g.beginPath(); g.arc(cx, cy, rad, 0, 2 * Math.PI); g.clip();
      g.strokeStyle = css('--az-land', '#5b8f4e'); g.lineWidth = 1.4; for (const p of W.land) line(g, c, p, cx, cy, rad);
      g.strokeStyle = 'rgba(80,110,70,.45)'; g.lineWidth = 0.6; for (const p of W.borders) line(g, c, p, cx, cy, rad); g.restore(); }
    // cercles de distance (5000 km) et rayons tous les 30°
    g.strokeStyle = 'rgba(30,60,110,.28)'; g.lineWidth = 1; g.fillStyle = 'rgba(30,60,110,.75)'; g.font = '11px sans-serif'; g.textAlign = 'left';
    for (let km = 5000; km < 20000; km += 5000) { const r = km / (Math.PI * RE) * rad; g.beginPath(); g.arc(cx, cy, r, 0, 2 * Math.PI); g.stroke(); g.fillText(km.toLocaleString('fr-BE') + ' km', cx + 4, cy - r + 12); }
    for (let a = 0; a < 360; a += 30) { g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + rad * Math.sin(a * R), cy - rad * Math.cos(a * R)); g.stroke(); }
    g.strokeStyle = '#1e3a6e'; g.lineWidth = 2; g.beginPath(); g.arc(cx, cy, rad, 0, 2 * Math.PI); g.stroke();
    // graduation et points cardinaux autour du disque
    g.fillStyle = '#1e3a6e'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let a = 0; a < 360; a += 10) { const big = a % 30 === 0, r1 = rad, r2 = rad + (big ? 7 : 4);
      g.beginPath(); g.moveTo(cx + r1 * Math.sin(a * R), cy - r1 * Math.cos(a * R)); g.lineTo(cx + r2 * Math.sin(a * R), cy - r2 * Math.cos(a * R)); g.stroke();
      if (big) { g.font = (a % 90 === 0 ? 'bold 13px' : '10px') + ' sans-serif'; g.fillText(a % 90 === 0 ? { 0: 'N', 90: 'E', 180: 'S', 270: 'O' }[a] : String(a), cx + (rad + 15) * Math.sin(a * R), cy - (rad + 15) * Math.cos(a * R)); } }
    // cap du rotor (rouge, avec le faisceau ±15°)
    if (typeof o.heading === 'number' && isFinite(o.heading)) { const a = o.heading * R;
      g.fillStyle = 'rgba(220,38,38,.13)'; g.beginPath(); g.moveTo(cx, cy); g.arc(cx, cy, rad, a - Math.PI / 2 - 15 * R, a - Math.PI / 2 + 15 * R); g.closePath(); g.fill();
      g.strokeStyle = '#dc2626'; g.lineWidth = 3; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + rad * Math.sin(a), cy - rad * Math.cos(a)); g.stroke(); }
    // station visée : chemin court (bleu foncé) jusqu'à elle, puis chemin long en pointillé
    if (o.target && isFinite(o.target.lat)) { const p = proj(c, o.target, cx, cy, rad), b = bearing(c, o.target), a = b.az * R;
      g.setLineDash([6, 5]); g.strokeStyle = 'rgba(17,24,39,.45)'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(p[0], p[1]); g.lineTo(cx + rad * Math.sin(a), cy - rad * Math.cos(a)); g.stroke(); g.setLineDash([]);
      g.strokeStyle = '#111827'; g.lineWidth = 2.5; g.beginPath(); g.moveTo(cx, cy); g.lineTo(p[0], p[1]); g.stroke();
      g.fillStyle = '#f59e0b'; g.beginPath(); g.arc(p[0], p[1], 6, 0, 2 * Math.PI); g.fill(); g.strokeStyle = '#111827'; g.lineWidth = 1.5; g.stroke();
      if (o.target.label) { g.font = 'bold 13px sans-serif'; g.textAlign = p[0] > cx ? 'right' : 'left'; g.fillStyle = '#111827'; g.fillText(o.target.label, p[0] + (p[0] > cx ? -9 : 9), p[1] - 10); } }
    // la station au centre
    g.fillStyle = '#dc2626'; g.beginPath(); g.arc(cx, cy, 5, 0, 2 * Math.PI); g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.stroke();
  }
  window.AzMap = { draw, loadWorld, grid, bearing, toLatLon };
})();
