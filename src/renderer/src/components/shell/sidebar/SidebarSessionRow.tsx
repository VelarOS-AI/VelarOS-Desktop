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
import { StyleUtils } from '@/utils/style.utils'
import styles from '@/styles/Sidebar.module.css'
import type { SidebarSessionRowControl } from './sidebarSessionList.shared'

const cx = StyleUtils.bindCx(styles)

interface SidebarSessionRowProps {
  control: SidebarSessionRowControl
}

export function SidebarSessionRow({ control }: SidebarSessionRowProps): ReactElement {
  const { t } = useI18n()
  const message = useGlobalMessage()
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const { session, activeSessionId, isDeleteDisabled, deletingSessionId, state, actions } = control
  const isEditing = state.editingSessionId === session.id
  const displayTitle =
    session.title.trim() ||
    (session.kind === 'dev' ? t('sidebar.newDevSession') : t('sidebar.newChat'))
  const isDeletingThisSession = deletingSessionId === session.id
  const isDeleteActionDisabled = isDeleteDisabled || deletingSessionId !== null

  const handleConfirmDelete = async (): Promise<void> => {
    try {
      await actions.onDeleteSession(session.id)
      setDeleteDialogOpen(false)
    } catch (error) {
      const appError = AppError.from(error)
      const description = appError.message.trim() || t('sidebar.deleteErrorFallback')

      message.open({
        title: t('sidebar.deleteErrorTitle'),
        description,
        tone: appError.code === 'VALIDATION' || appError.code === 'NOT_FOUND' ? 'warning' : 'error',
        showClose: true,
      })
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
            session.kind === 'dev' && 'sessionDotDev',
            session.kind !== 'dev' && session.isStreaming && 'sessionDotRunning'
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
          <DialogHeader>
            <DialogTitle>
              {t('sidebar.deleteDialogTitle', {
                title: displayTitle,
              })}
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
              onClick={() => {
                void handleConfirmDelete()
              }}
            >
              {isDeletingThisSession && <SpinnerGapIcon size={14} className={styles.spinIcon} />}
              {isDeletingThisSession
                ? t('sidebar.deletePendingAction')
                : t('sidebar.deleteConfirmAction')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
