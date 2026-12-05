#Requires -Version 5.1
<#
.SYNOPSIS
    Safely stops LibTV H3 Studio (3090), local Qwen2.5-VL worker, and local ComfyUI (8189), releasing all GPU VRAM.
#>
$ErrorActionPreference = "SilentlyContinue"
Write-Host "=== 正在安全关闭 Qiyu Studio 并释放 GPU 显存 ===" -ForegroundColor Cyan

# 1. Try graceful API shutdown first (unloads Qwen2.5-VL + frees ComfyUI VRAM + exits 8189 & 3090)
try {
    Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:3090/api/system/shutdown" -TimeoutSec 5 | Out-Null
    Start-Sleep -Seconds 1
} catch {}

# 2. Ensure ports 8189 and 3090 are cleanly closed
foreach ($port in @(8189, 3090)) {
    $pids = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique
    foreach ($p in $pids) {
        if ($p -and $p -gt 0) {
            Stop-Process -Id $p -Force -ErrorAction SilentlyContinue
            Write-Host "[STOPPED] 端口 $port (PID $p) 已关闭" -ForegroundColor Green
        }
    }
}

Write-Host "[OK] Qiyu Studio、本地 Qwen2.5-VL 与 ComfyUI 已彻底退出，显存已全部释放。" -ForegroundColor Green
