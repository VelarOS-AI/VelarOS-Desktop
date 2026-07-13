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
  public startCount = 0
  public stopCount = 0

  public async start(): Promise<{ host: string; port: number; url: string }> {
    this.startCount += 1
    return { host: '127.0.0.1', port: 48741, url: 'http://127.0.0.1:48741' }
  }

  public async stop(): Promise<void> {
    this.stopCount += 1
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
  })

  void test('starts only after login, pauses on expiry, and resumes after login', async () => {
    const access = new CloudSessionAccess()
    const scheduler = new FakeScheduler()
    const hookServer = new FakeHookServer()
    const execution = new FakeExecution()
    const endpointEvents: Array<string | null> = []
    const controller = new CloudAuthenticatedRuntimeController({
      access,
      scheduler,
      hookServer,
      execution,
      onHookEndpointChanged: (endpoint) => endpointEvents.push(endpoint?.url ?? null),
    })

    await controller.start()
    assert.equal(scheduler.startCount, 0)
    assert.equal(hookServer.startCount, 0)
    assert.equal(scheduler.pauseCount, 1)
    assert.equal(execution.abortCount, 1)

    access.setAuthenticated(true)
    await controller.waitForIdle()
    assert.equal(scheduler.startCount, 1)
    assert.equal(hookServer.startCount, 1)
    assert.equal(endpointEvents.at(-1), 'http://127.0.0.1:48741')

    access.setAuthenticated(false)
    assert.equal(scheduler.pauseCount, 2)
    assert.equal(execution.abortCount, 2)
    assert.equal(endpointEvents.at(-1), null)
    await controller.waitForIdle()
    assert.equal(hookServer.stopCount, 2)

    access.setAuthenticated(true)
    await controller.waitForIdle()
    assert.equal(scheduler.startCount, 2)
    assert.equal(hookServer.startCount, 2)

    await controller.disposeAsync()
    assert.equal(scheduler.stopCount, 1)
    assert.equal(endpointEvents.at(-1), null)
    assert.equal(hookServer.stopCount, 3)
  })
})
