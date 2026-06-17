/**
 * @test-meta
 * title: Provider Request Compiler
 * summary: 主进程 · Agent：验证 provider 请求编译器会按最终请求统计上下文与分区账本。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import { ProviderRequestCompiler } from '@velaros/agent-runtime'
import { AppError } from '@velaros/core/error'

test('ProviderRequestCompiler measures final messages and tool schema blocks by zone', () => {
  const compiler = new ProviderRequestCompiler()
  const messages: ModelMessage[] = [{ role: 'user', content: 'hello' }]

  const result = compiler.compile({
    model: 'unknown-model',
    systemPrompt: 'system',
    messages,
    toolSchemaChars: { tool_find: 1000 },
    contextWindow: 100_000,
  })

  assert.equal(result.decision.okToSend, true)
  assert.equal(result.system, 'system')
  assert.deepEqual(result.messages, messages)
  assert.ok(result.estimate.estimatedTokens > 0)
  assert.ok(result.ledger.some((entry) => entry.zone === 'kernel'))
  assert.ok(result.ledger.some((entry) => entry.zone === 'recent-turns'))
  assert.ok(result.ledger.some((entry) => entry.zone === 'tool-schemas'))
})

test('ProviderRequestCompiler annotates ledger entries with dynamic zone budgets', () => {
  const compiler = new ProviderRequestCompiler()
  const messages: ModelMessage[] = [{ role: 'user', content: 'hello' }]

  const compact = compiler.compile({
    model: 'unknown-model',
    systemPrompt: 'system',
    messages,
    toolSchemaChars: { tool_find: 20_000 },
    contextWindow: 200_000,
    reservedOutputTokens: 0,
    safetyMarginPercent: 0,
  })
  const expanded = compiler.compile({
    model: 'unknown-model',
    systemPrompt: 'system',
    messages,
    toolSchemaChars: { tool_find: 20_000 },
    contextWindow: 1_000_000,
    reservedOutputTokens: 0,
    safetyMarginPercent: 0,
  })

  const compactToolSchemas = compact.ledger.find((entry) => entry.zone === 'tool-schemas')
  const expandedToolSchemas = expanded.ledger.find((entry) => entry.zone === 'tool-schemas')

  assert.ok(compactToolSchemas)
  assert.ok(expandedToolSchemas)
  assert.equal(compactToolSchemas.zoneLimitTokens, 48_000)
  assert.equal(expandedToolSchemas.zoneLimitTokens, 240_000)
  const compactEffectiveLimit = compactToolSchemas.zoneEffectiveLimitTokens
  const expandedEffectiveLimit = expandedToolSchemas.zoneEffectiveLimitTokens
  const expandedUsedTokens = expandedToolSchemas.zoneUsedTokens
  assert.ok(typeof compactEffectiveLimit === 'number')
  assert.ok(typeof expandedEffectiveLimit === 'number')
  assert.ok(typeof expandedUsedTokens === 'number')
  assert.ok(expandedEffectiveLimit > compactEffectiveLimit)
  assert.ok(expandedUsedTokens >= expandedToolSchemas.estimatedTokens)
  assert.equal(expandedToolSchemas.zoneOverBudgetTokens, 0)
})

test('ProviderRequestCompiler reports over-budget zone diagnostics sorted by pressure', () => {
  const compiler = new ProviderRequestCompiler()

  const result = compiler.compile({
    model: 'unknown-model',
    systemPrompt: 'system',
    messages: [{ role: 'user', content: 'x'.repeat(6_000) }],
    toolSchemaChars: { tool_find: 20_000 },
    contextWindow: 1_000,
    reservedOutputTokens: 0,
    safetyMarginPercent: 0,
  })

  assert.equal(result.decision.okToSend, false)
  assert.deepEqual(
    result.decision.zoneDiagnostics.map((diagnostic) => diagnostic.zone),
    ['tool-schemas', 'recent-turns']
  )

  const [toolSchemas, recentTurns] = result.decision.zoneDiagnostics
  assert.deepEqual(toolSchemas, {
    zone: 'tool-schemas',
    usedTokens: 5_000,
    effectiveLimitTokens: 1_000,
    overBudgetTokens: 4_000,
    reclaimOrder: ['page-out'],
  })
  assert.equal(recentTurns.zone, 'recent-turns')
  assert.ok(recentTurns.usedTokens > recentTurns.effectiveLimitTokens)
  assert.ok(recentTurns.overBudgetTokens > 0)
  assert.deepEqual(recentTurns.reclaimOrder, ['reference', 'summarize'])
})

test('ProviderRequestCompiler blocks provider send when final payload exceeds the gate', () => {
  const compiler = new ProviderRequestCompiler()

  const result = compiler.compile({
    model: 'unknown-model',
    systemPrompt: 'system',
    messages: [{ role: 'user', content: 'x'.repeat(20_000) }],
    contextWindow: 1_000,
    reservedOutputTokens: 0,
    safetyMarginPercent: 0,
  })

  assert.equal(result.decision.okToSend, false)
  assert.notEqual(result.decision.pressureKind, 'none')
  assert.ok(result.estimate.percent >= 90)
})

test('ProviderRequestCompiler does not block provider send on payload pressure alone', () => {
  const compiler = new ProviderRequestCompiler()

  const result = compiler.compile({
    model: 'unknown-model',
    systemPrompt: 'system',
    messages: [{ role: 'user', content: 'small request' }],
    contextWindow: 1_000_000,
    contextUsageOptions: {
      extraEstimatedChars: 500_000,
      extraEstimatedTokens: 1,
    },
  })

  assert.equal(result.estimate.tokenPercent < 80, true)
  assert.equal(result.estimate.payloadPercent >= 80, true)
  assert.equal(result.estimate.percent, result.estimate.tokenPercent)
  assert.equal(result.decision.okToSend, true)
  assert.equal(result.decision.pressureKind, 'none')
})

test('ProviderRequestCompiler rejects orphan tool results before provider send', () => {
  const compiler = new ProviderRequestCompiler()

  assert.throws(
    () =>
      compiler.compile({
        model: 'unknown-model',
        systemPrompt: 'system',
        messages: [
          {
            role: 'tool',
            content: [
              {
                type: 'tool-result',
                toolCallId: 'missing-call',
                toolName: 'tool_find',
                output: { type: 'text', value: '{"ok":true}' },
              },
            ],
          },
        ],
        contextWindow: 100_000,
      }),
    (error: any) =>
      error instanceof AppError &&
      error.code === 'VALIDATION' &&
      error.message.includes('模型上下文本地校验失败') &&
      error.message.includes('孤儿 tool-result')
  )
})

test('ProviderRequestCompiler fingerprints history tool calls missing from current provider tools without rejecting', () => {
  const compiler = new ProviderRequestCompiler()

  const result = compiler.compile({
    model: 'unknown-model',
    systemPrompt: 'system',
    messages: [
      {
        role: 'assistant',
        content: [
          {
            type: 'tool-call',
            toolCallId: 'call_1',
            toolName: 'ws_read',
            input: { paths: ['package.json'] },
          },
        ],
      },
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 'call_1',
            toolName: 'ws_read',
            output: { type: 'text', value: '{"ok":true}' },
          },
        ],
      },
      { role: 'user', content: 'continue' },
    ],
    availableToolNames: ['tool_map', 'tool_replace'],
    contextWindow: 100_000,
  })

  assert.deepEqual(result.requestFingerprint.missingHistoryToolNames, ['ws_read'])
  assert.deepEqual(result.requestFingerprint.availableToolNames, ['tool_map', 'tool_replace'])
})

test('ProviderRequestCompiler fingerprints context refs and tool deltas', () => {
  const compiler = new ProviderRequestCompiler()

  const result = compiler.compile({
    model: 'unknown-model',
    systemPrompt: 'system',
    messages: [
      {
        role: 'assistant',
        content: [
          {
            type: 'tool-call',
            toolCallId: 'call_1',
            toolName: 'tool_find',
            input: { query: 'x' },
          },
        ],
      },
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 'call_1',
            toolName: 'tool_find',
            output: {
              type: 'text',
              value: '{"__contextRef":"tool-payload-ref","payloadRef":"ctx-payload:1"}',
            },
          },
        ],
      },
      { role: 'user', content: 'continue' },
    ],
    availableToolNames: ['tool_find', 'tool_map'],
    toolChoiceName: 'tool_find',
    contextWindow: 100_000,
  })

  assert.equal(result.requestFingerprint.contextRefCount, 1)
  assert.deepEqual(result.requestFingerprint.historyToolNames, ['tool_find'])
  assert.deepEqual(result.requestFingerprint.availableToolNames, ['tool_find', 'tool_map'])
  assert.deepEqual(result.requestFingerprint.missingHistoryToolNames, [])
  assert.equal(result.requestFingerprint.toolChoiceName, 'tool_find')
  assert.match(result.requestFingerprint.id, /^[a-f0-9]{16}$/)
})

test('ProviderRequestCompiler does not blame small tool schemas for message token pressure', () => {
  const compiler = new ProviderRequestCompiler()

  const result = compiler.compile({
    model: 'unknown-model',
    systemPrompt: 'system',
    messages: [{ role: 'user', content: 'x'.repeat(20_000) }],
    toolSchemaChars: { tool_find: 1_000 },
    contextWindow: 1_000,
    reservedOutputTokens: 0,
    safetyMarginPercent: 0,
  })

  assert.equal(result.decision.okToSend, false)
  assert.equal(result.decision.pressureKind, 'tokens')
})

test('ProviderRequestCompiler rewrites duplicate tool results to shared references', () => {
  const compiler = new ProviderRequestCompiler()

  const result = compiler.compile({
    model: 'unknown-model',
    systemPrompt: 'system',
    messages: [
      {
        role: 'assistant',
        content: [
          {
            type: 'tool-call',
            toolCallId: 'call_1',
            toolName: 'tool_find',
            input: { query: 'a' },
          },
          {
            type: 'tool-call',
            toolCallId: 'call_2',
            toolName: 'tool_find',
            input: { query: 'b' },
          },
        ],
      },
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 'call_1',
            toolName: 'tool_find',
            output: { type: 'text', value: '{"op":"find","pages":[]}' },
          },
          {
            type: 'tool-result',
            toolCallId: 'call_2',
            toolName: 'tool_find',
            output: { type: 'text', value: '{"op":"find","pages":[]}' },
          },
        ],
      },
    ],
    contextWindow: 100_000,
  })

  const toolMessage = result.messages[1]
  assert.equal(toolMessage.role, 'tool')
  assert.ok(Array.isArray(toolMessage.content))
  const part = toolMessage.content[1] as {
    output: { value: string }
  }
  const reference = JSON.parse(part.output.value)

  assert.equal(reference.__contextRef, 'duplicate-tool-result')
  assert.equal(reference.sameAsToolCallId, 'call_1')
  assert.ok(
    result.ledger.some(
      (entry) => entry.action === 'dedupe-reference' && entry.toolCallId === 'call_2'
    )
  )
})

test('ProviderRequestCompiler keeps workspace root snapshots inline even when repeated', () => {
  const compiler = new ProviderRequestCompiler()

  const result = compiler.compile({
    model: 'unknown-model',
    systemPrompt: 'system',
    messages: [
      {
        role: 'assistant',
        content: [
          {
            type: 'tool-call',
            toolCallId: 'call_1',
            toolName: 'workspace_roots',
            input: { action: 'list' },
          },
          {
            type: 'tool-call',
            toolCallId: 'call_2',
            toolName: 'workspace_roots',
            input: { action: 'list' },
          },
        ],
      },
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 'call_1',
            toolName: 'workspace_roots',
            output: { type: 'text', value: '{"activeRoot":null,"roots":[]}' },
          },
          {
            type: 'tool-result',
            toolCallId: 'call_2',
            toolName: 'workspace_roots',
            output: { type: 'text', value: '{"activeRoot":null,"roots":[]}' },
          },
        ],
      },
    ],
    contextWindow: 100_000,
  })

  const toolMessage = result.messages[1]
  assert.equal(toolMessage.role, 'tool')
  assert.ok(Array.isArray(toolMessage.content))
  const part = toolMessage.content[1] as {
    output: { value: string }
  }

  assert.equal(part.output.value, '{"activeRoot":null,"roots":[]}')
  assert.equal(
    result.ledger.some(
      (entry) => entry.action === 'dedupe-reference' && entry.toolName === 'workspace_roots'
    ),
    false
  )
})

test('ProviderRequestCompiler keeps workspace root mutation results inline even when repeated', () => {
  const compiler = new ProviderRequestCompiler()

  const result = compiler.compile({
    model: 'unknown-model',
    systemPrompt: 'system',
    messages: [
      {
        role: 'assistant',
        content: [
          {
            type: 'tool-call',
            toolCallId: 'call_1',
            toolName: 'workspace_add_root',
            input: { path: '/tmp/project' },
          },
          {
            type: 'tool-call',
            toolCallId: 'call_2',
            toolName: 'workspace_add_root',
            input: { path: '/tmp/project' },
          },
        ],
      },
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 'call_1',
            toolName: 'workspace_add_root',
            output: { type: 'text', value: '{"activeRoot":"/tmp/project","approved":true}' },
          },
          {
            type: 'tool-result',
            toolCallId: 'call_2',
            toolName: 'workspace_add_root',
            output: { type: 'text', value: '{"activeRoot":"/tmp/project","approved":true}' },
          },
        ],
      },
    ],
    contextWindow: 100_000,
  })

  const toolMessage = result.messages[1]
  assert.equal(toolMessage.role, 'tool')
  assert.ok(Array.isArray(toolMessage.content))
  const part = toolMessage.content[1] as {
    output: { value: string }
  }

  assert.equal(part.output.value, '{"activeRoot":"/tmp/project","approved":true}')
  assert.equal(
    result.ledger.some(
      (entry) => entry.action === 'dedupe-reference' && entry.toolName === 'workspace_add_root'
    ),
    false
  )
})

test('ProviderRequestCompiler rewrites large stored tool results to payload refs', () => {
  const compiler = new ProviderRequestCompiler()

  const result = compiler.compile({
    model: 'unknown-model',
    systemPrompt: 'system',
    messages: [
      {
        role: 'assistant',
        content: [
          {
            type: 'tool-call',
            toolCallId: 'call_1',
            toolName: 'tool_find',
            input: { query: 'large' },
          },
        ],
      },
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 'call_1',
            toolName: 'tool_find',
            output: { type: 'text', value: `{"rows":"${  'x'.repeat(200)  }"}` },
          },
        ],
      },
    ],
    toolPayloadRefsByToolCallId: {
      call_1: 'ctx-payload:session-1:hash-1',
    },
    toolPayloadReferenceBudgetChars: 100,
    contextWindow: 100_000,
  })

  const message = result.messages[1]
  assert.equal(message.role, 'tool')
  assert.ok(Array.isArray(message.content))
  const part = message.content[0] as {
    output: { value: string }
  }
  const reference = JSON.parse(part.output.value)

  assert.equal(reference.__contextRef, 'tool-payload-ref')
  assert.equal(reference.payloadRef, 'ctx-payload:session-1:hash-1')
  assert.ok(
    result.ledger.some(
      (entry) => entry.action === 'reference' && entry.ref === 'ctx-payload:session-1:hash-1'
    )
  )
})
