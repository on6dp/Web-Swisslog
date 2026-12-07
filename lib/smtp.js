// Envoi d'e-mails (inscriptions SWISSLOG Web) : petit client SMTP sans dépendance.
// Port 465 = TLS direct ; 587 / 25 = STARTTLS. Authentification AUTH LOGIN / PLAIN.
'use strict';
const net = require('net');
const tls = require('tls');
const crypto = require('crypto');
const os = require('os');

const b64 = (s) => Buffer.from(String(s), 'utf8').toString('base64');
// en-tête encodé (accents) : =?UTF-8?B?…?=
const hdr = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
const addr = (s) => String(s || '').replace(/[\r\n<>]/g, '').trim();

function message({ from, fromName, to, subject, text }) {
  const id = `<${crypto.randomBytes(12).toString('hex')}@${(from.split('@')[1] || 'localhost')}>`;
  const body = b64(String(text).replace(/\r?\n/g, '\r\n')).replace(/.{1,76}/g, '$&\r\n');
  return [`From: ${fromName ? hdr(fromName) + ' ' : ''}<${from}>`, `To: <${to}>`, `Subject: ${hdr(subject)}`, `Date: ${new Date().toUTCString()}`, `Message-ID: ${id}`,
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', body].join('\r\n');
}

// conf : { host, port, secure ('ssl' | 'starttls' | 'none'), user, password, from, fromName }
function sendMail(conf, { to, subject, text }) {
  const host = String(conf.host || '').trim(), port = +conf.port || 465, mode = conf.secure || (port === 465 ? 'ssl' : 'starttls');
  const from = addr(conf.from || conf.user), rcpt = addr(to);
  if (!host) return Promise.reject(new Error('Serveur SMTP manquant (ex. send.one.com)'));
  if (!from) return Promise.reject(new Error('Expéditeur manquant'));
  if (!rcpt) return Promise.reject(new Error('Destinataire manquant (E-mail de l’administrateur)'));
  return new Promise((resolve, reject) => {
    let sock, buf = '', waiting = null, done = false;
    const fail = (e) => { if (done) return; done = true; try { sock && sock.destroy(); } catch (_) {} reject(e instanceof Error ? e : new Error(String(e))); };
    const timer = setTimeout(() => fail(new Error('SMTP : délai dépassé')), 30000);
    // réponse complète : dernière ligne « 250 texte » (sans tiret)
    const onData = (d) => { buf += d.toString('utf8'); const lines = buf.split('\r\n'); const last = lines.length > 1 ? lines[lines.length - 2] : '';
      if (/^\d{3} /.test(last)) { const all = buf; buf = ''; const w = waiting; waiting = null; if (w) w(all); } };
    const read = () => new Promise((ok) => { waiting = ok; });
    const cmd = async (line, okCodes) => { if (line !== null) sock.write(line + '\r\n'); const r = await read(); const code = +r.slice(0, 3);
      if (!okCodes.includes(code)) throw new Error(`SMTP ${line === null ? 'connexion' : line.split(' ')[0]} : ${r.trim().split('\r\n').pop()}`); return r; };
    const attach = (s) => { sock = s; s.on('data', onData); s.on('error', fail); s.on('close', () => { if (!done) fail(new Error('SMTP : connexion fermée')); }); };
    (async () => {
      // IPv4 d'abord : certains fournisseurs (one.com…) mettent sur liste noire des plages IPv6 de VPS ; conf.ipv6 = 'oui' pour l'autoriser
      const ip = conf.ipv6 === 'oui' ? host : (await require('dns').promises.lookup(host, { family: 4 }).catch(() => ({ address: host }))).address;
      attach(mode === 'ssl' ? tls.connect({ host: ip, port, servername: host, family: conf.ipv6 === 'oui' ? 0 : 4 }) : net.connect({ host: ip, port }));
      const me = os.hostname() || 'localhost';
      await cmd(null, [220]);
      let ehlo = await cmd('EHLO ' + me, [250]);
      if (mode === 'starttls') {
        await cmd('STARTTLS', [220]);
        sock.removeListener('data', onData); const plain = sock;
        await new Promise((ok, ko) => { const t = tls.connect({ socket: plain, servername: host }, ok); t.on('error', ko); attach(t); });
        ehlo = await cmd('EHLO ' + me, [250]);
      }
      if (conf.user) {
        if (/AUTH[ =][^\r\n]*PLAIN/i.test(ehlo)) await cmd('AUTH PLAIN ' + b64(`\0${conf.user}\0${conf.password || ''}`), [235]);
        else { await cmd('AUTH LOGIN', [334]); await cmd(b64(conf.user), [334]); await cmd(b64(conf.password || ''), [235]); }
      }
      await cmd(`MAIL FROM:<${from}>`, [250]);
      await cmd(`RCPT TO:<${rcpt}>`, [250, 251]);
      await cmd('DATA', [354]);
      const msg = message({ from, fromName: conf.fromName, to: rcpt, subject, text }).replace(/\r\n\./g, '\r\n..');
      const last = await cmd(msg + '\r\n.', [250]);
      try { sock.write('QUIT\r\n'); } catch (_) {}
      done = true; clearTimeout(timer); sock.end(); resolve(last.trim().split('\r\n').pop()); // ex. « 250 2.0.0 Ok: queued as … »
    })().catch((e) => { clearTimeout(timer); fail(e); });
  });
}

module.exports = { sendMail };
