/**
 * @test-meta
 * title: Solo prompt history preparer
 * summary: 主进程 · 智能体：验证 SoloLoop prompt history 准备与语义压缩编排。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import type {
  AgentHistoryToolContext,
  PrepareAgentLoopHistoryArgs,
  PrepareAgentLoopHistoryResult,
  SemanticCompactArgs,
  SemanticCompactResult,
} from '@velaros/agent-runtime'
import { prepareSoloPromptHistory } from '@velaros/agent-runtime'

function estimate(estimatedTokens: number, percent: number) {
  return {
    estimatedTokens,
    estimatedChars: estimatedTokens * 4,
    contextWindow: 1_000,
    usableContextWindow: 1_000,
    reservedOutputTokens: 0,
    tokenPercent: percent,
    payloadPercent: 0,
    percent,
  }
}

function toolContext(): AgentHistoryToolContext {
  return {
    codingSession: {
      getWorkspaceRevisionHints: () => ({}),
      getWorkspaceExternallyTouchedPaths: () => [],
    },
  }
}

test('prepareSoloPromptHistory updates predicted tokens after successful semantic compaction', async () => {
  const history = [
    { role: 'user', content: 'older request' },
    { role: 'assistant', content: 'older answer' },
  ] satisfies ModelMessage[]
  const calls: string[] = []

  const result = await prepareSoloPromptHistory({
    loopHistory: {
      prepareHistory: (
        input: PrepareAgentLoopHistoryArgs<Record<string, never>, AgentHistoryToolContext>
      ): PrepareAgentLoopHistoryResult => {
        calls.push(`prepare:${input.mode}:${input.turn}`)
        assert.equal(input.history, history)
        return { estimate: estimate(900, 82) }
      },
      shouldAttemptSemanticCompaction: (currentPercent, historyLength) => {
        calls.push(`should:${currentPercent}:${historyLength}`)
        return true
      },
      hasSemanticPreSummaryCache: () => false,
      warmSemanticPreSummary: async () => undefined,
      semanticCompact: async (
        input: SemanticCompactArgs<Record<string, never>>
      ): Promise<SemanticCompactResult> => {
        calls.push(`semantic:${input.mode}:${input.turn}`)
        assert.equal(input.history, history)
        return {
          compacted: true,
          estimatedTokensBefore: 900,
          estimatedTokensAfter: 420,
          percentBefore: 82,
          percentAfter: 42,
          removedMessages: 1,
        }
      },
    },
    model: 'gpt-test',
    systemPrompt: 'system',
    history,
    turn: 4,
    events: {},
    contextUsageOptions: {},
    toolContext: toolContext(),
    summarize: async () => null,
    signal: new AbortController().signal,
  })

  assert.deepEqual(calls, ['prepare:solo:4', 'should:82:2', 'semantic:solo:4'])
  assert.equal(result.preparedHistory.estimate.estimatedTokens, 900)
  assert.equal(result.predictedInputTokens, 420)
})
