import { useEffect, useState } from 'react'
import type { RuntimeNoteContent } from '@velaros/ipc'

import { AppError } from '@velaros-ai/velaros/core/error'

import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'
import { readWorkspaceNotebook } from '@/utils/chat/workspaceNotebook'

/** 打开时读当前笔记，运行时广播后自动刷新；切换会话使旧请求失效。 */
export function useWorkspaceNotebook(
  sessionId: string,
  open: boolean
): {
  notes: readonly RuntimeNoteContent[]
  loading: boolean
  error: Nullable<string>
} {
  const { locale } = useI18n()
  const [notes, setNotes] = useState<readonly RuntimeNoteContent[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<Nullable<AppError>>(null)
  useEffect(() => {
    setNotes([])
    setError(null)
    setLoading(open)
    if (!open) return
    const scope = new AbortController()
    let current: readonly RuntimeNoteContent[] = []
    let reading = false
    let dirty = false
    const load = async (): Promise<void> => {
      dirty = true
      if (reading) return
      reading = true
      setLoading(true)
      try {
        do {
          dirty = false
          current = await readWorkspaceNotebook(rendererIpc.chat, sessionId, current, scope.signal)
          scope.signal.throwIfAborted()
          setNotes(current)
          setError(null)
        } while (dirty && !scope.signal.aborted)
      } catch (failure) {
        if (!scope.signal.aborted) setError(AppError.from(failure))
      } finally {
        reading = false
        if (!scope.signal.aborted) {
          setLoading(false)
          if (dirty) void load()
        }
      }
    }
    const unsubscribe = rendererIpc.chat.onWorkingNotesChanged((event) => {
      if (event.sessionId === sessionId) void load()
    })
    void load()
    return () => {
      scope.abort()
      unsubscribe()
    }
  }, [sessionId, open])
  return { notes, loading, error: error ? translateAppErrorMessage(locale, error) : null }
}
