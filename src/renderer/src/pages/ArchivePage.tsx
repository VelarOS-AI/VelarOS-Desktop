import { type ReactElement, useState } from 'react'
import { ArchiveIcon } from '@phosphor-icons/react/dist/csr/Archive'
import { ChatCircleTextIcon } from '@phosphor-icons/react/dist/csr/ChatCircleText'
import { FolderSimpleIcon } from '@phosphor-icons/react/dist/csr/FolderSimple'
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@velaros-ai/ui/primitives/overlays/Dialog'
import { Log } from '@velaros-ai/velaros/core'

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
  const renderSession = (session: ChatSessionListItem, archivedFolder = false): ReactElement => (
    <div key={session.id} className={styles.conversationRow}>
      <ChatCircleTextIcon size={18} />
      <div className={styles.conversationMeta}>
        <strong>{session.title || t('sidebar.newChat')}</strong>
      </div>
      <Button
        size="sm"
        variant="ghost"
        disabled={list.pendingOperationIds.has(session.id)}
        onClick={() =>
          void perform(
            () =>
              archivedFolder
                ? list.unarchiveWorkspaceOnlyFromArchivedFolder(session.id)
                : list.unarchiveWorkspace(session.id),
            'restore'
          )
        }
      >
        {t('archive.restore')}
      </Button>
      <IconButton
        size="icon-sm"
        variant="ghost"
        label={t('archive.deletePermanently')}
        disabled={list.pendingOperationIds.has(session.id)}
        onClick={() => setPendingDelete({ kind: 'session', id: session.id, title: session.title })}
      >
        <TrashIcon size={16} />
      </IconButton>
    </div>
  )
  return (
    <section className={styles.root}>
      <div className={styles.content}>
        <header className={styles.header}>
          <h1>{t('archive.title')}</h1>
        </header>
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('archive.searchPlaceholder')}
          aria-label={t('archive.searchPlaceholder')}
        />
        {!folders.length && !sessions.length ? (
          <div className={styles.emptyState}>
            <ArchiveIcon size={30} />
            <h2>{t(needle ? 'archive.noResultsTitle' : 'archive.emptyTitle')}</h2>
          </div>
        ) : (
          <div className={styles.sections}>
            {!!folders.length && (
              <section className={styles.section}>
                <div className={styles.sectionHeader}>
                  <h2>{t('archive.sectionFolders')}</h2>
                </div>
                <div className={styles.sessionCard}>
                  {folders.map((folder) => (
                    <div key={folder.folderId} className={styles.folderDrawer}>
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
                          <FolderSimpleIcon size={20} />
                          <strong>{folder.title}</strong>
                        </button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={list.pendingOperationIds.has(folder.folderId)}
                          onClick={() =>
                            void perform(() => list.unarchiveSession(folder.folderId), 'restore')
                          }
                        >
                          {t('archive.restore')}
                        </Button>
                        <IconButton
                          size="icon-sm"
                          variant="ghost"
                          label={t('archive.deletePermanently')}
                          disabled={list.pendingOperationIds.has(folder.folderId)}
                          onClick={() =>
                            setPendingDelete({
                              kind: 'folder',
                              id: folder.folderId,
                              title: folder.title,
                            })
                          }
                        >
                          <TrashIcon size={16} />
                        </IconButton>
                      </div>
                      {expanded.has(folder.folderId) && (
                        <div>{folder.members.map((session) => renderSession(session, true))}</div>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}
            {!!sessions.length && (
              <section className={styles.section}>
                <div className={styles.sectionHeader}>
                  <h2>{t('archive.sectionSessions')}</h2>
                </div>
                <div className={styles.sessionCard}>
                  {sessions.map((session) => renderSession(session))}
                </div>
              </section>
            )}
          </div>
        )}
        <Dialog
          open={!!pendingDelete}
          onOpenChange={(open) => {
            if (!open) setPendingDelete(null)
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {t('archive.deleteDialogTitle', { title: pendingDelete?.title ?? '' })}
              </DialogTitle>
              <DialogDescription>{t('archive.deleteDialogDescription')}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setPendingDelete(null)}>
                {t('common.cancel')}
              </Button>
              <Button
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
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </section>
  )
}
