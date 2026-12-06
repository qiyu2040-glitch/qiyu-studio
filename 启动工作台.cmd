@echo off
setlocal
chcp 65001 >nul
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
