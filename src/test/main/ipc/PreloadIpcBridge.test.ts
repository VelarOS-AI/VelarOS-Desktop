/**
 * @test-meta
 * title: Preload IPC 白名单
 * summary: Preload · IPC：验证 renderer IPC 桥只转发规范通道且不暴露原始 ipcRenderer。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { IpcChannel } from '@velaros/ipc'

import { createRendererIpcBridge } from '../../../preload/IpcBridge'

function createFakeIpcRenderer() {
  return {
    invokedChannels: [] as string[],
    syncChannels: [] as string[],
    listenerChannels: [] as string[],
    invoke(channel: string): Promise<string> {
      this.invokedChannels.push(channel)
      return Promise.resolve('ok')
    },
    sendSync(channel: string): string {
      this.syncChannels.push(channel)
      return 'ok'
    },
    on(channel: string): typeof this {
      this.listenerChannels.push(channel)
      return this
    },
    once(channel: string): typeof this {
      this.listenerChannels.push(channel)
      return this
    },
    removeListener(): void {},
    send(): void {},
  }
}

test('renderer IPC bridge rejects unknown channels before forwarding', async () => {
  const fake = createFakeIpcRenderer()
  const bridge = createRendererIpcBridge(fake)

  await assert.rejects(() => bridge.invoke('unknown:channel' as never), /未知 IPC channel/)
  assert.throws(() => bridge.sendSync('unknown:channel' as never), /未知 IPC channel/)
  assert.throws(() => bridge.on('unknown:channel' as never, () => undefined), /未知 IPC channel/)
  assert.deepEqual(fake.invokedChannels, [])
  assert.deepEqual(fake.syncChannels, [])
  assert.deepEqual(fake.listenerChannels, [])
})

test('renderer IPC bridge forwards known channels through a narrow wrapper', async () => {
  const fake = createFakeIpcRenderer()
  const bridge = createRendererIpcBridge(fake)

  await bridge.invoke(IpcChannel.App_GetVersion)
  bridge.sendSync(IpcChannel.Chat_SaveSessionStateSync, {} as never)
  const unsubscribe = bridge.on(IpcChannel.Chat_StreamDelta, () => undefined)
  unsubscribe()

  assert.deepEqual(fake.invokedChannels, [IpcChannel.App_GetVersion])
  assert.deepEqual(fake.syncChannels, [IpcChannel.Chat_SaveSessionStateSync])
  assert.deepEqual(fake.listenerChannels, [IpcChannel.Chat_StreamDelta])
  assert.notEqual(bridge, fake)
  assert.equal('removeAllListeners' in bridge, false)
})
