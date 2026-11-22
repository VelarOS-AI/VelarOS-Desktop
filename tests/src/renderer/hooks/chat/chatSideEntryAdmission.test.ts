import assert from 'node:assert/strict'
import { test } from 'node:test'

import { Result } from '@velaros-ai/velaros/core/result'

import { submitWidgetPrompt } from '../../../../../src/renderer/src/hooks/chat/bridges/widgetPromptSubmission.pure'
import {
  type EnqueueQueuedComposerDraftInput,
  QueuedComposerDraftStore,
} from '../../../../../src/renderer/src/hooks/chat/composer/QueuedComposerDraftStore'
import { createHookSendTask } from '../../../../../src/renderer/src/hooks/chat/runtime/hooks/useChat/useChatGatewayBridges'
import {
  getChatState,
  setChatState,
  updateChatSession,
} from '../../../../../src/renderer/src/hooks/chat/runtime/models/chatStore'
import {
  createFolder,
  createSession,
} from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import { serializeSessionForDiskSnapshot } from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionPersistence'
import {
  beginChatStop,
  settleChatStop,
} from '../../../../../src/renderer/src/hooks/chat/state/stream/chatStopSettlement.pure'
import { rendererIpc } from '../../../../../src/renderer/src/ipc'
import { restoreChatSessionSnapshot } from '../../fixtures/chatSessionSnapshot'

function gate() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function hookFixture(
  ports: Parameters<typeof createHookSendTask>[1] = {},
  personId: Nullable<string> = '1a58f3bd-e811-4cb3-b3da-d922f401d402'
) {
  const folder = createFolder()
  const session = createSession({
    folderId: folder.id,
    personId,
  })
  setChatState({
    sessions: [session],
    folders: [{ ...folder, memberSessionIds: [session.id] }],
    activeSessionId: session.id,
  })
  const calls: string[] = []
  const send = createHookSendTask(
    {
      locale: 'en-US',
      prepareSessionStreamStart: () => {},
      markSessionStreaming: (_id, value) => {
        calls.push(`stream:${value}`)
      },
      discardSessionStreamState: () => {
        calls.push('discard')
      },
    },
    {
      flushHistory: async () => {},
      sendChat: async () => {
        calls.push('admit')
      },
      ...ports,
    }
  )
  const event = {
    sessionId: session.id,
    message: 'do work',
    messageId: 'hook-message',
    timestamp: Date.now(),
  }
  return { session, event, calls, send }
}

void test('a one-run Hook model controls the request without overwriting the session choice', async () => {
  const sent: Array<{
    model?: string
    provider?: string
    personId?: Nullable<string>
    requireExactModel?: boolean
  }> = []
  const f = hookFixture({
    sendChat: async (request) => {
      sent.push(request)
    },
  })
  updateChatSession(f.session.id, (session) => ({
    ...session,
    selectedProvider: 'openai',
    selectedModel: 'saved-model',
  }))
  await f.send({
    ...f.event,
    config: { provider: 'velar-dev', model: 'velar-dev/gpt-6-astra', reasoningLevel: 'high' },
  })
  const session = getChatState().sessions[0]!
  assert.equal(session.selectedModel, 'saved-model')
  assert.equal(session.selectedProvider, 'openai')
  assert.equal(sent[0]?.model, 'velar-dev/gpt-6-astra')
  assert.equal(sent[0]?.provider, 'velar-dev')
  assert.equal(sent[0]?.requireExactModel, true)
  assert.equal(sent[0]?.personId, session.personId)
})

void test('Hook submits a standalone base conversation without a folder or person', async () => {
  const f = hookFixture({}, null)
  setChatState({
    sessions: [{ ...f.session, folderId: null }],
    folders: [],
    activeSessionId: f.session.id,
  })
  await f.send(f.event)
  assert.equal(f.calls.includes('admit'), true)
  assert.deepEqual(getChatState().folders, [])
  assert.equal(getChatState().sessions[0].personId, null)
  assert.equal(getChatState().sessions[0].title, 'do work')
})

