# SWISSLOG Web — synchronisation avec Swisslog sur le PC (Windows)
#  - PC -> en ligne : les nouveaux QSO de la base Swisslog (.mdb) sont envoyés au log en ligne (sans doublon)
#  - en ligne -> PC : les QSO faits dans le log en ligne arrivent dans un fichier ADIF à importer dans Swisslog
#  - statuts : les cases QSL / LoTW / eQSL cochées dans Swisslog (et les envois Club Log…) sont reprises par les QSO déjà en ligne
#  - LoTW : les QSO préparés par le log en ligne sont signés et envoyés avec TQSL de ce PC, puis marqués « LOTW envoyé »
#  - mise à jour : le programme se met à jour tout seul quand le serveur en a une version plus récente
# Réglages : config.json (même dossier). Journal : journal.txt. État : etat.json (dernier QSO envoyé).
# Lancement : Synchroniser-maintenant.cmd (une fois) ou Installer-synchro-automatique.cmd (toutes les X minutes).
param([switch]$Once)
$AGENT = '4'   # version du programme (comparée à celle du serveur)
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
      Log ("  " + $done + " / " + $total + " : " + $r.added + " ajoutés, " + $r.skipped + " déjà présents" + $(if ($r.modes) { " (" + $r.modes + " modes précisés)" } else { "" }) + $(if ($r.bad) { ", " + $r.bad + " illisibles" } else { "" }))
      if ($part.Count -lt 1000) { break }
    }
    return $sent
  } finally { $cn.Close() }
}

# ---------------------------------------------------------------- statuts PC -> en ligne (QSL, LoTW, eQSL, Club Log… des QSO déjà en ligne)
# On n'envoie que les QSO dont un statut a changé depuis le dernier envoi (signature gardée en mémoire) :
#  - à chaque passage : les QSO récents (date du QSO ou date d'envoi / de réception de moins de 3 jours) ;
#  - une fois par jour : tout le log, par paquets de 1000.
$script:sigs = @{}
$SIGF = @('L_QSL_SEND', 'L_QSL_RECEIVED', 'L_QSL_ACTION', 'L_LOTW_SENT', 'L_LOTW_RECEIVED', 'L_LOTW_Status', 'L_eQSL_SENT', 'L_eQSL_RECEIVED', 'L_eQSL_Status',
  'L_QSL_Send_date', 'L_QSL_RECEIVED_date', 'L_LOTW_Send_date', 'L_LOTW_RECEIVED_date', 'L_eQSL_Send_date', 'L_eQSL_RECEIVED_date',
  'L_CLUBLOG_QSO_UPLOAD_STATUS', 'L_HRDLOG_QSO_UPLOAD_STATUS', 'L_QRZCOM_QSO_UPLOAD_STATUS', 'L_HAMQTH_QSO_UPLOAD_STATUS', 'L_HAMLOG_QSO_UPLOAD_STATUS')
