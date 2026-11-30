import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

test('история удаления атомарна и сохраняет первое время снятия', async () => {
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname));
  const client = new pg.Client({ connectionString: url.toString(), connectionTimeoutMillis: 3000 });
  await client.connect();
  try {
    await client.query('BEGIN');
    const schema = 'deletion_test_' + process.pid;
    await client.query('CREATE SCHEMA ' + schema);
    await client.query('SET LOCAL search_path = ' + schema);
    await client.query('CREATE TABLE "Category" (id text, name text)');
    await client.query('CREATE TABLE "Lead" (id text, title text, "categoryId" text, "expiresAt" timestamp, "deletedAt" timestamp)');
    const sql = await readFile(new URL('../prisma/migrations/20261130060000_lead_deletion_history/migration.sql', import.meta.url), 'utf8');
    await client.query(sql);
    await client.query('INSERT INTO "Category" VALUES ($1,$2)', ['news', 'Разное']);
    await client.query(`INSERT INTO "Lead" VALUES ('public','Премьера шоу','news','2026-01-01',NULL), ('manual','Телефон +79999999999','news',NULL,NULL)`);
    await client.query('SAVEPOINT before_delete');
    await client.query('DELETE FROM "Lead"');
    await client.query('ROLLBACK TO before_delete');
    assert.equal((await client.query('SELECT * FROM "LeadDeletion"')).rowCount, 0);
    await client.query("SET LOCAL smart_leads.manual_delete = 'yes'");
    await client.query(`UPDATE "Lead" SET "deletedAt" = '2026-01-02' WHERE id = 'manual'`);
    const archived = (await client.query('SELECT * FROM "LeadDeletion"')).rows[0];
    assert.equal(archived.removedAt, null);
    assert.equal(archived.title, 'Лид manual');
    assert.equal(archived.reason, 'Удалён администратором');
    await client.query('DELETE FROM "Lead"');
    const [manual, expired] = (await client.query('SELECT * FROM "LeadDeletion" ORDER BY id')).rows;
    assert.equal(+manual.hiddenAt, +archived.hiddenAt);
    assert.ok(manual.removedAt);
    assert.equal(expired.reason, 'Истёк срок рубрики');
    assert.equal(expired.categoryName, 'Разное');
    assert.equal(expired.title, 'Премьера шоу');
  } finally {
    await client.query('ROLLBACK');
    await client.end();
  }
});
