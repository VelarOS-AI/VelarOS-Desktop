/**
 * @test-meta
 * title: 浏览器会话操作队列
 * summary: 主进程 · 基础设施浏览器基础设施：浏览器会话操作队列的会话、页面与自动化行为。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { BrowserSessionActionQueue } from '@velaros/browser-runtime'

function nextTick(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0)
  })
}

test('BrowserSessionActionQueue serializes actions for the same session', async () => {
  const queue = new BrowserSessionActionQueue()
  const events: string[] = []
  let releaseFirst: (() => void) | undefined

  const first = queue.run('session-a', async () => {
    events.push('first-start')
    await new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    events.push('first-end')
    return 1
  })
  const second = queue.run('session-a', async () => {
    events.push('second-start')
    return 2
  })

  await nextTick()
  assert.deepEqual(events, ['first-start'])

  releaseFirst?.()
  assert.equal(await first, 1)
  assert.equal(await second, 2)
  assert.deepEqual(events, ['first-start', 'first-end', 'second-start'])
})

test('BrowserSessionActionQueue allows independent sessions to run concurrently', async () => {
  const queue = new BrowserSessionActionQueue()
  const events: string[] = []
  let releaseFirst: (() => void) | undefined

  const first = queue.run('session-a', async () => {
    events.push('session-a-start')
    await new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
  })
  const second = queue.run('session-b', async () => {
    events.push('session-b-start')
  })

  await nextTick()
  assert.deepEqual(events, ['session-a-start', 'session-b-start'])

  releaseFirst?.()
  await first
  await second
})

test('BrowserSessionActionQueue continues after a failed action', async () => {
  const queue = new BrowserSessionActionQueue()

  await assert.rejects(
    queue.run('session-a', async () => {
      throw new Error('boom')
    }),
    /boom/
  )

  await assert.doesNotReject(queue.run('session-a', async () => 1))
})

test('BrowserSessionActionQueue serializes read-only work for the same session', async () => {
  const queue = new BrowserSessionActionQueue()
  const events: string[] = []
  let releaseWrite: (() => void) | undefined

  const write = queue.run('session-a', async () => {
    events.push('write-start')
    await new Promise<void>((resolve) => {
      releaseWrite = resolve
    })
    events.push('write-end')
  })
  const read = queue.runReadOnly('session-a', async () => {
    events.push('read-start')
    return 'state'
  })

  await nextTick()
  assert.deepEqual(events, ['write-start'])

  releaseWrite?.()
  await write
  assert.equal(await read, 'state')
  assert.deepEqual(events, ['write-start', 'write-end', 'read-start'])
})
