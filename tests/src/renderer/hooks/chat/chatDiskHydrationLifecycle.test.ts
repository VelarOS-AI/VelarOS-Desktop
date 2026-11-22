import assert from 'node:assert/strict'
import { test } from 'node:test'

import { ChatDiskHydrationMerge } from '../../../../../src/renderer/src/hooks/chat/runtime/hooks/useChat/chatDiskHydrateMerge.pure'
import type { ChatState } from '../../../../../src/renderer/src/hooks/chat/runtime/models/chatTypes'
import {
  archiveFolderInChatState,
  archiveFolderMemberInChatState,
  deleteFolderFromChatState,
  deleteFolderMemberFromChatState,
  moveSidebarFolderMember,
} from '../../../../../src/renderer/src/hooks/chat/state/session/chatFolderState'
import { serializeFolderRegistry } from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionDiskIO'
import {
  createFolder,
  createSession,
} from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import { restoreFoldersFromRegistry } from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionPersistence'

function diskFixture(): ChatState {
  const members = ['first', 'later'].map((id) => createSession({ id, folderId: 'task' }))
  return {
    folders: [
      {
        ...createFolder({ id: 'task', title: 'Saved title' }),
        memberSessionIds: members.map((entry) => entry.id),
      },
    ],
    sessions: members,
    activeSessionId: 'first',
  }
}

function beginHydration() {
  const disk = diskFixture()
  const registry = serializeFolderRegistry(disk)
  const merge = new ChatDiskHydrationMerge({ folders: [], sessions: [], activeSessionId: null })
  const current = merge.merge({
    current: { folders: [], sessions: [], activeSessionId: null },
    diskSessions: [disk.sessions[0]],
    registry,
  })
  return { disk, registry, merge, current }
}

void test('later hydration keeps archive, title and pin changes while adding unloaded members', () => {
  const f = beginHydration()
  const archived = archiveFolderInChatState(f.current, 'task', 123)
  const current = {
    ...archived,
    folders: archived.folders.map((folder) => ({
      ...folder,
      title: 'User title',
      isPinned: true,
    })),
  }
  const next = f.merge.merge({
    current,
    diskSessions: f.disk.sessions,
    registry: f.registry,
  })
  assert.equal(next.folders[0].title, 'User title')
  assert.equal(next.folders[0].archivedAt, 123)
  assert.equal(next.folders[0].isPinned, true)
  assert.deepEqual(new Set(next.folders[0].memberSessionIds), new Set(['first', 'later']))
  assert.equal(next.activeSessionId, null)
  const restored = restoreFoldersFromRegistry(serializeFolderRegistry(next), next.sessions)
  assert.equal(restored[0].title, 'User title')
  assert.equal(restored[0].archivedAt, 123)
})

void test('a deleted task and its unloaded members stay deleted across late hydration receipts', () => {
  const f = beginHydration()
  const draft = createFolder({ id: 'new-task', title: 'New task' })
  const deleted = deleteFolderFromChatState(f.current, 'task')
  const next = f.merge.merge({
    current: { ...deleted, folders: [draft], activeSessionId: null },
    diskSessions: f.disk.sessions,
    registry: f.registry,
  })
  assert.deepEqual(next.sessions, [])
  assert.deepEqual(
    next.folders.map((folder) => folder.id),
    [draft.id]
  )
  assert.equal(next.activeSessionId, null)
  const repeated = f.merge.merge({
    current: next,
    diskSessions: f.disk.sessions,
    registry: f.registry,
  })
  assert.deepEqual(repeated.sessions, [])
  assert.equal(repeated.activeSessionId, null)
})

void test('deleting one member preserves the late sibling and its archived metadata', () => {
  const f = beginHydration()
  f.disk.sessions[1] = { ...f.disk.sessions[1], archivedAt: 80 }
  const secondVisible = { ...f.current, folders: f.disk.folders, sessions: f.disk.sessions }
  const tracked = f.merge.merge({
    current: secondVisible,
    diskSessions: f.disk.sessions,
    registry: f.registry,
  })
  const current = deleteFolderMemberFromChatState(tracked, 'first')
  const next = f.merge.merge({
    current,
    diskSessions: f.disk.sessions,
    registry: f.registry,
  })
  assert.deepEqual(
    next.sessions.map((session) => session.id),
    ['later']
  )
  assert.equal(next.sessions.find((session) => session.id === 'later')?.archivedAt, 80)
})

