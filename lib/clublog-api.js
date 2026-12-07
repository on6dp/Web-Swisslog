// Club Log : API moderne (https://clublog.org/api/v1) avec un Token « cl_… » créé dans Club Log › Settings › API.
// En-têtes : Authorization: Bearer cl_… ; User-Agent : produit/version (INDICATIF du propriétaire du token).
// Envoi : POST /qso (1 QSO), POST /qso/batch (1 à 100 QSO = 1 requête) ; DXCC : POST /dxcc/batch-lookup (100 indicatifs).
// Quotas : 60 requêtes / minute, 500 requêtes générales / jour UTC, 10 000 envois de QSO / jour UTC.
'use strict';
const BASE = 'https://clublog.org/api/v1';

class ClubLogError extends Error {
  constructor(status, code, message, retryAfter) { super(message); this.status = status; this.code = code; this.retryAfter = retryAfter; }
  // 401, 403, 444 : ne pas réessayer (et couper l'envoi automatique)
  get fatal() { return [401, 403, 444].includes(this.status); }
}

function frMessage(status, code, msg, ra, call) {
  if (status === 401) return 'Club Log : token refusé (manquant, faux ou révoqué) — créez-en un dans Club Log › Settings › API et collez-le dans Options › Carnets de trafic en ligne › CLUBLOG › Token';
  if (status === 403) return `Club Log : l’indicatif ${call || ''} n’appartient pas au compte Club Log du token (${msg || 'forbidden'})`;
  if (status === 429) return `Club Log : quota atteint${ra ? ` — nouvel essai possible dans ${ra >= 3600 ? Math.ceil(ra / 3600) + ' h (minuit UTC)' : ra + ' s'}` : ''} (60 requêtes / minute, 500 recherches / jour, 10 000 envois / jour)`;
  if (status === 444) return 'Club Log : trop de requêtes, Club Log coupe la connexion — arrêt';
  return `Club Log : HTTP ${status}${msg ? ' — ' + msg : ''}`;
}

class ClubLogApi {
  constructor({ token, owner, product }) { this.token = String(token || '').trim(); this.owner = String(owner || '').toUpperCase(); this.product = product || 'SWISSLOG-Web/1'; }
  async req(method, path, body, timeoutMs = 30000) {
    if (!/^cl_/.test(this.token)) throw new ClubLogError(401, 'unauthorized', frMessage(401));
    const r = await fetch(BASE + path, { method, signal: AbortSignal.timeout(timeoutMs),
      headers: { Authorization: 'Bearer ' + this.token, 'User-Agent': `${this.product} (${this.owner})`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined });
    const text = await r.text(); let j = null; try { j = text ? JSON.parse(text) : null; } catch (_) {}
    if (r.status >= 400) {
      const e = (j && j.error) || {}, ra = +(r.headers.get('retry-after') || (e.details && e.details.retry_after) || 0);
      const err = new ClubLogError(r.status, e.code || '', frMessage(r.status, e.code, e.message || String(text).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160), ra, body && body.call), ra);
      err.raw = String(text || '').slice(0, 400); err.reqId = r.headers.get('x-request-id') || r.headers.get('cf-ray') || (e.details && (e.details.request_id || e.details.trace_id)) || ''; err.when = new Date().toISOString();
      throw err;
    }
    return j;
  }
  // un QSO (enregistrement ADIF) pour l'indicatif call du compte
  qso(call, adif) { return this.req('POST', '/qso', { call, adif }); }
  // jusqu'à 100 QSO : [{ call, adif }] → résultats dans le même ordre
  async batch(items) { const j = await this.req('POST', '/qso/batch', { qsos: items }, 120000); return (j && (j.results || j.qsos)) || []; }
  async dxccBatch(callsigns, datetime) { const j = await this.req('POST', '/dxcc/batch-lookup', { callsigns, ...(datetime ? { datetime } : {}) }, 60000); return (j && (j.results || j.callsigns || j.data)) || (Array.isArray(j) ? j : []); }
}

// champs DXCC d'un résultat de recherche (noms tolérants : la doc publique ne les détaille pas)
function pick(o, re, depth = 0) {
  if (!o || typeof o !== 'object' || depth > 3) return null;
  for (const [k, v] of Object.entries(o)) if (re.test(k) && v !== null && v !== '' && typeof v !== 'object') return v;
  for (const v of Object.values(o)) if (v && typeof v === 'object' && !Array.isArray(v)) { const r = pick(v, re, depth + 1); if (r !== null) return r; }
  return null;
}
function dxccOf(res) {
  return { dxcc: +pick(res, /^(dxcc|adif|dxcc_?(id|code|number|entity)|entity_?(id|code|number))$/i) || 0, name: pick(res, /^(name|entity_?name|country|entity)$/i) || '',
    cont: pick(res, /^(continent|cont)$/i) || '', cqz: +pick(res, /^(cq_?z(one)?|cqzone|cq)$/i) || 0, status: String(pick(res, /^status$/i) || '') };
}

module.exports = { ClubLogApi, ClubLogError, dxccOf };
