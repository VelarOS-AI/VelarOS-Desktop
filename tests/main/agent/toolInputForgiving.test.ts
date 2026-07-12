import { describe, expect, test } from 'bun:test'

import { browserFilesSchema } from '../../../packages/browser-tools/src/BrowserFilesSchema'
import { browserPerformanceTools } from '../../../packages/browser-tools/src/Performance.tool'
import { schemaToInputSchema } from '../../../packages/core/src/tool-contract/schema-bundle'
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

describe('带 .transform 的宽容 schema 仍能转 provider JSON Schema(io:input)', () => {
  test('ws_list_files(对象级 transform 补 maxDepth)→ 完整参数,非零参数兜底', () => {
    const json = schemaToInputSchema(desktopListFilesSchema) as {
      properties?: Record<string, unknown>
      description?: string
    }
    expect(json.properties).toBeDefined()
    expect(Object.keys(json.properties!)).toContain('recursive')
    expect(Object.keys(json.properties!)).toContain('maxDepth')
    expect(json.description ?? '').not.toContain('unsupported tool input schema')
  })

  test('update_plan(字段级 union+可选)→ 参数齐全', () => {
    const json = schemaToInputSchema(plansTools.update_plan.schema) as {
      properties?: Record<string, unknown>
    }
    expect(Object.keys(json.properties ?? {})).toContain('complete_step')
    expect(Object.keys(json.properties ?? {})).toContain('plan')
  })
})

describe('browser_files 等 maxChars 超限改钳制(optionalReadMaxChars)', () => {
  test('read_file maxChars 500000 → 钳到 200000,不再 Too big', () => {
    const parsed = browserFilesSchema.parse({
      action: 'read_file',
      path: 'artifacts/memory/a.heapsnapshot',
      maxChars: 500_000,
    }) as { maxChars?: number }
    expect(parsed.maxChars).toBe(200_000)
  })

  test('合法值原样保留', () => {
    const parsed = browserFilesSchema.parse({
      action: 'read_file',
      path: 'a.txt',
      maxChars: 1_234,
    }) as { maxChars?: number }
    expect(parsed.maxChars).toBe(1_234)
  })
})

describe('browser_performance 缺 action 带 insight 字段 → 推断 analyze_insight', () => {
  test('{insightSetId, insightName} → action 补为 analyze_insight', () => {
    const parsed = browserPerformanceTools.browser_performance.schema.parse({
      insightSetId: 'NAVIGATION_0',
      insightName: 'RenderBlocking',
    }) as { action?: string }
    expect(parsed.action).toBe('analyze_insight')
  })

  test('什么都不带 → 仍然可操作报错(列出可选动作)', () => {
    const result = browserPerformanceTools.browser_performance.schema.safeParse({})
    expect(result.success).toBe(false)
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