void test('Hook sends an ordinary workspace with explicit null identity without creating a Person', async () => {
  const sent: Array<Nullable<string> | undefined> = []
  const f = hookFixture(
    {
      sendChat: async (request) => {
        sent.push(request.personId)
      },
    },
    null
  )
  await f.send(f.event)
  assert.deepEqual(sent, [null])
  assert.equal(getChatState().sessions[0]!.personId, null)
})

for (const stage of ['flushHistory'] as const) {
  for (const action of ['stop', 'delete', 'supersede'] as const) {
    void test(`Hook ${stage}: ${action} before admission never launches the old input`, async () => {
      const entered = gate()
      const released = gate()
      const f = hookFixture({
        [stage]: async () => {
          entered.resolve()
          await released.promise
        },
      })
      const sending = f.send(f.event)
      await entered.promise
      if (action === 'stop') updateChatSession(f.session.id, beginChatStop)
      else if (action === 'delete') setChatState((state) => ({ ...state, sessions: [] }))
      else
        updateChatSession(f.session.id, (session) => ({
          ...session,
          runtime: { ...session.runtime, pendingSubmissionId: 'new-input' },
        }))
      released.resolve()
      await assert.rejects(sending, /stopped or superseded/)
      assert.equal(f.calls.includes('admit'), false)
      assert.equal(f.calls.includes('discard'), false)
      if (action === 'supersede')
        assert.equal(getChatState().sessions[0]?.runtime.pendingSubmissionId, 'new-input')
    })
  }
}

void test('Hook rejects concurrent input while the first input is preparing', async () => {
  const entered = gate()
  const released = gate()
  const f = hookFixture({
    flushHistory: async () => {
      entered.resolve()
      await released.promise
    },
  })
  const first = f.send(f.event)
  await entered.promise
  await assert.rejects(f.send({ ...f.event, messageId: 'other' }), /target is busy/)
  released.resolve()
  await first
  assert.deepEqual(
    f.calls.filter((call) => call === 'admit'),
    ['admit']
  )
  assert.equal(getChatState().sessions[0]?.runtime.pendingSubmissionId, undefined)
})

void test('Hook late admission error reports failure without settling a new input', async () => {
  const entered = gate()
  const released = gate()
  const f = hookFixture({
    sendChat: async () => {
      entered.resolve()
      await released.promise
      throw new Error('old admission failed')
    },
  })
  const sending = f.send(f.event)
  await entered.promise
  updateChatSession(f.session.id, (session) => ({
    ...session,
    runtime: { ...session.runtime, pendingSubmissionId: 'new-input' },
  }))
  released.resolve()
  await assert.rejects(sending, /old admission failed/)
  assert.equal(f.calls.includes('discard'), false)
  assert.equal(getChatState().sessions[0]?.runtime.pendingSubmissionId, 'new-input')
})

void test('Hook own preparation failure settles its state and remains reportable to sender', async () => {
  const f = hookFixture({
    flushHistory: async () => {
      throw new Error('workspace unavailable')
    },
  })
  await assert.rejects(f.send(f.event), /workspace unavailable/)
  assert.equal(getChatState().sessions[0]?.runtime.status, 'failed')
  assert.equal(f.calls.includes('discard'), true)
})

function widgetFixture() {
  const store = new QueuedComposerDraftStore()
  const draft: EnqueueQueuedComposerDraftInput = {
    value: 'widget request',
    files: [],
    browserElementSelections: [],
    virtualPasteReferences: [],
    thinkingDepth: 'medium',
    goalMode: false,
    planMode: true,
  }
  const queue = {
    enqueueDraft: (value: EnqueueQueuedComposerDraftInput, options: { paused: boolean }) =>
      store.enqueue('original', value, options),
    submitDraftById: (id: string, submit: Parameters<typeof store.submit>[2]) =>
      store.submit('original', id, submit),
  }
  return { store, draft, queue }
}