void test('member archive and ownership changes made while loading survive with the late sibling', () => {
  const f = beginHydration()
  const destination = createFolder({ id: 'destination', title: 'Destination' })
  const withDestination = { ...f.current, folders: [...f.current.folders, destination] }
  const moved = moveSidebarFolderMember(withDestination, {
    memberSessionId: 'first',
    targetFolderId: destination.id,
    placement: 'inside',
  })
  const current = archiveFolderMemberInChatState(moved, 'first', 90)
  const next = f.merge.merge({
    current,
    diskSessions: f.disk.sessions,
    registry: f.registry,
  })
  assert.equal(next.sessions.find((session) => session.id === 'first')?.folderId, destination.id)
  assert.equal(next.sessions.find((session) => session.id === 'later')?.folderId, 'task')
  assert.equal(next.sessions.find((session) => session.id === 'first')?.archivedAt, 90)
  assert.deepEqual(next.folders.find((folder) => folder.id === 'task')?.memberSessionIds, ['later'])
  assert.equal(new Set(next.folders.map((folder) => folder.id)).size, next.folders.length)
  const repeated = f.merge.merge({
    current: next,
    diskSessions: f.disk.sessions,
    registry: f.registry,
  })
  assert.equal(repeated.sessions.find((session) => session.id === 'first')?.archivedAt, 90)
})

void test('member title edits survive a late disk snapshot', () => {
  const f = beginHydration()
  const edited = {
    ...f.current,
    sessions: f.current.sessions.map((session) => ({
      ...session,
      title: 'Current member name',
      titleManuallyEdited: true,
      updatedAt: session.updatedAt + 1,
    })),
  }
  const next = f.merge.merge({
    current: edited,
    diskSessions: f.disk.sessions,
    registry: f.registry,
  })
  assert.equal(
    next.sessions.find((session) => session.id === 'first')?.title,
    'Current member name'
  )
})

void test('a model chosen after the first hydration receipt survives the full snapshot', () => {
  const f = beginHydration()
  const selected = {
    ...f.current.sessions[0],
    selectedProvider: 'openai' as const,
    selectedModel: 'selected-during-startup',
  }
  const result = f.merge.merge({
    current: { ...f.current, sessions: [selected] },
    diskSessions: f.disk.sessions,
    registry: f.registry,
  })
  const restored = result.sessions.find((session) => session.id === selected.id)
  assert.equal(restored?.selectedProvider, selected.selectedProvider)
  assert.equal(restored?.selectedModel, selected.selectedModel)
})

void test('a running task with no streaming delta stays authoritative during hydration', () => {
  const f = beginHydration()
  const live = {
    ...f.current.sessions[0],
    isStreaming: false,
    runtime: { ...f.current.sessions[0].runtime, status: 'running' as const },
  }
  const current = { ...f.current, sessions: [live] }
  const next = f.merge.merge({
    current,
    diskSessions: f.disk.sessions.map((session) => ({
      ...session,
      updatedAt: session.updatedAt + 10,
    })),
    registry: f.registry,
  })
  assert.equal(
    next.sessions.find((session) => session.id === live.id),
    live
  )
})

void test('changes before the first receipt remain authoritative through the second receipt', () => {
  const disk = diskFixture()
  const registry = serializeFolderRegistry(disk)
  const initial = { ...disk, sessions: [disk.sessions[0]] }
  const merge = new ChatDiskHydrationMerge(initial)
  const changed = archiveFolderInChatState(initial, 'task', 99)
  const first = merge.merge({
    current: changed,
    diskSessions: [disk.sessions[0]],
    registry,
  })
  const second = merge.merge({
    current: first,
    diskSessions: disk.sessions,
    registry,
  })
  assert.equal(second.folders[0].archivedAt, 99)
  assert.equal(second.activeSessionId, null)
  assert.equal(second.sessions.length, 2)
})
