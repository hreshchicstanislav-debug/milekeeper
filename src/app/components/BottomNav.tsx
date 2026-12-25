'use client';

import { stripLocale } from '@/lib/i18n/routing';
import { useCopy } from '@/lib/i18n/client';

import { Icon } from './Icon';
import Link from 'next/link';
import PendingLink from './PendingLink';
import { useLayoutEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';

export default function BottomNav() {
  const { RU, t, path } = useCopy();
  const pathname = stripLocale(usePathname());
  const navRef = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const measure = () => document.documentElement.style.setProperty('--tabbar-height', `${nav.getBoundingClientRect().height}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(nav);
    return () => observer.disconnect();
  }, []);

  // Anonymous prefetch can cache a login redirect before OAuth cookies arrive.
  const navItems = [
    { href: '/', label: RU.nav.home, icon: 'home' },
    { href: '/items', label: RU.nav.items, icon: 'tool' },
    { href: '/history', label: RU.nav.history, icon: 'time' },
  ] as const;

  return (
    <nav ref={navRef} className="bottom-nav" aria-label={t("Основная навигация")}>
      {navItems.map((item) => {
        const isActive = pathname === item.href || (item.href !== '/' && pathname.startsWith(`${item.href}/`));
        return (
          <Link
            key={item.href}
            href={path(item.href)}
            prefetch={pathname === '/login' || pathname === '/auth/callback' || pathname === '/auth/recover' ? false : undefined}
            aria-current={isActive ? 'page' : undefined}
            className={`nav-item ${isActive ? 'active' : ''}`}
          >
            <PendingLink />
            <Icon name={item.icon} />
            <span className="nav-label">{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

