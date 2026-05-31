import { type ReactElement, useMemo, useState } from 'react'
import {
  CaretLeftIcon,
  CaretRightIcon,
  CheckIcon,
  ClockCounterClockwiseIcon,
  FilesIcon,
  GitBranchIcon,
  ListBulletsIcon,
  PencilSimpleIcon,
  PlusIcon,
  TrashIcon,
} from '@phosphor-icons/react'
import { StyleUtils } from '@utils'

import { Text } from '@velaros/ui-foundation'

import { useChat } from '@hooks/chat'
import {
  activeCheckpointIndex,
  canStepBack,
  canStepForward,
  findCheckpoint,
  isTimeTraveling,
} from '@hooks/chat/state/session/conversationCheckpoints.pure'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/ChatCheckpointBar.module.css'

const cx = StyleUtils.bindCx(styles)

function formatClock(timestamp: number): string {
  return new Date(timestamp).toLocaleString()
}

export interface ChatCheckpointBarProps {
  /** 仅当全局活动会话与该 id 一致时渲染，避免在子面板展示错配的检查点。 */
  sessionId: string
}

export function ChatCheckpointBar({ sessionId }: ChatCheckpointBarProps): Nullable<ReactElement> {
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
  const [restoreFiles, setRestoreFiles] = useState(true)
  const [listOpen, setListOpen] = useState(false)
  const [branchOpen, setBranchOpen] = useState(false)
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
  // worktree 开不了（非 git 根，workspaceSourceRoot 为空）时分支整套不显示。
  const branchingSupported = isPresent(currentSession.workspaceSourceRoot)
  const activeBranch = useMemo(
    () => toNullable(branches.find((branch) => branch.id === currentSession.activeBranchId)),
    [branches, currentSession.activeBranchId]
  )

  const showBranches = branchingSupported && branches.length >= 1
  if (
    currentSession.id !== sessionId ||
    (timeline.checkpoints.isEmpty && !(showBranches && branches.length > 1))
  ) {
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
      Log.tag('ChatCheckpointBar').warn('time travel action failed', { error: String(error) })
    })
  }

  const options = { restoreFiles }

  return (
    <div className={cx('root', traveling && 'traveling')}>
      <div className={styles.summary}>
        <ClockCounterClockwiseIcon size={15} weight="bold" />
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

        <button
          type="button"
          className={cx('toggle', listOpen && 'toggleOn')}
          aria-pressed={listOpen}
          aria-label={t('chat.checkpointList')}
          title={t('chat.checkpointList')}
          onClick={() => setListOpen((value) => !value)}
        >
          <ListBulletsIcon size={13} weight="bold" />
        </button>

        {showBranches ? (
          <button
            type="button"
            className={cx('toggle', branchOpen && 'toggleOn')}
            aria-pressed={branchOpen}
            aria-label={t('chat.branchMenu')}
            title={t('chat.branchCount', { total: String(branches.length) })}
            onClick={() => setBranchOpen((value) => !value)}
          >
            <GitBranchIcon size={13} weight="bold" />
            <span>{activeBranch?.name ?? t('chat.branchMenu')}</span>
          </button>
        ) : null}
      </div>

      {branchOpen && showBranches ? (
        <div className={styles.branchPanel}>
          <button
            type="button"
            className={styles.branchCreate}
            disabled={locked}
            onClick={() => {
              setBranchOpen(false)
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
              const meta = isMain
                ? t('chat.branchMainInPlace')
                : isPresent(branch.worktreePath)
                  ? t('chat.branchWorktreePath', { path: branch.worktreePath })
                  : t('chat.branchConversationOnly')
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
                      setBranchOpen(false)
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

      {listOpen ? (
        <ul className={styles.list}>
          {orderedCheckpoints.map((checkpoint) => {
            const isActive = checkpoint.id === timeline.activeCheckpointId
            return (
              <li key={checkpoint.id}>
                <button
                  type="button"
                  className={cx('listItem', isActive && 'listItemActive')}
                  disabled={locked}
                  onClick={() => {
                    setListOpen(false)
                    run(() => travelToCheckpoint(checkpoint.id, options))
                  }}
                >
                  <span className={styles.listItemLabel}>{checkpoint.label}</span>
                  <span className={styles.listItemMeta}>
                    {formatClock(checkpoint.createdAt)}
                    {checkpoint.workspaceSupported ? '' : ` · ${t('chat.checkpointConversationOnly')}`}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      ) : null}
    </div>
  )
}
