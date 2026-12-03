import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { loadTs } from './helpers/load-ts.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('административная роль определяется разрешёнными ID MAX или Telegram', () => {
  const adminConfig = read('src/lib/auth/admin-config.ts');
  const authRoute = read('src/app/api/auth/max/route.ts');
  const currentUser = read('src/lib/auth/current-user.ts');

  assert.match(adminConfig, /process\.env\.ADMIN_MAX_IDS/);
  assert.match(adminConfig, /process\.env\.ADMIN_TELEGRAM_IDS/);
  assert.match(authRoute, /role: configuredAdmin \? 'ADMIN' : 'USER'/);
  assert.doesNotMatch(authRoute, /\.\.\.\(configuredAdmin \?/);
  assert.match(currentUser, /if \(!isConfiguredAdminIdentity\(userIdentity\(user\)\)\)/);
  assert.match(currentUser, /role: isConfiguredAdminIdentity\(identity\) \? 'admin' : 'user'/);
});

test('профиль доступен обычному пользователю и защищён сессией', () => {
  const navigation = read('src/components/ui/BottomNav.tsx');
  const middleware = read('src/middleware.ts');
  const profile = read('src/app/(dashboard)/profile/page.tsx');

  assert.match(navigation, /const navItems = \[\.\.\.userNavItems, adminProfileItem\]/);
  assert.match(middleware, /'\/profile\/:path\*'/);
  assert.match(profile, /if \(!user\) return null/);
  assert.match(profile, /Уведомления от бота/);
  assert.match(profile, /role="switch"/);
  assert.match(profile, /setNotifyEnabled\(enabled\)/);
  assert.match(profile, /setNotifyEnabled\(previousValue\)/);
});

test('истёкшая сессия очищает локальные данные и открывает вход один раз', t => {
  const actions = [];
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { location: { pathname: '/dashboard', search: '', replace: url => actions.push(url) } },
  });
  t.after(() => {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else delete globalThis.window;
  });

  const { redirectOnExpiredSession } = loadTs('src/lib/auth/browser-session.ts', {
    '@/lib/news-feed-cache': { writeNewsFeedCache: (userId, news) => actions.push({ userId, news }) },
    '@/lib/publication-links': loadTs('src/lib/publication-links.ts', {}),
    '@/store/useUser': { useUser: { getState: () => ({ user: { id: 'reader' }, logout: () => actions.push('выход') }) } },
  });

  for (const status of [200, 403, 503]) assert.equal(redirectOnExpiredSession(new Response(null, { status })), false);
  assert.deepEqual(actions, []);
  assert.equal(redirectOnExpiredSession(new Response(null, { status: 401 })), true);
  assert.equal(redirectOnExpiredSession(new Response(null, { status: 401 })), true);
  assert.deepEqual(actions, [{ userId: 'reader', news: [] }, 'выход', '/login?error=session_expired']);
});

test('обычный пользователь принимает документы до доступа к приложению, администратор освобождён', () => {
  const consentPage = read('src/app/(auth)/consent/page.tsx');
  const login = read('src/app/(auth)/login/page.tsx');
  const dashboardLayout = read('src/app/(dashboard)/layout.tsx');
  const legalApi = read('src/app/api/legal/acceptance/route.ts');
  const legal = read('src/lib/legal.ts');

  assert.match(consentPage, /LegalAcceptanceCard onAccepted/);
  assert.match(consentPage, /Не принимать и выйти/);
  assert.match(consentPage, /<Logo\b/);
  assert.doesNotMatch(consentPage, /ПО<\/div>|ДЕЛАМ<\/div>|ПО ДЕЛАМ/);
  assert.match(login, /destinationAfterLegal/);
  assert.match(login, /\/consent\?next=/);
  assert.match(dashboardLayout, /profile\.role === 'user'/);
  assert.match(dashboardLayout, /api\/legal\/acceptance/);
  assert.match(legalApi, /adminExemption/);
  assert.match(legal, /if \(isConfiguredAdminIdentity\(/);
});

test('платёж возвращает пользователя в подписки, а не в закрытый профиль', () => {
  const env = read('.env.example');
  const yookassa = read('src/services/yookassa.ts');
  assert.match(env, /YOOKASSA_RETURN_URL="https:\/\/example\.ru\/subscriptions"/);
  assert.match(yookassa, /NEXT_PUBLIC_APP_URL \|\| ''}\/(?:subscriptions)/);
  assert.doesNotMatch(yookassa, /NEXT_PUBLIC_APP_URL \|\| ''}\/profile/);
});
