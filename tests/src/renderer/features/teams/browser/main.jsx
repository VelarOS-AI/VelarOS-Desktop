// 用途：真实团队页面、目录钩子、路由与样式，只在 IPC 边界提供确定的组织回执。
import '@/styles/index.css'
import '@velaros-ai/ui/styles/tokens/theme-light.css'

import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import { Result } from '@velaros-ai/velaros/core/result'

import '@/errors'
import { TeamsSurface } from '@/features/teams/TeamsSurface'
import { useTeamCatalogBridge } from '@/features/teams/useTeamCatalogBridge'
import {
  completeTeamSessionHydration,
  refreshTeamCatalog,
  resetTeamCatalog,
} from '@/features/teams/teamCatalogStore'
import {
  chatStore,
  setChatDiskSessionHydrated,
  setChatState,
} from '@/hooks/chat/runtime/models/chatStore'
import { I18nContext } from '@/i18n/core/I18nContext'
import { translateMessage } from '@/i18n/core/i18n.shared'

const listeners = new Map()
const calls = []
const unhandled = []
const teams = []
const configuration = {
  instructions: 'Complete the assigned work.',
  preferences: { language: 'auto', responseStyle: 'concise' },
  capabilities: [],
  tools: ['velaros:project'],
}
const people = ['e9212aa1-3122-4413-b75e-3cc7ca6adaad', '5e851178-c208-4ab4-a39e-64cdb7c3ce9b'].map(
  (id, index) => ({
    id,
    name: `Person ${index + 1}`,
    templateId: '6baf0f6f-b145-41da-b9f6-3077f486ad04',
    templateVersion: 1,
    createdAt: 1,
    configuration,
  })
)
// 已有人员独立于模板目录；目录为空仍可被团队复用。
const templates = []
let clock = 1_800_000_000_000
window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))

function emit(kind) {
  for (const callback of listeners.get(kind) ?? []) callback()
}

function commit(request, change) {
  const team = teams.find((entry) => entry.id === request.teamId)
  if (!team || team.revision !== request.expectedRevision)
    throw new Error('Unexpected team revision in UI request')
  change(team)
  team.revision += 1
  team.updatedAt = ++clock
  emit('teams')
  return structuredClone(team)
}

