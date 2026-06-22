import { useEffect, useRef, useState } from 'react'

import { AppError } from '@velaros/core/error'
import { Result } from '@velaros/core/result'
import type { SessionLineageContext } from '@velaros/core/types'

import { useLockFn } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { rendererIpc } from '@/ipc'

import { memoryBackgroundJobFinishedRegistry } from './memoryBackgroundJobFinishedRegistry'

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
  sessionLineage?: LooseOptional<SessionLineageContext>
  workspaceContextId?: LooseOptional<string>
}

export interface UseChatMessageMemoryActionViewModelReturn {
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
  sessionLineage,
  workspaceContextId,
}: UseChatMessageMemoryActionViewModelOptions): UseChatMessageMemoryActionViewModelReturn {
  const { t, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const [status, setStatus] = useState<ChatMessageMemoryActionStatus>('idle')
  const [savedMemory, setSavedMemory] = useState<Nullable<ChatMessageMemoryRecordSummary>>(null)
  const memoryActionVersionRef = useRef(0)
  const unsubscribePendingJobRef = useRef<Nullable<() => void>>(null)
  const isVisible = !!question.trim() && !!answer.trim()

  const clearPendingJobSubscription = (): void => {
    unsubscribePendingJobRef.current?.()
    unsubscribePendingJobRef.current = null
  }

  const subscribePendingJob = (jobId: string): void => {
    clearPendingJobSubscription()
    unsubscribePendingJobRef.current = memoryBackgroundJobFinishedRegistry.subscribe(
      jobId,
      (event) => {
        clearPendingJobSubscription()

        if (event.ok && event.memory) {
          setStatus('saved')
          setSavedMemory({
            id: event.memory.id,
            title: event.memory.title,
          })
          messageLatest.current.success({
            title: tLatest.current('chat.qaMemorySaved'),
            description: tLatest.current('chat.qaMemorySavedDescription', {
              title: event.memory.title,
            }),
            duration: 3200,
          })
          return
        }

        setStatus('idle')
        setSavedMemory(null)
        const appError = AppError.from(
          event.error ?? {
            code: 'UNKNOWN',
            message: tLatest.current('chat.qaMemorySaveErrorFallback'),
          }
        )
        messageLatest.current.open({
          title: tLatest.current('chat.qaMemorySaveErrorTitle'),
          description: appError.message.trim() || tLatest.current('chat.qaMemorySaveErrorFallback'),
          tone:
            appError.code === 'VALIDATION' || appError.code === 'NOT_FOUND' ? 'warning' : 'error',
          showClose: true,
        })
      }
    )
  }

  useEffect(() => {
    memoryActionVersionRef.current += 1
    clearPendingJobSubscription()
    setStatus('idle')
    setSavedMemory(null)
  }, [assistantMessageId, questionMessageId, sessionId, workspaceContextId])

  useEffect(() => () => {
    clearPendingJobSubscription()
  }, [])

  const toggleMemory = useLockFn(async (): Promise<void> => {
    if (!isVisible) return

    const actionVersion = memoryActionVersionRef.current
    const isCurrentAction = (): boolean => actionVersion === memoryActionVersionRef.current

    if (status === 'saved' && savedMemory) {
      const savedTitleSnapshot = savedMemory.title
      setStatus('deleting')

      try {
        Result.unwrap(await rendererIpc.settings.deleteMemory(savedMemory.id))

        if (!isCurrentAction()) return

        setStatus('idle')
        setSavedMemory(null)
        messageLatest.current.success({
          title: tLatest.current('chat.qaMemoryRemoved'),
          description: tLatest.current('chat.qaMemoryRemovedDescription', {
            title: savedTitleSnapshot,
          }),
          duration: 2400,
        })
      } catch (error) {
        const appError = AppError.from(error)

        if (!isCurrentAction()) return

        if (appError.code === 'NOT_FOUND') {
          setStatus('idle')
          setSavedMemory(null)
          messageLatest.current.success({
            title: tLatest.current('chat.qaMemoryRemoved'),
            description: tLatest.current('chat.qaMemoryRemovedDescription', {
              title: savedTitleSnapshot,
            }),
            duration: 2400,
          })
          return
        }

        setStatus('saved')
        messageLatest.current.open({
          title: tLatest.current('chat.qaMemoryUndoErrorTitle'),
          description: appError.message.trim() || tLatest.current('chat.qaMemoryUndoErrorFallback'),
          tone: 'error',
          showClose: true,
        })
      }
      return
    }

    if (status !== 'idle') return

    setStatus('saving')

    try {
      const result = Result.unwrap(
        await rendererIpc.chat.createMemoryFromChatQaBackground({
          sessionId,
          workspaceContextId: workspaceContextId?.trim() || undefined,
          userMessageId: questionMessageId,
          assistantMessageId,
          question,
          answer,
          trigger: 'manual',
          sessionLineage: toOptional(sessionLineage),
        })
      )

      if (!isCurrentAction()) return

      subscribePendingJob(result.jobId)
      messageLatest.current.success({
        title: tLatest.current('chat.qaMemoryQueued'),
        description: tLatest.current('chat.qaMemoryQueuedDescription'),
        duration: 2200,
      })
    } catch (error) {
      if (!isCurrentAction()) return

      setStatus('idle')
      setSavedMemory(null)
      const appError = AppError.from(error)
      const description =
        appError.message.trim() || tLatest.current('chat.qaMemorySaveErrorFallback')

      messageLatest.current.open({
        title: tLatest.current('chat.qaMemorySaveErrorTitle'),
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
