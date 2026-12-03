@echo off
rem Synchronisation automatique : demarre a chaque ouverture de session Windows (dossier Demarrage, sans droits administrateur),
rem puis synchronise toutes les X minutes (config.json). Fenetre cachee ; journal dans journal.txt.
set "PS=%WINDIR%\SysWOW64\WindowsPowerShell\v1.0\powershell.exe"
set "VBS=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\SWISSLOG-Web-Sync.vbs"
> "%VBS%" echo CreateObject("Wscript.Shell").Run """%PS%"" -NoProfile -ExecutionPolicy Bypass -File ""%~dp0SWISSLOG-Web-Sync.ps1""", 0, False
wscript "%VBS%"
echo.
echo Synchronisation automatique installee et demarree.
echo Elle redemarrera a chaque ouverture de session Windows.
echo Journal : %~dp0journal.txt
pause
