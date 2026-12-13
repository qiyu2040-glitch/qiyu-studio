#Requires -Version 5.1
param([switch]$Reinstall)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$server = Join-Path $root 'server'
$web = Join-Path $root 'web'
$runtime = Join-Path $root 'runtime'
$portable = Test-Path -LiteralPath (Join-Path $runtime 'release.json')
foreach ($dir in @($server, $web)) {
    if (!(Test-Path -LiteralPath (Join-Path $dir 'package.json') -PathType Leaf)) { throw "文件缺失，请完整解压到本地目录：$dir" }
}
if ($portable) {
    $release = Get-Content -LiteralPath (Join-Path $runtime 'release.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $node = Join-Path $runtime 'node.exe'
    if (!(Test-Path -LiteralPath $node)) { throw '缺少 runtime\node.exe，请重新完整解压 Windows x64 整合包。' }
    $env:Path = "$runtime;$env:Path"
} else {
    $node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
    if (!$node) { throw '源码版推荐 Node.js 22 或更高版本。也可直接使用 Windows x64 离线整合包。' }
}
& $node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>=21||a===20&&b>=3||a===18&&b>=17 ? 0 : 1)"
if ($LASTEXITCODE -ne 0) { throw '无法运行 Node.js，请使用 18.17+、20.3+ 或 22+。请检查系统架构和解压目录。' }
function Invoke-StudioNpm([string]$dir, [string[]]$items) {
    $npm = (Get-Command npm.cmd -ErrorAction SilentlyContinue).Source
    if (!$npm) { throw '源码安装需要 npm.cmd，请安装带 npm 的 Node.js。' }
    & $npm --prefix $dir @items
    if ($LASTEXITCODE -ne 0) { throw "依赖安装或构建失败，请检查上方 npm 报错。可直接使用 Windows x64 离线整合包。" }
}
function Test-StudioModules {
    Push-Location -LiteralPath $server
    try {
        & $node scripts/check-runtime.mjs
        return ($LASTEXITCODE -eq 0)
    } finally { Pop-Location }
}
if ($portable) {
    foreach ($file in $release.files.PSObject.Properties) {
        $full = Join-Path $root $file.Name
        if (!(Test-Path -LiteralPath $full -PathType Leaf) -or (Get-FileHash -LiteralPath $full -Algorithm SHA256).Hash -ne $file.Value) {
            throw "整合包不完整或混入其他版本：$($file.Name)。请重新完整解压，选择替换所有同名文件。"
        }
    }
    $modules = Join-Path $server 'node_modules'
    $stamp = Join-Path $modules '.qiyu-runtime'
    if (!(Test-Path -LiteralPath $stamp) -or (Get-Content -LiteralPath $stamp -First 1) -ne $release.sha256 -or !(Test-StudioModules)) {
        Write-Host '[安装] 正在离线配置后端和 Windows 图片组件…'
        $zip = Join-Path $runtime 'dependencies.zip'
        if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $release.sha256) { throw '离线依赖校验失败，请重新解压整合包。' }
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $id = [guid]::NewGuid().ToString('N')
        $stage = Join-Path $server ".install-$id"
        $backup = Join-Path $server ".modules-backup-$id"
        [IO.Compression.ZipFile]::ExtractToDirectory($zip,$stage)
        if (Test-Path -LiteralPath $modules) { [IO.Directory]::Move($modules,$backup) }
        try {
            [IO.Directory]::Move($stage,$modules)
            if (!(Test-StudioModules)) { throw '离线组件加载失败，请查看上方错误并确认使用 Windows x64。' }
            Set-Content -LiteralPath $stamp -Encoding ASCII -Value $release.sha256
        } catch {
            if (Test-Path -LiteralPath $modules) { [IO.Directory]::Move($modules,$stage) }
            if (Test-Path -LiteralPath $backup) { [IO.Directory]::Move($backup,$modules) }
            throw
        }
    }
    return
}
if ($Reinstall -or !(Test-StudioModules)) {
    Invoke-StudioNpm $server @('install','--include=optional','--no-audit','--no-fund')
    if (!(Test-StudioModules)) { throw '后端依赖无法加载，请检查上方错误。' }
}
$index = Join-Path $web 'dist\index.html'
$build = $Reinstall -or !(Test-Path -LiteralPath $index)
if (!$build) {
    $date = (Get-Item -LiteralPath $index).LastWriteTimeUtc
    $inputs = @(Get-ChildItem -LiteralPath (Join-Path $web 'src'),(Join-Path $web 'public') -Recurse -File
        Get-ChildItem -LiteralPath $web -File | Where-Object Name -Match '^(index\.html|package(-lock)?\.json|.+\.config\..+|tsconfig.*\.json)$')
    $build = [bool]($inputs | Where-Object LastWriteTimeUtc -gt $date | Select-Object -First 1)
}
if ($build) {
    Invoke-StudioNpm $web @('install','--include=dev','--include=optional','--no-audit','--no-fund')
    Invoke-StudioNpm $web @('run','build')
}
