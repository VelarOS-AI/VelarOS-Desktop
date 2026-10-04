import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'

import { createElement } from 'react'
import { renderToString } from 'react-dom/server'

import { Result } from '@velaros-ai/core/result'

import { queuedComposerDraftStore } from '../../../../../src/renderer/src/hooks/chat/composer/QueuedComposerDraftStore'
import {
  useChatSessionActions,
  type UseChatSessionActionsReturn,
} from '../../../../../src/renderer/src/hooks/chat/runtime/hooks/useChatSessionActions'
import { chatSessionLifecycleOperations } from '../../../../../src/renderer/src/hooks/chat/runtime/models/chatSessionLifecycleOperations'
import {
  getChatState,
  setChatDiskSessionHydrated,
  setChatState,
} from '../../../../../src/renderer/src/hooks/chat/runtime/models/chatStore'
import { serializeFolderRegistry } from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionDiskIO'
import {
  createFolder,
  createSession,
} from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import { restoreFoldersFromRegistry } from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionPersistence'
import { rendererIpc } from '../../../../../src/renderer/src/ipc'

function fixture(t: TestContext, count = 1) {
  const sessions = Array.from({ length: count }, (_, index) =>
    createSession({ id: `lifecycle-${index}`, folderId: 'lifecycle-task' })
  )
  const folder = {
    ...createFolder({ id: 'lifecycle-task', title: 'Task' }),
    archivedAt: 10,
    memberSessionIds: sessions.map((session) => session.id),
    activeMemberSessionId: sessions[0].id,
  }
  setChatState({ folders: [folder], sessions, activeFolderId: '' })
  setChatDiskSessionHydrated(true)
  const disk = new Map(sessions.map((session) => [session.id, session]))
  let registry = serializeFolderRegistry(getChatState())
  const calls: string[] = []
  let conversationRefreshes = 0
  const cacheFlushes: string[] = []
  const original = {
    deleteSessionState: rendererIpc.chat.deleteSessionState,
    deleteSession: rendererIpc.chat.deleteSession,
    saveFolderRegistrySync: rendererIpc.chat.saveFolderRegistrySync,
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
  rendererIpc.chat.saveFolderRegistrySync = (request) => {
    registry = request.snapshot
    return Result.ok(undefined)
  }
  t.after(() => {
    Object.assign(rendererIpc.chat, original)
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow)
    else Reflect.deleteProperty(globalThis, 'window')
    for (const session of sessions) queuedComposerDraftStore.discardScope(session.id)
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
    cacheFlushes,
    conversationRefreshes: () => conversationRefreshes,
    restoredFolders: () => restoreFoldersFromRegistry(registry, [...disk.values()]),
  }
}

void test('selecting the current project for file navigation preserves the transcript generation', (t) => {
  const f = fixture(t)
  setChatState((state) => ({
    ...state,
    activeFolderId: f.folder.id,
    folders: state.folders.map((folder) => ({ ...folder, archivedAt: null })),
    sessions: state.sessions.map((session) => ({
      ...session,
      space: 'project',
      rootPath: '/tmp/project-a',
    })),
  }))
  const before = getChatState()
  assert.equal(
    f.actions.selectOrCreateActiveSessionProjectWorkspaceContext(' /tmp/project-a '),
    true
  )
  assert.equal(f.actions.selectActiveSessionWorkspaceContext(f.sessions[0].id), true)
  assert.equal(getChatState(), before)
  assert.equal(f.conversationRefreshes(), 0)
  assert.deepEqual(f.cacheFlushes, [])
})

void test('selecting another project member still refreshes and flushes the target transcript', (t) => {
  const f = fixture(t, 2)
  setChatState((state) => ({
    ...state,
    activeFolderId: f.folder.id,
    folders: state.folders.map((folder) => ({ ...folder, archivedAt: null })),
    sessions: state.sessions.map((session, index) => ({
      ...session,
      space: 'project',
      rootPath: `/tmp/project-${index}`,
    })),
  }))
  assert.equal(f.actions.selectOrCreateActiveSessionProjectWorkspaceContext('/tmp/project-1'), true)
  assert.equal(getChatState().folders[0].activeMemberSessionId, f.sessions[1].id)
  assert.equal(f.conversationRefreshes(), 1)
  assert.deepEqual(f.cacheFlushes, [f.sessions[1].id])
  assert.equal(f.actions.selectOrCreateActiveSessionProjectWorkspaceContext('/tmp/project-1'), true)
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
  assert.equal(chatSessionLifecycleOperations.snapshot(), null)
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
    assert.equal(chatSessionLifecycleOperations.snapshot(), f.folder.id)
  } finally {
    release()
    await deleting
  }
  assert.equal(chatSessionLifecycleOperations.snapshot(), null)
})

void test('archive write failure does not publish or later roll back the user title', async (t) => {
  const f = fixture(t)
  setChatState((state) => ({
    ...state,
    folders: state.folders.map((folder) => ({ ...folder, archivedAt: null })),
  }))
  const saved = rendererIpc.chat.saveFolderRegistrySync
  rendererIpc.chat.saveFolderRegistrySync = () => {
    throw new Error('registry unavailable')
  }
  await assert.rejects(f.actions.archiveSession(f.folder.id), /registry unavailable/)
  assert.equal(getChatState().folders[0].archivedAt, null)
  setChatState((state) => ({
    ...state,
    folders: state.folders.map((folder) => ({ ...folder, title: 'Latest user title' })),
  }))
  rendererIpc.chat.saveFolderRegistrySync = saved
  await f.actions.archiveSession(f.folder.id)
  assert.equal(getChatState().folders[0].title, 'Latest user title')
  assert.notEqual(getChatState().folders[0].archivedAt, null)
})

void test('an awaiting run remains busy even when the streaming flag is false', async (t) => {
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
  await assert.rejects(f.actions.archiveSession(f.folder.id))
  await assert.rejects(f.actions.deleteSession(f.folder.id))
  assert.deepEqual(f.calls, [])
})

void test('deletion waits for the complete restored member list', async (t) => {
  const f = fixture(t)
  setChatDiskSessionHydrated(false)
  await assert.rejects(f.actions.deleteSession(f.folder.id), /restoring/i)
  assert.deepEqual(f.calls, [])
  assert.equal(getChatState().sessions.length, 1)
})
