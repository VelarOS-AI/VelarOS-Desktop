// 团队目录只缓存主进程组织快照，会话内容始终由 chatStore 持有。
import type { Team, TeamCatalog, TeamSessionDescriptor } from '@velaros/ipc'
import { createStore } from 'zustand/vanilla'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import {
  chatStore,
  selectTeamExecution,
  setChatDiskSessionHydrated,
  setChatState,
} from '@/hooks/chat/runtime/models/chatStore'
import type { ChatSession } from '@/hooks/chat/runtime/models/chatTypes'
import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import { rendererIpc } from '@/ipc'

interface TeamCatalogState {
  epoch: number
  sessionsHydrated: boolean
  catalog: Nullable<TeamCatalog>
  loading: boolean
  error: Nullable<AppError>
}

export const teamCatalogStore = createStore<TeamCatalogState>(() => ({
  epoch: 0,
  sessionsHydrated: false,
  catalog: null,
  loading: false,
  error: null,
}))

const log = Log.tag('TeamCatalog')
let accountEpoch = Symbol('team-account')
let pending: Nullable<Promise<TeamCatalog>> = null

/** 人员和执行资源固定到规范会话；页面和产物地址不是执行身份。 */
export function assertTeamSessionDescriptor(
  session: ChatSession,
  descriptor: TeamSessionDescriptor
): void {
  if (
    session.id !== descriptor.id ||
    session.folderId !== null ||
    session.personId !== descriptor.personId ||
    session.space !== descriptor.binding.space ||
    session.rootPath !== descriptor.binding.workspaceRoot
  )
    throw new AppError('CONFLICT', 'Team execution snapshot does not match its registered identity')
}

/** 只从已取得的主进程目录构造展示壳，不从孤儿聊天推断团队。 */
export function createTeamSessionProjection(
  descriptor: TeamSessionDescriptor,
  catalog: TeamCatalog
): ChatSession {
  const team = catalog.teams.find((entry) => entry.id === descriptor.teamId)
  if (!team || !team.sessions.some((entry) => entry.id === descriptor.id))
    throw new AppError('NOT_FOUND', 'Team execution descriptor is not registered')
  return createSession({
    id: descriptor.id,
    personId: descriptor.personId,
    folderId: null,
    title: descriptor.taskId
      ? team.tasks.find((task) => task.id === descriptor.taskId)!.title
      : team.name,
    space: descriptor.binding.space,
    projectRef: descriptor.binding.workspaceRoot,
    browserSiteUrl: descriptor.binding.browserSiteUrl,
    createdAt: descriptor.createdAt,
  })
}

/** 全量磁盘水合完成后，目录通知才能补入新会话，避免空壳覆盖历史。 */
export function ensureTeamSessionsInChatStore(catalog: TeamCatalog): void {
  if (!chatStore.getState().diskSessionHydrated || !teamCatalogStore.getState().sessionsHydrated)
    return
  const descriptors = catalog.teams.flatMap((team) => team.sessions)
  setChatState((state) => {
    const byId = new Map(state.sessions.map((session) => [session.id, session]))
    const additions: ChatSession[] = []
    for (const descriptor of descriptors) {
      const existing = byId.get(descriptor.id)
      if (existing) assertTeamSessionDescriptor(existing, descriptor)
      else additions.push(createTeamSessionProjection(descriptor, catalog))
    }
    return additions.length ? { ...state, sessions: [...state.sessions, ...additions] } : state
  })
}

export function resetTeamCatalog(): void {
  accountEpoch = Symbol('team-account')
  pending = null
  selectTeamExecution(null)
  teamCatalogStore.setState((state) => ({
    epoch: state.epoch + 1,
    sessionsHydrated: false,
    catalog: null,
    loading: false,
    error: null,
  }))
}

/** 启动恢复、页面与后台通知共享一次读取及账号代次。 */
export function refreshTeamCatalog(): Promise<TeamCatalog> {
  if (pending) return pending
  const epoch = accountEpoch
  teamCatalogStore.setState({ loading: true, error: null })
  const request = (async (): Promise<TeamCatalog> => {
    try {
      const catalog = Result.unwrap(await rendererIpc.teams.catalog())
      if (accountEpoch !== epoch)
        throw new AppError('EXECUTION_ABORTED', 'Team catalog account changed')
      const previous = teamCatalogStore.getState().catalog
      const merged = {
        teams: [
          ...catalog.teams.map((team) => {
            const current = previous?.teams.find((entry) => entry.id === team.id)
            return current && current.revision > team.revision ? current : team
          }),
          ...(previous?.teams.filter(
            (team) => !catalog.teams.some((entry) => entry.id === team.id)
          ) ?? []),
        ],
      }
      // Manual 可先恢复；团队目录重连后必须先读回其 manifest，不能用空壳代替旧历史。
      if (!teamCatalogStore.getState().sessionsHydrated && chatStore.getState().diskSessionHydrated)
        setChatDiskSessionHydrated(false)
      ensureTeamSessionsInChatStore(merged)
      teamCatalogStore.setState({ catalog: merged, loading: false, error: null })
      return merged
    } catch (error) {
      log.caught('团队目录读取失败', error)
      if (accountEpoch === epoch)
        teamCatalogStore.setState({ loading: false, error: AppError.from(error, 'IPC') })
      throw error
    } finally {
      if (accountEpoch === epoch) pending = null
    }
  })()
  pending = request
  return request
}

export function completeTeamSessionHydration(): void {
  teamCatalogStore.setState({ sessionsHydrated: true })
}

export function getTeamCatalog(): Promise<TeamCatalog> {
  const catalog = teamCatalogStore.getState().catalog
  return catalog ? Promise.resolve(catalog) : refreshTeamCatalog()
}

/** 已提交的修订不会被较早发起的目录读取覆盖。 */
export function publishTeamSnapshot(team: Team): void {
  const catalog = teamCatalogStore.getState().catalog ?? { teams: [] }
  const existing = catalog.teams.find((entry) => entry.id === team.id)
  if (existing && existing.revision > team.revision) return
  const next = {
    teams: existing
      ? catalog.teams.map((entry) => (entry.id === team.id ? team : entry))
      : [...catalog.teams, team],
  }
  ensureTeamSessionsInChatStore(next)
  teamCatalogStore.setState({ catalog: next })
}
