import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@libsql/client';

test('migrations apply cleanly and only once', async () => {
  const url = `file:${join(mkdtempSync(join(tmpdir(), 'mig-')), 'db')}`;
  const run = () => execFileSync('node', ['scripts/migrate.mjs'], { cwd: new URL('..', import.meta.url), env: { ...process.env, TURSO_DATABASE_URL: url } }).toString();
  assert.match(run(), /Applied 0001_init\.sql/);
  assert.doesNotMatch(run(), /Applied/);
  const tables = (await createClient({ url }).execute("SELECT name FROM sqlite_master WHERE type='table'")).rows.map(r => r.name);
  for (const name of ['users', 'oauth_accounts', 'sessions', 'staff_sessions', 'moderation_records', 'moderation_evidence', 'moderation_edits', 'moderation_notes', 'staff_permissions'])
    assert.ok(tables.includes(name), name);
});
