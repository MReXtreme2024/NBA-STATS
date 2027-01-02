import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadPriors } from '../updater/priors.js';

test('loadPriors: a player with no ESPN page yet (404) is skipped, not fatal, and asked for again next run', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'priors-'));
  const real = [globalThis.fetch, globalThis.setTimeout];
  let status = 404;
  globalThis.setTimeout = (f) => real[1](f, 0);
  globalThis.fetch = async (url) => (url.includes('/7/') ? { ok: status === 200, status, json: async () => ({}) } : { ok: true, json: async () => ({}) });
  try {
    assert.deepEqual(await loadPriors(dir, '2025-26', ['7', '8']), { 8: null });
    status = 200;
    assert.deepEqual(await loadPriors(dir, '2025-26', ['7', '8']), { 7: null, 8: null });
    status = 500;
    await assert.rejects(loadPriors(path.join(dir, 'other'), '2025-26', ['7']));
  } finally {
    [globalThis.fetch, globalThis.setTimeout] = real;
    fs.rmSync(dir, { recursive: true });
  }
});
