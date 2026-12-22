import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'

import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import type { ChatSessionStateSaveSnapshot } from '@velaros/ipc'

import { Result } from '@velaros-ai/velaros/core/result'

import { DefaultChatConfig } from '@shared/constants/config'

import { queuedComposerDraftStore } from '../../../../../src/renderer/src/hooks/chat/composer/QueuedComposerDraftStore'
import {
  discardComposerDraft,
  installComposerDraft,
  preloadChatComposerReasoning,
  snapshotComposerDraft,
} from '../../../../../src/renderer/src/hooks/chat/composer/useChatComposerDraftState'
import { createChatPersistenceSubscription } from '../../../../../src/renderer/src/hooks/chat/runtime/hooks/useChatPersistence'
import {
  useChatSessionActions,
  type UseChatSessionActionsReturn,
} from '../../../../../src/renderer/src/hooks/chat/runtime/hooks/useChatSessionActions'
import { chatSessionLifecycleOperations } from '../../../../../src/renderer/src/hooks/chat/runtime/models/chatSessionLifecycleOperations'
import {
  ensureCurrentChatSession,
  chatStore,
  getChatState,
  getDisplayedChatSession,
  setChatDiskSessionHydrated,
  setChatState,
} from '../../../../../src/renderer/src/hooks/chat/runtime/models/chatStore'
import type { StoredChatSession } from '../../../../../src/renderer/src/hooks/chat/runtime/models/chatTypes'
import {
  flushSessionToDisk,
  serializeFolderRegistry,
} from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionDiskIO'
import {
  createFolder,
  createSession,
} from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  restoreFoldersFromRegistry,
  restoreSessionFromDisk,
  serializeSessionForDiskSnapshot,
} from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionPersistence'
import { planImmediateChatSessionPersistence } from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionPersistencePolicy.pure'
import { rendererIpc } from '../../../../../src/renderer/src/ipc'
import { resolveEffectiveProviderModelSelection } from '../../../../../src/renderer/src/utils/model/modelOptions.utils'

function restoreSavedSession(snapshot: ChatSessionStateSaveSnapshot) {
  const stored = JSON.parse(
    JSON.stringify({
      ...snapshot.session,
      messages: snapshot.timeline.messages,
      messagePaging: snapshot.timeline.messagePaging,
      workerThreads: snapshot.workerThreads,
    })
  ) as StoredChatSession
  return restoreSessionFromDisk(stored, snapshot.payloads)
}

