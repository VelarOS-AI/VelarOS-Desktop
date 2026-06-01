import { type ReactElement, useMemo, useState } from 'react'
import {
  CaretLeftIcon,
  CaretRightIcon,
  CheckIcon,
  ClockCounterClockwiseIcon,
  FilesIcon,
  GitBranchIcon,
  PencilSimpleIcon,
  PlusIcon,
  TrashIcon,
} from '@phosphor-icons/react'
import { StyleUtils } from '@utils'

import { IconButton, Popover, PopoverAnchor, PopoverContent, Text } from '@velaros/ui-foundation'

import { useChat } from '@hooks/chat'
import {
  activeCheckpointIndex,
  canStepBack,
  canStepForward,
  findCheckpoint,
  isTimeTraveling,
} from '@hooks/chat/state/session/conversationCheckpoints.pure'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/ChatBranchControl.module.css'

const cx = StyleUtils.bindCx(styles)

function formatClock(timestamp: number): string {
  return new Date(timestamp).toLocaleString()
}

/**
 * 输入框操作栏里的「类 Git」图标按钮控件：以一个图标按钮承载会话级时间旅行（检查点历史）
 * 与原地多根分支管理，点击展开弹层。替代原先悬浮在消息流顶部的 `ChatCheckpointBar`。
 *
 * 与 `ChatContextUsageIndicator` 一致，全部数据来自 `useChat()`，无可展示内容时自渲染为 null。
 */
