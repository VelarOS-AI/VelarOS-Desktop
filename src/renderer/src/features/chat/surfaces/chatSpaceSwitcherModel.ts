import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import type { WorkspaceSessionFlyoutWorkspaceState } from '@components/business/workspace/workspaceSessionControl.shared'
import {
  getBrowserWorkspaceLabel,
  getWorkspaceRootDisplayName,
} from '@components/business/workspace/workspaceSessionControl.shared'
import { areBrowserSiteUrlsEquivalent } from '@utils/browser/browserAddress.utils'

export type ChatSpaceSwitcherMenuActionKind =
  | 'system'
  | 'project-root'
  | 'browser-start'
  | 'browser-site'
  | 'add-project'

export type ChatSpaceSwitcherProjectNavigationKind =
  | 'bind-current'
  | 'select-session'
  | 'create-session'

export interface ChatSpaceSwitcherItem {
  space: WorkspaceSpaceKind
  label: string
  detail: string
  active: boolean
  disabled: boolean
  targetPath?: string
  targetUrl?: string
  targetSessionId?: string
  navigationKind?: ChatSpaceSwitcherProjectNavigationKind
}

export interface ChatSpaceSwitcherMenuAction {
  kind: ChatSpaceSwitcherMenuActionKind
  space: WorkspaceSpaceKind
  label: string
  detail: string
  active: boolean
  disabled: boolean
  targetPath?: string
  targetUrl?: string
  targetSessionId?: string
  navigationKind?: ChatSpaceSwitcherProjectNavigationKind
}

export interface ChatSpaceSwitcherSessionContext {
  id: string
  kind: 'chat' | 'dev'
  projectRef: Nullable<string>
  updatedAt?: number
}

interface ResolveChatSpaceSwitcherItemsInput {
  currentSession?: LooseOptional<ChatSpaceSwitcherSessionContext>
  sessions?: readonly ChatSpaceSwitcherSessionContext[]
  workspace: Pick<
    WorkspaceSessionFlyoutWorkspaceState,
    | 'activeBrowserSiteContext'
    | 'activeRootEntry'
    | 'browserSiteUrls'
    | 'isBrowserStartPageActive'
    | 'isMutating'
    | 'isSystemWorkspaceActive'
    | 'workspaceRoots'
  >
  t: (
    key:
      | 'workspace.systemRoot'
      | 'workspace.projectRoot'
      | 'workspace.browserSite'
      | 'workspace.add'
  ) => string
}

function normalizeProjectRef(projectRef: LooseOptional<string>): Nullable<string> {
  const normalized = projectRef?.trim()
  return normalized ? normalized : null
}

function findMostRecentProjectSession(
  sessions: readonly ChatSpaceSwitcherSessionContext[],
  currentSession: ChatSpaceSwitcherSessionContext,
  projectRef: string
): Nullable<ChatSpaceSwitcherSessionContext> {
  const candidates = sessions
    .filter(
      (session) =>
        session.kind === currentSession.kind &&
        normalizeProjectRef(session.projectRef) === projectRef
    )
    .sort((left, right) => (right.updatedAt ?? 0) - (left.updatedAt ?? 0))

  return toNullable(candidates[0])
}

function resolveProjectNavigation(input: {
  currentSession?: LooseOptional<ChatSpaceSwitcherSessionContext>
  sessions?: readonly ChatSpaceSwitcherSessionContext[]
  targetPath: string
}): Pick<ChatSpaceSwitcherMenuAction, 'targetSessionId' | 'navigationKind'> {
  const currentSession = input.currentSession
  if (!currentSession) return { navigationKind: 'create-session' }

  const currentProjectRef = normalizeProjectRef(currentSession.projectRef)
  if (!currentProjectRef) return {
      navigationKind: 'bind-current',
      targetSessionId: currentSession.id,
    }

  const existingSession = findMostRecentProjectSession(
    input.sessions ?? [],
    currentSession,
    input.targetPath
  )
  if (existingSession) return {
      navigationKind: 'select-session',
      targetSessionId: existingSession.id,
    }

  return { navigationKind: 'create-session' }
}