function Sig($r) { $a = foreach ($f in $SIGF) { [string]$r[$f] }; return ($a -join '|') }
function Send-Status($cn, $rows, $bands, $modes, $myqth) {
  $chg = New-Object System.Collections.Generic.List[object]
  foreach ($r in $rows) { $k = [int]$r['L_QSONR']; if ($script:sigs[$k] -ne (Sig $r)) { $chg.Add($r) } }
  if ($chg.Count -eq 0) { return $null }
  $ids = @($chg | ForEach-Object { $_['L_QTHID'] } | Where-Object { $_ -ne $null } | Sort-Object -Unique)
  $pq = New-Object System.Collections.Generic.List[object]
  for ($k = 0; $k -lt $ids.Count; $k += 300) {
    $chunk = $ids[$k..([Math]::Min($k + 299, $ids.Count - 1))] -join ','
    if ($chunk) { foreach ($x in (Query $cn ('SELECT * FROM PQTH WHERE P_QTHID IN (' + $chunk + ')'))) { $pq.Add($x) } }
  }
  $res = Post-Json '/api/sync/status' @{ logbook = $chg; pqth = $pq; bands = $bands; modes = $modes; myqth = $myqth }
  foreach ($r in $chg) { $script:sigs[[int]$r['L_QSONR']] = (Sig $r) }
  return $res
}
function Status {
  $st = Load-State
  $cn = Open-Mdb
  try {
    $bands = Query $cn 'SELECT * FROM BANDS'; $modes = Query $cn 'SELECT * FROM MODES'; $myqth = Query $cn 'SELECT * FROM MYQTH'
    $today = (Get-Date).ToString('yyyy-MM-dd')
    if ([string]$st.lastStatusDay -ne $today) {
      # une fois par jour (et au premier passage) : tout le log
      Log "Statuts : comparaison de tout le log avec le log en ligne (une fois par jour, quelques minutes)…"
      $last = 0; $upd = 0; $n = 0
      while ($true) {
        $part = Query $cn ('SELECT TOP 1000 * FROM LOGBOOK WHERE L_QSONR > ' + $last + ' ORDER BY L_QSONR')
        if ($part.Count -eq 0) { break }
        $r = Send-Status $cn $part $bands $modes $myqth; if ($r) { $upd += [int]$r.updated }
        $n += $part.Count; $last = [int]$part[$part.Count - 1]['L_QSONR']
        if ($n % 10000 -eq 0) { Log ("  statuts : " + $n + " QSO comparés (" + $upd + " mis à jour en ligne)…") }
        if ($part.Count -lt 1000) { break }
      }
      Log ("Statuts : tout le log comparé (" + $n + " QSO), " + $upd + " QSO mis à jour en ligne (QSL / LoTW / eQSL / Club Log…)")
      $st = Load-State; $st | Add-Member -NotePropertyName lastStatusDay -NotePropertyValue $today -Force; Save-State $st
      return
    }
    # à chaque passage : les QSO récents
    $d = (Get-Date).AddDays(-3).ToString('yyyy-MM-dd')
    $w = @('L_DATE', 'L_LOTW_Send_date', 'L_LOTW_RECEIVED_date', 'L_eQSL_Send_date', 'L_eQSL_RECEIVED_date', 'L_QSL_Send_date', 'L_QSL_RECEIVED_date') | ForEach-Object { $_ + ' >= #' + $d + '#' }
    try { $rows = Query $cn ('SELECT TOP 3000 * FROM LOGBOOK WHERE ' + ($w -join ' OR ')) }
    catch { $rows = Query $cn ('SELECT TOP 3000 * FROM LOGBOOK WHERE L_DATE >= #' + $d + '#') }
    $r = Send-Status $cn $rows $bands $modes $myqth
    if ($r -and [int]$r.updated -gt 0) { Log ("Statuts : " + $r.updated + " QSO mis à jour en ligne (QSL / LoTW / eQSL / Club Log…)") }
  } finally { $cn.Close() }
}

