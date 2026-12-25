<#
.SYNOPSIS
  Single documented post-deployment verification workflow for Krikbuzz Live.

.DESCRIPTION
  Verifies an explicitly supplied and allowlisted HTTPS origin sequentially:
  - /api/health and /api/health/ready
  - scripts/smoke-public.mjs (read-only by default; mutations strictly opt-in)
  - scripts/verify-deployed-browser.mjs (guest navigation, 320/390/768/1440 viewports,
    Match Time Machine snapshot & Ask, offline PWA scorecard & zero /api cached)
  - Optional scripts/benchmark-ws-remote.mjs (50 clients x 30 deliveries + 12s reconnect)

.EXAMPLE
  pwsh -File scripts/post-deploy-verify.ps1 `
    -BaseUrl "https://krikbuzz-live.onrender.com" `
    -AllowedHosts "krikbuzz-live.onrender.com" `
    -RunBenchmark

.EXAMPLE
  # Local read-only dry run against isolated preview on port 3029
  powershell -File scripts/post-deploy-verify.ps1 `
    -BaseUrl "http://127.0.0.1:3029" `
    -AllowedHosts "127.0.0.1" `
    -AllowLocalHttp
#>
param(
  [Parameter(Mandatory = $true)]
  [string]$BaseUrl,

  [Parameter(Mandatory = $true)]
  [string]$AllowedHosts,

  [switch]$AllowMutations,
  [switch]$RunBenchmark,
  [switch]$AllowLocalHttp
)

$ErrorActionPreference = "Stop"

$parsed = [System.Uri]$BaseUrl
$allowed = $AllowedHosts.Split(",") | ForEach-Object { $_.Trim().ToLowerInvariant() } | Where-Object { $_ }
if ($allowed -notcontains $parsed.Host.ToLowerInvariant()) {
  throw "ALLOWLIST ABORT: Host '$($parsed.Host)' is not in -AllowedHosts ('$AllowedHosts')."
}
if ($parsed.Scheme -ne "https" -and -not $AllowLocalHttp) {
  throw "HTTPS required for public verification. Pass -AllowLocalHttp only for local loopback tests."
}

$origin = "$($parsed.Scheme)://$($parsed.Authority)"
$wsScheme = if ($parsed.Scheme -eq "https") { "wss" } else { "ws" }
$wsUrl = "$wsScheme`://$($parsed.Authority)/ws?matchId=demo"

Write-Host "==> 1/4 Preflight check (redacted config & frontend/SW build assets)"
node scripts/deploy-preflight.mjs
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "==> 2/4 Contract smoke suite ($origin, AllowMutations=$AllowMutations)"
$env:SMOKE_BASE_URL = $origin
$env:SMOKE_ALLOWED_HOSTS = $AllowedHosts
$env:SMOKE_ALLOW_MUTATIONS = if ($AllowMutations) { "true" } else { "false" }
if ($AllowLocalHttp) {
  $env:ALLOW_LOCAL_HTTP = "true"
  $env:NO_PROXY = "127.0.0.1,localhost"
}
node scripts/smoke-public.mjs
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "==> 3/4 Browser suite (guest nav, mobile 320/390/768/1440, Time Machine, offline scorecard)"
node scripts/verify-deployed-browser.mjs
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

if ($RunBenchmark) {
  Write-Host "==> 4/4 Remote WebSocket benchmark (50x30 synchronized + 12s reconnect)"
  $env:WS_URL = $wsUrl
  $env:HTTP_ORIGIN = $origin
  $env:TEST_LOCATION = if ($AllowLocalHttp) { "local-loopback" } else { "public-render" }
  node scripts/benchmark-ws-remote.mjs
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} else {
  Write-Host "==> 4/4 Remote WebSocket benchmark SKIPPED (pass -RunBenchmark to execute 50x30 + 12s reconnect)."
}

Write-Host "Post-deployment verification completed cleanly for $origin."
