import { useState, type ReactElement } from 'react'
import { DotsThreeIcon, PencilSimpleIcon, SpinnerGapIcon, TrashIcon } from '@phosphor-icons/react'
import { AppError } from '@shared/error'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  IconButton,
  Input,
} from '@/components/ui'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/components/shell/Sidebar.module.css'
import type { SidebarSessionRowControl } from './sidebarSessionList.shared'
import {
  deleteSessionWorktree,
  getWorktreeStatus,
} from '@/hooks/chat/runtime/ipc/chatSessionIpcEffects'
import { loadPersistedSessionWorkspace } from '@/hooks/workspace/sessionWorkspacePersistence'

const cx = StyleUtils.bindCx(styles)

interface SidebarSessionRowProps {
  control: SidebarSessionRowControl
}

export function SidebarSessionRow({ control }: SidebarSessionRowProps): ReactElement {
  const { t } = useI18n()
  const message = useGlobalMessage()
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  // dev session worktree 弹窗：'idle' | 'ask-worktree' | 'ask-force'
  const [worktreeStep, setWorktreeStep] = useState<'idle' | 'ask-worktree' | 'ask-force'>('idle')
  const [worktreeRoot, setWorktreeRoot] = useState<string | null>(null)
  const { session, activeSessionId, isDeleteDisabled, deletingSessionId, state, actions } = control
  const isEditing = state.editingSessionId === session.id
  const displayTitle =
    session.title.trim() ||
    (session.kind === 'dev' ? t('sidebar.newDevSession') : t('sidebar.newChat'))
  const isDeletingThisSession = deletingSessionId === session.id
  const isDeleteActionDisabled = isDeleteDisabled || deletingSessionId !== null

  const doDelete = async (deleteWorktree: boolean, force?: boolean): Promise<void> => {
    try {
      if (deleteWorktree && worktreeRoot) {
        await deleteSessionWorktree(worktreeRoot, session.id, force ?? false)
      }
      await actions.onDeleteSession(session.id)
      setDeleteDialogOpen(false)
      setWorktreeStep('idle')
    } catch (error) {
      const appError = AppError.from(error)
      message.open({
        title: t('sidebar.deleteErrorTitle'),
        description: appError.message.trim() || t('sidebar.deleteErrorFallback'),
        tone: appError.code === 'VALIDATION' || appError.code === 'NOT_FOUND' ? 'warning' : 'error',
        showClose: true,
      })
    }
  }

  const handleConfirmDelete = async (): Promise<void> => {
    // 非 dev session：直接删除
    if (session.kind !== 'dev') {
      await doDelete(false)
      return
    }

    // dev session：先查 worktree 状态，再决策弹窗步骤
    const activeRoot = loadPersistedSessionWorkspace(session.id).activeRoot
    setWorktreeRoot(activeRoot)

    if (!activeRoot) {
      // 没有关联的 workspaceRoot，直接删 session
      await doDelete(false)
      return
    }

    let status: { exists: boolean; merged: boolean }
    try {
      status = await getWorktreeStatus(activeRoot, session.id)
    } catch {
      // 查询失败降级：直接删 session
      await doDelete(false)
      return
    }

    if (!status.exists) {
      // worktree 不存在，直接删 session
      await doDelete(false)
      return
    }

    if (status.merged) {
      // worktree 已合并，询问是否一并删除
      setWorktreeStep('ask-worktree')
    } else {
      // worktree 未合并，询问强制删除还是取消
      setWorktreeStep('ask-force')
    }
  }

  return (
    <div
      className={cx(
        'sessionItem',
        session.id === activeSessionId ? 'sessionItemActive' : 'sessionItemInactive'
      )}
    >
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className={styles.sessionMain}
        disabled={isDeletingThisSession}
        onClick={() => {
          actions.onSelectSession(session.id)
          if (session.kind === 'dev') {
            actions.onNavigateDev()
          } else {
            actions.onNavigateChat()
          }
        }}
      >
        <span
          className={cx(
            'sessionDot',
            session.isStreaming && 'sessionDotRunning'
          )}
        />
        {isEditing ? (
          <Input
            value={state.editingTitle}
            variant="ghost"
            size="sm"
            className={styles.sessionInput}
            autoFocus
            onChange={(event) => actions.onEditingTitleChange(event.target.value)}
            onClick={(event) => event.stopPropagation()}
            onBlur={actions.onCommitRename}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                actions.onCommitRename()
              }

              if (event.key === 'Escape') {
                event.preventDefault()
                actions.onCancelRename()
              }
            }}
          />
        ) : (
          <span className={styles.sessionTitleWrap}>
            <p className={styles.sessionTitle}>{displayTitle}</p>
            {session.kind === 'dev' && (
              <span className={styles.sessionKindBadge}>{t('sidebar.devSessionBadge')}</span>
            )}
          </span>
        )}
      </Button>

      <div className={styles.sessionActions}>
        {isEditing ? null : (
          <div
            className={styles.sessionMenuRoot}
            onMouseEnter={() => actions.onOpenMenu(session.id)}
            onMouseLeave={actions.onScheduleCloseMenu}
          >
            <IconButton
              label={t('sidebar.more')}
              size="icon-sm"
              className={styles.sessionAction}
              onClick={(event) => event.stopPropagation()}
            >
              <DotsThreeIcon size={14} weight="bold" />
            </IconButton>

            {state.openMenuSessionId === session.id && (
              <div
                className={styles.sessionMenu}
                onMouseEnter={() => actions.onOpenMenu(session.id)}
                onMouseLeave={actions.onScheduleCloseMenu}
                onClick={(event) => event.stopPropagation()}
              >
                <IconButton
                  label={t('sidebar.rename')}
                  size="icon-sm"
                  className={styles.sessionMenuItem}
                  disabled={isDeletingThisSession}
                  onClick={(event) => {
                    event.stopPropagation()
                    actions.onCloseMenu()
                    actions.onBeginRename(session.id, displayTitle)
                  }}
                >
                  <PencilSimpleIcon size={12} />
                </IconButton>
                <IconButton
                  label={t('sidebar.delete')}
                  size="icon-sm"
                  className={cx('sessionMenuItem', 'sessionMenuItemDanger')}
                  disabled={isDeleteActionDisabled}
                  onClick={(event) => {
                    event.stopPropagation()
                    actions.onCloseMenu()
                    setDeleteDialogOpen(true)
                  }}
                >
                  <TrashIcon size={12} />
                </IconButton>
              </div>
            )}
          </div>
        )}
      </div>

      <Dialog
        open={deleteDialogOpen}
        onOpenChange={(nextOpen) => {
          if (!isDeletingThisSession) {
            setDeleteDialogOpen(nextOpen)
            setWorktreeStep('idle')
          }
        }}
      >
        <DialogContent
          showClose={!isDeletingThisSession}
          className={styles.confirmDialog}
          onInteractOutside={(event) => {
            event.preventDefault()
          }}
        >
          {/* 默认确认删除弹窗 */}
          {worktreeStep === 'idle' && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {t('sidebar.deleteDialogTitle', { title: displayTitle })}
                </DialogTitle>
                <DialogDescription>{t('sidebar.deleteDialogDescription')}</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isDeletingThisSession}
                  onClick={() => setDeleteDialogOpen(false)}
                >
                  {t('common.cancel')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className={styles.deleteConfirmButton}
                  disabled={isDeleteActionDisabled}
                  onClick={() => void handleConfirmDelete()}
                >
                  {isDeletingThisSession && (
                    <SpinnerGapIcon size={14} className={styles.spinIcon} />
                  )}
                  {isDeletingThisSession
                    ? t('sidebar.deletePendingAction')
                    : t('sidebar.deleteConfirmAction')}
                </Button>
              </DialogFooter>
            </>
          )}

          {/* dev session：worktree 已合并，询问是否一并删除分支 */}
          {worktreeStep === 'ask-worktree' && (
            <>
              <DialogHeader>
                <DialogTitle>{t('sidebar.devWorktreeDialogTitle')}</DialogTitle>
                <DialogDescription>{t('sidebar.devWorktreeDialogDescription')}</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isDeletingThisSession}
                  onClick={() => void doDelete(false)}
                >
                  {t('sidebar.devWorktreeKeepBranch')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className={styles.deleteConfirmButton}
                  disabled={isDeletingThisSession}
                  onClick={() => void doDelete(true)}
                >
                  {isDeletingThisSession && (
                    <SpinnerGapIcon size={14} className={styles.spinIcon} />
                  )}
                  {t('sidebar.devWorktreeDeleteBranch')}
                </Button>
              </DialogFooter>
            </>
          )}

          {/* dev session：worktree 未合并，询问强制删除还是等待 */}
          {worktreeStep === 'ask-force' && (
            <>
              <DialogHeader>
                <DialogTitle>{t('sidebar.devWorktreeUnmergedTitle')}</DialogTitle>
                <DialogDescription>
                  {t('sidebar.devWorktreeUnmergedDescription')}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isDeletingThisSession}
                  onClick={() => {
                    setDeleteDialogOpen(false)
                    setWorktreeStep('idle')
                  }}
                >
                  {t('sidebar.devWorktreeWaitMerge')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className={styles.deleteConfirmButton}
                  disabled={isDeletingThisSession}
                  onClick={() => void doDelete(true, true)}
                >
                  {isDeletingThisSession && (
                    <SpinnerGapIcon size={14} className={styles.spinIcon} />
                  )}
                  {t('sidebar.devWorktreeForceDelete')}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
