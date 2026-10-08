// 用途：开发重启先让 Electron 主进程收尾，renderer 保持存活到退出或超时。
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'

import { stopElectron, terminateStaleElectronProcess } from '../../../scripts/dev/devFast.mjs'

test('a stale instance receives SIGTERM only in its main process', (t) => {
  const signals = []
  t.mock.method(process, 'kill', (pid, signal) => {
    signals.push([pid, signal])
    return true
  })
  terminateStaleElectronProcess(4321)
  assert.deepEqual(signals, [[4321, 'SIGTERM']])
})

for (const graceful of [true, false]) {
  test(`Electron shutdown preserves its renderer until ${graceful ? 'main closes' : 'the timeout'}`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const signals = []
    const child = Object.assign(new EventEmitter(), {
      pid: 4321,
      exitCode: null,
      signalCode: null,
      kill(signal) {
        signals.push(['main', signal])
        if (signal === 'SIGKILL') {
          child.signalCode = signal
          child.emit('close')
        }
        return true
      },
    })
    t.mock.method(process, 'kill', (pid, signal) => {
      signals.push([pid, signal])
      if (!graceful) {
        child.signalCode = signal
        child.emit('close')
      }
      return true
    })
    const completion = stopElectron(child)
    assert.deepEqual(signals, [['main', 'SIGTERM']])
    if (graceful) {
      child.exitCode = 0
      child.emit('close')
    } else {
      t.mock.timers.tick(4999)
      await Promise.resolve()
      assert.deepEqual(signals, [['main', 'SIGTERM']])
      t.mock.timers.tick(1)
    }
    await completion
    assert.deepEqual(signals, [
      ['main', 'SIGTERM'],
      ...(process.platform === 'win32'
        ? graceful
          ? []
          : [['main', 'SIGKILL']]
        : [[-4321, 'SIGKILL']]),
    ])
  })
}
