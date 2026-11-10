import assert from 'node:assert/strict'

import type { ChatSessionStateDiskEntry, Team, TeamCatalog } from '@velaros/ipc'
import { mock, test } from 'bun:test'

import { Result } from '@velaros-ai/velaros/core/result'

import { createChatSessionDiskEntry } from '../../fixtures/chatSessionSnapshot'

const PersonId = 'e9212aa1-3122-4413-b75e-3cc7ca6adaad'
let entries: ChatSessionStateDiskEntry[] = []
let readCatalog: () => Promise<TeamCatalog> = async () => ({ teams: [] })

void mock.module('@/ipc', () => ({
  rendererIpc: {
    teams: { catalog: async () => Result.ok(await readCatalog()) },
    chat: { loadAllSessionStates: async () => Result.ok(entries) },
  },
}))

const {
  chatStore,
  getDisplayedChatSession,
  selectTeamExecution,
  setChatState,
  setChatDiskSessionHydrated,
  updateChatSession,
} = await import('@/hooks/chat/runtime/models/chatStore')
const { createFolder, createSession, makeTextBlock } =
  await import('@/hooks/chat/state/session/chatSessionFactories')
const { serializeSessionForDiskSnapshot } =
  await import('@/hooks/chat/state/session/chatSessionPersistence')
const { loadAllSessionsFromDisk } = await import('@/hooks/chat/state/session/chatSessionDiskIO')
const {
  completeTeamSessionHydration,
  ensureTeamSessionsInChatStore,
  refreshTeamCatalog,
  resetTeamCatalog,
  publishTeamSnapshot,
  teamCatalogStore,
} = await import('@/features/teams/teamCatalogStore')

function makeTeam(id = 'team-a', sessionId = 'team-session-a'): Team {
  const binding = { space: 'system', workspaceRoot: null, browserSiteUrl: null }
  return {
    id,
    name: id,
    rules: '',
    binding,
    leaderPersonId: PersonId,
    leaderSessionId: sessionId,
    members: [{ personId: PersonId, responsibility: 'Coordinate delivery' }],
    tasks: [],
    sessions: [
      {
        id: sessionId,
        teamId: id,
        personId: PersonId,
        taskId: null,
        purpose: 'leader',
        binding,
        createdAt: 10,
      },
    ],
    archivedAt: null,
    revision: 1,
    createdAt: 10,
    updatedAt: 10,
  }
}

function reset(): void {
  resetTeamCatalog()
  setChatState({ folders: [], sessions: [], activeFolderId: '' })
  setChatDiskSessionHydrated(false)
  entries = []
}

test('Team selection shares the canonical session cache and leaves Manual selection independent', () => {
  reset()
  const manual = createSession({ id: 'manual-session', folderId: 'manual-folder' })
  const folder = {
    ...createFolder({ id: 'manual-folder' }),
    memberSessionIds: [manual.id],
    activeMemberSessionId: manual.id,
  }
  setChatState({ folders: [folder], sessions: [manual], activeFolderId: folder.id })
  const team = makeTeam()
  const catalog = { teams: [team] }
  ensureTeamSessionsInChatStore(catalog)
  assert.equal(chatStore.getState().chat.sessions.length, 1)
  completeTeamSessionHydration()
  setChatDiskSessionHydrated(true)
  ensureTeamSessionsInChatStore(catalog)
  selectTeamExecution({ teamId: team.id, sessionId: team.leaderSessionId })
  assert.equal(getDisplayedChatSession().id, team.leaderSessionId)
  assert.equal(getDisplayedChatSession().folderId, null)
  assert.equal(chatStore.getState().chat.activeFolderId, folder.id)
  assert.deepEqual(chatStore.getState().chat.folders, [folder])
  updateChatSession(team.leaderSessionId, (session) => ({
    ...session,
    messages: [
      { id: 'reply', role: 'assistant', timestamp: 11, blocks: [makeTextBlock('Recorded output')] },
    ],
  }))
  assert.strictEqual(
    getDisplayedChatSession(),
    chatStore.getState().chat.sessions.find((session) => session.id === team.leaderSessionId)
  )
  assert.equal(getDisplayedChatSession().messages.length, 1)
  selectTeamExecution(null)
  assert.strictEqual(getDisplayedChatSession(), manual)
})

