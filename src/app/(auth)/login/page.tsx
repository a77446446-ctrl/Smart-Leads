'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Send } from 'lucide-react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useUser } from '@/store/useUser';
import type { User } from '@/types';
import { Logo } from '@/components/Logo';
import { useBranding, useDisplayBrandName } from '@/components/BrandingProvider';
import { PUBLICATION_ID_PATTERN, publicationLoginTarget, publicationPath } from '@/lib/publication-links';

const maxLaunchPattern = new RegExp(`^(lead|listen|purchase)_(${PUBLICATION_ID_PATTERN})$`, 'i');

function startDestination(initData?: string): string {
  const startParam = initData ? new URLSearchParams(initData).get('start_param') : null;
  const search = new URLSearchParams(window.location.search);
  const match = maxLaunchPattern.exec(startParam || search.get('WebAppStartParam') || '');
  if (!match) return publicationLoginTarget(search.get('next')) ?? '/dashboard';
  const action = match[1].toLowerCase();
  return action === 'purchase' ? `/my-leads?lead=${encodeURIComponent(match[2])}` : publicationPath(match[2], action === 'listen');
}
async function destinationAfterLegal(user: User, destination: string): Promise<string> {
  if (user.role === 'admin') return destination;
  const response = await fetch('/api/legal/acceptance', { cache: 'no-store' });
  if (!response.ok) throw new Error('Не удалось проверить документы');
  const acceptance = await response.json() as { accepted?: boolean };
  return acceptance.accepted ? destination : `/consent?next=${encodeURIComponent(destination)}`;
}
export default function LoginPage() {
  const brand = useBranding();
  const displayBrandName = useDisplayBrandName();
  const router = useRouter();
  const setUser = useUser((state) => state.setUser);
  const [loading, setLoading] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [error, setError] = useState('');
  const [isInsideMax, setIsInsideMax] = useState<boolean | null>(null);
  const [nextQuery, setNextQuery] = useState('');
  const telegramDialog = useRef<HTMLDialogElement>(null);
  const [telegramLinkCopied, setTelegramLinkCopied] = useState(false);
  const [telegramManualLink, setTelegramManualLink] = useState('');
  const isLocalDevelopment = process.env.NODE_ENV !== 'production';

  useEffect(() => {
    window.WebApp?.ready?.();
    window.WebApp?.expand?.();
    
    // Simple check: if there is initData, we are definitely inside MAX.
    // If not, we might still be inside MAX but just opened it without initData? 
    // Usually WebApp.initData is always there in a mini app.
    setIsInsideMax(!!window.WebApp?.initData);
    const loginParams = new URLSearchParams(window.location.search);
    const destination = publicationLoginTarget(loginParams.get('next'));
    if (destination) setNextQuery(`?next=${encodeURIComponent(destination)}`);
    const loginError = loginParams.get('error');
    if (loginError) {
      const messages: Record<string, string> = {
        session_expired: 'Сессия истекла. Войдите снова, чтобы открыть ленту.',
        max_not_configured: 'Не удалось войти через MAX: бот пока не настроен владельцем приложения.',
        telegram_not_configured: 'Не удалось войти через Telegram: нужны Client ID и Client Secret из BotFather.',
        telegram_cancelled: 'Вход через Telegram отменён.',
        telegram_blocked: 'Учётная запись Telegram заблокирована.',
        telegram_failed: 'Не удалось войти через Telegram. Повторите попытку.',
      };
      setError(messages[loginError] || 'Не удалось войти. Повторите попытку.');
    }

    fetch('/api/profile', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) return null;
        return response.json() as Promise<User>;
      })
      .then(async (profile) => {
        if (!profile) return;
        const destination = startDestination(window.WebApp?.initData);
        const target = await destinationAfterLegal(profile, destination);
        setUser(profile);
        router.replace(target);
      })
      .catch(() => setError('Не удалось проверить текущую сессию'))
      .finally(() => setCheckingSession(false));
  }, [router, setUser]);

  const authenticate = async () => {
    setError('');
    const initData = window.WebApp?.initData;
    if (!initData) {
      setError('Откройте приложение кнопкой из официального бота MAX.');
      return;
    }

    setLoading(true);
    try {
      const response = await fetch('/api/auth/max', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initData }),
      });
      const data = await response.json() as { user?: User; error?: string };
      if (!response.ok || !data.user) throw new Error(data.error || 'Не удалось войти через MAX');
      const destination = startDestination(initData);
      const target = await destinationAfterLegal(data.user, destination);
      setUser(data.user);
      router.replace(target);
      router.refresh();
    } catch (authenticationError) {
      setError(authenticationError instanceof Error ? authenticationError.message : 'Не удалось войти через MAX');
    } finally {
      setLoading(false);
    }
  };

  const showTelegramHelp = (event: React.MouseEvent<HTMLAnchorElement>) => {
    const dialog = telegramDialog.current;
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey
      || !window.matchMedia('(pointer: coarse), (max-width: 639px)').matches || !dialog?.showModal) return;
    event.preventDefault();
    setTelegramLinkCopied(false);
    setTelegramManualLink('');
    dialog.showModal();
  };

  const copyLoginLink = async () => {
    const link = new URL(`/login${nextQuery}`, window.location.origin).href;
    try {
      await navigator.clipboard.writeText(link);
      setTelegramManualLink('');
      setTelegramLinkCopied(true);
    } catch {
      setTelegramLinkCopied(false);
      setTelegramManualLink(link);
    }
  };

  return (
    <div className="min-h-screen bg-white flex flex-col items-center justify-between p-4 sm:p-6 overflow-hidden relative font-sans">
      <div className="pt-2 flex items-center w-full">
        <Logo layout="login" className="max-w-full" />
      </div>

      {brand.heroImageUrl ? (
        <div className="flex w-full max-w-sm flex-1 items-center justify-center py-6">
          <div className="relative h-[min(52vh,460px)] min-h-[260px] w-full">
            <Image src={brand.heroImageUrl} alt="Иллюстрация главной страницы" fill unoptimized priority sizes="(max-width: 640px) 100vw, 384px" className="object-contain" />
          </div>
        </div>
      ) : (
        <div className="flex-1 w-full max-w-sm flex items-center justify-center my-2">
          <div className="w-full border border-zinc-200 bg-zinc-50 p-8 my-8">
            <span className="inline-block bg-accent px-3 py-1 text-xs font-bold uppercase">Ваша лента</span>
            <p className="mt-5 text-2xl font-black leading-tight">{brand.tagline}</p>
            <p className="mt-4 text-sm leading-relaxed text-zinc-600">{brand.welcomeText}</p>
          </div>
        </div>
      )}

      <div className="w-full max-w-sm space-y-4 pb-6 relative z-10">
        <div className="bg-white border-2 border-black p-6 space-y-4">
          <h1 className="text-black font-black text-lg uppercase tracking-tight leading-tight">{brand.heroImageUrl ? brand.tagline : displayBrandName}</h1>
          <p className="text-[#555] text-sm font-medium leading-relaxed">
            {brand.description}
          </p>
          {brand.heroImageUrl && brand.welcomeText && <p className="text-[#555] text-sm font-medium leading-relaxed">{brand.welcomeText}</p>}
        </div>

        {error && (
          <div role="alert" className="bg-red-50 border-2 border-red-600 px-4 py-3 text-sm font-bold text-red-700">
            {error}
          </div>
        )}

        {isInsideMax === true && (
          <button
            type="button"
            onClick={authenticate}
            disabled={loading || checkingSession}
            className="w-full bg-gradient-to-r from-[#27b9f5] via-[#386af5] to-[#8648dd] text-white border-2 border-black py-4 px-2 text-xs sm:text-sm font-black uppercase tracking-wider hover:brightness-110 disabled:opacity-60 disabled:cursor-not-allowed active:scale-[0.98] transition-all flex items-center justify-center gap-2 text-center"
          >
            {(loading || checkingSession) ? <Loader2 size={22} className="animate-spin shrink-0" /> : <Image src="/max-logo.png" alt="" width={24} height={24} className="shrink-0 rounded-[5px]" />}
            <span>{checkingSession ? 'ПРОВЕРЯЕМ СЕССИЮ' : loading ? 'ВХОДИМ ЧЕРЕЗ MAX' : 'Войти через MAX'}</span>
          </button>
        )}

        {isInsideMax === false && (
          <a
            href={`/api/auth/max-link${nextQuery}`}
            className="w-full bg-gradient-to-r from-[#27b9f5] via-[#386af5] to-[#8648dd] text-white border-2 border-black py-4 px-2 text-xs sm:text-sm font-black uppercase tracking-wider hover:brightness-110 active:scale-[0.98] transition-all flex items-center justify-center gap-2 text-center"
          >
            <Image src="/max-logo.png" alt="" width={24} height={24} className="shrink-0 rounded-[5px]" />
            <span>Войти через MAX</span>
          </a>
        )}

        <a
          href={`/api/auth/telegram/start${nextQuery}`}
          onClick={showTelegramHelp}
          className="w-full bg-[#229ED9] text-white border-2 border-black py-4 px-2 text-xs sm:text-sm font-black uppercase tracking-wider hover:brightness-95 active:scale-[0.98] transition-all flex items-center justify-center gap-2 text-center"
        >
          <Send size={18} className="shrink-0" />
          <span>Войти через Telegram</span>
        </a>
        <a
          href={`/api/auth/telegram/start?manual=1${nextQuery ? `&${nextQuery.slice(1)}` : ''}`}
          className="block text-center text-xs text-zinc-600 underline"
        >
          Не открывается Telegram?
        </a>
        <dialog
          ref={telegramDialog}
          aria-labelledby="telegram-login-title"
          className="m-auto w-[calc(100%-2rem)] max-w-sm border-2 border-black bg-white p-6 text-black shadow-[4px_4px_0_#000] backdrop:bg-black/50"
        >
          <h2 id="telegram-login-title" className="text-lg font-black">Вход через Telegram</h2>
          <p className="mt-3 text-sm leading-relaxed text-zinc-700">
            Если вход не открывается в Яндекс Браузере или внутри Telegram, скопируйте ссылку и откройте её в Google Chrome. Если Telegram у вас работает через VPN, оставьте его включённым.
          </p>
          <button type="button" onClick={copyLoginLink} className="mt-4 w-full border border-black bg-white px-3 py-3 text-sm font-bold">
            Скопировать ссылку
          </button>
          {telegramManualLink && (
            <input
              aria-label="Ссылка для открытия в Chrome"
              readOnly
              value={telegramManualLink}
              onFocus={(event) => event.currentTarget.select()}
              className="mt-2 w-full border border-zinc-500 p-2 text-sm"
            />
          )}
          {telegramLinkCopied && <p role="status" className="mt-2 text-sm">Ссылка скопирована</p>}
          <a href={`/api/auth/telegram/start${nextQuery}`} className="mt-3 block border border-black bg-[#229ED9] px-3 py-3 text-center text-sm font-bold text-white">
            Продолжить в этом браузере
          </a>
          <button type="button" onClick={() => telegramDialog.current?.close()} className="mt-3 block w-full py-2 text-center text-sm underline">
            Закрыть
          </button>
        </dialog>

        {isLocalDevelopment && (
          <>
            <a
              href="/api/dev/login"
              className="w-full bg-black text-white border-2 border-black py-4 px-2 text-xs sm:text-sm font-bold uppercase tracking-wider hover:bg-zinc-800 active:scale-[0.98] transition-all flex items-center justify-center gap-2 text-center"
            >
              Войти в рабочее приложение
            </a>
            <button
              type="button"
              onClick={() => router.push('/demo')}
              className="w-full bg-white text-black border-2 border-black py-4 px-2 text-xs sm:text-sm font-bold uppercase tracking-wider hover:bg-zinc-100 active:scale-[0.98] transition-all flex items-center justify-center gap-2 text-center"
            >
              Открыть презентационное демо
            </button>
          </>
        )}

        <div className="pt-2 text-center text-[10px] font-black uppercase tracking-widest text-zinc-400">
          {displayBrandName} &copy; {new Date().getFullYear()}
        </div>
      </div>
    </div>
  );
}