# ---------------------------------------------------------------- en ligne -> PC
function Pull {
  $r = Invoke-RestMethod -Uri ($base + '/api/sync/pull') -Method Get -Headers $headers -TimeoutSec 300
  $script:serverAgent = $r.agent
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

# ---------------------------------------------------------------- LoTW : signature et envoi avec TQSL de ce PC
function Find-Tqsl {
  foreach ($t in @([string]$conf.tqsl, "${env:ProgramFiles(x86)}\TrustedQSL\tqsl.exe", "$env:ProgramFiles\TrustedQSL\tqsl.exe", 'C:\Program Files (x86)\TrustedQSL\tqsl.exe', 'C:\Program Files\TrustedQSL\tqsl.exe')) {
    if ($t -and (Test-Path $t)) { return $t } }
  return $null
}
$TQSL_CODES = @{ 0 = 'envoi réussi'; 1 = 'annulé'; 2 = 'refusé par LoTW'; 3 = 'réponse inattendue de LoTW'; 4 = 'erreur TQSL (certificat, mot de passe ?)'; 5 = 'erreur de la bibliothèque TQSL'; 6 = 'fichier illisible'; 7 = 'fichier de sortie impossible'; 8 = 'aucun QSO à envoyer (tous déjà envoyés ou hors des dates du certificat)'; 9 = 'envoi réussi (certains QSO déjà envoyés ou hors des dates : ignorés)'; 10 = 'ligne de commande invalide'; 11 = 'connexion à LoTW impossible' }
function Lotw {
  $r = Invoke-RestMethod -Uri ($base + '/api/sync/lotw') -Method Get -Headers $headers -TimeoutSec 300
  if ($r.msg) { Log ("LoTW : " + $r.msg) }
  if (-not $r.files -or $r.files.Count -eq 0) { return }
  $tq = Find-Tqsl
  if (-not $tq) { Log "LoTW : TQSL introuvable sur ce PC (installez TrustedQSL, ou mettez son chemin dans « tqsl » de config.json)"; return }
  $dir = Join-Path $here 'lotw'; New-Item -ItemType Directory -Force -Path $dir | Out-Null
  foreach ($f in $r.files) {
    $file = Join-Path $dir ('lotw-' + ($f.station -replace '[^\w-]', '_') + '-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.adi')
    [IO.File]::WriteAllText($file, [string]$f.adif, (New-Object Text.UTF8Encoding($false)))
    Log ("LoTW : " + $f.n + " QSO à signer et envoyer (lieu de station " + $f.station + ")…")
    $targs = '-x -d -q -u -a compliant'
    if ($f.station) { $targs += ' -l "' + $f.station + '"' }
    if ($conf.tqslMotDePasse) { $targs += ' -p "' + $conf.tqslMotDePasse + '"' }
    $targs += ' "' + $file + '"'
    $p = Start-Process -FilePath $tq -ArgumentList $targs -Wait -PassThru -WindowStyle Hidden
    $code = [int]$p.ExitCode; $txt = $TQSL_CODES[$code]; if (-not $txt) { $txt = 'code ' + $code }
    $a = Post-Json '/api/sync/lotw/ack' @{ token = $f.token; code = $code; msg = $txt }
    Log ("LoTW : TQSL " + $code + " — " + $txt + $(if ($a.marked) { " ; " + $a.marked + " QSO marqués « LOTW envoyé »" } else { "" }))
  }
}

# ---------------------------------------------------------------- mise à jour automatique du programme
function Self-Update($ver) {
  if (-not $ver -or [int]$ver -le [int]$AGENT) { return $false }
  $new = Invoke-RestMethod -Uri ($base + '/api/sync/agentfile') -Method Get -Headers $headers -TimeoutSec 120
  if (-not $new -or ([string]$new).Length -lt 1000) { return $false }
  [IO.File]::WriteAllText($PSCommandPath, [string]$new, (New-Object Text.UTF8Encoding($true)))
  Log ("Programme mis à jour (version " + $AGENT + " -> " + $ver + ")")
  return $true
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
  try { Status } catch { Log ("ERREUR statuts : " + (ErrText $_)) }
  try { Lotw } catch { Log ("ERREUR LoTW : " + (ErrText $_)) }
}
$script:serverAgent = $null
# nouvelle version sur le serveur : remplacée, puis relancée (en automatique) pour la prendre tout de suite
function Check-Update {
  try {
    if (Self-Update $script:serverAgent) {
      if (-not $Once) { $ps = [Diagnostics.Process]::GetCurrentProcess().MainModule.FileName
        Start-Process -FilePath $ps -ArgumentList ('-NoProfile -ExecutionPolicy Bypass -File "' + $PSCommandPath + '"') -WindowStyle Hidden; exit }
    }
  } catch { Log ("Mise à jour du programme impossible : " + (ErrText $_)) }
}

Log ("Synchronisation avec " + $base + ($(if ($Once) { " (une fois)" } else { " toutes les $every minutes" })))
if ($Once) { Cycle; Check-Update; exit }
while ($true) { Cycle; Check-Update; Start-Sleep -Seconds ($every * 60) }
