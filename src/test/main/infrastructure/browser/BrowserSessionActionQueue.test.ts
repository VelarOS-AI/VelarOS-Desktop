import assert from 'node:assert/strict'
import test from 'node:test'
import { BrowserSessionActionQueue } from '../../../../main/infrastructure/browser/BrowserSessionActionQueue'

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
