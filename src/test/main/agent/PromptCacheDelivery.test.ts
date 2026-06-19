/**
 * @test-meta
 * title: 系统提示词缓存断点下发
 * summary: 主进程 · 智能体提示词：系统提示词稳定/动态分块下发与 provider-neutral 缓存断点。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  buildSystemPromptDelivery,
  markLatestUserMessagePromptCacheBreakpoint,
  mergeSessionPromptCacheProviderOptions,
  PromptCacheMinStableSystemChars,
} from '@velaros/agent-runtime'
import { applyPromptCacheCallOptions } from '@velaros/model-runtime'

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

function readVelarosPromptCacheKey(providerOptions: unknown): unknown {
  const velaros = (providerOptions as { velaros?: { promptCacheKey?: unknown } } | undefined)
    ?.velaros
  return velaros?.promptCacheKey
}

const stableBody = 'STABLE '.repeat(Math.ceil(PromptCacheMinStableSystemChars / 7) + 10)

test('buildSystemPromptDelivery 在稳定层足够大时拆出可缓存的稳定块与动态块', () => {
  const dynamicBody = '\n<layer name="dynamic" cache="0">now</layer>\n</sp>'
  const systemPrompt = `${stableBody}${dynamicBody}`
  const stableCutoff = stableBody.length

  const delivery = buildSystemPromptDelivery(systemPrompt, stableCutoff)

  assert.equal(delivery.system, undefined)
  assert.equal(delivery.leadingMessages.length, 2)
  const [stable, dynamic] = delivery.leadingMessages
  assert.equal(stable?.role, 'system')
  assert.equal(stable?.content, stableBody)
  assert.deepEqual(readVelarosPromptCacheBreakpoint(stable), { type: 'ephemeral' })
  assert.equal(dynamic?.content, dynamicBody)
  assert.equal(readVelarosPromptCacheBreakpoint(dynamic), undefined)
  // 两块拼回必须与原始系统提示词逐字一致，模型看到的内容不变。
  assert.equal(
    delivery.leadingMessages.map((message) => message.content).join(''),
    systemPrompt
  )
})

test('buildSystemPromptDelivery 无动态层时整段系统提示词作为单个可缓存块', () => {
  const systemPrompt = stableBody
  const delivery = buildSystemPromptDelivery(systemPrompt, systemPrompt.length)

  assert.equal(delivery.system, undefined)
  assert.equal(delivery.leadingMessages.length, 1)
  assert.deepEqual(
    readVelarosPromptCacheBreakpoint(delivery.leadingMessages[0]),
    { type: 'ephemeral' }
  )
})

test('buildSystemPromptDelivery 缺省 stableCutoff 时退回原样顶层 system 下发', () => {
  const systemPrompt = `${stableBody}dynamic`
  const delivery = buildSystemPromptDelivery(systemPrompt, null)

  assert.equal(delivery.system, systemPrompt)
  assert.equal(delivery.leadingMessages.length, 0)
})

test('buildSystemPromptDelivery 稳定块过小时不打断点，原样下发', () => {
  const systemPrompt = 'tiny stable\n<layer name="dynamic">x</layer>'
  const delivery = buildSystemPromptDelivery(systemPrompt, 'tiny stable'.length)

  assert.equal(delivery.system, systemPrompt)
  assert.equal(delivery.leadingMessages.length, 0)
})

test('buildSystemPromptDelivery 对越界 stableCutoff 收敛到字符串长度', () => {
  const systemPrompt = stableBody
  const delivery = buildSystemPromptDelivery(systemPrompt, systemPrompt.length + 10_000)

  assert.equal(delivery.leadingMessages.length, 1)
  assert.equal(delivery.leadingMessages[0]?.content, systemPrompt)
})

test('mergeSessionPromptCacheProviderOptions 注入稳定 session 级 OpenAI prompt cache key', () => {
  const providerOptions = mergeSessionPromptCacheProviderOptions(
    {
      providerOptions: {
        anthropic: { cacheControl: { type: 'ephemeral' } },
        openai: { reasoningEffort: 'medium' },
      },
    },
    'session/cache:key-1'
  )

  const openai = providerOptions?.openai as Record<string, unknown> | undefined
  assert.equal(openai?.reasoningEffort, 'medium')
  assert.match(
    String(readVelarosPromptCacheKey(providerOptions)),
    /^session-session-cache-key-1-[a-f0-9]{8}$/
  )
  assert.deepEqual(providerOptions?.anthropic, { cacheControl: { type: 'ephemeral' } })
})

test('mergeSessionPromptCacheProviderOptions keeps an explicit OpenAI prompt cache key', () => {
  const providerOptions = mergeSessionPromptCacheProviderOptions(
    {
      providerOptions: {
        openai: {
          promptCacheKey: 'explicit-cache-key',
          reasoningEffort: 'low',
        },
      },
    },
    'session/cache:key-2'
  )

  const openai = providerOptions?.openai as Record<string, unknown> | undefined
  assert.equal(openai?.promptCacheKey, 'explicit-cache-key')
  assert.equal(openai?.reasoningEffort, 'low')
})

test('markLatestUserMessagePromptCacheBreakpoint marks only the latest user boundary', () => {
  const messages = [
    { role: 'user', content: 'first user' },
    { role: 'assistant', content: 'assistant' },
    {
      role: 'user',
      content: 'latest user',
      providerOptions: { openai: { promptCacheKey: 'keep-me' } },
    },
  ] as const

  const marked = markLatestUserMessagePromptCacheBreakpoint(messages)

  assert.equal(marked.length, messages.length)
  assert.equal(readVelarosPromptCacheBreakpoint(marked[0]), undefined)
  assert.deepEqual(readVelarosPromptCacheBreakpoint(marked[2]), { type: 'ephemeral' })
  assert.deepEqual(
    (marked[2] as { providerOptions?: { openai?: unknown } }).providerOptions?.openai,
    { promptCacheKey: 'keep-me' }
  )
  assert.equal(
    (messages[2] as { providerOptions?: { anthropic?: unknown } }).providerOptions?.anthropic,
    undefined
  )
  assert.equal(readAnthropicCacheControl(marked[2]), undefined)
})

test('markLatestUserMessagePromptCacheBreakpoint removes stale user cache boundaries', () => {
  const messages = [
    {
      role: 'user',
      content: 'old user',
      providerOptions: {
        anthropic: {
          cacheControl: { type: 'ephemeral' },
          traceId: 'keep-anthropic-option',
        },
        openai: { promptCacheKey: 'old-openai-key' },
      },
    },
    { role: 'assistant', content: 'assistant' },
    { role: 'user', content: 'latest user' },
  ] as const

  const marked = markLatestUserMessagePromptCacheBreakpoint(messages)

  assert.equal(readAnthropicCacheControl(marked[0]), undefined)
  assert.deepEqual(
    (marked[0] as { providerOptions?: { anthropic?: unknown } }).providerOptions?.anthropic,
    { traceId: 'keep-anthropic-option' }
  )
  assert.deepEqual(
    (marked[0] as { providerOptions?: { openai?: unknown } }).providerOptions?.openai,
    { promptCacheKey: 'old-openai-key' }
  )
  assert.deepEqual(readVelarosPromptCacheBreakpoint(marked[2]), { type: 'ephemeral' })
  assert.deepEqual(readAnthropicCacheControl(messages[0]), { type: 'ephemeral' })
})

test('applyPromptCacheCallOptions 在 model-runtime 翻译 provider wire 字段', () => {
  const callOptions = applyPromptCacheCallOptions({
    prompt: [
      {
        role: 'user',
        content: [{ type: 'text', text: 'latest user' }],
        providerOptions: {
          velaros: { promptCacheBreakpoint: { type: 'ephemeral' } },
          openai: { traceId: 'keep-openai-message-option' },
        },
      },
    ],
    providerOptions: {
      velaros: { promptCacheKey: 'session-cache-key' },
      openai: { reasoningEffort: 'medium' },
    },
  } as any)

  const providerOptions = callOptions.providerOptions as Record<string, any>
  const message = (callOptions.prompt as any[])[0]

  assert.equal(providerOptions.velaros, undefined)
  assert.equal(providerOptions.openai.reasoningEffort, 'medium')
  assert.equal(providerOptions.openai.promptCacheKey, 'session-cache-key')
  assert.equal(message.providerOptions.velaros, undefined)
  assert.deepEqual(message.providerOptions.anthropic.cacheControl, { type: 'ephemeral' })
  assert.deepEqual(message.providerOptions.openai, { traceId: 'keep-openai-message-option' })
})
