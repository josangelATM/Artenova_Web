@echo off
powershell.exe -NoLogo -NoProfile -File "%~dp0Token-segunda-PC.ps1"
if errorlevel 1 pause
