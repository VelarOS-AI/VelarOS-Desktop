import { lazy, type ReactElement, Suspense } from 'react'

import { ChatSpaceSwitcher } from './ChatSpaceSwitcher'

import styles from '@/styles/features/chat/ChatTopBarControls.module.css'

const LazyChatSessionBranchTopBarControl = lazy(async () =>
  import('@components/chat/ChatSessionBranchTopBarControl').then((module) => ({
    default: module.ChatSessionBranchTopBarControl,
  }))
)

interface ChatTopBarControlsSession {
  id: string
  kind: 'chat' | 'dev'
  projectRef: Nullable<string>
  workspaceVersion: number
}

interface ChatTopBarControlsProps {
  currentSession: ChatTopBarControlsSession
  enabled: boolean
  isBrowserLayoutActive: boolean
  isChatPage: boolean
  isWorkspaceSwitchLocked: boolean
  region: 'context' | 'actions' | 'dock'
  showWorkspaceSwitcher: boolean
  browserStartPageActive?: boolean
  onBindActiveSessionProject: (projectRef: string) => boolean
  onCloseBrowserStartPage?: () => void
  onOpenBrowserStartPage?: () => void
}

export function ChatTopBarControls({
  currentSession,
  enabled,
  isBrowserLayoutActive,
  isChatPage,
  isWorkspaceSwitchLocked,
  region,
  showWorkspaceSwitcher,
  browserStartPageActive = false,
  onBindActiveSessionProject,
  onCloseBrowserStartPage,
  onOpenBrowserStartPage,
}: ChatTopBarControlsProps): Nullable<ReactElement> {
  if (!enabled) return null

  if (region === 'actions') return null

  if (region === 'dock' && !showWorkspaceSwitcher) return null

  if (region === 'dock') return (
    <div className={styles.spaceDockControls}>
      <ChatSpaceSwitcher
        currentSession={currentSession}
        refreshKey={currentSession.workspaceVersion}
        readOnly={isWorkspaceSwitchLocked}
        variant="dock"
        browserStartPageActive={browserStartPageActive}
        onBindActiveSessionProject={onBindActiveSessionProject}
        onCloseBrowserStartPage={onCloseBrowserStartPage}
        onOpenBrowserStartPage={onOpenBrowserStartPage}
      />
    </div>
  )

  if (!isChatPage || isBrowserLayoutActive) return null

  return (
    <div className={styles.topBarWorkspaceControls}>
      <Suspense fallback={null}>
        <LazyChatSessionBranchTopBarControl />
      </Suspense>
    </div>
  )
}
