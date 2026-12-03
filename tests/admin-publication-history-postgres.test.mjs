import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import pg from 'pg';
import { loadTs } from './helpers/load-ts.mjs';

const policy = loadTs('src/lib/publication-policy.ts', {});
const { readDailyPublicationCounts } = loadTs('src/lib/admin-publication-stats.ts', { '@/lib/publication-policy': policy });

test('суточный счётчик сохраняется после очистки и откатывается вместе с удалением', async () => {
  const connectionString = process.env.DIRECT_URL || process.env.DATABASE_URL;
  assert.ok(connectionString && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(connectionString).hostname),
    'Для теста нужна локальная PostgreSQL');
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5000 });
  const schema = `publication_history_test_${randomUUID().replaceAll('-', '')}`;
  const migration = await readFile(new URL('../prisma/migrations/20261203010000_daily_publication_history/migration.sql', import.meta.url), 'utf8');
  const db = { $queryRaw: async (segments, ...params) => (await client.query({
    text: segments.map((segment, index) => index ? `$${index}${segment}` : segment).join(''),
    values: params,
  })).rows };
  const counts = (theme) => readDailyPublicationCounts(db, '2026-12-01', '2026-12-02', theme);

  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query(`CREATE SCHEMA "${schema}"; SET LOCAL search_path TO "${schema}"`);
    await client.query(`CREATE TABLE "Category" (id TEXT PRIMARY KEY, theme TEXT);
      CREATE TABLE "Lead" (id TEXT PRIMARY KEY, "categoryId" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL,
        "accessMode" TEXT NOT NULL, "publicationTheme" TEXT, "duplicateOfId" TEXT, status TEXT NOT NULL, "moderationReason" TEXT);
      INSERT INTO "Category" VALUES ('news', 'news'), ('jobs', 'jobs');
      INSERT INTO "Lead" VALUES
        ('before-midnight', 'news', '2026-12-01 20:59:59', 'PUBLIC', 'news', NULL, 'NEW', NULL),
        ('after-midnight', 'news', '2026-12-01 21:00:00', 'PUBLIC', 'news', NULL, 'NEW', NULL),
        ('archived', 'news', '2026-12-02 12:00:00', 'PUBLIC', 'news', NULL, 'ARCHIVED', NULL),
        ('duplicate', 'news', '2026-12-02 12:00:00', 'PUBLIC', 'news', 'archived', 'NEW', NULL),
        ('spam', 'news', '2026-12-02 12:00:00', 'PUBLIC', 'news', NULL, 'SPAM', NULL),
        ('archived-spam', 'news', '2026-12-02 12:00:00', 'PUBLIC', 'news', NULL, 'ARCHIVED', 'Реклама'),
        ('job', 'jobs', '2026-12-02 20:59:59', 'CONTACT', NULL, NULL, 'NEW', NULL),
        ('outside', 'news', '2026-12-02 21:00:00', 'PUBLIC', 'news', NULL, 'NEW', NULL);`);
    // Внешняя транзакция охватывает миграцию и полностью откатывает тестовую схему.
    await client.query(migration.replace(/^BEGIN;\s*/, '').replace(/COMMIT;\s*$/, ''));

    const news = [{ day: '2026-12-01', count: 1 }, { day: '2026-12-02', count: 2 }];
    assert.deepEqual(await counts('news'), news);
    await client.query('SAVEPOINT before_cleanup');
    await client.query(`DELETE FROM "Lead" WHERE id = 'before-midnight'`);
    assert.deepEqual(await counts('news'), news);
    await client.query('ROLLBACK TO SAVEPOINT before_cleanup');
    assert.deepEqual(await counts('news'), news);
    assert.equal((await client.query('SELECT count(*)::int AS count FROM "DailyPublicationHistory"')).rows[0].count, 0);

    await client.query(`DELETE FROM "Lead" WHERE id IN ('before-midnight', 'after-midnight', 'duplicate', 'spam', 'archived-spam', 'job')`);
    await client.query(`DELETE FROM "Lead" WHERE id IN ('after-midnight', 'archived')`);
    assert.deepEqual(await counts('news'), news);
    assert.deepEqual(await counts('jobs'), [{ day: '2026-12-02', count: 1 }]);
    assert.deepEqual(await counts(null), [{ day: '2026-12-01', count: 1 }, { day: '2026-12-02', count: 3 }]);
    assert.equal((await client.query('SELECT count(*)::int AS count FROM "Lead"')).rows[0].count, 1);
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    await client.end();
  }
});
