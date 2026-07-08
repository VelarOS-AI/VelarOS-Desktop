import { useEffect, useRef, useState } from 'react'

import { AppError } from '@velaros/core/error'
import { Result } from '@velaros/core/result'
import type { SessionLineageContext } from '@velaros/core/types'

import { useLockFn } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { rendererIpc } from '@/ipc'

import {
  type ChatMessageMemoryActionStatus,
  type ChatMessageMemoryRecordSummary,
  resolveChatMessageMemoryActionSnapshot,
} from './chatMessageMemoryAction.pure'
import { memoryBackgroundJobFinishedRegistry } from './memoryBackgroundJobFinishedRegistry'

interface UseChatMessageMemoryActionViewModelOptions {
  answer: string
  assistantMessageId: string
  existingSavedMemory?: LooseOptional<ChatMessageMemoryRecordSummary>
  question: string
  questionMessageId: string
  sessionId: string
  sessionLineage?: LooseOptional<SessionLineageContext>
}

export interface UseChatMessageMemoryActionViewModelReturn {
  isDisabled: boolean
  isPending: boolean
  isVisible: boolean
  label: string
  status: ChatMessageMemoryActionStatus
  toggleMemory: () => Promise<void>
}

export function useChatMessageMemoryActionViewModel({
  answer,
  assistantMessageId,
  existingSavedMemory = null,
  question,
  questionMessageId,
  sessionId,
  sessionLineage,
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
        messageLatest.current.open({
          title: tLatest.current('chat.qaMemorySaveErrorTitle'),
          description:
            event.error?.message?.trim() || tLatest.current('chat.qaMemorySaveErrorFallback'),
          tone:
            event.error?.code === 'VALIDATION' || event.error?.code === 'NOT_FOUND'
              ? 'warning'
              : 'error',
          showClose: true,
        })
      }
    )
  }

  useEffect(() => {
    memoryActionVersionRef.current += 1
    clearPendingJobSubscription()
    const snapshot = resolveChatMessageMemoryActionSnapshot({
      existingSavedMemory,
      localSavedMemory: null,
      localStatus: 'idle',
    })
    setStatus(snapshot.status)
    setSavedMemory(snapshot.savedMemory)
  }, [
    assistantMessageId,
    existingSavedMemory?.id,
    existingSavedMemory?.title,
    questionMessageId,
    sessionId,
  ])

  useEffect(
    () => () => {
      clearPendingJobSubscription()
    },
    []
  )

  const toggleMemory = useLockFn(async (): Promise<void> => {
    if (!isVisible) return

    const snapshot = resolveChatMessageMemoryActionSnapshot({
      existingSavedMemory,
      localSavedMemory: savedMemory,
      localStatus: status,
    })
    if (!snapshot.canActivate) return

    const actionVersion = memoryActionVersionRef.current
    const isCurrentAction = (): boolean => actionVersion === memoryActionVersionRef.current

    setStatus('saving')

    try {
      const result = Result.unwrap(
        await rendererIpc.chat.createMemoryFromChatQaBackground({
          sessionId,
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

  const snapshot = resolveChatMessageMemoryActionSnapshot({
    existingSavedMemory,
    localSavedMemory: savedMemory,
    localStatus: status,
  })
  const label =
    snapshot.status === 'saving'
      ? t('chat.qaMemorySaving')
      : snapshot.status === 'deleting'
        ? t('chat.qaMemoryUndoing')
        : snapshot.status === 'saved'
          ? t('chat.qaMemorySaved')
          : t('chat.saveQaMemory')

  return {
    isDisabled: !snapshot.canActivate,
    isPending: snapshot.isPending,
    isVisible,
    label,
    status: snapshot.status,
    toggleMemory,
  }
}
