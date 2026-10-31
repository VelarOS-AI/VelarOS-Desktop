import assert from 'node:assert/strict'
import { test } from 'node:test'

import { ConversationTraceQueue } from '@main/application/runtime/ConversationTraceQueue'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

void test('a history batch refreshes run-wide projections once and completes them before the next batch', async () => {
  const log: string[] = []
  let release!: () => void
  const blocked = new Promise<void>((resolve) => {
    release = resolve
  })
  const queue = new ConversationTraceQueue(
    async (turnId) => {
      log.push(turnId)
    },
    async (turnId, final) => {
      log.push(`refresh ${turnId} ${final}`)
      if (!final) await blocked
    }
  )
  const turns = ['old-1', 'old-2', 'current']
  const first = queue.read(turns, false)
  turns.push('late-mutation')
  const last = queue.read(['terminal'], true)
  await sleep(0)
  assert.deepEqual(log, ['old-1', 'old-2', 'current', 'refresh current false'])
  release()
  await Promise.all([first, last])
  assert.deepEqual(log, [
    'old-1',
    'old-2',
    'current',
    'refresh current false',
    'terminal',
    'refresh terminal true',
  ])
  await queue.read([], true)
  assert.equal(log.length, 6)
})

void test('reads run one after another so a slow earlier read never lands after a later one', async () => {
  const log: string[] = []
  const queue = new ConversationTraceQueue(async (turnId, final) => {
    log.push(`start ${turnId}${final ? ' final' : ''}`)
    await sleep(turnId === 'turn-1' ? 30 : 0)
    log.push(`end ${turnId}`)
  })
  await Promise.all([queue.read(['turn-1'], false), queue.read(['turn-2'], true)])
  assert.deepEqual(log, ['start turn-1', 'end turn-1', 'start turn-2 final', 'end turn-2'])
})

void test('the due turns are re-read about once a second, never stacked, until stopped', async () => {
  const reads: string[] = []
  const refreshes: string[] = []
  let release!: () => void
  const blocked = new Promise<void>((resolve) => {
    release = resolve
  })
  const queue = new ConversationTraceQueue(
    async (turnId) => {
      reads.push(turnId)
      await blocked
    },
    async (turnId) => {
      refreshes.push(turnId)
    }
  )
  let due: string[] = []
  queue.watch(() => due)
  queue.watch(() => ['ignored'])
  await sleep(1_100)
  // 没有要重读的回合时什么也不读
  assert.deepEqual(reads, [])
  due = ['turn-1', 'turn-2']
  await sleep(2_100)
  // 第一轮重读还没读完：第二个回合排在它后面，后面的定时也不叠加
  assert.deepEqual(reads, ['turn-1'])
  queue.stop()
  release()
  await sleep(1_100)
  // 已经排进队的那一次照常读完，停下之后不再有新的定时重读
  assert.deepEqual(reads, ['turn-1', 'turn-2'])
  assert.deepEqual(refreshes, ['turn-2'])
})
