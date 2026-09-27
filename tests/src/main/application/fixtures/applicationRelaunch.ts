import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { setImmediate, setTimeout } from 'node:timers/promises'

import { mock } from 'bun:test'

import { AppError } from '@velaros-ai/core/error'

const scenario = process.argv[2]
const resources = Promise.withResolvers<void>()
const relaunch = Promise.withResolvers<void>()
const failed = Promise.withResolvers<void>()
let attempts = 0
let disposed = 0
let quits = 0
const app = Object.assign(new EventEmitter(), {
  requestSingleInstanceLock: () => true,
  whenReady: async () => undefined,
  relaunch: () => {
    attempts++
    if (scenario === 'failed-retry' && attempts === 1) throw new Error('native relaunch failed')
    relaunch.resolve()
  },
  quit: () => {
    const event = {
      prevented: false,
      preventDefault() {
        this.prevented = true
      },
    }
    app.emit('before-quit', event)
    if (!event.prevented) quits++
  },
  exit: () => assert.fail('relaunch uses graceful shutdown'),
})
void mock.module('electron', () => ({ app }))
void mock.module('@velaros-ai/core', () => ({
  Log: {
    tag: () => ({ info: () => {}, caught: () => failed.resolve() }),
    dispose: async () => {},
  },
}))
void mock.module('@velaros-ai/core/platform', () => ({
  currentPlatform: { handleAllWindowsClosed: () => undefined },
}))
const { createApplication } = await import('../../../../../src/main/bootstrap/runtime/ApplicationRuntime')
const application = createApplication({
  development: scenario !== 'production',
  prepareBeforeReady: () => {},
  prepareAfterReady: () => {},
  acquireStorage: () => true,
  commitStorage: () => {},
  prepareWindows: () => {},
  openMainWindow: async () => {},
  focusMainWindow: async () => {},
  createServices: () => ({
    warmup: async () => {},
    registerHandlers: () => {},
    disposeAsync: async () => {
      disposed++
      await resources.promise
    },
  }),
})
assert.equal(await application.start(), 'ready')
if (scenario === 'production') {
  assert.throws(
    () => application.requestRelaunch('test'),
    (error) => error instanceof AppError && error.code === 'VALIDATION'
  )
  resources.resolve()
  await application.shutdown()
  assert.equal(attempts, 0)
} else if (scenario === 'quit-cancels') {
  application.requestRelaunch('test')
  const closing = application.shutdown()
  assert.throws(
    () => application.requestRelaunch('late'),
    (error) => error instanceof AppError && error.code === 'UNAVAILABLE'
  )
  resources.resolve()
  await closing
  await setTimeout(180)
  assert.equal(attempts, 0)
} else {
  application.requestRelaunch('test')
  application.requestRelaunch('duplicate')
  if (scenario === 'failed-retry') {
    await failed.promise
    assert.equal(application.isShuttingDown, false)
    application.requestRelaunch('retry')
  }
  await relaunch.promise
  await setImmediate()
  assert.equal(attempts, scenario === 'failed-retry' ? 2 : 1)
  assert.equal(disposed, 1)
  assert.equal(quits, 0)
  assert.equal(application.canOpenWindows, false)
  resources.resolve()
  await application.shutdown()
}
assert.equal(disposed, 1)
assert.equal(quits, 1)
process.stdout.write('application relaunch verified\n')
