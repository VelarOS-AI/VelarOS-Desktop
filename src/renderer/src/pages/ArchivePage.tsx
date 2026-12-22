import { type ReactElement, useState } from 'react'
import { ArchiveIcon } from '@phosphor-icons/react/dist/csr/Archive'
import { CaretRightIcon } from '@phosphor-icons/react/dist/csr/CaretRight'
import { ChatCircleTextIcon } from '@phosphor-icons/react/dist/csr/ChatCircleText'
import { FolderSimpleIcon } from '@phosphor-icons/react/dist/csr/FolderSimple'
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass'
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Empty } from '@velaros-ai/ui/primitives/display/Empty'
import { SearchField } from '@velaros-ai/ui/primitives/forms/SearchField'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import { Log } from '@velaros-ai/velaros/core'

import { PageTabsHeader } from '@/components/shell/PageTabsHeader'
import { useChatSessionList } from '@/hooks/chat/runtime/hooks/useChat'
import type { ChatSessionListItem } from '@/hooks/chat/runtime/hooks/useChat/chatContext'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'

import styles from '@/styles/pages/ArchivePage.module.css'

type PendingDelete = { kind: 'folder' | 'session'; id: string; title: string }

export default function ArchivePage(): ReactElement {
  const list = useChatSessionList()
  const { locale, t, messageLatest } = useStableGlobalMessageTranslate()
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const [pendingDelete, setPendingDelete] = useState<Nullable<PendingDelete>>(null)
  const hasArchived = list.archivedFolderGroups.length > 0 || list.archivedSessions.length > 0
  const needle = query.trim().toLocaleLowerCase(locale)
  const matches = (title: string): boolean => title.toLocaleLowerCase(locale).includes(needle)
  const folders = list.archivedFolderGroups.filter(
    (folder) => matches(folder.title) || folder.members.some((member) => matches(member.title))
  )
  const sessions = list.archivedSessions.filter((session) => matches(session.title))
  const perform = async (
    operation: () => Promise<void>,
    action: 'delete' | 'restore'
  ): Promise<boolean> => {
    try {
      await operation()
      return true
    } catch (error) {
      Log.tag('Archive').caught('操作归档失败', error)
      messageLatest.current.error({
        title: t(action === 'delete' ? 'archive.deleteErrorTitle' : 'archive.restoreErrorTitle'),
        description: translateAppErrorMessage(locale, error),
      })
      return false
    }
  }
  const renderActions = (target: PendingDelete, restore: () => Promise<void>): ReactElement => {
    const disabled = list.pendingOperationIds.has(target.id)
    return (
      <div className={styles.rowActions}>
        <Button
          size="sm"
          variant="ghost"
          disabled={disabled}
          onClick={() => void perform(restore, 'restore')}
        >
          {t('archive.restore')}
        </Button>
        <IconButton
          size="icon-sm"
          variant="ghost"
          className={styles.deleteButton}
          label={t('archive.deletePermanently')}
          disabled={disabled}
          onClick={() => setPendingDelete(target)}
        >
          <TrashIcon size={16} />
        </IconButton>
      </div>
    )
  }
  const renderSession = (session: ChatSessionListItem, archivedFolder = false): ReactElement => {
    const title = session.title || t('sidebar.newChat')
    return (
      <div key={session.id} className={styles.conversationRow}>
        <span className={styles.rowIcon}>
          <ChatCircleTextIcon size={17} aria-hidden="true" />
        </span>
        <div className={styles.conversationMeta}>
          <strong>{title}</strong>
        </div>
        {renderActions({ kind: 'session', id: session.id, title }, () =>
          archivedFolder
            ? list.unarchiveWorkspaceOnlyFromArchivedFolder(session.id)
            : list.unarchiveWorkspace(session.id)
        )}
      </div>
    )
  }
  return (
    <main className={styles.root} aria-labelledby="archive-title">
      <div className={styles.content}>
        <PageTabsHeader
          className={styles.header}
          titleId="archive-title"
          title={t('archive.title')}
          description={t('archive.description')}
          action={
            <div className={styles.search}>
              <SearchField
                value={query}
                disabled={!hasArchived}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t('archive.searchPlaceholder')}
                aria-label={t('archive.searchPlaceholder')}
              />
            </div>
          }
        />
        {!folders.length && !sessions.length ? (
          <Empty
            className={styles.emptyState}
            imageSize="sm"
            image={
              hasArchived ? (
                <MagnifyingGlassIcon size={26} aria-hidden="true" />
              ) : (
                <ArchiveIcon size={29} weight="duotone" aria-hidden="true" />
              )
            }
            title={<h2>{t(hasArchived ? 'archive.noResultsTitle' : 'archive.emptyTitle')}</h2>}
            role="status"
          />
        ) : (
          <div className={styles.sections}>
            {!!folders.length && (
              <section className={styles.section}>
                <h2 className={styles.sectionTitle}>{t('archive.sectionFolders')}</h2>
                <div className={styles.sessionCard}>
                  {folders.map((folder) => (
                    <div
                      key={folder.folderId}
                      className={styles.folderDrawer}
                      data-expanded={expanded.has(folder.folderId) || undefined}
                    >
                      <div className={styles.folderDrawerHeader}>
                        <button
                          type="button"
                          className={styles.folderToggle}
                          aria-expanded={expanded.has(folder.folderId)}
                          onClick={() =>
                            setExpanded((current) => {
                              const next = new Set(current)
                              if (next.has(folder.folderId)) next.delete(folder.folderId)
                              else next.add(folder.folderId)
                              return next
                            })
                          }
                        >
                          <span className={styles.rowIcon}>
                            <FolderSimpleIcon size={18} weight="duotone" aria-hidden="true" />
                          </span>
                          <strong>{folder.title}</strong>
                          <CaretRightIcon
                            size={13}
                            className={styles.folderCaret}
                            aria-hidden="true"
                          />
                        </button>
                        {renderActions(
                          { kind: 'folder', id: folder.folderId, title: folder.title },
                          () => list.unarchiveSession(folder.folderId)
                        )}
                      </div>
                      {expanded.has(folder.folderId) && !!folder.members.length && (
                        <div className={styles.folderMembers}>
                          {folder.members.map((session) => renderSession(session, true))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}
            {!!sessions.length && (
              <section className={styles.section}>
                <h2 className={styles.sectionTitle}>{t('archive.sectionSessions')}</h2>
                <div className={styles.sessionCard}>
                  {sessions.map((session) => renderSession(session))}
                </div>
              </section>
            )}
          </div>
        )}
        <SettingsPanelDialog
          open={!!pendingDelete}
          children={null}
          size="md"
          chroming="soft"
          title={t('archive.deleteDialogTitle', { title: pendingDelete?.title ?? '' })}
          description={t('archive.deleteDialogDescription')}
          onOpenChange={(open) => {
            if (!open) setPendingDelete(null)
          }}
          footer={
            <>
              <Button variant="outline" onClick={() => setPendingDelete(null)}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="destructive"
                disabled={!!pendingDelete && list.pendingOperationIds.has(pendingDelete.id)}
                onClick={() => {
                  if (!pendingDelete) return
                  const target = pendingDelete
                  void perform(
                    () =>
                      target.kind === 'folder'
                        ? list.deleteSession(target.id)
                        : list.deleteWorkspace(target.id),
                    'delete'
                  ).then((deleted) => {
                    if (deleted)
                      setPendingDelete((current) => (current === target ? null : current))
                  })
                }}
              >
                {t('archive.deleteConfirmAction')}
              </Button>
            </>
          }
        />
      </div>
    </main>
  )
}
