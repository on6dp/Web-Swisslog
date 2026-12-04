# SWISSLOG Web — synchronisation avec Swisslog sur le PC (Windows)
#  - PC -> en ligne : les nouveaux QSO de la base Swisslog (.mdb) sont envoyés au log en ligne (sans doublon)
#  - en ligne -> PC : les QSO faits dans le log en ligne arrivent dans un fichier ADIF à importer dans Swisslog
# Réglages : config.json (même dossier). Journal : journal.txt. État : etat.json (dernier QSO envoyé).
# Lancement : Synchroniser-maintenant.cmd (une fois) ou Installer-synchro-automatique.cmd (toutes les X minutes).
param([switch]$Once)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$logFile = Join-Path $here 'journal.txt'
$stateFile = Join-Path $here 'etat.json'
function Log([string]$m) {
  $l = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $m
  try { Add-Content -Path $logFile -Value $l -Encoding UTF8 } catch {}
  Write-Host $l
}
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {}

$conf = Get-Content (Join-Path $here 'config.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$base = [string]$conf.serveur; $base = $base.TrimEnd('/')
$headers = @{ Authorization = 'Bearer ' + $conf.cle }
$every = [int]$conf.intervalleMinutes; if ($every -lt 1) { $every = 5 }

function Load-State { if (Test-Path $stateFile) { return (Get-Content $stateFile -Raw -Encoding UTF8 | ConvertFrom-Json) } return [pscustomobject]@{ lastQsonr = 0 } }
function Save-State($s) { $s | ConvertTo-Json | Set-Content -Path $stateFile -Encoding UTF8 }

# ---------------------------------------------------------------- lecture de la base Swisslog (Access .mdb)
function Open-Mdb {
  $mdb = [string]$conf.baseSwisslog
  if (-not (Test-Path $mdb)) { throw "Base Swisslog introuvable : $mdb (corrigez « baseSwisslog » dans config.json)" }
  $pw = ''; if ($conf.motDePasseBase) { $pw = 'Jet OLEDB:Database Password=' + $conf.motDePasseBase + ';' }
  $err = ''
  foreach ($prov in @('Microsoft.Jet.OLEDB.4.0', 'Microsoft.ACE.OLEDB.12.0', 'Microsoft.ACE.OLEDB.16.0')) {
    try {
      $cn = New-Object System.Data.OleDb.OleDbConnection ("Provider=$prov;Data Source=$mdb;Mode=Share Deny None;$pw")
      $cn.Open(); return $cn
    } catch { $err = $_.Exception.Message }
  }
  throw "Impossible d'ouvrir la base Swisslog : $err"
}
function Query($cn, [string]$sql) {
  $cmd = $cn.CreateCommand(); $cmd.CommandText = $sql
  $da = New-Object System.Data.OleDb.OleDbDataAdapter $cmd
  $t = New-Object System.Data.DataTable; [void]$da.Fill($t)
  $out = New-Object System.Collections.Generic.List[object]
  foreach ($r in $t.Rows) {
    $h = [ordered]@{}
    foreach ($c in $t.Columns) {
      $v = $r[$c.ColumnName]
      if ($v -is [DBNull]) { continue }
      if ($v -is [datetime]) { $v = $v.ToString('yyyy-MM-dd HH:mm:ss') } elseif ($v -is [bool]) { $v = [int]$v } elseif ($v -is [byte[]]) { continue }
      $h[$c.ColumnName] = $v
    }
    $out.Add($h)
  }
  return ,$out
}
function Post-Json([string]$path, $obj) {
  $json = $obj | ConvertTo-Json -Depth 5 -Compress
  $bytes = [Text.Encoding]::UTF8.GetBytes($json)
  return Invoke-RestMethod -Uri ($base + $path) -Method Post -Headers $headers -ContentType 'application/json; charset=utf-8' -Body $bytes -TimeoutSec 300
}

# ---------------------------------------------------------------- PC -> en ligne
function Push {
  $st = Load-State
  $cn = Open-Mdb
  try {
    # BAND et MODE sont des mots réservés pour Access (Jet) : SELECT *
    $bands = Query $cn 'SELECT * FROM BANDS'
    $modes = Query $cn 'SELECT * FROM MODES'
    $myqth = Query $cn 'SELECT * FROM MYQTH'
    # lecture par paquets de 1000 QSO (peu de mémoire, progression affichée) : la 1re fois, tout le log est comparé
    $total = [int](Query $cn ('SELECT COUNT(*) AS N FROM LOGBOOK WHERE L_QSONR > ' + [int]$st.lastQsonr))[0]['N']
    if ($total -eq 0) { return 0 }
    Log ("PC -> en ligne : " + $total + " QSO à comparer / envoyer (après le N° " + $st.lastQsonr + ")")
    $sent = 0; $done = 0
    while ($true) {
      $part = Query $cn ('SELECT TOP 1000 * FROM LOGBOOK WHERE L_QSONR > ' + [int]$st.lastQsonr + ' ORDER BY L_QSONR')
      if ($part.Count -eq 0) { break }
      $ids = @($part | ForEach-Object { $_['L_QTHID'] } | Where-Object { $_ -ne $null } | Sort-Object -Unique)
      $pq = New-Object System.Collections.Generic.List[object]
      for ($k = 0; $k -lt $ids.Count; $k += 300) {
        $chunk = $ids[$k..([Math]::Min($k + 299, $ids.Count - 1))] -join ','
        if ($chunk) { foreach ($x in (Query $cn ('SELECT * FROM PQTH WHERE P_QTHID IN (' + $chunk + ')'))) { $pq.Add($x) } }
      }
      $r = Post-Json '/api/sync/push' @{ logbook = $part; pqth = $pq; bands = $bands; modes = $modes; myqth = $myqth }
      $st.lastQsonr = [int]$part[$part.Count - 1]['L_QSONR']; Save-State $st
      $sent += [int]$r.added; $done += $part.Count
      Log ("  " + $done + " / " + $total + " : " + $r.added + " ajoutés, " + $r.skipped + " déjà présents" + $(if ($r.bad) { ", " + $r.bad + " illisibles" } else { "" }))
      if ($part.Count -lt 1000) { break }
    }
    return $sent
  } finally { $cn.Close() }
}

# ---------------------------------------------------------------- en ligne -> PC
function Pull {
  $r = Invoke-RestMethod -Uri ($base + '/api/sync/pull') -Method Get -Headers $headers -TimeoutSec 300
  if ([int]$r.n -eq 0) { return 0 }
  $dir = [string]$conf.dossierImport; if (-not $dir) { $dir = Join-Path $here 'A-importer-dans-Swisslog' }
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $file = Join-Path $dir ('SWISSLOG-Web-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.adi')
  [IO.File]::WriteAllText($file, [string]$r.adif, [Text.Encoding]::GetEncoding(1252))
  [void](Post-Json '/api/sync/ack' @{ upto = $r.upto })
  Log ("en ligne -> PC : " + $r.n + " QSO dans " + $file + " (à importer dans Swisslog : Fichier › Importation › ADIF)")
  try {
    Add-Type -AssemblyName System.Windows.Forms; Add-Type -AssemblyName System.Drawing
    $n = New-Object System.Windows.Forms.NotifyIcon; $n.Icon = [System.Drawing.SystemIcons]::Information; $n.Visible = $true
    $n.ShowBalloonTip(10000, 'SWISSLOG Web', ($r.n.ToString() + ' QSO à importer dans Swisslog : ' + $file), 'Info'); Start-Sleep -Seconds 10; $n.Dispose()
  } catch {}
  return [int]$r.n
}

# message d'erreur du serveur (ex. « Clé de synchronisation invalide ») au lieu du seul code HTTP
function ErrText($e) {
  $m = $e.Exception.Message
  try { $resp = $e.Exception.Response; if ($resp) { $sr = New-Object IO.StreamReader($resp.GetResponseStream()); $b = $sr.ReadToEnd(); $j = $b | ConvertFrom-Json; if ($j.error) { $m = $m + ' — ' + $j.error } } } catch {}
  if ($m -match '401') { $m = $m + ' (la clé de config.json ne correspond plus : dans le log en ligne, Fichier › Synchroniser avec Swisslog (PC) › Nouvelle clé + télécharger le programme, puis remplacez ce dossier)' }
  return $m
}
function Cycle {
  try { [void](Push) } catch { Log ("ERREUR PC -> en ligne : " + (ErrText $_)) }
  try { [void](Pull) } catch { Log ("ERREUR en ligne -> PC : " + (ErrText $_)) }
}

Log ("Synchronisation avec " + $base + ($(if ($Once) { " (une fois)" } else { " toutes les $every minutes" })))
if ($Once) { Cycle; exit }
while ($true) { Cycle; Start-Sleep -Seconds ($every * 60) }
