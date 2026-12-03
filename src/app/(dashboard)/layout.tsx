'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowUp, Loader2, Wallet } from 'lucide-react';
import { BottomNav } from '@/components/ui/BottomNav';
import { LegalFooter } from '@/components/legal/LegalFooter';
import { PaymentReturnWatcher } from '@/components/payments/PaymentReturnWatcher';
import { useUser } from '@/store/useUser';
import type { User } from '@/types';
import { Logo } from '@/components/Logo';
import { redirectOnExpiredSession } from '@/lib/auth/browser-session';
import { PublicationSpeechEnabled } from '@/components/cards/PublicationSpeechButton';

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { user, setUser } = useUser();
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState(false);
  const [showScrollTop, setShowScrollTop] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let checking = false;

    const checkSession = async () => {
      if (checking) return;
      checking = true;
      try {
        const response = await fetch('/api/profile', {
          cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
        });
        if (!controller.signal.aborted) redirectOnExpiredSession(response);
      } catch {
        // При следующем обращении к серверу проверка повторится.
      } finally {
        checking = false;
      }
    };

    const checkWhenVisible = () => {
      if (!document.hidden && useUser.getState().isAuthenticated) void checkSession();
    };
    const checkAfterRestore = (event: PageTransitionEvent) => {
      if (event.persisted) checkWhenVisible();
    };

    const loadUser = async () => {
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]);
        const profileResponse = await fetch('/api/profile', { cache: 'no-store', signal });
        if (controller.signal.aborted || redirectOnExpiredSession(profileResponse)) return;
        if (!profileResponse.ok) throw new Error('Не удалось загрузить профиль');
        const profile = await profileResponse.json() as User;

        if (profile.role === 'user') {
          const acceptanceResponse = await fetch('/api/legal/acceptance', { cache: 'no-store', signal });
          if (controller.signal.aborted || redirectOnExpiredSession(acceptanceResponse)) return;
          if (!acceptanceResponse.ok) throw new Error('LEGAL_STATUS_UNAVAILABLE');
          const acceptance = await acceptanceResponse.json() as { accepted?: boolean };
          if (controller.signal.aborted) return;
          if (!acceptance.accepted) {
            setUser(null);
            const next = `${window.location.pathname}${window.location.search}`;
            router.replace(`/consent?next=${encodeURIComponent(next)}`);
            return;
          }
        }

        if (!controller.signal.aborted) setUser(profile);
      } catch {
        if (!controller.signal.aborted) setAuthError(true);
      } finally {
        if (!controller.signal.aborted) setAuthLoading(false);
      }
    };

    void loadUser();
    document.addEventListener('visibilitychange', checkWhenVisible);
    window.addEventListener('pageshow', checkAfterRestore);
    return () => {
      controller.abort();
      document.removeEventListener('visibilitychange', checkWhenVisible);
      window.removeEventListener('pageshow', checkAfterRestore);
    };
  }, [router, setUser]);
  useEffect(() => {
    const handleScroll = () => setShowScrollTop(window.scrollY > 300);
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  if (authError) {
    return (
      <div role="alert" className="min-h-screen flex flex-col gap-4 items-center justify-center bg-[#efefef] p-6 text-center text-black">
        <p>Не удалось загрузить данные. Попробуйте ещё раз.</p>
        <button type="button" className="border border-black bg-white px-4 py-2 font-bold" onClick={() => window.location.reload()}>Повторить</button>
      </div>
    );
  }

  if (authLoading || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#efefef]">
        <Loader2 className="animate-spin text-black" size={32} />
      </div>
    );
  }


  return (
    <div className="min-h-screen bg-[#efefef] text-black pb-24 relative">
      <header className="sticky top-0 z-40 bg-white border-b border-black px-4 py-4 sm:px-6 flex justify-between items-center gap-2">
        <Logo size="md" layout="header" className="max-w-[75%]" />
        {user.monetizationEnabled !== false && (
          <div className="flex items-center gap-1.5 bg-white px-2 py-1.5 sm:gap-2 sm:px-3 border border-black shadow-[2px_2px_0px_0px_rgba(0,0,0,1)]">
            <Wallet size={16} className="text-black" />
            <span className="text-sm font-black">{user.balance} ₽</span>
          </div>
        )}
      </header>

      <PublicationSpeechEnabled.Provider value={user.publicationSpeechEnabled !== false}>
        <main className="px-6 py-6 max-w-2xl mx-auto">{children}</main>
      </PublicationSpeechEnabled.Provider>
      <LegalFooter />
      <PaymentReturnWatcher />

      {showScrollTop && (
        <button
          type="button"
          aria-label="Наверх"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          className="fixed bottom-24 right-4 z-40 bg-accent text-black p-3 border border-black shadow-[4px_4px_0_0_#000] hover:brightness-95 hover:-translate-y-1 transition-all"
        >
          <ArrowUp size={24} className="stroke-[3]" />
        </button>
      )}
      <BottomNav />
    </div>
  );
}
