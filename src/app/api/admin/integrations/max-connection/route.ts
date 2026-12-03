import { NextResponse } from 'next/server';
import { adminGuard } from '@/lib/auth/admin-guard';
import { readMaxLoginConfig } from '@/lib/instance-config';

export const runtime = 'nodejs';

const apiOrigin = 'https://platform-api2.max.ru';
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

  const config = await readMaxLoginConfig().catch(() => null);
  if (!config) return NextResponse.json({ kind: 'configuration' });

  try {
    const response = await fetch(apiOrigin + (config.token ? '/me' : '/subscriptions'), {
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8_000),
      ...(config.token ? { headers: { Authorization: config.token } } : {}),
    });
    if (!config.token || !response.ok) {
      void response.body?.cancel().catch(() => undefined);
      return NextResponse.json({ kind: 'response', status: response.status, usedToken: Boolean(config.token) });
    }

    const bot = await response.json().catch(() => null) as { is_bot?: boolean; username?: string } | null;
    if (bot?.is_bot !== true) return NextResponse.json({ kind: 'invalid' });
    const username = typeof bot.username === 'string' && /^[A-Za-z0-9_][A-Za-z0-9_-]{1,63}$/.test(bot.username)
      ? bot.username : '';
    return NextResponse.json({
      kind: 'bot', username,
      matches: Boolean(username && username.toLowerCase() === config.username.toLowerCase()),
    });
  } catch (error) {
    return NextResponse.json({ kind: connectionIssue(error) });
  }
}
