@echo off
rem Arrete et retire la synchronisation automatique
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\SWISSLOG-Web-Sync.vbs" 2>nul
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*SWISSLOG-Web-Sync.ps1*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
echo Synchronisation automatique arretee et retiree.
pause
