import { NextResponse } from 'next/server';
import { verifyBearerSecret } from '@/lib/security/api-secret';
import { reconcilePayments } from '@/services/yookassa';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  if (!verifyBearerSecret(request.headers.get('authorization'), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const reconciled = await reconcilePayments();
    return NextResponse.json({ ok: true, reconciled });
  } catch (error) {
    console.error('[YOOKASSA RECONCILE]', error instanceof Error ? error.message : 'Ошибка сверки платежей');
    return NextResponse.json({ error: 'Не удалось проверить платежи' }, { status: 500 });
  }
}
