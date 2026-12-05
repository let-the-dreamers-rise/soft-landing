Finish the Soft Landing project end to end, using the spec in .kiro/specs/soft-landing (requirements.md, design.md, tasks.md) and the steering files in .kiro/steering. About 33 of 101 tasks are done; there are 25 uncommitted files from the last session.

How to work:
1. First commit the current uncommitted work with a clear message.
2. Then go through tasks.md in order, starting at the first open task. For each task: implement it, run its tests (forge test / pnpm test), fix failures, tick the box in tasks.md, and make a small git commit. Do not skip tasks marked P1 or P2; do the optional (*) test tasks too where time allows.
3. Hedera testnet only. Never spend money, never use mainnet, never run git push, never delete files outside this folder.
4. If a step needs secrets that are missing (a Hedera testnet operator key in .env, ANTHROPIC_API_KEY, a Sepolia key), do not stop: build it with the env var read from .env, add it to .env.example, write a mocked or fixture test, list it in docs/NEEDS_ASH.md, and move on to the next task.
5. If the network blocks a host, record it in docs/NEEDS_ASH.md and use the fallback the spec names (commit-reveal, simulated feed, etc.).
6. Meet the UI bar in winning-bar.md: production grade, full motion, Fontshare fonts, the bid-reveal hero animation. Check apps/web builds with no errors.
7. Keep going until every task is ticked or blocked. At the end write docs/RUN_REPORT.md: tasks done, tasks blocked and why, how to run everything, and what Ash must do before the demo.
