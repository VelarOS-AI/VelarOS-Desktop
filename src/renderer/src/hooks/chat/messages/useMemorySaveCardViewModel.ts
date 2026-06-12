import { useEffect, useState } from 'react'

import { AppError } from '@velaros/core/error'
import { Result } from '@velaros/core/result'

import { useLatest, useLockFn } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { rendererIpc } from '@/ipc'
type MemorySaveCardDeleteStatus = 'idle' | 'deleting' | 'deleted'

interface UseMemorySaveCardViewModelOptions {
  memoryId: string
  memoryTitle: string
}

export interface UseMemorySaveCardViewModelReturn {
  open: boolean
  setOpen: (open: boolean) => void
  isDeleting: boolean
  isDeleted: boolean
  deleteMemory: () => Promise<void>
}

export function useMemorySaveCardViewModel({
  memoryId,
  memoryTitle,
}: UseMemorySaveCardViewModelOptions): UseMemorySaveCardViewModelReturn {
  const [open, setOpen] = useState(false)
  const [deleteStatus, setDeleteStatus] = useState<MemorySaveCardDeleteStatus>('idle')
  const memoryIdRef = useLatest(memoryId)
  const memoryTitleLatest = useLatest(memoryTitle)
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()

  useEffect(() => {
    setDeleteStatus('idle')
    setOpen(false)
  }, [memoryId])

  const isDeleting = deleteStatus === 'deleting'
  const isDeleted = deleteStatus === 'deleted'

  const deleteMemory = useLockFn(async (): Promise<void> => {
    if (deleteStatus !== 'idle') return

    setDeleteStatus('deleting')

    const owningMemoryId = memoryId

    try {
      Result.unwrap(await rendererIpc.settings.deleteMemory(owningMemoryId))

      if (memoryIdRef.current !== owningMemoryId) {
        setDeleteStatus('idle')
        return
      }

      setOpen(false)
      setDeleteStatus('deleted')
      const titleForToast = memoryTitleLatest.current
      messageLatest.current.success({
        title: tLatest.current('chat.memoryCardDeleted'),
        description: tLatest.current('chat.memoryCardDeletedDescription', {
          title: titleForToast,
        }),
        duration: 2400,
      })
    } catch (error) {
      const appError = AppError.from(error)

      if (memoryIdRef.current !== owningMemoryId) {
        setDeleteStatus('idle')
        return
      }

      if (appError.code === 'NOT_FOUND') {
        setOpen(false)
        setDeleteStatus('deleted')
        const titleForToastNotFound = memoryTitleLatest.current
        messageLatest.current.success({
          title: tLatest.current('chat.memoryCardDeleted'),
          description: tLatest.current('chat.memoryCardDeletedDescription', {
            title: titleForToastNotFound,
          }),
          duration: 2400,
        })
        return
      }

      setDeleteStatus('idle')
      messageLatest.current.open({
        title: tLatest.current('chat.memoryCardDeleteFailed'),
        description:
          appError.message.trim() || tLatest.current('chat.memoryCardDeleteFailedFallback'),
        tone: 'error',
        showClose: true,
      })
    }
  })

  return {
    open,
    setOpen,
    isDeleting,
    isDeleted,
    deleteMemory,
  }
}
