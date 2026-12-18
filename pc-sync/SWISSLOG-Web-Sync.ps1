# SWISSLOG Web — synchronisation avec Swisslog sur le PC (Windows)
#  - PC -> en ligne : les nouveaux QSO de la base Swisslog (.mdb) sont envoyés au log en ligne (sans doublon)
#  - en ligne -> PC : les QSO faits dans le log en ligne arrivent dans un fichier ADIF à importer dans Swisslog
#  - statuts : les cases QSL / LoTW / eQSL cochées dans Swisslog (et les envois Club Log…) sont reprises par les QSO déjà en ligne
#  - confirmations : les QSL LoTW / eQSL reçues par le log en ligne sont cochées aussi dans la base Swisslog (copie de sécurité de la base avant, une fois par jour)
#  - LoTW : les QSO préparés par le log en ligne sont signés et envoyés avec TQSL de ce PC, puis marqués « LOTW envoyé »
#  - mise à jour : le programme se met à jour tout seul quand le serveur en a une version plus récente
# Réglages : config.json (même dossier). Journal : journal.txt. État : etat.json (dernier QSO envoyé).
# Lancement : Synchroniser-maintenant.cmd (une fois) ou Installer-synchro-automatique.cmd (toutes les X minutes).
param([switch]$Once)
$AGENT = '17'   # version du programme (comparée à celle du serveur)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$logFile = Join-Path $here 'journal.txt'
$stateFile = Join-Path $here 'etat.json'
function Log([string]$m) {
  $l = (Get-Date).ToString('dd/MM/yyyy HH:mm:ss') + '  ' + $m   # date à l'européenne (JJ/MM/AAAA)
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
# date « AAAA-MM-JJ », « AAAAMMJJ » ou « AAAA-MM-JJTHH… » -> [datetime] (date seule) ; $null si illisible
function PDate($s) { $x = ([string]$s) -replace '[^0-9]', ''; if ($x.Length -lt 8) { return $null }
  try { return [datetime]::ParseExact($x.Substring(0, 8), 'yyyyMMdd', [Globalization.CultureInfo]::InvariantCulture) } catch { return $null } }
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
  # Lecture légère pour ne pas ralentir Swisslog qui utilise la base en réseau (PC 2) :
  # à chaque passage, les 500 derniers QSO + une tranche de 3000 QSO du log, à tour de rôle
  # (tout le log est revu en quelques heures) ; seulement par le N° de QSO (indexé), jamais de lecture complète d'un coup.
  $st = Load-State
  $cn = Open-Mdb
  try {
    $bands = Query $cn 'SELECT * FROM BANDS'; $modes = Query $cn 'SELECT * FROM MODES'; $myqth = Query $cn 'SELECT * FROM MYQTH'
    $upd = 0
    $rows = Query $cn 'SELECT TOP 500 * FROM LOGBOOK ORDER BY L_QSONR DESC'
    $r = Send-Status $cn $rows $bands $modes $myqth; if ($r) { $upd += [int]$r.updated }
    $cur = 0; if ($st.statusCursor) { $cur = [int]$st.statusCursor }
    $part = Query $cn ('SELECT TOP 3000 * FROM LOGBOOK WHERE L_QSONR > ' + $cur + ' ORDER BY L_QSONR')
    if ($part.Count -gt 0) {
      $r = Send-Status $cn $part $bands $modes $myqth; if ($r) { $upd += [int]$r.updated }
      $cur = [int]$part[$part.Count - 1]['L_QSONR']
    }
    $tour = [int]$st.statusTour + $upd
    if ($part.Count -lt 3000) { Log ("Statuts : tout le log a été revu (" + $tour + " QSO mis à jour en ligne pendant ce tour)"); $cur = 0; $tour = 0 }
    elseif ($upd -gt 0) { Log ("Statuts : " + $upd + " QSO mis à jour en ligne (QSL / LoTW / eQSL / Club Log…)") }
    $st = Load-State
    $st | Add-Member -NotePropertyName statusCursor -NotePropertyValue $cur -Force
    $st | Add-Member -NotePropertyName statusTour -NotePropertyValue $tour -Force
    Save-State $st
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

# ---------------------------------------------------------------- confirmations en ligne -> PC
# Les QSL LoTW / eQSL reçues par le log en ligne sont cochées dans la base Swisslog (L_LOTW_RECEIVED / L_eQSL_RECEIVED et leur date).
# Seulement ces champs (et le statut « Confirmed », comme Swisslog), seulement s'ils ne sont pas déjà remplis ; QSO retrouvé par indicatif, date, bande et heure (30 min au plus).
# Avant la 1re écriture du jour : copie de la base dans le dossier copies-base (les 5 dernières sont gardées).
# Pour ne jamais écrire dans la base : "ecrireConfirmations": false dans config.json.
# Attention : PowerShell ne distingue pas les majuscules dans les noms de variables ($cn = $CN, $t = $T) : noms tous différents ici.
function Backup-Mdb {
  $mdb = [string]$conf.baseSwisslog; $dir = Join-Path $here 'copies-base'; New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $f = Join-Path $dir ((Split-Path $mdb -Leaf) + '.' + (Get-Date -Format 'yyyyMMdd') + '.bak')
  if (Test-Path $f) { return }
  $src = [IO.File]::Open($mdb, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
  try { $dst = [IO.File]::Create($f); try { $src.CopyTo($dst) } finally { $dst.Close() } } finally { $src.Close() }
  Log ("Copie de sécurité de la base Swisslog : " + $f)
  Get-ChildItem $dir -Filter '*.bak' | Sort-Object LastWriteTime -Descending | Select-Object -Skip 5 | Remove-Item -Force -ErrorAction SilentlyContinue
}
function ColType($cn, [string]$col) {
  try { $cmd = $cn.CreateCommand(); $cmd.CommandText = "SELECT TOP 1 [$col] FROM LOGBOOK"; $rd = $cmd.ExecuteReader(); try { return $rd.GetFieldType(0) } finally { $rd.Close() } }
  catch { Log ("  colonne " + $col + " illisible : " + $_.Exception.Message); return $null }
}
function Yes($v) { return ($v -eq 1 -or $v -eq -1 -or $v -eq $true -or ([string]$v -match '^(y|yes|true|oui|-1|1)$')) }
function Secs([string]$t) { $d = ($t -replace '^\d{4}-\d\d-\d\d ', '') -replace '[^0-9]', ''; $d = $d.PadRight(6, '0'); return [int]$d.Substring(0, 2) * 3600 + [int]$d.Substring(2, 2) * 60 + [int]$d.Substring(4, 2) }
function Confirms {
  if ($conf.ecrireConfirmations -eq $false) { return }
  $r = Invoke-RestMethod -Uri ($base + '/api/sync/confirms') -Method Get -Headers $headers -TimeoutSec 120
  if (-not $r.list -or @($r.list).Count -eq 0) { return }
  $todo = @($r.list | Where-Object { -not $_.gone })
  $done = New-Object System.Collections.Generic.List[object]; $missing = New-Object System.Collections.Generic.List[object]; $set = 0; $already = 0; $miss = 0; $diag = 0; $stset = 0
  foreach ($q in @($r.list | Where-Object { $_.gone })) { $done.Add(@{ id = $q.id; kind = $q.kind }) }
  if ($todo.Count -gt 0) {
    Backup-Mdb
    $cn = Open-Mdb
    try {
      $bands = @{}; foreach ($b in (Query $cn 'SELECT * FROM BANDS')) { $bands[[string]$b['BANDID']] = ([string]$b['BAND']).ToLower().Trim() }
      # noms réels des colonnes (lus dans la base : l'écriture peut varier d'une version de Swisslog à l'autre)
      $cols = @(); try { $sc = $cn.GetSchema('Columns', [string[]]@($null, $null, 'LOGBOOK', $null)); $cols = @($sc.Rows | ForEach-Object { [string]$_['COLUMN_NAME'] }) } catch {}
      if ($cols.Count -eq 0) { $rd0 = $cn.CreateCommand(); $rd0.CommandText = 'SELECT TOP 1 * FROM LOGBOOK'; $r0 = $rd0.ExecuteReader(); try { $cols = @(for ($i = 0; $i -lt $r0.FieldCount; $i++) { $r0.GetName($i) }) } finally { $r0.Close() } }
      $colMap = @{}
      foreach ($k in @('LOTW', 'eQSL')) {
        $colMap[$k + '_y'] = @($cols | Where-Object { $_ -match ('^L_' + $k + '_?(QSL_?)?(RECEIVED|RCVD|RECV)$') })[0]
        $colMap[$k + '_d'] = @($cols | Where-Object { $_ -match ('^L_' + $k + '_?(QSL_?)?(RECEIVED|RCVD|RECV)_?DATE$') -or $_ -match ('^L_' + $k + '_?QSLRDATE$') })[0]
        $colMap[$k + '_s'] = @($cols | Where-Object { $_ -match ('^L_' + $k + '_?STATUS$') })[0]
      }
      $types = @{}; foreach ($k in @('LOTW', 'eQSL')) { foreach ($x in @('_y', '_d', '_s')) { if ($colMap[$k + $x]) { $types[$colMap[$k + $x]] = ColType $cn $colMap[$k + $x] } } }
      # valeur que Swisslog écrit lui-même dans la case « reçue » (vu dans une base Swisslog 5) : LoTW = 1 (la croix n'apparaît pas avec -1), eQSL = -1
      # (une case Oui/Non d'Access est True / False)
      $yesVal = @{}
      foreach ($k in @('LOTW', 'eQSL')) { $fyk = $colMap[$k + '_y']; if (-not $fyk) { continue }
        $yesVal[$k] = $(if ($types[$fyk] -eq [bool]) { $true } elseif ($types[$fyk] -eq [string]) { 'Y' } elseif ($k -eq 'LOTW') { 1 } else { -1 }) }
      if (-not $colMap['LOTW_y'] -or -not $colMap['eQSL_y']) { Log ("  colonnes LoTW / eQSL de LOGBOOK : " + ((@($cols | Where-Object { $_ -match 'lotw|eqsl' })) -join ', ')) }
      foreach ($q in $todo) {
        $kk = $(if ($q.kind -eq 'eqsl') { 'eQSL' } else { 'LOTW' }); $fy = $colMap[$kk + '_y']; $fd = $colMap[$kk + '_d']
        if (-not $fy -or -not $types[$fy]) { $miss++; $missing.Add(@{ id = $q.id; kind = $q.kind; why = ('colonne « reçue » ' + $kk + ' introuvable dans LOGBOOK') }); if ($diag -lt 1) { $diag++; Log ("  introuvable : colonne « reçue » " + $kk + " absente de LOGBOOK") }; continue }
        $d = PDate $q.date; if (-not $d) { $miss++; $missing.Add(@{ id = $q.id; kind = $q.kind; why = ('date du QSO illisible : ' + [string]$q.date) }); continue }
        $cmd = $cn.CreateCommand(); $cmd.CommandText = 'SELECT * FROM LOGBOOK WHERE L_CALL = ? AND L_DATE >= ? AND L_DATE < ?'
        [void]$cmd.Parameters.Add('c', [Data.OleDb.OleDbType]::VarWChar); $cmd.Parameters[0].Value = [string]$q.call
        [void]$cmd.Parameters.Add('d1', [Data.OleDb.OleDbType]::Date); $cmd.Parameters[1].Value = $d
        [void]$cmd.Parameters.Add('d2', [Data.OleDb.OleDbType]::Date); $cmd.Parameters[2].Value = $d.AddDays(1)
        $da = New-Object System.Data.OleDb.OleDbDataAdapter $cmd; $tbl = New-Object System.Data.DataTable; [void]$da.Fill($tbl)
        $best = $null; $bd = 99999; $qs = Secs ([string]$q.time)
        foreach ($row in $tbl.Rows) {
          $bn = $bands[[string]$row['L_BANDID']]; if ($q.band -and $bn -and $bn -ne [string]$q.band) { continue }
          $tv = $row['L_TIME']; if ($tv -is [datetime]) { $tv = $tv.ToString('HHmmss') }
          $dt = [Math]::Abs((Secs ([string]$tv)) - $qs); if ($dt -lt $bd) { $bd = $dt; $best = $row }
        }
        if (-not $best -or $bd -gt 1800) {
          $miss++
          $seen = @(foreach ($row in $tbl.Rows) { $tv = $row['L_TIME']; if ($tv -is [datetime]) { $tv = $tv.ToString('HH:mm:ss') }; $lv = $row['L_DATE']; if ($lv -is [datetime]) { $lv = $lv.ToString('dd/MM/yyyy') }
            ('[' + [string]$lv + ' ' + [string]$tv + ' bande ' + [string]$bands[[string]$row['L_BANDID']] + ' (id ' + [string]$row['L_BANDID'] + ')]') })
          $why = $(if ($tbl.Rows.Count -eq 0) { 'aucun QSO avec cet indicatif à cette date sur le PC' } else { [string]$tbl.Rows.Count + ' QSO sur le PC : ' + ($seen -join ' ') })
          $missing.Add(@{ id = $q.id; kind = $q.kind; why = $why })
          if ($diag -lt 5) { $diag++; Log ("  introuvable : " + $q.call + ' ' + $d.ToString('dd/MM/yyyy') + ' ' + ([string]$q.time -replace '^(\d\d)(\d\d)(\d\d)$', '$1:$2:$3') + ' ' + $q.band + ' -> ' + $why) }
          continue
        }
        # statut « Confirmed » (comme Swisslog après une confirmation LoTW / eQSL), s'il y a une colonne de statut en texte
        $fs = $colMap[$kk + '_s']; $setSt = ($fs -and $types[$fs] -eq [string] -and [string]$best[$fs] -ne 'Confirmed')
        $vy = $yesVal[$kk]; $curv = $best[$fy]
        # déjà cochée : LoTW seulement avec la valeur de Swisslog (1) ; eQSL avec toute valeur « oui »
        if ([string]$curv -eq [string]$vy -or ($kk -eq 'eQSL' -and (Yes $curv))) {
          if ($setSt) { $us = $cn.CreateCommand(); $us.CommandText = "UPDATE LOGBOOK SET [$fs] = ? WHERE L_QSONR = ?"; $ps1 = $us.Parameters.Add('s', [Data.OleDb.OleDbType]::VarWChar); $ps1.Value = 'Confirmed'
            $ps2 = $us.Parameters.Add('n', [Data.OleDb.OleDbType]::Integer); $ps2.Value = [int]$best['L_QSONR']; [void]$us.ExecuteNonQuery(); $stset++ }
          $already++; $done.Add(@{ id = $q.id; kind = $q.kind }); continue
        }
        # (une case LoTW remplie autrement, par ex. -1 au lieu de 1, est corrigée)
        $rd = PDate $q.qslrdate; if (-not $rd) { $rd = (Get-Date).Date }
        $u = $cn.CreateCommand()
        if ($fd -and $types[$fd]) {
          $u.CommandText = "UPDATE LOGBOOK SET [$fy] = ?, [$fd] = ? WHERE L_QSONR = ?"
          $p1 = $u.Parameters.Add('y', $(if ($vy -is [bool]) { [Data.OleDb.OleDbType]::Boolean } elseif ($vy -is [string]) { [Data.OleDb.OleDbType]::VarWChar } elseif ($vy -is [byte]) { [Data.OleDb.OleDbType]::UnsignedTinyInt } elseif ($vy -is [int16]) { [Data.OleDb.OleDbType]::SmallInt } else { [Data.OleDb.OleDbType]::Integer })); $p1.Value = $vy
          $p2 = $u.Parameters.Add('d', $(if ($types[$fd] -eq [datetime]) { [Data.OleDb.OleDbType]::Date } else { [Data.OleDb.OleDbType]::VarWChar })); $p2.Value = $(if ($types[$fd] -eq [datetime]) { $rd } else { $rd.ToString('yyyy-MM-dd') })
        } else {
          $u.CommandText = "UPDATE LOGBOOK SET [$fy] = ? WHERE L_QSONR = ?"
          $p1 = $u.Parameters.Add('y', $(if ($vy -is [bool]) { [Data.OleDb.OleDbType]::Boolean } elseif ($vy -is [string]) { [Data.OleDb.OleDbType]::VarWChar } elseif ($vy -is [byte]) { [Data.OleDb.OleDbType]::UnsignedTinyInt } elseif ($vy -is [int16]) { [Data.OleDb.OleDbType]::SmallInt } else { [Data.OleDb.OleDbType]::Integer })); $p1.Value = $vy
        }
        $p3 = $u.Parameters.Add('n', [Data.OleDb.OleDbType]::Integer); $p3.Value = [int]$best['L_QSONR']
        [void]$u.ExecuteNonQuery()
        if ($setSt) { $us = $cn.CreateCommand(); $us.CommandText = "UPDATE LOGBOOK SET [$fs] = ? WHERE L_QSONR = ?"; $ps1 = $us.Parameters.Add('s', [Data.OleDb.OleDbType]::VarWChar); $ps1.Value = 'Confirmed'
          $ps2 = $us.Parameters.Add('n', [Data.OleDb.OleDbType]::Integer); $ps2.Value = [int]$best['L_QSONR']; [void]$us.ExecuteNonQuery(); $stset++ }
        $set++; $done.Add(@{ id = $q.id; kind = $q.kind })
      }
    } finally { $cn.Close() }
  }
  $a = Post-Json '/api/sync/confirms/ack' @{ done = $done; missing = $missing; set = $set; already = $already; nmissing = $miss }
  if ($todo.Count -gt 0) { Log ("Confirmations en ligne -> Swisslog : " + $set + " cochée(s), " + $already + " déjà cochée(s)" + $(if ($stset -gt 0) { " (statut mis à « Confirmed » pour " + $stset + ")" } else { "" }) + ", " + $miss + " QSO introuvable(s) sur le PC" + $(if ([int]$a.waiting -gt 0) { " ; encore " + $a.waiting + " au prochain passage" } else { "" })) }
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
  try { Confirms } catch { Log ("ERREUR confirmations -> Swisslog : " + (ErrText $_)) }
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
# un seul exemplaire automatique par dossier (chaque carnet a son dossier : SWISSLOG-Web-Sync-OP0P…)
try { $mxName = 'Local\SWISSLOG-Web-Sync-' + (([BitConverter]::ToString([Security.Cryptography.SHA1]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($here.ToLower())))) -replace '-', '')
  $mx = New-Object System.Threading.Mutex($false, $mxName); $own = $false; try { $own = $mx.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $own = $true }
  if (-not $own) { Log 'Synchronisation automatique déjà en cours pour ce dossier : ce second exemplaire s''arrête.'; exit } } catch {}
while ($true) { Cycle; Check-Update; Start-Sleep -Seconds ($every * 60) }
