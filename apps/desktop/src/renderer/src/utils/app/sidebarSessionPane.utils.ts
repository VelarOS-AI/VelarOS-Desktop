import { toNullable } from '@velaros-ai/core'
import type { WorkspaceSpaceKind as WorkspaceSpaceKindValue } from '@velaros-ai/core/constants/workspaceSpaces'
import { isScheduledTaskSessionId } from '@velaros-ai/core/types'

import { isSiteBoundSpace } from '@components/business/workspace/workspaceSpaceDescriptors'
import type { ChatSession } from '@hooks/chat'
import {
  isPageVisible,
  type PageDefinition,
  type PageGateContext,
  type PageSessionKind,
} from '@/config/pages.config'

type SidebarPaneSession = Pick<ChatSession, 'kind'>
type SidebarCrewRunSession = Pick<ChatSession, 'id'> & {
  crewAgentRuns?: readonly SidebarCrewAgentRunRecord[]
}
type SidebarCrewRunStatus =
  | 'idle'
  | 'running'
  | 'blocked'
  | 'awaiting-input'
  | 'suspended'
  | 'interrupted'
  | 'completed'
  | 'failed'
type SidebarCrewEnvelopeStatus =
  | 'accepted'
  | 'running'
  | 'completed'
  | 'failed'
  | 'timeout'
  | 'rejected'
  | 'cancelled'

export interface SidebarCrewAgentRunRecord {
  runId: string
  parentCrewSessionId: string
  instanceId: string
  laneSourceSessionId: string
  runKind: 'principal' | 'background'
  spaceKind: WorkspaceSpaceKindValue
  workspaceRoot: Nullable<string>
  title: string
  runStatus: SidebarCrewRunStatus
  lastEnvelopeStatus: Nullable<SidebarCrewEnvelopeStatus>
  createdAt: number
  updatedAt: number
  transcriptRef: string
  debugRef: string
  artifactRefs: Array<{
    artifactId: string
    kind: string
    label: string
    ref: string
  }>
}

export interface SidebarCrewAgentRunGroup {
  parentCrewSessionId: string
  instanceId: string
  spaceKind: WorkspaceSpaceKindValue
  workspaceRoot: Nullable<string>
  runs: SidebarCrewAgentRunRecord[]
}

export interface SidebarCrewBrowserPreviewTarget {
  parentCrewSessionId: string
  instanceId: string
  title: string
  running: boolean
}

export interface SidebarSessionPaneState<TSession extends SidebarPaneSession> {
  visible: boolean
  mode: Nullable<PageSessionKind>
  sessions: TSession[]
}

export interface SidebarSessionFolderGroupVisibilityCandidate {
  kind: string
  surfaceScope?: LooseOptional<{
    surface?: LooseOptional<string>
    projectRoot?: LooseOptional<string>
  }>
  folderTitle?: LooseOptional<string>
  members: readonly SidebarSessionFolderGroupVisibilityMemberCandidate[]
}

export interface SidebarSessionFolderGroupVisibilityMemberCandidate {
  workspaceRoot?: LooseOptional<string>
  workspaceTitle?: LooseOptional<string>
  browserSiteUrl?: LooseOptional<string>
}

function trimOptionalText(value: LooseOptional<string>): string {
  return value?.trim() ?? ''
}

function getPathBasename(path: string): string {
  const normalizedPath = path.trim().replace(/[\\/]+$/, '')
  if (!normalizedPath) return ''

  return normalizedPath.split(/[\\/]+/).at(-1) ?? ''
}

function isInvalidUnscopedProjectFolderGroup(
  group: SidebarSessionFolderGroupVisibilityCandidate
): boolean {
  if (group.kind !== 'chat' || toNullable(group.surfaceScope)) return false
  if (group.members.length !== 1) return false

  const member = group.members[0]
  const folderTitle = trimOptionalText(group.folderTitle)
  const workspaceTitle = trimOptionalText(member?.workspaceTitle)
  const workspaceRoot = trimOptionalText(member?.workspaceRoot)
  if (!folderTitle || !workspaceTitle || !workspaceRoot) return false

  return folderTitle === workspaceTitle && getPathBasename(workspaceRoot) === workspaceTitle
}

