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
})
