import type { ReactElement, ReactNode } from 'react'
import { ArchiveIcon } from '@phosphor-icons/react/dist/csr/Archive'
import { IdentificationCardIcon } from '@phosphor-icons/react/dist/csr/IdentificationCard'
import { LinkIcon } from '@phosphor-icons/react/dist/csr/Link'
import { PencilSimpleIcon } from '@phosphor-icons/react/dist/csr/PencilSimple'
import { PushPinSimpleIcon } from '@phosphor-icons/react/dist/csr/PushPinSimple'
import { PushPinSimpleSlashIcon } from '@phosphor-icons/react/dist/csr/PushPinSimpleSlash'
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { AppError } from '@velaros-ai/velaros/core/error'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import styles from '@/styles/components/shell/Sidebar.module.css'

export function useArchiveWorkspace(
  sessionId: string,
  archive: (id: string) => Promise<void>
): () => Promise<void> {
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const handleArchiveWorkspace = async (): Promise<void> => {
    try {
      await archive(sessionId)
    } catch (error) {
      const appError = AppError.from(error)
      messageLatest.current.open({
        title: tLatest.current('sidebar.archiveWorkspaceErrorTitle'),
        description:
          appError.message.trim() || tLatest.current('sidebar.archiveWorkspaceErrorFallback'),
        tone: appError.code === 'VALIDATION' ? 'warning' : 'error',
        showClose: true,
      })
    }
  }

  return handleArchiveWorkspace
}

interface SessionMenuItemsProps {
  session: { id: string; isMemberPinned: boolean }
  onClose(): void
  onRename(): void
  onPin(id: string, pinned: boolean): void
  resolveLink(id: string): Promise<string>
  onArchive(): Promise<void>
  onDelete?(): void
}

export function SessionMenuItems({
  session,
  onClose,
  onRename,
  onPin,
  resolveLink,
  onArchive,
  onDelete,
}: SessionMenuItemsProps): ReactElement {
  const { t, locale, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const copyText = async (
    resolveText: () => string | Promise<string>,
    successKey: 'sidebar.copySessionIdSuccess' | 'sidebar.copySessionLinkSuccess'
  ): Promise<void> => {
    try {
      await navigator.clipboard.writeText(await resolveText())
      messageLatest.current.open({ title: tLatest.current(successKey), tone: 'success' })
    } catch (error) {
      messageLatest.current.open({
        title: tLatest.current('sidebar.copyFailed'),
        description: translateAppErrorMessage(locale, error),
        tone: 'error',
        showClose: true,
      })
    }
  }

  const renderMenuItem = (
    icon: ReactNode,
    label: string,
    onSelect: () => void | Promise<void>,
    tone?: 'danger'
  ): ReactElement => (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      role="menuitem"
      className={styles.sessionContextMenuItem}
      data-tone={tone}
      onClick={() => {
        onClose()
        void onSelect()
      }}
    >
      {icon}
      <span>{label}</span>
    </Button>
  )

  return (
    <div
      role="menu"
      aria-label={t('sidebar.sessionContextMenu')}
      onKeyDown={(event) => {
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
        const items = Array.from(
          event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
        )
        const index = items.findIndex((item) => item === document.activeElement)
        const next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? items.length - 1
              : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
        event.preventDefault()
        event.stopPropagation()
        items[next]?.focus()
      }}
    >
      {renderMenuItem(
        session.isMemberPinned ? (
          <PushPinSimpleSlashIcon aria-hidden />
        ) : (
          <PushPinSimpleIcon aria-hidden />
        ),
        session.isMemberPinned ? t('sidebar.unpinWorkspace') : t('sidebar.pinWorkspace'),
        () => onPin(session.id, !session.isMemberPinned)
      )}
      {renderMenuItem(<PencilSimpleIcon aria-hidden />, t('sidebar.rename'), onRename)}
      <div className={styles.sessionContextMenuSeparator} role="separator" />
      {renderMenuItem(<IdentificationCardIcon aria-hidden />, t('sidebar.copySessionId'), () =>
        copyText(() => session.id, 'sidebar.copySessionIdSuccess')
      )}
      {renderMenuItem(<LinkIcon aria-hidden />, t('sidebar.copySessionLink'), () =>
        copyText(() => resolveLink(session.id), 'sidebar.copySessionLinkSuccess')
      )}
      <div className={styles.sessionContextMenuSeparator} role="separator" />
      {renderMenuItem(<ArchiveIcon aria-hidden />, t('sidebar.archiveWorkspace'), onArchive)}
      {onDelete &&
        renderMenuItem(<TrashIcon aria-hidden />, t('sidebar.deleteSession'), onDelete, 'danger')}
    </div>
  )
}
