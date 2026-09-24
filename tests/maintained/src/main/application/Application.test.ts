import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

for (const [scenario, description] of [
  ['ready', 'preparation precedes ownership and duplicate launches wait for warmup and renderer'],
  ['secondary', 'a secondary instance exits without acquiring storage or creating services'],
  ['blocked', 'blocked storage cannot report ready or open windows'],
  ['prepare-failed', 'pre-ready failure reaches the shared shutdown path'],
  ['warmup-failed', 'failed warmup disposes services and cannot focus a window'],
  ['stopping', 'shutdown during warmup waits for the owned work and seals window admission'],
  ['cleanup-failed', 'resource and log errors still reach process exit'],
  ['escalation', 'an error during an existing graceful shutdown upgrades the exit status'],
]) {
  void test(description!, async () => {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [join(import.meta.dirname, 'fixtures/applicationStartup.ts'), scenario!],
      { timeout: 10_000 }
    )
    assert.match(stdout, /application startup verified/u)
  })
}
