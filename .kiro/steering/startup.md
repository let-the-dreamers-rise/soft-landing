# Startup steering

Ash plans to turn Soft Landing into a startup and will apply for the hackathon's startup or accelerator track. Every subagent builds with that in mind.

- Build it as a product a lending protocol could integrate, not a demo. Clean module boundaries (contracts, core, services, web) so a protocol like Bonzo or an Aave fork could adopt the rescue auction.
- Business model to support in code and docs: a small protocol fee on each rescue fee and refund, plus B2B integration for lending protocols. Keep the fee configurable and visible.
- Show what today's systems fail to do, with sources: fixed-bonus liquidations (Aave, Bonzo) give the whole bonus to bots; Morpho pre-liquidations use fixed borrower-set terms with no competition; Chainlink SVR recaptures value for the protocol and oracle, not the borrower; Euler Dutch auctions lower the penalty but give no warning, no consent and no refund. Every claim must be accurate, sourced and fair, because judges and investors will check it.
- Startup materials: docs/STARTUP.md with the problem, sourced market numbers, who pays, business model, competition, go-to-market, roadmap to mainnet (audit, real oracles, HTS tokens) and the founder story.
- The exact startup-track rules are not confirmed: ETHGlobal blocks automated fetches. Ash should paste them from the dashboard, and the materials should then be matched to them.
