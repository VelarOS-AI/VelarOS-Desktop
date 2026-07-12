import { describe, expect, test } from 'bun:test'

import { plansTools } from '../../../src/main/tools/collections/builtin/Plans.tool'
import { toolSpaceSchema } from '../../../src/main/tools/collections/builtin/ToolSpaceSchemas'
import { desktopListFilesSchema } from '../../../src/main/tools/collections/workspace/workspaceDesktopExtensions'

describe('ws_list_files recursive 缺 maxDepth 改默认(不再硬报错)', () => {
  test('recursive=true 且没给 maxDepth → 默认补一个安全深度', () => {
    const parsed = desktopListFilesSchema.parse({ path: 'src', recursive: true })
    expect(parsed.maxDepth).toBe(6)
  })

  test('用 glob 过滤但没给 maxDepth → 也默认补', () => {
    const parsed = desktopListFilesSchema.parse({ path: '.', glob: '**/*.ts', limit: 50 })
    expect(parsed.maxDepth).toBe(6)
  })

  test('显式给了 maxDepth → 原样保留', () => {
    const parsed = desktopListFilesSchema.parse({ path: 'src', recursive: true, maxDepth: 3 })
    expect(parsed.maxDepth).toBe(3)
  })
})

describe('tool_map 未知 key 改 strip(不再硬报 Unrecognized key)', () => {
  test('read op 带了不属于它的 toolOsStates → 静默丢弃、不报错', () => {
    const parsed = toolSpaceSchema.parse({
      op: 'read',
      ids: ['skill:tool-capability-routing'],
      toolOsStates: ['resident', 'loadable'],
    })
    expect(parsed.op).toBe('read')
    expect((parsed as Record<string, unknown>).toolOsStates).toBeUndefined()
  })

  test('find op 带真实合法的 toolOsStates → 正常保留', () => {
    const parsed = toolSpaceSchema.parse({
      op: 'find',
      query: 'fetch webpage',
      toolOsStates: ['resident'],
    })
    expect(parsed.op).toBe('find')
  })
})

describe('update_plan complete_step 空数组改 no-op(不再硬报 Too small)', () => {
  test('complete_step: [] 通过 schema、不报错', () => {
    const parsed = plansTools.update_plan.schema.parse({ complete_step: [] })
    expect(parsed.complete_step).toEqual([])
  })

  test('complete_step: [1, 2] 正常通过', () => {
    const parsed = plansTools.update_plan.schema.parse({ complete_step: [1, 2] })
    expect(parsed.complete_step).toEqual([1, 2])
  })
})
