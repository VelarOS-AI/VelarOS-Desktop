import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { AppError } from '@velaros/core/error'

import { CloudAuthenticatedRuntimeController } from './CloudAuthenticatedRuntimeController'
import { CloudSessionAccess } from './CloudSessionAccess'

class FakeScheduler {
  public pauseCount = 0
  public startCount = 0
  public stopCount = 0
  public readonly pauseReasons: string[] = []

  public start(): void {
    this.startCount += 1
  }

  public pause(reason?: string): void {
    this.pauseCount += 1
    if (reason) this.pauseReasons.push(reason)
  }

  public stop(): void {
    this.stopCount += 1
  }
}

class FakeHookServer {
  public revokeCount = 0
  public startCount = 0
  public stopCount = 0

  public async start(): Promise<{ host: string; port: number; url: string }> {
    this.startCount += 1
    return { host: '127.0.0.1', port: 48741, url: 'http://127.0.0.1:48741' }
  }

  public async stop(): Promise<void> {
    this.stopCount += 1
  }

  public revokeAuthenticatedConnections(): void {
    this.revokeCount += 1
  }
}

class FakeExecution {
  public abortCount = 0
  public readonly reasons: string[] = []

  public abortAllActive(reason?: string): readonly string[] {
    this.abortCount += 1
    if (reason) this.reasons.push(reason)
    return []
  }
}

void describe('Cloud authenticated main runtime', () => {
  void test('rejects protected capabilities until Cloud has validated the session', () => {
    const access = new CloudSessionAccess()

    assert.equal(access.authenticated, false)
    assert.throws(
      () => access.assertAuthenticated(),
      (error: unknown) => error instanceof AppError && error.code === 'AUTH'
    )

    access.setAuthenticated(true)
    assert.doesNotThrow(() => access.assertAuthenticated())

    const oldLease = access.createLease()
    access.setAuthenticated(false)
    access.setAuthenticated(true)
    assert.throws(
      () => oldLease.assertCurrent(),
      (error: unknown) => error instanceof AppError && error.code === 'AUTH'
    )
  })

  void test('keeps a locked Hook ingress, pauses on expiry, and resumes after login', async () => {
    const access = new CloudSessionAccess()
    const scheduler = new FakeScheduler()
    const hookServer = new FakeHookServer()
    const execution = new FakeExecution()
    const endpointEvents: Array<string | null> = []
    let lockedCount = 0
    const controller = new CloudAuthenticatedRuntimeController({
      access,
      scheduler,
      hookServer,
      execution,
      onHookEndpointChanged: (endpoint) => endpointEvents.push(endpoint?.url ?? null),
      onSessionLocked: () => {
        lockedCount += 1
      },
    })

    await controller.start()
    assert.equal(scheduler.startCount, 0)
    assert.equal(hookServer.startCount, 1)
    assert.equal(hookServer.stopCount, 0)
    assert.equal(hookServer.revokeCount, 2)
    assert.equal(endpointEvents.at(-1), 'http://127.0.0.1:48741')
    assert.equal(scheduler.pauseCount, 1)
    assert.equal(execution.abortCount, 1)
    assert.equal(lockedCount, 1)

    access.setAuthenticated(true)
    await controller.waitForIdle()
    assert.equal(scheduler.startCount, 1)
    assert.equal(hookServer.startCount, 1)
    assert.equal(endpointEvents.at(-1), 'http://127.0.0.1:48741')

    access.setAuthenticated(false)
    assert.equal(scheduler.pauseCount, 2)
    assert.equal(execution.abortCount, 2)
    assert.equal(endpointEvents.at(-1), 'http://127.0.0.1:48741')
    await controller.waitForIdle()
    assert.equal(hookServer.stopCount, 0)
    assert.equal(hookServer.revokeCount, 4)
    assert.equal(lockedCount, 2)

    access.setAuthenticated(true)
    await controller.waitForIdle()
    assert.equal(scheduler.startCount, 2)
    assert.equal(hookServer.startCount, 1)

    await controller.disposeAsync()
    assert.equal(scheduler.stopCount, 1)
    assert.equal(endpointEvents.at(-1), null)
    assert.equal(hookServer.stopCount, 1)
    assert.equal(hookServer.revokeCount, 5)
    assert.equal(lockedCount, 3)
  })
})
