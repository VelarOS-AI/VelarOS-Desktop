import assert from 'node:assert/strict'
import { test } from 'node:test'

import { DesktopKernelRuntime } from '../../../../../apps/desktop/src/main/kernel/Runtime'

void test('disposes the Desktop Kernel runtime once across async and sync shutdown paths', async () => {
  let clientDisposeCount = 0
  let daemonDisposeCount = 0
  let releaseClientDispose!: () => void
  const clientDisposeGate = new Promise<void>((resolve) => {
    releaseClientDispose = resolve
  })
  const runtime = Object.create(DesktopKernelRuntime.prototype) as DesktopKernelRuntime
  Object.assign(runtime, {
    descriptor: { endpoint: 'test' },
    client: {
      dispose: async () => {
        clientDisposeCount += 1
        await clientDisposeGate
      },
    },
    daemon: {
      dispose: async () => {
        daemonDisposeCount += 1
      },
    },
  })

  const asyncShutdown = runtime.dispose()
  const syncShutdown = runtime.dispose()

  assert.strictEqual(syncShutdown, asyncShutdown)
  assert.equal(clientDisposeCount, 1)
  assert.equal(daemonDisposeCount, 0)
  assert.equal(Reflect.get(runtime, 'descriptor'), undefined)

  releaseClientDispose()
  await Promise.all([asyncShutdown, syncShutdown])
  await runtime.dispose()

  assert.equal(clientDisposeCount, 1)
  assert.equal(daemonDisposeCount, 1)
})
