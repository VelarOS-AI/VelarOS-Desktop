import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { describe, test } from 'node:test'

import type { WebContents } from 'electron'

import { VelarHookBridgeReadyRegistry } from './VelarHookBridgeReady'

class FakeWebContents extends EventEmitter {
  public readonly id = 17

  public isDestroyed(): boolean {
    return false
  }
}

void describe('Velar Hook renderer bridge readiness', () => {
  void test('does not reuse readiness from the previous login session', async () => {
    const registry = new VelarHookBridgeReadyRegistry()
    const webContents = new FakeWebContents() as unknown as WebContents

    registry.markReady(webContents.id)
    assert.equal(await registry.waitFor(webContents, 50), true)

    registry.reset()
    let settled = false
    const readiness = registry.waitFor(webContents, 50).then((ready) => {
      settled = true
      return ready
    })
    await Promise.resolve()
    assert.equal(settled, false)

    registry.markReady(webContents.id)
    assert.equal(await readiness, true)
  })

  void test('invalidates an in-flight readiness wait as soon as the session is locked', async () => {
    const registry = new VelarHookBridgeReadyRegistry()
    const webContents = new FakeWebContents() as unknown as WebContents
    const readiness = registry.waitFor(webContents, 5_000)

    registry.reset()

    assert.equal(await readiness, false)
  })
})
