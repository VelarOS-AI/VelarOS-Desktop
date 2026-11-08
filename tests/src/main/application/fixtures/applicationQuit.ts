import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'

import { mock } from 'bun:test'

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const resources = deferred()
const resourceStarted = deferred()
const logs = deferred()
const logStarted = deferred()
const prevented: boolean[] = []
let releasedLocks = 0
let disposedResources = 0
let disposedLogs = 0
let allowClose = false
let closeAttempts = 0
let closeFailure: Nullable<Error> = null
const app = Object.assign(new EventEmitter(), {
  requestSingleInstanceLock: () => true,
  whenReady: async () => undefined,
  quit: () => {
    const event = {
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true
      },
    }
    app.emit('before-quit', event)
    prevented.push(event.defaultPrevented)
    if (!event.defaultPrevented) app.emit('will-quit')
  },
  exit: () => assert.fail('正常退出不能走硬退出'),
})
app.on('will-quit', () => {
  releasedLocks++
})

// 模块替身仅驻留本子进程，实际生命周期类与事件分发按生产顺序运行。
void mock.module('electron', () => ({ app }))
void mock.module('@velaros-ai/velaros/core', () => ({
  Log: {
    tag: () => ({ caught: () => assert.fail('清理不应报错') }),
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
    if (closeFailure) throw closeFailure
    if (allowClose) app.emit('window-all-closed')
    return allowClose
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
const cancelled = application.shutdown()
assert.equal(application.shutdown(), cancelled)
await cancelled
assert.equal(application.isShuttingDown, false)
assert.equal(application.canOpenWindows, true)
assert.equal(disposedResources, 0)
assert.equal(disposedLogs, 0)
assert.equal(releasedLocks, 0)
process.emit('SIGTERM')
await application.shutdown()
assert.equal(application.isShuttingDown, false)
assert.equal(closeAttempts, 2)
assert.equal(disposedResources, 0)
closeFailure = new Error('window close failed')
await assert.rejects(application.shutdown(), closeFailure)
assert.equal(application.isShuttingDown, false)
assert.equal(application.canOpenWindows, true)
assert.equal(disposedResources, 0)
assert.equal(disposedLogs, 0)
assert.equal(releasedLocks, 0)
closeFailure = null
allowClose = true
app.quit()
app.quit()
process.emit('SIGTERM')
const completion = application.shutdown(0)
assert.equal(application.shutdown(0), completion)
await resourceStarted.promise
assert.equal(disposedResources, 1)
assert.deepEqual(prevented, [true, true, true, true])
assert.equal(closeAttempts, 4)
assert.equal(releasedLocks, 0)
assert.equal(disposedLogs, 0)
resources.resolve()
await logStarted.promise
app.quit()
assert.deepEqual(prevented, [true, true, true, true, true])
assert.equal(releasedLocks, 0)
logs.resolve()
await completion
assert.equal(disposedResources, 1)
assert.equal(disposedLogs, 1)
assert.deepEqual(prevented, [true, true, true, true, true, false])
assert.equal(releasedLocks, 1)
process.stdout.write('graceful shutdown ordering verified\n')
