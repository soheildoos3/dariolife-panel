$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$EnvPath = Join-Path $Root 'backend\.env'
Write-Host 'Dario local diagnostics' -ForegroundColor Cyan

if (-not (Test-Path $EnvPath)) {
  Write-Host 'FAIL: backend\.env does not exist.' -ForegroundColor Red
  Write-Host 'Copy backend\.env.example to backend\.env and configure it.'
  exit 1
}

$TokenLine = Get-Content $EnvPath | Where-Object { $_ -match '^\s*BOOTSTRAP_TOKEN\s*=' } | Select-Object -Last 1
$Token = ''
if ($TokenLine) { $Token = ($TokenLine -split '=',2)[1].Trim().Trim('"').Trim("'") }
if ($Token.Length -ge 32) {
  Write-Host 'OK: BOOTSTRAP_TOKEN is present (value hidden).' -ForegroundColor Green
} else {
  Write-Host 'FAIL: BOOTSTRAP_TOKEN is missing or shorter than 32 characters.' -ForegroundColor Red
}

try {
  $Health = Invoke-RestMethod 'http://127.0.0.1:8000/api/health' -TimeoutSec 5
  Write-Host ("OK: backend health: version={0}, status={1}" -f $Health.version,$Health.status) -ForegroundColor Green
} catch {
  Write-Host 'FAIL: backend is not responding on 127.0.0.1:8000.' -ForegroundColor Red
  Write-Host $_.Exception.Message
  exit 2
}

try {
  $Bootstrap = Invoke-RestMethod 'http://127.0.0.1:8000/api/auth/bootstrap-status' -TimeoutSec 5
  Write-Host ("Bootstrap required: {0}" -f $Bootstrap.required)
  if ($Bootstrap.PSObject.Properties.Name -contains 'setup_token_configured') {
    Write-Host ("Token configured in running backend: {0}" -f $Bootstrap.setup_token_configured)
  }
  if (-not $Bootstrap.required) {
    Write-Host 'An account already exists. Use the normal login form; bootstrap is closed.' -ForegroundColor Yellow
  } elseif (-not $Bootstrap.setup_token_configured) {
    Write-Host 'The running backend did not load BOOTSTRAP_TOKEN. Check backend\.env and restart it.' -ForegroundColor Red
  }
} catch {
  Write-Host 'FAIL: bootstrap-status failed; inspect the Backend terminal for the database error.' -ForegroundColor Red
  Write-Host $_.Exception.Message
  exit 3
}
