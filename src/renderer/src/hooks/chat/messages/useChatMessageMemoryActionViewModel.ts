import { useEffect, useRef, useState } from 'react'
import useLockFn from 'ahooks/lib/useLockFn'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'

export type ChatMessageMemoryActionStatus = 'idle' | 'saving' | 'saved' | 'deleting'

interface ChatMessageMemoryRecordSummary {
  id: string
  title: string
}

interface UseChatMessageMemoryActionViewModelOptions {
  answer: string
  assistantMessageId: string
  question: string
  questionMessageId: string
  sessionId: string
}

interface UseChatMessageMemoryActionViewModelReturn {
  isPending: boolean
  isVisible: boolean
  label: string
  status: ChatMessageMemoryActionStatus
  toggleMemory: () => Promise<void>
}

export function useChatMessageMemoryActionViewModel({
  answer,
  assistantMessageId,
  question,
  questionMessageId,
  sessionId,
}: UseChatMessageMemoryActionViewModelOptions): UseChatMessageMemoryActionViewModelReturn {
  const { t } = useI18n()
  const message = useGlobalMessage()
  const [status, setStatus] = useState<ChatMessageMemoryActionStatus>('idle')
  const [savedMemory, setSavedMemory] = useState<ChatMessageMemoryRecordSummary | null>(null)
  const memoryActionVersionRef = useRef(0)
  const pendingJobIdRef = useRef<string | null>(null)
  const isVisible = !!question.trim() && !!answer.trim()

  useEffect(() => {
    memoryActionVersionRef.current += 1
    pendingJobIdRef.current = null
    setStatus('idle')
    setSavedMemory(null)
  }, [assistantMessageId, questionMessageId])

  useEffect(() => {
    if (!window.api?.onMemoryBackgroundJobFinished) {
      return
    }

    return window.api.onMemoryBackgroundJobFinished((event) => {
      if (event.jobId !== pendingJobIdRef.current) {
        return
      }

      pendingJobIdRef.current = null
      if (event.ok && event.memory) {
        setStatus('saved')
        setSavedMemory({
          id: event.memory.id,
          title: event.memory.title,
        })
        message.success({
          title: t('chat.qaMemorySaved'),
          description: t('chat.qaMemorySavedDescription', {
            title: event.memory.title,
          }),
          duration: 3200,
        })
        return
      }

      setStatus('idle')
      setSavedMemory(null)
      const appError = AppError.from(event.error ?? {
        code: 'UNKNOWN',
        message: t('chat.qaMemorySaveErrorFallback'),
      })
      message.open({
        title: t('chat.qaMemorySaveErrorTitle'),
        description: appError.message.trim() || t('chat.qaMemorySaveErrorFallback'),
        tone: appError.code === 'VALIDATION' || appError.code === 'NOT_FOUND' ? 'warning' : 'error',
        showClose: true,
      })
    })
  }, [message, t])

  const toggleMemory = useLockFn(async (): Promise<void> => {
    if (!isVisible) {
      return
    }

    const actionVersion = memoryActionVersionRef.current
    const isCurrentAction = (): boolean => actionVersion === memoryActionVersionRef.current

    if (status === 'saved' && savedMemory) {
      setStatus('deleting')

      try {
        Result.unwrap(await window.api.deleteMemory(savedMemory.id))

        if (!isCurrentAction()) {
          return
        }

        setStatus('idle')
        setSavedMemory(null)
        message.success({
          title: t('chat.qaMemoryRemoved'),
          description: t('chat.qaMemoryRemovedDescription', {
            title: savedMemory.title,
          }),
          duration: 2400,
        })
      } catch (error) {
        const appError = AppError.from(error)

        if (!isCurrentAction()) {
          return
        }

        if (appError.code === 'NOT_FOUND') {
          setStatus('idle')
          setSavedMemory(null)
          message.success({
            title: t('chat.qaMemoryRemoved'),
            description: t('chat.qaMemoryRemovedDescription', {
              title: savedMemory.title,
            }),
            duration: 2400,
          })
          return
        }

        setStatus('saved')
        message.open({
          title: t('chat.qaMemoryUndoErrorTitle'),
          description: appError.message.trim() || t('chat.qaMemoryUndoErrorFallback'),
          tone: 'error',
          showClose: true,
        })
      }
      return
    }

    if (status !== 'idle') {
      return
    }

    setStatus('saving')

    try {
      const result = Result.unwrap(
        await window.api.createMemoryFromChatQaBackground({
          sessionId,
          userMessageId: questionMessageId,
          assistantMessageId,
          question,
          answer,
          trigger: 'manual',
        })
      )

      if (!isCurrentAction()) {
        return
      }

      pendingJobIdRef.current = result.jobId
      message.success({
        title: t('chat.qaMemoryQueued'),
        description: t('chat.qaMemoryQueuedDescription'),
        duration: 2200,
      })
    } catch (error) {
      if (!isCurrentAction()) {
        return
      }

      setStatus('idle')
      setSavedMemory(null)
      const appError = AppError.from(error)
      const description = appError.message.trim() || t('chat.qaMemorySaveErrorFallback')

      message.open({
        title: t('chat.qaMemorySaveErrorTitle'),
        description,
        tone: appError.code === 'VALIDATION' || appError.code === 'NOT_FOUND' ? 'warning' : 'error',
        showClose: true,
      })
    }
  })

  const label =
    status === 'saving'
      ? t('chat.qaMemorySaving')
      : status === 'deleting'
        ? t('chat.qaMemoryUndoing')
        : status === 'saved'
          ? t('chat.qaMemoryUndo')
          : t('chat.saveQaMemory')

  return {
    isPending: status === 'saving' || status === 'deleting',
    isVisible,
    label,
    status,
    toggleMemory,
  }
}
