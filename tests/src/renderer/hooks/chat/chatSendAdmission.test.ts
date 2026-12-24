import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ChatSendRequest } from '@velaros/ipc'

import { removedComposerFeatures } from '../../../../../src/renderer/src/hooks/chat/composer/composerFeatureSelections'
import { applyOlderMessagesToSession } from '../../../../../src/renderer/src/hooks/chat/runtime/hooks/chatMessagePaging.pure'
import { restoreUnacceptedQueuedSubmission } from '../../../../../src/renderer/src/hooks/chat/runtime/hooks/useChat/pure'
import { createChatExecutionSendMessage } from '../../../../../src/renderer/src/hooks/chat/runtime/hooks/useChatExecutionActions/useChatExecutionSendMessage'
import {
  chatStore,
  getChatState,
  setChatState,
  updateChatSession,
} from '../../../../../src/renderer/src/hooks/chat/runtime/models/chatStore'
import { getChatStreamConsumer } from '../../../../../src/renderer/src/hooks/chat/runtime/models/chatStreamingStore'
import type { ChatComposerSubmission } from '../../../../../src/renderer/src/hooks/chat/runtime/models/chatTypes'
import {
  createAssistantTextMessage,
  createFreshFolder,
} from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import { beginChatStop } from '../../../../../src/renderer/src/hooks/chat/state/stream/chatStopSettlement.pure'

const PersonId = '1a58f3bd-e811-4cb3-b3da-d922f401d402'

function gate() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
function submission(overrides: Partial<ChatComposerSubmission> = {}): ChatComposerSubmission {
  return {
    displayText: 'do work',
    summary: 'do work',
    attachments: [],
    serialized: { role: 'user', textBlocks: ['do work'], toolCalls: [] },
    ...overrides,
  }
}
function fixture(
  ports: NonNullable<Parameters<typeof createChatExecutionSendMessage>[1]>['ports'] = {}
) {
  const { session: unassignedSession, folder } = createFreshFolder()
  const session = { ...unassignedSession, personId: PersonId }
  setChatState({ sessions: [session], folders: [folder], activeSessionId: session.id })
  const calls: string[] = []
  const send = createChatExecutionSendMessage(
    {
      locale: 'en-US',
      prepareSessionStreamStart: (id) => {
        getChatStreamConsumer(id).prepareForStreamStart()
      },
      discardSessionStreamState: (id) => {
        getChatStreamConsumer(id).resetToIdle()
      },
      enqueueDeferredSubmission: () => {
        calls.push('queued')
      },
      markSessionStreaming() {},
      handleExecutionFailureForSession: () => {
        calls.push('failure')
      },
    },
    {
      ports: {
        flushHistory: async () => {},
        sendRequest: async (payload) => {
          calls.push(`admit:${payload.sessionId}`)
        },
        provideGuidance: async () => {
          calls.push('guidance')
        },
        ...ports,
      },
    }
  )
  return { session, calls, send }
}

void test('sends plan and goal as execution modes without selecting a Feature', async () => {
  const requests: ChatSendRequest[] = []
  const f = fixture({
    sendRequest: async (request) => {
      requests.push(request)
    },
  })

  assert.equal(await f.send(submission({ goalMode: true, planMode: true })), true)
  assert.deepEqual(requests[0]?.executionModes, ['goal', 'plan'])
  assert.equal(requests[0]?.features, undefined)
})

void test('sending from the welcome page materializes its placeholder instead of choosing another folder', async () => {
  const f = fixture()
  const previous = getChatState().sessions[0]!
  setChatState((state) => ({ ...state, activeSessionId: null }))
  const placeholder = chatStore.getState().placeholder!.session
  assert.notEqual(placeholder.id, previous.id)

  assert.equal(await f.send(submission()), true)
  assert.ok(f.calls.includes(`admit:${placeholder.id}`))
  assert.ok(!f.calls.includes(`admit:${previous.id}`))
  assert.strictEqual(
    getChatState().sessions.find((session) => session.id === previous.id),
    previous
  )
  assert.equal(
    getChatState().sessions.find((session) => session.id === placeholder.id)?.messages.length,
    1
  )
})