function fixture(t: TestContext, count = 1) {
  const sessions = Array.from({ length: count }, (_, index) =>
    createSession({
      id: `lifecycle-${index}`,
      folderId: 'lifecycle-task',
      personId: '1a58f3bd-e811-4cb3-b3da-d922f401d402',
    })
  )
  const folder = {
    ...createFolder({ id: 'lifecycle-task', title: 'Task' }),
    archivedAt: 10,
    memberSessionIds: sessions.map((session) => session.id),
  }
  setChatState({ folders: [folder], sessions, activeSessionId: null })
  setChatDiskSessionHydrated(true)
  const disk = new Map(sessions.map((session) => [session.id, session]))
  let registry = serializeFolderRegistry(getChatState())
  const calls: string[] = []
  const registryFailure = Promise.withResolvers<unknown>()
  let conversationRefreshes = 0
  const cacheFlushes: string[] = []
  const original = {
    deleteSessionState: rendererIpc.chat.deleteSessionState,
    deleteSession: rendererIpc.chat.deleteSession,
    saveFolderRegistrySync: rendererIpc.chat.saveFolderRegistrySync,
    saveSessionStateSync: rendererIpc.chat.saveSessionStateSync,
    saveFolderRegistry: rendererIpc.chat.saveFolderRegistry,
    saveSessionState: rendererIpc.chat.saveSessionState,
  }
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
      },
    },
  })
  rendererIpc.chat.deleteSessionState = async (id) => {
    calls.push(id)
    disk.delete(id)
    return Result.ok(undefined)
  }
  rendererIpc.chat.deleteSession = async () => Result.ok(undefined)
  rendererIpc.chat.saveSessionStateSync = () => {
    throw new Error('lifecycle actions must use the persistence subscription')
  }
  rendererIpc.chat.saveFolderRegistrySync = () => {
    throw new Error('lifecycle actions must use the persistence subscription')
  }
  rendererIpc.chat.saveSessionState = async (request) => {
    disk.set(request.sessionId, restoreSavedSession(request.snapshot))
    return Result.ok(undefined)
  }
  rendererIpc.chat.saveFolderRegistry = async (request) => {
    registry = request.snapshot
    return Result.ok(undefined)
  }
  const subscription = createChatPersistenceSubscription((error) => registryFailure.resolve(error))
  t.after(async () => {
    try {
      subscription.dispose()
      const ids = new Set([...sessions, ...getChatState().sessions].map((session) => session.id))
      await Promise.all([...ids].map((id) => flushSessionToDisk(id)))
    } finally {
      Object.assign(rendererIpc.chat, original)
      if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow)
      else Reflect.deleteProperty(globalThis, 'window')
      for (const session of sessions) queuedComposerDraftStore.discardScope(session.id)
    }
  })
  let captured: UseChatSessionActionsReturn | undefined
  function Capture() {
    captured = useChatSessionActions({
      locale: 'en-US',
      flushSessionCache: (id) => cacheFlushes.push(id),
      bumpConversationVersion: () => {
        conversationRefreshes += 1
      },
    })
    return null
  }
  renderToString(createElement(Capture))
  assert.ok(captured)
  return {
    actions: captured,
    sessions,
    folder,
    disk,
    calls,
    registryFailure: registryFailure.promise,
    cacheFlushes,
    conversationRefreshes: () => conversationRefreshes,
    restoredFolders: () => restoreFoldersFromRegistry(registry, [...disk.values()]),
  }
}

void test('startup registers the displayed new conversation once and preserves a restored selection', (t) => {
  const f = fixture(t, 0)
  const displayed = getDisplayedChatSession()
  const id = ensureCurrentChatSession()
  assert.equal(id, displayed.id)
  assert.equal(getChatState().activeSessionId, id)
  assert.deepEqual(
    getChatState().sessions.map((session) => session.id),
    [id]
  )
  assert.equal(ensureCurrentChatSession(), id)
  assert.equal(getChatState().sessions.length, 1)
  const restored = createSession({ id: 'restored-chat' })
  setChatState({ folders: [], sessions: [restored], activeSessionId: restored.id })
  assert.equal(ensureCurrentChatSession(), restored.id)
  assert.equal(getChatState().sessions.length, 1)
  assert.equal(f.actions.ensureCurrentSession(), restored.id)
})

void test('explicit model selections persist independently for empty member sessions and restore on restart', (t) => {
  const f = fixture(t, 2)
  const baseline = planImmediateChatSessionPersistence(f.sessions, {}, { baselineOnly: true })
  f.actions.setSessionModelSelection('velaros', ' model-a ', { sessionId: f.sessions[0].id })
  f.actions.setSessionModelSelection('openai', 'model-b', { sessionId: f.sessions[1].id })

  const plan = planImmediateChatSessionPersistence(getChatState().sessions, baseline.fingerprints)
  assert.equal(plan.sessions.length, 2)
  const restored = [...plan.sessions]
    .sort((left, right) => left.id.localeCompare(right.id))
    .map((session) => restoreSavedSession(serializeSessionForDiskSnapshot(session)))
  assert.deepEqual(
    restored.map(({ selectedProvider, selectedModel }) => ({ selectedProvider, selectedModel })),
    [
      { selectedProvider: 'velaros', selectedModel: 'model-a' },
      { selectedProvider: 'openai', selectedModel: 'model-b' },
    ]
  )
  assert.deepEqual(
    planImmediateChatSessionPersistence(getChatState().sessions, plan.fingerprints).sessions,
    []
  )

  const before = getChatState().sessions[0]
  f.actions.setSessionModelSelection(before.selectedProvider!, before.selectedModel, {
    sessionId: before.id,
  })
  assert.equal(getChatState().sessions[0], before)
})

