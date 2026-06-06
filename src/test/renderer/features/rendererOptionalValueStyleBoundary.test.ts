/**
 * @test-meta
 * title: renderer optional value 样式边界
 * summary: 渲染层 · 可选 prop / 描述字段使用 optionalWhen，不写 conditional undefined。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererDir = resolve(TestDir, '../../../renderer/src')

const OptionalValueBoundaries = [
  {
    name: 'command-terminate-handler',
    path: 'components/debug/toolRenders/command/CommandToolRender.tsx',
    pattern: /canTerminateBackgroundTask\s*\?\s*handleTerminateBackgroundTask\s*:\s*undefined/u,
  },
  {
    name: 'memory-assistant-class',
    path: 'features/memory/MemoryPagePresentation.tsx',
    pattern: /assistantOpen\s*\?\s*styles\.assistantIconActive\s*:\s*undefined/u,
  },
  {
    name: 'memory-empty-description',
    path: 'hooks/settings/memory/useMemorySettings.ts',
    pattern: /!\s*query\.trim\(\)\.isEmpty\s*\?\s*undefined\s*:\s*t\('memory\.emptyDescription'\)/u,
  },
] as const

test('renderer optional values use optionalWhen instead of conditional undefined', () => {
  const violations = OptionalValueBoundaries
    .filter(({ path, pattern }) => pattern.test(readFileSync(resolve(RendererDir, path), 'utf8')))
    .map(({ name }) => name)

  assert.deepEqual(violations, [])
})
