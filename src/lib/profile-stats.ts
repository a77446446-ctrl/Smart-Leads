import type { ApplicationThemeId } from '@/lib/application-theme';
import type { PublicTheme } from '@/lib/publication-policy';

export type ProfileStats =
  | { theme: PublicTheme; kind: 'public'; saved: number; openedLastSevenDays: number }
  | { theme: Exclude<ApplicationThemeId, PublicTheme> | null; kind: 'contact'; purchasedLeads: number; totalSpent: number };
