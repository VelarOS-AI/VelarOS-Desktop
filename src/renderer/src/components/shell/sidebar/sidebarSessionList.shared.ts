import type { ChatSessionListItem } from '@hooks/chat'
import type { PageDefinition, PageId, PageSessionKind } from '@/config/pages.config'

import type { SidebarSessionFolder } from './sidebarSessionFolders'

interface SidebarSessionTitleLabels {
  chat: string
  dev: string
}

export const SidebarSessionKeyboardItemAttribute = 'data-sidebar-session-keyboard-item'

export function getSidebarSessionKeyboardItemId(kind: 'folder' | 'session', id: string): string {
  return `${kind}:${id}`
}

export interface SidebarControl {
  activePageId: PageId
  onNavigate: (page: PageId) => void
  collapsed: boolean
  onToggleSidebar: () => void
  onOpenChatDebugPanel?: () => void
}

export interface SidebarHeaderControl {
  collapsed: boolean
  onToggleSidebar: () => void
  onNavigateChat: () => void
}

export interface SidebarNavigationControl {
  activePageId: PageId
  collapsed: boolean
  pages: readonly PageDefinition[]
  onNavigate: (page: PageId) => void
}

export interface SidebarSessionListState {
  editingSessionId?: string
  editingItemId?: string
  editingTitle: string
  openMenuItemId?: string
}

export interface SidebarSessionListActions {
  onNavigateChat: () => void
  onNavigateDev: () => void
  onStartNewSession: (kind?: PageSessionKind) => string
  onSelectSession: (sessionId: string, workspaceContextId?: LooseOptional<string>) => void
  onDeleteSession: (sessionId: string) => Promise<void>
  onTerminateSessionBackgroundTasks: (sessionId: string) => Promise<number>
  onBeginRename: (sessionId: string, itemId: string, title: string) => void
  onCommitRename: () => void
  onCancelRename: () => void
  onEditingTitleChange: (title: string) => void
  onToggleMenu: (itemId: string) => void
  onCloseMenu: () => void
}

export interface SidebarSessionListControl {
  collapsed: boolean
  sessions: ChatSessionListItem[]
  knownSessionIds: readonly string[]
  newSessionKind: PageSessionKind
  activeSessionId: string
  activeWorkspaceContextId: string
  isDeleteDisabled: boolean
  deletingSessionId: Nullable<string>
  state: SidebarSessionListState
  actions: SidebarSessionListActions
}

export interface SidebarSessionRowControl {
  session: ChatSessionListItem
  folders: SidebarSessionFolder[]
  sessionFolderId: Nullable<string>
  activeSessionId: string
  activeWorkspaceContextId: string
  isDeleteDisabled: boolean
  deletingSessionId: Nullable<string>
  hasRunningBackgroundTasks: boolean
  onRefreshRunningBackgroundTasks: () => void
  state: SidebarSessionListState
  actions: SidebarSessionListActions
  onAssignSessionToFolder: (sessionId: string, folderId: string) => void
  onMoveSessionToNewFolder: (sessionId: string) => void
  onRemoveSessionFromFolder: (sessionId: string) => void
}

export function getSidebarSessionDisplayTitle(
  session: Pick<ChatSessionListItem, 'kind' | 'title' | 'workspaceTitle'>,
  labels: SidebarSessionTitleLabels
): string {
  const sessionTitle = session.title.trim() || (session.kind === 'dev' ? labels.dev : labels.chat)
  const workspaceTitle = session.workspaceTitle.trim()

  if (workspaceTitle.isBlank || workspaceTitle === sessionTitle) return sessionTitle

  return `${sessionTitle} - ${workspaceTitle}`
}
