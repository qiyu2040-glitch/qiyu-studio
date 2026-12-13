@echo off
setlocal
chcp 65001 >nul
if exist "%~dp0.qiyu-maintenance\pending.json" goto :online
if not exist "%~dp0runtime\release.json" goto :online
echo ============================================================
echo   Qiyu Studio Setup ^(Windows x64^)
echo ============================================================
echo.

if not exist "%~dp0scripts\Initialize-Studio.ps1" (
    echo [ERROR] Setup script is missing. Extract the entire ZIP before installing.
    pause
    exit /b 1
)

"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\Initialize-Studio.ps1"
set "studio_exit=%errorlevel%"
if not "%studio_exit%"=="0" goto :fail

if not exist "%~dp0.env" (
    if exist "%~dp0.env.example" (
        copy /Y "%~dp0.env.example" "%~dp0.env" >nul
        echo [SETUP] Created .env from .env.example.
    )
)

echo.
echo ============================================================
echo   Setup complete. Run the Qiyu Studio launcher from this folder.
echo   Default address: http://127.0.0.1:3090
echo ============================================================
pause
exit /b 0

:fail
echo.
echo [ERROR] Setup stopped with exit code %studio_exit%. See the error above.
pause
exit /b %studio_exit%

:online
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\Maintain-Studio.ps1" -Action install
if errorlevel 1 pause
exit /b %errorlevel%
