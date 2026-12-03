import { adminGuard } from '@/lib/auth/admin-guard';
import { readActiveApplicationTheme } from '@/lib/application-theme';
import { overviewActivityWindowMs, overviewDayBounds, overviewDayKey, type AdminOverview } from '@/lib/admin-overview';
import { readDailyPublicationCounts } from '@/lib/admin-publication-stats';
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const denied = await adminGuard();
  if (denied) return denied;
  try {
    const now = new Date();
    const date = new URL(request.url).searchParams.get('date') ?? overviewDayKey(now);
    const bounds = overviewDayBounds(date);
    if (!bounds) return NextResponse.json({ error: 'Укажите корректную дату' }, { status: 400 });
    const day = { gte: bounds.start, lt: bounds.end };
    const theme = await readActiveApplicationTheme(prisma);

    const [revenue, publications, activeUsers, paid] = await Promise.all([
      prisma.transaction.aggregate({
        where: {
          type: { in: ['BUY', 'SUBSCRIPTION'] },
          createdAt: day,
        },
        _sum: { amount: true },
      }),
      readDailyPublicationCounts(prisma, date, date, theme),
      prisma.user.count({
        where: {
          role: 'USER',
          deletedAt: null,
          lastLoginAt: { gte: new Date(now.getTime() - overviewActivityWindowMs), lte: now },
        },
      }),
      prisma.$queryRaw<{ count: number }[]>`
        SELECT COUNT(DISTINCT (subscription."userId", subscription."categoryId"))::int AS count
        FROM "Subscription" AS subscription
        JOIN "User" AS subscriber ON subscriber.id = subscription."userId"
        WHERE subscription."expiresAt" > ${now}
          AND subscriber."deletedAt" IS NULL
          AND EXISTS (
            SELECT 1 FROM "PaymentOrder" AS payment
            WHERE payment."userId" = subscription."userId"
              AND payment."categoryId" = subscription."categoryId"
              AND payment.kind = 'SUBSCRIPTION'
              AND payment.status = 'SUCCEEDED'
              AND payment.amount > 0
              AND payment."creditedAt" IS NOT NULL
          )
      `,
    ]);

    return NextResponse.json({
      theme,
      revenueForDay: revenue._sum.amount ?? 0,
      newPublications: publications[0]?.count ?? 0,
      activeUsers,
      paidSubscriptions: paid[0]?.count ?? 0,
    } satisfies AdminOverview, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('Не удалось загрузить показатели обзора', error);
    return NextResponse.json({ error: 'Не удалось загрузить показатели обзора' }, { status: 500 });
  }
}
