import assert from 'node:assert/strict'
import { test } from 'node:test'

import { ExternalAgentBridgeService } from '@plugins/chatgpt/main/runtime/ExternalAgentBridgeService'
import type { ExternalAgentBridgeCredential } from '@plugins/chatgpt/main/storage/ChatGptPluginCredentialStore'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function storedCredential(): ExternalAgentBridgeCredential {
  return {
    schemaVersion: 1,
    token: 'previous-lifecycle-token',
    binding: {
      id: 'previous-lifecycle-device',
      provider: 'chatgpt',
      appVersion: null,
      appEdition: null,
      capabilities: [],
      tabUrl: 'https://chatgpt.com/',
      modelLabel: null,
      providerSnapshot: null,
      connectedAt: 1,
      lastSeenAt: 1,
    },
  }
}

void test('the same bridge instance can pair after the plugin is disabled and enabled again', async () => {
  let available = true
  const service = new ExternalAgentBridgeService({ isAvailable: () => available })
  try {
    const first = await service.startPairing({ scope: 'device' })
    assert.ok(first.pairingCode)
    available = false
    service.dispose()
    available = true
    const second = await service.startPairing({ scope: 'device' })
    assert.ok(second.pairingCode)
    assert.ok(second.endpoint)
  } finally {
    service.dispose()
  }
})

void test('disabling during server startup cancels initialization and keeps the listener closed', async () => {
  let available = true
  const service = new ExternalAgentBridgeService({ isAvailable: () => available })
  try {
    const starting = service.initialize()
    available = false
    service.dispose()
    await assert.rejects(starting, /插件已停用/u)
    const disabled = await service.getStatus('')
    assert.equal(disabled.endpoint, null)
    assert.equal(disabled.phase, 'disabled')
    available = true
    assert.ok((await service.startPairing({ scope: 'device' })).pairingCode)
  } finally {
    service.dispose()
  }
})

void test('credentials from a cancelled initialization cannot overwrite or dispose the next lifecycle', async () => {
  let available = true
  let loadCount = 0
  const loadEntered = deferred<void>()
  const firstLoad = deferred<ExternalAgentBridgeCredential>()
  const service = new ExternalAgentBridgeService({
    isAvailable: () => available,
    credentialStore: {
      load: async () => {
        if (++loadCount !== 1) return null
        loadEntered.resolve()
        return firstLoad.promise
      },
      save: async () => undefined,
      clear: async () => undefined,
    },
  })
  try {
    const starting = service.initialize()
    const cancelled = assert.rejects(starting, /插件已停用/u)
    await loadEntered.promise
    available = false
    service.dispose()
    available = true
    const current = await service.startPairing({ scope: 'device' })
    firstLoad.resolve(storedCredential())
    await cancelled
    const afterLateLoad = await service.getStatus('')
    assert.equal(afterLateLoad.binding, null)
    assert.equal(afterLateLoad.phase, 'pairing')
    assert.equal(afterLateLoad.endpoint, current.endpoint)
    assert.equal(afterLateLoad.pairingCode, current.pairingCode)
  } finally {
    firstLoad.resolve(storedCredential())
    service.dispose()
  }
})