export function ChatBranchControl(): Nullable<ReactElement> {
  const { t } = useI18n()
  const {
    currentSession,
    isStreaming,
    runtime,
    travelStepBack,
    travelStepForward,
    travelToHead,
    travelToCheckpoint,
    sessionBranchActions,
  } = useChat()
  const {
    createSessionBranch,
    switchSessionBranch,
    renameSessionBranch,
    deleteSessionBranch,
  } = sessionBranchActions
  const [open, setOpen] = useState(false)
  const [restoreFiles, setRestoreFiles] = useState(true)
  const [renamingId, setRenamingId] = useState<Nullable<string>>(null)
  const [renameValue, setRenameValue] = useState('')

  const timeline = currentSession.checkpoints
  const traveling = isTimeTraveling(timeline)
  const locked =
    isStreaming ||
    runtime.status === 'running' ||
    runtime.status === 'awaiting-confirmation' ||
    runtime.status === 'awaiting-input'

  const activeCheckpoint = useMemo(
    () => (isPresent(timeline.activeCheckpointId)
      ? findCheckpoint(timeline, timeline.activeCheckpointId)
      : null),
    [timeline]
  )

  const orderedCheckpoints = useMemo(
    () => [...timeline.checkpoints].reverse(),
    [timeline.checkpoints]
  )

  const branches = currentSession.branches
  // 无任何 git 根（workspaceSourceRoot 为空，文件级快照不可用）时分支整套不显示。
  const branchingSupported = isPresent(currentSession.workspaceSourceRoot)

  const showBranches = branchingSupported && branches.length >= 1
  if (timeline.checkpoints.isEmpty && !(showBranches && branches.length > 1)) {
    return null
  }

  const canBack = canStepBack(timeline) && !locked
  const canForward = canStepForward(timeline) && !locked
  const activeIndex = activeCheckpointIndex(timeline)
  const positionLabel = traveling
    ? t('chat.checkpointTraveling', {
        position: String(activeIndex + 1),
        total: String(timeline.checkpoints.length),
      })
    : t('chat.checkpointHistory', { total: String(timeline.checkpoints.length) })

  const run = (action: () => Promise<void>): void => {
    action().catch((error: unknown) => {
      Log.tag('ChatBranchControl').warn('time travel action failed', { error: String(error) })
    })
  }

  const options = { restoreFiles }
  const badgeCount = timeline.checkpoints.length
  const anchorLabel = traveling
    ? `${t('chat.branchControlTitle')} · ${positionLabel}`
    : t('chat.branchControlTitle')

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <IconButton
          label={anchorLabel}
          size="icon"
          className={cx('anchor', traveling && 'anchorTraveling')}
          onClick={() => setOpen((value) => !value)}
        >
          <GitBranchIcon size={16} weight="bold" />
          {badgeCount > 0 ? <span className={styles.badge}>{badgeCount}</span> : null}
        </IconButton>
      </PopoverAnchor>

      <PopoverContent side="top" align="start" sideOffset={8} className={styles.panel}>
        <div className={styles.section}>
          <div className={styles.sectionHeader}>
            <ClockCounterClockwiseIcon size={14} weight="bold" />
            <Text className={styles.sectionTitle}>{t('chat.checkpointList')}</Text>
          </div>

          <div className={styles.summaryRow}>
            <Text className={styles.summaryText}>{positionLabel}</Text>
            {traveling && activeCheckpoint ? (
              <Text className={styles.activeLabel} title={activeCheckpoint.label}>
                {activeCheckpoint.label}
              </Text>
            ) : null}
          </div>

          <div className={styles.controls}>
            <button
              type="button"
              className={styles.iconButton}
              disabled={!canBack}
              aria-label={t('chat.checkpointBack')}
              title={t('chat.checkpointBack')}
              onClick={() => run(() => travelStepBack(options))}
            >
              <CaretLeftIcon size={14} weight="bold" />
            </button>
            <button
              type="button"
              className={styles.iconButton}
              disabled={!canForward}
              aria-label={t('chat.checkpointForward')}
              title={t('chat.checkpointForward')}
              onClick={() => run(() => travelStepForward(options))}
            >
              <CaretRightIcon size={14} weight="bold" />
            </button>
            {traveling ? (
              <button
                type="button"
                className={styles.textButton}
                disabled={locked}
                onClick={() => run(() => travelToHead(options))}
              >
                {t('chat.checkpointReturnToLatest')}
              </button>
            ) : null}
            <button
              type="button"
              className={cx('toggle', restoreFiles && 'toggleOn')}
              aria-pressed={restoreFiles}
              title={t('chat.checkpointRestoreFiles')}
              onClick={() => setRestoreFiles((value) => !value)}
            >
              <FilesIcon size={13} weight="bold" />
              <span>{t('chat.checkpointRestoreFiles')}</span>
            </button>
          </div>

          {orderedCheckpoints.isEmpty ? (
            <Text className={styles.emptyHint}>{t('chat.branchControlEmpty')}</Text>
          ) : (
            <ul className={styles.list}>
              {orderedCheckpoints.map((checkpoint) => {
                const isActive = checkpoint.id === timeline.activeCheckpointId
                return (
                  <li key={checkpoint.id}>
                    <button
                      type="button"
                      className={cx('listItem', isActive && 'listItemActive')}
                      disabled={locked}
                      onClick={() => run(() => travelToCheckpoint(checkpoint.id, options))}
                    >
                      <span className={styles.listItemLabel}>{checkpoint.label}</span>
                      <span className={styles.listItemMeta}>
                        {formatClock(checkpoint.createdAt)}
                        {checkpoint.workspaceSupported
                          ? ''
                          : ` · ${t('chat.checkpointConversationOnly')}`}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        {showBranches ? (
          <div className={styles.section}>
            <div className={styles.sectionHeader}>
              <GitBranchIcon size={14} weight="bold" />
              <Text className={styles.sectionTitle}>
                {t('chat.branchCount', { total: String(branches.length) })}
              </Text>
            </div>

            <button
              type="button"
              className={styles.branchCreate}
              disabled={locked}
              onClick={() => {
                setOpen(false)
                run(() => createSessionBranch())
              }}
            >
              <PlusIcon size={13} weight="bold" />
              <span>{t('chat.branchCreate')}</span>
            </button>

            <ul className={styles.list}>
              {branches.map((branch) => {
                const isActive = branch.id === currentSession.activeBranchId
                const isMain = !isPresent(branch.parentBranchId)
                const meta = isMain ? t('chat.branchMainInPlace') : t('chat.branchInPlace')
                if (renamingId === branch.id) {
                  return (
                    <li key={branch.id} className={styles.branchRenameRow}>
                      <input
                        className={styles.branchRenameInput}
                        autoFocus
                        value={renameValue}
                        onChange={(event) => setRenameValue(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            renameSessionBranch(branch.id, renameValue)
                            setRenamingId(null)
                          } else if (event.key === 'Escape') {
                            setRenamingId(null)
                          }
                        }}
                      />
                      <button
                        type="button"
                        className={styles.iconButton}
                        aria-label={t('chat.branchRename')}
                        onClick={() => {
                          renameSessionBranch(branch.id, renameValue)
                          setRenamingId(null)
                        }}
                      >
                        <CheckIcon size={13} weight="bold" />
                      </button>
                    </li>
                  )
                }
                return (
                  <li key={branch.id} className={styles.branchRow}>
                    <button
                      type="button"
                      className={cx('listItem', isActive && 'listItemActive')}
                      disabled={locked || isActive}
                      title={t('chat.branchSwitch')}
                      onClick={() => {
                        setOpen(false)
                        run(() => switchSessionBranch(branch.id))
                      }}
                    >
                      <span className={styles.listItemLabel}>
                        {isActive ? `● ${branch.name}` : branch.name}
                      </span>
                      <span className={styles.listItemMeta}>{meta}</span>
                    </button>
                    <button
                      type="button"
                      className={styles.iconButton}
                      aria-label={t('chat.branchRename')}
                      title={t('chat.branchRename')}
                      onClick={() => {
                        setRenamingId(branch.id)
                        setRenameValue(branch.name)
                      }}
                    >
                      <PencilSimpleIcon size={13} weight="bold" />
                    </button>
                    {!isMain && !isActive ? (
                      <button
                        type="button"
                        className={styles.iconButton}
                        disabled={locked}
                        aria-label={t('chat.branchDelete')}
                        title={t('chat.branchDelete')}
                        onClick={() => run(() => deleteSessionBranch(branch.id))}
                      >
                        <TrashIcon size={13} weight="bold" />
                      </button>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}
