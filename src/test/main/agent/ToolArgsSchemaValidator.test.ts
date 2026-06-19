/**
 * @test-meta
 * title: 工具参数 schema 恢复提示
 * summary: 主进程 · 智能体：验证工具参数校验失败后的恢复提示规则集中管理。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import { ToolArgsSchemaValidator } from '@velaros/agent-runtime'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const ToolArgsSchemaValidatorPath = resolve(
  RootDir,
  'packages/agent-runtime/src/tools/ToolArgsSchemaValidator.ts'
)

test('ToolArgsSchemaValidator keeps tool-specific recovery rules in a registry', () => {
  const source = readFileSync(ToolArgsSchemaValidatorPath, 'utf-8')

  assert.match(source, /ToolArgsRecoveryRules/)
  assert.doesNotMatch(source, /if\s*\(\s*toolName\s*===\s*['"`]velaros_workspace_/)
})

test('ToolArgsSchemaValidator preserves workspace field-specific recovery instructions', () => {
  const validator = new ToolArgsSchemaValidator()

  const listActions = validator
    .buildValidationNextActions('ws_list_files', [
      { path: 'limit', message: 'Invalid input: expected number' },
    ])
    .join('\n')
  assert.match(listActions, /limit/)
  assert.match(listActions, /maxDepth[\s\S]*不是 depth/)

  const readActions = validator
    .buildValidationNextActions('ws_read', [
      { path: '', message: 'Unrecognized key: "ranges"' },
    ])
    .join('\n')
  assert.match(readActions, /range:\{startLine,endLine\}/)
  assert.match(readActions, /不支持 ranges/)
  assert.doesNotMatch(readActions, /不支持 maxDepth/)
})

test('ToolArgsSchemaValidator gives specific recovery for empty browser wait actions', () => {
  const validator = new ToolArgsSchemaValidator()

  assert.match(
    validator.describeValidationHint('browser_act', 'durationMs: wait 动作必须提供 durationMs 或 loadState。'),
    /action=wait[\s\S]*durationMs[\s\S]*loadState/
  )

  const actions = validator
    .buildValidationNextActions('browser_act', [
      { path: 'durationMs', message: 'wait 动作必须提供 durationMs 或 loadState。' },
    ])
    .join('\n')
  assert.match(actions, /action=wait/)
  assert.match(actions, /durationMs/)
  assert.match(actions, /loadState/)
})
