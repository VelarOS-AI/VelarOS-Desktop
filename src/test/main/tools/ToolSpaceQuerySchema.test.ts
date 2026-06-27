/**
 * @test-meta
 * title: ToolSpace Query Schema
 * summary: 主进程 · 工具：tool_map 省略 op 但带 query 时按 find 解析，避免严格 map schema 误拒。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  parseToolSpaceQueryMethodInput,
  toolSpaceQueryMethodSchema,
} from '../../../main/tools/collections/builtin/ToolSpaceSchemas'

test('tool_map: query without op infers find instead of failing strict map schema', () => {
  // 复现 debug：模型自然地发 tool_map({query, toolOsStates})，过去落到 map schema 被
  // "Unrecognized key: query" 拒绝，白费一轮。现在应推断为 find。
  const validated = toolSpaceQueryMethodSchema.safeParse({
    query: '当前可用工具',
    toolOsStates: ['resident', 'loadable'],
  })
  assert.equal(validated.success, true)

  const parsed = parseToolSpaceQueryMethodInput({
    query: '当前可用工具',
    toolOsStates: ['resident', 'loadable'],
  })
  assert.equal(parsed.op, 'find')
})

test('tool_map: bare call (no op, no query) still defaults to map', () => {
  const parsed = parseToolSpaceQueryMethodInput({ toolOsStates: ['resident'] })
  assert.equal(parsed.op, 'map')
})

test('tool_map: explicit op is respected over query-based inference', () => {
  const parsed = parseToolSpaceQueryMethodInput({ op: 'find', query: 'workspace read' })
  assert.equal(parsed.op, 'find')
})
