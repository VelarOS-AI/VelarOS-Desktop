/**
 * @test-meta
 * title: code graph 样式边界
 * summary: 渲染层 · code graph 组件不回退到 inline nullish churn / conditional undefined / loose nullish comparison。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererDir = resolve(TestDir, '../../../renderer/src')
const CodeGraphDialogPath = 'features/workbench/components/codeGraph/CodeGraphDialog.tsx'
const CodeGraphCanvasPath = 'features/workbench/components/codeGraph/CodeGraphCanvas.tsx'

const ForbiddenCodeGraphDialogPatterns = [
  { name: 'nullish-to-undefined', pattern: /\?\?\s*undefined/u },
  { name: 'nullish-to-null', pattern: /\?\?\s*null/u },
  { name: 'conditional-undefined', pattern: /\?\s*undefined\s*:/u },
  { name: 'conditional-undefined-fallback', pattern: /:\s*undefined/u },
] as const

test('CodeGraphDialog uses shared optional/nullish helpers for absent values', () => {
  const source = readFileSync(resolve(RendererDir, CodeGraphDialogPath), 'utf8')
  const violations = ForbiddenCodeGraphDialogPatterns
    .filter(({ pattern }) => pattern.test(source))
    .map(({ name }) => name)

  assert.deepEqual(violations, [])
})

test('CodeGraphCanvas uses semantic nullish guards for animation leases', () => {
  const source = readFileSync(resolve(RendererDir, CodeGraphCanvasPath), 'utf8')

  assert.equal(/animationRef\.current\s*!=\s*null/u.test(source), false)
})
