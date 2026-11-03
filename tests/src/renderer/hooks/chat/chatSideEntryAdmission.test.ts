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
import { createFreshFolder } from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  restoreSessionFromDisk,
  serializeSessionForDisk,
} from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionPersistence'
import {
  beginChatStop,
  settleChatStop,
} from '../../../../../src/renderer/src/hooks/chat/state/stream/chatStopSettlement.pure'
import { rendererIpc } from '../../../../../src/renderer/src/ipc'

function gate() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function hookFixture(ports: Parameters<typeof createHookSendTask>[1] = {}) {
  const { session, folder } = createFreshFolder()
  setChatState({ sessions: [session], folders: [folder], activeFolderId: folder.id })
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
      ensureSessionWorkspacePayloadsHydrated: async () => {},
    },
    {
      prepareWorkspace: async () => {},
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

void test('Hook model selection is visible in the session and matches the submitted request', async () => {
  const sent: Array<{ model?: string; provider?: string }> = []
  const f = hookFixture({
    sendChat: async (request) => {
      sent.push(request)
    },
  })
  await f.send({
    ...f.event,
    config: { provider: 'velar-dev', model: 'velar-dev/gpt-6-astra', reasoningLevel: 'high' },
  })
  const session = getChatState().sessions[0]!
  assert.equal(session.selectedModel, 'velar-dev/gpt-6-astra')
  assert.equal(session.selectedProvider, 'velar-dev')
  assert.equal(sent[0]?.model, session.selectedModel)
})

for (const stage of ['prepareWorkspace'] as const) {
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
    prepareWorkspace: async () => {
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
    prepareWorkspace: async () => {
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
    prepareWorkspace: async () => {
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

void test('Hook persists a new member of an existing folder before preparation', async (t) => {
  const original = {
    saveSessionState: rendererIpc.chat.saveSessionState,
    saveFolderRegistry: rendererIpc.chat.saveFolderRegistry,
  }
  t.after(() => Object.assign(rendererIpc.chat, original))
  const calls: string[] = []
  rendererIpc.chat.saveSessionState = async () => Result.ok(undefined)
  rendererIpc.chat.saveFolderRegistry = async (request) => {
    calls.push('registry-persisted')
    assert.equal(request.snapshot.folders[0]?.activeMemberSessionId, 'new-member')
    return Result.ok(undefined)
  }
  const f = hookFixture({
    prepareWorkspace: async () => {
      calls.push('prepare')
      assert.deepEqual(calls, ['registry-persisted', 'prepare'])
    },
  })
  const folder = getChatState().folders[0]!
  await f.send({
    ...f.event,
    sessionId: 'new-member',
    folderId: folder.id,
    space: 'project',
    workspaceRoot: '/workspace',
  })
  assert.deepEqual(getChatState().folders[0]!.memberSessionIds, [f.session.id, 'new-member'])
  assert.equal(f.calls.includes('admit'), true)
})

for (const existingFolder of [false, true]) {
  void test(`background Hook admits a new ${existingFolder ? 'member' : 'folder'} without changing selection`, async (t) => {
    const original = {
      saveSessionState: rendererIpc.chat.saveSessionState,
      saveFolderRegistry: rendererIpc.chat.saveFolderRegistry,
    }
    t.after(() => Object.assign(rendererIpc.chat, original))
    rendererIpc.chat.saveSessionState = async () => Result.ok(undefined)
    rendererIpc.chat.saveFolderRegistry = async () => Result.ok(undefined)
    const f = hookFixture()
    const before = getChatState()
    const selectedFolder = before.folders[0]!
    await f.send({
      ...f.event,
      sessionId: 'background-member',
      folderId: existingFolder ? selectedFolder.id : 'background-folder',
      space: 'project',
      workspaceRoot: '/background-workspace',
      activate: false,
    })
    const after = getChatState()
    assert.equal(after.activeFolderId, before.activeFolderId)
    assert.equal(
      after.folders.find((folder) => folder.id === selectedFolder.id)?.activeMemberSessionId,
      selectedFolder.activeMemberSessionId
    )
    assert.equal(
      after.sessions.find((session) => session.id === 'background-member')?.rootPath,
      '/background-workspace'
    )
    assert.equal(f.calls.includes('admit'), true)
  })
}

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
  const other = createFreshFolder().session
  setChatState((state) => ({
    ...state,
    sessions: [...state.sessions, { ...other, folderId: f.session.folderId }],
  }))
  const toOther = {
    ...f.event,
    sessionId: other.id,
    messageId: 'peer-a-to-b',
    message: 'A to B',
    queued: true,
    peerOrigin: { sessionId: f.session.id, title: 'A', folderId: f.session.folderId },
  }
  const toFirst = {
    ...f.event,
    messageId: 'peer-b-to-a',
    message: 'B to A',
    queued: true,
    peerOrigin: { sessionId: other.id, title: 'B', folderId: f.session.folderId },
  }
  await f.send(toOther)
  await f.send(toFirst)
  const state = getChatState()
  const snapshots = state.sessions.map((session) => serializeSessionForDisk(session))
  setChatState({
    ...state,
    sessions: snapshots.map((snapshot) => restoreSessionFromDisk(JSON.parse(snapshot))),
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
