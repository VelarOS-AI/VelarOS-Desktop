import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createElement } from 'react'
import { renderToString } from 'react-dom/server'

import { Result } from '@velaros-ai/velaros/core/result'

import { DefaultChatConfig } from '@shared/constants/config'
import type { UseChatConfigReturn } from '@/hooks/chat/config/chatConfig.shared'
import { useChatConfigState } from '@/hooks/chat/config/useChatConfigState'
import { rendererIpc } from '@/ipc'

void test('refresh waits for the system provider directory before reading or normalizing chat config', async (t) => {
  const load = t.mock.method(rendererIpc.settings, 'getChatConfig', async () =>
    Result.ok(DefaultChatConfig)
  )
  const save = t.mock.method(rendererIpc.settings, 'setChatConfig', async () =>
    Result.ok(undefined)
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
  await captured.refresh()
  assert.equal(load.mock.callCount(), 0)
  assert.equal(save.mock.callCount(), 0)

  renderToString(createElement(Capture, { ready: true }))
  await captured.refresh()
  assert.equal(load.mock.callCount(), 1)
  assert.equal(save.mock.callCount(), 0)
})
