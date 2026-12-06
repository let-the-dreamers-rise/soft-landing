param([string]$LoanId = '7', [switch]$NoCrash)
# Crash a live loan, wait until the watcher opens its rescue round, then have the phone agent call the borrower.
$ErrorActionPreference = 'Stop'
$root = 'D:\Downloads\soft-landing'
$secret = (Get-Content "$root\.env" | Where-Object { $_ -match '^PHONE_TRIGGER_SECRET=' } | Select-Object -First 1) -replace '^PHONE_TRIGGER_SECRET=', '' -replace '^"|"$', ''
$log = "$root\logs\services-live.log"
$startLines = (Get-Content $log).Count
if ($true) {
  if (-not $NoCrash) { $body = @{ action = 'crash'; loanId = $LoanId; mode = 'own-wallet' } | ConvertTo-Json
  $r = Invoke-RestMethod -Method Post -Uri 'https://soft-landing-topaz.vercel.app/api/judge' -ContentType 'application/json' -Body $body -TimeoutSec 60
  Write-Output ('crash: ' + $r.message) }
  $deadline = (Get-Date).AddSeconds(150)
  while ((Get-Date) -lt $deadline) {
    Start-Sleep 2
    $new = Get-Content $log | Select-Object -Skip $startLines
    if ($new | Select-String -Pattern ('"event":"watcher.opened".*"loanId":"' + $LoanId + '"')) { Write-Output 'round opened'; break }
  }
  Start-Sleep 3
}
$t = Invoke-RestMethod -Method Post -Uri 'http://localhost:8787/trigger' -Headers @{ Authorization = "Bearer $secret" } -ContentType 'application/json' -Body (@{ loanId = $LoanId } | ConvertTo-Json) -TimeoutSec 60
Write-Output ("call: " + ($t | ConvertTo-Json -Compress))
