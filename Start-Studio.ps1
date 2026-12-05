#Requires -Version 5.1
<#
.SYNOPSIS
    One-Click Launcher for Qiyu Studio (Local ComfyUI v0.45.0+ + Backend Server + Web UI)
#>
param(
    [switch]$SkipComfyUI,
    [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path

# Load optional root .env file into current process environment
$envFile = Join-Path $root ".env"
if (Test-Path $envFile) {
    Get-Content $envFile -Encoding UTF8 | ForEach-Object {
        $line = $_.Trim()
        if ($line -and -not $line.StartsWith("#")) {
            $eq = $line.IndexOf("=")
            if ($eq -gt 0) {
                $k = $line.Substring(0, $eq).Trim()
                $v = $line.Substring($eq + 1).Trim().Trim('"').Trim("'")
                if ($k -and [string]::IsNullOrEmpty([Environment]::GetEnvironmentVariable($k, "Process"))) {
                    [Environment]::SetEnvironmentVariable($k, $v, "Process")
                }
            }
        }
    }
}

$studioPort = if ($env:PORT) { $env:PORT } else { "3090" }
$studioUrl = "http://127.0.0.1:$studioPort"

Write-Host "=== Qiyu Studio · 本地 ComfyUI + MiniMax H3 无限画布长视频工作台 ===" -ForegroundColor Cyan

# 1. Start local ComfyUI if COMFYUI_DIR is configured and not already listening (auto-reuses 8189/8000/8188/8190!)
if (-not $SkipComfyUI) {
    $comfyUp = $false
    foreach ($p in @(8189, 8000, 8188, 8190)) {
        try {
            $r = Invoke-WebRequest -Uri "http://127.0.0.1:$p/system_stats" -TimeoutSec 2 -UseBasicParsing
            if ($r.StatusCode -eq 200) {
                Write-Host "[OK] 检测到本地 ComfyUI 已运行: http://127.0.0.1:$p（自动复用）" -ForegroundColor Green
                $comfyUp = $true
                break
            }
        } catch {}
    }
    if (-not $comfyUp) {
        $comfyDir = $env:COMFYUI_DIR
        $pyExe = $env:COMFYUI_PYTHON
        if ($comfyDir -and (-not $pyExe)) {
            foreach ($cand in @(
                (Join-Path $comfyDir "venv\Scripts\python.exe"),
                (Join-Path $comfyDir ".venv\Scripts\python.exe"),
                (Join-Path $comfyDir "..\python_embeded\python.exe")
            )) {
                if (Test-Path $cand) { $pyExe = $cand; break }
            }
        }
        $extraCfg = Join-Path $root "config\extra_model_paths.yaml"
        $outDir = Join-Path $root "data\comfy_output"
        $inDir = Join-Path $root "data\comfy_input"
        New-Item -ItemType Directory -Force -Path $outDir, $inDir | Out-Null

        if ($comfyDir -and $pyExe -and (Test-Path (Join-Path $comfyDir "main.py")) -and (Test-Path $pyExe)) {
            Write-Host "[START] 正在启动本地 ComfyUI (端口 8189 · 动态显存防卡死调优)..." -ForegroundColor Yellow
            $comfyArgs = @(
                "-s", "main.py",
                "--listen", "127.0.0.1",
                "--port", "8189",
                "--vram-headroom", "2.5",
                "--disable-nvml-pressure",
                "--reserve-vram", "1.5",
                "--async-offload", "2",
                "--preview-method", "none",
                "--output-directory", $outDir,
                "--input-directory", $inDir
            )
            if (Test-Path $extraCfg) {
                $comfyArgs += @("--extra-model-paths-config", $extraCfg)
            }
            Start-Process -FilePath $pyExe -WorkingDirectory $comfyDir -ArgumentList $comfyArgs -WindowStyle Minimized
        } else {
            Write-Host "[INFO] 未检测到运行中的 ComfyUI 且未在 .env 中配置 COMFYUI_DIR；工作台界面将照常启动，手动启动你的 ComfyUI (8188/8189) 后会自动连接。" -ForegroundColor Yellow
        }
    }
}

# 2. Auto-install dependencies & build frontend if missing
if (-not (Test-Path (Join-Path $root "server\node_modules"))) {
    Write-Host "[SETUP] 首次运行，正在安装后端依赖..." -ForegroundColor Yellow
    Push-Location (Join-Path $root "server")
    npm.cmd install
    Pop-Location
}
$distIdx = Join-Path $root "web\dist\index.html"
if (-not (Test-Path $distIdx)) {
    Push-Location (Join-Path $root "web")
    if (-not (Test-Path (Join-Path $root "web\node_modules"))) {
        Write-Host "[SETUP] 首次运行，正在安装前端依赖..." -ForegroundColor Yellow
        npm.cmd install
    }
    Write-Host "[BUILD] 首次运行正在构建前端界面..." -ForegroundColor Yellow
    npm.cmd run build
    Pop-Location
}

# 3. Start Backend Server (or reuse if already running!)
$studioUp = $false
try {
    $sr = Invoke-WebRequest -Uri "$studioUrl/api/comfy/status" -TimeoutSec 2 -UseBasicParsing
    if ($sr.StatusCode -eq 200) { $studioUp = $true }
} catch {}

if ($studioUp) {
    Write-Host "[OK] Qiyu Studio 已在运行: $studioUrl（直接打开浏览器）" -ForegroundColor Green
    if (-not $NoBrowser) {
        Start-Process $studioUrl
    }
    exit 0
}

Write-Host "[START] 启动 Qiyu Studio 服务: $studioUrl" -ForegroundColor Green
if (-not $NoBrowser) {
    Start-Job -ScriptBlock {
        param($url)
        Start-Sleep -Seconds 2
        Start-Process $url
    } -ArgumentList $studioUrl | Out-Null
}

Set-Location (Join-Path $root "server")
node src/index.js
