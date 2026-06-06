/**
 * @test-meta
 * title: renderer boolean coercion 样式边界
 * summary: 渲染层 · boolean 归一使用 !!value，不写 value ?? false。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererDir = resolve(TestDir, '../../../renderer/src')

const BooleanCoercionBoundaryFiles = [
  'hooks/chat/runtime/hooks/useChatExecutionActions/useChatExecutionBranches.ts',
  'hooks/chat/runtime/hooks/useChatExecutionActions/useChatExecutionCheckpointTravel.ts',
  'features/devWorkbench/DevWorkbenchPagePresentation.tsx',
] as const

const ForbiddenBooleanCoercionPatterns = [
  /options\?\.restoreFiles\s*\?\?\s*false/u,
  /Boolean\(/u,
] as const

test('renderer boolean normalization uses direct boolean coercion', () => {
  const violations = BooleanCoercionBoundaryFiles.filter((relativePath) => {
    const source = readFileSync(resolve(RendererDir, relativePath), 'utf8')

    return ForbiddenBooleanCoercionPatterns.some((pattern) => pattern.test(source))
  })

  assert.deepEqual(violations, [])
})
