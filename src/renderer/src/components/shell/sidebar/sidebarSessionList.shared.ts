import { isBlank } from '@velaros-ai/core'
import type { DragEvent } from 'react'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import type { AgentEngineId } from '@velaros/ipc'
import type { ChatSessionListItem } from '@hooks/chat'
import type { SidebarFolderGroup } from '@hooks/chat/runtime/hooks/useChat/chatSessionListItems.pure'
import { isWorkspaceSessionRenameAllowed } from '@hooks/chat/runtime/models/chatSessionRenamePolicy'
import type { SidebarFolderMemberMoveRequest } from '@hooks/chat/state/session/chatSessionState'
import type { PageDefinition, PageId, PageSessionKind } from '@/config/pages.config'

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
  /** 新增浏览器工作区后进入浏览器起始页（浏览器视图状态在 App 顶层）。 */
  onShowBrowserStartPage?: () => void
  /**
   * 请求在指定 folder 里新增一个已注册的开发引擎工作区。
   *
   * 引擎身份由插件入口决定；弹窗只收项目目录，确认后才创建成员。缺席承接方时不显示入口。
   */
  onRequestEngineWorkspace?: (folderId: string, engineId: AgentEngineId) => void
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
  editingItemId?: string
  editingTitle: string
}

interface SidebarSessionListActions {
  onNavigateChat: () => void
  onStartNewFolder: () => string
  /** 在指定 folder 上新增一个工作区成员（系统/项目/浏览器）并切过去。 */
  onAddWorkspaceToFolder: (folderId: string, space: WorkspaceSpaceKind) => void
  onAddEngineWorkspaceToFolder: (folderId: string, engineId: AgentEngineId) => void
  onReorderFolders: (orderedFolderIds: readonly string[]) => void
  onMoveSession: (request: SidebarFolderMemberMoveRequest) => void
  onSetFolderPinned: (folderId: string, pinned: boolean) => void
  onSetSessionPinned: (memberSessionId: string, pinned: boolean) => void
  onSelectSession: (sessionId: string, memberSessionId?: LooseOptional<string>) => void
  /** 归档整个 folder；workspace 成员行不能调用这个目录级动作。 */
  onArchiveFolder: (folderId: string) => Promise<void>
  /** 只归档指定 workspace 成员，保留所属 folder 与其他成员。 */
  onArchiveWorkspace: (memberSessionId: string) => Promise<void>
  onTerminateSessionBackgroundTasks: (sessionId: string) => Promise<number>
  onBeginRename: (sessionId: string, itemId: string, title: string) => void
  onCommitRename: () => void
  onCancelRename: () => void
  onEditingTitleChange: (title: string) => void
}

export interface SidebarSessionListControl {
  collapsed: boolean
  sessions: ChatSessionListItem[]
  /** folder 分组（折叠目录 + 嵌套工作区成员）。主列表据此渲染；sessions 仍供搜索/键盘导航。 */
  folderGroups: SidebarFolderGroup[]
  newSessionKind: PageSessionKind
  activeSessionId: string
  activeMemberSessionId: string
  activeSessionVisible: boolean
  isDeleteDisabled: boolean
  deletingSessionId: Nullable<string>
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
  activeMemberSessionId: string
  activeSessionVisible: boolean
  deletingSessionId: Nullable<string>
  hasRunningBackgroundTasks: boolean
  onRefreshRunningBackgroundTasks: () => void
  state: SidebarSessionListState
  actions: SidebarSessionRowActions
  memberDrag: SidebarSessionMemberDragControl
}

export function getSidebarSessionDisplayTitle(
  session: Pick<ChatSessionListItem, 'kind' | 'title' | 'workspaceTitle'>,
  labels: SidebarSessionTitleLabels
): string {
  const sessionTitle = session.title.trim() || labels.chat
  const workspaceTitle = session.workspaceTitle.trim()

  if (isBlank(workspaceTitle) || workspaceTitle === sessionTitle) return sessionTitle

  return `${sessionTitle} - ${workspaceTitle}`
}

export function isSidebarSessionRenameAllowed(
  session: Pick<ChatSessionListItem, 'workspaceSpace'>
): boolean {
  return isWorkspaceSessionRenameAllowed({ space: session.workspaceSpace })
}
