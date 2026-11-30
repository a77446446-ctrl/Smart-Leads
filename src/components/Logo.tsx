'use client';

import { useState } from 'react';
import { hasCustomBrandName } from '@/lib/branding';
import { cn } from '@/lib/utils';
import { useBranding, useThemeName } from '@/components/BrandingProvider';

export function Logo({
  className,
  size = 'lg',
  themeName,
}: {
  className?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  themeName?: string | null;
}) {
  const brand = useBranding();
  const contextThemeName = useThemeName();
  const activeThemeName = themeName ?? contextThemeName;
  const [failedUrl, setFailedUrl] = useState('');
  const sizes = { sm: 'text-sm', md: 'text-xl', lg: 'text-3xl', xl: 'text-5xl' };
  const hasCustomLogo = Boolean(brand.logoUrl && failedUrl !== brand.logoUrl);
  const hasCustomName = hasCustomBrandName(brand.name);
  const showThemeWatermark = Boolean(activeThemeName && !hasCustomName);
  const label = showThemeWatermark ? activeThemeName : brand.name;

  return (
    <span className={cn('inline-flex min-w-0 items-center gap-2 font-black tracking-tight', sizes[size], className)}>
      {hasCustomLogo ? (
        <img src={brand.logoUrl} alt="" className="h-[1.4em] max-w-[3em] shrink-0 object-contain" onError={() => setFailedUrl(brand.logoUrl)} />
      ) : activeThemeName && !hasCustomName ? (
        <img src="/brand-mark.svg" alt="" className="h-[1.4em] w-[1.4em] shrink-0 rounded-md object-contain opacity-65" />
      ) : (
        <span aria-hidden="true" className="inline-flex h-[1.4em] w-[1.4em] shrink-0 items-center justify-center rounded-md bg-accent text-black">
          {Array.from(brand.name)[0] || 'S'}
        </span>
      )}
      <span className={cn('min-w-0 break-words', showThemeWatermark && 'text-black/35 select-none')}>
        {label}
      </span>
    </span>
  );
}
