import { NextResponse } from 'next/server';
import { adminGuard } from '@/lib/auth/admin-guard';

export const runtime = 'nodejs';

const subscriptionsUrl = 'https://platform-api2.max.ru/subscriptions';
const certificateErrors = new Set([
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'SELF_SIGNED_CERT_IN_CHAIN', 'DEPTH_ZERO_SELF_SIGNED_CERT',
]);

function connectionIssue(error: unknown) {
  if (!(error instanceof Error)) return 'network';
  const cause = error.cause as { code?: string } | undefined;
  const code = cause?.code ?? '';
  if (certificateErrors.has(code)) return 'certificate';
  if (code.startsWith('ERR_TLS_') || code.startsWith('ERR_SSL_') || code.startsWith('CERT_')) return 'tls';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'dns';
  if (error.name === 'TimeoutError' || code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'ETIMEDOUT') return 'timeout';
  return 'network';
}

export async function GET() {
  const denied = await adminGuard();
  if (denied) return denied;

  try {
    const response = await fetch(subscriptionsUrl, {
      cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(8_000),
    });
    void response.body?.cancel().catch(() => undefined);
    return NextResponse.json({ kind: 'response', status: response.status });
  } catch (error) {
    return NextResponse.json({ kind: connectionIssue(error) });
  }
}
