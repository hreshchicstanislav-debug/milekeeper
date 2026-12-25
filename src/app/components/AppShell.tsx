'use client';

import { usePathname } from 'next/navigation';
import { isDemoPath } from '@/lib/demo/routing';
import AuthGate from './AuthGate';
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
  return <>
    {!demo && <><AuthGate /><ScrollLockRouteGuard /></>}
    <div className={`app-container${demo ? ' demo-shell' : ''}`}>
      <main className="app-main">
        <AppHeader key={stripLocale(pathname)} personal={personal} demo={demo} />
        <PageContent>{children}</PageContent>
      </main>
      {personal && <BottomNav />}
    </div>
  </>;
}
