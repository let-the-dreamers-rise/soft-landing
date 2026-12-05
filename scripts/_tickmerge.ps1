param($p)
$ours = (git show ":2:$p") -split "`n"
$theirs = (git show ":3:$p") -split "`n"
$done = @{}
foreach ($l in ($ours + $theirs)) { if ($l -match '^\s*- \[x\]\*? (\d+(\.\d+)?) ') { $done[$matches[1]] = $true } }
$out = foreach ($l in $ours) { if ($l -match '^(\s*- )\[ \](\*? )(\d+(\.\d+)?) ' -and $done[$matches[3]]) { $l -replace '^(\s*- )\[ \]', '$1[x]' } else { $l } }
[IO.File]::WriteAllText($p, ($out -join "`n"))
