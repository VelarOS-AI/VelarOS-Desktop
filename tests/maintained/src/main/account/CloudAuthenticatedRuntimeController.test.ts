import assert from 'node:assert/strict'
import { test } from 'node:test'

import { CloudAuthenticatedRuntimeController } from '../../../../../apps/desktop/src/main/account/CloudAuthenticatedRuntimeController'
import { CloudSessionAccess } from '../../../../../apps/desktop/src/main/account/CloudSessionAccess'

void test('interrupts authenticated work synchronously before completing session lock cleanup', async () => {
  const calls: string[] = []
  let finishCleanup!: () => void
  const cleanup = new Promise<void>((resolve) => {
    finishCleanup = resolve
  })
  let deferCleanup = false
  const access = new CloudSessionAccess()
  const controller = new CloudAuthenticatedRuntimeController({
    access,
    scheduler: {
      start: () => calls.push('scheduler:start'),
      pause: () => calls.push('scheduler:pause'),
      stop: () => calls.push('scheduler:stop'),
    },
    hookServer: {
      start: async () => ({
        url: 'http://127.0.0.1:43119',
        host: '127.0.0.1',
        port: 43119,
      }),
      revokeAuthenticatedConnections: () => calls.push('hooks:revoke'),
      stop: async () => {
        calls.push('hooks:stop')
      },
    },
    execution: {
      abortAllActive: () => {
        calls.push('execution:abort')
        return []
      },
    },
    onSessionLocked: () => {
      calls.push('session:locked')
      return deferCleanup ? cleanup : undefined
    },
  })

  await controller.start()
  access.setAuthenticated(true)
  await controller.waitForIdle()
  calls.length = 0
  deferCleanup = true

  access.setAuthenticated(false)

  assert.deepEqual(calls, ['hooks:revoke', 'scheduler:pause', 'execution:abort', 'session:locked'])

  let lockCompleted = false
  const lockTransition = access.waitForTransition().then(() => {
    lockCompleted = true
  })
  await Promise.resolve()
  assert.equal(lockCompleted, false)
  finishCleanup()
  await lockTransition
  assert.equal(lockCompleted, true)

  await controller.disposeAsync()
})
