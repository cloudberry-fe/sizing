// Every browser module must at least parse: calc tests never load i18n/app,
// so a syntax error there would otherwise only show up on the live page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';

const dir = new URL('../js/', import.meta.url);

test('all js modules parse', () => {
  for (const f of readdirSync(dir).filter(f => f.endsWith('.js'))) {
    assert.doesNotThrow(() => execFileSync(process.execPath, ['--check', new URL(f, dir).pathname]), f);
  }
});

test('i18n table loads and every entry has zh + en', async () => {
  const { STRINGS } = await import('../js/i18n.js');
  for (const [k, v] of Object.entries(STRINGS)) assert.ok(v.zh && v.en, k);
});
