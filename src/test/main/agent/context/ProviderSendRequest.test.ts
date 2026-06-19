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
  buildReasoningLanguageInstruction,
  CompactionSummaryInstruction,
  CompactionSummaryMarker,
  compileProviderSendRequest,
  InMemoryContextPayloadStore,
  OversizedUserTextSafetyValveChars,
  ProviderRequestCompiler,
} from '@velaros/agent-runtime'

function readAnthropicCacheControl(message: unknown): unknown {
  const providerOptions = (message as { providerOptions?: Record<string, unknown> } | undefined)
    ?.providerOptions
  const anthropic = providerOptions?.anthropic as { cacheControl?: unknown } | undefined
  return anthropic?.cacheControl
}

function readVelarosPromptCacheBreakpoint(message: unknown): unknown {
  const providerOptions = (message as { providerOptions?: Record<string, unknown> } | undefined)
    ?.providerOptions
  const velaros = providerOptions?.velaros as { promptCacheBreakpoint?: unknown } | undefined
  return velaros?.promptCacheBreakpoint
}

function providerReplayMessage(message: unknown): ModelMessage {
  return message as ModelMessage
}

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

test('compileProviderSendRequest marks the latest user message as a prompt cache boundary', async () => {
  const history: ModelMessage[] = [
    { role: 'user', content: 'first user' },
    { role: 'assistant', content: 'assistant reply' },
    {
      role: 'user',
      content: 'latest user',
      providerOptions: { openai: { promptCacheKey: 'explicit' } },
    },
  ]

  const result = await compileProviderSendRequest(
    {
      sessionId: 'session-cache-boundary',
      rawHistoryMessages: history,
      leadingMessages: [{ role: 'system', content: 'stable system' }],
      phase: 'stream',
      turn: 2,
      model: 'gpt-5.4',
      systemPrompt: '',
      toolPayloadReferenceBudgetChars: 8_000,
      skipUserTextPersistence: true,
    },
    new ProviderRequestCompiler()
  )

  assert.equal(readVelarosPromptCacheBreakpoint(result.providerMessages[1]), undefined)
  assert.deepEqual(
    readVelarosPromptCacheBreakpoint(result.providerMessages.at(-1)),
    { type: 'ephemeral' }
  )
  assert.equal(readAnthropicCacheControl(result.providerMessages.at(-1)), undefined)
  assert.deepEqual(
    (result.providerMessages.at(-1) as { providerOptions?: { openai?: unknown } }).providerOptions
      ?.openai,
    { promptCacheKey: 'explicit' }
  )
  assert.equal(
    (history.at(-1) as { providerOptions?: { anthropic?: unknown } }).providerOptions?.anthropic,
    undefined
  )
})

test('compileProviderSendRequest leaves latest user text unchanged when reasoning language is auto', async () => {
  const history: ModelMessage[] = [{ role: 'user', content: 'latest user' }]

  const result = await compileProviderSendRequest(
    {
      sessionId: 'session-reasoning-auto',
      rawHistoryMessages: history,
      phase: 'stream',
      turn: 1,
      model: 'gpt-5.4',
      systemPrompt: 'system',
      toolPayloadReferenceBudgetChars: 8_000,
      reasoningLanguage: 'auto',
      skipUserTextPersistence: true,
    },
    new ProviderRequestCompiler()
  )

  assert.equal(result.providerMessages[0]?.content, 'latest user')
})

test('compileProviderSendRequest injects reasoning language only into the latest user message', async () => {
  const history: ModelMessage[] = [
    { role: 'user', content: 'first user' },
    { role: 'assistant', content: 'assistant reply' },
    { role: 'user', content: 'latest user mentions <reasoning-language> later' },
  ]

  const result = await compileProviderSendRequest(
    {
      sessionId: 'session-reasoning-zh',
      rawHistoryMessages: history,
      phase: 'stream',
      turn: 2,
      model: 'gpt-5.4',
      systemPrompt: 'system',
      toolPayloadReferenceBudgetChars: 8_000,
      reasoningLanguage: 'zh',
      skipUserTextPersistence: true,
    },
    new ProviderRequestCompiler()
  )

  assert.equal(result.providerMessages[0]?.content, 'first user')
  const latestContent = String(result.providerMessages.at(-1)?.content)
  assert.match(latestContent, /^<reasoning-language>\n/)
  assert.match(latestContent, /use Simplified Chinese/)
  assert.match(latestContent, /latest user mentions <reasoning-language> later/)
})

