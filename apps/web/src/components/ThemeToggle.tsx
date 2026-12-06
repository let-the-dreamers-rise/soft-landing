'use client';

import { useCallback, useSyncExternalStore } from 'react';
import styles from './ThemeToggle.module.css';

export type Theme = 'dark' | 'light';
const KEY = 'sl-theme';

/** Runs before first paint (inline in <head>) so a stored light theme never flashes dark. */
export const THEME_BOOT_SCRIPT = `try{var t=localStorage.getItem('${KEY}');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch(e){}`;

const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function read(): Theme {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

/** Dark first. The choice is stored per browser; the meta theme colour follows it. */
export function ThemeToggle({ className }: { className?: string }) {
  const theme = useSyncExternalStore(subscribe, read, () => 'dark' as Theme);
  const next: Theme = theme === 'dark' ? 'light' : 'dark';

  const toggle = useCallback(() => {
    const apply = () => {
      document.documentElement.dataset.theme = next;
      try {
        localStorage.setItem(KEY, next);
      } catch {
        /* private mode: the choice lasts for this page only */
      }
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', next === 'light' ? '#f2f0ea' : '#04060b');
      listeners.forEach((l) => l());
    };
    const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (doc.startViewTransition && !reduce) doc.startViewTransition(apply);
    else apply();
  }, [next]);

  return (
    <button
      type="button"
      className={`${styles.toggle} ${className ?? ''}`}
      onClick={toggle}
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme`}
      data-theme-state={theme}
    >
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false" className={styles.icon}>
        <mask id="sl-moon">
          <rect width="24" height="24" fill="#fff" />
          <circle className={styles.bite} cx="17" cy="7" r="6" fill="#000" />
        </mask>
        <circle className={styles.core} cx="12" cy="12" r="5.2" mask="url(#sl-moon)" fill="currentColor" />
        <g className={styles.rays} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
        </g>
      </svg>
    </button>
  );
}
