/**
 * @test-meta
 * title: 工具契约提取
 * summary: 架构护栏：从源码提取工具契约与模式定义的规则。
 * area: arch-guard
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { test } from 'bun:test'

test('workspace tool schema bundle delegates to core tool-contract', () => {
  const source = readFileSync('packages/workspace/src/tool-schema.ts', 'utf8')

  assert.match(source, /@velaros\/core\/tool-contract/)
  assert.doesNotMatch(source, /z\.registry/)
  assert.doesNotMatch(source, /function stripSchemaMetadata/)
})

test('workspace tool factory delegates descriptions and examples to core tool-contract', () => {
  const source = readFileSync('packages/workspace/src/tool-factory.ts', 'utf8')

  assert.match(source, /@velaros\/core\/tool-contract/)
  assert.match(source, /buildToolContractDescription/)
  assert.match(source, /ToolContractExampleRegistry/)
})

test('tool capability registry lives in agent-runtime and stays host agnostic', () => {
  const files = [
    'packages/agent-runtime/src/tools/capability-registry.ts',
    'packages/agent-runtime/src/tools/capability-types.ts',
  ]

  for (const file of files) {
    const source = readFileSync(file, 'utf8')
    assert.doesNotMatch(source, /src\/main|electron|@shared\/logger/)
  }
})
