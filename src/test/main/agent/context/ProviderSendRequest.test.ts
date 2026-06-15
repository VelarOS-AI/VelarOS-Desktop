/**
 * @test-meta
 * title: compileProviderSendRequest
 * summary: 统一 send path：user text 持久化 + sanitize + compileWithReclaim。
 * area: main
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import {
  buildContextOSGeneratedAssistantMessage,
  CompactionSummaryInstruction,
  CompactionSummaryMarker,
  compileProviderSendRequest,
  InMemoryContextPayloadStore,
  OversizedUserTextSafetyValveChars,
  ProviderRequestCompiler,
} from '@velaros/agent-runtime'

test('compileProviderSendRequest persists oversized user text before compile', async () => {
  const store = new InMemoryContextPayloadStore()
  const oversizedText = 'y'.repeat(OversizedUserTextSafetyValveChars + 50)
  const history: ModelMessage[] = [{ role: 'user', content: oversizedText }]

  const result = await compileProviderSendRequest(
    {
      sessionId: 'session-send',
      rawHistoryMessages: history,
      phase: 'stream',
      turn: 1,
      payloadStore: store,
      model: 'gpt-5.4',
      systemPrompt: 'system',
      toolPayloadReferenceBudgetChars: 8_000,
      skipUserTextPersistence: false,
    },
    new ProviderRequestCompiler()
  )

  assert.equal(result.userTextPayloadRefs, 1)
  assert.ok(result.providerMessages.length >= 1)
  const userMessage = result.sanitizedHistoryMessages[0]
  assert.equal(userMessage?.role, 'user')
  assert.match(String(userMessage?.content), /ctx-user-payload:/)
})

test('compileProviderSendRequest maps context OS generated assistant summaries to user messages before provider send', async () => {
  const generatedSummary = buildContextOSGeneratedAssistantMessage({
    summaryText: [
      CompactionSummaryMarker,
      CompactionSummaryInstruction,
      '- 目标：继续工具验证',
    ].join('\n'),
    evidenceText: null,
    handlesText: null,
  })
  assert.ok(generatedSummary)
  const history: ModelMessage[] = [generatedSummary]

  const result = await compileProviderSendRequest(
    {
      sessionId: 'session-context-os-summary',
      rawHistoryMessages: history,
      phase: 'stream',
      turn: 6,
      model: 'gpt-5.4',
      systemPrompt: 'system',
      toolPayloadReferenceBudgetChars: 8_000,
      skipUserTextPersistence: true,
    },
    new ProviderRequestCompiler()
  )

  assert.equal(result.providerMessages.length, 1)
  assert.equal(result.providerMessages[0]?.role, 'user')
  assert.match(String(result.providerMessages[0]?.content), /\[自动压缩的早期上下文\]/)
})
