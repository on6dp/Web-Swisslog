// Barre des modes / bandes : petit bouton « DXCluster » à côté du choix des bandes,
// vert quand SWISSLOG Web est connecté au DX Cluster, rouge sinon ; clic = fenêtre « Messages DX DXCluster »
'use strict';
(() => {
  if (new URLSearchParams(location.search).get('win')) return; // fenêtres autonomes : pas de barre
  const T = (s) => (typeof TR_ === 'function' ? TR_(s) : s);
  const btn = document.createElement('button');
  btn.type = 'button'; btn.id = 'dxc-led'; btn.textContent = 'DXCluster';
  btn.style.cssText = 'margin-left:6px;padding:2px 9px;border-radius:8px;border:1px solid #7f1d1d;background:#dc2626;color:#fff;font-weight:700;cursor:pointer;white-space:nowrap';
  btn.addEventListener('click', () => { try { winCluster(); } catch (_) {} });
  let state = '';
  const paint = () => { const on = /^connect[ée] à/i.test(state);
    btn.style.background = on ? '#16a34a' : '#dc2626'; btn.style.borderColor = on ? '#14532d' : '#7f1d1d';
    btn.title = (on ? T('DX Cluster connecté') : T('DX Cluster non connecté')) + (state ? ' — ' + state : '') + '. ' + T('Clic : fenêtre Messages DX DXCluster.'); };
  // le bouton se place juste après le choix des bandes (la barre peut être reconstruite : on le remet)
  const LABELS = ['Bandes', 'Bands', 'Bänder', 'Bandas', 'Bande', 'Banden'];
  const place = () => { if (btn.isConnected) return;
    const lab = [...document.querySelectorAll('#tb1 *, .toolbar *')].find((e) => !e.children.length && LABELS.includes(e.textContent.trim()));
    if (!lab) return; let sel = lab.nextElementSibling; while (sel && sel.tagName !== 'SELECT') sel = sel.nextElementSibling;
    (sel || lab).after(btn); paint(); };
  new MutationObserver(place).observe(document.body, { childList: true, subtree: true });
  const poll = async () => { try { const r = await fetch('/api/cluster/spots?n=1', { cache: 'no-store' }); if (r.ok) { const j = await r.json(); state = String(j.state || ''); } else state = ''; } catch (_) { state = ''; } paint(); };
  setInterval(poll, 15000); setTimeout(poll, 1500); place();
})();
