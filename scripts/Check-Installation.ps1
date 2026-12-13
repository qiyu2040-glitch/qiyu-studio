#Requires -Version 5.1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $root 'scripts\Studio-Environment.ps1')
Write-Host '弃淤画布 · 环境检查（不启动渲染）'
& (Join-Path $root 'scripts\Initialize-Studio.ps1')
Write-Host '[通过] 画布文件与图片组件'
Push-Location -LiteralPath (Join-Path $root 'server')
try { & (Get-Command node.exe).Source scripts/diagnose.mjs }
finally { Pop-Location }
if (& (Join-Path $root 'scripts\Test-StudioBackend.ps1') -Root $root -Port $studioPort) {
    Write-Host "[通过] 本目录工作台已运行 $studioUrl"
} else { Write-Host "[就绪] 可启动工作台 $studioUrl" }
