#Requires -Version 5.1
param(
    [switch]$Reinstall
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$serverDir = Join-Path $root 'server'
$webDir = Join-Path $root 'web'

foreach ($dir in @($serverDir, $webDir)) {
    if (-not (Test-Path -LiteralPath (Join-Path $dir 'package.json') -PathType Leaf)) {
        throw "Missing package.json in $dir. Extract the entire download before running Qiyu Studio."
    }
}

$node = Get-Command node.exe -ErrorAction SilentlyContinue
if (-not $node) {
    throw 'Node.js is missing from PATH. Install Node.js 18 or later, then open a new terminal.'
}
$nodeVersion = & $node.Source --version
if ($LASTEXITCODE -ne 0 -or $nodeVersion -notmatch '^v(\d+)\.' -or [int]$Matches[1] -lt 18) {
    throw "Qiyu Studio requires Node.js 18 or later. Found: $nodeVersion"
}

function Invoke-StudioNpm {
    param(
        [string]$Directory,
        [string[]]$NpmArguments,
        [string]$Step
    )

    $npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
    if (-not $npm) {
        throw 'npm.cmd is missing from PATH. Install Node.js with npm included, then open a new terminal.'
    }

    Write-Host "[SETUP] $Step" -ForegroundColor Yellow
    & $npm.Source --prefix $Directory @NpmArguments
    if ($LASTEXITCODE -ne 0) {
        throw "$Step failed (npm exit code $LASTEXITCODE)."
    }
}

$serverManifest = Get-Content -LiteralPath (Join-Path $serverDir 'package.json') -Raw | ConvertFrom-Json
$missingServerPackages = $serverManifest.dependencies.PSObject.Properties.Name | Where-Object {
    -not (Test-Path -LiteralPath (Join-Path $serverDir "node_modules\$_\package.json") -PathType Leaf)
}
if ($Reinstall -or $missingServerPackages) {
    Invoke-StudioNpm -Directory $serverDir -NpmArguments @('install') -Step 'Install server dependencies'
}

$distIndex = Join-Path $webDir 'dist\index.html'
if ($Reinstall -or -not (Test-Path -LiteralPath $distIndex -PathType Leaf)) {
    $vite = Join-Path $webDir 'node_modules\.bin\vite.cmd'
    $tsc = Join-Path $webDir 'node_modules\.bin\tsc.cmd'
    if ($Reinstall -or -not (Test-Path -LiteralPath $vite) -or -not (Test-Path -LiteralPath $tsc)) {
        Invoke-StudioNpm -Directory $webDir -NpmArguments @('install') -Step 'Install web dependencies'
    }
    Invoke-StudioNpm -Directory $webDir -NpmArguments @('run', 'build') -Step 'Build the web app'
}
