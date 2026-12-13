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

$studioLog = Join-Path $logsDir "studio.log"
$studioErr = Join-Path $logsDir "studio_err.log"
$launcherErr = Join-Path $logsDir 'launcher_err.log'

try {
    . (Join-Path $root 'scripts\Studio-Environment.ps1')
    $appUrl = $studioUrl
    $studioUp = & (Join-Path $root 'scripts\Test-StudioBackend.ps1') -Root $root -Port $studioPort
    if (!$studioUp) { & (Join-Path $root 'scripts\Initialize-Studio.ps1') }
    Set-Content -LiteralPath $launcherErr -Value '' -Encoding UTF8
    $env:QIYU_AUTO_COMFY = if ($SkipComfyUI) { '0' } else { '1' }
} catch {
    Set-Content -LiteralPath $launcherErr -Value $_.Exception.Message -Encoding UTF8
    throw
}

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
            if ($health.ok -and $health.service -eq 'Qiyu Studio Server' -and $health.studioRoot -eq $root) {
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
    # Prevent accidental saved browser zoom (e.g. 25% UI chrome after stray Ctrl+Wheel) in dedicated app profile
    $prefPath = Join-Path $profileDir "Default\Preferences"
    if (Test-Path $prefPath) {
        try {
            $prefRaw = Get-Content -LiteralPath $prefPath -Raw -Encoding UTF8
            $prefObj = $prefRaw | ConvertFrom-Json
            if ($prefObj.partition -and $prefObj.partition.per_host_zoom_levels) {
                $changed = $false
                foreach ($prop in $prefObj.partition.per_host_zoom_levels.PSObject.Properties) {
                    $hostMap = $prop.Value
                    if ($hostMap -and $hostMap.PSObject.Properties['127.0.0.1']) {
                        $zl = $hostMap.'127.0.0.1'.zoom_level
                        if ($null -ne $zl -and [math]::Abs([double]$zl) -gt 0.05) {
                            $hostMap.'127.0.0.1'.zoom_level = 0.0
                            $changed = $true
                        }
                    }
                    if ($hostMap -and $hostMap.PSObject.Properties['localhost']) {
                        $zl2 = $hostMap.'localhost'.zoom_level
                        if ($null -ne $zl2 -and [math]::Abs([double]$zl2) -gt 0.05) {
                            $hostMap.'localhost'.zoom_level = 0.0
                            $changed = $true
                        }
                    }
                }
                if ($changed) {
                    $prefObj | ConvertTo-Json -Depth 32 -Compress | Set-Content -LiteralPath $prefPath -Encoding UTF8
                }
            }
        } catch {}
    }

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
