/**
 * @test-meta
 * title: 代码风格严重级别
 * summary: 架构护栏：各代码风格规则的严重级别配置。
 * area: arch-guard
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { SeverityLevel } from '../../../packages/arch-guard/src/core/severity'
import { velarosCodeStyleChecks } from '../../../packages/arch-guard-velaros/src/checks/code-style'
import { velarosPlugin } from '../../../packages/arch-guard-velaros/src/index'

const DowngradedSeverity: Record<SeverityLevel, SeverityLevel> = {
  error: 'warning',
  warning: 'info',
  info: 'info',
  off: 'off',
}

test('VelarOS plugin downgrades code-style severities by one level', () => {
  const plugin = velarosPlugin()
  assert.ok(plugin.severities)

  for (const check of velarosCodeStyleChecks) {
    const expected = DowngradedSeverity[check.defaultSeverity ?? 'error']
    assert.equal(plugin.severities[check.id], expected, check.id)
  }

  assert.equal(plugin.severities['velaros/code-style/forbid-raw-runtime-type-guards'], 'warning')
  assert.equal(plugin.severities['velaros/code-style/forbid-redundant-else-after-return'], 'info')
  assert.equal(plugin.severities['velaros/code-style/prefer-table-branching'], 'info')
  assert.equal(plugin.severities['velaros/code-style/require-chinese-comments'], 'info')
})
