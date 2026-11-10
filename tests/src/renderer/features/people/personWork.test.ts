import assert from 'node:assert/strict'

import type { ChatSessionStateSaveSnapshot, Person } from '@velaros/ipc'
import { mock, test } from 'bun:test'

import { Result } from '@velaros-ai/velaros/core/result'

const writes: Array<{ kind: 'session' | 'registry'; value: unknown }> = []
let rejectRegistry = false

void mock.module('@/ipc', () => ({
  rendererIpc: {
    chat: {
      saveSessionStateSync: ({ snapshot }: { snapshot: ChatSessionStateSaveSnapshot }) => {
        writes.push({ kind: 'session', value: snapshot })
        return Result.ok(undefined)
      },
      saveFolderRegistrySync: ({ snapshot }: { snapshot: unknown }) => {
        if (rejectRegistry) throw new Error('registry unavailable')
        writes.push({ kind: 'registry', value: snapshot })
        return Result.ok(undefined)
      },
    },
  },
}))

const { startPersonWork } = await import('@/features/people/personWork')
const { startChatSession } = await import('@/hooks/chat/state/session/chatSessionCreation')
const { chatStore, getChatState, setChatDiskSessionHydrated, setChatState } =
  await import('@/hooks/chat/runtime/models/chatStore')
const { createFolder } = await import('@/hooks/chat/state/session/chatSessionFactories')
const { getPersistableChatSessionsForDisk } =
  await import('@/hooks/chat/state/session/chatSessionPersistencePolicy.pure')

const person: Person = {
  id: 'e9212aa1-3122-4413-b75e-3cc7ca6adaad',
  name: 'Lin',
  templateId: 'engineering',
  templateVersion: 1,
  createdAt: 1,
  configuration: {
    instructions: 'Build the requested software.',
    preferences: { language: 'auto', responseStyle: 'concise' },
    capabilities: [],
    tools: ['velaros:project'],
  },
}

test('a person can start independent sessions across teams, and failed registration does not publish state', () => {
  setChatState({ folders: [], sessions: [], activeFolderId: '' })
  setChatDiskSessionHydrated(false)
  assert.throws(() => startPersonWork(person), /hydrated/u)
  assert.equal(writes.length, 0)

  setChatDiskSessionHydrated(true)
  const placeholder = chatStore.getState().placeholder!.session
  const firstId = startPersonWork(person)
  const firstTeam = getChatState().activeFolderId
  const secondId = startPersonWork(person, firstTeam)
  const thirdId = startPersonWork(person)
  const otherPerson = { ...person, id: '7a639393-de6c-4fb7-9800-a869efff1fbf', name: 'Zhou' }
  const fourthId = startPersonWork(otherPerson, firstTeam)
  const state = getChatState()
  assert.equal(new Set([firstId, secondId, thirdId, fourthId]).size, 4)
  assert.equal(state.folders.length, 2)
  assert.equal(state.sessions.filter((session) => session.personId === person.id).length, 3)
  assert.equal(state.sessions.find((session) => session.id === fourthId)!.personId, otherPerson.id)
  assert.equal(state.folders.find((folder) => folder.id === firstTeam)!.memberSessionIds.length, 3)
  assert.deepEqual(
    writes.map((write) => write.kind),
    ['session', 'registry', 'session', 'registry', 'session', 'registry', 'session', 'registry']
  )
  assert.equal((writes[0]!.value as ChatSessionStateSaveSnapshot).session.personId, person.id)
  assert.equal(getPersistableChatSessionsForDisk([placeholder, ...state.sessions]).length, 4)

  const archived = { ...createFolder({ id: 'archived' }), archivedAt: 1 }
  setChatState({ ...state, folders: [archived, ...state.folders] })
  assert.throws(() => startPersonWork(person, archived.id), /archived/u)
  assert.throws(() => startPersonWork(person, 'missing'), /missing/u)

  const before = getChatState()
  rejectRegistry = true
  assert.throws(() => startPersonWork(person, firstTeam), /registry unavailable/u)
  assert.strictEqual(getChatState(), before)
})

test('ordinary workspaces coexist with person work in one registered group without persisting the placeholder', () => {
  rejectRegistry = false
  writes.length = 0
  setChatState({ folders: [], sessions: [], activeFolderId: '' })
  setChatDiskSessionHydrated(true)
  const placeholder = chatStore.getState().placeholder!.session
  const systemId = startChatSession({ personId: null, space: 'system' })
  const folderId = getChatState().activeFolderId
  const projectId = startChatSession({
    personId: null,
    folderId,
    space: 'project',
    projectRef: '/work/project',
  })
  const browserId = startChatSession({
    personId: null,
    folderId,
    space: 'browser',
    browserSiteUrl: 'https://example.com/',
  })
  const personId = startPersonWork(person, folderId)
  const state = getChatState()
  assert.equal(state.folders.length, 1)
  assert.deepEqual(state.folders[0]!.memberSessionIds, [systemId, projectId, browserId, personId])
  assert.equal(state.sessions.find((session) => session.id === systemId)!.personId, null)
  assert.equal(
    state.sessions.find((session) => session.id === projectId)!.rootPath,
    '/work/project'
  )
  assert.equal(state.sessions.find((session) => session.id === browserId)!.resourceView, 'browser')
  assert.equal(state.sessions.find((session) => session.id === personId)!.personId, person.id)
  assert.equal(getPersistableChatSessionsForDisk([placeholder, ...state.sessions]).length, 4)
  assert.deepEqual(
    writes
      .filter((write) => write.kind === 'session')
      .map((write) => (write.value as ChatSessionStateSaveSnapshot).session.personId),
    [null, null, null, person.id]
  )
})
