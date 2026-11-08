/* eslint-disable no-console -- 回归必须调用全部控制台入口，验证捕获与订阅递归隔离。 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  getRuntimeInspectionConsoleEntries,
  installRuntimeInspectionBuffer,
  subscribeRuntimeInspectionConsoleEntries,
} from '../../../../../src/renderer/src/utils/debug/runtimeInspectionBuffer'

void test('captures same-stack console calls without recursively capturing subscriber logs', async () => {
  const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const originalConsole = globalThis.console
  const events = new EventTarget()
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { addEventListener: events.addEventListener.bind(events) },
  })
  const ignore = (): void => {}
  globalThis.console = {
    ...originalConsole,
    debug: ignore,
    info: ignore,
    log: ignore,
    warn: ignore,
    error: ignore,
  }
  try {
    installRuntimeInspectionBuffer()
    const initial = getRuntimeInspectionConsoleEntries()
    let notifications = 0
    const unsubscribe = subscribeRuntimeInspectionConsoleEntries(() => {
      notifications += 1
      console.log('subscriber-recursion')
    })
    console.debug('first')
    console.info('second')
    console.log('third')
    console.warn('fourth')
    console.error('fifth')
    console.log(undefined)
    const failure = new Event('error')
    Object.defineProperty(failure, 'message', { value: 'window failure' })
    events.dispatchEvent(failure)
    assert.equal(getRuntimeInspectionConsoleEntries(), initial)
    await Promise.resolve()
    const published = getRuntimeInspectionConsoleEntries()
    assert.equal(notifications, 1)
    assert.notEqual(published, initial)
    assert.equal(getRuntimeInspectionConsoleEntries(), published)
    assert.deepEqual(
      published.map((entry) => entry.level),
      ['debug', 'info', 'log', 'warn', 'error', 'log', 'exception']
    )
    assert.deepEqual(
      published.map((entry) => entry.message),
      ['first', 'second', 'third', 'fourth', 'fifth', 'undefined', 'window failure']
    )
    unsubscribe()
    console.info('after unsubscribe')
    await Promise.resolve()
    assert.equal(notifications, 1)
    assert.equal(getRuntimeInspectionConsoleEntries().at(-1)?.message, 'after unsubscribe')
    installRuntimeInspectionBuffer()
    console.info('installed once')
    await Promise.resolve()
    assert.equal(
      getRuntimeInspectionConsoleEntries().filter((entry) => entry.message === 'installed once')
        .length,
      1
    )
  } finally {
    globalThis.console = originalConsole
    if (windowDescriptor) Object.defineProperty(globalThis, 'window', windowDescriptor)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})
