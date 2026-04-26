import assert from 'node:assert/strict'
import test from 'node:test'
import type { ModelMessage } from 'ai'
import { AgentHistoryHelper } from '../../../../main/agent/utils/AgentHistoryHelper'

const helper = new AgentHistoryHelper()
const model = 'unknown-model'
const systemPrompt = 'system'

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
  assistantText: string,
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

function extractText(message: ModelMessage): string {
  return typeof message.content === 'string' ? message.content : ''
}

function extractTurnId(message: ModelMessage): string {
  return extractText(message).split(' ')[0]
}

test('compactHistory keeps the largest recent window that fits the target budget', () => {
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
  assert.equal(compaction.keptRecentTurns, 3)
  assert.ok(compaction.estimatedBefore.percent >= 75)
  assert.ok(compaction.estimatedAfter.percent <= compaction.targetPercent)
  assert.equal(compaction.history.length, 4)
  assert.equal(compaction.history[0]?.role, 'assistant')
  assert.deepEqual(
    compaction.history.slice(1).map((message) => extractTurnId(message)),
    ['turn-3', 'turn-4', 'turn-5'],
  )
})

test('compactHistory emits structured summary sections for key decisions and verification state', () => {
  const history = [
    ...createAnnotatedTurn(
      'older-1',
      'Move tool results out of localStorage into session workspace payload files.',
      'Decided to store payloads in `.velaros-chat-payloads.json` and only persist `serializedResult` plus `displayResult`.',
    ),
    ...createAnnotatedTurn(
      'older-2',
      'Record the workspace persistence details.',
      'Updated src/main/storage/chat/ChatSessionWorkspacePayloadStore.ts and src/main/services/chat/utils/ChatMessageHelper.ts while keeping AgentHistoryHelper aligned.',
    ),
    ...createAnnotatedTurn(
      'older-3',
      'Verify the storage path changes.',
      'Ran `bun run typecheck:node` and `bun run check:architecture`, and both passed.',
    ),
    ...createAnnotatedTurn(
      'older-4',
      'Track the remaining gaps.',
      'Open issue: `bun test` still hits the `@shared/*` alias runtime limitation and needs a separate fix.',
    ),
    ...Array.from({ length: 56 }, (_, index) => createVerboseTurn(`older-${index + 5}`)).flat(),
    ...createLargeUserTurn('latest', 304_250),
  ]
  const compaction = helper.compactHistory(model, systemPrompt, history)
  const summary = extractText(compaction.history[0] as ModelMessage)

  assert.equal(compaction.compacted, true)
  assert.ok(compaction.passes >= 1)
  assert.ok(compaction.keptRecentTurns >= 1)
  assert.ok(compaction.estimatedAfter.percent <= compaction.targetPercent)
  assert.equal(compaction.history[0]?.role, 'assistant')
  assert.equal(extractTurnId(compaction.history.at(-1) as ModelMessage), 'latest')
  assert.match(summary, /目标：/)
  assert.match(summary, /决策：/)
  assert.match(summary, /文件 \/ 模块：/)
  assert.match(summary, /未决问题：/)
  assert.match(summary, /验证：/)
  assert.match(summary, /localStorage/)
  assert.match(summary, /\.velaros-chat-payloads\.json/)
  assert.match(summary, /ChatSessionWorkspacePayloadStore\.ts/)
  assert.match(summary, /bun run typecheck:node/)
  assert.match(summary, /alias runtime limitation/)
})

test('compactHistory preserves structured carryover across later compaction passes', () => {
  const firstHistory = [
    ...createAnnotatedTurn(
      'older-1',
      'Move tool results out of localStorage into session workspace payload files.',
      'Decided to store payloads in `.velaros-chat-payloads.json` and only persist `serializedResult` plus `displayResult`.',
    ),
    ...createAnnotatedTurn(
      'older-2',
      'Record the workspace persistence details.',
      'Updated src/main/storage/chat/ChatSessionWorkspacePayloadStore.ts and src/main/services/chat/utils/ChatMessageHelper.ts while keeping AgentHistoryHelper aligned.',
    ),
    ...createAnnotatedTurn(
      'older-3',
      'Verify the storage path changes.',
      'Ran `bun run typecheck:node` and `bun run check:architecture`, and both passed.',
    ),
    ...createAnnotatedTurn(
      'older-4',
      'Track the remaining gaps.',
      'Open issue: `bun test` still hits the `@shared/*` alias runtime limitation and needs a separate fix.',
    ),
    ...Array.from({ length: 56 }, (_, index) => createVerboseTurn(`older-${index + 5}`)).flat(),
    ...createLargeUserTurn('latest-1', 305_000),
  ]
  const firstCompaction = helper.compactHistory(model, systemPrompt, firstHistory)

  assert.equal(firstCompaction.compacted, true)

  const secondHistory = [
    ...firstCompaction.history,
    ...createAnnotatedTurn(
      'followup-1',
      'Keep the visibility rules synchronized.',
      'Updated src/shared/constants/workspaceVisibility.ts and confirmed `.velaros-chat-payloads.json` stays hidden from model-visible file tools.',
    ),
    ...createAnnotatedTurn(
      'followup-2',
      'Re-run the web checks.',
      'Ran `bun run typecheck:web` and it passed while the `bun test` alias runtime limitation still remains.',
    ),
    ...createLargeUserTurn('latest-2', 310_000),
  ]
  const secondCompaction = helper.compactHistory(model, systemPrompt, secondHistory)
  const summary = extractText(secondCompaction.history[0] as ModelMessage)

  assert.equal(secondCompaction.compacted, true)
  assert.equal(secondCompaction.keptRecentTurns, 1)
  assert.ok(
    secondCompaction.estimatedAfter.estimatedTokens
      < secondCompaction.estimatedBefore.estimatedTokens
  )
  assert.match(summary, /目标：Move tool results out of localStorage/)
  assert.match(summary, /决策：.*serializedResult/)
  assert.match(summary, /文件 \/ 模块：.*workspaceVisibility\.ts/)
  assert.match(summary, /未决问题：.*alias runtime limitation/)
  assert.match(summary, /验证：.*bun run typecheck:web/)
  assert.doesNotMatch(summary, /目标：.*latest-1/)
})
