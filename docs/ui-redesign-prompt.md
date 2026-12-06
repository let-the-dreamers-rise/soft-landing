UI REDESIGN (Ash, Dec 6, he will launch this app publicly): Ash is unhappy with the current UI. Act as the best product designer + front-end engineer in the world. Do a full professional audit of every page in apps/web (/, /replay, /judge, /judge/wallet, /agents, /crash, /tachi, call screen, lab pages) and redesign it so it is clearly MORE beautiful than the benchmarks. This is the minimum bar.

Benchmarks (look at the two images in docs/ui-benchmarks/ and study these sites): motionsites.ai, cta.gallery, fontshare.com, footer.design, 60fps.design, land-book.com, recent.design, landdding.com, sceneai.art, studio.motionsites.ai. ox-hero.png: dark cinematic hero, grain/noise, ASCII/glyph particle figure, monospace display type, glass pills nav, big stat column. motionsites-grid.png: cinematic 3D scenes, huge editorial type, glass cards, depth. Use them as a quality bar only, never copy layouts.

Required:
- One coherent art direction for Soft Landing (a falling loan caught mid-air: altitude, parachute, sealed bids as glyph ciphertext). Cinematic hero with real motion: WebGL/three.js or canvas glyph-particle scene where sealed bids are scrambled glyphs that decrypt character by character at round end, then the "Saved $X" counter rolls up. 60fps, GPU-friendly, reduced-motion fallback.
- Fontshare fonts only (e.g. a display face + a mono face), served locally. Proper type scale, spacing system, color tokens, dark-first with a light mode.
- Micro-interactions in the 60fps.design style on every control (hover, press, focus, loading, success). Smooth page transitions (View Transitions or Framer Motion).
- A CTA section worthy of cta.gallery, a footer worthy of footer.design, a real landing page (problem: $171M liquidated Dec 3, how it works in 3 steps, live cockpit embed, sponsor proof strip with HashScan/ENS/Tachi links, judge CTA).
- The cockpit and phone-call screens must feel like a premium native app (glass, depth, haptic-like motion), not a dashboard.
- Accessibility: contrast AA, focus rings, keyboard, prefers-reduced-motion.
- Performance: Lighthouse 90+ on mobile, no layout shift, lazy-load heavy scenes.
- Check every page with Playwright screenshots at 360, 768 and 1440 px; save them in docs/ui-screens/ and compare honestly against the benchmark images; iterate until it is clearly better. Write docs/UI_AUDIT.md (before/after, what changed, remaining gaps).
- Keep all existing data hooks, labels ("Simulated price", "Crash simulation") and tests passing; next build must pass.
Rules: small commits on this branch (kiro/ui), never push, never spend money, never delete outside this folder. Wrap long commands in timeouts.
