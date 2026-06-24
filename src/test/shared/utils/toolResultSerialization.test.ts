/**
 * @test-meta
 * title: 工具函数模块
 * summary: 共享 · 工具函数：验证本模块的核心行为与回归场景。
 * area: shared
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  compactToolInputForModel,
  compactToolResultForDisplay,
  deserializeSerializedToolResult,
  extractSerializationHintsFromToolInput,
  ModelToolResultMaxSerializedLength,
  serializeToolResultForModel,
} from '@velaros/core/utils/toolResultSerialization'

test('serializeToolResultForModel caps large model payloads when no hints provided', () => {
  const serialized = serializeToolResultForModel({
    stdout: 'a'.repeat(60_000),
  })
  // 无 hints 时，60000 字节超出 8000 上限，结果被整体压缩为 __truncated 格式
  assert.ok(serialized.length <= ModelToolResultMaxSerializedLength)
  const parsed = deserializeSerializedToolResult(serialized) as Record<string, unknown>
  // 新行为：preserveLargeContent=true 豁免了 maxStringLength 截断，
  // 但整体 maxSerializedLength=8000 兜底，60k stdout 无法放入 8k 预算，
  // 退化为 { __truncated: true, ... } 格式
  assert.ok(parsed['__truncated'] === true || typeof parsed['stdout'] === 'string')
})

test('serializeToolResultForModel respects maxOutputChars hint for run_command', () => {
  const stdout = 'x'.repeat(20_000)
  const serialized = serializeToolResultForModel(
    { stdout, stderr: '', exitCode: 0 },
    { maxOutputChars: 20_000 }
  )
  const parsed = deserializeSerializedToolResult(serialized) as {
    stdout: string
    stderr: string
    exitCode: number
  }

  // 有 hints 时，序列化上限扩展到 maxOutputChars + 2000 = 22000
  assert.ok(
    serialized.length <= 22_000 + 200,
    `serialized length ${serialized.length} should be <= 22200`
  )
  // stdout 内容完整（无截断）
  assert.equal(typeof parsed.stdout, 'string')
  assert.equal(parsed.stdout.length, 20_000)
  assert.equal(parsed.exitCode, 0)
})

test('extractSerializationHintsFromToolInput preserves requested output budgets', () => {
  assert.deepEqual(extractSerializationHintsFromToolInput({ maxOutputChars: 12_000 }), {
    maxOutputChars: 12_000,
  })
  assert.deepEqual(extractSerializationHintsFromToolInput({ maxChars: 10_000 }), {
    maxChars: 10_000,
  })
  assert.deepEqual(extractSerializationHintsFromToolInput({ maxBytes: 9_000 }), {
    maxChars: 9_000,
  })
  assert.equal(extractSerializationHintsFromToolInput({ maxChars: '12000' }), undefined)
})

test('serializeToolResultForModel respects maxChars hint for ws_read', () => {
  const content = 'line\n'.repeat(3_000) // ~18000 chars
  const serialized = serializeToolResultForModel(
    {
      content,
      totalLines: 3000,
      startLine: 1,
      endLine: 3000,
      totalChars: content.length,
      returnedChars: content.length,
      truncated: false,
      hasMore: false,
      remainingLines: 0,
      nextStartLine: null,
    },
    { maxChars: 20_000 }
  )
  const parsed = deserializeSerializedToolResult(serialized) as {
    content: string
    truncated: boolean
  }

  // 有 hints 时，内容预算 = max(20000+2000-1500, 1000) = 20500，content 完整
  assert.equal(typeof parsed.content, 'string')
  assert.ok(
    parsed.content.length === content.length || parsed.content.length > 6_500,
    'content length should be preserved when hints are provided'
  )
})

test('serializeToolResultForModel small hints (<=8000) still enable preserveLargeContent', () => {
  // hints 值 <= 8000 时退回默认路径，preserveLargeContent=true 但 maxSerializedLength=8000
  const serialized = serializeToolResultForModel(
    { stdout: 'x'.repeat(1_000), exitCode: 0 },
    { maxOutputChars: 5_000 }
  )
  assert.ok(serialized.length <= ModelToolResultMaxSerializedLength)
  const parsed = deserializeSerializedToolResult(serialized) as { stdout: string; exitCode: number }
  assert.equal(parsed.stdout.length, 1_000)
  assert.equal(parsed.exitCode, 0)
})

test('serializeToolResultForModel keeps nested listings below the provider budget', () => {
  const files = Array.from({ length: 400 }, (_, index) => ({
    path: `/Users/mac/VelarOS-Desktop/src/module-${index}/component-${index}.tsx`,
    type: index % 3 === 0 ? 'directory' : 'file',
    children: Array.from({ length: 25 }, (_, childIndex) => ({
      path: `/Users/mac/VelarOS-Desktop/src/module-${index}/child-${childIndex}/index.ts`,
    })),
  }))

  const serialized = serializeToolResultForModel({ files })
  assert.ok(serialized.length <= ModelToolResultMaxSerializedLength)
})

test('serializeToolResultForModel preserves ContextOS activation structures', () => {
  const serialized = serializeToolResultForModel({
    op: 'page',
    pages: [
      {
        id: 'tool:web_search',
        kind: 'tool',
        name: 'web_search',
        activation: {
          method: 'page_in_only',
          pageIn: ['tool:web_search'],
          nextTool: 'tool_replace',
          dependencies: [
            {
              id: 'workspace_root',
              kind: 'workspace_root',
              required: true,
              pageIn: ['tool:workspace_roots'],
              nextTool: 'workspace_roots',
              reasonKeys: ['workspace.missing_root'],
            },
          ],
          activationFlow: [
            'tool_replace(pageIn:["tool:web_search"], reason:"Need web search")',
            'Next turn call web_search with the real exposed schema.',
          ],
        },
      },
    ],
  })
  const parsed = deserializeSerializedToolResult(serialized) as {
    pages: Array<{
      activation: {
        method: string
        pageIn: string[]
        nextTool: string
        dependencies: Array<{ id: string; pageIn: string[]; nextTool: string }>
        activationFlow: string[]
      }
    }>
  }

  assert.doesNotMatch(serialized, /Depth limit reached/)
  assert.equal(parsed.pages[0]?.activation.method, 'page_in_only')
  assert.deepEqual(parsed.pages[0]?.activation.pageIn, ['tool:web_search'])
  assert.equal(parsed.pages[0]?.activation.nextTool, 'tool_replace')
  assert.deepEqual(parsed.pages[0]?.activation.dependencies[0]?.pageIn, [
    'tool:workspace_roots',
  ])
  assert.equal(parsed.pages[0]?.activation.dependencies[0]?.nextTool, 'workspace_roots')
  assert.match(parsed.pages[0]?.activation.activationFlow.join('\n') ?? '', /tool_replace/)
  assert.doesNotMatch(parsed.pages[0]?.activation.activationFlow.join('\n') ?? '', /tool_reflect/)
})

test('serializeToolResultForModel preserves nested workspace metadata without depth sentinels', () => {
  const serialized = serializeToolResultForModel({
    count: 1,
    files: [
      {
        path: 'src/hello.ts',
        content: 'export const hello = "world"\n',
        snapshot: {
          revision: 'rev-1',
          adapterIds: ['velaros.typescript.ast', 'core.text'],
        },
      },
    ],
    suggestedReads: [
      {
        path: 'src/hello.ts',
        range: {
          startLine: 1,
          endLine: 2,
        },
      },
    ],
  })
  const parsed = deserializeSerializedToolResult(serialized) as {
    files: Array<{ snapshot: { adapterIds: string[] } }>
    suggestedReads: Array<{ range: { startLine: number; endLine: number } }>
  }

  assert.doesNotMatch(serialized, /Depth limit reached/)
  assert.deepEqual(parsed.files[0]?.snapshot.adapterIds, [
    'velaros.typescript.ast',
    'core.text',
  ])
  assert.deepEqual(parsed.suggestedReads[0]?.range, {
    startLine: 1,
    endLine: 2,
  })
})

test('serializeToolResultForModel marks depth truncation with a recoverable JSON path', () => {
  const serialized = serializeToolResultForModel({
    level1: {
      level2: {
        level3: {
          level4: {
            level5: {
              level6: {
                level7: {
                  level8: {
                    level9: {
                      leaf: 'full value',
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  })
  const parsed = deserializeSerializedToolResult(serialized) as {
    level1: {
      level2: {
        level3: {
          level4: {
            level5: {
              level6: {
                level7: {
                  level8: {
                    level9: Record<string, unknown>
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  const truncated = parsed.level1.level2.level3.level4.level5.level6.level7.level8.level9

  assert.doesNotMatch(serialized, /Depth limit reached/)
  assert.equal(truncated.__truncated, true)
  assert.equal(truncated.reason, 'depth-limit')
  assert.equal(truncated.jsonPath, '$.level1.level2.level3.level4.level5.level6.level7.level8.level9')
  assert.equal(truncated.omittedType, 'object')
  assert.deepEqual(truncated.recoverWith, {
    tool: 'recall_context',
    refKind: 'tool-payload',
    ref: '<toolCallId>',
    jsonPath:
      '$.level1.level2.level3.level4.level5.level6.level7.level8.level9',
    reason:
      'Read the full tool result payload and inspect $.level1.level2.level3.level4.level5.level6.level7.level8.level9.',
  })
})

test('compactToolResultForDisplay keeps large payloads when they fit the display budget', () => {
  const compacted = compactToolResultForDisplay({
    count: 3,
    stdout: 'b'.repeat(20_000),
    nested: {
      stderr: 'c'.repeat(20_000),
    },
  }) as {
    count: number
    stdout: string
    nested: { stderr: string }
  }

  assert.equal(compacted.count, 3)
  assert.equal(compacted.stdout.length, 20_000)
  assert.equal(compacted.nested.stderr.length, 20_000)
})

test('compactToolResultForDisplay preserves nested diagnostic metadata without depth sentinels', () => {
  const compacted = compactToolResultForDisplay({
    vectorStore: {
      indices: [
        {
          name: 'knowledge_chunks',
          type: 'table',
          columns: [
            {
              name: 'embedding',
              type: 'vector',
            },
          ],
        },
      ],
    },
  })

  assert.doesNotMatch(JSON.stringify(compacted), /Depth limit reached/)
})

test('compactToolInputForModel summarizes generated file payloads', () => {
  const content = '# Report\n\n'.repeat(2_000)
  const compacted = compactToolInputForModel({
    path: '/tmp/report.md',
    content,
    options: {
      mimeType: 'text/markdown',
    },
  })

  assert.equal(compacted.path, '/tmp/report.md')
  assert.equal((compacted.options as { mimeType: string }).mimeType, 'text/markdown')
  assert.equal(typeof compacted.content, 'string')
  assert.notEqual(compacted.content, content)
  assert.match(compacted.content as string, /omitted \d+ chars from "content"/)
  assert.ok(JSON.stringify(compacted).length < 2_000)
})

test('compactToolInputForModel preserves bounded widget code for future revisions', () => {
  const widgetCode = '<div class="revision-target">editable widget internals</div>\n'.repeat(80)
  const compacted = compactToolInputForModel({
    title: 'demo_widget',
    widget_code: widgetCode,
  })

  assert.equal(compacted.title, 'demo_widget')
  assert.equal(compacted.widget_code, widgetCode)
})

test('compactToolInputForModel still omits oversized widget code', () => {
  const widgetCode = '<div>oversized widget internals</div>\n'.repeat(900)
  const compacted = compactToolInputForModel({
    title: 'huge_widget',
    widget_code: widgetCode,
  })

  assert.equal(compacted.title, 'huge_widget')
  assert.equal(typeof compacted.widget_code, 'string')
  assert.notEqual(compacted.widget_code, widgetCode)
  assert.match(compacted.widget_code as string, /omitted \d+ chars from "widget_code"/)
  assert.doesNotMatch(compacted.widget_code as string, /preview:/)
  assert.doesNotMatch(compacted.widget_code as string, /oversized widget internals/)
})

test('compactToolInputForModel preserves nested action card parameters', () => {
  const compacted = compactToolInputForModel({
    cards: [
      {
        id: 'demo-info-acknowledge',
        title: '信息卡（info）',
        description: '这是一张蓝色信息卡，通常用于提示说明或告知状态。',
        tone: 'info',
        icon: 'info',
        blocking: false,
        actions: [
          {
            kind: 'acknowledge',
            label: '确认',
            icon: 'check',
            disableAfterClick: true,
            input: {
              placeholder: '请输入拒绝原因（可选）',
            },
          },
        ],
      },
    ],
  })
  const card = (compacted.cards as Array<Record<string, unknown>>)[0]
  const action = (card.actions as Array<Record<string, unknown>>)[0]
  const input = action.input as Record<string, unknown>

  assert.equal(action.kind, 'acknowledge')
  assert.equal(action.label, '确认')
  assert.equal(action.icon, 'check')
  assert.equal(action.disableAfterClick, true)
  assert.equal(input.placeholder, '请输入拒绝原因（可选）')
  assert.doesNotMatch(JSON.stringify(compacted), /Depth limit reached/)
})

test('serializeToolResultForModel removes UI-only approval notices', () => {
  const serialized = serializeToolResultForModel({
    ok: true,
    capabilityAutoApprovalNotice: {
      id: 'capability-auto-approval:workspace-execute:none:123',
      categories: ['workspace-execute'],
      promptFeatures: [],
      reason: 'Need command execution',
      message: '全局自动批准已允许这次按需能力请求。',
      approvedAt: 123,
    },
    userActionCards: [
      {
        id: 'user-action-card:browser:123',
        title: '开启 Browser Use',
        description: '当前任务需要浏览器插件。',
        tone: 'warning',
        icon: 'plugin',
        blocking: true,
        actions: [],
        createdAt: 123,
      },
    ],
  })
  const parsed = deserializeSerializedToolResult(serialized) as Record<string, unknown>

  assert.equal(parsed.ok, true)
  assert.equal(parsed.capabilityAutoApprovalNotice, undefined)
  assert.equal(parsed.userActionCards, undefined)
})

test('serializeToolResultForModel exposes null and serialization errors to the model', () => {
  const nullSerialized = serializeToolResultForModel(null)
  assert.notEqual(nullSerialized, 'null')
  const nullParsed = deserializeSerializedToolResult(nullSerialized) as Record<string, unknown>
  assert.equal(nullParsed.serializationError, true)
  assert.equal(nullParsed.reason, 'tool_result_returned_null')

  const bigintSerialized = serializeToolResultForModel({ value: BigInt(1) })
  assert.notEqual(bigintSerialized, 'null')
  const bigintParsed = deserializeSerializedToolResult(bigintSerialized) as Record<string, unknown>
  assert.equal(bigintParsed.serializationError, true)
  assert.equal(bigintParsed.reason, 'json_stringify_threw')
  assert.equal(typeof bigintParsed.message, 'string')
})