void test('explicitly selecting the current default keeps that model when the global default changes', (t) => {
  const f = fixture(t)
  const currentDefault = { ...DefaultChatConfig, model: 'initial-model' }
  setChatState((state) => ({
    ...state,
    activeSessionId: f.sessions[0].id,
    folders: state.folders.map((folder) => ({ ...folder, archivedAt: null })),
  }))
  f.actions.setSessionModelSelection(currentDefault.provider, currentDefault.model)
  const session = getChatState().sessions[0]
  assert.equal(session.selectedProvider, currentDefault.provider)
  assert.equal(session.selectedModel, currentDefault.model)
  assert.deepEqual(
    resolveEffectiveProviderModelSelection({
      config: { ...currentDefault, model: 'another-model' },
      providerRuntimeConfigs: [],
      selectedProvider: session.selectedProvider,
      selectedModel: session.selectedModel,
    }),
    currentDefault
  )
})

void test('changing only the model or provider schedules only that member for immediate persistence', (t) => {
  const f = fixture(t, 2)
  f.actions.setSessionModelSelection('velaros', 'model-a', { sessionId: f.sessions[0].id })
  const baseline = planImmediateChatSessionPersistence(
    getChatState().sessions,
    {},
    { baselineOnly: true }
  )
  assert.deepEqual(baseline.sessions, [])

  f.actions.setSessionModelSelection('velaros', 'model-b', { sessionId: f.sessions[0].id })
  const modelPlan = planImmediateChatSessionPersistence(
    getChatState().sessions,
    baseline.fingerprints
  )
  assert.deepEqual(
    modelPlan.sessions.map((session) => session.id),
    [f.sessions[0].id]
  )

  f.actions.setSessionModelSelection('openai', 'model-b', { sessionId: f.sessions[0].id })
  const providerPlan = planImmediateChatSessionPersistence(
    getChatState().sessions,
    modelPlan.fingerprints
  )
  assert.deepEqual(
    providerPlan.sessions.map((session) => session.id),
    [f.sessions[0].id]
  )
  assert.equal(getChatState().sessions[1], f.sessions[1])
})

void test('selecting the current member preserves the transcript generation', (t) => {
  const f = fixture(t)
  setChatState((state) => ({
    ...state,
    activeSessionId: f.sessions[0].id,
    folders: state.folders.map((folder) => ({ ...folder, archivedAt: null })),
    sessions: state.sessions.map((session) => ({
      ...session,
    })),
  }))
  const before = getChatState()
  f.actions.selectSession(f.sessions[0].id)
  assert.equal(getChatState(), before)
  assert.equal(f.conversationRefreshes(), 0)
  assert.deepEqual(f.cacheFlushes, [])
})

void test('selecting another member refreshes and flushes the target transcript', (t) => {
  const f = fixture(t, 2)
  setChatState((state) => ({
    ...state,
    activeSessionId: f.sessions[0].id,
    folders: state.folders.map((folder) => ({ ...folder, archivedAt: null })),
    sessions: state.sessions.map((session) => ({
      ...session,
    })),
  }))
  f.actions.selectSession(f.sessions[1].id)
  assert.equal(getChatState().activeSessionId, f.sessions[1].id)
  assert.equal(f.conversationRefreshes(), 1)
  assert.deepEqual(f.cacheFlushes, [f.sessions[1].id])
  f.actions.selectSession(f.sessions[1].id)
  assert.equal(f.conversationRefreshes(), 1)
})

void test('disk deletion failure retains the task and reports failure with a retryable owner', async (t) => {
  const f = fixture(t)
  const error = new Error('EACCES while deleting task')
  rendererIpc.chat.deleteSessionState = async () => {
    throw error
  }
  await assert.rejects(f.actions.deleteSession(f.folder.id), error)
  assert.equal(getChatState().folders[0], f.folder)
  assert.equal(getChatState().sessions[0], f.sessions[0])
  assert.equal(f.restoredFolders().length, 1)
  assert.equal(chatSessionLifecycleOperations.snapshot().size, 0)
})