test('disk hydration admits only explicitly registered Team descriptors and preserves saved history', async () => {
  reset()
  const team = makeTeam()
  const saved = createSession({ id: team.leaderSessionId, folderId: null, personId: PersonId })
  saved.messages = [
    {
      id: 'history',
      role: 'assistant',
      timestamp: 12,
      blocks: [makeTextBlock('Previously acknowledged history')],
    },
  ]
  const orphan = createSession({ id: 'orphan-team-session', folderId: null, personId: PersonId })
  const manual = createSession({ id: 'manual', folderId: 'manual-folder' })
  entries = [saved, orphan, manual].map((session) =>
    createChatSessionDiskEntry(serializeSessionForDiskSnapshot(session))
  )
  const onError = (error: unknown): void => {
    throw error
  }
  const manualOnly = await loadAllSessionsFromDisk(onError, () => true, null)
  assert.deepEqual(
    manualOnly!.sessions.map((session) => session.id),
    [manual.id]
  )
  setChatState({ folders: [], sessions: manualOnly!.sessions, activeFolderId: '' })
  setChatDiskSessionHydrated(true)
  ensureTeamSessionsInChatStore({ teams: [team] })
  assert.equal(chatStore.getState().chat.sessions.length, 1)
  readCatalog = async () => ({ teams: [team] })
  const catalog = await refreshTeamCatalog()
  assert.equal(chatStore.getState().diskSessionHydrated, false)
  const restored = await loadAllSessionsFromDisk(onError, () => true, catalog)
  assert(!restored!.sessions.some((session) => session.id === orphan.id))
  assert.equal(
    restored!.sessions.find((session) => session.id === saved.id)!.messages[0]!.id,
    'history'
  )
  setChatState({ folders: [], sessions: restored!.sessions, activeFolderId: '' })
  completeTeamSessionHydration()
  setChatDiskSessionHydrated(true)
  ensureTeamSessionsInChatStore(catalog)
  assert.equal(
    chatStore.getState().chat.sessions.find((session) => session.id === saved.id)!.messages[0]!.id,
    'history'
  )
  entries = [
    createChatSessionDiskEntry(
      serializeSessionForDiskSnapshot({
        ...saved,
        personId: '7a639393-de6c-4fb7-9800-a869efff1fbf',
      })
    ),
  ]
  await assert.rejects(
    loadAllSessionsFromDisk(onError, () => true, catalog),
    /registered identity/u
  )
})

test('older catalog replies cannot remove newly published teams or overwrite newer revisions', async () => {
  reset()
  let resolve!: (catalog: TeamCatalog) => void
  readCatalog = () =>
    new Promise((complete) => {
      resolve = complete
    })
  const request = refreshTeamCatalog()
  const team = makeTeam()
  const newer = { ...team, revision: 2, rules: 'Current rules' }
  const added = makeTeam('team-b', 'team-session-b')
  publishTeamSnapshot(newer)
  publishTeamSnapshot(added)
  resolve({ teams: [team] })
  const result = await request
  assert.equal(result.teams.find((entry) => entry.id === team.id)!.revision, 2)
  assert(result.teams.some((entry) => entry.id === added.id))
})

test('account invalidation rejects a pending catalog reply and clears the execution reference', async () => {
  reset()
  let resolve!: (catalog: TeamCatalog) => void
  readCatalog = () =>
    new Promise((complete) => {
      resolve = complete
    })
  const request = refreshTeamCatalog()
  resetTeamCatalog()
  resolve({ teams: [makeTeam()] })
  await assert.rejects(request, /account changed/u)
  assert.equal(teamCatalogStore.getState().catalog, null)
  assert.equal(chatStore.getState().executionSelection, null)
})
