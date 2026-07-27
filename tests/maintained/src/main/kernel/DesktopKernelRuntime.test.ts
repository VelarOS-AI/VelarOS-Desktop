import assert from 'node:assert/strict'
import { test } from 'node:test'

import { DesktopKernelRuntime } from '../../../../../apps/desktop/src/main/kernel/Runtime'

void test('disposes the Desktop Kernel runtime once across async and sync shutdown paths', async () => {
  let clientDisposeCount = 0
  let launcherStopCount = 0
  let releaseClientDispose!: () => void
  const clientDisposeGate = new Promise<void>((resolve) => {
    releaseClientDispose = resolve
  })
  const runtime = Object.create(DesktopKernelRuntime.prototype) as DesktopKernelRuntime
  Object.assign(runtime, {
    connection: {
      started: true,
      client: {
        dispose: async () => {
          clientDisposeCount += 1
          await clientDisposeGate
        },
      },
    },
    launcher: {
      stop: async () => {
        launcherStopCount += 1
      },
      dispose: async () => undefined,
    },
  })

  const asyncShutdown = runtime.dispose()
  const syncShutdown = runtime.dispose()

  assert.strictEqual(syncShutdown, asyncShutdown)
  assert.equal(clientDisposeCount, 1)
  assert.equal(launcherStopCount, 0)

  releaseClientDispose()
  await Promise.all([asyncShutdown, syncShutdown])
  await runtime.dispose()

  assert.equal(clientDisposeCount, 1)
  assert.equal(launcherStopCount, 1)
})