void test('partial task deletion settles confirmed members and retry only deletes the remaining members', async (t) => {
  const f = fixture(t, 2)
  let rejectSecond = true
  rendererIpc.chat.deleteSessionState = async (id) => {
    f.calls.push(id)
    if (id === f.sessions[1].id && rejectSecond) throw new Error('second member unavailable')
    f.disk.delete(id)
    return Result.ok(undefined)
  }
  await assert.rejects(f.actions.deleteSession(f.folder.id), /second member unavailable/)
  assert.deepEqual(
    getChatState().sessions.map((session) => session.id),
    [f.sessions[1].id]
  )
  assert.deepEqual(f.restoredFolders()[0].memberSessionIds, [f.sessions[1].id])
  rejectSecond = false
  await f.actions.deleteSession(f.folder.id)
  assert.deepEqual(f.calls, [f.sessions[0].id, f.sessions[1].id, f.sessions[1].id])
  assert.deepEqual(getChatState().folders, [])
  assert.deepEqual(f.restoredFolders(), [])
})

void test('duplicate delete and restore are blocked before React rerenders', async (t) => {
  const f = fixture(t)
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  rendererIpc.chat.deleteSessionState = async () => {
    await pending
    return Result.ok(undefined)
  }
  const deleting = f.actions.deleteSession(f.folder.id)
  try {
    await assert.rejects(f.actions.deleteSession(f.folder.id), { code: 'CONFLICT' })
    await assert.rejects(f.actions.unarchiveSession(f.folder.id), { code: 'CONFLICT' })
    assert.deepEqual(
      [...chatSessionLifecycleOperations.snapshot()],
      [f.folder.id, f.sessions[0].id]
    )
  } finally {
    release()
    await deleting
  }
  assert.equal(chatSessionLifecycleOperations.snapshot().size, 0)
})

void test('unrelated session operations and moves proceed while overlapping deletion is pending', async (t) => {
  const f = fixture(t, 3)
  const [first, second, movable] = f.sessions
  const firstGate = Promise.withResolvers<void>()
  const secondGate = Promise.withResolvers<void>()
  rendererIpc.chat.deleteSessionState = async (id) => {
    f.calls.push(id)
    await (id === first.id ? firstGate.promise : secondGate.promise)
    f.disk.delete(id)
    return Result.ok(undefined)
  }
  const deletingFirst = f.actions.deleteWorkspace(first.id)
  const deletingSecond = f.actions.deleteWorkspace(second.id)
  try {
    assert.deepEqual([...chatSessionLifecycleOperations.snapshot()], [first.id, second.id])
    await assert.rejects(f.actions.deleteWorkspace(first.id), { code: 'CONFLICT' })
    await assert.rejects(f.actions.deleteSession(f.folder.id), { code: 'CONFLICT' })

    f.actions.moveSidebarFolderMember({ memberSessionId: movable.id, targetFolderId: null })
    assert.equal(
      getChatState().sessions.find((session) => session.id === movable.id)?.folderId,
      null
    )
    await f.actions.archiveWorkspace(movable.id)
    assert.notEqual(
      getChatState().sessions.find((session) => session.id === movable.id)?.archivedAt,
      null
    )
    firstGate.resolve()
    await deletingFirst
    assert.deepEqual([...chatSessionLifecycleOperations.snapshot()], [second.id])
  } finally {
    firstGate.resolve()
    secondGate.resolve()
    await Promise.all([deletingFirst, deletingSecond])
  }
  assert.deepEqual(f.calls, [first.id, second.id])
  assert.deepEqual(
    getChatState().sessions.map((session) => session.id),
    [movable.id]
  )
  assert.equal(chatSessionLifecycleOperations.snapshot().size, 0)
})

void test('background archive save failure does not block organization changes or roll back later edits', async (t) => {
  const f = fixture(t)
  setChatState((state) => ({
    ...state,
    folders: state.folders.map((folder) => ({ ...folder, archivedAt: null })),
  }))
  const saved = rendererIpc.chat.saveFolderRegistry
  const error = new Error('registry unavailable')
  rendererIpc.chat.saveFolderRegistry = async () => {
    throw error
  }
  try {
    await f.actions.archiveSession(f.folder.id)
    assert.notEqual(getChatState().folders[0].archivedAt, null)
    setChatState((state) => ({
      ...state,
      folders: state.folders.map((folder) => ({ ...folder, title: 'Latest user title' })),
    }))
    assert.equal(await f.registryFailure, error)
  } finally {
    rendererIpc.chat.saveFolderRegistry = saved
  }
  assert.equal(getChatState().folders[0].title, 'Latest user title')
  assert.notEqual(getChatState().folders[0].archivedAt, null)
})

