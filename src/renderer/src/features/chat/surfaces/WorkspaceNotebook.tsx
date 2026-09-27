import { type ReactElement, useCallback, useEffect, useRef, useState } from 'react'
import { BookOpenTextIcon } from '@phosphor-icons/react'
import type { RuntimeNoteContent, WorkspaceEntry } from '@velaros/ipc'

import { isNotNull } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Popover, PopoverAnchor, PopoverContent } from '@velaros-ai/ui/primitives/overlays/Popover'

import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/features/chat/WorkspaceNotebook.module.css'

/** 工作笔记直接读取当前聊天运行时。 */
export function WorkspaceNotebook({ sessionId }: { sessionId: string }): ReactElement {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [notes, setNotes] = useState<readonly WorkspaceEntry[]>([])
  const [after, setAfter] = useState<string | null>(null)
  const [archived, setArchived] = useState(false)
  const [loading, setLoading] = useState(false)
  const [pending, setPending] = useState<string | null>(null)
  const [detail, setDetail] = useState<RuntimeNoteContent | null>(null)
  const [error, setError] = useState<string | null>(null)
  const scope = useRef(0)
  const generation = useRef(0)
  const selection = useRef(0)

  const load = useCallback(
    async (cursor?: string): Promise<void> => {
      const id = ++generation.current
      ++selection.current
      setDetail(null)
      setLoading(true)
      try {
        const result = await rendererIpc.chat.listWorkingNotes({
          sessionId,
          after: cursor,
          limit: 64,
        })
        if (generation.current !== id) return
        if (!result.ok) throw new AppError('UNAVAILABLE', result.error.message)
        setNotes((current) => (cursor ? [...current, ...result.data.items] : result.data.items))
        setAfter(result.data.nextAfter)
        setError(null)
      } catch (failure) {
        if (generation.current === id) setError(AppError.getMessage(failure))
      } finally {
        if (generation.current === id) setLoading(false)
      }
    },
    [sessionId]
  )

  useEffect(() => {
    ++scope.current
    setNotes([])
    setAfter(null)
    setDetail(null)
    setError(null)
    setPending(null)
    ++generation.current
    ++selection.current
    if (!open) return
    void load()
    const unsubscribe = rendererIpc.chat.onWorkingNotesChanged((event) => {
      if (event.sessionId === sessionId) void load()
    })
    return () => {
      // 这三个 ref 是作废计数不是节点：清理时就是要在最新值上再加一，让还在路上的结果作废
      /* eslint-disable react-hooks/exhaustive-deps -- 同上，读的就是清理那一刻的最新值 */
      ++scope.current
      ++generation.current
      ++selection.current
      /* eslint-enable react-hooks/exhaustive-deps */
      unsubscribe()
    }
  }, [sessionId, open, load])

  const read = async (note: WorkspaceEntry, offset = 0): Promise<void> => {
    const epoch = generation.current
    const id = ++selection.current
    try {
      const result = await rendererIpc.chat.readWorkingNote({
        sessionId,
        key: note.key,
        revision: note.revision,
        offset,
        limit: 4000,
      })
      if (generation.current !== epoch || selection.current !== id) return
      if (!result.ok) throw new AppError('UNAVAILABLE', result.error.message)
      setDetail(result.data)
      setError(null)
    } catch (failure) {
      if (generation.current === epoch && selection.current === id)
        setError(AppError.getMessage(failure))
    }
  }

  const change = async (note: WorkspaceEntry): Promise<void> => {
    const id = scope.current
    setPending(note.key)
    try {
      const result = await rendererIpc.chat.setWorkingNoteResident({
        sessionId,
        key: note.key,
        baseRevision: note.revision,
        resident: !note.resident,
      })
      if (scope.current !== id) return
      if (!result.ok) {
        await load()
        throw new AppError('UNAVAILABLE', result.error.message)
      }
      await load()
    } catch (failure) {
      if (scope.current === id) setError(AppError.getMessage(failure))
    } finally {
      // 变更广播可能先于调用回执刷新当前面板。
      if (scope.current === id) setPending(null)
    }
  }

  const visible = notes.filter((note) => note.resident !== archived)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <button
          type="button"
          role="menuitem"
          className={styles.trigger}
          aria-haspopup="dialog"
          aria-expanded={open}
          data-active={open}
          onClick={() => setOpen(!open)}
        >
          <BookOpenTextIcon size={17} />
          <span>{t('chat.workspaceNotebookTitle')}</span>
        </button>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        side="left"
        sideOffset={8}
        widthStrategy="content"
        className={styles.popover}
      >
        <section className={styles.panel}>
          <header className={styles.header}>
            <div>
              <strong>{t('chat.workspaceNotebookTitle')}</strong>
              <p className={styles.content}>{t('chat.workspaceNotebookDescription')}</p>
            </div>
          </header>
          <div className={styles.list}>
            <div className={styles.confirmationActions}>
              <Button size="sm" aria-pressed={!archived} onClick={() => setArchived(false)}>
                {t('chat.workingNotesActive')}
              </Button>
              <Button size="sm" aria-pressed={archived} onClick={() => setArchived(true)}>
                {t('chat.workingNotesArchived')}
              </Button>
              <Button size="sm" disabled={loading} onClick={() => void load()}>
                {t('chat.workingNotesRefresh')}
              </Button>
            </div>
            {loading && <p role="status">{t('chat.workspaceNotebookLoading')}</p>}
            {!loading && !visible.length && <p>{t('chat.workspaceNotebookEmpty')}</p>}
            {visible.map((note) => (
              <article key={note.key} className={styles.item}>
                <div className={styles.itemHeader}>
                  <button
                    type="button"
                    className={styles.itemTitle}
                    onClick={() => void read(note)}
                  >
                    {note.title}
                  </button>
                  <Button
                    size="sm"
                    disabled={isNotNull(pending) || loading}
                    onClick={() => void change(note)}
                  >
                    {note.resident
                      ? t('chat.workingNotesArchive')
                      : t('chat.workingNotesRestore')}
                  </Button>
                </div>
                {detail?.entry.key === note.key && detail.entry.revision === note.revision && (
                  <div>
                    <p className={styles.content}>{detail.text}</p>
                    <div className={styles.confirmationActions}>
                      {detail.offset > 0 && (
                        <Button
                          size="sm"
                          onClick={() => void read(note, Math.max(0, detail.offset - 4000))}
                        >
                          {t('chat.workingNotesPrevious')}
                        </Button>
                      )}
                      {detail.offset + detail.text.length < detail.totalChars && (
                        <Button
                          size="sm"
                          onClick={() => void read(note, detail.offset + detail.text.length)}
                        >
                          {t('chat.workingNotesNext')}
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </article>
            ))}
            {after && (
              <Button size="sm" disabled={loading} onClick={() => void load(after)}>
                {t('chat.workingNotesMore')}
              </Button>
            )}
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
