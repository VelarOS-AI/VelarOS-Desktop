import { type ReactElement } from 'react'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { isVelarToolFreeSpace } from '@shared/capabilities/DesktopToolSpacePolicy'

import { ChatSpaceSwitcher } from './ChatSpaceSwitcher'
import type { ChatSpaceSwitcherSessionContext } from './chatSpaceSwitcherModel'
import { WorkspaceDirectiveNotebook } from './WorkspaceDirectiveNotebook'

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
  if (!enabled) return null

  if (region === 'actions') {
    if (!showWorkspaceSwitcher || isVelarToolFreeSpace(currentSession.space)) return null
    return <WorkspaceDirectiveNotebook sessionId={currentSession.id} />
  }

  if (!showWorkspaceSwitcher) return null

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