void test('new conversations and person selection remain usable when background saving fails', async (t) => {
  const f = fixture(t)
  const saved = rendererIpc.chat.saveSessionState
  const error = new Error('session storage unavailable')
  rendererIpc.chat.saveSessionState = async () => {
    throw error
  }
  const id = f.actions.startNewChat({ personId: f.sessions[0].personId })
  assert.equal(getDisplayedChatSession().id, id)
  assert.equal(getDisplayedChatSession().personId, f.sessions[0].personId)
  try {
    await assert.rejects(flushSessionToDisk(id), error)
  } finally {
    rendererIpc.chat.saveSessionState = saved
  }
  await flushSessionToDisk(id)
  assert.equal(f.disk.get(id)?.personId, f.sessions[0].personId)
})

void test('new and welcome-page conversations inherit model, reasoning, and execution modes', (t) => {
  const f = fixture(t)
  const previous = {
    ...f.sessions[0],
    selectedProvider: 'openai' as const,
    selectedModel: 'chosen-model',
    goalMode: true,
  }
  setChatState({
    folders: [{ ...f.folder, archivedAt: null }],
    sessions: [previous],
    activeSessionId: previous.id,
  })
  preloadChatComposerReasoning(previous.id, 'high')
  const priorDraft = snapshotComposerDraft(previous.id)
  assert.ok(priorDraft)
  discardComposerDraft(previous.id)
  installComposerDraft(previous.id, {
    ...priorDraft,
    input: 'previous draft',
    files: [],
    showThinkingProcess: true,
  })

  const newSessionId = f.actions.startNewChat()
  const initialInput = 'Report a VelarOS problem'
  const feedbackSessionId = f.actions.startNewChat({ initialInput })
  assert.equal(getDisplayedChatSession().id, feedbackSessionId)
  assert.deepEqual(getDisplayedChatSession().messages, [])
  f.actions.clearActiveSessionSelection()
  const welcome = getDisplayedChatSession()
  const created = getChatState().sessions.find((session) => session.id === newSessionId)!
  const feedback = getChatState().sessions.find((session) => session.id === feedbackSessionId)!
  for (const session of [created, feedback, welcome]) {
    assert.equal(session.selectedProvider, previous.selectedProvider)
    assert.equal(session.selectedModel, previous.selectedModel)
    assert.equal(session.goalMode, true)

    assert.equal(session.personId, null)
    const draft = snapshotComposerDraft(session.id)
    assert.equal(draft?.thinkingDepth, 'high')
    assert.equal(draft?.showThinkingProcess, true)
    assert.equal(draft?.input, session.id === feedbackSessionId ? initialInput : '')
  }
  assert.equal(snapshotComposerDraft(previous.id)?.input, 'previous draft')
  t.after(() => {
    for (const id of [previous.id, newSessionId, feedbackSessionId, welcome.id])
      discardComposerDraft(id)
  })
})

void test('running sessions can be archived and deletion delegates cancellation to Main', async (t) => {
  const f = fixture(t)
  setChatState((state) => ({
    ...state,
    folders: state.folders.map((folder) => ({ ...folder, archivedAt: null })),
    sessions: state.sessions.map((session) => ({
      ...session,
      isStreaming: false,
      runtime: { ...session.runtime, status: 'awaiting-input' },
    })),
  }))
  await f.actions.archiveWorkspace(f.sessions[0].id)
  assert.notEqual(getChatState().sessions[0].archivedAt, null)
  assert.equal(getChatState().sessions[0].runtime.status, 'awaiting-input')
  await f.actions.archiveSession(f.folder.id)
  assert.notEqual(getChatState().folders[0].archivedAt, null)
  assert.equal(getChatState().sessions[0].runtime.status, 'awaiting-input')
  await flushSessionToDisk(f.sessions[0].id)
  await f.actions.deleteSession(f.folder.id)
  assert.deepEqual(f.calls, [f.sessions[0].id])
})

