'use client';

import { rememberReturn } from '@/lib/auth/recoveryPath';
import { saveOAuthLocale } from '@/lib/i18n/routing';
import { useCopy } from '@/lib/i18n/client';

import { useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { createBrowserClient } from '@/lib/supabase/browserClient';
import { localizedPath } from '@/lib/i18n/routing';
import { loginChoiceCopy } from '@/lib/demo/copy';

export default function LoginPageClient() {
  const { t, errorMessageText, locale } = useCopy();
  const searchParams = useSearchParams();
  const error = searchParams.get('error');
  const [isLoading, setIsLoading] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const { supabase, configError } = useMemo(() => {
    try {
      return { supabase: createBrowserClient(), configError: null };
    } catch (e) {
      return { supabase: null, configError: e instanceof Error ? e.message : String(e) };
    }
  }, []);

  const handleGoogleLogin = async () => {
    setLocalError(null);
    setIsLoading(true);

    try {
      if (!supabase) {
        throw new Error('Supabase client is not configured.');
      }

      saveOAuthLocale(locale);
      rememberReturn(searchParams.get('next'), locale);
      // redirectTo: prefer current origin to avoid hardcoding domains/ports
      const redirectTo = `${window.location.origin}/auth/callback`;

      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo,
        },
      });

      if (error) {
        throw error;
      }

      // In most cases Supabase will redirect immediately.
      if (data?.url) {
        window.location.assign(data.url);
      }
    } catch (e) {
      setLocalError(e instanceof Error ? e.message : String(e));
      setIsLoading(false);
    }
  };

  return (
    <div className="panel pad">
      <h1 style={{ fontSize: '1.5rem', marginBottom: 'var(--sp-4, 1rem)' }}>{t("Вход")}</h1>

      {error && (
        <div style={{ marginBottom: 'var(--sp-3, 0.75rem)', color: 'var(--r)' }}>

          {t("Ошибка авторизации. Попробуйте ещё раз.")}
        </div>
      )}

      {(localError || configError) && (
        <div style={{ marginBottom: 'var(--sp-3, 0.75rem)', color: 'var(--r)', whiteSpace: 'pre-wrap' }}>
          {errorMessageText(localError || configError || '')}
        </div>
      )}

      <button
        type="button"
        onClick={handleGoogleLogin}
        disabled={isLoading || !supabase}
        className="add-mileage-button"
        style={{ width: '100%' }}
      >
        {isLoading ? t("Открываем Google…") : loginChoiceCopy[locale].google}
      </button>
      <a className="btn-secondary demo-link-button login-demo-button" href={localizedPath('/demo', locale)}>
        {loginChoiceCopy[locale].demo}
      </a>


      <div style={{ marginTop: 'var(--sp-4, 1rem)', fontSize: '0.875rem', color: 'var(--mut)' }}>

        {t("После входа вы будете перенаправлены на главную страницу.")}
      </div>
    </div>
  );
}
