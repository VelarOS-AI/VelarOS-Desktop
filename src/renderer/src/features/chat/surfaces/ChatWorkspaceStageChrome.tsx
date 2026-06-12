import { lazy, type ReactElement, type ReactNode, Suspense, useState } from 'react'
import { ArrowSquareOutIcon } from '@phosphor-icons/react'

import type { ChatMessage } from '@velaros/core/types'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'

import { resolveChatWorkspaceStageActivePath } from '@/features/chat/surfaces/chatWorkspaceStageActivePath'
import type { ChatWorkspaceStageFileActions } from '@/features/chat/surfaces/chatWorkspaceStageFileActions'
import { EmptyChatWorkspaceStageFileActions } from '@/features/chat/surfaces/chatWorkspaceStageFileActions'
import { resolveChatWorkspaceStageSessionChanges } from '@/features/chat/surfaces/chatWorkspaceStageSessionChanges'
import { useOpenWorkbenchProjectFromWorkspaceRoot } from '@/features/workbench/hooks/useOpenWorkbenchProjectFromWorkspaceRoot'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/chat/ChatWorkspaceStageChrome.module.css'

const LazyWorkspaceGitCommitControl = lazy(async () =>
  import('@components/business/git/WorkspaceGitCommitControl').then((module) => ({
    default: module.WorkspaceGitCommitControl,
  }))
)
const LazyChatWorkspaceWorkbenchStage = lazy(async () =>
  import('@/features/chat/surfaces/ChatWorkspaceWorkbenchStage').then((module) => ({
    default: module.ChatWorkspaceWorkbenchStage,
  }))
)

interface ChatWorkspaceStageChromeSession {
  id: string
  kind: 'chat' | 'dev'
  workspaceVersion: number
}

interface ChatWorkspaceStageChromeRuntime {
  lastRunFinishedAt?: LooseOptional<number>
}

type ChatWorkspaceStageChromeChildren =
  | ReactNode
  | ((actions: ChatWorkspaceStageFileActions) => ReactNode)

interface ChatWorkspaceStageChromeProps {
  children: ChatWorkspaceStageChromeChildren
  currentSession: ChatWorkspaceStageChromeSession
  disabled: boolean
  messages: ChatMessage[]
  runtime: ChatWorkspaceStageChromeRuntime
  workspaceRootPath?: LooseOptional<string>
}

function getLatestUserMessageId(messages: ChatMessage[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role === 'user') return message.id
  }

  return ''
}

export function ChatWorkspaceStageChrome({
  children,
  currentSession,
  disabled,
  messages,
  runtime,
  workspaceRootPath = null,
}: ChatWorkspaceStageChromeProps): ReactElement {
  const { t } = useI18n()
  const [stageFileActions, setStageFileActions] = useState<ChatWorkspaceStageFileActions>(
    EmptyChatWorkspaceStageFileActions
  )
  const openFullIde = useOpenWorkbenchProjectFromWorkspaceRoot(workspaceRootPath)
  const latestUserMessageId = getLatestUserMessageId(messages)
  const hasWorkspaceStage = !!workspaceRootPath
  const chatRail = typeof children === 'function' ? children(stageFileActions) : children
  const activeWorkspacePath = resolveChatWorkspaceStageActivePath(messages)
  const sessionChangeEntries = resolveChatWorkspaceStageSessionChanges(messages)
  const gitSummaryRefreshKey = [
    currentSession.id,
    currentSession.workspaceVersion,
    latestUserMessageId,
    runtime.lastRunFinishedAt ?? '',
  ].join(':')

  return (
    <section className={styles.root}>
      <div className={styles.toolbar}>
        {workspaceRootPath ? (
          <IconButton
            variant="ghost"
            size="icon-sm"
            className={styles.toolbarButton}
            title={t('workbench.openFullIde')}
            label={t('workbench.openFullIde')}
            disabled={disabled}
            onClick={() => void openFullIde()}
          >
            <ArrowSquareOutIcon className={styles.toolbarIcon} />
          </IconButton>
        ) : null}
        {currentSession.kind === 'chat' ? (
          <Suspense fallback={null}>
            <LazyWorkspaceGitCommitControl
              sessionId={currentSession.id}
              refreshKey={gitSummaryRefreshKey}
              disabled={disabled}
            />
          </Suspense>
        ) : null}
      </div>
      <div className={styles.content} data-has-stage={hasWorkspaceStage ? 'true' : 'false'}>
        {workspaceRootPath ? (
          <div className={styles.stagePane}>
            <Suspense
              fallback={<div className={styles.stageLoading} aria-busy="true" />}
            >
              <LazyChatWorkspaceWorkbenchStage
                workspaceRootPath={workspaceRootPath}
                activeWorkspacePath={activeWorkspacePath}
                sessionChangeEntries={sessionChangeEntries}
                onFileActionsChange={setStageFileActions}
              />
            </Suspense>
          </div>
        ) : null}
        <div className={styles.chatRail}>{chatRail}</div>
      </div>
    </section>
  )
}
