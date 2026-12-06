'use client';

import { useEffect, useRef, type RefObject } from 'react';
import { finalHeroFrame, heroFrame, type HeroFrame } from '@/lib/hero/timeline';

/*
 * Canvas glyph scene: a loan falling through a night sky, caught by a canopy woven from sealed bids.
 *
 * - Wind: glyphs stream upward past the camera (we are falling). They slow when the canopy opens.
 * - Canopy: a slowly turning 3D dome of ciphertext glyphs. The sealed bids weave it while the round
 *   is open; at zero a decrypt wave runs from the crown to the rim and the glyphs settle to mint.
 * - Payload: the loan, swinging under suspension lines, with its health factor printed on it.
 *
 * Performance: one canvas, glyphs pre-rendered once into an atlas and blitted with drawImage,
 * struct-of-arrays particle state, DPR capped, paused off screen and in background tabs.
 * Reduced motion: one still frame of the settled end state, no animation loop.
 */

const GLYPHS = '01ABCDEF#*+=<>/\\{}[]$%&?:;~^789'.split('');
const PALETTE = ['#6f80a8', '#d6e0ff', '#ffb224', '#ff5233', '#3de6c9', '#ffffff'] as const;
const C_DIM = 0;
const C_PALE = 1;
const C_AMBER = 2;
const C_RED = 3;
const C_MINT = 4;
const C_WHITE = 5;

const MERIDIANS = 30;
const PARALLELS = 11;
const PHI_MAX = 1.2;
const ROPES = 9;

interface Props {
  /** Seconds into the hero sequence, written by the parent on every frame. */
  timeRef: RefObject<number>;
  /** Draw a single still of the end state (prefers-reduced-motion). */
  still: boolean;
  className?: string;
}

