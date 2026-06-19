/**
 * @test-meta
 * title: 智能体历史辅助逻辑
 * summary: 主进程 · 智能体：验证智能体历史辅助逻辑的核心行为与回归场景。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import {
  AgentHistoryHelper,
  AgentLoopHistoryManager,
  buildInternalFollowUpContent,
  validateModelHistoryForProvider,
} from '@velaros/agent-runtime'
import { serializeToolResultForModel } from '@velaros/core/utils/toolResultSerialization'

const helper = new AgentHistoryHelper()
const model = 'unknown-model'
const systemPrompt = 'system'

function createLoopHistoryManager(): AgentLoopHistoryManager<any, any> {
  return new AgentLoopHistoryManager(
    new AgentHistoryHelper(),
    { emitContextCompaction: () => undefined },
    {
      listAvailable: () => [],
      estimateToolsSerializedChars: () => 0,
    },
    {
      info: () => undefined,
      warn: () => undefined,
    }
  )
}

function createContextUsageEstimate(percent: number) {
  return {
    estimatedTokens: percent * 1_000,
    estimatedChars: percent * 4_000,
    contextWindow: 100_000,
    usableContextWindow: 100_000,
    reservedOutputTokens: 0,
    tokenPercent: percent,
    payloadPercent: 0,
    percent,
  }
}

test('buildContextUsageOptions falls back when prepared tool schema chars are incomplete', () => {
  let estimateCalls = 0
  const manager = new AgentLoopHistoryManager(
    new AgentHistoryHelper(),
    { emitContextCompaction: () => undefined },
    {
      listAvailable: (_toolContext: unknown, allowedTools: string[]) =>
        allowedTools.map((name) => ({
          name,
          description: `${name} description`,
        })),
      estimateToolsSerializedChars: () => {
        estimateCalls += 1
        return 900
      },
    },
    {
      info: () => undefined,
      warn: () => undefined,
    }
  )

  const options = manager.buildContextUsageOptions(
    model,
    {
      codingSession: {
        getWorkspaceRevisionHints: () => ({}),
        getWorkspaceExternallyTouchedPaths: () => [],
      },
    },
    ['known_tool', 'missing_tool'],
    100_000,
    { known_tool: 100 }
  )

  assert.equal(estimateCalls, 1)
  assert.equal(options.extraEstimatedChars, 900)
})

function createLargeUserTurn(turnId: string, size: number): ModelMessage[] {
  return [
    {
      role: 'user',
      content: `${turnId} ${'x'.repeat(size)}`,
    },
  ]
}

function createVerboseTurn(turnId: string): ModelMessage[] {
  return [
    {
      role: 'user',
      content: `${turnId}-request ${'u'.repeat(650)}`,
    },
    {
      role: 'assistant',
      content: `${turnId}-response ${'a'.repeat(650)}`,
    },
  ]
}

function createAnnotatedTurn(
  turnId: string,
  userText: string,
  assistantText: string
): ModelMessage[] {
  return [
    {
      role: 'user',
      content: `${userText} ${turnId} ${'u'.repeat(80)}`,
    },
    {
      role: 'assistant',
      content: `${assistantText} ${'a'.repeat(80)}`,
    },
  ]
}

function createToolResultPair(toolCallId: string, payloadChars: number): ModelMessage[] {
  return [
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId,
          toolName: 'ws_read',
          input: { path: `src/${toolCallId}.ts` },
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId,
          toolName: 'ws_read',
          output: {
            type: 'text',
            value: serializeToolResultForModel({
              snapshot: { path: `src/${toolCallId}.ts`, revision: `rev-${toolCallId}` },
              content: 'x'.repeat(payloadChars),
            }),
          },
        },
      ],
    },
  ]
}

function extractText(message: ModelMessage): string {
  return typeof message.content === 'string' ? message.content : ''
}

function extractTurnId(message: ModelMessage): string {
  return extractText(message).split(' ')[0]
}

test('compactHistory aggressively compresses to the fixed recent conversation floor', () => {
  const history = [
    ...createLargeUserTurn('turn-1', 100_000),
    ...createLargeUserTurn('turn-2', 100_000),
    ...createLargeUserTurn('turn-3', 100_000),
    ...createLargeUserTurn('turn-4', 100_000),
    ...createLargeUserTurn('turn-5', 100_000),
  ]

  const compaction = helper.compactHistory(model, systemPrompt, history)

  assert.equal(compaction.compacted, true)
  assert.equal(compaction.passes, 1)
  assert.ok(compaction.keptRecentTurns >= 2)
  assert.ok(compaction.estimatedAfter.percent < 80)
  assert.ok(compaction.estimatedBefore.percent >= 90)
  assert.equal(compaction.targetPercent, compaction.estimatedAfter.percent)
  assert.equal(compaction.history[0]?.role, 'assistant')
  assert.deepEqual(
    compaction.history.slice(-2).map((message) => extractTurnId(message)),
    ['turn-4', 'turn-5']
  )
})

test('compactHistory compresses two oversized conversations when usage exceeds 80%', () => {
  const history: ModelMessage[] = [
    ...createLargeUserTurn('turn-1', 120_000),
    { role: 'assistant', content: `turn-1-response ${'a'.repeat(120_000)}` },
    ...createLargeUserTurn('turn-2', 120_000),
    { role: 'assistant', content: `turn-2-response ${'b'.repeat(120_000)}` },
  ]

  const compaction = helper.compactHistory(model, systemPrompt, history, { contextWindow: 50_000 })

  assert.equal(compaction.compacted, true)
  assert.equal(compaction.keptRecentTurns, 1)
  assert.ok(compaction.estimatedBefore.percent >= 80)
  assert.ok(compaction.estimatedAfter.percent < compaction.estimatedBefore.percent)
  assert.equal(compaction.history[0]?.role, 'assistant')
  assert.match(extractText(compaction.history[0] as ModelMessage), /更早的对话已被压缩/)
  assert.match(
    compaction.history.slice(1).map((message) => extractText(message)).join('\n'),
    /turn-2/
  )
  assert.doesNotMatch(
    compaction.history.slice(1).map((message) => extractText(message)).join('\n'),
    /turn-1-request/
  )
})

test('compactHistory folds a single oversized conversation into a summary when usage exceeds 80%', () => {
  const history: ModelMessage[] = [
    ...createLargeUserTurn('solo', 250_000),
    { role: 'assistant', content: `solo-response ${'a'.repeat(250_000)}` },
  ]

  const compaction = helper.compactHistory(model, systemPrompt, history, { contextWindow: 50_000 })

  assert.equal(compaction.compacted, true)
  assert.equal(compaction.keptRecentTurns, 0)
  assert.ok(compaction.estimatedBefore.percent >= 80)
  assert.ok(compaction.estimatedAfter.estimatedTokens < compaction.estimatedBefore.estimatedTokens)
  assert.equal(compaction.history.length, 1)
  assert.equal(compaction.history[0]?.role, 'assistant')
  assert.match(extractText(compaction.history[0] as ModelMessage), /更早的对话已被压缩/)
})

test('compactHistory preserves the first older user goal as a verbatim user message', () => {
  const originalGoal = '请完成 VelarOS workspace adapter 的事务化重构。'
  const history: ModelMessage[] = [
    { role: 'user', content: originalGoal },
    { role: 'assistant', content: 'older implementation notes '.repeat(4_000) },
    ...createLargeUserTurn('older-2', 60_000),
    { role: 'assistant', content: 'more older work '.repeat(3_000) },
    ...createLargeUserTurn('latest', 130_000),
  ]

  const compaction = helper.compactHistory(model, systemPrompt, history, {
    contextWindow: 50_000,
  }, {
    minRecentConversationsToKeep: 1,
  })

  assert.equal(compaction.compacted, true)
  assert.ok(
    compaction.history.some(
      (message) => message.role === 'user' && message.content === originalGoal
    )
  )
  assert.doesNotMatch(JSON.stringify(compaction.history), /older-2 x{500}/)
})

test('compactHistory prefers keeping two recent conversations when that already clears the threshold', () => {
  const history = [
    ...createLargeUserTurn('turn-1', 42_000),
    ...createLargeUserTurn('turn-2', 42_000),
    ...createLargeUserTurn('turn-3', 42_000),
    ...createLargeUserTurn('turn-4', 42_000),
    ...createLargeUserTurn('turn-5', 42_000),
  ]

  const compaction = helper.compactHistory(model, systemPrompt, history, { contextWindow: 39_000 })

  assert.equal(compaction.compacted, true)
  assert.equal(compaction.keptRecentTurns, 2)
  assert.ok(compaction.estimatedAfter.percent < 80)
  assert.deepEqual(
    compaction.history.slice(1).map((message) => extractTurnId(message)),
    ['turn-4', 'turn-5']
  )
})

test('compactHistory keeps the latest two external conversations when legacy internal follow-ups exist', () => {
  const history: ModelMessage[] = [
    ...createVerboseTurn('conversation-1'),
    ...createVerboseTurn('conversation-2'),
    {
      role: 'user',
      content: `conversation-3-request ${'u'.repeat(50_000)}`,
    },
    {
      role: 'assistant',
      content: `conversation-3-response ${'a'.repeat(50_000)}`,
    },
    {
      role: 'user',
      content: buildInternalFollowUpContent(
        'legacy internal reminder should stay with conversation 3'
      ),
    },
    {
      role: 'assistant',
      content: 'internal reminder handled',
    },
    {
      role: 'user',
      content: `conversation-4-request ${'u'.repeat(50_000)}`,
    },
    {
      role: 'assistant',
      content: `conversation-4-response ${'a'.repeat(50_000)}`,
    },
  ]

  const compaction = helper.compactHistory(model, systemPrompt, history, { contextWindow: 60_000 })
  const retainedText = compaction.history.slice(1).map((message) => extractText(message)).join('\n')

  assert.equal(compaction.compacted, true)
  assert.equal(compaction.keptRecentTurns, 2)
  assert.match(retainedText, /conversation-3-request/)
  assert.match(retainedText, /legacy internal reminder/)
  assert.match(retainedText, /conversation-4-request/)
  assert.doesNotMatch(retainedText, /conversation-2-request/)
})

test('validateSemanticSummary treats commands as exact anchors without trailing prose', () => {
  const validation = helper.validateSemanticSummary(
    [
      '[自动压缩的早期上下文]',
      '- 文件 / 模块：packages/agent-runtime/src/agent/history/compaction.ts',
      '- 验证：Ran bun run scripts:run typecheck:node and it passed before handoff.',
    ].join('\n'),
    [
      '文件：packages/agent-runtime/src/agent/history/compaction.ts',
      '验证：bun run scripts:run typecheck:node passed.',
    ].join('\n')
  )

  assert.equal(validation.valid, true)
  assert.deepEqual(validation.missingAnchors, [])
})

test('compactHistory does not trigger on raw payload pressure with a large token window', () => {
  const history = [
    ...createLargeUserTurn('turn-1', 100_000),
    ...createLargeUserTurn('turn-2', 100_000),
    ...createLargeUserTurn('turn-3', 100_000),
    ...createLargeUserTurn('turn-4', 100_000),
    ...createLargeUserTurn('turn-5', 100_000),
  ]

  const compaction = helper.compactHistory(model, systemPrompt, history, {
    contextWindow: 1_000_000,
  })

  assert.equal(compaction.compacted, false)
  assert.ok(compaction.estimatedBefore.tokenPercent < 75)
  assert.ok(compaction.estimatedBefore.payloadPercent >= 75)
  assert.equal(compaction.estimatedBefore.percent, compaction.estimatedBefore.tokenPercent)
})

test('compactHistory reclaims stale tool results before folding conversations', () => {
  const history: ModelMessage[] = [
    { role: 'user', content: 'inspect the files' },
    ...Array.from({ length: 10 }, (_item, index) =>
      createToolResultPair(`read-${index + 1}`, 7_000)
    ).flat(),
    { role: 'user', content: 'continue with the latest change' },
  ]

  const compaction = helper.compactHistory(model, systemPrompt, history, {
    contextWindow: 18_000,
  })
  const firstToolMessage = compaction.history[2] as {
    content: Array<{ output?: { value?: string } }>
  }
  const recentToolMessage = compaction.history.at(-2) as {
    content: Array<{ output?: { value?: string } }>
  }
  const reclaimed = JSON.parse(firstToolMessage.content[0]?.output?.value ?? '{}') as {
    __contextRef?: string
    retrieval?: { tool?: string }
  }

  assert.equal(compaction.compacted, true)
  assert.equal(compaction.passes, 0)
  assert.equal(compaction.removedMessages, 0)
  assert.equal(compaction.history.length, history.length)
  assert.equal(compaction.history[0]?.role, 'user')
  assert.equal(reclaimed.__contextRef, 'micro-compacted-tool-result')
  assert.equal(reclaimed.retrieval?.tool, 'recall_context')
  assert.match(recentToolMessage.content[0]?.output?.value ?? '', /rev-read-10/)
  assert.ok(compaction.estimatedAfter.estimatedTokens < compaction.estimatedBefore.estimatedTokens)
  assert.ok(compaction.estimatedAfter.percent < 80)
})

test('compactHistory emits structured summary sections for key decisions and verification state', () => {
  const history = [
    ...createAnnotatedTurn(
      'older-1',
      'Move tool results out of localStorage into hidden system workspace payload files.',
      'Decided to store payloads in `.velaros-chat-payloads.json` and only persist `serializedResult` plus `displayResult`.'
    ),
    ...createAnnotatedTurn(
      'older-2',
      'Record the workspace persistence details.',
      'Updated src/main/chat/storage/ChatPayloadStore.ts and src/main/chat/service/execution-coordinator.ts while keeping AgentHistoryHelper aligned.'
    ),
    ...createAnnotatedTurn(
      'older-3',
      'Verify the storage path changes.',
      'Ran `bun run scripts:run typecheck:node` and `bun run scripts:run check:architecture`, and both passed.'
    ),
    ...createAnnotatedTurn(
      'older-4',
      'Track the remaining gaps.',
      'Open issue: `bun test` still hits the `@shared/*` alias runtime limitation and needs a separate fix.'
    ),
    ...Array.from({ length: 56 }, (_, index) => createVerboseTurn(`older-${index + 5}`)).flat(),
    ...createLargeUserTurn('latest', 304_250),
  ]
  const compaction = helper.compactHistory(model, systemPrompt, history, {}, {
    triggerPercent: 50,
  })
  const summary = extractText(compaction.history[0] as ModelMessage)

  assert.equal(compaction.compacted, true)
  assert.ok(compaction.passes >= 1)
  assert.ok(compaction.keptRecentTurns >= 1)
  assert.ok(compaction.removedMessages > 0)
  assert.equal(compaction.history[0]?.role, 'assistant')
  assert.equal(extractTurnId(compaction.history.at(-1) as ModelMessage), 'latest')
  assert.match(summary, /目标：/)
  assert.match(summary, /决策：/)
  assert.match(summary, /文件 \/ 模块：/)
  assert.match(summary, /未决问题：/)
  assert.match(summary, /验证：/)
  assert.match(summary, /localStorage/)
  assert.match(summary, /\.velaros-chat-payloads\.json/)
  assert.match(summary, /ChatPayloadStore\.ts/)
  assert.match(summary, /bun run scripts:run typecheck:node/)
  assert.match(summary, /alias runtime limitation/)
})

test('compactHistory preserves structured carryover across later compaction passes', () => {
  const firstHistory = [
    ...createAnnotatedTurn(
      'older-1',
      'Move tool results out of localStorage into hidden system workspace payload files.',
      'Decided to store payloads in `.velaros-chat-payloads.json` and only persist `serializedResult` plus `displayResult`.'
    ),
    ...createAnnotatedTurn(
      'older-2',
      'Record the workspace persistence details.',
      'Updated src/main/chat/storage/ChatPayloadStore.ts and src/main/chat/service/execution-coordinator.ts while keeping AgentHistoryHelper aligned.'
    ),
    ...createAnnotatedTurn(
      'older-3',
      'Verify the storage path changes.',
      'Ran `bun run scripts:run typecheck:node` and `bun run scripts:run check:architecture`, and both passed.'
    ),
    ...createAnnotatedTurn(
      'older-4',
      'Track the remaining gaps.',
      'Open issue: `bun test` still hits the `@shared/*` alias runtime limitation and needs a separate fix.'
    ),
    ...Array.from({ length: 56 }, (_, index) => createVerboseTurn(`older-${index + 5}`)).flat(),
    ...createLargeUserTurn('latest-1', 305_000),
  ]
  const firstCompaction = helper.compactHistory(model, systemPrompt, firstHistory, {}, {
    triggerPercent: 50,
  })

  assert.equal(firstCompaction.compacted, true)

  const secondHistory = [
    ...firstCompaction.history,
    ...createAnnotatedTurn(
      'followup-1',
      'Keep the visibility rules synchronized.',
      'Updated src/shared/constants/workspaceVisibility.ts and confirmed `.velaros-chat-payloads.json` stays hidden from model-visible file tools.'
    ),
    ...createAnnotatedTurn(
      'followup-2',
      'Re-run the web checks.',
      'Ran `bun run scripts:run typecheck:web` and it passed while the `bun test` alias runtime limitation still remains.'
    ),
    ...createLargeUserTurn('latest-2', 310_000),
  ]
  const secondCompaction = helper.compactHistory(model, systemPrompt, secondHistory, {}, {
    triggerPercent: 50,
  })
  const summary = extractText(secondCompaction.history[0] as ModelMessage)
  const compactedContext = secondCompaction.history.map((message) => extractText(message)).join('\n')

  assert.equal(secondCompaction.compacted, true)
  assert.equal(secondCompaction.keptRecentTurns, 2)
  assert.ok(
    secondCompaction.estimatedAfter.estimatedTokens <
      secondCompaction.estimatedBefore.estimatedTokens
  )
  assert.match(summary, /目标：Move tool results out of localStorage/)
  assert.match(summary, /决策：.*serializedResult/)
  assert.match(summary, /文件 \/ 模块：.*workspaceVisibility\.ts/)
  assert.match(summary, /未决问题：.*alias runtime limitation/)
  assert.match(summary, /验证：.*bun run scripts:run typecheck:node/)
  assert.match(compactedContext, /bun run scripts:run typecheck:web/)
  assert.doesNotMatch(summary, /目标：.*latest-1/)
})

test('compactHistory does not recycle boilerplate instructions as progress', () => {
  const compactOptions = { contextWindow: 50_000 }
  const firstHistory = [
    ...createAnnotatedTurn(
      'older-1',
      'Reduce stale context for src/main/storage/chat/StateStore.ts.',
      'Decided to compact old turns when payload pressure grows.'
    ),
    ...Array.from({ length: 56 }, (_, index) => createVerboseTurn(`older-${index + 2}`)).flat(),
    ...createLargeUserTurn('latest-1', 380_000),
  ]
  const firstCompaction = helper.compactHistory(
    model,
    systemPrompt,
    firstHistory,
    compactOptions
  )

  assert.equal(firstCompaction.compacted, true)

  const secondHistory = [
    ...firstCompaction.history,
    ...createAnnotatedTurn(
      'followup-1',
      'Keep the current task anchored to the newest user request.',
      'Ran `bun run scripts:run typecheck:node` and it passed.'
    ),
    ...createLargeUserTurn('latest-2', 390_000),
  ]
  const secondCompaction = helper.compactHistory(
    model,
    systemPrompt,
    secondHistory,
    compactOptions
  )
  const summary = extractText(secondCompaction.history[0] as ModelMessage)

  assert.equal(secondCompaction.compacted, true)
  assert.doesNotMatch(
    summary,
    /- 历史进展：[^\n]*(更早的对话已被压缩|重要：摘要中的所有内容|当前任务以最新)/,
  )
})

test('prepareHistory proactively compacts long solo task anchors after repeated turns', () => {
  const history: ModelMessage[] = [
    { role: 'user', content: `original task ${'x'.repeat(24_000)}` },
    { role: 'assistant', content: 'I inspected the workspace.' },
    { role: 'user', content: 'continue' },
    { role: 'assistant', content: 'I found the command routing issue.' },
    { role: 'user', content: 'continue' },
    { role: 'assistant', content: 'I found the truncation issue.' },
    { role: 'user', content: 'continue latest' },
  ]

  createLoopHistoryManager().prepareHistory({
    mode: 'solo',
    model,
    systemPrompt,
    history,
    turn: 6,
    contextUsageOptions: { contextWindow: 50_000 },
    toolContext: {
      codingSession: {
        getWorkspaceRevisionHints: () => ({}),
        getWorkspaceExternallyTouchedPaths: () => [],
      },
    },
  })

  assert.equal(history[0]?.role, 'assistant')
  assert.match(extractText(history[0] as ModelMessage), /更早的对话已被压缩/)
  assert.doesNotMatch(JSON.stringify(history), /x{500}/)
})

test('sanitizeHistory summarizes large legacy generated-file tool values', () => {
  const content = '# Generated artifact\n\n'.repeat(2_000)
  const history: ModelMessage[] = [
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'tool-1',
          toolName: 'ws_apply_edit',
          input: {
            path: '/tmp/generated.md',
            content,
          },
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'tool-1',
          toolName: 'ws_apply_edit',
          output: {
            type: 'text',
            value: '{"path":"/tmp/generated.md"}',
          },
        },
      ],
    },
  ]

  const sanitization = helper.sanitizeHistory(history)
  const assistantMessage = sanitization.history[0] as {
    content: Array<{ type: string; input?: Record<string, unknown> }>
  }
  const toolCall = assistantMessage.content[0]

  assert.equal(sanitization.removedMessages, 0)
  assert.equal(sanitization.changedMessages, 1)
  assert.equal(toolCall.input?.path, '/tmp/generated.md')
  assert.notEqual(toolCall.input?.content, content)
  assert.match(String(toolCall.input?.content), /omitted \d+ chars from "content"/)
})

test('sanitizeHistory caps legacy oversized tool-result text', () => {
  const oversizedResult = JSON.stringify({ stdout: 'x'.repeat(80_000) })
  const history: ModelMessage[] = [
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'tool-1',
          toolName: 'run_command',
          input: {
            cmd: 'cat huge.log',
          },
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'tool-1',
          toolName: 'run_command',
          output: {
            type: 'text',
            value: oversizedResult,
          },
        },
      ],
    },
  ]

  const sanitization = helper.sanitizeHistory(history)
  const toolMessage = sanitization.history[1] as {
    content: Array<{ output?: { value?: string } }>
  }
  const value = toolMessage.content[0]?.output?.value ?? ''

  assert.equal(sanitization.removedMessages, 0)
  assert.equal(sanitization.changedMessages, 1)
  assert.ok(value.length <= 8_000)
  assert.notEqual(value, oversizedResult)
})

test('sanitizeHistory skipPerMessageBudget leaves oversized tool-result text for provider sanitization', () => {
  const oversizedResult = JSON.stringify({ stdout: 'x'.repeat(80_000) })
  const history: ModelMessage[] = [
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'tool-1',
          toolName: 'run_command',
          input: {
            cmd: 'cat huge.log',
          },
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'tool-1',
          toolName: 'run_command',
          output: {
            type: 'text',
            value: oversizedResult,
          },
        },
      ],
    },
  ]

  const sanitization = helper.sanitizeHistory(history, undefined, {
    skipPerMessageBudget: true,
  })
  const toolMessage = sanitization.history[1] as {
    content: Array<{ output?: { value?: string } }>
  }

  assert.equal(sanitization.removedMessages, 0)
  assert.equal(sanitization.changedMessages, 0)
  assert.equal(toolMessage.content[0]?.output?.value, oversizedResult)
})

test('sanitizeHistory dedupes replayed assistant content before provider replay', () => {
  const history: ModelMessage[] = [
    {
      role: 'user',
      content: '分析一下当前项目的复杂度，生成一个报告',
    },
    {
      role: 'assistant',
      content: [
        { type: 'text', text: '工具已启用。' },
        { type: 'text', text: '很好，已获取基础信息。' },
        { type: 'text', text: '工具已启用。' },
        { type: 'text', text: '很好，已获取基础信息。' },
        {
          type: 'tool-call',
          toolCallId: 'tool-dup',
          toolName: 'run_command',
          input: { cmd: 'old command' },
        },
        {
          type: 'tool-call',
          toolCallId: 'tool-dup',
          toolName: 'run_command',
          input: { cmd: 'new command' },
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'tool-dup',
          toolName: 'run_command',
          output: {
            type: 'text',
            value: '{"stdout":"old"}',
          },
        },
        {
          type: 'tool-result',
          toolCallId: 'tool-dup',
          toolName: 'run_command',
          output: {
            type: 'text',
            value: '{"stdout":"new"}',
          },
        },
      ],
    },
    {
      role: 'user',
      content: '继续',
    },
  ]

  const sanitization = helper.sanitizeHistory(history)
  const assistantMessage = sanitization.history[1] as {
    content: Array<{
      type: string
      text?: string
      toolCallId?: string
      input?: Record<string, unknown>
    }>
  }
  const toolMessage = sanitization.history[2] as {
    content: Array<{ toolCallId?: string; output?: { value?: string } }>
  }

  assert.equal(sanitization.removedMessages, 0)
  assert.ok(sanitization.changedMessages >= 2)
  assert.deepEqual(
    assistantMessage.content.filter((part) => part.type === 'text').map((part) => part.text),
    ['工具已启用。', '很好，已获取基础信息。']
  )
  assert.deepEqual(
    assistantMessage.content.filter((part) => part.type === 'tool-call'),
    [
      {
        type: 'tool-call',
        toolCallId: 'tool-dup',
        toolName: 'run_command',
        input: { cmd: 'new command' },
      },
    ]
  )
  assert.equal(toolMessage.content.length, 1)
  assert.equal(toolMessage.content[0]?.toolCallId, 'tool-dup')
  assert.equal(toolMessage.content[0]?.output?.value, '{"stdout":"new"}')
})

test('sanitizeHistory enforces an aggregate model tool-result budget', () => {
  // 使用足够大的数据让内容超出预算（280_000），确保截断逻辑生效。
  const toolCount = 50
  const history: ModelMessage[] = [
    {
      role: 'assistant',
      content: Array.from({ length: toolCount }, (_, index) => ({
        type: 'tool-call' as const,
        toolCallId: `tool-${index}`,
        toolName: 'run_command',
        input: { cmd: `command-${index}` },
      })),
    },
    {
      role: 'tool',
      content: Array.from({ length: toolCount }, (_, index) => ({
        type: 'tool-result' as const,
        toolCallId: `tool-${index}`,
        toolName: 'run_command',
        output: {
          type: 'text' as const,
          // 直接使用已序列化的大字符串，跳过 LARGE_CONTENT_KEYS 调整，
          // 确保单个结果在个题限制内但积累超出耐岂预算
          value: `${index}:${  'y'.repeat(6_000)}`,
        },
      })),
    },
  ]

  const sanitization = helper.sanitizeHistory(history)
  const toolMessage = sanitization.history[1] as {
    content: Array<{ output?: { value?: string } }>
  }
  const values = toolMessage.content.map((part) => part.output?.value ?? '')
  const total = values.reduce((sum, value) => sum + value.length, 0)

  assert.equal(sanitization.removedMessages, 0)
  assert.ok(sanitization.changedMessages > 0, '预算超出时应有消息被修改')
  // 总大小应小于预算上限（切片大小 + 保护条目的实际内容）
  assert.ok(total < 320_000, `实际总长度 ${total} 应小于 320_000`)
  assert.ok(
    values.some(
      (value) =>
        value.includes('"__truncated":true') ||
        value.includes('"__contextRef":"micro-compacted-tool-result"')
    ),
    '应有结果被截断成摘要或 micro-compact 引用'
  )
})

test('sanitizeHistory preserves legacy text failure results during conversation micro-compaction', () => {
  const toolCount = 8
  const failureValue = `error: apply_patch failed\n${'diff-context '.repeat(700)}`
  const history: ModelMessage[] = [
    { role: 'user', content: 'inspect the failed edit and continue' },
    {
      role: 'assistant',
      content: Array.from({ length: toolCount }, (_, index) => ({
        type: 'tool-call' as const,
        toolCallId: `tool-${index}`,
        toolName: 'run_command',
        input: { cmd: `command-${index}` },
      })),
    },
    {
      role: 'tool',
      content: Array.from({ length: toolCount }, (_, index) => ({
        type: 'tool-result' as const,
        toolCallId: `tool-${index}`,
        toolName: 'run_command',
        output: {
          type: 'text' as const,
          value: index === 0 ? failureValue : `${index}:${'success-output '.repeat(700)}`,
        },
      })),
    },
  ]

  const sanitization = helper.sanitizeHistory(history)
  const toolMessage = sanitization.history[2] as {
    content: Array<{ output?: { value?: string } }>
  }
  const values = toolMessage.content.map((part) => part.output?.value ?? '')

  assert.equal(values[0], failureValue)
  assert.ok(
    values[1]?.includes('"__contextRef":"micro-compacted-tool-result"'),
    'non-failure stale output should still be compacted'
  )
})

test('sanitizeHistory preserves serialized JSON object failure results during conversation micro-compaction', () => {
  const toolCount = 8
  const failureValue = JSON.stringify({
    error: 'apply_patch failed',
    stderr: 'diff-context '.repeat(700),
  })
  const history: ModelMessage[] = [
    { role: 'user', content: 'inspect the failed edit and continue' },
    {
      role: 'assistant',
      content: Array.from({ length: toolCount }, (_, index) => ({
        type: 'tool-call' as const,
        toolCallId: `tool-${index}`,
        toolName: 'run_command',
        input: { cmd: `command-${index}` },
      })),
    },
    {
      role: 'tool',
      content: Array.from({ length: toolCount }, (_, index) => ({
        type: 'tool-result' as const,
        toolCallId: `tool-${index}`,
        toolName: 'run_command',
        output: {
          type: 'text' as const,
          value: index === 0 ? failureValue : `${index}:${'success-output '.repeat(700)}`,
        },
      })),
    },
  ]

  const sanitization = helper.sanitizeHistory(history)
  const toolMessage = sanitization.history[2] as {
    content: Array<{ output?: { value?: string } }>
  }
  const values = toolMessage.content.map((part) => part.output?.value ?? '')

  assert.equal(values[0], failureValue)
  assert.ok(
    values[1]?.includes('"__contextRef":"micro-compacted-tool-result"'),
    'non-failure stale output should still be compacted'
  )
})

test('sanitizeHistory preserves error tool results while enforcing aggregate budget', () => {
  const toolCount = 51
  const errorValue = `error: failed to apply patch\n${'stack-frame '.repeat(540)}`
  const history: ModelMessage[] = [
    {
      role: 'assistant',
      content: Array.from({ length: toolCount }, (_, index) => ({
        type: 'tool-call' as const,
        toolCallId: `tool-${index}`,
        toolName: 'run_command',
        input: { cmd: `command-${index}` },
      })),
    },
    {
      role: 'tool',
      content: Array.from({ length: toolCount }, (_, index) => ({
        type: 'tool-result' as const,
        toolCallId: `tool-${index}`,
        toolName: 'run_command',
        output:
          index === 0
            ? {
                type: 'error-text' as const,
                value: errorValue,
              }
            : {
                type: 'text' as const,
                value: `${index}:${'y'.repeat(6_000)}`,
              },
      })),
    },
  ]

  const sanitization = helper.sanitizeHistory(history, {
    skipConversationScopedToolCompaction: true,
  })
  const toolMessage = sanitization.history[1] as {
    content: Array<{ output?: { type?: string; value?: string } }>
  }
  const values = toolMessage.content.map((part) => part.output?.value ?? '')

  assert.equal(sanitization.removedMessages, 0)
  assert.equal(toolMessage.content[0]?.output?.type, 'error-text')
  assert.equal(toolMessage.content[0]?.output?.value, errorValue)
  assert.ok(
    values.slice(1).some((value) => value.includes('"__truncated":true')),
    '成功工具结果仍应在总预算压力下被截断'
  )
})

test('sanitizeHistory preserves legacy text failure results while enforcing aggregate budget', () => {
  const toolCount = 51
  const failureValue = `blocked: permission denied\n${'policy-detail '.repeat(540)}`
  const history: ModelMessage[] = [
    {
      role: 'assistant',
      content: Array.from({ length: toolCount }, (_, index) => ({
        type: 'tool-call' as const,
        toolCallId: `tool-${index}`,
        toolName: 'run_command',
        input: { cmd: `command-${index}` },
      })),
    },
    {
      role: 'tool',
      content: Array.from({ length: toolCount }, (_, index) => ({
        type: 'tool-result' as const,
        toolCallId: `tool-${index}`,
        toolName: 'run_command',
        output: {
          type: 'text' as const,
          value: index === 0 ? failureValue : `${index}:${'y'.repeat(6_000)}`,
        },
      })),
    },
  ]

  const sanitization = helper.sanitizeHistory(history, {
    skipConversationScopedToolCompaction: true,
  })
  const toolMessage = sanitization.history[1] as {
    content: Array<{ output?: { value?: string } }>
  }
  const values = toolMessage.content.map((part) => part.output?.value ?? '')

  assert.equal(values[0], failureValue)
  assert.ok(
    values.slice(1).some((value) => value.includes('"__truncated":true')),
    'successful historical outputs should still be truncated under aggregate pressure'
  )
})

test('sanitizeHistory drops display-only empty-response assistant messages', () => {
  const history: ModelMessage[] = [
    {
      role: 'user',
      content: '生成复杂度报告',
    },
    {
      role: 'assistant',
      content: [
        {
          type: 'text',
          text: '模型服务返回了成功结束的空内容响应。可能是上游 provider / 网关返回了空 completion，或内容过滤没有透出错误。请稍后重试，或切换模型。',
        },
      ],
    },
    {
      role: 'user',
      content: '继续',
    },
  ]

  const sanitization = helper.sanitizeHistory(history)

  assert.equal(sanitization.removedMessages, 1)
  assert.deepEqual(
    sanitization.history.map((message) => message.role),
    ['user', 'user']
  )
})

test('sanitizeHistory drops failed assistant turns and their orphan tool results', () => {
  const history = [
    {
      role: 'user',
      content: '读取文件',
    },
    {
      role: 'assistant',
      stopReason: 'error',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'tool-1',
          toolName: 'read_file',
          input: { path: 'huge.log' },
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'tool-1',
          toolName: 'read_file',
          output: {
            type: 'text',
            value: '{"content":"stale"}',
          },
        },
      ],
    },
    {
      role: 'user',
      content: '重试',
    },
  ] as any

  const sanitization = helper.sanitizeHistory(history)

  assert.equal(sanitization.removedMessages, 2)
  assert.deepEqual(
    sanitization.history.map((message) => message.role),
    ['user', 'user']
  )
})

test('sanitizeHistory backfills interrupted tool results for dangling assistant tool calls', () => {
  const history: ModelMessage[] = [
    {
      role: 'user',
      content: '读取文件',
    },
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'call-missing',
          toolName: 'read_file',
          input: { path: 'missing.txt' },
        },
      ],
    },
    {
      role: 'user',
      content: '继续',
    },
  ]

  const sanitization = helper.sanitizeHistory(history, undefined, {
    skipPerMessageBudget: true,
  })

  assert.equal(sanitization.removedMessages, 0)
  assert.equal(sanitization.changedMessages, 1)
  assert.deepEqual(
    sanitization.history.map((message) => message.role),
    ['user', 'assistant', 'tool', 'user']
  )
  assert.deepEqual(validateModelHistoryForProvider(sanitization.history), {
    valid: true,
    issues: [],
  })

  const toolMessage = sanitization.history[2] as {
    content: Array<{ toolCallId?: string; toolName?: string; output?: { value?: string } }>
  }
  const result = toolMessage.content[0]
  assert.equal(result?.toolCallId, 'call-missing')
  assert.equal(result?.toolName, 'read_file')
  assert.match(result?.output?.value ?? '', /previous turn was interrupted/i)
  assert.deepEqual(
    sanitization.issues.map((issue) => issue.kind),
    ['missing-tool-results']
  )
  assert.equal(sanitization.issues[0]?.removedMessages, 0)
  assert.deepEqual(sanitization.issues[0]?.missingToolCallIds, ['call-missing'])
})

test('sanitizeHistory does not backfill interrupted tool results for duplicate tool call ids', () => {
  const history: ModelMessage[] = [
    {
      role: 'user',
      content: '读取文件',
    },
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'call-dup',
          toolName: 'read_file',
          input: { path: 'a.txt' },
        },
        {
          type: 'tool-call',
          toolCallId: 'call-dup',
          toolName: 'read_file',
          input: { path: 'b.txt' },
        },
      ],
    },
    {
      role: 'user',
      content: '继续',
    },
  ]

  const sanitization = helper.sanitizeHistory(history, undefined, {
    skipPerMessageBudget: true,
  })

  assert.equal(sanitization.removedMessages, 1)
  assert.equal(sanitization.changedMessages, 0)
  assert.deepEqual(
    sanitization.history.map((message) => message.role),
    ['user', 'user']
  )
  assert.deepEqual(
    sanitization.issues.map((issue) => issue.kind),
    ['missing-tool-results']
  )
  assert.deepEqual(sanitization.issues[0]?.missingToolCallIds, ['call-dup', 'call-dup'])
})

test('sanitizeHistory reports structural tool pairing issues with enough detail to debug', () => {
  const history: ModelMessage[] = [
    {
      role: 'user',
      content: '读取文件',
    },
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'call-missing',
          toolName: 'read_file',
          input: { path: 'missing.txt' },
        },
      ],
    },
    {
      role: 'user',
      content: '继续',
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'orphan-result',
          toolName: 'read_file',
          output: { type: 'text', value: '{"content":"orphan"}' },
        },
      ],
    },
  ]

  const sanitization = helper.sanitizeHistory(history, undefined, {
    skipPerMessageBudget: true,
  })

  assert.equal(sanitization.removedMessages, 1)
  assert.equal(sanitization.changedMessages, 1)
  assert.deepEqual(
    sanitization.history.map((message) => message.role),
    ['user', 'assistant', 'tool', 'user']
  )
  assert.deepEqual(validateModelHistoryForProvider(sanitization.history), {
    valid: true,
    issues: [],
  })
  assert.deepEqual(
    sanitization.issues.map((issue) => issue.kind),
    ['missing-tool-results', 'orphan-tool-result']
  )
  assert.deepEqual(sanitization.issues[0]?.toolCallIds, ['call-missing'])
  assert.deepEqual(sanitization.issues[0]?.missingToolCallIds, ['call-missing'])
  assert.equal(sanitization.issues[0]?.messageIndex, 1)
  assert.equal(sanitization.issues[1]?.messageIndex, 3)
})

test('prepareHistory logs structural sanitization issues instead of only aggregate counts', () => {
  const warnings: Array<{ message: string; details?: Record<string, unknown> }> = []
  const manager = new AgentLoopHistoryManager(
    new AgentHistoryHelper(),
    { emitContextCompaction: () => undefined },
    {
      listAvailable: () => [],
      estimateToolsSerializedChars: () => 0,
    },
    {
      info: () => undefined,
      warn: (message, details) => warnings.push({ message, details }),
    }
  )
  const history: ModelMessage[] = [
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'call-missing',
          toolName: 'read_file',
          input: { path: 'missing.txt' },
        },
      ],
    },
    {
      role: 'user',
      content: '继续',
    },
  ]

  manager.prepareHistory({
    mode: 'solo',
    model,
    systemPrompt,
    history,
    turn: 1,
    contextUsageOptions: { contextWindow: 100_000 },
    toolContext: {
      codingSession: {
        getWorkspaceRevisionHints: () => ({}),
        getWorkspaceExternallyTouchedPaths: () => [],
      },
    },
  })

  const sanitizationWarning = warnings.find((entry) => entry.message === 'history sanitized')

  assert.ok(sanitizationWarning)
  assert.deepEqual(
    (sanitizationWarning.details?.issues as Array<{ kind: string }>).map((issue) => issue.kind),
    ['missing-tool-results']
  )
})

test('prepareHistory keeps non-structural sanitization out of warning logs', () => {
  const warnings: Array<{ message: string; details?: Record<string, unknown> }> = []
  const debugs: Array<{ message: string; details?: Record<string, unknown> }> = []
  const manager = new AgentLoopHistoryManager(
    new AgentHistoryHelper(),
    { emitContextCompaction: () => undefined },
    {
      listAvailable: () => [],
      estimateToolsSerializedChars: () => 0,
    },
    {
      debug: (message, details) => debugs.push({ message, details }),
      info: () => undefined,
      warn: (message, details) => warnings.push({ message, details }),
    }
  )
  const content = '# Generated artifact\n\n'.repeat(2_000)
  const history: ModelMessage[] = [
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'tool-1',
          toolName: 'ws_apply_edit',
          input: {
            path: '/tmp/generated.md',
            content,
          },
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'tool-1',
          toolName: 'ws_apply_edit',
          output: {
            type: 'text',
            value: '{"path":"/tmp/generated.md"}',
          },
        },
      ],
    },
    {
      role: 'user',
      content: '继续',
    },
  ]

  manager.prepareHistory({
    mode: 'solo',
    model,
    systemPrompt,
    history,
    turn: 1,
    contextUsageOptions: { contextWindow: 100_000 },
    toolContext: {
      codingSession: {
        getWorkspaceRevisionHints: () => ({}),
        getWorkspaceExternallyTouchedPaths: () => [],
      },
    },
  })

  assert.equal(warnings.some((entry) => entry.message === 'history sanitized'), false)
  const sanitizationDebug = debugs.find((entry) => entry.message === 'history sanitized')
  assert.ok(sanitizationDebug)
  assert.equal(sanitizationDebug.details?.removedMessages, 0)
  assert.deepEqual(sanitizationDebug.details?.issues, [])
})

test('prepareHistory pauses automatic rule compaction after repeated ineffective compactions', () => {
  let compactCalls = 0
  const warnings: Array<{ message: string; details?: Record<string, unknown> }> = []
  const highEstimate = createContextUsageEstimate(92)
  const stillHighEstimate = createContextUsageEstimate(88)
  const fakeHelper = {
    sanitizeHistory: (history: ModelMessage[]) => ({
      history,
      removedMessages: 0,
      changedMessages: 0,
      issues: [],
    }),
    estimateContextUsage: () => highEstimate,
    compactHistory: (
      _model: string,
      _systemPrompt: string,
      history: ModelMessage[]
    ) => {
      compactCalls += 1
      return {
        compacted: true,
        history: [...history],
        estimatedBefore: highEstimate,
        estimatedAfter: stillHighEstimate,
        removedMessages: 0,
        passes: 1,
        keptRecentTurns: 0,
        targetPercent: stillHighEstimate.percent,
      }
    },
    getHighWatermarkPercent: () => 50,
    buildFallbackHistory: (history: ModelMessage[]) => history.slice(-1),
  } as unknown as AgentHistoryHelper
  const manager = new AgentLoopHistoryManager(
    fakeHelper,
    { emitContextCompaction: () => undefined },
    {
      listAvailable: () => [],
      estimateToolsSerializedChars: () => 0,
    },
    {
      info: () => undefined,
      warn: (message, details) => warnings.push({ message, details }),
    }
  )
  const toolContext = {
    codingSession: {
      getWorkspaceRevisionHints: () => ({}),
      getWorkspaceExternallyTouchedPaths: () => [],
    },
  }
  const prepare = (turn: number, history: ModelMessage[]) =>
    manager.prepareHistory({
      mode: 'solo',
      model,
      systemPrompt,
      history,
      turn,
      contextUsageOptions: { contextWindow: 100_000 },
      toolContext,
    })

  prepare(1, [{ role: 'user', content: 'turn-1' }])
  prepare(2, [{ role: 'user', content: 'turn-2' }])
  prepare(3, [{ role: 'user', content: 'turn-3' }])

  assert.equal(compactCalls, 2)
  assert.ok(
    warnings.some((entry) => entry.message === 'rule compaction paused after repeated ineffective compactions')
  )

  const grownHistory = Array.from({ length: 8 }, (_, index) => ({
    role: 'user' as const,
    content: `turn-${index + 4}`,
  }))
  prepare(4, grownHistory)

  assert.equal(compactCalls, 3)
})

test('sanitizeHistory prunes historical images while keeping the current turn image', () => {
  const oldImage = 'a'.repeat(120_000)
  const currentImage = 'b'.repeat(120_000)
  const history: ModelMessage[] = [
    {
      role: 'user',
      content: [
        { type: 'text', text: '先看这张图' },
        { type: 'image', image: oldImage, mediaType: 'image/png' },
      ],
    },
    {
      role: 'assistant',
      content: '看完了',
    },
    {
      role: 'user',
      content: [
        { type: 'text', text: '现在看这张图' },
        { type: 'image', image: currentImage, mediaType: 'image/png' },
      ],
    },
  ]

  const sanitization = helper.sanitizeHistory(history)
  const oldUser = sanitization.history[0] as {
    content: Array<{ type: string; text?: string; image?: string }>
  }
  const currentUser = sanitization.history[2] as {
    content: Array<{ type: string; image?: string }>
  }

  assert.equal(sanitization.removedMessages, 0)
  assert.ok(sanitization.changedMessages >= 1)
  assert.deepEqual(oldUser.content, [
    { type: 'text', text: '先看这张图' },
    { type: 'text', text: '[historical image omitted before provider replay]' },
  ])
  assert.equal(currentUser.content[1]?.type, 'image')
  assert.equal(currentUser.content[1]?.image, currentImage)
})

test('sanitizeHistory rewrites stale ws_read tool results when revision hints advance', () => {
  const readPayload = {
    snapshot: { path: 'src/x.ts', revision: 'rev_old', exists: true },
    content: 'export const x = 1',
  }
  const history: ModelMessage[] = [
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'call-read',
          toolName: 'ws_read',
          input: { paths: ['src/x.ts'], maxBytes: 500 },
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'call-read',
          toolName: 'ws_read',
          output: {
            type: 'text',
            value: serializeToolResultForModel(readPayload),
          },
        },
      ],
    },
  ]

  const sanitization = helper.sanitizeHistory(history, {
    workspaceRevisionByPath: { 'src/x.ts': 'rev_new' },
  })
  const toolMessage = sanitization.history[1] as {
    content: Array<{ output?: { value?: string } }>
  }
  const raw = toolMessage.content[0]?.output?.value ?? ''
  const parsed = JSON.parse(raw) as {
    stale?: boolean
    obsoleteRevision?: string
    currentRevision?: string
  }

  assert.equal(parsed.stale, true)
  assert.equal(parsed.obsoleteRevision, 'rev_old')
  assert.equal(parsed.currentRevision, 'rev_new')
  assert.ok(sanitization.changedMessages >= 1)
})

test('sanitizeHistory redacts orchestrator discovery tool results without breaking tool pairing', () => {
  const history: ModelMessage[] = [
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'call-read',
          toolName: 'ws_read',
          input: { paths: ['src/x.ts'], maxBytes: 500 },
        },
      ],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'call-read',
          toolName: 'ws_read',
          output: {
            type: 'text',
            value: serializeToolResultForModel({
              snapshot: { path: 'src/x.ts', revision: 'rev_1' },
              content: 'raw discovery source',
            }),
          },
        },
      ],
    },
  ]

  const sanitization = helper.sanitizeHistory(history, {
    orchestratorRedactedToolCallIds: ['call-read'],
  })

  assert.equal(sanitization.history.length, 2)
  const toolMessage = sanitization.history[1] as {
    content: Array<{ output?: { value?: string } }>
  }
  const raw = toolMessage.content[0]?.output?.value ?? ''
  const parsed = JSON.parse(raw) as {
    orchestratorRedacted?: boolean
    toolCallId?: string
  }

  assert.equal(parsed.orchestratorRedacted, true)
  assert.equal(parsed.toolCallId, 'call-read')
  assert.equal(raw.includes('raw discovery source'), false)
  assert.ok(sanitization.changedMessages >= 1)
})
