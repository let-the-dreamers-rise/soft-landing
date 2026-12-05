$ErrorActionPreference = 'Continue'
$root = "C:\Users\ASHWIN GOYAL\Downloads\soft-landing"
$kiro = "$env:LOCALAPPDATA\Kiro-Cli\kiro-cli.exe"
$base = 'ce25e52'
$streams = @(
  @{ name='ui';     tasks='9 and 10 (Cockpit UI, call screen, voice agent, judge mode)'; dirs='apps/web' },
  @{ name='agents'; tasks='12 and 15 (agent economy, ENS fleet, crash replay, agent identity, decision audit)'; dirs='services/agents, packages, scripts for those features' },
  @{ name='ext';    tasks='13, 14 and 16 (documentation, external counterparties and x402 quote API, Tachi guarded rescue vault)'; dirs='docs, README, services/quote API, the Tachi vault' }
)
foreach ($s in $streams) {
  $wt = "C:\Users\ASHWIN GOYAL\Downloads\sl-$($s.name)"
  git -C $root worktree add -b "kiro/$($s.name)" $wt $base 2>&1 | Out-Null
  Copy-Item "$root\.kiro" "$wt\" -Recurse -Force
  Push-Location $wt
  git submodule update --init --recursive 2>&1 | Out-Null
  pnpm install --prefer-offline 2>&1 | Out-Null
  $prompt = @"
You are one of four parallel Kiro runs finishing Soft Landing. Spec: .kiro/specs/soft-landing (requirements.md, design.md, tasks.md) and .kiro/steering.
In THIS worktree (branch kiro/$($s.name)) do ONLY tasks $($s.tasks), mostly in $($s.dirs). Other runs are doing the other tasks at the same time in other worktrees; do not do their tasks, and avoid editing files outside your area unless your task truly needs it (keep those edits small to ease merging).
Rules: finish fast but skip NOTHING: every sub-task is required, including optional (*) test tasks. For each sub-task: implement, run its tests, fix, tick it in tasks.md, small git commit. Hedera testnet only, never spend money, never use mainnet, never git push, never delete files outside this folder. If a secret is missing (.env Hedera operator key, ANTHROPIC_API_KEY, Sepolia key), read it from env, add to .env.example, write a fixture/mock test, note it in docs/NEEDS_ASH.md, continue. Meet the UI bar in winning-bar.md where you touch UI. When done, write docs/RUN_REPORT_$($s.name).md: done, blocked and why.
"@
  $a = @('chat','--no-interactive','--trust-all-tools','--trust-workspace',$prompt)
  $p = Start-Process -FilePath $kiro -ArgumentList ($a | % { '"' + ($_ -replace '"','\"') + '"' }) -WorkingDirectory $wt -RedirectStandardOutput "$wt\kiro-run.log" -RedirectStandardError "$wt\kiro-run.err" -WindowStyle Hidden -PassThru
  "$($s.name) worktree=$wt pid=$($p.Id)"
  Pop-Location
}
