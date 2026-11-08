import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { setImmediate } from 'node:timers/promises'

import { mock } from 'bun:test'

const scenario = process.argv[2]
const ready = Promise.withResolvers<void>()
const warmup = Promise.withResolvers<void>()
const opened = Promise.withResolvers<void>()
const order: string[] = []
const errors: string[] = []
let disposed = 0
let focused = 0
let exitCode: number | undefined
const app = Object.assign(new EventEmitter(), {
  requestSingleInstanceLock: () => {
    order.push('lock')
    return scenario !== 'secondary'
  },
  whenReady: () => ready.promise,
  quit: () => {
    const event = {
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true
      },
    }
    app.emit('before-quit', event)
    if (!event.defaultPrevented) {
      order.push('quit')
      exitCode = 0
      app.emit('will-quit')
    }
  },
  exit: (code: number) => {
    order.push('exit')
    exitCode = code
  },
})

// 每个场景运行在独立子进程，Electron 替身不会影响其他真实包测试。
void mock.module('electron', () => ({ app }))
void mock.module('@velaros-ai/velaros/core', () => ({
  Log: {
    tag: () => ({ caught: (message: string) => errors.push(message) }),
    dispose: async () => {
      order.push('logs')
      if (scenario === 'cleanup-failed') throw new Error('log failure')
    },
  },
}))
void mock.module('@velaros-ai/velaros/core/platform', () => ({
  currentPlatform: { handleAllWindowsClosed: () => undefined },
}))

const { createApplication } = await import('../../../../../src/main/bootstrap/runtime/ApplicationRuntime')
const application = createApplication({
  prepareBeforeReady: () => {
    order.push('prepare')
    if (scenario === 'prepare-failed') throw new Error('preparation failed')
  },
  acquireStorage: () => {
    order.push('storage')
    return scenario !== 'blocked'
  },
  prepareAfterReady: () => {
    order.push('ready')
  },
  createServices: () => {
    order.push('services')
    return {
      warmup: () => {
        order.push('warmup')
        return warmup.promise
      },
      registerHandlers: () => {
        order.push('handlers')
      },
      disposeAsync: async () => {
        disposed++
        order.push('dispose-start')
        await warmup.promise.catch(() => undefined)
        order.push('dispose-done')
        if (scenario === 'cleanup-failed') throw new Error('resource failure')
      },
    }
  },
  commitStorage: () => {
    order.push('commit')
  },
  prepareWindows: () => {
    order.push('window-handlers')
  },
  openMainWindow: async () => {
    assert.equal(application.canOpenWindows, true)
    order.push('window')
    await opened.promise
  },
  focusMainWindow: async () => {
    focused++
    order.push('focus')
  },
  closeMainWindow: async () => true,
})

const startup = application.start()
assert.equal(application.start(), startup)
assert.equal(application.canOpenWindows, false)

if (['secondary', 'blocked', 'prepare-failed'].includes(scenario!)) {
  assert.equal(
    await startup,
    {
      secondary: 'secondary-instance',
      blocked: 'blocked',
      'prepare-failed': 'failed',
    }[scenario!]
  )
  assert.deepEqual(
    order,
    {
      secondary: ['prepare', 'lock', 'logs', 'quit'],
      blocked: ['prepare', 'lock', 'storage', 'logs', 'exit'],
      'prepare-failed': ['prepare', 'logs', 'exit'],
    }[scenario!]
  )
  assert.equal(exitCode, scenario === 'secondary' ? 0 : 1)
  assert.equal(disposed, 0)
} else {
  assert.deepEqual(order, ['prepare', 'lock', 'storage'])
  app.emit('second-instance')
  app.emit('second-instance')
  ready.resolve()
  await setImmediate()
  assert.deepEqual(order, ['prepare', 'lock', 'storage', 'ready', 'services', 'warmup'])
  assert.equal(application.canOpenWindows, false)
  assert.equal(focused, 0)
  app.emit('second-instance')

  if (scenario === 'stopping' || scenario === 'escalation') {
    const shutdown = application.shutdown()
    assert.equal(application.shutdown(), shutdown)
    assert.equal(application.isShuttingDown, true)
    await setImmediate()
    assert.equal(exitCode, undefined)
    assert.equal(disposed, 1)
    assert.equal(order.includes('logs'), false)
    if (scenario === 'escalation') warmup.reject(new Error('warmup failed while stopping'))
    else warmup.resolve()
    assert.equal(await startup, scenario === 'stopping' ? 'stopped' : 'failed')
    await shutdown
    assert.equal(exitCode, scenario === 'stopping' ? 0 : 1)
  } else if (scenario === 'warmup-failed') {
    warmup.reject(new Error('warmup failed'))
    assert.equal(await startup, 'failed')
    assert.equal(disposed, 1)
    assert.equal(exitCode, 1)
  } else {
    warmup.resolve()
    await setImmediate()
    assert.deepEqual(order.slice(6), ['handlers', 'commit', 'window-handlers', 'window'])
    assert.equal(focused, 0, 'second instance must wait for the renderer as well')
    opened.resolve()
    assert.equal(await startup, 'ready')
    await setImmediate()
    assert.equal(focused, 1, 'coalesce requests received during startup')
    assert.equal(application.canOpenWindows, true)
    const shutdown = application.shutdown()
    assert.equal(application.canOpenWindows, false)
    await shutdown
    assert.equal(exitCode, 0)
    assert.deepEqual(order.slice(-4), ['dispose-start', 'dispose-done', 'logs', 'quit'])
    if (scenario === 'cleanup-failed') assert.equal(errors.length, 2)
  }
  if (['stopping', 'warmup-failed', 'escalation'].includes(scenario!)) {
    for (const step of ['handlers', 'commit', 'window-handlers', 'window', 'focus'])
      assert.equal(order.includes(step), false, step)
  }
}
assert.equal(application.canOpenWindows, false)
const previousFocus = focused
app.emit('second-instance')
await setImmediate()
assert.equal(focused, previousFocus)
process.stdout.write('application startup verified\n')
