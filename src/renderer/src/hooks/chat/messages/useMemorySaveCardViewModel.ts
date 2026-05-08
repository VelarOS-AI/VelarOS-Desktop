import { useState } from 'react'
import useLockFn from 'ahooks/lib/useLockFn'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'

type MemorySaveCardDeleteStatus = 'idle' | 'deleting' | 'deleted'

interface UseMemorySaveCardViewModelOptions {
  memoryId: string
  memoryTitle: string
}

interface UseMemorySaveCardViewModelReturn {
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
  const { t } = useI18n()
  const message = useGlobalMessage()
  const [open, setOpen] = useState(false)
  const [deleteStatus, setDeleteStatus] = useState<MemorySaveCardDeleteStatus>('idle')
  const isDeleting = deleteStatus === 'deleting'
  const isDeleted = deleteStatus === 'deleted'

  const deleteMemory = useLockFn(async (): Promise<void> => {
    if (deleteStatus !== 'idle') {
      return
    }

    setDeleteStatus('deleting')

    try {
      Result.unwrap(await window.api.deleteMemory(memoryId))
      setOpen(false)
      setDeleteStatus('deleted')
      message.success({
        title: t('chat.memoryCardDeleted'),
        description: t('chat.memoryCardDeletedDescription', { title: memoryTitle }),
        duration: 2400,
      })
    } catch (error) {
      const appError = AppError.from(error)

      if (appError.code === 'NOT_FOUND') {
        setOpen(false)
        setDeleteStatus('deleted')
        message.success({
          title: t('chat.memoryCardDeleted'),
          description: t('chat.memoryCardDeletedDescription', { title: memoryTitle }),
          duration: 2400,
        })
        return
      }

      setDeleteStatus('idle')
      message.open({
        title: t('chat.memoryCardDeleteFailed'),
        description: appError.message.trim() || t('chat.memoryCardDeleteFailedFallback'),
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
