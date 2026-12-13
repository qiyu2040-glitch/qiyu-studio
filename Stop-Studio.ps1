#Requires -Version 5.1
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
. (Join-Path $root 'scripts\Studio-Environment.ps1')
if (!(& (Join-Path $root 'scripts\Test-StudioBackend.ps1') -Root $root -Port $studioPort)) {
    Write-Host "本目录的工作台未运行。"
    exit 0
}
try {
    $result = Invoke-RestMethod -Method Post -Uri "$studioUrl/api/system/shutdown" -Headers @{'X-Qiyu-Confirm'='shutdown'} -UseBasicParsing -TimeoutSec 20
    Write-Host $result.message
} catch { throw "未能退出。请先等待画布任务完成，再从工作台内退出。$($_.Exception.Message)" }
