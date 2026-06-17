/**
 * @test-meta
 * title: Context code snippet pruner
 * summary: 主进程 · Agent：验证 SWE-Pruner-style 代码片段任务感知剪枝基线只产出可解释 trace。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import {
  ContextAttentionRouter,
  ContextCodeSnippetPruner,
  ContextMemoryOS,
} from '@velaros/agent-runtime'

const sourceText = [
  'src/config/ConfigNormalizer.ts',
  'import { AppError } from "@velaros/core/error"',
  'import { normalizePath } from "./paths"',
  '',
  'export function parseConfig(raw: string) {',
  '  try {',
  '    return JSON.parse(raw)',
  '  } catch (error) {',
  '    throw new AppError("CONFIG_PARSE_FAILED", String(error))',
  '  }',
  '}',
  '',
  'export function unrelatedFormatter(value: string) {',
  '  return value.trim().toLowerCase()',
  '}',
  '',
  'export function loadConfig(path: string) {',
  '  return parseConfig(readFile(path))',
  '}',
].join('\n')

const dependencySourceText = [
  'src/config/ConfigNormalizer.ts',
  'import { AppError } from "@velaros/core/error"',
  'import { normalizePath } from "./paths"',
  '',
  'function stringifyUnknown(value: unknown) {',
  '  const normalized = String(value)',
  '  return normalized.length > 0 ? normalized : "unknown"',
  '}',
  '',
  'export function parseConfig(raw: string) {',
  '  try {',
  '    return JSON.parse(raw)',
  '  } catch (error) {',
  '    throw new AppError("CONFIG_PARSE_FAILED", stringifyUnknown(error))',
  '  }',
  '}',
  '',
  'export function unrelatedFormatter(value: string) {',
  '  const compact = value.trim()',
  '  return compact.toLowerCase()',
  '}',
  '',
  ...Array.from({ length: 80 }, (_, index) => `// archived filler ${index + 1}`),
].join('\n')

test('ContextCodeSnippetPruner selects task relevant code lines and structural anchors', () => {
  const pruner = new ContextCodeSnippetPruner()
  const trace = pruner.analyze({
    blockId: 'message:1',
    query: 'fix parseConfig error handling in src/config/ConfigNormalizer.ts',
    text: sourceText,
    toolCallId: 'call_read_config',
    toolName: 'read_file',
  })

  assert.ok(trace)
  assert.equal(trace.kind, 'task-aware-code-pruning')
  assert.equal(trace.filePaths[0], 'src/config/ConfigNormalizer.ts')
  assert.equal(trace.originalLines, 19)
  assert.ok(trace.selectedLines < trace.originalLines)
  assert.ok(trace.prunedLines > 0)
  assert.ok(trace.selectedLineNumbers.includes(2))
  assert.ok(trace.selectedLineNumbers.includes(5))
  assert.ok(trace.selectedLineNumbers.includes(8))
  assert.ok(trace.selectedLineNumbers.includes(9))
  assert.ok(trace.prunedPreview.includes('parseConfig'))
  assert.ok(trace.prunedPreview.includes('CONFIG_PARSE_FAILED'))
  assert.ok(trace.rubricScores.semanticTaskRelevance > 0)
  assert.ok(trace.rubricScores.structuralDependency > 0)
  assert.ok(trace.rubricScores.diagnosticRelevance > 0)
  assert.ok(trace.rubricScores.editRisk > 0)
  assert.equal(trace.recall?.args?.ref, 'call_read_config')
  assert.equal(trace.recall?.args?.refKind, 'tool-payload')
})

test('ContextCodeSnippetPruner keeps TypeScript declaration boundaries and local helper dependencies', () => {
  const pruner = new ContextCodeSnippetPruner()
  const trace = pruner.analyze({
    blockId: 'message:1',
    query: 'fix json branch handling',
    text: dependencySourceText,
    toolCallId: 'call_read_config',
    toolName: 'read_file',
  })

  assert.ok(trace)
  assert.equal(trace.strategy, 'typescript-ast-boundary')
  assert.ok(trace.reasons.includes('typescript-declaration-boundary'))
  assert.ok(trace.reasons.includes('local-symbol-dependency'))
  assert.ok(trace.selectedLineNumbers.includes(10))
  assert.ok(trace.selectedLineNumbers.includes(16))
  assert.ok(trace.prunedPreview.includes('export function parseConfig'))
  assert.ok(trace.prunedPreview.includes('throw new AppError'))
  assert.ok(trace.prunedPreview.includes('function stringifyUnknown'))
  assert.ok(trace.prunedPreview.includes('return normalized.length'))
  assert.ok(!trace.prunedPreview.includes('unrelatedFormatter'))
  assert.ok(!trace.prunedPreview.includes('archived filler 40'))
})

test('ContextAttentionRouter emits code pruning trace in shadow mode without rewriting messages', () => {
  const messages: ModelMessage[] = [
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'call_read_config',
          toolName: 'read_file',
          input: { path: 'src/config/ConfigNormalizer.ts' },
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'call_read_config',
          toolName: 'read_file',
          output: { type: 'text', value: sourceText },
        },
      ],
    },
    { role: 'user', content: 'fix parseConfig error handling in src/config/ConfigNormalizer.ts' },
  ]
  const classified = new ContextMemoryOS().classify({
    systemPrompt: 'system',
    messages,
  })

  const route = new ContextAttentionRouter().route({
    messages,
    blocks: classified.blocks,
    mode: 'shadow',
  })
  const trace = route.trace.find((entry) => entry.target === 'message:1')
  const codePruning = trace?.metadata?.codePruning as any

  assert.deepEqual(route.messages, messages)
  assert.ok(codePruning)
  assert.equal(codePruning.kind, 'task-aware-code-pruning')
  assert.ok(codePruning.selectedLineNumbers.includes(5))
  assert.ok(codePruning.selectedLines < codePruning.originalLines)
  assert.equal(codePruning.recall.args.refKind, 'tool-payload')
})

test('ContextAttentionRouter rewrites eligible old code payloads with task-aware pruning in active mode', () => {
  const longSourceText = [
    sourceText,
    ...Array.from({ length: 120 }, (_, index) => `// filler line ${index + 1}`),
  ].join('\n')
  const messages: ModelMessage[] = [
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'call_read_config',
          toolName: 'read_file',
          input: { path: 'src/config/ConfigNormalizer.ts' },
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'call_read_config',
          toolName: 'read_file',
          output: { type: 'text', value: longSourceText },
        },
      ],
    },
    { role: 'assistant', content: 'I inspected an older config parser file.' },
    { role: 'user', content: 'fix json branch handling' },
  ]
  const classified = new ContextMemoryOS().classify({
    systemPrompt: 'system',
    messages,
  })

  const route = new ContextAttentionRouter().route({
    messages,
    blocks: classified.blocks,
    mode: 'active',
    budgetTokens: 64,
  })
  const toolMessage = route.messages[1]

  assert.equal(toolMessage.role, 'tool')
  assert.ok(Array.isArray(toolMessage.content))

  const toolResult = toolMessage.content[0] as any
  const contextRef = JSON.parse(toolResult.output.value)

  assert.equal(contextRef.__contextRef, 'attention-code-pruned-context-handle')
  assert.equal(contextRef.blockId, 'message:1')
  assert.equal(contextRef.toolCallId, 'call_read_config')
  assert.equal(contextRef.recall.tool, 'recall_context')
  assert.equal(contextRef.recall.args.refKind, 'tool-payload')
  assert.ok(contextRef.codePruning.selectedLines < contextRef.codePruning.originalLines)
  assert.ok(contextRef.codePruning.rubricScores.semanticTaskRelevance > 0)
  assert.ok(contextRef.codePruning.editGuard.requiresRecallBeforeEdit)
  assert.ok(contextRef.codePruning.prunedPreview.includes('parseConfig'))
  assert.ok(contextRef.codePruning.prunedPreview.includes('CONFIG_PARSE_FAILED'))
  assert.ok(!contextRef.codePruning.prunedPreview.includes('filler line 80'))

  const trace = route.trace.find((entry) => entry.target === 'message:1')
  assert.equal(trace?.action, 'handle')
  assert.equal((trace?.metadata?.codePruning as any)?.selectedLines, contextRef.codePruning.selectedLines)
})