void test('a settled failed run starts a fresh turn instead of a guidance turn', async () => {
  const requests: ChatSendRequest[] = []
  const f = fixture({
    sendRequest: async (request) => {
      requests.push(request)
    },
  })
  const interrupted = { runId: 'run-1', turnId: 'turn-1' }
  updateChatSession(f.session.id, (session) => ({
    ...session,
    runtime: { ...session.runtime, status: 'failed' },
    messages: [
      {
        id: 'message-1',
        role: 'user',
        conversationKind: 'turn-input',
        blocks: [{ type: 'text', text: '原始任务' }],
        timestamp: 1,
        ...interrupted,
      },
      {
        id: 'message-2',
        role: 'assistant',
        conversationKind: 'assistant-output',
        blocks: [{ type: 'text', text: '接口中断' }],
        timestamp: 2,
        ...interrupted,
      },
    ],
    messageRunMarkers: [
      {
        messageId: 'message-2',
        status: 'failed',
        detail: null,
        turnCount: 1,
        turnKind: 'turn',
        timestamp: 2,
      },
    ],
  }))

  assert.equal(
    await f.send(submission({ displayText: '继续推进' }), { sessionId: f.session.id }),
    true
  )
  assert.equal(requests.length, 1)
  // 继续发消息必须进入新的一轮，不能复用已结束轮次，否则只能拿回文字确认。
  assert.notEqual(requests[0]!.message.turnId, interrupted.turnId)
  const latest = getChatState().sessions.find((session) => session.id === f.session.id)!
  const userMessage = latest.messages.filter((message) => message.role === 'user').at(-1)!
  assert.equal(userMessage.conversationKind, 'turn-input')
})

void test('send returns true only when the real accepted IPC promise resolves', async () => {
  const accepted = gate()
  const reached = gate()
  const f = fixture({
    sendRequest: async () => {
      reached.resolve()
      await accepted.promise
    },
  })
  let settled = false
  const pending = f.send(submission(), { sessionId: f.session.id }).then((value) => {
    settled = true
    return value
  })
  await reached.promise
  assert.equal(settled, false)
  accepted.resolve()
  assert.equal(await pending, true)
})

void test('the session model is sent exactly and an older send receipt cannot reset a later choice', async () => {
  const accepted = gate()
  const reached = gate()
  const requests: ChatSendRequest[] = []
  const f = fixture({
    sendRequest: async (request) => {
      requests.push(request)
      reached.resolve()
      await accepted.promise
    },
  })
  updateChatSession(f.session.id, (session) => ({
    ...session,
    selectedProvider: 'openai',
    selectedModel: 'original-model',
  }))
  const pending = f.send(submission(), { sessionId: f.session.id })
  await reached.promise
  assert.equal(requests[0]?.provider, 'openai')
  assert.equal(requests[0]?.model, 'original-model')
  assert.equal(requests[0]?.requireExactModel, true)
  updateChatSession(f.session.id, (session) => ({ ...session, selectedModel: 'later-model' }))
  accepted.resolve()
  assert.equal(await pending, true)
  assert.equal(
    getChatState().sessions.find((session) => session.id === f.session.id)?.selectedModel,
    'later-model'
  )
})

void test('execution waits for the latest visible history to be committed before admission', async () => {
  const written = gate()
  const reached = gate()
  const f = fixture({
    flushHistory: async (sessionId) => {
      assert.equal(sessionId, f.session.id)
      assert.equal(getChatState().sessions[0]!.messages.at(-1)!.role, 'user')
      reached.resolve()
      await written.promise
    },
  })
  const pending = f.send(submission(), { sessionId: f.session.id })
  await reached.promise
  assert(!f.calls.some((call) => call.startsWith('admit:')))
  written.resolve()
  assert.equal(await pending, true)
  assert(f.calls.includes(`admit:${f.session.id}`))
})

