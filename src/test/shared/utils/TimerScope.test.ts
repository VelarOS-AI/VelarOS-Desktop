/**
 * @test-meta
 * title: 工具函数模块
 * summary: 共享 · 工具函数：验证本模块的核心行为与回归场景。
 * area: shared
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { type TimerHost, TimerScope } from '@velaros/core/utils/TimerScope'

class FakeTimerHost implements TimerHost {
  private nextHandle = 1
  readonly frames = new Map<number, (time: number) => void>()
  readonly intervals = new Map<number, () => void>()
  readonly timeouts = new Map<number, () => void>()

  public setTimeout(callback: () => void): number {
    const handle = this.nextHandle
    this.nextHandle += 1
    this.timeouts.set(handle, callback)
    return handle
  }

  public clearTimeout(handle: unknown): void {
    this.timeouts.delete(Number(handle))
  }

  public setInterval(callback: () => void): number {
    const handle = this.nextHandle
    this.nextHandle += 1
    this.intervals.set(handle, callback)
    return handle
  }

  public clearInterval(handle: unknown): void {
    this.intervals.delete(Number(handle))
  }

  public requestAnimationFrame(callback: (time: number) => void): number {
    const handle = this.nextHandle
    this.nextHandle += 1
    this.frames.set(handle, callback)
    return handle
  }

  public cancelAnimationFrame(handle: number): void {
    this.frames.delete(handle)
  }

  public runTimeout(handle: number): void {
    const callback = this.timeouts.get(handle)
    this.timeouts.delete(handle)
    callback?.()
  }

  public runAllTimeouts(): void {
    for (const handle of [...this.timeouts.keys()]) {
      this.runTimeout(handle)
    }
  }

  public runInterval(handle: number): void {
    this.intervals.get(handle)?.()
  }

  public runFrame(handle: number, time = 16): void {
    const callback = this.frames.get(handle)
    this.frames.delete(handle)
    callback?.(time)
  }
}

test('TimerScope releases one-shot, repeating, and frame tasks together', () => {
  const host = new FakeTimerHost()
  const scope = new TimerScope({ host })
  let timeoutCalls = 0
  let intervalCalls = 0
  let frameCalls = 0

  const timeout = scope.after(10, () => {
    timeoutCalls += 1
  })
  const interval = scope.every(10, () => {
    intervalCalls += 1
  })
  const frame = scope.nextFrame(() => {
    frameCalls += 1
  })

  assert.equal(scope.size, 3)
  scope.dispose()

  host.runTimeout(timeout.id)
  host.runInterval(interval.id)
  host.runFrame(frame.id)

  assert.equal(timeoutCalls, 0)
  assert.equal(intervalCalls, 0)
  assert.equal(frameCalls, 0)
  assert.equal(scope.size, 0)
})

test('TimerScope child scope follows parent disposal', () => {
  const host = new FakeTimerHost()
  const parent = new TimerScope({ host })
  const child = parent.child('operation')
  let calls = 0

  const lease = child.after(10, () => {
    calls += 1
  })

  parent.dispose()
  host.runTimeout(lease.id)

  assert.equal(calls, 0)
  assert.equal(child.isDisposed, true)
})

test('TimerScope sleep resolves on delay and rejects when scope is disposed', async () => {
  const host = new FakeTimerHost()
  const scope = new TimerScope({ host })

  const resolvedSleep = scope.sleep(10)
  host.runAllTimeouts()
  await resolvedSleep

  const rejectedSleep = scope.sleep(10)
  scope.dispose()

  await assert.rejects(rejectedSleep, (error) => {
    assert.equal((error as { name?: string }).name, 'AbortError')
    return true
  })
})

test('TimerScope withTimeout rejects with timeout error', async () => {
  const host = new FakeTimerHost()
  const scope = new TimerScope({ host })

  const result = scope.withTimeout(
    10,
    (signal) =>
      new Promise<void>((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
  )

  host.runAllTimeouts()

  await assert.rejects(result, (error) => {
    assert.equal((error as { name?: string }).name, 'TimeoutError')
    return true
  })
  assert.equal(scope.size, 0)
})

test('TimerScope debounced callback flushes the latest call only', () => {
  const host = new FakeTimerHost()
  const scope = new TimerScope({ host })
  const values: string[] = []
  const debounced = scope.debounce(10, (value: string) => {
    values.push(value)
  })

  debounced('first')
  debounced('second')

  assert.equal(debounced.pending, true)
  host.runAllTimeouts()

  assert.deepEqual(values, ['second'])
  assert.equal(debounced.pending, false)
})

test('TimerScope requires native animation frame support', () => {
  const host = new FakeTimerHost()
  const scope = new TimerScope({
    host: {
      clearInterval: host.clearInterval.bind(host),
      clearTimeout: host.clearTimeout.bind(host),
      setInterval: host.setInterval.bind(host),
      setTimeout: host.setTimeout.bind(host),
    },
  })

  assert.throws(() => scope.nextFrame(() => {}), /原生 requestAnimationFrame/)
  assert.equal(host.timeouts.size, 0)
})
