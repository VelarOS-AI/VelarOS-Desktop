import { useCallback, useEffect, useState } from 'react'
import { AppError } from '@velaros-ai/core/error'

import type { FlaggedTaskDetail, FlaggedTaskRecord } from '@velaros/ipc'

import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { rendererIpc } from '@/ipc'

import {
  shouldReplaceFlaggedTaskRecord,
  sortFlaggedTaskRecords,
} from '../models/flaggedTaskPresentation'

export interface FlaggedTasksPageModel {
  records: FlaggedTaskRecord[]
  loading: boolean
  refresh: () => Promise<void>
  accept: (taskId: string) => Promise<boolean>
  dismiss: (taskId: string) => Promise<boolean>
  restore: (taskId: string) => Promise<boolean>
  getDetail: (taskId: string) => Promise<Nullable<FlaggedTaskDetail>>
}

export function useFlaggedTasksPageModel(): FlaggedTasksPageModel {
  const { messageLatest } = useStableGlobalMessageTranslate()
  const [records, setRecords] = useState<FlaggedTaskRecord[]>([])
  const [loading, setLoading] = useState(true)

  const reportError = useCallback(
    (error: unknown): void => {
      messageLatest.current.error({ title: AppError.getMessage(error), showClose: true })
    },
    [messageLatest]
  )

  const upsert = useCallback((record: FlaggedTaskRecord): void => {
    setRecords((current) => {
      const existing = current.find((candidate) => candidate.suggestion.id === record.suggestion.id)
      if (existing && !shouldReplaceFlaggedTaskRecord(existing, record)) return current
      return sortFlaggedTaskRecords([
        ...current.filter((candidate) => candidate.suggestion.id !== record.suggestion.id),
        record,
      ])
    })
  }, [])

  const refresh = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      const result = await rendererIpc.chat.listAllFlaggedTasks()
      if (!result.ok) {
        reportError(result.error)
        return
      }
      setRecords(sortFlaggedTaskRecords(result.data ?? []))
    } catch (error) {
      reportError(error)
    } finally {
      setLoading(false)
    }
  }, [reportError])

  useEffect(() => {
    void refresh()
    return rendererIpc.chat.onFlaggedTaskChanged((event) => upsert(event.record))
  }, [refresh, upsert])

  const accept = useCallback(
    async (taskId: string): Promise<boolean> => {
      try {
        const result = await rendererIpc.chat.acceptFlaggedTask(taskId)
        if (!result.ok) {
          reportError(result.error)
          return false
        }
        upsert(result.data)
        return true
      } catch (error) {
        reportError(error)
        return false
      }
    },
    [reportError, upsert]
  )

  const dismiss = useCallback(
    async (taskId: string): Promise<boolean> => {
      try {
        const result = await rendererIpc.chat.dismissFlaggedTask(taskId)
        if (!result.ok) {
          reportError(result.error)
          return false
        }
        upsert(result.data)
        return true
      } catch (error) {
        reportError(error)
        return false
      }
    },
    [reportError, upsert]
  )

  const restore = useCallback(
    async (taskId: string): Promise<boolean> => {
      try {
        const result = await rendererIpc.chat.restoreFlaggedTask(taskId)
        if (!result.ok) {
          reportError(result.error)
          return false
        }
        upsert(result.data)
        return true
      } catch (error) {
        reportError(error)
        return false
      }
    },
    [reportError, upsert]
  )

  const getDetail = useCallback(
    async (taskId: string): Promise<Nullable<FlaggedTaskDetail>> => {
      try {
        const result = await rendererIpc.chat.getFlaggedTaskDetail(taskId)
        if (!result.ok) {
          reportError(result.error)
          return null
        }
        return result.data
      } catch (error) {
        reportError(error)
        return null
      }
    },
    [reportError]
  )

  return { records, loading, refresh, accept, dismiss, restore, getDetail }
}
