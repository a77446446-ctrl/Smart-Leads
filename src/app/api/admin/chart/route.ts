import { adminGuard } from '@/lib/auth/admin-guard';
import { overviewDayBounds, overviewDayKey, overviewPublicationLabels, shiftOverviewDay } from '@/lib/admin-overview';
import { readDailyPublicationCounts } from '@/lib/admin-publication-stats';
import { readActiveApplicationTheme } from '@/lib/application-theme';
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';
const chartHeaders = { 'Cache-Control': 'private, no-store' };
const labelFormat = new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: 'short', timeZone: 'Europe/Moscow' });

export async function GET(request: Request) {
  const denied = await adminGuard();
  if (denied) return denied;

  try {
    const params = new URL(request.url).searchParams;
    const lastDay = params.get('date') ?? overviewDayKey(new Date());
    const lastBounds = overviewDayBounds(lastDay);
    if (!lastBounds) return NextResponse.json({ error: 'Укажите корректную дату' }, { status: 400 });

    const dayKeys = new Set(Array.from({ length: 7 }, (_, index) => shiftOverviewDay(lastDay, index - 6)));
    const days = [...dayKeys].sort();
    const firstDay = days[0];
    const start = overviewDayBounds(firstDay)!.start;
    const createdAt = { gte: start, lt: lastBounds.end };
    const theme = await readActiveApplicationTheme(prisma);
    const [transactions, users, publications] = await Promise.all([
      prisma.transaction.findMany({ where: { type: 'BUY', createdAt }, select: { amount: true, createdAt: true } }),
      prisma.user.findMany({ where: { createdAt, deletedAt: null }, select: { createdAt: true } }),
      readDailyPublicationCounts(prisma, firstDay, lastDay, theme),
    ]);

    const counts = new Map(publications.map(row => [row.day, row.count]));
    const overviewByDay = new Map(days.map(day => [day, {
      name: labelFormat.format(overviewDayBounds(day)!.start).replace('.', ''),
      revenue: 0,
      users: 0,
      leads: counts.get(day) ?? 0,
    }]));
    for (const transaction of transactions) {
      const day = overviewByDay.get(overviewDayKey(transaction.createdAt));
      if (day) day.revenue += transaction.amount;
    }
    for (const user of users) {
      const day = overviewByDay.get(overviewDayKey(user.createdAt));
      if (day) day.users++;
    }

    const summary = {
      overview: [...overviewByDay.values()],
      publicationLabel: theme ? overviewPublicationLabels[theme] : 'Новые публикации',
    };
    if (params.get('scope') === 'overview') return NextResponse.json(summary, { headers: chartHeaders });

    // 2. Categories Stats
    // Using raw SQL for efficient join and aggregation
    const categoriesRaw = await prisma.$queryRaw<any[]>`
      SELECT 
        c.name, 
        COUNT(DISTINCT l.id)::int as leads, 
        COALESCE(SUM(p.price), 0)::int as revenue
      FROM "Category" c
      LEFT JOIN "Lead" l ON l."categoryId" = c.id
      LEFT JOIN "Purchase" p ON p."leadId" = l.id
      GROUP BY c.id, c.name
      ORDER BY revenue DESC, leads DESC
      LIMIT 10
    `;
    const categories = categoriesRaw.map(c => ({
      name: c.name,
      leads: Number(c.leads || 0),
      revenue: Number(c.revenue || 0),
    }));

    // 3. Cities Stats
    const citiesRaw = await prisma.$queryRaw<any[]>`
      SELECT city as name, COUNT(id)::int as value
      FROM "Lead"
      WHERE city IS NOT NULL AND city != ''
      GROUP BY city
      ORDER BY value DESC
      LIMIT 10
    `;
    const cities = citiesRaw.map(c => ({
      name: c.name,
      value: Number(c.value || 0),
    }));

    return NextResponse.json({
      ...summary,
      categories,
      cities,
    }, { headers: chartHeaders });
  } catch (error) {
    console.error('Не удалось загрузить данные графика', error);
    return NextResponse.json({ error: 'Не удалось загрузить данные графика' }, { status: 500 });
  }
}