export function resolveChatSpaceSwitcherItems({
  currentSession,
  t,
  workspace,
}: ResolveChatSpaceSwitcherItemsInput): ChatSpaceSwitcherItem[] {
  const activeBrowserUrl = toNullable(workspace.activeBrowserSiteContext?.url)
  const isBrowserStartPageActive = !!workspace.isBrowserStartPageActive && !activeBrowserUrl
  const isBrowserWorkspaceActive = !!activeBrowserUrl || isBrowserStartPageActive
  const currentProjectRef = normalizeProjectRef(currentSession?.projectRef)
  const boundProjectRoot = currentProjectRef
    ? toNullable(workspace.workspaceRoots.find((root) => root.path === currentProjectRef))
    : null
  const activeProjectRoot = !isBrowserWorkspaceActive
    ? (boundProjectRoot ?? workspace.activeRootEntry)
    : null
  const projectRoot =
    activeProjectRoot ??
    boundProjectRoot ??
    toNullable(workspace.workspaceRoots.find((root) => root.source === 'project'))
  const browserUrl = activeBrowserUrl ?? toNullable(workspace.browserSiteUrls[0])
  const projectLabel = projectRoot
    ? getWorkspaceRootDisplayName(projectRoot)
    : t('workspace.projectRoot')
  const browserLabel = browserUrl
    ? getBrowserWorkspaceLabel(browserUrl)
    : t('workspace.browserSite')

  return [
    {
      space: WorkspaceSpaceKind.System,
      label: t('workspace.systemRoot'),
      detail: t('workspace.systemRoot'),
      active: workspace.isSystemWorkspaceActive && !isBrowserWorkspaceActive,
      disabled: workspace.isMutating || (workspace.isSystemWorkspaceActive && !isBrowserWorkspaceActive),
    },
    {
      space: WorkspaceSpaceKind.Project,
      label: projectLabel,
      detail: t('workspace.projectRoot'),
      active: !!activeProjectRoot,
      disabled: workspace.isMutating || !projectRoot || !!activeProjectRoot,
      targetPath: projectRoot?.path,
    },
    {
      space: WorkspaceSpaceKind.Browser,
      label: browserLabel,
      detail: t('workspace.browserSite'),
      active: isBrowserWorkspaceActive,
      disabled: workspace.isMutating || isBrowserWorkspaceActive,
      targetUrl: toOptional(browserUrl),
    },
  ]
}

export function resolveChatSpaceSwitcherMenuActions({
  currentSession,
  sessions = [],
  t,
  workspace,
}: ResolveChatSpaceSwitcherItemsInput): ChatSpaceSwitcherMenuAction[] {
  const activeBrowserUrl = toNullable(workspace.activeBrowserSiteContext?.url)
  const isBrowserStartPageActive = !!workspace.isBrowserStartPageActive && !activeBrowserUrl
  const isBrowserWorkspaceActive = !!activeBrowserUrl || isBrowserStartPageActive
  const currentProjectRef = normalizeProjectRef(currentSession?.projectRef)
  const projectRoots = workspace.workspaceRoots.filter((root) => root.source === 'project')
  const actions: ChatSpaceSwitcherMenuAction[] = [
    {
      kind: 'system',
      space: WorkspaceSpaceKind.System,
      label: t('workspace.systemRoot'),
      detail: t('workspace.systemRoot'),
      active: workspace.isSystemWorkspaceActive && !isBrowserWorkspaceActive,
      disabled: workspace.isMutating || (workspace.isSystemWorkspaceActive && !isBrowserWorkspaceActive),
    },
  ]

  projectRoots.forEach((root) => {
    const active =
      !activeBrowserUrl && (currentProjectRef ? currentProjectRef === root.path : root.active)
    actions.push({
      kind: 'project-root',
      space: WorkspaceSpaceKind.Project,
      label: getWorkspaceRootDisplayName(root),
      detail: t('workspace.projectRoot'),
      active,
      disabled: workspace.isMutating || active,
      targetPath: root.path,
      ...resolveProjectNavigation({
        currentSession,
        sessions,
        targetPath: root.path,
      }),
    })
  })

  if (workspace.browserSiteUrls.isEmpty) {
    actions.push({
      kind: 'browser-start',
      space: WorkspaceSpaceKind.Browser,
      label: t('workspace.browserSite'),
      detail: t('workspace.browserSite'),
      active: isBrowserStartPageActive,
      disabled: workspace.isMutating || isBrowserStartPageActive,
    })
  }

  workspace.browserSiteUrls.forEach((url) => {
    const active = areBrowserSiteUrlsEquivalent(activeBrowserUrl, url)
    actions.push({
      kind: 'browser-site',
      space: WorkspaceSpaceKind.Browser,
      label: getBrowserWorkspaceLabel(url),
      detail: t('workspace.browserSite'),
      active,
      disabled: workspace.isMutating || active,
      targetUrl: url,
    })
  })

  actions.push({
    kind: 'add-project',
    space: WorkspaceSpaceKind.Project,
    label: t('workspace.add'),
    detail: t('workspace.projectRoot'),
    active: false,
    disabled: workspace.isMutating,
    navigationKind: 'create-session',
  })

  return actions
}
