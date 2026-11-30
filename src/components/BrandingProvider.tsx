'use client';

import { createContext, useContext } from 'react';
import { DEFAULT_BRANDING, resolveDisplayBrandName, type Branding } from '@/lib/branding';

const BrandingContext = createContext<Branding>({ ...DEFAULT_BRANDING });
const ThemeNameContext = createContext<string | null>(null);

export function BrandingProvider({
  value,
  themeName = null,
  children,
}: {
  value: Branding;
  themeName?: string | null;
  children: React.ReactNode;
}) {
  return (
    <BrandingContext.Provider value={value}>
      <ThemeNameContext.Provider value={themeName}>{children}</ThemeNameContext.Provider>
    </BrandingContext.Provider>
  );
}

export function useBranding() { return useContext(BrandingContext); }
export function useThemeName() { return useContext(ThemeNameContext); }
export function useDisplayBrandName() {
  const brand = useBranding();
  const themeName = useThemeName();
  return resolveDisplayBrandName(brand.name, themeName);
}
