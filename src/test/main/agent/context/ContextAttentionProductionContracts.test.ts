/**
 * @test-meta
 * title: Context attention production contracts
 * summary: 主进程 · Agent：验证上下文注意力路由生产级保护、replay、evidence graph 与 outcome 记录契约。
 * area: main
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import {
  ContextAttentionOutcomeRecorder,
  ContextAttentionRouter,
  ContextAttentionRouteValidator,
  ContextCodeEditRecallGuard,
  ContextEvidenceGraphBuilder,
  ContextMemoryOS,
  isPrunedCodeRecallCandidateText,
  JsonlContextAttentionReplayRecorder,
  ProviderRequestCompiler,
} from '@velaros/agent-runtime'
import { AppError } from '@velaros/core/error'
import { type ChatRuntimeEvent,ChatRuntimeEvents } from '@velaros/core/types'

function oldToolPayloadMessages(payload: string): ModelMessage[] {
  return [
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
          output: { type: 'text', value: payload },
        },
      ],
    },
    { role: 'assistant', content: 'I inspected the old config file.' },
    { role: 'user', content: 'continue with the current provider request fix' },
  ]
}

test('ContextMemoryOS emits active-task and pinned user-constraint blocks as hard-retained evidence', () => {
  const classified = new ContextMemoryOS().classify({
    systemPrompt: 'system',
    messages: [{ role: 'user', content: '继续处理当前任务' }],
    activeTask: {
      id: 'task-1',
      title: 'Context attention production hardening',
      summary: 'Implement P0/P1 context routing contracts.',
      latestFailure: 'ProviderRequestCompiler recall invariant was missing.',
    },
    pinnedEvidence: [
      {
        id: 'constraint-1',
        kind: 'user-constraint',
        content: '用户明确要求：后面统一手动观测，不要在本轮做端到端 UI 手测。',
        source: 'latest-user-instruction',
      },
    ],
  })

  const activeTask = classified.blocks.find((block) => block.id === 'active-task:task-1')
  const constraint = classified.blocks.find((block) => block.id === 'pinned-evidence:constraint-1')

  assert.ok(activeTask)
  assert.equal(activeTask.zone, 'active-task')
  assert.equal(activeTask.lifecycle?.activeTask, true)
  assert.equal(activeTask.lifecycle?.pinned, true)
  assert.equal(activeTask.reclaim, 'keep')
  assert.ok(activeTask.contentText?.includes('ProviderRequestCompiler recall invariant'))

  assert.ok(constraint)
  assert.equal(constraint.zone, 'pinned-evidence')
  assert.equal(constraint.lifecycle?.pinned, true)
  assert.equal(constraint.safety?.containsUserInstruction, true)
  assert.equal(constraint.provenance?.source, 'user-constraint')
})

test('ProviderRequestCompiler makes active-task and pinned evidence provider-visible', () => {
  const compiler = new ProviderRequestCompiler()
  const result = compiler.compile({
    model: 'unknown-model',
    systemPrompt: 'system',
    messages: [{ role: 'user', content: 'continue implementation' }],
    activeTask: {
      id: 'task-1',
      title: 'Context attention hardening',
      summary: 'Fix provider-visible retained context.',
    },
    pinnedEvidence: [
      {
        id: 'constraint-1',
        kind: 'user-constraint',
        content: 'Never drop latest user instructions.',
      },
    ],
    contextWindow: 100_000,
  })

  const prelude = result.messages[0]
  assert.equal(prelude?.role, 'user')
  assert.match(String(prelude?.content), /ContextOS retained context/u)
  assert.match(String(prelude?.content), /Context attention hardening/u)
  assert.match(String(prelude?.content), /Never drop latest user instructions/u)
})

test('ProviderRequestCompiler requires recall_context whenever routed provider messages expose context handles', () => {
  const compiler = new ProviderRequestCompiler()

  assert.throws(
    () =>
      compiler.compile({
        model: 'unknown-model',
        systemPrompt: 'system',
        contextAttentionRouterMode: 'active',
        availableToolNames: ['read_file'],
        messages: oldToolPayloadMessages('old payload\n'.repeat(260)),
        contextWindow: 100_000,
      }),
    (error: unknown) =>
      error instanceof AppError &&
      error.code === 'VALIDATION' &&
      error.message.includes('recall_context')
  )
})

test('ProviderRequestCompiler writes route-only context attention replay JSONL records', () => {
  const compiler = new ProviderRequestCompiler()
  const replayPath = join(mkdtempSync(join(tmpdir(), 'velaros-context-replay-')), 'routes.jsonl')
  const recorder = new JsonlContextAttentionReplayRecorder(replayPath)

  const result = compiler.compile({
    model: 'unknown-model',
    systemPrompt: 'system',
    contextAttentionRouterMode: 'shadow',
    contextAttentionReplayRecorder: recorder,
    availableToolNames: ['read_file', 'recall_context'],
    messages: oldToolPayloadMessages('old payload\n'.repeat(260)),
    contextWindow: 100_000,
  })

  const lines = readFileSync(replayPath, 'utf8').trim().split('\n')
  const record = JSON.parse(lines[0] ?? '{}')

  assert.equal(lines.length, 1)
  assert.equal(record.schemaVersion, 1)
  assert.equal(record.mode, 'shadow')
  assert.equal(record.requestFingerprint?.id, result.requestFingerprint.id)
  assert.ok(record.decisions.some((decision: any) => decision.blockId === 'message:1'))
  assert.ok(record.decisions.every((decision: any) => !('content' in decision)))
})

test('ProviderRequestCompiler exposes route-only replay record on compiled request', () => {
  const compiler = new ProviderRequestCompiler()

  const result = compiler.compile({
    model: 'unknown-model',
    systemPrompt: 'system',
    contextAttentionRouterMode: 'shadow',
    availableToolNames: ['read_file', 'recall_context'],
    messages: oldToolPayloadMessages('old payload\n'.repeat(260)),
    contextWindow: 100_000,
  })

  assert.ok(result.attentionReplayRecord)
  assert.equal(result.attentionReplayRecord.mode, 'shadow')
  assert.ok(
    result.attentionReplayRecord.decisions.some((decision) => decision.blockId === 'message:1')
  )
  assert.equal(
    JSON.stringify(result.attentionReplayRecord).includes('old payload'),
    false
  )
})

test('ContextAttentionRouteValidator reports fatal violations and router falls back to original messages', () => {
  const validator = new ContextAttentionRouteValidator()
  const validation = validator.validate({
    decisions: [
      {
        blockId: 'message:0',
        zone: 'recent-turns',
        chars: 100,
        action: 'drop',
        ledgerAction: 'drop',
        reason: 'invalid test route',
        score: 1,
        features: {
          recency: 1,
          semanticSimilarity: 1,
          lexicalSimilarity: 1,
          pathSimilarity: 0,
          symbolSimilarity: 0,
          bm25Similarity: 0,
          embeddingSimilarity: null,
          explicitlyMentioned: true,
          currentTaskEvidence: true,
          toolFailureReason: false,
          statefulToolResult: false,
          recoverable: false,
          expired: false,
          zonePriority: 0.85,
          tokenCost: 0,
        },
        routingScores: {
          needScore: 1,
          evidenceScore: 1,
          demotionSafetyScore: 0,
          exactnessRiskScore: 1,
          stalenessScore: 0,
          redundancyScore: 0,
          tokenPressureScore: 0,
        },
        breakdown: {
          base: 0,
          weights: {},
          contributions: {},
          selectedReasons: [],
          downgradedReasons: [],
          thresholds: { handleBelow: 0.72, summarizeBelow: 0.5, dropBelow: 0.35 },
        },
        hardRetained: true,
        messageIndex: 0,
      },
    ],
  })

  assert.equal(validation.passed, false)
  assert.ok(validation.fatalViolations.some((violation) => violation.code === 'hard-retained-demoted'))
  assert.equal(validation.fallbackRequired, true)

  const messages = oldToolPayloadMessages('old payload\n'.repeat(260))
  const classified = new ContextMemoryOS().classify({ systemPrompt: 'system', messages })
  const router = new ContextAttentionRouter()
  ;(router as any).routeValidator = {
    validate: () => ({
      passed: false,
      checked: ['injected-failure'],
      fatalViolations: [
        {
          severity: 'fatal',
          code: 'injected-failure',
          blockId: 'message:1',
          message: 'forced test violation',
        },
      ],
      warningViolations: [],
      violations: [],
      fallbackRequired: true,
      fallbackApplied: false,
    }),
  }

  const route = router.route({
    messages,
    blocks: classified.blocks,
    mode: 'active',
    budgetTokens: 64,
  })

  assert.deepEqual(route.messages, messages)
  assert.equal(route.ledgerActionsByBlockId.size, 0)
  assert.equal((route.trace[0]?.metadata?.routeValidation as any)?.fallbackApplied, true)
})

test('ContextAttentionRouter falls back to original messages when routing throws unexpectedly', () => {
  const messages = oldToolPayloadMessages('old payload\n'.repeat(260))
  const classified = new ContextMemoryOS().classify({ systemPrompt: 'system', messages })
  const router = new ContextAttentionRouter()
  ;(router as any).policyEngine = {
    decide: () => {
      throw new Error('forced router failure')
    },
  }

  const route = router.route({
    messages,
    blocks: classified.blocks,
    mode: 'active',
    budgetTokens: 64,
  })

  assert.deepEqual(route.messages, messages)
  assert.equal(route.ledgerActionsByBlockId.size, 0)
  assert.equal((route.trace[0]?.metadata?.routeValidation as any)?.fallbackApplied, true)
  assert.equal((route.trace[0]?.metadata?.routeValidation as any)?.fatalViolations[0]?.code, 'router-exception')
})

test('Context usage runtime event carries route-only replay record for debug persistence', () => {
  const compiler = new ProviderRequestCompiler()
  const events: ChatRuntimeEvent[] = []
  const result = compiler.compile({
    model: 'unknown-model',
    systemPrompt: 'system',
    contextAttentionRouterMode: 'shadow',
    availableToolNames: ['read_file', 'recall_context'],
    messages: oldToolPayloadMessages('old payload\n'.repeat(260)),
    contextWindow: 100_000,
  })

  events.push(
    ChatRuntimeEvents.contextUsageEstimate({
      ...result.estimate,
      turn: 1,
      model: 'unknown-model',
      source: 'provider-request-compiler',
      pressureKind: result.decision.pressureKind,
      ledger: result.ledger,
      requestFingerprint: result.requestFingerprint,
      attentionTrace: result.attentionTrace,
      attentionReplayRecord: result.attentionReplayRecord,
      timestamp: 1,
    })
  )

  const event = events[0] as Extract<ChatRuntimeEvent, { kind: 'context-usage-estimate' }>
  assert.equal((event as any).attentionReplayRecord?.mode, 'shadow')
})

test('EvidenceGraphBuilder marks pinned file evidence stale when workspace hashes move', () => {
  const classified = new ContextMemoryOS().classify({
    systemPrompt: 'system',
    messages: [{ role: 'user', content: 'fix current config parser' }],
    pinnedEvidence: [
      {
        id: 'config-read',
        content: 'src/config/ConfigNormalizer.ts old parser evidence',
        filePath: 'src/config/ConfigNormalizer.ts',
        contentHash: 'old-hash',
        source: 'read_file',
      },
    ],
    workspaceState: {
      revision: 'workspace-r2',
      files: [{ path: 'src/config/ConfigNormalizer.ts', hash: 'new-hash' }],
    },
  })
  const graph = new ContextEvidenceGraphBuilder().build({
    blocks: classified.blocks,
    workspaceState: {
      revision: 'workspace-r2',
      files: [{ path: 'src/config/ConfigNormalizer.ts', hash: 'new-hash' }],
    },
  })
  const evidence = graph.nodesByBlockId.get('pinned-evidence:config-read')

  assert.ok(evidence)
  assert.equal(evidence.stale, true)
  assert.ok(evidence.staleReasons.includes('file-hash-changed'))

  const route = new ContextAttentionRouter().route({
    messages: [{ role: 'user', content: 'fix current config parser' }],
    blocks: classified.blocks,
    mode: 'shadow',
    evidenceGraph: graph,
  })
  const trace = route.trace.find((entry) => entry.target === 'pinned-evidence:config-read')

  assert.equal((trace?.metadata?.features as any)?.expired, true)
  assert.equal((trace?.metadata?.evidence as any)?.stale, true)
})

test('ContextAttentionPolicyEngine exposes hybrid lexical path symbol and BM25 relevance signals', () => {
  const messages: ModelMessage[] = [
    { role: 'assistant', content: 'src/config/ConfigNormalizer.ts\nexport function parseConfig(raw: string) {}' },
    { role: 'user', content: 'fix parseConfig in src/config/ConfigNormalizer.ts' },
  ]
  const classified = new ContextMemoryOS().classify({ systemPrompt: 'system', messages })
  const route = new ContextAttentionRouter().route({
    messages,
    blocks: classified.blocks,
    mode: 'shadow',
  })
  const trace = route.trace.find((entry) => entry.target === 'message:0')
  const features = trace?.metadata?.features as any

  assert.ok(features.lexicalSimilarity > 0)
  assert.ok(features.pathSimilarity > 0)
  assert.ok(features.symbolSimilarity > 0)
  assert.ok(features.bm25Similarity > 0)
  assert.ok(features.semanticSimilarity >= features.lexicalSimilarity)
})

test('ContextAttentionRouter summarizes old turns with source-grounded facts and recall metadata', () => {
  const messages: ModelMessage[] = [
    {
      role: 'assistant',
      content: [
        'Line 1: The old design note describes unrelated onboarding.',
        'Line 2: It mentions archived settings only.',
        'Line 3: No current provider compiler work is described.',
        ...Array.from({ length: 220 }, (_, index) => `Line ${index + 4}: filler background.`),
      ].join('\n'),
    },
    { role: 'assistant', content: 'I saw the old note.' },
    { role: 'user', content: 'fix current websocket auth regression' },
  ]
  const classified = new ContextMemoryOS().classify({ systemPrompt: 'system', messages })
  const route = new ContextAttentionRouter().route({
    messages,
    blocks: classified.blocks,
    mode: 'active',
    budgetTokens: 64,
  })
  const summary = JSON.parse(route.messages[0]?.content as string)

  assert.equal(summary.__contextSummary, 'attention-grounded-summary')
  assert.equal(summary.blockId, 'message:0')
  assert.ok(Array.isArray(summary.facts))
  assert.ok(summary.facts[0].sourceLine >= 1)
  assert.equal(summary.recall.tool, 'recall_context')
})

test('ContextAttentionOutcomeRecorder aggregates recall and verification outcomes per block', () => {
  const recorder = new ContextAttentionOutcomeRecorder()

  recorder.record({
    routeId: 'route-1',
    blockId: 'message:1',
    action: 'handle',
    signal: 'recalled',
  })
  recorder.record({
    routeId: 'route-1',
    blockId: 'message:1',
    action: 'handle',
    signal: 'verification-pass',
  })

  const snapshot = recorder.snapshot()
  const outcome = snapshot.blocks.find((block) => block.blockId === 'message:1')

  assert.ok(outcome)
  assert.equal(outcome.recallCount, 1)
  assert.equal(outcome.verificationPasses, 1)
  assert.ok(outcome.retainedUtility > 0)
})

test('ContextCodeEditRecallGuard blocks edit tools until pruned code handles have been recalled', () => {
  const messages = oldToolPayloadMessages([
    'src/config/ConfigNormalizer.ts',
    'export function parseConfig(raw: string) {',
    '  return JSON.parse(raw)',
    '}',
    ...Array.from({ length: 160 }, (_, index) => `// filler ${index + 1}`),
  ].join('\n'))
  const classified = new ContextMemoryOS().classify({ systemPrompt: 'system', messages })
  const route = new ContextAttentionRouter().route({
    messages,
    blocks: classified.blocks,
    mode: 'active',
    budgetTokens: 64,
  })
  const guard = new ContextCodeEditRecallGuard()

  const denied = guard.evaluate({
    messages: route.messages,
    toolName: 'workspace_apply_edit',
    recalledRefs: [],
  })
  const allowed = guard.evaluate({
    messages: route.messages,
    toolName: 'workspace_apply_edit',
    recalledRefs: ['call_read_config'],
  })

  assert.equal(denied.allowed, false)
  assert.ok(denied.reason.includes('recall_context'))
  assert.equal(allowed.allowed, true)
})

test('ContextCodeEditRecallGuard only parses pruned-code recall handle candidates', () => {
  assert.equal(isPrunedCodeRecallCandidateText('[ContextOS retained context]\nnot json'), false)
  assert.equal(isPrunedCodeRecallCandidateText('[Depth limit reached]'), false)
  assert.equal(
    isPrunedCodeRecallCandidateText('{"__contextRef":"tool-payload-ref","payloadRef":"ctx-payload:1"}'),
    false
  )
  assert.equal(
    isPrunedCodeRecallCandidateText(
      '{"__contextRef":"attention-code-pruned-context-handle","recall":{"args":{"ref":"call_read_config"}}}'
    ),
    true
  )
})

test('folded tool payload keeps post-preamble top-level fields via structure-aware excerpt', () => {
  // 复刻事故形状:巨型 summary 在前,关键字段(durationMs/insightSetIds/rawTraceRelativePath)在后。
  // 旧盲砍前 360 字会把它们全砍掉;结构感知折叠必须保留。
  const traceResult = JSON.stringify({
    url: 'https://www.wikipedia.org/',
    keyMetrics: 'NAVIGATION_0: LCP 499 ms, CLS 0.00',
    summary: `URL: https://www.wikipedia.org/\n${'insight boilerplate '.repeat(200)}`,
    insightSetIds: ['NAVIGATION_0'],
    rawTraceRelativePath: 'artifacts/performance/trace-2026.json.gz',
    durationMs: 5703,
    frameLimitReached: false,
  })
  const messages: ModelMessage[] = [
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'call_trace',
          toolName: 'browser_performance',
          input: { action: 'start_trace' },
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'call_trace',
          toolName: 'browser_performance',
          output: { type: 'text', value: traceResult },
        },
      ],
    },
    { role: 'assistant', content: 'trace 已完成。' },
    // 末尾问句与 trace 内容无关,压低相关度分 → 触发折叠(相关时路由正确地保持内联)。
    { role: 'user', content: '换个话题,帮我看看登录页的按钮颜色' },
  ]

  const classified = new ContextMemoryOS().classify({ systemPrompt: 'system', messages })
  const route = new ContextAttentionRouter().route({
    messages,
    blocks: classified.blocks,
    mode: 'active',
    budgetTokens: 64,
  })

  const toolMessage = route.messages.find((message) => message.role === 'tool')
  const folded = JSON.stringify(toolMessage?.content)
  // 确认确实折叠成了 handle
  assert.match(folded, /attention-context-handle/)
  // 关键:summary 后面的顶层字段在折叠预览里依然可见(旧实现会全丢)
  assert.match(folded, /durationMs/)
  assert.match(folded, /5703/)
  assert.match(folded, /insightSetIds/)
  assert.match(folded, /NAVIGATION_0/)
  assert.match(folded, /rawTraceRelativePath/)
  // 大 summary 被截断标记
  assert.match(folded, /截断/)
})
