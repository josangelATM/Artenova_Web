@echo off
powershell.exe -NoLogo -NoProfile -File "%~dp0Instalar.ps1"
if errorlevel 1 echo Instalacion interrumpida. Consulta LEEME.txt.
pause
