@echo off
setlocal
chcp 65001 >nul
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\Maintain-Studio.ps1" -Action install -PickFolder
if errorlevel 1 pause
