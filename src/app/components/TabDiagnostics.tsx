'use client';

import { useEffect } from 'react';
import { stripLocale } from '@/lib/i18n/routing';
import { useCopy } from '@/lib/i18n/client';

const key = 'mk-tab-times';
let counted = false;

// Opt in with five taps on the heading. Store only fixed labels, elapsed
// milliseconds and a counter in this window, never a path or an identifier.
export default function TabDiagnostics() {
  const { t } = useCopy();
  useEffect(() => {
    let taps = 0, last = 0, frame = 0;
    function read(): string[] | null {
      try {
        const value = JSON.parse(sessionStorage.getItem(key) ?? 'null');
        return Array.isArray(value) ? value : null;
      } catch { return null; }
    }
    function save(rows: string[]) {
      try { sessionStorage.setItem(key, JSON.stringify(rows.slice(-16))); } catch { /* Private browsing. */ }
    }
    const rows = read();
    if (rows && !counted) {
      counted = true;
      save([...rows, 'NEW DOCUMENT']);
    }
    function toggle(event: MouseEvent) {
      if (!(event.target instanceof Element) || !event.target.closest('.app-header .brand, .app-header h1')) return;
      const now = performance.now();
      taps = now - last < 700 ? taps + 1 : 1;
      last = now;
      if (taps !== 5) return;
      taps = 0;
      const log = read();
      if (log) {
        const title = t('Вкладка · отклик / экран, мс');
        if (confirm([title, ...log, t('OK — удалить и выключить')].join('\n'))) {
          sessionStorage.removeItem(key);
        }
      } else if (confirm(t('Включить локальный замер вкладок?'))) {
        counted = true;
        save(['START']);
      }
    }
    function measure(event: PointerEvent) {
      if (!(event.target instanceof Element)) return;
      const link = event.target.closest<HTMLAnchorElement>('.bottom-nav a');
      if (!link || !read()) return;
      const route = stripLocale(link.pathname);
      const name = route === '/' ? 'Home' : route === '/history' ? 'History' : 'Items';
      const selector = route === '/' ? '.home-content' : route === '/history'
        ? '.history-list,.page-content .empty-state' : '.add-item-section';
      const start = performance.now();
      let active = -1;
      cancelAnimationFrame(frame);
      function tick() {
        const elapsed = Math.round(performance.now() - start);
        if (active < 0 && link?.classList.contains('active')) active = elapsed;
        if (elapsed > 15000) return;
        if (active >= 0 && stripLocale(location.pathname) === route && document.querySelector(selector)) {
          frame = requestAnimationFrame(() => {
            const log = read();
            if (log) save([...log, name + ' ' + active + ' / ' + Math.round(performance.now() - start)]);
          });
        } else frame = requestAnimationFrame(tick);
      }
      frame = requestAnimationFrame(tick);
    }
    document.addEventListener('click', toggle);
    document.addEventListener('pointerdown', measure, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('click', toggle);
      document.removeEventListener('pointerdown', measure);
    };
  }, [t]);
  return null;
}
