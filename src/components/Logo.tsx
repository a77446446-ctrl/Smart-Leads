'use client';

import { useState } from 'react';
import { DEFAULT_BRANDING, hasCustomBrandName } from '@/lib/branding';
import { cn } from '@/lib/utils';
import { useBranding } from '@/components/BrandingProvider';

export function Logo({
  className,
  size = 'lg',
  variant = 'public',
}: {
  className?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  variant?: 'public' | 'admin';
}) {
  const publicBrand = useBranding();
  const brand = variant === 'admin' ? DEFAULT_BRANDING : publicBrand;
  const [failedUrl, setFailedUrl] = useState('');
  const sizes = { sm: 'text-sm', md: 'text-xl', lg: 'text-3xl', xl: 'text-5xl' };
  const hasCustomLogo = Boolean(brand.logoUrl && failedUrl !== brand.logoUrl);
  const hasCustomName = hasCustomBrandName(brand.name);
  const wordmark = variant === 'admin' ? '/brand-wordmark-dark.svg' : '/brand-wordmark-light.svg';

  return (
    <span className={cn('inline-flex min-w-0 items-center gap-2 font-black tracking-tight', sizes[size], className)}>
      {hasCustomLogo ? (
        <img src={brand.logoUrl} alt="" className="h-[1.4em] max-w-[3em] shrink-0 object-contain" onError={() => setFailedUrl(brand.logoUrl)} />
      ) : (
        <img src="/brand-mark.svg" alt="" width={512} height={512} className="h-[1.6em] w-[1.6em] shrink-0 object-contain" />
      )}
      {!hasCustomName ? (
        <img src={wordmark} alt={brand.name} width={1024} height={280} className="h-[1.6em] w-auto max-w-full min-w-0 shrink object-contain" />
      ) : (
        <span className="min-w-0 break-words">
          {brand.name}
        </span>
      )}
    </span>
  );
}
