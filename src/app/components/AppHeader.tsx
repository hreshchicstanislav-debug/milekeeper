'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useCopy } from '@/lib/i18n/client';
import { stripLocale } from '@/lib/i18n/routing';
import Account from './TopBreadcrumbsBar';
import LanguageSwitcher from './LanguageSwitcher';
import ModalSheet from './ModalSheet';
import Notifications from './Notifications';
import PendingLink from './PendingLink';
import { Icon } from './Icon';

type Theme = 'auto' | 'light' | 'dark';
function storedTheme(): Theme {
  try {
    const value = localStorage.getItem('mk-theme');
    if (value === 'dark' || value === 'light') return value;
  } catch { /* Use system colours when storage is unavailable. */ }
  return 'auto';
}

function applyTheme(mode: Theme) {
  if (mode === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = mode;
  const dark = mode === 'dark' || (mode === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  window.dispatchEvent(new Event('mk-theme'));
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#101620' : '#f3f5f9');
}

function Settings({ close, personal, demo }: { close: () => void; personal: boolean; demo: boolean }) {
  const { t, RU } = useCopy();
  const [mode, setMode] = useState(storedTheme);
  const [draft, setDraft] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => () => applyTheme(storedTheme()), []);
  function save() {
    try {
      localStorage.setItem('mk-theme', mode);
      setFailed(false);
      if (draft) setSaved(true);
      else close();
    } catch { setFailed(true); }
  }
  return <ModalSheet label={t('Настройки')} onClose={close} localeControl={false} returnFocusSelector=".settings-trigger">
    <div className="settings-content">
      <div className="form-header-content">
        <h2>{t('Настройки')}</h2>
        <button className="close-button" aria-label={RU.common.close} onClick={close}><Icon name="close" /></button>
      </div>
      <label htmlFor="theme">{t('Оформление')}</label>
      <select id="theme" value={mode} onChange={event => {
        const value = event.target.value as Theme;
        setSaved(false);
        setMode(value);
        applyTheme(value);
      }}>
        <option value="auto">{t('Авто')}</option>
        <option value="light">{t('Светлая')}</option>
        <option value="dark">{t('Тёмная')}</option>
      </select>
      <button className="btn-primary" onClick={save}>{t('Сохранить тему')}</button>
      {saved && <p role="status">{t('Тема сохранена')}</p>}
      {failed && <p role="alert">{t('Не удалось сохранить тему на устройстве')}</p>}
      <div className="row language-row">{t('Язык интерфейса')}<LanguageSwitcher persistPreference={!demo} /></div>
      {personal && <><Notifications onDraft={setDraft} /><Account /></>}
    </div>
  </ModalSheet>;
}

export default function AppHeader({ personal, demo }: { personal: boolean; demo: boolean }) {
  const { RU, path, t } = useCopy();
  const route = stripLocale(usePathname());
  const [settingsRoute, setSettingsRoute] = useState<string | null>(null);
  if (settingsRoute !== null && settingsRoute !== route) setSettingsRoute(null);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const system = matchMedia('(prefers-color-scheme: dark)');
    const refresh = () => applyTheme((document.documentElement.dataset.theme as Theme) || 'auto');
    refresh();
    system.addEventListener('change', refresh);
    window.addEventListener('pageshow', refresh);
    return () => {
      system.removeEventListener('change', refresh);
      window.removeEventListener('pageshow', refresh);
    };
  }, []);
  const detail = route.startsWith('/items/');
  return <header className="app-header row">
    {detail ? <>
      <Link scroll={false} href={path('/items')} aria-label={t('Назад')} className="circle item-details-page-back">
        <PendingLink /><Icon name="back" />
      </Link>
      <b>{RU.nav.items}</b>
    </> : route === '/items' || route === '/history'
      ? <h1>{route === '/items' ? RU.items.title : RU.history.title}</h1>
      : <div className="brand" role={route === '/' ? 'heading' : undefined} aria-level={route === '/' ? 1 : undefined} aria-label={route === '/' ? RU.nav.home : undefined}><Icon name="logo" />MileKeeper</div>}
    {!route.startsWith('/auth/') && <button aria-haspopup="dialog" className="circle settings-trigger"
      aria-label={t('Настройки')} onClick={() => setSettingsRoute(route)}><Icon name="set" /></button>}
    {settingsRoute === route && <Settings close={() => setSettingsRoute(null)} personal={personal} demo={demo} />}
  </header>;
}
