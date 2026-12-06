import { ViewTransition, type ReactNode } from 'react';

/**
 * Route change motion: the old page lifts and blurs out, the new one settles in (CSS in globals.css).
 * React only animates navigations (Link, router.push), never history traversal, and the
 * reduced-motion media query turns the animation off entirely.
 */
export function PageTransition({ children }: { children: ReactNode }) {
  return (
    <ViewTransition enter="page-in" exit="page-out" default="none">
      {children}
    </ViewTransition>
  );
}
