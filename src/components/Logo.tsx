'use client';

import { useState } from 'react';
import { DEFAULT_BRANDING, hasCustomBrandName } from '@/lib/branding';
import { cn } from '@/lib/utils';
import { useBranding } from '@/components/BrandingProvider';

export function Logo({
  className,
  size = 'lg',
  variant = 'public',
  layout = 'inline',
}: {
  className?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  variant?: 'public' | 'admin';
  layout?: 'inline' | 'login' | 'header';
}) {
  const publicBrand = useBranding();
  const brand = variant === 'admin' ? DEFAULT_BRANDING : publicBrand;
  const [failedUrl, setFailedUrl] = useState('');
  const sizes = { sm: 'text-sm', md: 'text-xl', lg: 'text-3xl', xl: 'text-5xl' };
  const hasCustomLogo = Boolean(brand.logoUrl && failedUrl !== brand.logoUrl);
  const hasCustomName = hasCustomBrandName(brand.name);
  const isDefaultBrand = !hasCustomLogo && !hasCustomName;
  const alignWithWordmark = isDefaultBrand && layout === 'header';
  const wordmark = variant === 'admin' ? '/brand-wordmark-dark.svg' : '/brand-wordmark-light.svg';
  const wordmarkWidths = { sm: 'w-32', md: 'w-[9.5rem]', lg: 'w-[11.5rem]', xl: 'w-60' };

  return (
    <span className={cn(
      'inline-flex min-w-0 items-center gap-2 font-black tracking-tight',
      isDefaultBrand && layout === 'login' && 'w-full flex-col sm:w-auto sm:flex-row',
      alignWithWordmark && 'inline-grid grid-cols-[auto_minmax(0,1fr)] gap-y-1',
      sizes[size],
      className,
    )}>
      {hasCustomLogo ? (
        <img src={brand.logoUrl} alt="" className="h-[1.4em] max-w-[3em] shrink-0 object-contain" onError={() => setFailedUrl(brand.logoUrl)} />
      ) : (
        // Нулевая высота исключает влияние значка на высоту строки с названием.
        <span className={cn('inline-flex shrink-0 items-center', alignWithWordmark && 'col-start-1 row-start-1 h-0')}>
          <img src="/brand-mark.svg" alt="" width={480} height={480} className="h-[1.875em] w-[1.875em] shrink-0 object-contain" />
        </span>
      )}
      {!hasCustomName ? (
        <span className={cn('flex min-w-0 flex-col items-center gap-1', wordmarkWidths[size], alignWithWordmark && 'contents')}>
          <img src={wordmark} alt={brand.name} width={960} height={156} className={cn(
            'block h-auto w-full',
            alignWithWordmark && ['col-start-2 row-start-1 max-w-full', wordmarkWidths[size]],
          )} />
          <span className={cn(
            'flex flex-wrap items-center justify-center gap-x-[3px] gap-y-0.5 text-center text-[10px] font-bold uppercase leading-tight tracking-normal',
            (size === 'lg' || size === 'xl') && 'text-[11px]',
            variant === 'admin' ? 'text-zinc-100' : 'text-zinc-900',
            alignWithWordmark && 'col-start-2 row-start-2',
          )}>
            <span>Работа</span>
            <span className="inline-flex items-center gap-0.5">
              <span aria-hidden="true" className="size-1 shrink-0 rounded-full bg-[#8AB800]" />
              Заказы
            </span>
            <span className="inline-flex items-center gap-0.5">
              <span aria-hidden="true" className="size-1 shrink-0 rounded-full bg-[#8AB800]" />
              Новости
            </span>
          </span>
        </span>
      ) : (
        <span className="min-w-0 break-words">
          {brand.name}
        </span>
      )}
    </span>
  );
}
