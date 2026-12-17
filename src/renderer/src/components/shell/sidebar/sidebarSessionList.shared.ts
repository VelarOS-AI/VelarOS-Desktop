import type { DragEvent } from 'react'

import type { SidebarFolderGroup } from '@/hooks/chat/runtime/hooks/useChat/chatSessionListItems.pure'
import { type ChatSessionListItem } from '@/hooks/chat/runtime/hooks/useChat/index'
import { type SidebarFolderMemberMoveRequest } from '@/hooks/chat/state/session/chatFolderState'
import type { PageDefinition, PageId } from '@/pages/registry/pageRegistry'

interface SidebarSessionTitleLabels {
  chat: string
}

export const SidebarSessionKeyboardItemAttribute = 'data-sidebar-session-keyboard-item'
export const SidebarKeyboardRootAttribute = 'data-sidebar-keyboard-root'

type SidebarSessionKeyboardItemKind = 'folder' | 'header' | 'nav' | 'session' | 'session-action'

interface SidebarKeyboardNavigationShortcutEvent {
  key: string
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  repeat: boolean
  targetIsEditable: boolean
}

interface SidebarKeyboardNavigationToggleEvent extends SidebarKeyboardNavigationShortcutEvent {
  keyboardNavigationArmed: boolean
  collapsed: boolean
}

type SidebarKeyboardNavigationToggleAction = 'collapse' | 'expand'

export function getSidebarSessionKeyboardItemId(
  kind: SidebarSessionKeyboardItemKind,
  id: string
): string {
  return `${kind}:${id}`
}

export function shouldEnableSidebarKeyboardNavigationFromShortcut(
  event: SidebarKeyboardNavigationShortcutEvent
): boolean {
  if (event.targetIsEditable || event.repeat) return false

  return event.key === 'Alt' && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
}

export function resolveSidebarKeyboardNavigationToggleAction(
  event: SidebarKeyboardNavigationToggleEvent
): Nullable<SidebarKeyboardNavigationToggleAction> {
  if (
    !event.keyboardNavigationArmed ||
    event.targetIsEditable ||
    event.repeat ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  )
    return null

  if (event.key === 'ArrowLeft' && !event.collapsed) return 'collapse'
  if (event.key === 'ArrowRight' && event.collapsed) return 'expand'

  return null
}

export interface SidebarControl {
  activePageId: PageId
  onNavigate: (page: PageId) => void
  collapsed: boolean
  onToggleSidebar: () => void
}

export interface SidebarHeaderControl {
  collapsed: boolean
  onToggleSidebar: () => void
}

export interface SidebarNavigationControl {
  activePageId: PageId
  collapsed: boolean
  pages: readonly PageDefinition[]
  onNavigate: (page: PageId) => void
}

interface SidebarSessionListState {
  editingSessionId?: string
  editingTitle: string
}

interface SidebarSessionListActions {
  onNavigateChat: () => void
  onStartNewFolder: (title: string) => string
  onStartNewChat: (folderId?: string) => void
  onReorderFolders: (orderedFolderIds: readonly string[]) => void
  onMoveSession: (request: SidebarFolderMemberMoveRequest) => void
  onSetFolderPinned: (folderId: string, pinned: boolean) => void
  onSetSessionPinned: (memberSessionId: string, pinned: boolean) => void
  onSelectSession: (sessionId: string) => void
  /** 归档整个 folder；workspace 成员行不能调用这个目录级动作。 */
  onArchiveFolder: (folderId: string) => Promise<void>
  /** 只归档指定 workspace 成员，保留所属 folder 与其他成员。 */
  onArchiveWorkspace: (memberSessionId: string) => Promise<void>
  /** 删除指定成员会话；运行中或恢复中会抛错。 */
  onDeleteSession: (sessionId: string) => Promise<void>
  /** 读取会话磁盘存档路径，用于复制深度链接。 */
  onResolveSessionLink: (sessionId: string) => Promise<string>
  onTerminateSessionBackgroundTasks: (sessionId: string) => Promise<number>
  onBeginRename: (sessionId: string, title: string) => void
  onCommitRename: () => void
  onCancelRename: () => void
  onEditingTitleChange: (title: string) => void
}

export interface SidebarSessionListControl {
  collapsed: boolean
  sessions: ChatSessionListItem[]
  /** 会话组及其工作台成员，供列表和搜索使用。 */
  folderGroups: SidebarFolderGroup[]
  activeSessionId: string
  activeSessionVisible: boolean
  pendingOperationIds: ReadonlySet<string>
  state: SidebarSessionListState
  actions: SidebarSessionListActions
  onToggleSidebar: () => void
}

/** workspace 成员行只接收成员级动作，目录归档只能留在 folder 标题行。 */
type SidebarSessionRowActions = Omit<SidebarSessionListActions, 'onArchiveFolder'>

interface SidebarSessionMemberDragControl {
  draggingMemberSessionId: Nullable<string>
  dropPlacement: Nullable<'before' | 'after'>
  onBeginSessionDrag: (event: DragEvent<HTMLElement>, session: ChatSessionListItem) => void
  onUpdateSessionDragTarget: (event: DragEvent<HTMLElement>, session: ChatSessionListItem) => void
  onFinishSessionDrop: (event: DragEvent<HTMLElement>, session: ChatSessionListItem) => void
  onEndSessionDrag: () => void
}

export interface SidebarSessionRowControl {
  session: ChatSessionListItem
  activeSessionId: string
  activeSessionVisible: boolean
  pendingOperationIds: ReadonlySet<string>
  hasRunningBackgroundTasks: boolean
  onRefreshRunningBackgroundTasks: () => void
  onRequestDelete: (sessionId: string, title: string) => void
  state: SidebarSessionListState
  actions: SidebarSessionRowActions
  memberDrag: SidebarSessionMemberDragControl
}

export function getSidebarSessionDisplayTitle(
  session: Pick<ChatSessionListItem, 'title'>,
  labels: SidebarSessionTitleLabels
): string {
  return session.title.trim() || labels.chat
}
