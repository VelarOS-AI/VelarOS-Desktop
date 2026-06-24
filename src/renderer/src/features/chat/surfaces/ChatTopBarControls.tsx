import { lazy, type ReactElement, Suspense } from 'react'
import { FolderOpenIcon } from '@phosphor-icons/react'

import { Button } from '@velaros/ui/primitives/buttons/Button'

import { ACTIVE_CHAT_RUN_STATUSES } from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import type { ChatRunStatus } from '@hooks/chat/runtime/models/chatTypes'

import { ChatSpaceSwitcher } from './ChatSpaceSwitcher'

import styles from '@/styles/features/chat/ChatTopBarControls.module.css'

const LazyChatSessionBranchTopBarControl = lazy(async () =>
  import('@components/chat/ChatSessionBranchTopBarControl').then((module) => ({
    default: module.ChatSessionBranchTopBarControl,
  }))
)

export interface ChatTopBarWorkspaceContextSummary {
  id: string
  title: string
  rootPath: Nullable<string>
  isStreaming: boolean
  runtimeStatus: ChatRunStatus
}

interface ChatTopBarControlsSession {
  id: string
  kind: 'chat' | 'dev'
  projectRef: Nullable<string>
  workspaceVersion: number
  activeWorkspaceContextId: string
  workspaceContexts: ChatTopBarWorkspaceContextSummary[]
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
  onSelectWorkspaceContext: (contextId: string) => boolean
  onSelectProjectWorkspaceContext: (projectRef: string) => boolean
}

function resolveWorkspaceContextLabel(
  context: ChatTopBarControlsSession['workspaceContexts'][number]
): string {
  const title = context.title.trim()
  if (title) return title
  const rootPath = context.rootPath?.trim()
  if (!rootPath) return 'Workspace'
  return rootPath.split('/').filter((part) => !!part).at(-1) || rootPath
}

export function isWorkspaceContextActivityVisible(
  context: ChatTopBarWorkspaceContextSummary
): boolean {
  return context.isStreaming || ACTIVE_CHAT_RUN_STATUSES.has(context.runtimeStatus)
}

export function isWorkspaceContextSelectionDisabled(_: {
  workspaceSwitchLocked: boolean
}): boolean {
  return false
}

function renderWorkspaceContextSwitcher({
  currentSession,
  onSelectWorkspaceContext,
  readOnly,
}: {
  currentSession: ChatTopBarControlsSession
  onSelectWorkspaceContext: (contextId: string) => boolean
  readOnly: boolean
}): Nullable<ReactElement> {
  if (currentSession.workspaceContexts.length <= 1) return null

  return (
    <div className={styles.contextSwitcher} role="tablist" aria-label="Workspace contexts">
      {currentSession.workspaceContexts.map((context) => {
        const active = context.id === currentSession.activeWorkspaceContextId
        const running = isWorkspaceContextActivityVisible(context)
        const label = resolveWorkspaceContextLabel(context)
        const disabled = isWorkspaceContextSelectionDisabled({
          workspaceSwitchLocked: readOnly,
        })

        return (
          <Button
            key={context.id}
            variant="ghost"
            size="sm"
            className={styles.contextButton}
            data-active={optionalWhen(active, 'true')}
            aria-selected={active}
            role="tab"
            title={context.rootPath ?? label}
            disabled={disabled}
            onClick={() => {
              if (!disabled && !active) onSelectWorkspaceContext(context.id)
            }}
          >
            <FolderOpenIcon size={13} weight="bold" aria-hidden="true" />
            <span className={styles.contextLabel}>{label}</span>
            {running ? <span className={styles.contextRunDot} aria-hidden="true" /> : null}
          </Button>
        )
      })}
    </div>
  )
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
  onSelectProjectWorkspaceContext,
  onSelectWorkspaceContext,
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
        onBindActiveSessionProject={onBindActiveSessionProject}
        onSelectProjectWorkspaceContext={onSelectProjectWorkspaceContext}
        onCloseBrowserStartPage={onCloseBrowserStartPage}
        onOpenBrowserStartPage={onOpenBrowserStartPage}
      />
    </div>
  )

  if (!isChatPage) return null

  return (
    <div className={styles.topBarWorkspaceControls}>
      {renderWorkspaceContextSwitcher({
        currentSession,
        onSelectWorkspaceContext,
        readOnly: isWorkspaceSwitchLocked,
      })}
      {!isBrowserLayoutActive ? (
        <Suspense fallback={null}>
          <LazyChatSessionBranchTopBarControl />
        </Suspense>
      ) : null}
    </div>
  )
}
