import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  QueuedComposerDraftStore,
  type EnqueueQueuedComposerDraftInput,
} from '../../../../../../src/renderer/src/hooks/chat/composer/QueuedComposerDraftStore'

function input(value: string): EnqueueQueuedComposerDraftInput {
  return {
    value,
    files: [new File(['document'], 'source.txt')],
    browserElementSelections: [],
    runProfile: 'balanced',
    thinkingDepth: 'medium',
    promptFeatures: [],
    goalMode: false,
    planMode: false,
    selectedSkillIds: [],
    virtualPasteReferences: [],
    agentSurfaceId: null,
    surfaceContextBlock: null,
    developerContext: null,
  }
}

test('停止暂停自动队列，显式继续保留原附件并推进一项', async () => {
  const store = new QueuedComposerDraftStore()
  const draft = input('next')
  store.enqueue('a', draft)
  let calls = 0
  const send = async (item: EnqueueQueuedComposerDraftInput) => {
    calls += 1
    assert.equal(item.files[0], draft.files[0])
    return true
  }
  await store.drain('a', { busy: false, paused: true }, send)
  await store.drain('a', { busy: true, paused: false }, send)
  assert.equal(calls, 0)
  await store.submit('a', store.snapshot('a').drafts[0].id, send)
  assert.equal(calls, 1)
  assert.equal(store.snapshot('a').drafts.length, 0)
})

test('视图离开后回执结清原会话，另一会话的输入保持原样', async () => {
  const store = new QueuedComposerDraftStore()
  store.enqueue('a', input('first'))
  store.enqueue('b', input('second'))
  let accept!: (accepted: boolean) => void
  const unsubscribe = store.subscribe(() => {})
  const sending = store.submit(
    'a',
    store.snapshot('a').drafts[0].id,
    () =>
      new Promise((resolve) => {
        accept = resolve
      })
  )
  unsubscribe()
  accept(true)
  await sending
  assert.equal(store.snapshot('a').drafts.length, 0)
  assert.equal(store.snapshot('b').drafts[0].value, 'second')
})

test('连点与多视图并发只产生一个投递', async () => {
  const store = new QueuedComposerDraftStore()
  store.enqueue('a', input('one'))
  const id = store.snapshot('a').drafts[0].id
  let accept!: (accepted: boolean) => void
  let calls = 0
  const send = () => {
    calls += 1
    return new Promise<boolean>((resolve) => {
      accept = resolve
    })
  }
  const sending = store.submit('a', id, send)
  await store.submit('a', id, send)
  assert.equal(calls, 1)
  accept(true)
  await sending
})

test('失败保留原队列并停止自动重试，显式重试成功清除错误', async () => {
  const store = new QueuedComposerDraftStore()
  store.enqueue('a', input('retry'))
  const id = store.snapshot('a').drafts[0].id
  let calls = 0
  const fail = async () => {
    calls += 1
    throw new Error('admission unavailable')
  }
  await store.drain('a', { busy: false, paused: false }, fail)
  await store.drain('a', { busy: false, paused: false }, fail)
  store.enqueue('a', input('later'))
  store.edit('a', id, 'retry revised')
  store.move('a', id, 'down')
  await store.drain('a', { busy: false, paused: false }, fail)
  assert.equal(calls, 1)
  assert.equal(store.snapshot('a').drafts[1].id, id)
  assert.match(store.snapshot('a').errorMessage ?? '', /admission unavailable/)
  await store.submit('a', id, async () => true)
  assert.equal(store.snapshot('a').errorMessage, null)
})

test('等待期间修订的同一队列项不会被旧回执删除', async () => {
  const store = new QueuedComposerDraftStore()
  store.enqueue('a', input('old'))
  const id = store.snapshot('a').drafts[0].id
  let accept!: (accepted: boolean) => void
  const sending = store.submit(
    'a',
    id,
    () =>
      new Promise((resolve) => {
        accept = resolve
      })
  )
  store.edit('a', id, 'updated')
  accept(true)
  await sending
  assert.equal(store.snapshot('a').drafts[0].value, 'updated')
})

test('真删除释放该任务附件，迟到失败不复活队列，其他任务和普通卸载仍保留草稿', async () => {
  const store = new QueuedComposerDraftStore()
  const retained = input('other task')
  store.enqueue('deleted', input('pending attachment'))
  store.enqueue('retained', retained)
  let fail!: (error: Error) => void
  const pending = store.submit(
    'deleted',
    store.snapshot('deleted').drafts[0].id,
    () =>
      new Promise<boolean>((_resolve, reject) => {
        fail = reject
      })
  )
  const unsubscribe = store.subscribe(() => {})
  unsubscribe()
  assert.equal(store.snapshot('deleted').drafts.length, 1)
  store.discardScope('deleted')
  assert.equal(store.snapshot('deleted').drafts.length, 0)
  assert.equal(store.snapshot('deleted').drainingId, null)
  fail(new Error('late rejection'))
  await pending
  assert.equal(store.snapshot('deleted').drafts.length, 0)
  assert.equal(store.snapshot('deleted').errorMessage, null)
  assert.equal(store.snapshot('retained').drafts[0].files[0], retained.files[0])
})
