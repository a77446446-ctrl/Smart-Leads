import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('платёжные заказы хранят идемпотентность и факт зачисления', () => {
  const schema = read('prisma/schema.prisma');
  const migration = read('prisma/migrations/20260823060000_stage_6_yookassa/migration.sql');
  assert.match(schema, /model PaymentOrder/);
  assert.match(schema, /idempotencyKey\s+String\s+@unique/);
  assert.match(schema, /providerPaymentId\s+String\?\s+@unique/);
  assert.match(schema, /creditedAt\s+DateTime\?/);
  assert.doesNotMatch(migration, /^\s*(?:DROP\b|TRUNCATE\b|DELETE\s+FROM\b)/im);
});

test('создание платежа использует официальный API и Idempotence-Key', () => {
  const source = read('src/services/yookassa.ts');
  assert.match(source, /https:\/\/api\.yookassa\.ru\/v3/);
  assert.match(source, /'Idempotence-Key'/);
  assert.match(source, /randomUUID\(\)/);
  assert.match(source, /capture: true/);
  assert.match(source, /confirmation: \{ type: 'redirect'/);
});

test('цена подписки берётся с сервера, пополнение ограничено, чек содержит email и услугу', () => {
  const source = read('src/services/yookassa.ts');
  assert.match(source, /category\.subscriptionPrice/);
  assert.match(source, /!Number\.isSafeInteger\(input\.amount\)/);
  assert.match(source, /amount < 100 \|\| amount > 100_000/);
  assert.match(source, /receipt: \{ customer: \{ email:/);
  assert.match(source, /payment_subject: 'service'/);
  assert.match(source, /YOOKASSA_VAT_CODE/);
});

test('webhook перепроверяет платёж через ЮKassa и сверяет metadata, сумму и валюту', () => {
  const source = read('src/services/yookassa.ts');
  assert.match(source, /requestYoo\(`\/payments\/\$\{encodeURIComponent\(paymentId\)\}`\)/);
  assert.match(source, /payment\.metadata\?\.order_id !== order\.id/);
  assert.match(source, /payment\.amount\?\.currency !== 'RUB'/);
  assert.match(source, /payment\.status !== 'succeeded'/);
  assert.match(source, /payment\.paid !== true/);
});

test('повторный webhook не зачисляет деньги или PRO дважды', () => {
  const source = read('src/services/yookassa.ts');
  assert.match(source, /updateMany\(\{ where: \{ id: order\.id, creditedAt: null \}/);
  assert.match(source, /if \(claimed\.count !== 1\) return 'duplicate'/);
  assert.match(source, /TransactionIsolationLevel\.Serializable/);
});

test('клиент получает планы из БД и не подтверждает оплату самостоятельно', () => {
  const ui = read('src/components/payments/PaymentCenter.tsx');
  assert.match(ui, /\/api\/payments\/plans/);
  assert.match(ui, /\/api\/payments\/create/);
  assert.match(ui, /window\.location\.assign\(data\.confirmationUrl\)/);
  assert.doesNotMatch(ui, /Электрик PRO|MAX HUB Pass/);
});

test('платежи заблокированы без согласий, реквизитов и серверной авторизации', () => {
  const service = read('src/services/yookassa.ts');
  const route = read('src/app/api/payments/create/route.ts');
  assert.match(service, /hasCurrentLegalAcceptance/);
  assert.match(service, /legal\.missing\.length > 0/);
  assert.match(route, /requireCurrentUser/);
  assert.match(route, /content-length/);
});

test('тариф GLOBAL_PRO задаётся в рублях (1000 ₽), а фоновая сверка ЮKassa защищена секретом', async () => {
  const plans = read('src/app/api/payments/plans/route.ts');
  const migration = read('prisma/migrations/20261130020000_fix_global_pro_price/migration.sql');
  const service = read('src/services/yookassa.ts');
  const reconcileRouteSource = read('src/app/api/internal/payments/reconcile/route.ts');

  assert.match(plans, /subscriptionPrice:\s*1000\b/);
  assert.doesNotMatch(plans, /subscriptionPrice:\s*100000\b/);
  assert.match(migration, /"subscriptionPrice"\s*=\s*1000\b/);
  assert.doesNotMatch(service, /amount\s*=\s*100000\b/);
  assert.match(reconcileRouteSource, /CRON_SECRET/);
  assert.match(reconcileRouteSource, /reconcilePayments/);
});

test('журнал платежей админки различает бонусы, подписки, покупки, пополнения и возвраты', async () => {
  const { loadTs } = await import('./helpers/load-ts.mjs');
  const { describeTransactionType } = loadTs('src/lib/transaction-presentation.ts', {});
  const page = read('src/app/(admin)/admin/payments/page.tsx');

  assert.deepEqual(describeTransactionType('TOPUP'), { label: 'Пополнение', sign: '+', tone: 'credit' });
  assert.deepEqual(describeTransactionType('ONBOARDING_BONUS'), { label: 'Стартовый бонус', sign: '+', tone: 'credit' });
  assert.deepEqual(describeTransactionType('SUBSCRIPTION'), { label: 'Оплата подписки', sign: '', tone: 'subscription' });
  assert.deepEqual(describeTransactionType('BUY'), { label: 'Покупка лида', sign: '-', tone: 'debit' });
  assert.deepEqual(describeTransactionType('REFUND'), { label: 'Возврат', sign: '-', tone: 'refund' });
  assert.deepEqual(describeTransactionType('OTHER'), { label: 'Операция', sign: '', tone: 'neutral' });

  assert.match(page, /describeTransactionType/);
  assert.match(page, /\{presentation\.label\}/);
  assert.match(page, /\{presentation\.sign\}\{transaction\.amount\} ₽/);
});
