# Shared by all launchers. Keep explicit environment variables higher priority than .env.
$envFile = Join-Path $root '.env'
if (Test-Path -LiteralPath $envFile) {
    foreach ($line in Get-Content -LiteralPath $envFile -Encoding UTF8) {
        if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$') {
            $key = $Matches[1]
            $value = $Matches[2].Trim().Trim('"').Trim("'")
            if (![Environment]::GetEnvironmentVariable($key, 'Process')) {
                [Environment]::SetEnvironmentVariable($key,$value,'Process')
            }
        }
    }
}
$studioPort = if ($env:PORT) { [int]$env:PORT } else { 3090 }
$studioUrl = "http://127.0.0.1:$studioPort"
$healthUrl = "$studioUrl/api/health"