export function isSidebarSessionFolderGroupVisibleInGlobalPane(
  group: SidebarSessionFolderGroupVisibilityCandidate
): boolean {
  if (toNullable(group.surfaceScope)) return false

  return !isInvalidUnscopedProjectFolderGroup(group)
}

export function resolveSidebarSessionPane<TSession extends SidebarPaneSession>({
  activePageDefinition,
  pageGateContext,
  sessions,
}: {
  activePageDefinition: Pick<PageDefinition, 'devGate' | 'sessionKind'>
  pageGateContext: PageGateContext
  sessions: readonly TSession[]
}): SidebarSessionPaneState<TSession> {
  // 会话是侧边栏的常驻导航，不应随工作台、记忆、任务或设置等页面一起卸载。
  // 只有可见页面显式声明了专属会话类型时才切换类型，其余页面继续展示聊天会话。
  const mode =
    isPageVisible(activePageDefinition, pageGateContext) && activePageDefinition.sessionKind
      ? activePageDefinition.sessionKind
      : 'chat'
  return {
    visible: true,
    mode,
    sessions: sessions.filter((session) => session.kind === mode),
  }
}

export function resolveCrewAgentRunSidebarGroups({
  parentCrewSessionId,
  runs,
}: {
  parentCrewSessionId: string
  runs: readonly SidebarCrewAgentRunRecord[]
}): SidebarCrewAgentRunGroup[] {
  const groups = new Map<string, SidebarCrewAgentRunGroup>()

  runs
    .filter((run) => run.parentCrewSessionId === parentCrewSessionId)
    .toSorted((left, right) => left.createdAt - right.createdAt)
    .forEach((run) => {
      const key = [
        run.parentCrewSessionId,
        run.instanceId,
        run.spaceKind,
        run.workspaceRoot ?? '',
      ].join('\u0000')
      const existing = groups.get(key)
      if (existing) {
        existing.runs.push(run)
        return
      }
      groups.set(key, {
        parentCrewSessionId: run.parentCrewSessionId,
        instanceId: run.instanceId,
        spaceKind: run.spaceKind,
        workspaceRoot: run.workspaceRoot,
        runs: [run],
      })
    })

  return [...groups.values()]
}

export function isSidebarCrewAgentRunGroupCancellable(group: SidebarCrewAgentRunGroup): boolean {
  const latestRun = group.runs.at(-1)
  if (!latestRun) return false

  if (
    latestRun.runStatus === 'running' ||
    latestRun.runStatus === 'blocked' ||
    latestRun.runStatus === 'awaiting-input' ||
    latestRun.runStatus === 'suspended'
  )
    return true

  return latestRun.lastEnvelopeStatus === 'accepted' || latestRun.lastEnvelopeStatus === 'running'
}

/** 只允许具备真实 lane 身份的 browser 子 Agent 暴露画中画入口。 */
export function resolveSidebarCrewBrowserPreviewTarget(
  group: SidebarCrewAgentRunGroup
): Nullable<SidebarCrewBrowserPreviewTarget> {
  if (isScheduledTaskSessionId(group.parentCrewSessionId)) return null
  if (!isSiteBoundSpace(group.spaceKind)) return null

  const latestRun = group.runs.at(-1)
  const laneSourceSessionId = latestRun?.laneSourceSessionId.trim()
  if (!latestRun || !laneSourceSessionId) return null

  return {
    parentCrewSessionId: group.parentCrewSessionId,
    instanceId: group.instanceId,
    title: latestRun.title,
    running: isSidebarCrewAgentRunGroupCancellable(group),
  }
}

export function resolveActiveSidebarCrewAgentRunGroups({
  activeSessionId,
  sessions,
}: {
  activeSessionId: string
  sessions: readonly SidebarCrewRunSession[]
}): SidebarCrewAgentRunGroup[] {
  const activeSession = sessions.find((session) => session.id === activeSessionId)
  if (!activeSession) return []

  return resolveCrewAgentRunSidebarGroups({
    parentCrewSessionId: activeSessionId,
    runs: activeSession.crewAgentRuns ?? [],
  })
}
