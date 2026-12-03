@echo off
rem Synchronise une fois Swisslog (PC) avec SWISSLOG Web
"%WINDIR%\SysWOW64\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0SWISSLOG-Web-Sync.ps1" -Once
pause
