#Requires -Version 5.1
<#
.SYNOPSIS
    Silent Desktop App Launcher for Qiyu Studio
    Starts local ComfyUI (if configured in .env) + Studio Server silently with log files,
    then opens a dedicated frameless Chrome/Edge standalone desktop app window.
#>
param(
    [switch]$SkipComfyUI,
    [switch]$NoWindow
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$logsDir = Join-Path $root "data\logs"
$profileDir = Join-Path $root "data\app_profile"
New-Item -ItemType Directory -Force -Path $logsDir, $profileDir | Out-Null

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
$appUrl = "http://127.0.0.1:$studioPort"
$healthUrl = "$appUrl/api/health"

$comfyLog = Join-Path $logsDir "comfyui.log"
$comfyErr = Join-Path $logsDir "comfyui_err.log"
$studioLog = Join-Path $logsDir "studio.log"
$studioErr = Join-Path $logsDir "studio_err.log"
$launcherErr = Join-Path $logsDir 'launcher_err.log'

try {
    & (Join-Path $root 'scripts\Initialize-Studio.ps1')
    Set-Content -LiteralPath $launcherErr -Value '' -Encoding UTF8
} catch {
    Set-Content -LiteralPath $launcherErr -Value $_.Exception.Message -Encoding UTF8
    throw
}

# 1. Start local ComfyUI silently on 8189 (if COMFYUI_DIR is configured and not already listening)
if (-not $SkipComfyUI) {
    $comfyUp = $false
    foreach ($p in @(8189, 8000, 8188, 8190)) {
        try {
            $r = Invoke-WebRequest -Uri "http://127.0.0.1:$p/system_stats" -TimeoutSec 2 -UseBasicParsing
            if ($r.StatusCode -eq 200) { $comfyUp = $true; break }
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
            Start-Process -FilePath $pyExe -WorkingDirectory $comfyDir -WindowStyle Hidden `
                -RedirectStandardOutput $comfyLog -RedirectStandardError $comfyErr `
                -ArgumentList $comfyArgs
        }
    }
}

# 2. Start Studio Node Backend silently if not already listening
$studioUp = $false
try {
    $health = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 2 -UseBasicParsing
    $studioUp = $health.ok -and $health.service -eq 'LibTV H3 Studio Server'
} catch {}

if (-not $studioUp) {
    $nodeExe = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
    if (-not $nodeExe) { $nodeExe = "node.exe" }
    $studioProcess = Start-Process -FilePath $nodeExe -WorkingDirectory (Join-Path $root "server") -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput $studioLog -RedirectStandardError $studioErr `
        -ArgumentList @("src/index.js")

    for ($i = 0; $i -lt 24; $i++) {
        if ($studioProcess.HasExited) { break }
        Start-Sleep -Milliseconds 500
        try {
            $health = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 2 -UseBasicParsing
            if ($health.ok -and $health.service -eq 'LibTV H3 Studio Server') {
                $studioUp = $true
                break
            }
        } catch {}
    }
}

if (-not $studioUp) {
    $message = "Qiyu Studio did not start at $appUrl. See $studioErr for backend errors."
    Set-Content -LiteralPath $launcherErr -Value $message -Encoding UTF8
    throw $message
}

# 3. Launch dedicated frameless desktop application window (Chrome preferred, Edge fallback)
if (-not $NoWindow) {
    $browserExe = $null
    foreach ($cand in @(
        "C:\Program Files\Google\Chrome\Application\chrome.exe",
        "C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        "C:\Program Files\Microsoft\Edge\Application\msedge.exe"
    )) {
        if (Test-Path $cand) { $browserExe = $cand; break }
    }

    if ($browserExe) {
        Start-Process -FilePath $browserExe -ArgumentList @(
            "--app=$appUrl",
            ('--user-data-dir="{0}"' -f $profileDir),
            "--window-size=1520,920",
            "--no-first-run",
            "--no-default-browser-check"
        )
    } else {
        Start-Process $appUrl
    }
}