void test('Widget rejection and throws retain the original task input and its selected modes', async () => {
  for (const throws of [false, true]) {
    const f = widgetFixture()
    const entered = gate()
    const released = gate()
    const pending = submitWidgetPrompt({
      ...f,
      delivery: 'current',
      submit: async (item) => {
        assert.equal(item.planMode, true)
        entered.resolve()
        await released.promise
        if (throws) throw new Error('validation failed')
        return false
      },
    })
    await entered.promise
    f.store.enqueue('new-selection', { ...f.draft, value: 'new draft' })
    released.resolve()
    await pending
    assert.equal(f.store.snapshot('original').drafts[0]?.value, 'widget request')
    assert.ok(f.store.snapshot('original').blockedId)
    assert.equal(f.store.snapshot('new-selection').drafts[0]?.value, 'new draft')
    let retries = 0
    await f.store.drain('original', { busy: false, paused: false }, async () => {
      retries++
      return true
    })
    assert.equal(retries, 0)
  }
})

void test('Widget clicks while awaiting interaction stay paused', async () => {
  const f = widgetFixture()
  let sent = 0
  const submit = async () => {
    sent++
    return true
  }
  await submitWidgetPrompt({ ...f, delivery: 'paused', submit })
  assert.equal(sent, 0)
  await f.store.drain('original', { busy: false, paused: false }, submit)
  assert.equal(sent, 0)
})

void test('Widget in-flight receipt cannot recreate a deleted task queue', async () => {
  const f = widgetFixture()
  const entered = gate()
  const released = gate()
  const pending = submitWidgetPrompt({
    ...f,
    delivery: 'current',
    submit: async () => {
      entered.resolve()
      await released.promise
      return false
    },
  })
  await entered.promise
  f.store.discardScope('original')
  released.resolve()
  await pending
  assert.equal(f.store.snapshot('original').drafts.length, 0)
  assert.equal(f.store.snapshot('original').blockedId, null)
})

void test('Widget immediate submission preserves the pause on an earlier failed input', async () => {
  const f = widgetFixture()
  const oldId = f.store.enqueue('original', { ...f.draft, value: 'earlier failed input' })
  await f.store.submit('original', oldId, async () => {
    throw new Error('earlier failure')
  })
  await submitWidgetPrompt({ ...f, delivery: 'current', submit: async () => true })
  assert.equal(f.store.snapshot('original').blockedId, oldId)
  assert.equal(f.store.snapshot('original').errorMessage, 'earlier failure')
  let retries = 0
  await f.store.drain('original', { busy: false, paused: false }, async () => {
    retries++
    return true
  })
  assert.equal(retries, 0)
})

void test('Hook retry with the same message identity cannot be claimed by a timed-out delivery', async () => {
  const oldEntered = gate()
  const retryEntered = gate()
  const oldReady = gate()
  const retryReady = gate()
  let preparation = 0
  const f = hookFixture({
    flushHistory: async () => {
      if (preparation++ === 0) {
        oldEntered.resolve()
        await oldReady.promise
      } else {
        retryEntered.resolve()
        await retryReady.promise
      }
    },
  })
  const old = f.send(f.event)
  await oldEntered.promise
  updateChatSession(f.session.id, (session) =>
    settleChatStop(beginChatStop(session), { aborted: false }, 'stopped')
  )
  const retry = f.send(f.event)
  await retryEntered.promise
  const retryRunId = getChatState().sessions[0]?.messages[0]?.runId
  oldReady.resolve()
  await assert.rejects(old, /stopped or superseded/)
  assert.equal(getChatState().sessions[0]?.runtime.status, 'running')
  assert.equal(getChatState().sessions[0]?.messages[0]?.runId, retryRunId)
  assert.equal(f.calls.includes('discard'), false)
  retryReady.resolve()
  await retry
  assert.deepEqual(
    f.calls.filter((call) => call === 'admit'),
    ['admit']
  )
})

