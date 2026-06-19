/**
 * @test-meta
 * title: 上下文内存兜底与校准
 * summary: 主进程 · 智能体：验证上下文超限分类、应急压缩兜底与 MMU 用量校准。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import {
  AgentHistoryHelper,
  AgentLoopHistoryManager,
  contextDegradeStaircaseLength,
  ContextUsageCalibrator,
  HardCompactionTargetPercent,
  isContextOverflowError,
  MaxCalibrationFactor,
  resolveContextDegradeAction,
  SoftCompactionTargetPercent,
} from '@velaros/agent-runtime'

function createLargeUserTurn(turnId: string, size: number): ModelMessage[] {
  return [{ role: 'user', content: `${turnId} ${'x'.repeat(size)}` }]
}

function extractText(message: ModelMessage): string {
  return typeof message.content === 'string' ? message.content : ''
}

test('isContextOverflowError recognizes context-length failures and ignores transient errors', () => {
  assert.equal(
    isContextOverflowError(new Error('This model maximum context length is 128000 tokens')),
    true
  )
  assert.equal(isContextOverflowError({ code: 'context_length_exceeded' }), true)
  assert.equal(isContextOverflowError('prompt is too long'), true)
  assert.equal(isContextOverflowError(new Error('socket hang up')), false)
  assert.equal(isContextOverflowError(new Error('429 too many requests')), false)
  assert.equal(isContextOverflowError(null), false)
})

test('emergencyCompact frees space by forcing compaction regardless of watermark', () => {
  const helper = new AgentHistoryHelper()
  let compactionEvents = 0
  const manager = new AgentLoopHistoryManager(
    helper,
    {
      emitContextCompaction: () => {
        compactionEvents += 1
      },
    },
    { listAvailable: () => [] },
    { info: () => {}, warn: () => {} }
  )

  const history: ModelMessage[] = [
    ...createLargeUserTurn('turn-1', 100_000),
    ...createLargeUserTurn('turn-2', 100_000),
    ...createLargeUserTurn('turn-3', 100_000),
    ...createLargeUserTurn('turn-4', 100_000),
    ...createLargeUserTurn('turn-5', 100_000),
  ]

  const result = manager.emergencyCompact({
    mode: 'solo',
    model: 'unknown-model',
    systemPrompt: 'system',
    history,
    turn: 1,
    events: {},
    contextUsageOptions: {},
  })

  assert.equal(result.recovered, true)
  assert.ok(result.removedMessages > 0)
  assert.ok(result.estimatedTokensAfter < result.estimatedTokensBefore)
  // 历史被原地压缩：摘要 + 最近若干轮。
  assert.ok(history.length < 5)
  assert.equal(history[0]?.role, 'assistant')
  assert.equal(compactionEvents, 1)
})

test('emergencyCompact reports no recovery when history cannot be compacted further', () => {
  const helper = new AgentHistoryHelper()
  const manager = new AgentLoopHistoryManager(
    helper,
    { emitContextCompaction: () => {} },
    { listAvailable: () => [] },
    { info: () => {}, warn: () => {} }
  )

  // 仅一轮且体量过小，折叠后无法产生可观测进展。
  const history: ModelMessage[] = [...createLargeUserTurn('only', 50)]
  const result = manager.emergencyCompact({
    mode: 'solo',
    model: 'unknown-model',
    systemPrompt: 'system',
    history,
    turn: 1,
    events: {},
    contextUsageOptions: {},
  })

  assert.equal(result.recovered, false)
  assert.equal(history.length, 1)
})

test('emergencyCompact folds a single oversized conversation when overflow recovery is required', () => {
  const helper = new AgentHistoryHelper()
  const manager = new AgentLoopHistoryManager(
    helper,
    { emitContextCompaction: () => {} },
    { listAvailable: () => [] },
    { info: () => {}, warn: () => {} }
  )

  const history: ModelMessage[] = [
    ...createLargeUserTurn('only', 250_000),
    { role: 'assistant', content: `only-response ${'a'.repeat(250_000)}` },
  ]

  const result = manager.emergencyCompact({
    mode: 'solo',
    model: 'unknown-model',
    systemPrompt: 'system',
    history,
    turn: 1,
    events: {},
    contextUsageOptions: { contextWindow: 50_000 },
  })

  assert.equal(result.recovered, true)
  assert.ok(result.estimatedTokensAfter < result.estimatedTokensBefore)
  assert.equal(history.length, 1)
  assert.equal(history[0]?.role, 'assistant')
})

test('resolveContextDegradeAction prioritizes semantic compaction before destructive fallbacks', () => {
  // solo 链路：semantic-compact → compact-soft → compact-hard → narrow-tools → drop-history → surrender
  assert.deepEqual(resolveContextDegradeAction('solo', 0), {
    kind: 'semantic-compact',
    level: 1,
  })
  assert.deepEqual(resolveContextDegradeAction('solo', 1), {
    kind: 'compact-soft',
    level: 2,
    targetPercent: SoftCompactionTargetPercent,
  })
  assert.deepEqual(resolveContextDegradeAction('solo', 2), {
    kind: 'compact-hard',
    level: 3,
    targetPercent: HardCompactionTargetPercent,
  })
  assert.equal(resolveContextDegradeAction('solo', 3).kind, 'narrow-tools')
  assert.equal(resolveContextDegradeAction('solo', 4).kind, 'drop-history')
  assert.equal(resolveContextDegradeAction('solo', 5).kind, 'surrender')
  // 越界后恒为 surrender，保证调用方永远拿得到收口动作。
  assert.equal(resolveContextDegradeAction('solo', 99).kind, 'surrender')

  // query 链路无 narrow-tools。
  assert.equal(resolveContextDegradeAction('query', 0).kind, 'semantic-compact')
  assert.equal(resolveContextDegradeAction('query', 1).kind, 'compact-soft')
  assert.equal(resolveContextDegradeAction('query', 2).kind, 'compact-hard')
  assert.equal(resolveContextDegradeAction('query', 3).kind, 'drop-history')
  assert.equal(resolveContextDegradeAction('query', 4).kind, 'surrender')
  assert.ok(contextDegradeStaircaseLength('solo') > contextDegradeStaircaseLength('query'))
})

test('dropHistoryToFallback collapses history to the minimal working set', () => {
  const helper = new AgentHistoryHelper()
  const manager = new AgentLoopHistoryManager(
    helper,
    { emitContextCompaction: () => {} },
    { listAvailable: () => [] },
    { info: () => {}, warn: () => {} }
  )

  const history: ModelMessage[] = [
    ...createLargeUserTurn('turn-1', 100),
    { role: 'assistant', content: 'older answer' },
    ...createLargeUserTurn('turn-2', 100),
    { role: 'assistant', content: 'recent answer' },
  ]

  const result = manager.dropHistoryToFallback({ mode: 'solo', history, turn: 1 })
  assert.equal(result.dropped, true)
  assert.ok(result.removedMessages > 0)
  // 仅保留最近一条用户消息。
  assert.equal(history.length, 1)
  assert.equal(history[0]?.role, 'user')

  // 已是最小集时不再丢。
  const second = manager.dropHistoryToFallback({ mode: 'solo', history, turn: 2 })
  assert.equal(second.dropped, false)
})

test('semanticCompact replaces older history with the injected semantic summary', async () => {
  const helper = new AgentHistoryHelper()
  let compactionEvents = 0
  const manager = new AgentLoopHistoryManager(
    helper,
    {
      emitContextCompaction: () => {
        compactionEvents += 1
      },
    },
    { listAvailable: () => [] },
    { info: () => {}, warn: () => {} }
  )

  const history: ModelMessage[] = [
    ...createLargeUserTurn('turn-1', 60_000),
    { role: 'assistant', content: 'a'.repeat(60_000) },
    ...createLargeUserTurn('turn-2', 60_000),
    { role: 'assistant', content: 'b'.repeat(60_000) },
    ...createLargeUserTurn('turn-3', 200),
  ]

  let summarizeCalls = 0
  const result = await manager.semanticCompact({
    mode: 'solo',
    model: 'unknown-model',
    systemPrompt: 'system',
    history,
    turn: 1,
    events: {},
    contextUsageOptions: {},
    summarize: async (input) => {
      summarizeCalls += 1
      assert.ok(input.olderMessages.length > 0)
      assert.ok(input.targetChars > 0)
      return '目标：完成上下文压缩\n进展：已折叠较早历史'
    },
  })

  assert.equal(summarizeCalls, 1)
  assert.equal(result.compacted, true)
  assert.ok(result.estimatedTokensAfter < result.estimatedTokensBefore)
  assert.ok(result.removedMessages > 0)
  // 历史头部变为可被后续压缩识别的语义摘要消息（带压缩 marker 前缀）。
  assert.equal(history[0]?.role, 'assistant')
  const head = history[0]?.content
  assert.ok(typeof head === 'string' && head.startsWith('[自动压缩的早期上下文]'))
  assert.equal(compactionEvents, 1)
})

test('semanticCompact keeps existing compaction summaries as verbatim carryover', async () => {
  const helper = new AgentHistoryHelper()
  const manager = new AgentLoopHistoryManager(
    helper,
    { emitContextCompaction: () => {} },
    { listAvailable: () => [] },
    { info: () => {}, warn: () => {} }
  )

  const previousSummary = helper.wrapSemanticSummary(
    '目标：Keep the provider args boundary documented in packages/agent-runtime/src/tools/Executor.ts.\n' +
      '验证：Ran `bun run scripts:run typecheck:node` and it passed.'
  )
  const history: ModelMessage[] = [
    { role: 'assistant', content: previousSummary },
    ...createLargeUserTurn('older-1', 80_000),
    { role: 'assistant', content: 'older implementation notes '.repeat(3_000) },
    { role: 'user', content: 'recent request one' },
    { role: 'assistant', content: 'recent answer one' },
    { role: 'user', content: 'latest request should remain original' },
  ]

  const result = await manager.semanticCompact({
    mode: 'solo',
    model: 'unknown-model',
    systemPrompt: 'system',
    history,
    turn: 1,
    events: {},
    contextUsageOptions: {},
    summarize: async () => '目标：Fold only the newly older history.',
  })

  assert.equal(result.compacted, true)
  assert.equal(history[0]?.content, previousSummary)
  assert.match(
    history.slice(1).map((message) => extractText(message)).join('\n'),
    /Fold only the newly older history/
  )
})

test('semanticCompact preserves early user constraints outside the model summary body', async () => {
  const helper = new AgentHistoryHelper()
  const manager = new AgentLoopHistoryManager(
    helper,
    { emitContextCompaction: () => {} },
    { listAvailable: () => [] },
    { info: () => {}, warn: () => {} }
  )

  const durableConstraint = '不要删除未来接入功能，只删除历史包袱。'
  const history: ModelMessage[] = [
    { role: 'user', content: `长期约束：${durableConstraint}` },
    { role: 'assistant', content: 'older implementation notes '.repeat(5_000) },
    ...createLargeUserTurn('older-2', 40_000),
    { role: 'assistant', content: 'more older work '.repeat(3_000) },
    { role: 'user', content: 'recent request one' },
    { role: 'assistant', content: 'recent answer one' },
    { role: 'user', content: 'latest request should remain original' },
  ]

  const result = await manager.semanticCompact({
    mode: 'solo',
    model: 'unknown-model',
    systemPrompt: 'system',
    history,
    turn: 1,
    events: {},
    contextUsageOptions: {},
    summarize: async () => '目标：Fold old implementation details.',
  })

  const compactedText = history.map((message) => extractText(message)).join('\n')
  assert.equal(result.compacted, true)
  assert.match(compactedText, /用户约束：/)
  assert.match(compactedText, new RegExp(durableConstraint))
})

test('semanticCompact preserves short durable user constraints as verbatim user messages', async () => {
  const helper = new AgentHistoryHelper()
  const manager = new AgentLoopHistoryManager(
    helper,
    { emitContextCompaction: () => {} },
    { listAvailable: () => [] },
    { info: () => {}, warn: () => {} }
  )

  const durableConstraint = '长期约束：不要删除未来接入功能，只删除历史包袱。'
  const history: ModelMessage[] = [
    { role: 'user', content: durableConstraint },
    { role: 'assistant', content: 'older implementation notes '.repeat(5_000) },
    ...createLargeUserTurn('older-2', 40_000),
    { role: 'assistant', content: 'more older work '.repeat(3_000) },
    { role: 'user', content: 'recent request one' },
    { role: 'assistant', content: 'recent answer one' },
    { role: 'user', content: 'latest request should remain original' },
  ]

  const result = await manager.semanticCompact({
    mode: 'solo',
    model: 'unknown-model',
    systemPrompt: 'system',
    history,
    turn: 1,
    events: {},
    contextUsageOptions: {},
    summarize: async () => '目标：Fold old implementation details.',
  })

  assert.equal(result.compacted, true)
  assert.ok(
    history.some((message) => message.role === 'user' && message.content === durableConstraint)
  )
  assert.doesNotMatch(JSON.stringify(history), /x{500}/)
})

test('semanticCompact forwards external summary guidance to the semantic summarizer', async () => {
  const helper = new AgentHistoryHelper()
  const manager = new AgentLoopHistoryManager(
    helper,
    { emitContextCompaction: () => {} },
    { listAvailable: () => [] },
    { info: () => {}, warn: () => {} }
  )
  const summaryGuidance = ['Keep exact user decisions, file paths, and unresolved TODOs.']
  let capturedGuidance: readonly string[] | undefined
  const history: ModelMessage[] = [
    ...createLargeUserTurn('older-1', 80_000),
    { role: 'assistant', content: 'older implementation notes '.repeat(3_000) },
    { role: 'user', content: 'recent request one' },
    { role: 'assistant', content: 'recent answer one' },
    { role: 'user', content: 'latest request should remain original' },
  ]

  const result = await manager.semanticCompact({
    mode: 'solo',
    model: 'unknown-model',
    systemPrompt: 'system',
    history,
    turn: 1,
    events: {},
    contextUsageOptions: {},
    summaryGuidance,
    summarize: async (input) => {
      capturedGuidance = input.summaryGuidance
      return '目标：Fold old implementation details.'
    },
  })

  assert.equal(result.compacted, true)
  assert.deepEqual(capturedGuidance, summaryGuidance)
})

test('semanticCompact preserves the first older user goal outside the model summary body', async () => {
  const helper = new AgentHistoryHelper()
  const manager = new AgentLoopHistoryManager(
    helper,
    { emitContextCompaction: () => {} },
    { listAvailable: () => [] },
    { info: () => {}, warn: () => {} }
  )

  const originalGoal = '请完成 VelarOS workspace adapter 的事务化重构。'
  const history: ModelMessage[] = [
    { role: 'user', content: originalGoal },
    { role: 'assistant', content: 'older implementation notes '.repeat(5_000) },
    ...createLargeUserTurn('older-2', 40_000),
    { role: 'assistant', content: 'more older work '.repeat(3_000) },
    { role: 'user', content: 'recent request one' },
    { role: 'assistant', content: 'recent answer one' },
    { role: 'user', content: 'latest request should remain original' },
  ]

  const result = await manager.semanticCompact({
    mode: 'solo',
    model: 'unknown-model',
    systemPrompt: 'system',
    history,
    turn: 1,
    events: {},
    contextUsageOptions: {},
    summarize: async () => '目标：Fold old implementation details.',
  })

  const compactedText = history.map((message) => extractText(message)).join('\n')
  assert.equal(result.compacted, true)
  assert.match(compactedText, /目标：/)
  assert.match(compactedText, new RegExp(originalGoal))
})

test('semanticCompact is a no-op when the summarizer yields nothing', async () => {
  const helper = new AgentHistoryHelper()
  const manager = new AgentLoopHistoryManager(
    helper,
    { emitContextCompaction: () => {} },
    { listAvailable: () => [] },
    { info: () => {}, warn: () => {} }
  )

  const history: ModelMessage[] = [
    ...createLargeUserTurn('turn-1', 5_000),
    ...createLargeUserTurn('turn-2', 5_000),
    ...createLargeUserTurn('turn-3', 5_000),
  ]
  const lengthBefore = history.length

  const result = await manager.semanticCompact({
    mode: 'solo',
    model: 'unknown-model',
    systemPrompt: 'system',
    history,
    turn: 1,
    events: {},
    contextUsageOptions: {},
    summarize: async () => null,
  })

  assert.equal(result.compacted, false)
  assert.equal(history.length, lengthBefore)
})

test('semanticCompact rejects a lossy semantic summary that drops rule-summary anchors', async () => {
  const helper = new AgentHistoryHelper()
  let warnDetails: Record<string, unknown> | undefined
  const manager = new AgentLoopHistoryManager(
    helper,
    { emitContextCompaction: () => {} },
    { listAvailable: () => [] },
    {
      info: () => {},
      warn: (message, details) => {
        if (message === 'semantic compaction rejected lossy summary') {
          warnDetails = details
        }
      },
    }
  )

  const anchoredOlderContent =
    'Need to stabilize packages/agent-runtime/src/agent/history/compaction.ts and keep `bun run scripts:run typecheck:node` as the verification command. '
  const history: ModelMessage[] = [
    { role: 'user', content: `${anchoredOlderContent}${'anchor source '.repeat(5_000)}` },
    {
      role: 'assistant',
      content:
        'Progress: read packages/agent-runtime/src/agent/history/compaction.ts and planned validation before accepting semantic compaction. '.repeat(300),
    },
    { role: 'user', content: `continue implementation\n${'recent context '.repeat(1_000)}` },
    { role: 'assistant', content: 'Recent work is still active.' },
    { role: 'user', content: 'latest request should remain original' },
  ]
  const lengthBefore = history.length

  let summarizeCalls = 0
  const result = await manager.semanticCompact({
    mode: 'solo',
    model: 'unknown-model',
    systemPrompt: 'system',
    history,
    turn: 1,
    events: {},
    contextUsageOptions: {},
    summarize: async () => {
      summarizeCalls += 1
      return '目标：继续稳定上下文压缩\n进展：旧历史已摘要'
    },
  })

  assert.equal(summarizeCalls, 1)
  assert.equal(result.compacted, false)
  assert.equal(history.length, lengthBefore)
  assert.equal(history[0]?.role, 'user')
  assert.match(String(warnDetails?.missingAnchors ?? ''), /compaction\.ts/)
})

test('shouldAttemptSemanticCompaction cools down after a no-progress attempt', async () => {
  const helper = new AgentHistoryHelper()
  const manager = new AgentLoopHistoryManager(
    helper,
    { emitContextCompaction: () => {} },
    { listAvailable: () => [] },
    { info: () => {}, warn: () => {} }
  )

  // 水位不足直接 false。
  assert.equal(manager.shouldAttemptSemanticCompaction(50, 10), false)
  // 低于发送门槛时不额外花 summarizer 请求。
  assert.equal(manager.shouldAttemptSemanticCompaction(75, 10), false)
  // 达到发送门槛且未冷却 → true。
  assert.equal(manager.shouldAttemptSemanticCompaction(85, 10), true)

  const history: ModelMessage[] = [
    ...createLargeUserTurn('turn-1', 5_000),
    ...createLargeUserTurn('turn-2', 5_000),
    ...createLargeUserTurn('turn-3', 5_000),
  ]
  // 摘要器返回空 → 进入冷却(记录当时历史长度)。
  await manager.semanticCompact({
    mode: 'solo',
    model: 'unknown-model',
    systemPrompt: 'system',
    history,
    turn: 1,
    events: {},
    contextUsageOptions: {},
    summarize: async () => null,
  })

  // 历史未增长足够 → 仍冷却,跳过(避免每轮空烧)。
  assert.equal(manager.shouldAttemptSemanticCompaction(85, history.length), false)
  // 历史增长超过释放阈值 → 解冻。
  assert.equal(manager.shouldAttemptSemanticCompaction(85, history.length + 7), true)
})

test('ContextUsageCalibrator converges toward the observed residual', () => {
  const calibrator = new ContextUsageCalibrator()
  assert.equal(calibrator.getFactor('m'), 1)

  // 真实输入是估算的两倍：系数应朝 2 收敛（夹在上限以内）。
  for (let i = 0; i < 40; i += 1) {
    calibrator.record('m', 1_000, 2_000)
  }
  const factor = calibrator.getFactor('m')
  assert.ok(factor > 1.5, `expected factor > 1.5, got ${factor}`)
  assert.ok(factor <= MaxCalibrationFactor)

  // 非法样本被忽略。
  const before = calibrator.getFactor('m')
  calibrator.record('m', 0, 1_000)
  calibrator.record('m', 1_000, 0)
  assert.equal(calibrator.getFactor('m'), before)

  calibrator.reset()
  assert.equal(calibrator.getFactor('m'), 1)
})
