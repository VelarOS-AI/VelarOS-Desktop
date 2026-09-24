import { Result } from '@velaros-ai/core/result'
import { rendererIpc } from '../../../../../../src/renderer/src/ipc'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  createHookSendTask,
  resumeHookConfirmation,
} from '../../../../../../src/renderer/src/hooks/chat/runtime/hooks/useChat/useChatGatewayBridges'
import {
  getChatState,
  setChatState,
  updateChatSession,
} from '../../../../../../src/renderer/src/hooks/chat/runtime/models/chatStore'
import { createFreshFolder } from '../../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  beginChatStop,
  settleChatStop,
} from '../../../../../../src/renderer/src/hooks/chat/state/stream/chatStopSettlement.pure'
import {
  QueuedComposerDraftStore,
  type EnqueueQueuedComposerDraftInput,
} from '../../../../../../src/renderer/src/hooks/chat/composer/QueuedComposerDraftStore'
import { submitWidgetPrompt } from '../../../../../../src/renderer/src/hooks/chat/bridges/widgetPromptSubmission.pure'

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
      setPendingClientRequest: (_id, value) => {
        if (value === null) calls.push('clear')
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

for (const stage of ['prepareWorkspace'] as const) {
  for (const action of ['stop', 'delete', 'supersede'] as const) {
    test(`Hook ${stage}: ${action} before admission never launches the old input`, async () => {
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

test('Hook rejects concurrent input while the first input is preparing', async () => {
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

test('Hook late admission error reports failure without settling a new input', async () => {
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

test('Hook own preparation failure settles its state and remains reportable to sender', async () => {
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
    runProfile: 'balanced',
    thinkingDepth: 'medium',
    promptFeatures: [],
    goalMode: false,
    planMode: true,
    selectedSkillIds: ['chosen-skill'],
    agentSurfaceId: null,
    surfaceContextBlock: null,
    developerContext: null,
  }
  const queue = {
    enqueueDraft: (value: EnqueueQueuedComposerDraftInput, options: { paused: boolean }) =>
      store.enqueue('original', value, options),
    submitDraftById: (id: string, submit: Parameters<typeof store.submit>[2]) =>
      store.submit('original', id, submit),
  }
  return { store, draft, queue }
}

test('Widget rejection and throws retain the original task input and its selected modes', async () => {
  for (const throws of [false, true]) {
    const f = widgetFixture()
    const entered = gate()
    const released = gate()
    const pending = submitWidgetPrompt({
      ...f,
      delivery: 'current',
      submit: async (item) => {
        assert.equal(item.planMode, true)
        assert.deepEqual(item.selectedSkillIds, ['chosen-skill'])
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

test('Widget clicks while awaiting interaction stay paused; native after-current input can drain later', async () => {
  for (const delivery of ['paused', 'after-current'] as const) {
    const f = widgetFixture()
    let sent = 0
    const submit = async () => {
      sent++
      return true
    }
    await submitWidgetPrompt({ ...f, delivery, submit })
    assert.equal(sent, 0)
    await f.store.drain('original', { busy: false, paused: false }, submit)
    assert.equal(sent, delivery === 'paused' ? 0 : 1)
  }
})

test('Widget in-flight receipt cannot recreate a deleted task queue', async () => {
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

test('Widget immediate submission preserves the pause on an earlier failed input', async () => {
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

test('Hook retry with the same message identity cannot be claimed by a timed-out delivery', async () => {
  const oldEntered = gate(),
    retryEntered = gate(),
    oldReady = gate(),
    retryReady = gate()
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

test('Hook confirmation resume settles the observed card; duplicate and stale notifications do not reset a newer wait', () => {
  const f = hookFixture()
  updateChatSession(f.session.id, (session) => ({
    ...session,
    runtime: {
      ...session.runtime,
      status: 'awaiting-confirmation',
      awaitingConfirmationId: 'observed-card',
    },
  }))
  let primed = 0
  const ports = {
    prepareSessionStreamStart: () => {
      primed++
    },
    markSessionStreaming: () => {},
  }
  resumeHookConfirmation({ sessionId: f.session.id, confirmationId: 'old-card' }, ports)
  assert.equal(primed, 0)
  resumeHookConfirmation({ sessionId: f.session.id, confirmationId: 'observed-card' }, ports)
  assert.equal(primed, 1)
  assert.equal(getChatState().sessions[0]?.runtime.status, 'running')
  assert.equal(getChatState().sessions[0]?.runtime.awaitingConfirmationId, null)
  updateChatSession(f.session.id, (session) => ({
    ...session,
    runtime: {
      ...session.runtime,
      status: 'awaiting-confirmation',
      awaitingConfirmationId: 'new-card',
    },
  }))
  resumeHookConfirmation({ sessionId: f.session.id, confirmationId: 'observed-card' }, ports)
  assert.equal(primed, 1)
  assert.equal(getChatState().sessions[0]?.runtime.awaitingConfirmationId, 'new-card')
})

test('Hook persists an engine binding for a new member in an existing folder before preparation', async (t) => {
  const original = {
    saveFolderRegistrySync: rendererIpc.chat.saveFolderRegistrySync,
    saveSessionState: rendererIpc.chat.saveSessionState,
    saveFolderRegistry: rendererIpc.chat.saveFolderRegistry,
  }
  t.after(() => Object.assign(rendererIpc.chat, original))
  const calls: string[] = []
  rendererIpc.chat.saveSessionState = async () => Result.ok(undefined)
  rendererIpc.chat.saveFolderRegistry = async () => {
    calls.push('async-registry')
    return Result.ok(undefined)
  }
  rendererIpc.chat.saveFolderRegistrySync = (request) => {
    calls.push('binding-persisted')
    assert.equal(request.snapshot.folders.length, 1)
    assert.deepEqual(request.snapshot.folders[0]?.memberExecutionBindings, [
      {
        memberSessionId: 'new-engine',
        kind: 'engine',
        engineId: 'codex',
        workspaceRoot: '/workspace',
      },
    ])
    return Result.ok(undefined)
  }
  const f = hookFixture({
    prepareWorkspace: async () => {
      calls.push('prepare')
      assert.deepEqual(calls, ['binding-persisted', 'prepare'])
    },
  })
  const folder = getChatState().folders[0]!
  await f.send({
    ...f.event,
    sessionId: 'new-engine',
    folderId: folder.id,
    space: 'engine',
    engineId: 'codex',
    workspaceRoot: '/workspace',
  })
  const current = getChatState().folders[0]!
  assert.deepEqual(current.memberSessionIds, [f.session.id, 'new-engine'])
  assert.equal(current.memberExecutionBindings[0]?.memberSessionId, 'new-engine')
  assert.equal(f.calls.includes('admit'), true)
})
