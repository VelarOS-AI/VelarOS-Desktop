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
  sessions: ChatTopBarControlsSession[]
  browserStartPageActive?: boolean
  onBindActiveSessionProject: (projectRef: string) => boolean
  onCloseBrowserStartPage?: () => void
  onOpenBrowserStartPage?: () => void
  onOpenProjectSession: (projectRef: string) => string
}

export function ChatTopBarControls({
  currentSession,
  enabled,
  isBrowserLayoutActive,
  isChatPage,
  isWorkspaceSwitchLocked,
  region,
  showWorkspaceSwitcher,
  sessions,
  browserStartPageActive = false,
  onBindActiveSessionProject,
  onCloseBrowserStartPage,
  onOpenBrowserStartPage,
  onOpenProjectSession,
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
        sessions={sessions}
        variant="dock"
        browserStartPageActive={browserStartPageActive}
        onBindActiveSessionProject={onBindActiveSessionProject}
        onCloseBrowserStartPage={onCloseBrowserStartPage}
        onOpenBrowserStartPage={onOpenBrowserStartPage}
        onOpenProjectSession={onOpenProjectSession}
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