function mulberry(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildAtlas(cell: number, fontPx: number, family: string) {
  const atlas = document.createElement('canvas');
  atlas.width = cell * GLYPHS.length;
  atlas.height = cell * PALETTE.length;
  const g = atlas.getContext('2d')!;
  g.font = `500 ${fontPx}px ${family}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  PALETTE.forEach((color, row) => {
    g.fillStyle = color;
    GLYPHS.forEach((ch, col) => g.fillText(ch, col * cell + cell / 2, row * cell + cell / 2));
  });
  return atlas;
}

export default function GlyphScene({ timeRef, still, className }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const rand = mulberry(20261203);
    const family = getComputedStyle(document.documentElement).getPropertyValue('--font-mono-face').trim() || 'monospace';

    let w = 0;
    let h = 0;
    let dpr = 1;
    let atlas: HTMLCanvasElement | null = null;
    let cell = 0;
    let glyphPx = 13;

    // ---------- Particles (struct of arrays) ----------
    const CANOPY = MERIDIANS * PARALLELS;
    let windCount = 0;
    let wx = new Float32Array(0);
    let wy = new Float32Array(0);
    let wv = new Float32Array(0);
    let wz = new Float32Array(0);
    let wg = new Uint8Array(0);
    let wc = new Uint8Array(0);

    // Canopy particles keep a free (wind) position until they are woven into the dome.
    const cx0 = new Float32Array(CANOPY);
    const cy0 = new Float32Array(CANOPY);
    const cv = new Float32Array(CANOPY);
    const cDelay = new Float32Array(CANOPY);
    const cg = new Uint8Array(CANOPY);
    const cFlip = new Float32Array(CANOPY);
    const cHot = new Uint8Array(CANOPY);
    for (let i = 0; i < CANOPY; i += 1) {
      cDelay[i] = rand() * 0.55;
      cg[i] = Math.floor(rand() * GLYPHS.length);
      cFlip[i] = rand();
      cHot[i] = rand() < 0.12 ? 1 : 0;
    }

    const seedWind = () => {
      const area = w * h;
      windCount = Math.round(Math.min(720, Math.max(220, area / 1500)));
      wx = new Float32Array(windCount);
      wy = new Float32Array(windCount);
      wv = new Float32Array(windCount);
      wz = new Float32Array(windCount);
      wg = new Uint8Array(windCount);
      wc = new Uint8Array(windCount);
      for (let i = 0; i < windCount; i += 1) {
        wx[i] = rand() * w;
        wy[i] = rand() * h;
        wz[i] = 0.25 + rand() * 0.75; // depth: near particles are big, fast and bright
        wv[i] = (60 + rand() * 220) * wz[i]!;
        wg[i] = Math.floor(rand() * GLYPHS.length);
        const r = rand();
        wc[i] = r < 0.05 ? C_AMBER : r < 0.07 ? C_RED : r < 0.4 ? C_PALE : C_DIM;
      }
      for (let i = 0; i < CANOPY; i += 1) {
        cx0[i] = rand() * w;
        cy0[i] = rand() * h;
        cv[i] = 80 + rand() * 160;
      }
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      w = Math.max(1, Math.round(rect.width));
      h = Math.max(1, Math.round(rect.height));
      const small = w < 700;
      dpr = Math.min(window.devicePixelRatio || 1, small ? 1.5 : 2);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      glyphPx = small ? 11 : 13;
      cell = Math.ceil(glyphPx * 1.5 * dpr);
      atlas = buildAtlas(cell, glyphPx * dpr, family);
      seedWind();
    };

    // Smoothed scene parameters, so a loop restart disperses the canopy instead of cutting.
    const s = { form: 0, open: 0, fall: 1, wave: 0 };
    let rot = 0;
    let px = 0;
    let py = 0;
    let pointerX = 0;
    let pointerY = 0;

    const blit = (glyph: number, color: number, x: number, y: number, size: number, alpha: number) => {
      if (!atlas || alpha <= 0.01) return;
      const d = (cell / dpr) * size;
      ctx.globalAlpha = alpha > 1 ? 1 : alpha;
      ctx.drawImage(atlas, glyph * cell, color * cell, cell, cell, x - d / 2, y - d / 2, d, d);
    };

    const draw = (f: HeroFrame, dt: number, now: number) => {
      const k = still ? 1 : 1 - Math.exp(-dt * 2.6);
      s.form += (f.form - s.form) * k;
      s.open += (f.open - s.open) * k;
      s.fall += (f.fall - s.fall) * k;
      s.wave = f.wave;
      if (!still) rot += dt * (0.22 - 0.1 * s.open);

      ctx.clearRect(0, 0, w, h);
      const wide = w >= 1000;
      // On desktop the stage can grow taller than the viewport; anchor the scene to the first screen.
      const H = wide ? Math.min(h, 800) : h;
      const Rx = wide ? Math.min(w * 0.15, H * 0.2) : Math.min(w * 0.36, H * 0.3);
      const Ry = Rx * 0.72;
      px += (pointerX - px) * (still ? 1 : 1 - Math.exp(-dt * 3));
      py += (pointerY - py) * (still ? 1 : 1 - Math.exp(-dt * 3));
      const cx = (wide ? w * 0.56 : w * 0.5) + px * 18;
      const cy = H * (wide ? 0.25 : 0.3) + py * 10;

      // Canopy glow: warm while sealed, mint once caught.
      const glowR = Rx * 2.1;
      const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, glowR);
      const gA = 0.1 + 0.12 * s.form;
      glow.addColorStop(0, s.open > 0.5 ? `rgba(61,230,201,${gA})` : `rgba(255,150,60,${gA * 0.8})`);
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = 1;
      ctx.fillStyle = glow;
      ctx.fillRect(cx - glowR, cy - glowR, glowR * 2, glowR * 2);

      // ---------- Wind ----------
      const speed = s.fall;
      for (let i = 0; i < windCount; i += 1) {
        if (!still) {
          wy[i]! -= wv[i]! * speed * dt;
          if (wy[i]! < -12) {
            wy[i] = h + 12;
            wx[i] = rand() * w;
          }
          if (rand() < dt * 2) wg[i] = Math.floor(rand() * GLYPHS.length);
        }
        const z = wz[i]!;
        const a = (0.1 + 0.5 * z) * (0.45 + 0.55 * speed);
        if (z > 0.8 && speed > 0.5) {
          // Near streak: the speed of the fall.
          ctx.globalAlpha = a * 0.35;
          ctx.fillStyle = wc[i] === C_AMBER ? '#ffb224' : '#9fb2e0';
          ctx.fillRect(wx[i]!, wy[i]! + 6, 1, wv[i]! * 0.09 * speed);
        }
        blit(wg[i]!, s.open > 0.6 && wc[i] === C_RED ? C_MINT : wc[i]!, wx[i]!, wy[i]!, 0.55 + z * 0.6, a);
      }

      // ---------- Payload position (needed for ropes) ----------
      const sway = Math.sin(now * 1.3) * (0.07 - 0.05 * s.open) + Math.sin(now * 3.7) * 0.015 * (1 - s.form);
      const payW = Math.max(96, Rx * 0.62);
      const payH = payW * 0.46;
      const ropeLen = Ry * 1.95;
      const payX = cx + Math.sin(sway) * ropeLen;
      const payY = cy + Math.cos(sway) * ropeLen;

      // ---------- Canopy ----------
      const mint = s.open > 0.35;
      const rimX: number[] = [];
      const rimY: number[] = [];
      for (let m = 0; m < MERIDIANS; m += 1) {
        const lam = (m / MERIDIANS) * Math.PI * 2 + rot;
        const cosL = Math.cos(lam);
        const sinL = Math.sin(lam);
        const scallop = 0.07 * Math.abs(Math.sin((m / MERIDIANS) * Math.PI * ROPES));
        for (let p = 0; p < PARALLELS; p += 1) {
          const i = m * PARALLELS + p;
          const phiN = p / (PARALLELS - 1); // 0 crown, 1 rim
          const phi = 0.08 + phiN * (PHI_MAX - scallop - 0.08);
          const sp = Math.sin(phi);
          const X = Rx * sp * cosL;
          const Z = sp * sinL; // -1 back, +1 front
          const Y = -Ry * Math.cos(phi) * 1.15;
          const tx = cx + X;
          const ty = cy + Y + Z * Ry * 0.16 + (phiN * phiN * Ry * 0.35);

          // Free position: drifting with the wind until woven in.
          if (!still) {
            cy0[i]! -= cv[i]! * speed * dt;
            if (cy0[i]! < -12) {
              cy0[i] = h + 12;
              cx0[i] = rand() * w;
            }
          }
          const local = Math.min(1, Math.max(0, (s.form - cDelay[i]!) / 0.45));
          const e = local * local * (3 - 2 * local);
          const x = cx0[i]! + (tx - cx0[i]!) * e;
          const y = cy0[i]! + (ty - cy0[i]!) * e;

          // Glyph flips: fast while sealed (scrambled), slow once decrypted.
          const revealed = s.wave > phiN;
          if (!still) {
            cFlip[i]! -= dt * (revealed ? 0.4 : 9);
            if (cFlip[i]! <= 0) {
              cFlip[i] = 0.4 + rand();
              cg[i] = Math.floor(rand() * GLYPHS.length);
            }
          }
          const depth = 0.35 + 0.65 * ((Z + 1) / 2);
          const front = depth * e + 0.35 * (1 - e);
          const onWave = s.wave > 0 && s.wave < 1 && Math.abs(s.wave - phiN) < 0.09;
          const color = onWave ? C_WHITE : revealed ? (mint ? C_MINT : C_PALE) : cHot[i] ? C_AMBER : e > 0.5 ? C_PALE : C_DIM;
          const size = (onWave ? 1.35 : 0.8 + 0.35 * depth) * (0.75 + 0.25 * e);
          blit(cg[i]!, color, x, y, size, (0.25 + 0.75 * front) * (0.35 + 0.65 * e));

          if (p === PARALLELS - 1 && m % Math.round(MERIDIANS / ROPES) === 0) {
            rimX.push(tx);
            rimY.push(ty);
          }
        }
      }

      // ---------- Suspension lines ----------
      const ropeA = s.form * (0.22 + 0.3 * s.open);
      if (ropeA > 0.01) {
        ctx.globalAlpha = ropeA;
        ctx.strokeStyle = mint ? '#3de6c9' : '#b9c6ea';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let r = 0; r < rimX.length; r += 1) {
          ctx.moveTo(rimX[r]!, rimY[r]!);
          ctx.lineTo(payX + ((r / Math.max(1, rimX.length - 1)) - 0.5) * payW * 0.5, payY - payH / 2);
        }
        ctx.stroke();
        // Glyph packets running down the lines: bids flowing to the loan.
        for (let r = 0; r < rimX.length; r += 1) {
          const u = (now * 0.35 + r * 0.37) % 1;
          const ex = payX + ((r / Math.max(1, rimX.length - 1)) - 0.5) * payW * 0.5;
          const ey = payY - payH / 2;
          blit((r * 5 + Math.floor(now * 4)) % GLYPHS.length, mint ? C_MINT : C_PALE, rimX[r]! + (ex - rimX[r]!) * u, rimY[r]! + (ey - rimY[r]!) * u, 0.8, ropeA * 1.6);
        }
      }

      // ---------- Payload: the loan ----------
      ctx.save();
      ctx.translate(payX, payY);
      ctx.rotate(-sway * 0.6);
      const r = 12;
      ctx.globalAlpha = 1;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(-payW / 2, -payH / 2, payW, payH, r);
      else ctx.rect(-payW / 2, -payH / 2, payW, payH);
      ctx.fillStyle = 'rgba(10,15,26,0.82)';
      ctx.fill();
      const danger = f.hf < 1.1 && s.open < 0.5;
      ctx.strokeStyle = danger ? 'rgba(255,140,50,0.75)' : s.open > 0.5 ? 'rgba(61,230,201,0.8)' : 'rgba(190,205,240,0.4)';
      ctx.lineWidth = 1.25;
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(214,224,255,0.7)';
      ctx.font = `500 ${Math.round(payH * 0.17)}px ${family}`;
      ctx.fillText('LOAN #7 · HF', 0, -payH * 0.2);
      ctx.fillStyle = danger ? '#ffb224' : s.open > 0.5 ? '#3de6c9' : '#eef2f8';
      ctx.font = `600 ${Math.round(payH * 0.36)}px ${family}`;
      ctx.fillText(f.hf.toFixed(3), 0, payH * 0.16);
      ctx.restore();

      // ---------- Altimeter tape (phones and tablets; on desktop the payload reads the HF) ----------
      if (wide) return;
      const rx = cx + Rx * (wide ? 1.7 : 1.42);
      const yTop = cy - Ry * 1.1;
      const yBot = cy + ropeLen + payH * 0.5;
      const hfToY = (v: number) => yTop + ((1.3 - Math.min(1.3, Math.max(0.98, v))) / 0.32) * (yBot - yTop);
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = '#9fb2e0';
      for (let v = 0.98; v <= 1.3001; v += 0.02) {
        const y = hfToY(v);
        const major = Math.abs((v * 100) % 10) < 0.01;
        ctx.fillRect(rx, y, major ? 10 : 5, 1);
      }
      ctx.fillRect(rx, yTop, 1, yBot - yTop);
      ctx.font = `500 ${glyphPx - 2}px ${family}`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      const band = (v: number, label: string, color: string) => {
        const y = hfToY(v);
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = color;
        ctx.fillRect(rx - 22, y, 34, 1);
        ctx.fillText(label, rx - 28, y);
      };
      band(1.05, '1.05 RESCUE', '#ffb224');
      band(1.0, '1.00 LIQ', '#ff5233');
      const my = hfToY(f.hf);
      ctx.globalAlpha = 1;
      ctx.fillStyle = f.hf < 1.1 && s.open < 0.5 ? '#ffb224' : '#3de6c9';
      ctx.beginPath();
      ctx.moveTo(rx + 2, my);
      ctx.lineTo(rx + 12, my - 5);
      ctx.lineTo(rx + 12, my + 5);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 1;
    };

    resize();
    // Rebuild the atlas once the mono face is ready (the first atlas may use the fallback).
    let alive = true;
    document.fonts?.load(`500 13px ${family}`).then(() => {
      if (!alive) return;
      resize();
      if (still) drawStill();
    }, () => {});
    let raf = 0;
    let last = performance.now();
    let visible = true;
    let running = false;

    const loop = (nowMs: number) => {
      const dt = Math.min(0.05, (nowMs - last) / 1000);
      last = nowMs;
      draw(heroFrame(timeRef.current ?? 0), dt, nowMs / 1000);
      raf = requestAnimationFrame(loop);
    };
    const start = () => {
      if (running || still || !visible || document.hidden) return;
      running = true;
      last = performance.now();
      raf = requestAnimationFrame(loop);
    };
    const stop = () => {
      running = false;
      cancelAnimationFrame(raf);
    };
    const drawStill = () => draw(heroFrame(timeRef.current ?? finalHeroFrame().t), 0, 0);

    const ro = new ResizeObserver(() => {
      resize();
      if (still) drawStill();
    });
    ro.observe(canvas);
    const io = new IntersectionObserver(([entry]) => {
      visible = !!entry?.isIntersecting;
      if (visible) start();
      else stop();
    });
    io.observe(canvas);
    const onVis = () => (document.hidden ? stop() : start());
    document.addEventListener('visibilitychange', onVis);
    const onMove = (e: PointerEvent) => {
      pointerX = (e.clientX / window.innerWidth - 0.5) * 2;
      pointerY = (e.clientY / window.innerHeight - 0.5) * 2;
    };
    const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    if (finePointer && !still) window.addEventListener('pointermove', onMove, { passive: true });

    if (still) drawStill();
    else start();

    return () => {
      alive = false;
      stop();
      ro.disconnect();
      io.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pointermove', onMove);
    };
  }, [still, timeRef]);

  return <canvas ref={canvasRef} className={className} aria-hidden="true" role="presentation" />;
}
