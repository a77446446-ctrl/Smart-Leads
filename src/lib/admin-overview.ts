import type { ApplicationThemeId } from '@/lib/application-theme';

export type AdminOverview = {
  theme: ApplicationThemeId | null;
  revenueForDay: number;
  newPublications: number;
  activeUsers: number;
  paidSubscriptions: number;
};

export const overviewPublicationLabels = {
  news: 'Новые новости',
  jobs: 'Новые вакансии',
  orders: 'Новые заказы',
  property: 'Новые объекты',
  goods: 'Новые товары',
  commerce: 'Новые предложения',
  services: 'Новые услуги',
  events: 'Новые события',
  free: 'Новые объявления',
} satisfies Record<ApplicationThemeId, string>;

const moscowOffsetMs = 3 * 60 * 60 * 1000;
const dayMs = 24 * 60 * 60 * 1000;
export const overviewActivityWindowMs = 7 * dayMs;

export function overviewDayKey(date: Date): string {
  return new Date(date.getTime() + moscowOffsetMs).toISOString().slice(0, 10);
}

export function overviewDayBounds(key: string): { start: Date; end: Date } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || key.startsWith('0000-')) return null;
  const start = new Date(`${key}T00:00:00+03:00`);
  if (!Number.isFinite(start.getTime()) || overviewDayKey(start) !== key) return null;
  return { start, end: new Date(start.getTime() + dayMs) };
}

export function shiftOverviewDay(key: string, days: number): string {
  const bounds = overviewDayBounds(key);
  if (!bounds) return key;
  const shifted = overviewDayKey(new Date(bounds.start.getTime() + days * dayMs));
  return overviewDayBounds(shifted) ? shifted : key;
}
