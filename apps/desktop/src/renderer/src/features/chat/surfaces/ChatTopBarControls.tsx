import { type ReactElement } from 'react'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

import { ChatSpaceSwitcher } from './ChatSpaceSwitcher'
import type { ChatSpaceSwitcherSessionContext } from './chatSpaceSwitcherModel'

import styles from '@/styles/features/chat/ChatTopBarControls.module.css'

interface ChatTopBarControlsSession extends ChatSpaceSwitcherSessionContext {
  workspaceVersion: number
}

interface ChatTopBarControlsProps {
  currentSession: ChatTopBarControlsSession
  enabled: boolean
  region: 'actions' | 'dock'
  showWorkspaceSwitcher: boolean
  browserStartPageActive?: boolean
  onCloseBrowserStartPage?: () => void
  onOpenBrowserStartPage?: () => void
  onSelectProjectWorkspaceContext: (projectRef: string) => boolean
  onSelectBrowserWorkspaceContext: (
    url?: LooseOptional<string>,
    contextId?: LooseOptional<string>
  ) => boolean
  onSelectSystemWorkspaceContext: () => boolean
  onSelectWorkspaceContext?: (contextId: string) => void
  onAddWorkspace?: (space: WorkspaceSpaceKind) => void | Promise<void>
}

export function ChatTopBarControls({
  currentSession,
  enabled,
  region,
  showWorkspaceSwitcher,
  browserStartPageActive = false,
  onCloseBrowserStartPage,
  onOpenBrowserStartPage,
  onSelectProjectWorkspaceContext,
  onSelectBrowserWorkspaceContext,
  onSelectSystemWorkspaceContext,
  onSelectWorkspaceContext,
  onAddWorkspace,
}: ChatTopBarControlsProps): Nullable<ReactElement> {
  // `actions` 区的按钮由各舞台外壳经 portal 投进宿主 div（见 chatTopBarControlsHost），
  // 本组件只负责 `dock` 区的空间切换器；两个区共用一份 props 面是历史形状。
  if (!enabled || region === 'actions' || !showWorkspaceSwitcher) return null

  return (
    <div className={styles.spaceDockControls}>
      <ChatSpaceSwitcher
        currentSession={currentSession}
        refreshKey={currentSession.workspaceVersion}
        readOnly={false}
        variant="dock"
        browserStartPageActive={browserStartPageActive}
        onSelectProjectWorkspaceContext={onSelectProjectWorkspaceContext}
        onSelectBrowserWorkspaceContext={onSelectBrowserWorkspaceContext}
        onSelectSystemWorkspaceContext={onSelectSystemWorkspaceContext}
        onSelectWorkspaceContext={onSelectWorkspaceContext}
        onAddWorkspace={onAddWorkspace}
        onCloseBrowserStartPage={onCloseBrowserStartPage}
        onOpenBrowserStartPage={onOpenBrowserStartPage}
      />
    </div>
  )
}
