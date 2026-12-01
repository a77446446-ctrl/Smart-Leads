const CACHE_TTL_MS = 30 * 60_000;
const MAX_CACHED_NEWS = 50;

type CachedNews = {
  id: string;
  title: string;
  rawText: string;
  expiresAt: string | null;
  publicationTheme: 'news';
  accessMode: 'PUBLIC';
};

function cacheKey(userId: string) {
  return `smart-leads:news:v1:${userId}`;
}

function isActiveNews(value: unknown, now: number): value is CachedNews {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  return row.publicationTheme === 'news' && row.accessMode === 'PUBLIC'
    && typeof row.id === 'string' && typeof row.title === 'string' && typeof row.rawText === 'string'
    && (row.expiresAt === null || (typeof row.expiresAt === 'string' && Date.parse(row.expiresAt) > now));
}

export function readNewsFeedCache(userId: string): CachedNews[] {
  if (typeof window === 'undefined') return [];
  try {
    const stored = window.sessionStorage.getItem(cacheKey(userId));
    if (!stored) return [];
    const cache = JSON.parse(stored);
    const now = Date.now();
    if (typeof cache?.savedAt !== 'number' || cache.savedAt > now || now - cache.savedAt >= CACHE_TTL_MS
      || !Array.isArray(cache.items)) return [];
    return cache.items.filter((item: unknown) => isActiveNews(item, now)).slice(0, MAX_CACHED_NEWS);
  } catch {
    return [];
  }
}

export function writeNewsFeedCache(userId: string, rows: unknown[]) {
  try {
    const now = Date.now();
    const items = rows.filter(row => isActiveNews(row, now)).slice(0, MAX_CACHED_NEWS);
    const storage = window.sessionStorage;
    const key = cacheKey(userId);
    if (items.length) storage.setItem(key, JSON.stringify({ savedAt: now, items }));
    else storage.removeItem(key);
  } catch {
    // При недоступном хранилище лента загружается обычным запросом.
  }
}
