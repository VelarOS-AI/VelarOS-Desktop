import { type ReactElement } from 'react'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { ExecutionResourcesControl } from '@/features/people/ExecutionResourcesControl'

import { ChatSpaceSwitcher } from './ChatSpaceSwitcher'
import type { ChatSpaceSwitcherSessionContext } from './chatSpaceSwitcherModel'
import { ChatTopBarOverflowMenu } from './ChatTopBarOverflowMenu'

import styles from '@/styles/features/chat/ChatTopBarControls.module.css'

interface ChatTopBarControlsSession extends ChatSpaceSwitcherSessionContext {
  personId?: LooseOptional<string>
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
  /** 调试面板当前开着没（只有 `actions` 区用得上）。 */
  debugOpen?: boolean
  onToggleDebugPane?: (open: boolean) => void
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
  debugOpen = false,
  onToggleDebugPane,
}: ChatTopBarControlsProps): Nullable<ReactElement> {
  if (!enabled) return null

  if (region === 'actions') {
    // `showWorkspaceSwitcher` 在这一区读作「会话已经开始」：没开始的会话既没有指令也没有记忆。
    return (
      <ChatTopBarOverflowMenu
        sessionId={currentSession.id}
        sessionStarted={showWorkspaceSwitcher}
        debugOpen={debugOpen}
        onToggleDebugPane={onToggleDebugPane}
      />
    )
  }

  if (!showWorkspaceSwitcher) return null

  if (currentSession.personId) return <ExecutionResourcesControl sessionId={currentSession.id} />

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
