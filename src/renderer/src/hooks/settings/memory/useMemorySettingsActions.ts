import { useCallback, useState, type Dispatch, type SetStateAction } from 'react'
import type { MemoryRecord, MemoryUpsertInput } from '@shared/types'
import type { MessageKey } from '@/i18n'
import type {
  MemoryDraft,
  MemoryFeedback,
} from '@/components/business/memory'
import {
  DefaultMemoryFeedback,
  createDraft,
  parseMetadata,
  parseTags,
} from '@/components/business/memory'

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

interface UseMemorySettingsActionsOptions {
  selectedId: string | null
  loadData: (preferredSelectedId?: string | null) => Promise<void>
  setFeedback: Dispatch<SetStateAction<MemoryFeedback>>
  t: Translate
}

interface UseMemorySettingsActionsReturn {
  submitting: boolean
  editOpen: boolean
  deleteTarget: MemoryRecord | null
  draft: MemoryDraft
  setEditOpen: (open: boolean) => void
  setDeleteTarget: (memory: MemoryRecord | null) => void
  updateDraft: (patch: Partial<MemoryDraft>) => void
  openCreateDialog: () => void
  openEditDialog: (memory: MemoryRecord) => void
  saveDraft: () => Promise<void>
  setArchived: (memory: MemoryRecord, archived: boolean) => Promise<void>
  deleteMemory: () => Promise<void>
  reindexSingleMemory: (memory: MemoryRecord) => Promise<void>
  reindexBatch: () => Promise<void>
  batchArchive: (ids: string[]) => Promise<void>
  batchRestore: (ids: string[]) => Promise<void>
  batchReindex: (ids: string[]) => Promise<void>
  batchDeleteMemories: (ids: string[]) => Promise<void>
}

