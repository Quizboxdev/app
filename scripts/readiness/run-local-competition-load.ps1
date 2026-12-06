# Runs the local-only inter-school concurrency harness.
# It never connects to Preview or Production; --pg-bin must point at a local PostgreSQL installation.
param(
  [Parameter(Mandatory = $true)][string]$PgBin,
  [string]$ClientBin = "",
  [string]$Out = ""
)
$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$harness = Join-Path $repo "scripts\interschool\concurrency_test.py"
if (-not (Test-Path -LiteralPath $harness)) { throw "Harness not found: $harness" }
if (-not (Test-Path -LiteralPath (Join-Path $PgBin "initdb.exe"))) { throw "PgBin must contain local initdb.exe: $PgBin" }
if ($PgBin -match "supabase|pooler|amazonaws|vercel|prod|preview") { throw "Refusing a non-local-looking PostgreSQL path: $PgBin" }
$argsList = @($harness, "--pg-bin", $PgBin)
if ($ClientBin) { $argsList += @("--client-bin", $ClientBin) }
if ($Out) { $argsList += @("--out", $Out) }
Write-Host "LOCAL-ONLY competition load baseline" -ForegroundColor Yellow
Write-Host "PostgreSQL binaries: $PgBin"
& python @argsList
if ($LASTEXITCODE -ne 0) { throw "Local concurrency harness failed with exit code $LASTEXITCODE" }
