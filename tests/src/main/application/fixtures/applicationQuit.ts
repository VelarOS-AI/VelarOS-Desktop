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
const logs = deferred()
const logStarted = deferred()
const prevented: boolean[] = []
let releasedLocks = 0
let disposedResources = 0
let disposedLogs = 0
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
void mock.module('@velaros-ai/core', () => ({
  Log: {
    tag: () => ({ caught: () => assert.fail('清理不应报错') }),
    dispose: async () => {
      disposedLogs++
      logStarted.resolve()
      await logs.promise
    },
  },
}))
void mock.module('@velaros-ai/core/platform', () => ({
  currentPlatform: { handleAllWindowsClosed: (quit: () => void) => quit() },
}))
const { createApplication } = await import('../../../../../src/main/bootstrap/runtime/ApplicationRuntime')
const application = createApplication({
  development: true,
  prepareBeforeReady: () => undefined,
  prepareAfterReady: () => undefined,
  acquireStorage: () => true,
  commitStorage: () => undefined,
  prepareWindows: () => undefined,
  openMainWindow: async () => undefined,
  focusMainWindow: async () => undefined,
  createServices: () => ({
    warmup: async () => undefined,
    registerHandlers: () => undefined,
    disposeAsync: async () => {
      disposedResources++
      await resources.promise
    },
  }),
})
assert.equal(await application.start(), 'ready')
app.quit()
app.quit()
process.emit('SIGTERM')
const completion = application.shutdown(0)
assert.equal(application.shutdown(0), completion)
await Promise.resolve()
assert.equal(disposedResources, 1)
assert.deepEqual(prevented, [true, true])
assert.equal(releasedLocks, 0)
assert.equal(disposedLogs, 0)
resources.resolve()
await logStarted.promise
app.quit()
assert.deepEqual(prevented, [true, true, true])
assert.equal(releasedLocks, 0)
logs.resolve()
await completion
assert.equal(disposedResources, 1)
assert.equal(disposedLogs, 1)
assert.deepEqual(prevented, [true, true, true, false])
assert.equal(releasedLocks, 1)
process.stdout.write('graceful shutdown ordering verified\n')
