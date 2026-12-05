$kiro = "$env:LOCALAPPDATA\Kiro-Cli\kiro-cli.exe"
Stop-Process -Id 2720,2176,23940,26692 -Force -ErrorAction SilentlyContinue
Start-Sleep 3
$dirs = @("C:\Users\ASHWIN GOYAL\Downloads\soft-landing","C:\Users\ASHWIN GOYAL\Downloads\sl-ui","C:\Users\ASHWIN GOYAL\Downloads\sl-agents","C:\Users\ASHWIN GOYAL\Downloads\sl-ext")
$msg = "Continue exactly where you stopped, with the same task scope and rules as your first message (skip nothing, small commits, testnet only, no push, no spending). Check git status first and finish any half-done edit."
foreach ($d in $dirs) {
  $log = if ($d -like '*soft-landing') { "$d\docs\kiro-run2" } else { "$d\kiro-run2" }
  $a = @('chat','--no-interactive','--trust-all-tools','--trust-workspace','--resume','--model','claude-opus-5.5',$msg)
  $p = Start-Process -FilePath $kiro -ArgumentList ($a | % { '"' + ($_ -replace '"','\"') + '"' }) -WorkingDirectory $d -RedirectStandardOutput "$log.log" -RedirectStandardError "$log.err" -WindowStyle Hidden -PassThru
  "$d pid=$($p.Id)"
}
