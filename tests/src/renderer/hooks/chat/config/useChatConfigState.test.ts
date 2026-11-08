import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import type { ChatConfig } from '@velaros/ipc'

import { Result } from '@velaros-ai/velaros/core/result'

import { DefaultChatConfig } from '@shared/constants/config'
import type { UseChatConfigReturn } from '@/hooks/chat/config/chatConfig.shared'
import { normalizeChatConfig, serializeChatConfig } from '@/hooks/chat/config/chatConfig.shared'
import { useChatConfigState } from '@/hooks/chat/config/useChatConfigState'
import { rendererIpc } from '@/ipc'

void test('refresh waits for the system provider directory before reading or normalizing chat config', async (t) => {
  const load = t.mock.method(rendererIpc.settings, 'getChatConfig', async () =>
    Result.ok(DefaultChatConfig)
  )
  const save = t.mock.method(rendererIpc.settings, 'setChatConfig', async (config: ChatConfig) =>
    Result.ok(config)
  )
  t.after(() => t.mock.restoreAll())

  let captured: UseChatConfigReturn | undefined
  function Capture({ ready }: { ready: boolean }) {
    captured = useChatConfigState({
      providerRuntimeConfigsReady: ready,
      providerRuntimeConfigs: [],
      openRouter: { useFreeModelsForDebug: false },
      setOpenRouterConfig: async () => Result.ok(undefined),
      t: (key) => key,
    })
    return null
  }

  renderToString(createElement(Capture, { ready: false }))
  assert.ok(captured)
  assert.equal(captured.config, null)
  await captured.refresh()
  assert.equal(load.mock.callCount(), 0)
  assert.equal(save.mock.callCount(), 0)

  renderToString(createElement(Capture, { ready: true }))
  await captured.refresh()
  assert.equal(load.mock.callCount(), 1)
  assert.equal(save.mock.callCount(), 0)
})

void test('chat selection persistence sends no service credentials and is unchanged by credential rotation', async (t) => {
  const writes: unknown[] = []
  t.mock.method(rendererIpc.settings, 'setChatConfig', async (config: ChatConfig) => {
    writes.push(config)
    return Result.ok(config)
  })
  t.after(() => t.mock.restoreAll())
  const runtime = {
    provider: 'openai' as const,
    enabled: true,
    apiKey: 'old-key',
    baseURL: 'https://old.example/v1',
    defaultModel: 'gpt-5',
  }
  const selection = { provider: runtime.provider, model: runtime.defaultModel }
  assert.deepEqual(normalizeChatConfig(selection, [runtime]), selection)
  assert.equal(
    serializeChatConfig(
      normalizeChatConfig(selection, [
        { ...runtime, apiKey: 'new-key', baseURL: 'https://new.example/v1' },
      ])
    ),
    serializeChatConfig(selection)
  )
  let captured: UseChatConfigReturn | undefined
  function Capture() {
    captured = useChatConfigState({
      providerRuntimeConfigsReady: true,
      providerRuntimeConfigs: [runtime],
      openRouter: { useFreeModelsForDebug: false },
      setOpenRouterConfig: async () => Result.ok(undefined),
      t: (key) => key,
    })
    return null
  }
  renderToString(createElement(Capture))
  assert.ok(captured)
  await captured.replaceConfig(selection)
  assert.deepEqual(writes, [selection])
})

void test('a provider awaiting registration or removed from the product is never replaced in the view', () => {
  for (const provider of ['fixture-pending', 'ollama', 'lmstudio', 'airjelly']) {
    const selection = { provider: provider as ChatConfig['provider'], model: 'chosen-model' }
    assert.deepEqual(normalizeChatConfig(selection), selection)
  }
})
