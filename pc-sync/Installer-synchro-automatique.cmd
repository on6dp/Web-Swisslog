@echo off
rem Synchronisation automatique de CE dossier : demarre a chaque ouverture de session Windows (dossier Demarrage, sans droits administrateur),
rem puis synchronise toutes les X minutes (config.json). Fenetre cachee ; journal dans journal.txt.
rem Un dossier par carnet (SWISSLOG-Web-Sync-OP0P, SWISSLOG-Web-Sync-ON5VL...) : chaque synchro a son propre lanceur, elles tournent cote a cote.
for %%I in ("%~dp0.") do set "N=%%~nxI"
set "PS=%WINDIR%\SysWOW64\WindowsPowerShell\v1.0\powershell.exe"
set "SU=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
set "VBS=%SU%\%N%.vbs"
> "%VBS%" echo CreateObject("Wscript.Shell").Run """%PS%"" -NoProfile -ExecutionPolicy Bypass -File ""%~dp0SWISSLOG-Web-Sync.ps1""", 0, False
wscript "%VBS%"
echo.
echo Synchronisation automatique installee et demarree (%N%).
echo Elle redemarrera a chaque ouverture de session Windows.
echo Journal : %~dp0journal.txt
pause
