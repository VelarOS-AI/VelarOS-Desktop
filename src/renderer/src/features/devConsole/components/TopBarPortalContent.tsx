import { ChatCircleTextIcon, GitBranchIcon, SpinnerGapIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { Button, IconButton, Inline, Text } from '@velaros/ui-foundation'

import { type SystemWorkspaceGitSummary } from '@shared/types'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { StyleUtils } from '@utils/style/style.utils'

import styles from '@/styles/features/devConsole/DevConsolePage.module.css'

const cx = StyleUtils.bindCx(styles)

export interface WorktreeGitChipProps {
  rootPath: string
  summary: SystemWorkspaceGitSummary | null
}

export interface TopBarPromotionMergeProps {
  canMerge: boolean
  isWorking: boolean
  onMerge: () => void | Promise<void>
}

export interface TopBarPortalContentProps {
  worktreeGit: WorktreeGitChipProps | null
  promotionMerge: TopBarPromotionMergeProps | null
  targetChatOpen: boolean
  onToggleTargetChat: () => void
}

/** Right-side controls ported into `DEV_CONSOLE_TOPBAR_CONTROLS_ID` via `createPortal`. */
export function TopBarPortalContent({
  worktreeGit,
  promotionMerge,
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

  const promotionMergeButton = promotionMerge ? (
    <Button
      variant="outline"
      size="sm"
      className={cx('promotionMergeTopBarButton')}
      disabled={!promotionMerge.canMerge || promotionMerge.isWorking}
      title={promotionMerge.canMerge ? undefined : t('devConsole.topBarPromotionMergeDisabledHint')}
      onClick={() => {
        void promotionMerge.onMerge()
      }}
    >
      {promotionMerge.isWorking ? (
        <SpinnerGapIcon size={14} className={styles.spinIcon} />
      ) : (
        <GitBranchIcon size={14} />
      )}
      {promotionMerge.isWorking
        ? t('devConsole.promotionIntentMergeWorking')
        : t('devConsole.promotionIntentMergeButton')}
    </Button>
  ) : null

  return (
    <Inline gap="sm" align="center" className={cx('topBarPortalRow')}>
      {worktreeGitStats}
      {promotionMergeButton}
      <IconButton
        variant={targetChatOpen ? 'secondary' : 'outline'}
        size="icon-sm"
        label={t('devConsole.targetChatToggle')}
        onClick={onToggleTargetChat}
      >
        <ChatCircleTextIcon size={14} />
      </IconButton>
    </Inline>
  )
}
