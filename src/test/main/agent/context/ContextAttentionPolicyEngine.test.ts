/**
 * @test-meta
 * title: Context attention policy engine
 * summary: 主进程 · Agent：验证上下文注意力策略使用 VelarOS 现有 block/action 合约，并支持 shadow mode。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import {
  ContextAttentionPolicyEngine,
  ContextAttentionRouter,
  type ContextMemoryBlock,
  ContextMemoryOS,
} from '@velaros/agent-runtime'

function createBlock(
  id: string,
  zone: ContextMemoryBlock['zone'],
  content: unknown,
  chars = 80
): ContextMemoryBlock {
  return {
    id,
    zone,
    priority: 1,
    chars,
    estimatedTokens: Math.max(1, Math.ceil(chars / 4)),
    reclaim: zone === 'tool-payloads' ? 'reference' : 'summarize',
    content,
  }
}

test('ContextAttentionPolicyEngine hard-retains latest user blocks and skips tool schemas', () => {
  const engine = new ContextAttentionPolicyEngine()
  const query = 'fix the failing context router test'
  const latestUser: ModelMessage = { role: 'user', content: query }

  const latestDecision = engine.decide({
    block: createBlock('message:2', 'recent-turns', latestUser),
    message: latestUser,
    messageIndex: 2,
    latestUserIndex: 2,
    query,
    messageCount: 3,
  })
  const schemaDecision = engine.decide({
    block: createBlock('tool-schema:tool_find', 'tool-schemas', { toolName: 'tool_find' }, 1_000),
    messageIndex: null,
    latestUserIndex: 2,
    query,
    messageCount: 3,
  })

  assert.equal(latestDecision.action, 'retain')
  assert.equal(latestDecision.ledgerAction, 'inline')
  assert.equal(latestDecision.score, 1)
  assert.equal(latestDecision.hardRetained, true)
  assert.equal(schemaDecision.action, 'skip')
  assert.equal(schemaDecision.ledgerAction, 'inline')
  assert.match(schemaDecision.reason, /tool schema exposure is out of scope/u)
})

test('ContextMemoryOS emits provenance lifecycle safety and diagnostics blocks', () => {
  const messages: ModelMessage[] = [
    { role: 'user', content: '请修复 ProviderRequestCompiler.test.ts' },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'call_error',
          toolName: 'tool_run_tests',
          output: {
            type: 'error-text',
            value: 'ProviderRequestCompiler.test.ts failed with exit code 1',
          },
        },
      ],
    },
  ]

  const classified = new ContextMemoryOS().classify({
    systemPrompt: 'system',
    messages,
    retrievalHandles: [
      {
        id: 'old-note',
        summary: 'old note',
        estimatedChars: 400,
        payloadRef: 'ctx:old-note',
        stale: true,
      },
    ],
  })
  const userBlock = classified.blocks.find((block) => block.id === 'message:0')
  const toolBlock = classified.blocks.find((block) => block.id === 'message:1')
  const diagnosticBlock = classified.blocks.find((block) => block.id === 'diagnostic:message:1')
  const retrievalBlock = classified.blocks.find((block) => block.id === 'retrieval:old-note')

  assert.ok(userBlock)
  assert.equal(userBlock.provenance?.source, 'message')
  assert.equal(userBlock.provenance?.messageIndex, 0)
  assert.equal(userBlock.safety?.containsUserInstruction, true)
  assert.ok(userBlock.contentText?.includes('ProviderRequestCompiler.test.ts'))

  assert.ok(toolBlock)
  assert.equal(toolBlock.provenance?.toolCallId, 'call_error')
  assert.equal(toolBlock.provenance?.toolName, 'tool_run_tests')
  assert.equal(toolBlock.safety?.containsFailureCause, true)
  assert.equal(toolBlock.safety?.requiresExactQuote, true)

  assert.ok(diagnosticBlock)
  assert.equal(diagnosticBlock.zone, 'diagnostics')
  assert.equal(diagnosticBlock.safety?.containsFailureCause, true)
  assert.equal(diagnosticBlock.lifecycle?.recoverable, false)

  assert.ok(retrievalBlock)
  assert.equal(retrievalBlock.payloadRef, 'ctx:old-note')
  assert.equal(retrievalBlock.lifecycle?.recoverable, true)
  assert.equal(retrievalBlock.lifecycle?.stale, true)
})

test('ContextAttentionRouter shadow mode traces guarded decisions without rewriting messages', () => {
  const messages: ModelMessage[] = [
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'call_1',
          toolName: 'tool_find',
          input: { query: 'old evidence' },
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
          output: { type: 'text', value: 'old evidence\n'.repeat(240) },
        },
      ],
    },
    { role: 'assistant', content: 'I looked at old evidence.' },
    { role: 'user', content: 'continue with the current fix' },
  ]
  const classified = new ContextMemoryOS().classify({
    systemPrompt: 'system',
    messages,
  })
  assert.equal(classified.blocks.some((block) => block.id === 'diagnostic:message:0'), false)

  const route = new ContextAttentionRouter().route({
    messages,
    blocks: classified.blocks,
    mode: 'shadow',
  })

  assert.deepEqual(route.messages, messages)
  assert.equal(route.ledgerActionsByBlockId.size, 0)
  assert.ok(
    route.trace.some(
      (entry) =>
        entry.stage === 'context-attention' &&
        entry.target === 'message:1' &&
        entry.action === 'handle' &&
        entry.reason.includes('old tool payload')
    )
  )
})

test('ContextAttentionPolicyEngine protects explicit evidence and tool failure payloads', () => {
  const engine = new ContextAttentionPolicyEngine()
  const latestUserIndex = 5
  const query = '继续修复 ProviderRequestCompiler shadow trace 问题，重点看 ContextAttentionPolicyEngine.test.ts'
  const mentionedMessage: ModelMessage = {
    role: 'assistant',
    content: 'ContextAttentionPolicyEngine.test.ts contains the regression contract.\n'.repeat(80),
  }
  const failureMessage: ModelMessage = {
    role: 'tool',
    content: [
      {
        type: 'tool-result',
        toolCallId: 'call_failure',
        toolName: 'tool_run_tests',
        output: {
          type: 'error-text',
          value: 'ProviderRequestCompiler shadow trace failed with exit code 1\n'.repeat(90),
        },
      },
    ],
  }

  const mentionedDecision = engine.decide({
    block: createBlock('message:1', 'recent-turns', mentionedMessage, 4_800),
    message: mentionedMessage,
    messageIndex: 1,
    latestUserIndex,
    query,
    messageCount: 6,
  })
  const failureDecision = engine.decide({
    block: createBlock('message:2', 'tool-payloads', failureMessage, 5_200),
    message: failureMessage,
    messageIndex: 2,
    latestUserIndex,
    query,
    messageCount: 6,
  })

  assert.equal(mentionedDecision.action, 'inline')
  assert.equal(mentionedDecision.ledgerAction, 'inline')
  assert.equal(mentionedDecision.features.explicitlyMentioned, true)
  assert.ok(mentionedDecision.reason.includes('explicitly mentioned'))
  assert.equal(failureDecision.action, 'inline')
  assert.equal(failureDecision.ledgerAction, 'inline')
  assert.equal(failureDecision.features.toolFailureReason, true)
  assert.ok(failureDecision.reason.includes('failure evidence'))
})

test('ContextAttentionPolicyEngine drops stale low-value non-message blocks with explainable score breakdown', () => {
  const engine = new ContextAttentionPolicyEngine()
  const decision = engine.decide({
    block: {
      ...createBlock('diagnostic:old-noise', 'diagnostics', 'old background telemetry'.repeat(120), 3_200),
      stale: true,
      reclaim: 'evict',
    },
    messageIndex: null,
    latestUserIndex: 4,
    query: 'fix current provider compiler context trace',
    messageCount: 5,
  })

  assert.equal(decision.action, 'drop')
  assert.equal(decision.ledgerAction, 'drop')
  assert.ok(decision.reason.includes('stale'))
  assert.ok(decision.score < 0.35)
  assert.ok(decision.breakdown.contributions.stalenessScore < 0)
  assert.ok(decision.breakdown.selectedReasons.includes('stale or expired'))
  assert.ok(decision.breakdown.downgradedReasons.includes('weak relevance'))
})

test('ContextAttentionRouter trace exposes feature weights and decision reasons', () => {
  const messages: ModelMessage[] = [
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'call_1',
          toolName: 'tool_find',
          input: { query: 'old unrelated payload' },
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
          output: { type: 'text', value: 'archived unrelated payload\n'.repeat(260) },
        },
      ],
    },
    { role: 'assistant', content: 'I inspected the archived unrelated payload.' },
    { role: 'user', content: '修复当前 ProviderRequestCompiler trace 展示' },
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
  const entry = route.trace.find((trace) => trace.target === 'message:1')

  assert.ok(entry)
  assert.equal(entry.action, 'handle')
  assert.ok(entry.metadata)
  assert.ok(isPlainObject(entry.metadata.routingScores))
  assert.equal(typeof entry.metadata.routingScores.needScore, 'number')
  assert.equal(typeof entry.metadata.routingScores.evidenceScore, 'number')
  assert.equal(typeof entry.metadata.routingScores.demotionSafetyScore, 'number')
  assert.equal(typeof entry.metadata.routingScores.exactnessRiskScore, 'number')
  assert.equal(typeof entry.metadata.routingScores.stalenessScore, 'number')
  assert.equal(typeof entry.metadata.routingScores.redundancyScore, 'number')
  assert.equal(typeof entry.metadata.routingScores.tokenPressureScore, 'number')
  assert.ok(isPlainObject(entry.metadata.scoreBreakdown))
  assert.ok(isPlainObject(entry.metadata.scoreBreakdown.weights))
  assert.ok(isPlainObject(entry.metadata.scoreBreakdown.contributions))
  assert.ok(Array.isArray(entry.metadata.scoreBreakdown.selectedReasons))
  assert.ok(Array.isArray(entry.metadata.scoreBreakdown.downgradedReasons))
  assert.ok(entry.metadata.scoreBreakdown.downgradedReasons.includes('recoverable payload'))
})

test('ContextAttentionRouter active mode runs optimizer and route validator before rewriting messages', () => {
  const longPayload = 'archived unrelated payload\n'.repeat(260)
  const messages: ModelMessage[] = [
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'call_active',
          toolName: 'tool_find',
          input: { query: 'old unrelated payload' },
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
    { role: 'assistant', content: 'I inspected the archived unrelated payload.' },
    { role: 'user', content: '继续修复当前 provider compiler trace 展示' },
  ]
  const classified = new ContextMemoryOS().classify({
    systemPrompt: 'system',
    messages,
  })

  const route = new ContextAttentionRouter().route({
    messages,
    blocks: classified.blocks,
    mode: 'active' as any,
    budgetTokens: 64,
  } as any)
  const toolMessage = route.messages[1]

  assert.equal(toolMessage.role, 'tool')
  assert.ok(Array.isArray(toolMessage.content))
  const toolResult = toolMessage.content[0] as any
  assert.equal(JSON.parse(toolResult.output.value).__contextRef, 'attention-context-handle')
  assert.ok(route.ledgerActionsByBlockId.get('message:1'))

  const trace = route.trace.find((entry) => entry.target === 'message:1')
  const routeOptimization = trace?.metadata?.routeOptimization as any
  const routeValidation = trace?.metadata?.routeValidation as any
  assert.ok(trace)
  assert.equal(routeOptimization?.mode, 'active')
  assert.equal(routeValidation?.passed, true)
})

test('ContextAttentionRouter validator treats retained latest failure requests as inline resident', () => {
  const messages: ModelMessage[] = [
    { role: 'user', content: 'fix the failed ProviderRequestCompiler error trace' },
  ]
  const classified = new ContextMemoryOS().classify({
    systemPrompt: 'system',
    messages,
  })

  const route = new ContextAttentionRouter().route({
    messages,
    blocks: classified.blocks,
    mode: 'active' as any,
    budgetTokens: 16,
  } as any)
  const latestUserTrace = route.trace.find((entry) => entry.target === 'message:0')

  assert.ok(latestUserTrace)
  assert.equal(latestUserTrace.action, 'retain')
  assert.equal((latestUserTrace.metadata?.features as any)?.toolFailureReason, true)
  assert.equal(route.ledgerActionsByBlockId.get('message:0')?.action, 'inline')
})

test('ContextAttentionRouter active mode preserves stateful tool results under budget pressure', () => {
  const messages: ModelMessage[] = [
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'call_workspace',
          toolName: 'workspace_roots',
          input: {},
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'call_workspace',
          toolName: 'workspace_roots',
          output: { type: 'text', value: 'workspace root snapshot\n'.repeat(260) },
        },
      ],
    },
    { role: 'assistant', content: 'I inspected the workspace roots.' },
    { role: 'user', content: '继续修复当前 provider compiler trace 展示' },
  ]
  const classified = new ContextMemoryOS().classify({
    systemPrompt: 'system',
    messages,
  })

  const route = new ContextAttentionRouter().route({
    messages,
    blocks: classified.blocks,
    mode: 'active' as any,
    budgetTokens: 32,
  } as any)
  const statefulTrace = route.trace.find((entry) => entry.target === 'message:1')

  assert.ok(statefulTrace)
  assert.equal(statefulTrace.action, 'inline')
  assert.equal(route.ledgerActionsByBlockId.get('message:1')?.action, 'inline')
  assert.equal((statefulTrace.metadata?.features as any)?.statefulToolResult, true)
  assert.ok(
    !(statefulTrace.metadata?.actionCandidates as any[]).some(
      (candidate) => candidate.action === 'handle'
    )
  )
})

test('ContextAttentionRouter active mode budget optimizer demotes recoverable retrieval blocks', () => {
  const messages: ModelMessage[] = [{ role: 'user', content: '继续修复当前 provider compiler trace 展示' }]
  const route = new ContextAttentionRouter().route({
    messages,
    blocks: [
      createBlock('message:0', 'recent-turns', messages[0], 80),
      createBlock('retrieval:old-design-note', 'retrieval-index', 'old unrelated design note\n'.repeat(300), 7_200),
    ],
    mode: 'active' as any,
    budgetTokens: 64,
  } as any)
  const retrievalTrace = route.trace.find((entry) => entry.target === 'retrieval:old-design-note')
  const routeOptimization = retrievalTrace?.metadata?.routeOptimization as any

  assert.ok(retrievalTrace)
  assert.equal(retrievalTrace.action, 'drop')
  assert.equal(route.ledgerActionsByBlockId.get('retrieval:old-design-note')?.action, 'drop')
  assert.equal(routeOptimization?.strategy, 'active-budget-greedy')
  assert.ok(routeOptimization?.selectedDowngrades >= 1)
  assert.ok(Array.isArray(retrievalTrace.metadata?.actionCandidates))
  assert.ok(
    (retrievalTrace.metadata?.actionCandidates as any[]).some(
      (candidate) =>
        candidate.action === 'drop' &&
        typeof candidate.expectedValue === 'number' &&
        typeof candidate.estimatedTokens === 'number' &&
        typeof candidate.risk === 'number'
    )
  )
})

test('ContextAttentionRouter active mode preserves safety-marked failure blocks under budget pressure', () => {
  const messages: ModelMessage[] = [{ role: 'user', content: '继续修复当前 provider compiler trace 展示' }]
  const failureBlock: ContextMemoryBlock = {
    ...createBlock(
      'retrieval:failure-note',
      'retrieval-index',
      'ProviderRequestCompiler failed with exit code 1\n'.repeat(200),
      8_000
    ),
    payloadRef: 'ctx:failure-note',
    lifecycle: {
      pinned: false,
      activeTask: false,
      consumed: false,
      verified: false,
      stale: false,
      expired: false,
      recoverable: true,
    },
    safety: {
      containsUserInstruction: false,
      containsPermissionDecision: false,
      containsFailureCause: true,
      containsUntrustedContent: false,
      requiresExactQuote: true,
      statefulToolResult: false,
      containsSecret: false,
    },
  }

  const route = new ContextAttentionRouter().route({
    messages,
    blocks: [createBlock('message:0', 'recent-turns', messages[0], 80), failureBlock],
    mode: 'active' as any,
    budgetTokens: 64,
  } as any)
  const failureTrace = route.trace.find((entry) => entry.target === 'retrieval:failure-note')

  assert.ok(failureTrace)
  assert.equal(failureTrace.action, 'inline')
  assert.equal(route.ledgerActionsByBlockId.get('retrieval:failure-note')?.action, 'inline')
  assert.equal((failureTrace.metadata?.features as any)?.toolFailureReason, true)
})
