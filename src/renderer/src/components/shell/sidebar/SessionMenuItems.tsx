import type { ReactElement, ReactNode } from 'react'
import { ArchiveIcon } from '@phosphor-icons/react/dist/csr/Archive'
import { IdentificationCardIcon } from '@phosphor-icons/react/dist/csr/IdentificationCard'
import { LinkIcon } from '@phosphor-icons/react/dist/csr/Link'
import { PencilSimpleIcon } from '@phosphor-icons/react/dist/csr/PencilSimple'
import { PushPinSimpleIcon } from '@phosphor-icons/react/dist/csr/PushPinSimple'
import { PushPinSimpleSlashIcon } from '@phosphor-icons/react/dist/csr/PushPinSimpleSlash'
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash'
import { AppError } from '@velaros-ai/velaros/core/error'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'

import { SidebarMenu, SidebarMenuItem } from './SidebarMenu'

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
  session: { id: string; isMemberPinned: boolean; isEmpty?: boolean; corrupted?: true }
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
    <SidebarMenuItem
      icon={icon}
      label={label}
      tone={tone}
      onSelect={() => {
        onClose()
        void onSelect()
      }}
    />
  )

  return (
    <SidebarMenu label={t('sidebar.sessionContextMenu')}>
      {!session.corrupted && (
        <>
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
        </>
      )}
      {renderMenuItem(<IdentificationCardIcon aria-hidden />, t('sidebar.copySessionId'), () =>
        copyText(() => session.id, 'sidebar.copySessionIdSuccess')
      )}
      {(!session.corrupted || !session.isEmpty) &&
        renderMenuItem(<LinkIcon aria-hidden />, t('sidebar.copySessionLink'), () =>
          copyText(() => resolveLink(session.id), 'sidebar.copySessionLinkSuccess')
        )}
      <div className={styles.sessionContextMenuSeparator} role="separator" />
      {!session.corrupted &&
        renderMenuItem(<ArchiveIcon aria-hidden />, t('sidebar.archiveWorkspace'), onArchive)}
      {onDelete &&
        renderMenuItem(<TrashIcon aria-hidden />, t('sidebar.deleteSession'), onDelete, 'danger')}
    </SidebarMenu>
  )
}
