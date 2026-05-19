import { ChatCircleTextIcon, GitBranchIcon } from '@phosphor-icons/react'
import { StyleUtils } from '@utils'
import type { ReactElement } from 'react'

import { IconButton, Inline, Text } from '@velaros/ui-foundation'

import { type SystemWorkspaceGitSummary } from '@shared/types'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'

import styles from '@/styles/features/devConsole/DevConsolePage.module.css'

const cx = StyleUtils.bindCx(styles)

export interface WorktreeGitChipProps {
  rootPath: string
  summary: Nullable<SystemWorkspaceGitSummary>
}

export interface TopBarPortalContentProps {
  worktreeGit: Nullable<WorktreeGitChipProps>
  targetChatOpen: boolean
  onToggleTargetChat: () => void
}

/** 通过 `createPortal` 注入到 `DEV_CONSOLE_TOPBAR_CONTROLS_ID` 的右侧控件区。 */
export function TopBarPortalContent({
  worktreeGit,
  targetChatOpen,
  onToggleTargetChat,
}: TopBarPortalContentProps): ReactElement {
  const { t } = useStableGlobalMessageTranslate()

  const worktreeGitStats = worktreeGit ? (
    worktreeGit.summary?.repository ? (
      <span
        className={cx('worktreeGitChip')}
        title={worktreeGit.rootPath}
        aria-label={t('devConsole.topBarWorktreeGitAria')}
      >
        <GitBranchIcon size={12} weight="bold" className={cx('worktreeGitChipIcon')} aria-hidden />
        <Text className={cx('worktreeGitAdded')}>+{worktreeGit.summary.lineStats.additions}</Text>
        <Text className={cx('worktreeGitRemoved')}>-{worktreeGit.summary.lineStats.deletions}</Text>
      </span>
    ) : (
      <Text className={cx('worktreeGitChipMuted')} title={worktreeGit.rootPath}>
        —
      </Text>
    )
  ) : null

  return (
    <Inline gap="sm" align="center" className={cx('topBarPortalRow')}>
      {worktreeGitStats}
      <IconButton
        variant="outline"
        size="icon-sm"
        label={t('devConsole.targetChatToggle')}
        aria-pressed={targetChatOpen}
        className={targetChatOpen ? 'bg-muted/55 shadow-none' : 'shadow-none'}
        onClick={onToggleTargetChat}
      >
        <ChatCircleTextIcon size={14} />
      </IconButton>
    </Inline>
  )
}
