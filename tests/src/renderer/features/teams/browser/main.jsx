// 用途：真实团队与人才页面，仅控制组织、目录和资源端口的确定回执。
import './fixture.css'
import '@velaros-ai/ui/styles/tokens/theme-light.css'

import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { Result } from '@velaros-ai/velaros/core/result'

import '@/errors'
import { PeopleSurface } from '@/features/people/PeopleSurface'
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
const people = []
let clock = 1_800_000_000_000
let rejectNextTeamCreation = false
const configuration = {
  instructions: 'Complete the assigned work.',
  preferences: { language: 'auto', responseStyle: 'concise' },
  capabilities: [],
  tools: ['velaros:project'],
}
const templates = [
  {
    id: 'builtin:product',
    name: '产品负责人',
    description: '梳理需求、协调协作并验收交付。',
    categoryPath: ['产品'],
    tags: ['需求分析', '任务规划'],
  },
  {
    id: 'builtin:frontend',
    name: '前端工程师',
    description: '开发前端界面并验证交互体验。',
    categoryPath: ['开发', '前端'],
    tags: ['界面开发', '交互实现'],
  },
].map((profile) => ({ ...profile, version: 1, origin: 'system', configuration }))
window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))

function emit(kind, payload) {
  for (const callback of listeners.get(kind) ?? []) callback(payload)
}
function commit(request, change) {
  const team = teams.find((entry) => entry.id === request.teamId)
  if (!team || team.revision !== request.expectedRevision)
    throw new Error('Unexpected revision in UI request')
  change(team)
  team.revision += 1
  team.updatedAt = ++clock
  emit('teams')
  return structuredClone(team)
}

window.teamUiProof = {
  syncAccount() {
    emit('account', { account: { id: 'team-browser-account', displayName: '更新资料' } })
  },
  message(key, params) {
    return translateMessage('zh-CN', key, params)
  },
  rejectTeamCreation() {
    rejectNextTeamCreation = true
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
    if (kind === 'people.create') {
      const template = templates.find((profile) => profile.id === request.templateId)
      if (!template) throw new Error('Unknown profile in UI request')
      const person = {
        id: crypto.randomUUID(),
        name: request.name,
        templateId: template.id,
        templateVersion: template.version,
        configuration: structuredClone(template.configuration),
        createdAt: ++clock,
      }
      people.push(person)
      emit('people')
      return Result.ok(structuredClone(person))
    }
    if (kind === 'teams.create') {
      if (rejectNextTeamCreation) {
        rejectNextTeamCreation = false
        throw new Error('团队创建暂未完成，请重试。')
      }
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
        members: [{ personId: request.leaderPersonId, responsibility: '协调任务与交付' }],
        tasks: [],
        sessions: [
          {
            id: sessionId,
            teamId: id,
            personId: request.leaderPersonId,
            taskId: null,
            purpose: 'leader',
            binding: { space: 'system', workspaceRoot: null, browserSiteUrl: null },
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
    if (kind === 'browser.enter')
      return Result.ok({
        projectRoots: [],
        activeProjectRoot: null,
        browserSiteContext: { url: request.url, workspaceRoot: '/work/browser' },
      })
    if (kind === 'directory.pick') return Result.ok('/work/项目文件夹')
    throw new Error(`Unexpected UI port: ${kind}`)
  },
  // 任务与验收由组织执行层发布，消费界面仅呈现其真实状态。
  publishTask() {
    const team = teams[0]
    const assignee = people.at(-1)
    const taskId = crypto.randomUUID()
    const sessionId = crypto.randomUUID()
    team.tasks.push({
      id: taskId,
      title: '实现项目首页',
      description: '完成首页界面与交互。',
      acceptanceCriteria: '关键交互通过验证。',
      assigneePersonId: assignee.id,
      dependsOnTaskIds: [],
      inputRefs: [],
      phase: 'open',
      dispatches: [
        { inputMessageId: crypto.randomUUID(), sessionId, createdAt: ++clock, settled: null },
      ],
      result: null,
      review: null,
      createdAt: clock,
      updatedAt: clock,
    })
    team.sessions.push({
      id: sessionId,
      teamId: team.id,
      personId: assignee.id,
      taskId,
      purpose: 'task',
      binding: team.binding,
      createdAt: clock,
    })
    team.revision += 1
    emit('teams')
  },
  publishTaskResult() {
    const team = teams[0]
    const task = team.tasks[0]
    const dispatch = task.dispatches.at(-1)
    dispatch.settled = { status: 'completed', reason: null, settledAt: ++clock }
    task.result = {
      inputMessageId: dispatch.inputMessageId,
      summary: '首页已实现，关键交互验证通过。',
      artifacts: [{ kind: 'file', label: '首页实现', path: '/work/项目文件夹/index.tsx' }],
      personId: task.assigneePersonId,
      submittedAt: clock,
    }
    task.phase = 'review'
    team.revision += 1
    emit('teams')
  },
  publishAcceptance() {
    const team = teams[0]
    const task = team.tasks[0]
    task.phase = 'accepted'
    task.review = { decision: 'accept', reason: '交付符合验收标准。', reviewedAt: ++clock }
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
        .chat.sessions.map(({ id, folderId, rootPath, space, personId }) => ({
          id,
          folderId,
          rootPath,
          space,
          personId,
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
  locale: 'zh-CN',
  setLocale: async () => {},
  t: (key, params) => translateMessage('zh-CN', key, params),
}
function Fixture() {
  useTeamCatalogBridge(discardStream)
  return (
    <Routes>
      <Route path="/teams" element={<TeamsSurface conversationRefreshKey={0} />} />
      <Route path="/people" element={<PeopleSurface />} />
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
