'use strict';
// Rotors pilotés par le réseau (le navigateur ne peut pas ouvrir de TCP/UDP : c'est le serveur SWISSLOG Web qui envoie)
//  - Hamlib rotctld (TCP, port 4533) : « P az el » / « p » / « S »
//  - PstRotator (UDP, port 12000, réponses sur 12001) : <PST><AZIMUTH>az</AZIMUTH></PST>, <PST><STOP>1</STOP></PST>, <PST>AZ?</PST>
//  - N1MM Rotor (UDP, port 12040 : LP-Rotor, PstRotator, N1MM Rotor) : <N1MMRotor><rotor>nom</rotor><goazi>az</goazi>…</N1MMRotor>
// Uniquement vers une adresse locale / du réseau domestique (127.x, 10.x, 172.16-31.x, 192.168.x, ::1, fe80/fc00) :
// avec l'application PC (Windows), le rotor ou son logiciel est sur le même réseau.
const net = require('node:net');
const dgram = require('node:dgram');
const dns = require('node:dns').promises;

const PORTS = { rotctld: 4533, pstrotator: 12000, n1mm: 12040 };
function isLocal(ip) {
  if (net.isIPv4(ip)) { const [a, b] = ip.split('.').map(Number); return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254); }
  const x = ip.toLowerCase(); return x === '::1' || x.startsWith('fe80:') || x.startsWith('fc') || x.startsWith('fd') || (x.startsWith('::ffff:') && isLocal(x.slice(7)));
}
async function resolve(host) {
  host = String(host || '127.0.0.1').trim(); if (!/^[a-z0-9.:\-_[\]]{1,120}$/i.test(host)) throw new Error('adresse invalide');
  host = host.replace(/^\[|\]$/g, ''); const ip = net.isIP(host) ? host : (await dns.lookup(host)).address;
  if (!isLocal(ip)) throw new Error('Rotor réseau : seulement une adresse du réseau local (127.0.0.1, 192.168.x.x…)');
  return ip;
}
const xml = (s) => String(s).replace(/[<>&"]/g, '');
const norm = (a) => ((Number(a) % 360) + 360) % 360;

function tcp(ip, port, lines, wantReply) {
  return new Promise((ok, ko) => {
    let buf = '', done = false; const s = net.connect({ host: ip, port }); const end = (e, v) => { if (done) return; done = true; clearTimeout(t); s.destroy(); e ? ko(e) : ok(v); };
    const t = setTimeout(() => end(wantReply ? new Error('pas de réponse de rotctld') : null, buf), 2500);
    s.on('connect', () => s.write(lines));
    s.on('data', (d) => { buf += d.toString('latin1'); if (!wantReply ? /RPRT/.test(buf) : /^-?\d+(\.\d+)?\s*\n\s*-?\d+(\.\d+)?\s*\n/.test(buf) || /RPRT -/.test(buf)) end(null, buf); });
    s.on('error', (e) => end(new Error('rotctld : ' + e.message)));
  });
}
function udp(ip, port, msg, listenPort, wantReply) {
  return new Promise((ok, ko) => {
    const fam = net.isIPv6(ip) ? 'udp6' : 'udp4', tx = dgram.createSocket(fam); let rx = null, done = false;
    const end = (e, v) => { if (done) return; done = true; clearTimeout(t); try { tx.close(); } catch (_) {} try { rx && rx.close(); } catch (_) {} e ? ko(e) : ok(v); };
    const t = setTimeout(() => end(null, ''), wantReply ? 1500 : 50);
    const go = () => tx.send(Buffer.from(msg, 'utf8'), port, ip, (e) => { if (e) end(new Error('UDP : ' + e.message)); else if (!wantReply) end(null, ''); });
    if (!wantReply) return go();
    rx = dgram.createSocket({ type: fam, reuseAddr: true }); rx.on('message', (m) => end(null, m.toString('utf8'))); rx.on('error', () => go());
    rx.bind(listenPort, go);
  });
}

// act : go (az), stop, q (lire l'azimut), left / right (rotctld : M 8 / M 16)
async function rotNet(b) {
  const proto = String(b.proto || ''), port = Math.max(1, Math.min(65535, parseInt(b.port, 10) || PORTS[proto] || 0)), act = String(b.act || ''), az = norm(b.az);
  if (!PORTS[proto]) throw new Error('protocole réseau inconnu');
  const ip = await resolve(b.host);
  if (proto === 'rotctld') {
    if (act === 'go') { await tcp(ip, port, `P ${az.toFixed(1)} 0\n`, false); return { ok: true }; }
    if (act === 'stop') { await tcp(ip, port, 'S\n', false); return { ok: true }; }
    if (act === 'left' || act === 'right') { await tcp(ip, port, `M ${act === 'left' ? 8 : 16} 50\n`, false); return { ok: true }; }
    if (act === 'q') { const r = await tcp(ip, port, 'p\n', true), m = r.match(/^\s*(-?\d+(?:\.\d+)?)/); return m ? { az: norm(+m[1]) } : { ok: false }; }
  }
  if (proto === 'pstrotator') {
    if (act === 'go') { await udp(ip, port, `<PST><AZIMUTH>${az.toFixed(0)}</AZIMUTH></PST>`); return { ok: true }; }
    if (act === 'stop') { await udp(ip, port, '<PST><STOP>1</STOP></PST>'); return { ok: true }; }
    if (act === 'left' || act === 'right') { await udp(ip, port, act === 'left' ? '<PST><CCW>1</CCW></PST>' : '<PST><CW>1</CW></PST>'); return { ok: true }; }
    if (act === 'q') { const r = await udp(ip, port, '<PST>AZ?</PST>', port + 1, true), m = r.match(/AZ\s*:\s*(-?\d+(?:\.\d+)?)/i); return m ? { az: norm(+m[1]) } : { ok: false }; }
  }
  if (proto === 'n1mm') {
    const name = xml(b.name || 'Rotor').slice(0, 40);
    if (act === 'go') { await udp(ip, port, `<N1MMRotor><rotor>${name}</rotor><goazi>${az.toFixed(1)}</goazi><offset>0.0</offset><bidirectional>0</bidirectional><freqband>0</freqband></N1MMRotor>`); return { ok: true }; }
    if (act === 'stop') { await udp(ip, port, `<N1MMRotor><stop><rotor>${name}</rotor><freqband>0</freqband></stop></N1MMRotor>`); return { ok: true }; }
    if (act === 'q') return { ok: false };
  }
  throw new Error('commande non prise en charge par ce protocole');
}
module.exports = { rotNet, isLocal, PORTS };
