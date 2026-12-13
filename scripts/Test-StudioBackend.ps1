#Requires -Version 5.1
param([string]$Root,[int]$Port)
$ErrorActionPreference = 'Stop'
if ($Port -lt 1 -or $Port -gt 65535) { throw '请检查 .env 的 PORT，范围为 1 到 65535。' }
$base = "http://127.0.0.1:$Port"
$tcp = New-Object Net.Sockets.TcpClient
try {
    $tcp.Connect('127.0.0.1',$Port)
} catch [Net.Sockets.SocketException] { return $false }
finally { $tcp.Dispose() }
try { $h = Invoke-RestMethod -Uri "$base/api/health" -TimeoutSec 5 -UseBasicParsing }
catch { throw "端口 $Port 已占用，无法识别为本目录的工作台。请关闭占用程序或修改 .env 的 PORT。" }
if (!$h.ok -or $h.service -ne 'Qiyu Studio Server' -or !$h.studioRoot -or [IO.Path]::GetFullPath($h.studioRoot) -ne [IO.Path]::GetFullPath($Root)) {
    throw "端口 $Port 属于其他程序、旧版或另一份工作台。请先关闭原服务，或设置独立 PORT。未操作其他进程。"
}
if (!$h.releaseVersion -or $h.releaseVersion -ne (Get-Content -LiteralPath (Join-Path $Root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version) {
    throw "端口 $Port 仍在运行旧版工作台。请保存并关闭旧版后再启动。"
}
return $true
