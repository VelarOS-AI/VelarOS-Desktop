import { type ReactElement } from 'react'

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
}: ChatTopBarControlsProps): Nullable<ReactElement> {
  if (!enabled) return null

  if (region === 'actions') return null

  if (region === 'dock' && !showWorkspaceSwitcher) return null

  if (region === 'dock') return (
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
        onCloseBrowserStartPage={onCloseBrowserStartPage}
        onOpenBrowserStartPage={onOpenBrowserStartPage}
      />
    </div>
  )

  return null
}