void test('deletion waits for the complete restored member list', async (t) => {
  const f = fixture(t)
  setChatDiskSessionHydrated(false)
  await assert.rejects(f.actions.deleteSession(f.folder.id), /restoring/i)
  assert.deepEqual(f.calls, [])
  assert.equal(getChatState().sessions.length, 1)
})

void test('person selection applies to the next run without resetting visible history or transcript generation', async (t) => {
  const f = fixture(t)
  const session = {
    ...f.sessions[0],
    messages: [{ id: 'visible', role: 'assistant' as const, timestamp: 10, blocks: [] }],
    isStreaming: true,
  }
  setChatState({
    folders: [{ ...f.folder, archivedAt: null }],
    sessions: [session],
    activeSessionId: session.id,
  })
  const writes: unknown[] = []
  const saved = rendererIpc.chat.saveSessionState
  rendererIpc.chat.saveSessionState = async (request) => {
    writes.push(request.snapshot.session.personId)
    return saved(request)
  }
  f.actions.setSessionPersonId(null)
  const selected = getDisplayedChatSession()
  assert.equal(selected.id, session.id)
  assert.equal(selected.personId, null)
  assert.strictEqual(selected.messages, session.messages)
  assert.equal(selected.isStreaming, true)
  assert.equal(f.conversationRefreshes(), 0)
  await flushSessionToDisk(session.id)
  assert.deepEqual(writes, [null])
})

void test('recruiting into a placeholder publishes one bound session and rejects a stale target', async (t) => {
  const f = fixture(t, 0)
  f.actions.setSessionModelSelection('velaros', 'selected-model')
  const { id } = getDisplayedChatSession()
  preloadChatComposerReasoning(id, 'high')
  const draft = snapshotComposerDraft(id)
  assert.ok(draft)
  discardComposerDraft(id)
  installComposerDraft(id, { ...draft, files: [], input: '还没发送的草稿' })
  t.after(() => discardComposerDraft(id))
  const personId = crypto.randomUUID()
  const published: unknown[] = []
  const unsubscribe = chatStore.subscribe((state) =>
    published.push(state.chat.sessions.map((session) => session.personId))
  )
  try {
    assert.equal(f.actions.setSessionPersonId(personId, id), true)
    assert.equal(f.actions.setSessionPersonId(personId, id), true)
  } finally {
    unsubscribe()
  }
  assert.deepEqual(published, [[personId]])
  assert.equal(snapshotComposerDraft(id)?.input, '还没发送的草稿')
  assert.equal(getDisplayedChatSession().id, id)
  assert.equal(getDisplayedChatSession().selectedModel, 'selected-model')
  await flushSessionToDisk(id)
  assert.equal(f.disk.get(id)?.personId, personId)
  const next = f.actions.startNewChat()
  t.after(() => discardComposerDraft(next))
  assert.equal(f.actions.setSessionPersonId(crypto.randomUUID(), id), false)
  assert.equal(getDisplayedChatSession().id, next)
  assert.equal(getDisplayedChatSession().personId, null)
  assert.equal(getChatState().sessions.find((session) => session.id === id)?.personId, personId)
})

void test('model and mode preferences stay in the placeholder until a conversation is materialized', (t) => {
  const f = fixture(t)
  setChatState({ folders: [], sessions: [], activeSessionId: null })
  const id = getDisplayedChatSession().id
  f.actions.setSessionModelSelection('velaros', 'selected-model')
  f.actions.setSessionGoalMode(true)
  assert.equal(getChatState().sessions.length, 0)
  assert.equal(getDisplayedChatSession().id, id)
  assert.equal(getDisplayedChatSession().selectedModel, 'selected-model')
  assert.equal(getDisplayedChatSession().goalMode, true)
  assert.equal(f.actions.ensureCurrentSession(), id)
  assert.equal(getChatState().sessions[0].selectedModel, 'selected-model')
  assert.equal(getChatState().sessions[0].goalMode, true)
})
