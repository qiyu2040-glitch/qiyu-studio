@echo off
setlocal
chcp 65001 >nul
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\Maintain-Studio.ps1" -Action repair
if errorlevel 1 pause
