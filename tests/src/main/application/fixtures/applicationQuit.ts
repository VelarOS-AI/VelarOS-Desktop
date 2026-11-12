import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'

import { mock } from 'bun:test'

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

const windowClosed = deferred()
const closeStarted = deferred()
const resources = deferred()
const resourceStarted = deferred()
const logs = deferred()
const logStarted = deferred()
const prevented: boolean[] = []
const failures: unknown[] = []
const closeFailure = process.argv[2] === 'close-failure' ? new Error('window close failed') : null
let releasedLocks = 0
let disposedResources = 0
let disposedLogs = 0
let closeAttempts = 0
const app = Object.assign(new EventEmitter(), {
  requestSingleInstanceLock: () => true,
  whenReady: async () => undefined,
  quit: () => {
    const event = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true } }
    app.emit('before-quit', event)
    prevented.push(event.defaultPrevented)
    if (!event.defaultPrevented) app.emit('will-quit')
  },
  exit: () => assert.fail('正常退出不能走硬退出'),
})
app.on('will-quit', () => { releasedLocks++ })

void mock.module('electron', () => ({ app }))
void mock.module('@velaros-ai/velaros/core', () => ({
  Log: {
    tag: () => ({ caught: (_message: string, error: unknown) => failures.push(error) }),
    dispose: async () => {
      disposedLogs++
      logStarted.resolve()
      await logs.promise
    },
  },
}))
void mock.module('@velaros-ai/velaros/core/platform', () => ({
  currentPlatform: { handleAllWindowsClosed: (quit: () => void) => quit() },
}))
const { createApplication } = await import('../../../../../src/main/bootstrap/runtime/ApplicationRuntime')
const application = createApplication({
  prepareBeforeReady: () => undefined,
  prepareAfterReady: () => undefined,
  acquireStorage: () => true,
  commitStorage: () => undefined,
  prepareWindows: () => undefined,
  openMainWindow: async () => undefined,
  focusMainWindow: async () => undefined,
  closeMainWindow: async () => {
    closeAttempts++
    closeStarted.resolve()
    await windowClosed.promise
    if (closeFailure) throw closeFailure
    app.emit('window-all-closed')
  },
  createServices: () => ({
    warmup: async () => undefined,
    registerHandlers: () => undefined,
    disposeAsync: async () => {
      disposedResources++
      resourceStarted.resolve()
      await resources.promise
    },
  }),
})
assert.equal(await application.start(), 'ready')
app.quit()
app.quit()
process.emit('SIGTERM')
const completion = application.shutdown()
assert.equal(application.shutdown(), completion)
await closeStarted.promise
assert.equal(closeAttempts, 1)
assert.equal(application.isShuttingDown, true)
assert.equal(application.canOpenWindows, false)
assert.equal(disposedResources, 0)
assert.equal(releasedLocks, 0)

windowClosed.resolve()
await resourceStarted.promise
assert.equal(disposedResources, 1)
assert.equal(disposedLogs, 0)
assert.equal(releasedLocks, 0)
assert.deepEqual(failures, closeFailure ? [closeFailure] : [])
resources.resolve()
await logStarted.promise
assert.equal(disposedLogs, 1)
app.quit()
assert.equal(releasedLocks, 0)
assert.ok(prevented.every(Boolean))
logs.resolve()
await completion
assert.equal(closeAttempts, 1)
assert.equal(disposedResources, 1)
assert.equal(disposedLogs, 1)
assert.equal(prevented.at(-1), false)
assert.equal(releasedLocks, 1)
process.stdout.write('graceful shutdown ordering verified\n')
