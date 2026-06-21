import type { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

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
  spaceKind: WorkspaceSpaceKind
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
  spaceKind: WorkspaceSpaceKind
  workspaceRoot: Nullable<string>
  runs: SidebarCrewAgentRunRecord[]
}

export interface SidebarSessionPaneState<TSession extends SidebarPaneSession> {
  visible: boolean
  mode: Nullable<PageSessionKind>
  sessions: TSession[]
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
  if (!isPageVisible(activePageDefinition, pageGateContext) || !activePageDefinition.sessionKind) return {
      visible: false,
      mode: null,
      sessions: [],
    }

  const mode = activePageDefinition.sessionKind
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
  ) return true

  return latestRun.lastEnvelopeStatus === 'accepted' || latestRun.lastEnvelopeStatus === 'running'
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
