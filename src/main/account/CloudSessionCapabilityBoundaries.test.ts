import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { AppError } from '@velaros/core/error'
import type { VelarHookCommand } from '@velaros/core/types'

import { CloudSessionAccess } from './CloudSessionAccess'

const runtimeGlobals = globalThis as unknown as {
  Log?: { tag: () => Record<'debug' | 'error' | 'info' | 'warn', () => void> }
}
runtimeGlobals.Log ??= {
  tag: () => ({
    debug: () => undefined,
    error: () => undefined,
    info: () => undefined,
    warn: () => undefined,
  }),
}

void describe('Cloud session capability boundaries', () => {
  void test('rejects manual scheduled-task execution before reading the task store', async () => {
    const { ScheduledTaskService } = await import('../scheduler/ScheduledTaskService')
    const access = new CloudSessionAccess()
    const service = Object.assign(Object.create(ScheduledTaskService.prototype), {
      sessionAccess: access,
    }) as InstanceType<typeof ScheduledTaskService>

    await assert.rejects(
      service.runNow('task-1'),
      (error: unknown) => error instanceof AppError && error.code === 'AUTH'
    )
  })

  void test('rejects hook commands before resolving or dispatching them', async () => {
    const [{ VelarHookCommandGateway }, { VelarHookRuntime }] = await Promise.all([
      import('../hooks/VelarHookCommandGateway'),
      import('../hooks/VelarHookRuntime'),
    ])
    const access = new CloudSessionAccess()
    const gateway = new VelarHookCommandGateway(
      new VelarHookRuntime(),
      {} as ConstructorParameters<typeof VelarHookCommandGateway>[1],
      access
    )

    await assert.rejects(
      gateway.execute({ id: 'command-1', kind: 'list_sessions' } as VelarHookCommand),
      (error: unknown) => error instanceof AppError && error.code === 'AUTH'
    )
  })

  void test('does not let an old Hook request cross logout and relogin during session resolution', async () => {
    const [{ VelarHookCommandGateway }, { VelarHookRuntime }] = await Promise.all([
      import('../hooks/VelarHookCommandGateway'),
      import('../hooks/VelarHookRuntime'),
    ])
    const access = new CloudSessionAccess()
    access.setAuthenticated(true)
    let releaseResolution: (() => void) | undefined
    let markResolutionStarted: (() => void) | undefined
    const resolutionStarted = new Promise<void>((resolve) => {
      markResolutionStarted = resolve
    })
    const waitForResolution = new Promise<void>((resolve) => {
      releaseResolution = resolve
    })
    let dispatchCount = 0
    const gateway = new VelarHookCommandGateway(
      new VelarHookRuntime(),
      {
        resolveSessionId: async () => {
          markResolutionStarted?.()
          await waitForResolution
          return { sessionId: 'member-1', found: true }
        },
        sendTask: async () => {
          dispatchCount += 1
          return { accepted: true }
        },
      } as unknown as ConstructorParameters<typeof VelarHookCommandGateway>[1],
      access
    )

    const execution = gateway.execute({
      id: 'command-race',
      kind: 'send_task',
      sessionId: 'folder-1',
      message: 'do not deliver after logout',
    } as VelarHookCommand)
    await resolutionStarted
    access.setAuthenticated(false)
    access.setAuthenticated(true)
    releaseResolution?.()

    await assert.rejects(
      execution,
      (error: unknown) => error instanceof AppError && error.code === 'AUTH'
    )
    assert.equal(dispatchCount, 0)
  })

  void test('requires adapters to recheck the same lease after their own async waits', async () => {
    const [{ VelarHookCommandGateway }, { VelarHookRuntime }] = await Promise.all([
      import('../hooks/VelarHookCommandGateway'),
      import('../hooks/VelarHookRuntime'),
    ])
    const access = new CloudSessionAccess()
    access.setAuthenticated(true)
    let releaseAdapter: (() => void) | undefined
    let markAdapterStarted: (() => void) | undefined
    const adapterStarted = new Promise<void>((resolve) => {
      markAdapterStarted = resolve
    })
    const waitInAdapter = new Promise<void>((resolve) => {
      releaseAdapter = resolve
    })
    let sideEffectCount = 0
    const gateway = new VelarHookCommandGateway(
      new VelarHookRuntime(),
      {
        resolveSessionId: async () => ({ sessionId: 'member-1', found: true }),
        sendTask: async (
          _command: Extract<VelarHookCommand, { kind: 'send_task' }>,
          authorization: ReturnType<CloudSessionAccess['createLease']>
        ) => {
          markAdapterStarted?.()
          await waitInAdapter
          authorization.assertCurrent()
          sideEffectCount += 1
          return { accepted: true }
        },
      } as unknown as ConstructorParameters<typeof VelarHookCommandGateway>[1],
      access
    )

    const execution = gateway.execute({
      id: 'command-adapter-race',
      kind: 'send_task',
      sessionId: 'folder-1',
      message: 'do not deliver after logout',
    } as VelarHookCommand)
    await adapterStarted
    access.setAuthenticated(false)
    access.setAuthenticated(true)
    releaseAdapter?.()

    await assert.rejects(
      execution,
      (error: unknown) => error instanceof AppError && error.code === 'AUTH'
    )
    assert.equal(sideEffectCount, 0)
  })
})