void test('send preparation preserves an already admitted history page and its cursor', async () => {
  const ready = gate()
  const entered = gate()
  const f = fixture({
    flushHistory: async () => {
      entered.resolve()
      await ready.promise
    },
  })
  const recent = createAssistantTextMessage('recent')
  const older = createAssistantTextMessage('older')
  updateChatSession(f.session.id, (session) => ({
    ...session,
    messages: [recent],
    messagePaging: { loadedFromIndex: 2, totalCount: 3 },
  }))
  const pending = f.send(submission(), { sessionId: f.session.id })
  await entered.promise
  const optimistic = getChatState().sessions[0]!.messages.at(-1)!
  updateChatSession(f.session.id, (session) =>
    applyOlderMessagesToSession(session, {
      olderMessages: [older],
      loadedFromIndex: 1,
      hasMore: true,
      branchId: session.activeBranchId,
      beforeIndex: 2,
    })
  )
  ready.resolve()
  assert.equal(await pending, true)
  const sent = getChatState().sessions[0]!
  assert.deepEqual(
    sent.messages.map((message) => message.id),
    [older.id, recent.id, optimistic.id]
  )
  assert.deepEqual(sent.messagePaging, { loadedFromIndex: 1, totalCount: 3 })
  assert.deepEqual(f.calls, [`admit:${f.session.id}`])
})

void test('backend admission and preparation failures return false', async () => {
  for (const stage of ['flushHistory', 'sendRequest'] as const) {
    const f = fixture({
      [stage]: async () => {
        throw new Error(`${stage} rejected`)
      },
    })
    assert.equal(await f.send(submission(), { sessionId: f.session.id }), false)
    assert.equal(f.calls.includes('failure'), true)
  }
})

void test('a missing explicit session fails before effects and never falls back to the selected session', async () => {
  const f = fixture()
  assert.equal(await f.send(submission(), { sessionId: 'deleted-session' }), false)
  assert.equal(await f.send(submission(), { sessionId: '   ' }), false)
  assert.deepEqual(f.calls, [])
  assert.equal(getChatState().sessions[0]?.messages.length, 0)
})

void test('the exact current placeholder may materialize while a stale placeholder id cannot redirect', async () => {
  const f = fixture()
  setChatState({ sessions: [], folders: [], activeSessionId: '' })
  assert.equal(chatStore.getState().placeholder!.session.personId, null)
  assert.equal(chatStore.getState().placeholder!.session.folderId, null)
  const id = chatStore.getState().placeholder!.session.id
  assert.equal(await f.send(submission(), { sessionId: id }), true)
  assert.equal(
    getChatState().sessions.some((session) => session.id === id),
    true
  )
  assert.deepEqual(getChatState().folders, [])
  assert.equal(await f.send(submission(), { sessionId: `${id}-stale` }), false)
})

void test('stop or session deletion during preparation returns false and prevents admission', async () => {
  for (const stop of [true, false]) {
    const ready = gate()
    const entered = gate()
    const f = fixture({
      flushHistory: async () => {
        entered.resolve()
        await ready.promise
      },
    })
    const pending = f.send(submission(), { sessionId: f.session.id })
    await entered.promise
    if (stop) updateChatSession(f.session.id, beginChatStop)
    else setChatState((state) => ({ ...state, sessions: [] }))
    ready.resolve()
    assert.equal(await pending, false)
    assert.equal(
      f.calls.some((call) => call.startsWith('admit:')),
      false
    )
  }
})

void test('guidance requires the original run to be active and reports its actual receive result', async () => {
  const idle = fixture()
  assert.equal(
    await idle.send(submission({ isGuidance: true }), { sessionId: idle.session.id }),
    false
  )
  assert.deepEqual(idle.calls, [])
  for (const accepted of [true, false]) {
    const f = fixture({
      provideGuidance: async () => {
        if (!accepted) throw new Error('guidance rejected')
      },
    })
    getChatStreamConsumer(f.session.id).prepareForStreamStart()
    updateChatSession(f.session.id, (session) => ({
      ...session,
      isStreaming: true,
      runtime: { ...session.runtime, status: 'running', lastRunStartedAt: Date.now() },
    }))
    assert.equal(
      await f.send(submission({ isGuidance: true }), { sessionId: f.session.id }),
      accepted
    )
    assert.equal(getChatState().sessions[0]?.runtime.status, 'running')
    assert.equal(getChatState().sessions[0]?.messages.length, accepted ? 1 : 0)
  }
})

