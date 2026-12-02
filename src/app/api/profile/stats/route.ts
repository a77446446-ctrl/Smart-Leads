import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { AuthenticationError, requireCurrentUser } from '@/lib/auth/current-user';
import { readActiveApplicationTheme } from '@/lib/application-theme';
import { themeHasPublications } from '@/lib/publication-policy';
import { countVisibleSavedPublications } from '@/lib/saved-publications';
import type { ProfileStats } from '@/lib/profile-stats';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const { id: userId } = await requireCurrentUser();
    const theme = await readActiveApplicationTheme(prisma);
    const headers = { 'Cache-Control': 'private, no-store' };

    if (themeHasPublications(theme)) {
      const periodStart = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      const [saved, openedLastSevenDays] = await Promise.all([
        countVisibleSavedPublications(userId, theme),
        prisma.publicationOpen.count({ where: { userId, publicationTheme: theme, lastOpenedAt: { gte: periodStart } } }),
      ]);
      return NextResponse.json({ theme, kind: 'public', saved, openedLastSevenDays } satisfies ProfileStats, { headers });
    }

    const purchases = await prisma.purchase.aggregate({
      where: {
        userId,
        lead: {
          is: {
            accessMode: 'CONTACT',
            ...(theme && { OR: [{ publicationTheme: theme }, { publicationTheme: null, category: { is: { theme } } }] }),
          },
        },
      },
      _count: { _all: true },
      _sum: { price: true },
    });
    return NextResponse.json({
      theme, kind: 'contact', purchasedLeads: purchases._count._all, totalSpent: purchases._sum.price ?? 0,
    } satisfies ProfileStats, { headers });
  } catch (error) {
    if (error instanceof AuthenticationError) {
      return NextResponse.json({ error: error.message }, { status: 401 });
    }
    console.error('[СТАТИСТИКА ПРОФИЛЯ]', error);
    return NextResponse.json({ error: 'Не удалось загрузить статистику' }, { status: 500 });
  }
}
