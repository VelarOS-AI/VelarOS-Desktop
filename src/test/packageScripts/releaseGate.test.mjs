/**
 * @test-meta
 * title: 发布门禁脚本注册
 * summary: 根脚本元测试：发布门禁在脚本注册表中的登记契约。
 * area: meta
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { getFullRootScriptCommand } from '../../../scripts/package-scripts/full-root-scripts.mjs'
import { getScriptMetadata } from '../../../scripts/package-scripts/registry.mjs'

test('release 1.0 root gate is registered as one reproducible command', () => {
  assert.equal(
    getFullRootScriptCommand('release:1.0'),
    [
      'bun run typecheck',
      'npm --workspace @velaros/workspace run preflight:1.0',
      'bun --conditions=source packages/arch-guard/src/bin.ts run --changed --no-baseline',
      'git diff --check',
    ].join(' && ')
  )

  const metadata = getScriptMetadata('velaros-desktop', 'release:1.0')
  assert.equal(metadata.category, 'quality')
  assert.equal(metadata.audience, 'release')
  assert.equal(metadata.source, 'root')
  assert.match(metadata.summary, /1\.0/)
})

test('dev startup profile is registered as a reproducible measurement command', () => {
  assert.equal(
    getFullRootScriptCommand('dev:startup-profile'),
    'node scripts/devStartupProfile.mjs'
  )

  const metadata = getScriptMetadata('velaros-desktop', 'dev:startup-profile')
  assert.equal(metadata.category, 'dev')
  assert.equal(metadata.audience, 'rare')
  assert.equal(metadata.source, 'root')
  assert.match(metadata.summary, /启动/)
})