test('compileProviderSendRequest does not duplicate an existing leading reasoning language block', async () => {
  const block = buildReasoningLanguageInstruction('en')
  assert.ok(block)
  const history: ModelMessage[] = [{ role: 'user', content: `${block}latest user` }]

  const result = await compileProviderSendRequest(
    {
      sessionId: 'session-reasoning-existing',
      rawHistoryMessages: history,
      phase: 'stream',
      turn: 1,
      model: 'gpt-5.4',
      systemPrompt: 'system',
      toolPayloadReferenceBudgetChars: 8_000,
      reasoningLanguage: 'zh',
      skipUserTextPersistence: true,
    },
    new ProviderRequestCompiler()
  )

  const content = String(result.providerMessages[0]?.content)
  assert.equal(content.match(/<reasoning-language>/g)?.length, 1)
  assert.match(content, /use English/)
  assert.doesNotMatch(content, /use Simplified Chinese/)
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

test('compileProviderSendRequest strips provider-specific replay metadata by default', async () => {
  const history: ModelMessage[] = [
    { role: 'user', content: 'continue' },
    providerReplayMessage({
      role: 'assistant',
      providerOptions: { openai: { promptCacheKey: 'keep-me' } },
      content: [
        {
          type: 'text',
          text: 'previous answer',
          providerMetadata: { anthropic: { signature: 'signed-thinking' } },
        },
        {
          type: 'tool-call',
          toolCallId: 'tool-1',
          toolName: 'read_file',
          input: { path: 'README.md' },
          callProviderMetadata: { anthropic: { toolUseId: 'provider-local' } },
        },
      ],
    }),
    providerReplayMessage({
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'tool-1',
          toolName: 'read_file',
          output: { type: 'text', value: '{"content":"ok"}' },
          providerMetadata: { anthropic: { resultId: 'provider-local' } },
        },
      ],
    }),
  ]

  const result = await compileProviderSendRequest(
    {
      sessionId: 'session-provider-metadata',
      rawHistoryMessages: history,
      phase: 'stream',
      turn: 2,
      model: 'gpt-5.4',
      systemPrompt: 'system',
      toolPayloadReferenceBudgetChars: 8_000,
      skipUserTextPersistence: true,
    },
    new ProviderRequestCompiler()
  )

  const assistantMessage = result.providerMessages[1] as {
    providerOptions?: Record<string, unknown>
    content: Array<Record<string, unknown>>
  }
  const toolMessage = result.providerMessages[2] as {
    content: Array<Record<string, unknown>>
  }

  assert.deepEqual(assistantMessage.providerOptions, { openai: { promptCacheKey: 'keep-me' } })
  assert.equal(Object.hasOwn(assistantMessage.content[0]!, 'providerMetadata'), false)
  assert.equal(Object.hasOwn(assistantMessage.content[1]!, 'callProviderMetadata'), false)
  assert.equal(Object.hasOwn(toolMessage.content[0]!, 'providerMetadata'), false)
})

test('compileProviderSendRequest demotes provider-specific reasoning parts during replay', async () => {
  const history: ModelMessage[] = [
    { role: 'user', content: 'first request' },
    providerReplayMessage({
      role: 'assistant',
      content: [
        {
          type: 'reasoning',
          text: 'provider-private reasoning summary',
          providerMetadata: { anthropic: { signature: 'signed-thinking' } },
        },
      ],
    }),
    { role: 'user', content: 'continue' },
  ]

  const result = await compileProviderSendRequest(
    {
      sessionId: 'session-provider-reasoning',
      rawHistoryMessages: history,
      phase: 'stream',
      turn: 2,
      model: 'gpt-5.4',
      systemPrompt: 'system',
      toolPayloadReferenceBudgetChars: 8_000,
      skipUserTextPersistence: true,
    },
    new ProviderRequestCompiler()
  )

  const assistantMessage = result.providerMessages[1] as {
    content: Array<Record<string, unknown>>
  }

  assert.deepEqual(assistantMessage.content, [
    { type: 'text', text: 'provider-private reasoning summary' },
  ])
})

test('compileProviderSendRequest can keep provider replay metadata when explicitly allowed', async () => {
  const signedReasoning = {
    type: 'reasoning',
    text: 'same-provider signed reasoning',
    providerMetadata: { anthropic: { signature: 'keep-for-same-provider' } },
  }
  const history: ModelMessage[] = [
    { role: 'user', content: 'first request' },
    providerReplayMessage({
      role: 'assistant',
      content: [signedReasoning],
    }),
    { role: 'user', content: 'continue' },
  ]

  const result = await compileProviderSendRequest(
    {
      sessionId: 'session-provider-reasoning-preserve',
      rawHistoryMessages: history,
      phase: 'stream',
      turn: 2,
      model: 'claude-sonnet',
      systemPrompt: 'system',
      toolPayloadReferenceBudgetChars: 8_000,
      skipUserTextPersistence: true,
      sanitizeOptions: { stripProviderSpecificMetadata: false },
    },
    new ProviderRequestCompiler()
  )

  const assistantMessage = result.providerMessages[1] as {
    content: Array<Record<string, unknown>>
  }

  assert.deepEqual(assistantMessage.content, [signedReasoning])
})

test('compileProviderSendRequest sanitizes invalid surrogate text before provider replay', async () => {
  const invalidText = 'broken-\uD800-text'
  const history: ModelMessage[] = [
    { role: 'user', content: invalidText },
    {
      role: 'assistant',
      content: [
        { type: 'text', text: invalidText },
        {
          type: 'tool-call',
          toolCallId: 'tool-1',
          toolName: 'read_file',
          input: { path: invalidText },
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
          output: { type: 'text', value: invalidText },
        },
      ],
    },
  ]

  const result = await compileProviderSendRequest(
    {
      sessionId: 'session-provider-surrogates',
      rawHistoryMessages: history,
      phase: 'stream',
      turn: 2,
      model: 'gpt-5.4',
      systemPrompt: 'system',
      toolPayloadReferenceBudgetChars: 8_000,
      skipUserTextPersistence: true,
    },
    new ProviderRequestCompiler()
  )

  const providerJson = JSON.stringify(result.providerMessages)

  assert.doesNotMatch(providerJson, /\\ud800/i)
  assert.match(providerJson, /broken-�-text/)
})
