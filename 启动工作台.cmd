@echo off
chcp 65001 >nul
powershell -ExecutionPolicy Bypass -File "%~dp0Start-Studio.ps1"
pause
