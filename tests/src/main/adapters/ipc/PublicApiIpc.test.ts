import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { test } from 'node:test'

void test('production credential management takes effect on loopback and keeps tokens out of logs', () => {
  const child = spawnSync(
    process.execPath,
    [resolve(import.meta.dirname, 'fixtures/publicApiIpc.mjs')],
    {
      encoding: 'utf8',
      timeout: 10_000,
      env: { ...process.env, NODE_ENV: 'production', ELECTRON_RENDERER_URL: '' },
    }
  )
  assert.ifError(child.error)
  const output = child.stdout + child.stderr
  assert(
    !/vmcp1\.[A-Za-z0-9_-]{43}\./u.test(output),
    'A public API token appeared in process output'
  )
  assert.equal(child.status, 0, output)
  assert.match(output, /Public API credential lifecycle verified/u)
})
