// Tâche de fond (worker_threads) pour la fenêtre BD SWISSLOG : lecture / import sans bloquer le serveur.
'use strict';
const { parentPort, workerData } = require('node:worker_threads');
const { importSwisslog } = require('./swisslog-import');
try {
  const r = importSwisslog(workerData, {
    log: (m) => parentPort.postMessage({ type: 'log', m }),
    progress: (n, total) => parentPort.postMessage({ type: 'progress', n, total }),
  });
  delete r.dxccCode;
  parentPort.postMessage({ type: 'done', r });
} catch (e) { parentPort.postMessage({ type: 'error', m: e.message }); }
