'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LayoutDashboard, ListChecks, CreditCard, UserCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useUser } from '@/store/useUser';
import { themePresentation } from '@/lib/application-theme';

const adminProfileItem = { icon: UserCircle, label: 'Профиль', href: '/profile' };

export const BottomNav = () => {
  const pathname = usePathname();
  const { user } = useUser();
  const presentation = themePresentation(user?.applicationTheme);
  const userNavItems = [
    { icon: LayoutDashboard, label: 'Лента', href: '/dashboard' },
    { icon: ListChecks, label: presentation.myItemsLabel, href: '/my-leads' },
    { icon: CreditCard, label: 'Подписки', href: '/subscriptions' },
  ];
  const navItems = [...userNavItems, adminProfileItem];

  return (
    <div className="fixed bottom-0 left-0 right-0 h-20 bg-white border-t border-black flex justify-around items-center px-4 pb-4 z-50">
      {navItems.map((item) => {
        const isActive = pathname === item.href;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={pathname === item.href ? 'page' : undefined}
            className={cn(
              'relative isolate flex flex-col items-center gap-1 transition-colors mt-2 min-w-14 rounded-full px-2 py-1 active:opacity-80',
              isActive ? 'text-black' : 'text-black/50 hover:text-black/80',
            )}
          >
            {isActive && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -inset-x-3 -inset-y-1.5 z-0 rounded-full blur-md"
                style={{
                  background:
                    'radial-gradient(ellipse at center, rgb(var(--accent-rgb) / 0.95) 0%, rgb(var(--accent-rgb) / 0.55) 45%, rgb(var(--accent-rgb) / 0) 75%)',
                }}
              />
            )}
            <item.icon size={24} strokeWidth={isActive ? 2.5 : 2} className="relative z-10" />
            <span className={cn('relative z-10 text-[9px] uppercase tracking-widest text-center leading-tight', isActive ? 'font-bold' : 'font-bold')}>{item.label}</span>
          </Link>
        );
      })}
    </div>
  );
};
