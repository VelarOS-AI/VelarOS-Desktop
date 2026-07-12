import { describe, expect, test } from 'bun:test'
import { z } from 'zod'

import { browserFilesSchema } from '../../../packages/browser-tools/src/BrowserFilesSchema'
import { browserPerformanceTools } from '../../../packages/browser-tools/src/Performance.tool'
import { schemaToInputSchema } from '../../../packages/core/src/tool-contract/schema-bundle'
import { requiredResultLimit } from '../../../packages/core/src/utils/ToolInputBounds'
import { readInputSchema } from '../../../packages/workspace/src/tool-schemas'
import { inferRecallRefKind, recallContextSchema, searchConversationHistorySchema } from '../../../src/main/tools/collections/builtin/ContextRetrieval'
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

describe('片2:数量参数全面钳制(超限收敛而非整调用报废)', () => {
  test('requiredResultLimit:超限钳到 max、省略回落默认', () => {
    const schema = z.object({ limit: requiredResultLimit(50, '最多返回多少条') })
    expect(schema.parse({ limit: 200 }).limit).toBe(50)
    expect(schema.parse({ limit: 3 }).limit).toBe(3)
    expect(schema.parse({}).limit).toBe(50)
  })

  test('ws_read maxChars/maxBytes 超限钳制(全场最高频错误的 schema 侧)', () => {
    const parsed = readInputSchema.parse({ path: 'src/a.ts', maxChars: 900_000 }) as {
      maxChars?: number
    }
    expect(parsed.maxChars).toBe(500_000)
    const parsedBytes = readInputSchema.parse({ path: 'src/a.ts', maxBytes: 99 * 1024 * 1024 }) as {
      maxBytes?: number
    }
    expect(parsedBytes.maxBytes).toBe(5 * 1024 * 1024)
  })

  test('ws_read 什么上限都不传 → schema 层放行(执行层补安全默认,不再硬拒)', () => {
    const result = readInputSchema.safeParse({ path: 'src/a.ts' })
    expect(result.success).toBe(true)
  })

  test('recall_context maxResults 超限钳到 20', () => {
    const parsed = searchConversationHistorySchema.parse({ query: '报错', maxResults: 50 }) as {
      maxResults?: number
    }
    expect(parsed.maxResults).toBe(20)
  })
})

describe('recall_context 精确取回去仪式:refKind 前缀推断 + reason 可省略', () => {
  test('只传 ref 通过 schema(不再必答 refKind/reason)', () => {
    const result = recallContextSchema.safeParse({ ref: 'ctx-payload:sess:abc123' })
    expect(result.success).toBe(true)
  })

  test('refKind 按前缀正确推断', () => {
    expect(inferRecallRefKind('ctx-payload:sess:abc')).toBe('payload-ref')
    expect(inferRecallRefKind('tool:call_00_xyz')).toBe('context-handle')
    expect(inferRecallRefKind('message:42')).toBe('context-handle')
    expect(inferRecallRefKind('call_00_xyz:file-read:0')).toBe('evidence')
    expect(inferRecallRefKind('call_00_xyz')).toBe('tool-payload')
  })

  test('query 和 ref 都缺才报错(可操作提示)', () => {
    const result = recallContextSchema.safeParse({})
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