void test('Hook rejects a missing target before preparing or publishing state', async () => {
  let prepared = false
  const f = hookFixture({
    flushHistory: async () => {
      prepared = true
    },
  })
  const before = getChatState()
  await assert.rejects(f.send({ ...f.event, sessionId: 'missing-session', activate: false }), {
    code: 'NOT_FOUND',
  })
  assert.strictEqual(getChatState(), before)
  assert.deepEqual(f.calls, [])
  assert.equal(prepared, false)
})

void test('queued peer messages are visible immediately without admission and are replaced on delivery', async () => {
  const f = hookFixture()
  const event = { ...f.event, peerOrigin: { sessionId: 'peer', title: 'Peer', folderId: 'folder' } }
  await f.send({ ...event, queued: true })
  await f.send({ ...event, queued: true })
  assert.equal(getChatState().sessions[0]!.messages.length, 1)
  assert.equal(f.calls.includes('admit'), false)
  assert.equal(getChatState().sessions[0]!.messages[0]!.conversationKind, 'system-notice')
  await f.send(event)
  assert.equal(
    getChatState().sessions[0]!.messages.filter((item) => item.id === event.messageId).length,
    1
  )
  assert.equal(f.calls.includes('admit'), true)
})

void test('peer incoming bridge routes both directions and remains idempotent after cold hydration', async (t) => {
  const originalSave = rendererIpc.chat.saveSessionState
  rendererIpc.chat.saveSessionState = async () => Result.ok(undefined)
  t.after(() => {
    rendererIpc.chat.saveSessionState = originalSave
  })
  const f = hookFixture()
  const folderId = f.session.folderId
  assert(folderId !== null, 'Manual peer fixtures belong to a registered conversation group')
  const other = createSession({
    personId: '1a58f3bd-e811-4cb3-b3da-d922f401d402',
    folderId,
  })
  setChatState((state) => ({
    ...state,
    sessions: [...state.sessions, other],
    folders: state.folders.map((folder) =>
      folder.id === other.folderId
        ? { ...folder, memberSessionIds: [...folder.memberSessionIds, other.id] }
        : folder
    ),
  }))
  const toOther = {
    ...f.event,
    sessionId: other.id,
    messageId: 'peer-a-to-b',
    message: 'A to B',
    queued: true,
    peerOrigin: { sessionId: f.session.id, title: 'A', folderId },
  }
  const toFirst = {
    ...f.event,
    messageId: 'peer-b-to-a',
    message: 'B to A',
    queued: true,
    peerOrigin: { sessionId: other.id, title: 'B', folderId },
  }
  await f.send(toOther)
  await f.send(toFirst)
  const state = getChatState()
  const snapshots = state.sessions.map((session) => serializeSessionForDiskSnapshot(session))
  setChatState({
    ...state,
    sessions: snapshots.map((snapshot) => restoreChatSessionSnapshot(snapshot)),
  })
  await f.send(toOther)
  await f.send(toFirst)
  const first = getChatState().sessions.find((session) => session.id === f.session.id)!
  const second = getChatState().sessions.find((session) => session.id === other.id)!
  assert.deepEqual(
    first.messages.map((message) => [message.id, message.peerOrigin?.sessionId]),
    [['peer-b-to-a', other.id]]
  )
  assert.deepEqual(
    second.messages.map((message) => [message.id, message.peerOrigin?.sessionId]),
    [['peer-a-to-b', f.session.id]]
  )
  assert.deepEqual(first.messages[0]!.blocks, [{ type: 'text', text: 'B to A', tone: 'default' }])
  assert.deepEqual(second.messages[0]!.blocks, [{ type: 'text', text: 'A to B', tone: 'default' }])
  assert.equal(
    f.calls.includes('admit'),
    false,
    'incoming replies must not create another model run'
  )
})