void test('waiting interactions accept guidance with a stopped stream and empty drafts return false', async () => {
  const empty = fixture()
  assert.equal(
    await empty.send(
      submission({ displayText: '', serialized: { role: 'user', textBlocks: [], toolCalls: [] } }),
      { sessionId: empty.session.id }
    ),
    false
  )
  assert.deepEqual(empty.calls, [])
  for (const accepted of [true, false]) {
    const f = fixture({
      provideGuidance: async () => {
        if (!accepted) throw new Error('answer rejected')
      },
    })
    getChatStreamConsumer(f.session.id).resetToIdle()
    updateChatSession(f.session.id, (session) => ({
      ...session,
      isStreaming: false,
      runtime: {
        ...session.runtime,
        status: 'awaiting-input',
        awaitingInputExecutionId: 'execution',
        awaitingInputQuestion: 'answer?',
        lastRunStartedAt: Date.now(),
      },
    }))
    assert.equal(await f.send(submission(), { sessionId: f.session.id }), accepted)
  }
})

void test('a failed deferred receipt preserves its exact submission and explicit accepted continuation resumes only its queue', async () => {
  const f = fixture()
  const original = submission({
    serialized: {
      role: 'user',
      textBlocks: ['retained'],
      toolCalls: [],
      imageAttachments: [
        {
          id: 'image',
          filename: 'image.png',
          kind: 'image',
          mediaType: 'image/png',
          data: 'AQID',
          size: 3,
        },
      ],
    },
  })
  const queued = {
    id: 'retained',
    sessionId: f.session.id,
    submission: original,
    message: {
      id: 'retained',
      role: 'user' as const,
      blocks: [{ type: 'text' as const, text: 'retained' }],
      timestamp: 1,
    },
  }
  const queue = restoreUnacceptedQueuedSubmission({}, queued)
  assert.strictEqual(queue[f.session.id]?.[0]?.submission, original)
  assert.equal(queue[f.session.id]?.[0]?.message.guidanceStatus, 'paused')
  chatStore.setState({
    queuedSubmissionsBySession: {
      ...queue,
      unrelated: [
        {
          ...queued,
          sessionId: 'unrelated',
          message: { ...queued.message, guidanceStatus: 'paused' },
        },
      ],
    },
  })
  assert.equal(await f.send(submission(), { sessionId: f.session.id }), true)
  const resumed = chatStore.getState().queuedSubmissionsBySession
  assert.equal(resumed[f.session.id]?.[0]?.message.guidanceStatus, 'pending')
  assert.strictEqual(resumed[f.session.id]?.[0]?.submission, original)
  assert.equal(resumed.unrelated?.[0]?.message.guidanceStatus, 'paused')
})

void test('a person selected while a submission is saving only affects the next submission', async () => {
  const reached = gate()
  const written = gate()
  let admittedPerson: ChatSendRequest['personId'] = null
  const f = fixture({
    featureEnabled: (id) => id === 'people',
    flushHistory: async () => {
      reached.resolve()
      await written.promise
    },
    sendRequest: async (request) => {
      admittedPerson = request.personId
    },
  })
  const pending = f.send(submission())
  await reached.promise
  updateChatSession(f.session.id, (session) => ({ ...session, personId: null }))
  written.resolve()
  assert.equal(await pending, true)
  assert.equal(admittedPerson, PersonId)
  assert.equal(getChatState().sessions[0].personId, null)
})

void test('刷新历史期间发生卸载，在真正发出请求前剔除旧选择', async () => {
  const requests: ChatSendRequest[] = []
  const removed = { id: 'deleted-during-save', generation: crypto.randomUUID() }
  const other = { id: 'stays', generation: crypto.randomUUID() }
  const disabled = { id: 'disabled-during-save', generation: crypto.randomUUID() }
  const active = new Set([removed.id, other.id, disabled.id, 'people'])
  const f = fixture({
    featureEnabled: (id) => active.has(id),
    flushHistory: async () => {
      active.delete(disabled.id)
      active.delete('people')
      removedComposerFeatures.record({ kind: 'removed', id: removed.id })
    },
    sendRequest: async (request) => {
      requests.push(request)
    },
  })
  assert.equal(await f.send(submission({ features: [removed, disabled, other] })), true)
  assert.deepEqual(requests[0]?.features, [other])
  assert.equal(requests[0]?.personId, null)
})