export function useMemorySettingsActions({
  selectedId,
  loadData,
  setFeedback,
  t,
}: UseMemorySettingsActionsOptions): UseMemorySettingsActionsReturn {
  const [submitting, setSubmitting] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<MemoryRecord | null>(null)
  const [draft, setDraft] = useState<MemoryDraft>(() => createDraft())

  const runSubmittingTask = useCallback(async (
    task: () => Promise<void>,
  ): Promise<void> => {
    setSubmitting(true)

    try {
      await task()
    } finally {
      setSubmitting(false)
    }
  }, [])

  const updateDraft = useCallback((patch: Partial<MemoryDraft>): void => {
    setDraft((current) => ({ ...current, ...patch }))
  }, [])

  const saveDraft = useCallback(async (): Promise<void> => {
    const metadata = parseMetadata(draft.metadataText)
    if (!metadata) {
      setFeedback({
        tone: 'error',
        message: t('memory.invalidMetadata'),
      })
      return
    }

    const payload: MemoryUpsertInput = {
      id: draft.id,
      kind: draft.kind,
      title: draft.title.trim(),
      summary: draft.summary.trim() || undefined,
      content: draft.content.trim(),
      source: draft.source.trim() || undefined,
      tags: parseTags(draft.tagsText),
      metadata,
    }

    await runSubmittingTask(async () => {
      const result = await window.api.upsertMemory(payload)

      if (!result.ok) {
        setFeedback({
          tone: 'error',
          message: result.error.message,
        })
        return
      }

      setEditOpen(false)
      const successKey: MessageKey = draft.id
        ? 'memory.saveEditSuccess'
        : 'memory.saveCreateSuccess'
      setFeedback({
        tone: 'success',
        message: t(successKey),
      })
      await loadData(result.data.id)
    })
  }, [draft, loadData, runSubmittingTask, setFeedback, t])

  const setArchived = useCallback(async (
    memory: MemoryRecord,
    archived: boolean,
  ): Promise<void> => {
    await runSubmittingTask(async () => {
      const result = await window.api.setMemoryArchived(memory.id, archived)

      if (!result.ok) {
        setFeedback({
          tone: 'error',
          message: result.error.message,
        })
        return
      }

      setFeedback({
        tone: 'success',
        message: t(archived ? 'memory.archiveSuccess' : 'memory.restoreSuccess'),
      })
      await loadData(memory.id)
    })
  }, [loadData, runSubmittingTask, setFeedback, t])

  const deleteMemory = useCallback(async (): Promise<void> => {
    if (!deleteTarget) {
      return
    }

    await runSubmittingTask(async () => {
      const result = await window.api.deleteMemory(deleteTarget.id)

      if (!result.ok) {
        setFeedback({
          tone: 'error',
          message: result.error.message,
        })
        return
      }

      const nextSelectedId = selectedId === deleteTarget.id ? null : selectedId
      setDeleteTarget(null)
      setFeedback(DefaultMemoryFeedback)
      await loadData(nextSelectedId)
    })
  }, [deleteTarget, loadData, runSubmittingTask, selectedId, setFeedback])

  const reindexSingleMemory = useCallback(async (
    memory: MemoryRecord,
  ): Promise<void> => {
    await runSubmittingTask(async () => {
      const result = await window.api.reindexMemories({
        ids: [memory.id],
        includeArchived: true,
      })

      if (!result.ok) {
        setFeedback({
          tone: 'error',
          message: result.error.message,
        })
        return
      }

      setFeedback({
        tone: 'success',
        message: t('memory.reindexSingleResult', {
          succeeded: result.data.succeeded,
          failed: result.data.failed,
        }),
      })
      await loadData(memory.id)
    })
  }, [loadData, runSubmittingTask, setFeedback, t])

  const reindexBatch = useCallback(async (): Promise<void> => {
    await runSubmittingTask(async () => {
      const result = await window.api.reindexMemories()

      if (!result.ok) {
        setFeedback({
          tone: 'error',
          message: result.error.message,
        })
        return
      }

      setFeedback({
        tone: 'success',
        message: t('memory.reindexBatchResult', {
          succeeded: result.data.succeeded,
          failed: result.data.failed,
        }),
      })
      await loadData(selectedId)
    })
  }, [loadData, runSubmittingTask, selectedId, setFeedback, t])

  const batchArchive = useCallback(
    async (ids: string[]): Promise<void> => {
      if (!ids.length) {
        return
      }
      await runSubmittingTask(async () => {
        for (const id of ids) {
          const result = await window.api.setMemoryArchived(id, true)
          if (!result.ok) {
            setFeedback({
              tone: 'error',
              message: result.error.message,
            })
            return
          }
        }
        setFeedback({
          tone: 'success',
          message: t('memory.batchArchiveSuccess', { count: ids.length }),
        })
        await loadData(selectedId)
      })
    },
    [loadData, runSubmittingTask, selectedId, setFeedback, t],
  )

  const batchRestore = useCallback(
    async (ids: string[]): Promise<void> => {
      if (!ids.length) {
        return
      }
      await runSubmittingTask(async () => {
        for (const id of ids) {
          const result = await window.api.setMemoryArchived(id, false)
          if (!result.ok) {
            setFeedback({
              tone: 'error',
              message: result.error.message,
            })
            return
          }
        }
        setFeedback({
          tone: 'success',
          message: t('memory.batchRestoreSuccess', { count: ids.length }),
        })
        await loadData(selectedId)
      })
    },
    [loadData, runSubmittingTask, selectedId, setFeedback, t],
  )

  const batchReindex = useCallback(
    async (ids: string[]): Promise<void> => {
      if (!ids.length) {
        return
      }
      await runSubmittingTask(async () => {
        const result = await window.api.reindexMemories({
          ids,
          includeArchived: true,
        })
        if (!result.ok) {
          setFeedback({
            tone: 'error',
            message: result.error.message,
          })
          return
        }
        setFeedback({
          tone: 'success',
          message: t('memory.batchReindexResult', {
            succeeded: result.data.succeeded,
            failed: result.data.failed,
          }),
        })
        await loadData(selectedId)
      })
    },
    [loadData, runSubmittingTask, selectedId, setFeedback, t],
  )

  const batchDeleteMemories = useCallback(
    async (ids: string[]): Promise<void> => {
      if (!ids.length) {
        return
      }
      await runSubmittingTask(async () => {
        for (const id of ids) {
          const result = await window.api.deleteMemory(id)
          if (!result.ok) {
            setFeedback({
              tone: 'error',
              message: result.error.message,
            })
            return
          }
        }
        setFeedback({
          tone: 'success',
          message: t('memory.batchDeleteSuccess', { count: ids.length }),
        })
        const nextSelected =
          selectedId != null && ids.includes(selectedId) ? null : selectedId
        await loadData(nextSelected)
      })
    },
    [loadData, runSubmittingTask, selectedId, setFeedback, t],
  )

  const openCreateDialog = useCallback((): void => {
    setDraft(createDraft())
    setEditOpen(true)
  }, [])

  const openEditDialog = useCallback((memory: MemoryRecord): void => {
    setDraft(createDraft(memory))
    setEditOpen(true)
  }, [])

  return {
    submitting,
    editOpen,
    deleteTarget,
    draft,
    setEditOpen,
    setDeleteTarget,
    updateDraft,
    openCreateDialog,
    openEditDialog,
    saveDraft,
    setArchived,
    deleteMemory,
    reindexSingleMemory,
    reindexBatch,
    batchArchive,
    batchRestore,
    batchReindex,
    batchDeleteMemories,
  }
}
