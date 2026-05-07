import type { ChatSession, ChatSessionKind } from '@/hooks/chat'
import type { PageId } from '@/config/pages.config'

export interface SidebarControl {
  activePageId: PageId
  onNavigate: (page: PageId) => void
  collapsed: boolean
  onToggleSidebar: () => void
}

export interface SidebarHeaderControl {
  collapsed: boolean
  onToggleSidebar: () => void
  onNavigateChat: () => void
}

export interface SidebarNavigationControl {
  activePageId: PageId
  collapsed: boolean
  showDevConsole: boolean
  showComponentLibrary: boolean
  onNavigate: (page: PageId) => void
}

export interface SidebarSessionListState {
  editingSessionId?: string
  editingTitle: string
  openMenuSessionId?: string
}

export interface SidebarSessionListActions {
  onNavigateChat: () => void
  onNavigateDev: () => void
  onStartNewSession: () => void
  onSelectSession: (sessionId: string) => void
  onDeleteSession: (sessionId: string) => Promise<void>
  onBeginRename: (sessionId: string, title: string) => void
  onCommitRename: () => void
  onCancelRename: () => void
  onEditingTitleChange: (title: string) => void
  onOpenMenu: (sessionId: string) => void
  onCloseMenu: () => void
  onScheduleCloseMenu: () => void
}

export interface SidebarSessionListControl {
  collapsed: boolean
  sessions: ChatSession[]
  newSessionKind: ChatSessionKind
  activeSessionId: string
  isDeleteDisabled: boolean
  deletingSessionId: string | null
  state: SidebarSessionListState
  actions: SidebarSessionListActions
}

export interface SidebarSessionRowControl {
  session: ChatSession
  activeSessionId: string
  isDeleteDisabled: boolean
  deletingSessionId: string | null
  state: SidebarSessionListState
  actions: SidebarSessionListActions
}
