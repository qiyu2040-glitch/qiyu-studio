@echo off
chcp 65001 >nul
echo ============================================================
echo   Qiyu Studio — 一键安装依赖与前端构建 (Node.js 18+)
echo ============================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
    echo [错误] 未检测到 Node.js，请先安装 Node.js 18 或更高版本：https://nodejs.org/
    pause
    exit /b 1
)

if not exist "%~dp0.env" (
    if exist "%~dp0.env.example" (
        copy /Y "%~dp0.env.example" "%~dp0.env" >nul
        echo [已创建] .env 配置文件（请按需填入你的 COMFYUI_DIR 与 COMFY_MODELS_ROOT，若已手动开启 ComfyUI 可留空）
    )
)

echo.
echo [1/3] 安装后端依赖 (server)...
call npm --prefix "%~dp0server" install
if errorlevel 1 goto :fail

echo.
echo [2/3] 安装前端依赖 (web)...
call npm --prefix "%~dp0web" install
if errorlevel 1 goto :fail

echo.
echo [3/3] 编译前端界面 (web/dist)...
call npm --prefix "%~dp0web" run build
if errorlevel 1 goto :fail

echo.
echo ============================================================
echo   安装完成！双击「启动工作台.cmd」即可启动 Qiyu Studio
echo   访问地址：http://127.0.0.1:3090
echo ============================================================
pause
exit /b 0

:fail
echo.
echo [失败] 安装或编译过程中出现错误，请检查网络连接或 Node.js 版本。
pause
exit /b 1