window.teamUiProof = {
  clearPeople() {
    people.length = 0
    emit('people')
  },
  subscribe(kind, listener) {
    const subscriptions = listeners.get(kind) ?? new Set()
    listeners.set(kind, subscriptions)
    subscriptions.add(listener)
    return () => subscriptions.delete(listener)
  },
  invoke(kind, request) {
    calls.push({ kind, request: structuredClone(request) })
    if (kind === 'people.catalog') return Result.ok(structuredClone({ people, templates }))
    if (kind === 'teams.catalog') return Result.ok(structuredClone({ teams }))
    if (kind === 'teams.create') {
      if (
        request.expectedRevision !== 0 ||
        !people.some((person) => person.id === request.leaderPersonId)
      )
        throw new Error('Leader must exist before team creation')
      const id = crypto.randomUUID()
      const sessionId = crypto.randomUUID()
      const team = {
        id,
        name: request.name,
        rules: '',
        binding: request.binding,
        leaderPersonId: request.leaderPersonId,
        leaderSessionId: sessionId,
        members: [{ personId: request.leaderPersonId, responsibility: 'Coordinate delivery' }],
        tasks: [],
        sessions: [
          {
            id: sessionId,
            teamId: id,
            personId: request.leaderPersonId,
            taskId: null,
            purpose: 'leader',
            binding: request.binding,
            createdAt: ++clock,
          },
        ],
        revision: 1,
        archivedAt: null,
        createdAt: clock,
        updatedAt: clock,
      }
      teams.push(team)
      emit('teams')
      return Result.ok(structuredClone(team))
    }
    if (kind === 'teams.addMember')
      return Result.ok(
        commit(request, (team) => {
          team.members.push({ personId: request.personId, responsibility: request.responsibility })
        })
      )
    if (kind === 'teams.createTask')
      return Result.ok(
        commit(request, (team) => {
          const { teamId, expectedRevision, ...fields } = request
          team.tasks.push({
            ...fields,
            id: crypto.randomUUID(),
            phase: 'open',
            dispatches: [],
            result: null,
            review: null,
            createdAt: ++clock,
            updatedAt: clock,
          })
        })
      )
    if (kind === 'teams.dispatchTask') {
      const inputMessageId = crypto.randomUUID()
      let session
      const team = commit(request, (current) => {
        const task = current.tasks.find((entry) => entry.id === request.taskId)
        session = {
          id: crypto.randomUUID(),
          teamId: current.id,
          personId: task.assigneePersonId,
          taskId: task.id,
          purpose: 'task',
          binding: current.binding,
          createdAt: ++clock,
        }
        current.sessions.push(session)
        task.dispatches.push({
          inputMessageId,
          sessionId: session.id,
          createdAt: clock,
          settled: null,
        })
      })
      return Result.ok({ team, session: structuredClone(session), inputMessageId })
    }
    if (kind === 'teams.reviewTask')
      return Result.ok(
        commit(request, (team) => {
          const task = team.tasks.find((entry) => entry.id === request.taskId)
          if (task.phase !== 'review' || !task.result)
            throw new Error('Review requires a submitted result')
          task.phase = request.decision === 'accept' ? 'accepted' : 'open'
          task.review = { decision: request.decision, reason: request.reason, reviewedAt: ++clock }
        })
      )
    if (kind === 'browser.enter')
      return Result.ok({
        projectRoots: [],
        activeProjectRoot: null,
        browserSiteContext: { url: request.url, workspaceRoot: '/work/browser' },
      })
    if (kind === 'directory.pick')
      throw new Error('Team UI must not offer a canonical directory replacement')
    throw new Error(`Unexpected IPC fixture call: ${kind}`)
  },
  // 仅发布后端完成回执夹具；模型执行由独立的真实主进程验收覆盖。
  publishTaskResult() {
    const team = teams[0]
    const task = team.tasks[0]
    const dispatch = task.dispatches.at(-1)
    dispatch.settled = { status: 'completed', reason: null, settledAt: ++clock }
    task.result = {
      inputMessageId: dispatch.inputMessageId,
      summary: 'Implemented dashboard with passing checks.',
      artifacts: [{ kind: 'file', label: 'Dashboard implementation', path: '/work/dashboard.tsx' }],
      personId: task.assigneePersonId,
      submittedAt: clock,
    }
    task.phase = 'review'
    team.revision += 1
    emit('teams')
  },
  snapshot() {
    return structuredClone({
      calls,
      unhandled,
      teams,
      people,
      selection: chatStore.getState().executionSelection,
      sessions: chatStore
        .getState()
        .chat.sessions.map(({ id, folderId, rootPath, space, resourceView }) => ({
          id,
          folderId,
          rootPath,
          space,
          resourceView,
        })),
    })
  },
}

resetTeamCatalog()
setChatState({ folders: [], sessions: [], activeFolderId: '' })
setChatDiskSessionHydrated(false)
await refreshTeamCatalog()
completeTeamSessionHydration()
setChatDiskSessionHydrated(true)

const discardStream = () => {}
const i18n = {
  locale: 'en-US',
  setLocale: async () => {},
  t: (key, params) => translateMessage('en-US', key, params),
}

function Fixture() {
  useTeamCatalogBridge(discardStream)
  return (
    <Routes>
      <Route path="/teams" element={<TeamsSurface conversationRefreshKey={0} />} />
      <Route path="/people" element={<h1>People entry</h1>} />
      <Route
        path="*"
        element={
          <main>
            <h1>Workspace entry</h1>
          </main>
        }
      />
    </Routes>
  )
}

createRoot(document.getElementById('root')).render(
  <I18nContext.Provider value={i18n}>
    <MemoryRouter initialEntries={['/teams']}>
      <Fixture />
    </MemoryRouter>
  </I18nContext.Provider>
)
