/**
 * @test-meta
 * title: agent runtime 样式边界
 * summary: 主进程 · 智能体运行态：避免三值 boolean / optional tool choice 回退到局部反模式。
 * area: agent
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RuntimeDir = resolve(TestDir, '../../../..', 'packages/agent-runtime/src')

const StyleBoundaries = [
  {
    name: 'solo-loop',
    path: 'agent/SoloLoop.ts',
    patterns: [/goalMode\s*===\s*true/u, /\?\?\s*undefined/u],
  },
  {
    name: 'prompt-state',
    path: 'agent/PromptState.ts',
    patterns: [/directive\s*===\s*true/u, /goalMode\s*===\s*true/u],
  },
  {
    name: 'prompt-segments',
    path: 'prompts/segments.ts',
    patterns: [/directive\s*===\s*true/u],
  },
  {
    name: 'tool-space-bootstrap-planner',
    path: 'agent/ToolSpaceBootstrapPlanner.ts',
    patterns: [/pageInCategories\.length/u, /input\.pageInCategories\.length/u],
  },
  {
    name: 'context-payload-store',
    path: 'agent/context/ContextPayloadStore.ts',
    patterns: [/ContextPayloadRecord\s*\|\s*null/u, /\?\?\s*null/u],
  },
  {
    name: 'solo-coding-signals-refresher',
    path: 'agent/SoloCodingSignalsRefresher.ts',
    patterns: [/refreshed\s*!=\s*null/u],
  },
  {
    name: 'tool-allocator-model-advisor',
    path: 'agent/control-plane/ToolAllocatorModelAdvisor.ts',
    patterns: [/Array\.isArray/u, /typeof\s+item\s*===\s*['"]string['"]/u, /typeof\s+record\.message\s*===\s*['"]string['"]/u],
  },
  {
    name: 'session-tool-allocator',
    path: 'agent/control-plane/SessionToolAllocator.ts',
    patterns: [/ToolAllocatorAdvisorResult\s*\|\s*null\s*\|\s*undefined/u, /\.\.\.\(result\?\.message/u],
  },
] as const

test('agent runtime uses semantic absent/boolean guards', () => {
  const violations = StyleBoundaries
    .filter(({ path, patterns }) => {
      const source = readFileSync(resolve(RuntimeDir, path), 'utf8')

      return patterns.some((pattern) => pattern.test(source))
    })
    .map(({ name }) => name)

  assert.deepEqual(violations, [])
})
