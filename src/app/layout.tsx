import type { Metadata, Viewport } from 'next';
import './globals.css';
import { ToastProvider } from './components/ToastProvider';
import { getCopy } from '@/lib/i18n/server';
import { LocaleProvider } from '@/lib/i18n/client';
import AppShell from './components/AppShell';
export async function generateMetadata(): Promise<Metadata> {
  const { RU, locale } = await getCopy();
  return { title: RU.metadata.title, description: RU.metadata.description, manifest: locale === 'en' ? '/manifest.webmanifest?lang=en' : '/manifest.webmanifest' };
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#f3f5f9',
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { locale } = await getCopy();
  return (
    <html lang={locale} suppressHydrationWarning>
      <head>
        {/* Set the palette before first paint, including during session recovery. */}
        <script dangerouslySetInnerHTML={{ __html: `try{var mode=localStorage.getItem('mk-theme');if(mode==='light'||mode==='dark')document.documentElement.dataset.theme=mode}catch{}` }} />
      </head>
      <body>
        <LocaleProvider initialLocale={locale}>
          <ToastProvider>
            <AppShell>{children}</AppShell>
          </ToastProvider>
        </LocaleProvider>
      </body>
    </html>
  );
}
