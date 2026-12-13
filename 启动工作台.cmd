@echo off
setlocal
chcp 65001 >nul
if exist "%~dp0.qiyu-maintenance\pending.json" goto :online
if not exist "%~dp0runtime\release.json" where node.exe >nul 2>nul
if not exist "%~dp0runtime\release.json" if errorlevel 1 goto :online
if not exist "%~dp0Start-Studio.ps1" (
    echo [ERROR] Startup script is missing. Extract the entire ZIP before launching.
    pause
    exit /b 1
)
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0Start-Studio.ps1" %*
set "studio_exit=%errorlevel%"
if not "%studio_exit%"=="0" echo [ERROR] Qiyu Studio stopped with exit code %studio_exit%. See the error above.
pause
exit /b %studio_exit%

:online
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\Maintain-Studio.ps1" -Action install
if errorlevel 1 pause
exit /b %errorlevel%
