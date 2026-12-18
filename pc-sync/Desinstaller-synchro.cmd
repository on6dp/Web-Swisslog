@echo off
rem Arrete et retire la synchronisation automatique de CE dossier seulement (les autres carnets continuent)
for %%I in ("%~dp0.") do set "N=%%~nxI"
set "SU=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
del "%SU%\%N%.vbs" 2>nul
set "P=%~dp0SWISSLOG-Web-Sync.ps1"
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.ToLower().Contains($env:P.ToLower()) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
echo Synchronisation automatique de %N% arretee et retiree.
pause
