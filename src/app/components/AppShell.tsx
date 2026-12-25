'use client';

import { usePathname } from 'next/navigation';
import { isDemoPath } from '@/lib/demo/routing';
import { useLayoutEffect, useRef } from 'react';
import AuthGate from './AuthGate';
import TabDiagnostics from './TabDiagnostics';
import BottomNav from './BottomNav';
import AppHeader from './AppHeader';
import ScrollLockRouteGuard from './ScrollLockRouteGuard';
import { stripLocale } from '@/lib/i18n/routing';

// Resolve streamed RSC children in a component fiber, not the <main> host fiber.
// React 19.2 can replay a suspended host fiber without rewinding its hydration
// cursor, matching <main> against its own first child and raising error #418.
function PageContent({ children }: { children: React.ReactNode }) {
  return children;
}

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const demo = isDemoPath(pathname);
  const personal = !demo && stripLocale(pathname) !== '/login' && !pathname.startsWith('/auth/');
  const route = stripLocale(pathname);
  const positions = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    if (!personal) {
      positions.current.clear();
      return;
    }
    if (!['/', '/items', '/history'].includes(route)) return;
    const save = () => {
      if (document.body.style.position !== 'fixed') positions.current.set(route, window.scrollY);
    };
    if (!window.location.hash) window.scrollTo(0, positions.current.get(route) ?? 0);
    window.addEventListener('scroll', save, { passive: true });
    window.addEventListener('click', save, true);
    return () => {
      window.removeEventListener('scroll', save);
      window.removeEventListener('click', save, true);
    };
  }, [personal, route]);
  return <>
    {!demo && <><AuthGate /><ScrollLockRouteGuard /></>}
    <div className={`app-container${demo ? ' demo-shell' : ''}`}>
      <main className="app-main">
        <AppHeader personal={personal} demo={demo} />
        <PageContent>{children}</PageContent>
      </main>
      {personal && <><BottomNav /><TabDiagnostics /></>}
    </div>
  </>;
}
