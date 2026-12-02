/** Доступ определяется записью, а не текущей темой приложения или нулевой ценой. */
export function isPublicPublication(value: { accessMode?: string | null }): boolean {
  return value.accessMode === 'PUBLIC';
}

export type PublicTheme = 'news' | 'events' | 'free';

export function themeHasPublications(theme: unknown): theme is PublicTheme {
  return theme === 'news' || theme === 'events' || theme === 'free';
}

export function savedPublicationsUrl(theme: PublicTheme): string {
  return theme === 'news' ? '/api/saved-news' : `/api/saved-news?theme=${theme}`;
}
