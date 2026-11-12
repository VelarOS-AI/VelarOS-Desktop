import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ChatSessionStateSaveSnapshot } from '@velaros/ipc'

import { Result } from '@velaros-ai/velaros/core/result'

import {
  prepareComposerFiles,
  waitForComposerFiles,
} from '../../../../../src/renderer/src/hooks/chat/composer/composerPersistence'
import {
  type EnqueueQueuedComposerDraftInput,
  prepareQueuedComposerDrafts,
  QueuedComposerDraftStore,
  queuedComposerDraftStore,
} from '../../../../../src/renderer/src/hooks/chat/composer/QueuedComposerDraftStore'
import { chatStore } from '../../../../../src/renderer/src/hooks/chat/runtime/models/chatStore'
import { flushSessionToDisk } from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionDiskIO'
import { createSession } from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import { rendererIpc } from '../../../../../src/renderer/src/ipc'

function input(value: string): EnqueueQueuedComposerDraftInput {
  return {
    value,
    files: [new File(['document'], 'source.txt')],
    browserElementSelections: [],
    thinkingDepth: 'medium',
    goalMode: false,
    planMode: false,
    virtualPasteReferences: [],
  }
}

void test('停止暂停自动队列，显式继续保留原附件并推进一项', async () => {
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

void test('视图离开后回执结清原会话，另一会话的输入保持原样', async () => {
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

void test('连点与多视图并发只产生一个投递', async () => {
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

void test('失败保留原队列并停止自动重试，显式重试成功清除错误', async () => {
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

void test('等待期间修订的同一队列项不会被旧回执删除', async () => {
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

void test('真删除释放该任务附件，迟到失败不复活队列，其他任务和普通卸载仍保留草稿', async () => {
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

void test('队列经 JSON 冷恢复保留内容、附件、思考深度和会话隔离', async () => {
  const original = new QueuedComposerDraftStore()
  const features = [
    {
      id: 'review',
      generation: '00000000-0000-4000-8000-000000000001',
    },
  ]
  const first = original.enqueue('a', { ...input('引导一'), thinkingDepth: 'high', features })
  features[0].id = 'changed-after-enqueue'
  original.enqueue('a', input('引导二'))
  original.enqueue('b', input('另一个会话'))
  await waitForComposerFiles(
    ['a', 'b'].flatMap((id) => original.snapshot(id).drafts.flatMap((draft) => draft.files))
  )
  const restored = new QueuedComposerDraftStore()
  restored.install(
    'a',
    prepareQueuedComposerDrafts(JSON.parse(JSON.stringify(original.serialize('a'))))
  )
  restored.install(
    'b',
    prepareQueuedComposerDrafts(JSON.parse(JSON.stringify(original.serialize('b'))))
  )
  assert.equal(restored.snapshot('a').drafts[0].id, first)
  assert.deepEqual(
    restored.snapshot('a').drafts.map((item) => item.value),
    ['引导一', '引导二']
  )
  assert.equal(restored.snapshot('a').drafts[0].thinkingDepth, 'high')
  assert.deepEqual(restored.snapshot('a').drafts[0].features, [
    {
      id: 'review',
      generation: '00000000-0000-4000-8000-000000000001',
    },
  ])
  assert.equal(await restored.snapshot('a').drafts[0].files[0].text(), 'document')
  assert.equal(restored.snapshot('b').drafts[0].value, '另一个会话')
  let calls = 0
  await restored.drain('a', { busy: false, paused: false }, async () => {
    calls++
    return true
  })
  assert.equal(calls, 0)
  await restored.submit('a', first, async () => true)
  assert.equal(restored.snapshot('a').drafts.length, 1)
})

void test('其他草稿的附件读取未完成不阻塞当前会话真实保存', { timeout: 1000 }, async () => {
  const previous = chatStore.getState()
  const originalSave = rendererIpc.chat.saveSessionState
  const pending = Promise.withResolvers<ArrayBuffer>()
  const file = new File(['pending'], 'pending.txt')
  Object.defineProperty(file, 'arrayBuffer', { value: () => pending.promise })
  prepareComposerFiles('another-draft', [file])
  const id = 'independent-save'
  const saved: ChatSessionStateSaveSnapshot[] = []
  try {
    chatStore.setState({
      chat: { sessions: [createSession({ id })], folders: [], activeSessionId: id },
      diskSessionHydrated: true,
    })
    queuedComposerDraftStore.enqueue(id, input('healthy attachment'))
    rendererIpc.chat.saveSessionState = async (request) => {
      assert.equal(request.sessionId, id)
      saved.push(request.snapshot)
      return Result.ok(undefined)
    }
    await flushSessionToDisk(id)
    assert.equal(saved.length, 1)
    assert.deepEqual(saved[0].session.composer, {
      draft: null,
      queue: queuedComposerDraftStore.serialize(id),
    })
  } finally {
    rendererIpc.chat.saveSessionState = originalSave
    queuedComposerDraftStore.discardScope(id)
    chatStore.setState(previous, true)
    pending.resolve(new ArrayBuffer(0))
    await waitForComposerFiles([file])
  }
})

void test('输入草稿及设置经冷恢复按会话独立保留，迟到水合不覆盖编辑', async () => {
  const {
    installComposerDraft,
    prepareComposerDraft,
    snapshotComposerDraft,
    discardComposerDraft,
    preloadChatComposerReasoning,
  } = await import('../../../../../src/renderer/src/hooks/chat/composer/useChatComposerDraftState')
  const scope = 'draft-roundtrip'
  const draft = {
    input: '未发送消息',
    features: [],
    files: [],
    browserElementSelections: [],
    thinkingDepth: 'high' as const,
    showThinkingProcess: false,
    goalMode: true,
    planMode: false,
    selection: { start: 2, end: 3 },
    virtualPasteReferences: [],
  }
  installComposerDraft(scope, prepareComposerDraft(draft))
  const disk = JSON.stringify(snapshotComposerDraft(scope))
  discardComposerDraft(scope)
  installComposerDraft(scope, prepareComposerDraft(JSON.parse(disk)))
  assert.deepEqual(snapshotComposerDraft(scope), draft)
  preloadChatComposerReasoning(scope, 'low')
  installComposerDraft(scope, prepareComposerDraft(JSON.parse(disk)))
  assert.equal(snapshotComposerDraft(scope)?.thinkingDepth, 'low')
  assert.equal(snapshotComposerDraft('another-unused-scope'), null)
  discardComposerDraft(scope)
})
