/**
 * @test-meta
 * title: Provider Request Compiler
 * summary: 主进程 · Agent：验证 provider 请求编译器会按最终请求统计上下文与分区账本。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import {
  buildToolPayloadRefsForProviderMessages,
  InMemoryContextPayloadStore,
  isSerializedContextRefCandidateText,
  ProviderRequestCompiler,
} from '@velaros/agent-runtime'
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

test('ProviderRequestCompiler leaves provider payloads unchanged when context attention router is explicitly off', () => {
  const compiler = new ProviderRequestCompiler()
  const longPayload = 'x'.repeat(2_400)
  const messages: ModelMessage[] = [
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'call_1',
          toolName: 'tool_find',
          input: { query: 'older evidence' },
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
          output: { type: 'text', value: longPayload },
        },
      ],
    },
    { role: 'user', content: 'continue with the current request' },
  ]

  const result = compiler.compile({
    model: 'unknown-model',
    systemPrompt: 'system',
    contextAttentionRouterMode: 'off',
    messages,
    contextWindow: 100_000,
  })

  assert.equal((result as any).attentionTrace, undefined)
  assert.deepEqual(result.messages, messages)
})

test('ProviderRequestCompiler routes attention by default and emits handles for old tool payloads', () => {
  const compiler = new ProviderRequestCompiler()
  const longPayload = 'x'.repeat(2_400)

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
            input: { query: 'older evidence' },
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
            output: { type: 'text', value: longPayload },
          },
        ],
      },
      { role: 'assistant', content: 'I inspected older evidence.' },
      { role: 'user', content: 'continue with the current request' },
    ],
    contextWindow: 100_000,
  } as any)

  const attentionTrace = (result as any).attentionTrace
  assert.ok(Array.isArray(attentionTrace))
  assert.ok(attentionTrace.length > 0)
  const handleTrace = attentionTrace.find(
    (entry: any) =>
      entry.stage === 'context-attention' &&
      entry.target === 'message:1' &&
      entry.action === 'handle' &&
      entry.reason.includes('old tool payload')
  )
  assert.ok(handleTrace)
  assert.ok(isPlainObject(handleTrace.metadata?.scoreBreakdown))
  assert.ok(Array.isArray(handleTrace.metadata.scoreBreakdown.downgradedReasons))

  const toolMessage = result.messages[1]
  assert.equal(toolMessage.role, 'tool')
  assert.ok(Array.isArray(toolMessage.content))
  const toolResult = toolMessage.content[0] as any
  const reference = JSON.parse(toolResult.output.value)
  assert.equal(reference.__contextRef, 'attention-context-handle')
  assert.equal(reference.toolCallId, 'call_1')
  assert.equal(reference.toolName, 'tool_find')
  assert.equal(reference.originalLength, longPayload.length)
  assert.equal(reference.recall?.tool, 'recall_context')
  assert.equal(reference.recall?.args?.ref, 'call_1')
  assert.equal(reference.recall?.args?.refKind, 'tool-payload')
  assert.ok(result.ledger.some((entry) => entry.id === 'message:1' && entry.action === 'reference'))
})

test('ProviderRequestCompiler can run context attention router in shadow mode without rewriting messages', () => {
  const compiler = new ProviderRequestCompiler()
  const longPayload = 'x'.repeat(2_400)
  const messages: ModelMessage[] = [
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'call_1',
          toolName: 'tool_find',
          input: { query: 'older evidence' },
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
          output: { type: 'text', value: longPayload },
        },
      ],
    },
    { role: 'assistant', content: 'I inspected older evidence.' },
    { role: 'user', content: 'continue with the current request' },
  ]

  const result = compiler.compile({
    model: 'unknown-model',
    systemPrompt: 'system',
    contextAttentionRouterMode: 'shadow',
    messages,
    contextWindow: 100_000,
  } as any)

  assert.deepEqual(result.messages, messages)
  assert.ok((result as any).attentionTrace?.some((entry: any) => entry.action === 'handle'))
  assert.ok(result.ledger.some((entry) => entry.id === 'message:1' && entry.action === 'inline'))
})

test('ProviderRequestCompiler can run active context attention routing with optimizer trace', () => {
  const compiler = new ProviderRequestCompiler()
  const longPayload = 'x'.repeat(2_400)

  const result = compiler.compile({
    model: 'unknown-model',
    systemPrompt: 'system',
    contextAttentionRouterMode: 'active',
    messages: [
      {
        role: 'assistant',
        content: [
          {
            type: 'tool-call',
            toolCallId: 'call_active',
            toolName: 'tool_find',
            input: { query: 'older evidence' },
          },
        ],
      },
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 'call_active',
            toolName: 'tool_find',
            output: { type: 'text', value: longPayload },
          },
        ],
      },
      { role: 'assistant', content: 'I inspected older evidence.' },
      { role: 'user', content: 'continue with the current request' },
    ],
    contextWindow: 100_000,
  } as any)

  const handleTrace = (result as any).attentionTrace?.find(
    (entry: any) => entry.target === 'message:1' && entry.action === 'handle'
  )

  assert.ok(handleTrace)
  assert.equal(handleTrace.metadata?.routeOptimization?.mode, 'active')
  assert.equal(handleTrace.metadata?.routeValidation?.passed, true)
  assert.ok(result.ledger.some((entry) => entry.id === 'message:1' && entry.action === 'reference'))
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

test('ProviderRequestCompiler self-heals orphan tool results instead of bricking the session', () => {
  // 回归：流中止/异常会在历史里留下孤儿 tool-result（对应 assistant tool-call 已被丢弃）。
  // 编译前的结构自愈应丢弃该孤儿、让会话继续，而不是每次 send 都抛「孤儿 tool-result」永久锁死。
  const compiler = new ProviderRequestCompiler()

  const result = compiler.compile({
    model: 'unknown-model',
    systemPrompt: 'system',
    messages: [
      { role: 'user', content: 'build something' },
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
      { role: 'user', content: 'continue' },
    ],
    contextWindow: 100_000,
  })

  // 孤儿 tool 消息被丢弃，合法的 user 会话得以保留，编译不抛错。
  assert.equal(result.messages.some((message) => message.role === 'tool'), false)
  assert.equal(result.messages.filter((message) => message.role === 'user').length, 2)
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
            input: { path: 'package.json' },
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
    availableToolNames: ['recall_context', 'tool_find', 'tool_map'],
    toolChoiceName: 'tool_find',
    contextWindow: 100_000,
  })

  assert.equal(result.requestFingerprint.contextRefCount, 1)
  assert.deepEqual(result.requestFingerprint.historyToolNames, ['tool_find'])
  assert.deepEqual(result.requestFingerprint.availableToolNames, ['recall_context', 'tool_find', 'tool_map'])
  assert.deepEqual(result.requestFingerprint.missingHistoryToolNames, [])
  assert.equal(result.requestFingerprint.toolChoiceName, 'tool_find')
  assert.match(result.requestFingerprint.id, /^[a-f0-9]{16}$/)
})

test('ProviderRequestCompiler fingerprints provider prefix shape independent of tool order', () => {
  const compiler = new ProviderRequestCompiler()
  const baseInput = {
    model: 'unknown-model',
    systemPrompt: 'stable system',
    messages: [{ role: 'user' as const, content: 'continue' }],
    contextWindow: 100_000,
  }

  const first = compiler.compile({
    ...baseInput,
    availableToolNames: ['ws_edit', 'tool_map', 'ws_read'],
    toolSchemaChars: {
      ws_edit: 12_000,
      tool_map: 2_000,
      ws_read: 8_000,
    },
  })
  const reordered = compiler.compile({
    ...baseInput,
    availableToolNames: ['ws_read', 'ws_edit', 'tool_map'],
    toolSchemaChars: {
      ws_read: 8_000,
      ws_edit: 12_000,
      tool_map: 2_000,
    },
  })
  const changedSystem = compiler.compile({
    ...baseInput,
    systemPrompt: 'changed system',
    availableToolNames: ['ws_read', 'ws_edit', 'tool_map'],
    toolSchemaChars: {
      ws_read: 8_000,
      ws_edit: 12_000,
      tool_map: 2_000,
    },
  })

  assert.equal(first.requestFingerprint.systemHash, reordered.requestFingerprint.systemHash)
  assert.equal(first.requestFingerprint.toolSurfaceHash, reordered.requestFingerprint.toolSurfaceHash)
  assert.equal(first.requestFingerprint.prefixHash, reordered.requestFingerprint.prefixHash)
  assert.equal(first.requestFingerprint.toolSchemaCharsTotal, 22_000)
  assert.notEqual(first.requestFingerprint.systemHash, changedSystem.requestFingerprint.systemHash)
  assert.notEqual(first.requestFingerprint.prefixHash, changedSystem.requestFingerprint.prefixHash)
})

test('ProviderRequestCompiler only parses serialized context-ref candidates', () => {
  assert.equal(isSerializedContextRefCandidateText('[ContextOS retained context]\nnot json'), false)
  assert.equal(isSerializedContextRefCandidateText('[Depth limit reached]'), false)
  assert.equal(isSerializedContextRefCandidateText('[{"kind":"ordinary"}]'), false)
  assert.equal(
    isSerializedContextRefCandidateText('{"__contextRef":"tool-payload-ref","payloadRef":"ctx-payload:1"}'),
    true
  )
  assert.equal(
    isSerializedContextRefCandidateText('[{"__contextRef":"tool-payload-ref","payloadRef":"ctx-payload:1"}]'),
    true
  )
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
  assert.match(result.historyRewriteFingerprint ?? '', /^log-rewrite:/u)
})

test('ProviderRequestCompiler keeps payload refs distinct for repeated provider-local tool ids', async () => {
  const compiler = new ProviderRequestCompiler()
  const store = new InMemoryContextPayloadStore()
  const messages: ModelMessage[] = [
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'tool_0',
          toolName: 'tool_find',
          input: { query: 'first' },
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'tool_0',
          toolName: 'tool_find',
          output: { type: 'text', value: '{"pages":["first"]}' },
        },
      ],
    },
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'tool_0',
          toolName: 'tool_find',
          input: { query: 'second' },
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'tool_0',
          toolName: 'tool_find',
          output: { type: 'text', value: '{"pages":["second"]}' },
        },
      ],
    },
  ]
  const refs = await buildToolPayloadRefsForProviderMessages({
    sessionId: 'session-repeated-tool-id',
    messages,
    store,
  })
  assert.equal(refs.tool_0, undefined)

  const result = compiler.compile({
    model: 'unknown-model',
    systemPrompt: 'system',
    messages,
    toolPayloadRefsByToolCallId: refs,
    toolPayloadReferenceBudgetChars: 0,
    contextWindow: 100_000,
  })

  const firstToolMessage = result.messages[1]
  const secondToolMessage = result.messages[3]
  assert.equal(firstToolMessage.role, 'tool')
  assert.equal(secondToolMessage.role, 'tool')
  assert.ok(Array.isArray(firstToolMessage.content))
  assert.ok(Array.isArray(secondToolMessage.content))

  const firstReference = JSON.parse((firstToolMessage.content[0] as any).output.value)
  const secondReference = JSON.parse((secondToolMessage.content[0] as any).output.value)
  const recordsByRef = new Map(
    (await store.listForSession('session-repeated-tool-id')).map((record) => [
      record.payloadRef,
      record,
    ])
  )

  assert.notEqual(firstReference.payloadRef, secondReference.payloadRef)
  assert.equal(recordsByRef.get(firstReference.payloadRef)?.serializedResult, '{"pages":["first"]}')
  assert.equal(
    recordsByRef.get(secondReference.payloadRef)?.serializedResult,
    '{"pages":["second"]}'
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
