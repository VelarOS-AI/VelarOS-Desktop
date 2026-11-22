import { type ReactElement, useState } from 'react'
import { BookOpenTextIcon } from '@phosphor-icons/react/dist/csr/BookOpenText'

import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Popover, PopoverAnchor, PopoverContent } from '@velaros-ai/ui/primitives/overlays/Popover'
import { isEmpty } from '@velaros-ai/velaros/core'

import { useWorkspaceNotebook } from '@/features/chat/hooks/useWorkspaceNotebook'
import { useI18n } from '@/i18n/core/I18nContext'

import styles from '@/styles/features/chat/WorkspaceNotebook.module.css'

/** 当前任务工作笔记的只读视图。 */
export function WorkspaceNotebook({ sessionId }: { sessionId: string }): ReactElement {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const { notes, loading, error } = useWorkspaceNotebook(sessionId, open)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <IconButton
          size="icon-sm"
          variant="ghost"
          label={t('chat.workspaceNotebookTitle')}
          title={t('chat.workspaceNotebookTitle')}
          aria-haspopup="dialog"
          aria-expanded={open}
          data-active={open}
          onClick={() => setOpen(!open)}
        >
          <BookOpenTextIcon size={18} />
        </IconButton>
      </PopoverAnchor>
      <PopoverContent
        align="end"
        side="bottom"
        sideOffset={8}
        widthStrategy="content"
        className={styles.popover}
      >
        <section className={styles.panel} aria-label={t('chat.workspaceNotebookTitle')}>
          <header className={styles.header}>
            <div className={styles.heading}>
              <BookOpenTextIcon size={18} />
              <strong>{t('chat.workspaceNotebookTitle')}</strong>
              {!isEmpty(notes) && <span className={styles.count}>{notes.length}</span>}
            </div>
            <p className={styles.description}>{t('chat.workspaceNotebookDescription')}</p>
          </header>
          <div className={styles.list} aria-busy={loading}>
            {loading && (
              <p className={styles.state} role="status">
                {t('chat.workspaceNotebookLoading')}
              </p>
            )}
            {!loading && !error && isEmpty(notes) && (
              <div className={styles.empty}>
                <BookOpenTextIcon size={28} weight="light" />
                <p>{t('chat.workspaceNotebookEmpty')}</p>
              </div>
            )}
            {notes.map(({ entry, text }) => (
              <article key={entry.key} className={styles.item}>
                <div className={styles.itemHeader}>
                  <h3 className={styles.itemTitle}>{entry.title}</h3>
                  <span className={styles.badge} data-resident={entry.resident}>
                    {entry.resident ? t('chat.workingNotesActive') : t('chat.workingNotesArchived')}
                  </span>
                </div>
                <p className={styles.content}>{text}</p>
              </article>
            ))}
          </div>
          {error && (
            <p role="alert" className={styles.error}>
              {error}
            </p>
          )}
        </section>
      </PopoverContent>
    </Popover>
  )
}
