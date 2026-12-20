// Run with pnpm exec tsx --test tests/database-store.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

test('optional reads tolerate only an absent JSON store', (t) => {
  const original = process.cwd();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'poshpoule-test-'));
  t.after(() => {
    process.chdir(original);
    fs.rmSync(root, { recursive: true, force: true });
  });
  process.chdir(root);
  const { readDatabase, readOptionalDatabase } = require('../src/lib/database-server.ts');
  assert.equal(readOptionalDatabase(), null);
  assert.throws(readDatabase, /unavailable/);
  assert.equal(fs.existsSync('db'), false);

  fs.mkdirSync('db');
  fs.writeFileSync('db/data.json', '{');
  const errors = t.mock.method(console, 'error', () => {});
  assert.throws(readOptionalDatabase, /Failed to read database/);
  assert.equal(errors.mock.callCount(), 1);
  const fixture = { orders: [{ id: 'sample' }], authors: [] };
  fs.writeFileSync('db/data.json', JSON.stringify(fixture));
  assert.deepEqual(readOptionalDatabase(), fixture);
  assert.deepEqual(readDatabase(), fixture);
});
