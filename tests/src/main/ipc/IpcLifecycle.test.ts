import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { test } from 'node:test'

for (const scenario of [
  'browser-preview',
  'browser-workspace-visibility',
  'hooks',
  'assistance',
  'history',
  'rollback',
  'validation',
  'broadcast',
  'account-subscription',
  'update-subscription',
  'permissions',
  'storage',
  'native-window',
  'session-permissions',
  'environment',
  'analytics-consent',
  'desktop-domains',
  'project-files',
  'background-tasks',
  'memory',
  'features',
]) {
  void test(`IPC ownership and delivery: ${scenario}`, () => {
    const output = execFileSync(
      process.execPath,
      [join(import.meta.dirname, 'fixtures/ipcLifecycle.mjs'), scenario],
      { encoding: 'utf8', timeout: 10_000 }
    )
    assert.match(output, /IPC lifecycle verified/)
  })
}
