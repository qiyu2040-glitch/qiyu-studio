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

try {
    . (Join-Path $root 'scripts\Studio-Environment.ps1')
    $appUrl = $studioUrl
    $studioUp = & (Join-Path $root 'scripts\Test-StudioBackend.ps1') -Root $root -Port $studioPort
    if (!$studioUp) { & (Join-Path $root 'scripts\Initialize-Studio.ps1') }
    $env:QIYU_AUTO_COMFY = if ($SkipComfyUI) { '0' } else { '1' }
} catch {
    throw
}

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
        param($url, $healthUrl, $root)
        for ($i = 0; $i -lt 24; $i++) {
            Start-Sleep -Milliseconds 500
            try {
                $health = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 2 -UseBasicParsing
            } catch {
                continue
            }
            if ($health.ok -and $health.service -eq 'Qiyu Studio Server' -and $health.studioRoot -eq $root) {
                Start-Process $url
                break
            }
        }
    } -ArgumentList $studioUrl, $healthUrl, $root | Out-Null
}

Set-Location -LiteralPath (Join-Path $root "server")
& (Get-Command node.exe).Source src/index.js
exit $LASTEXITCODE
