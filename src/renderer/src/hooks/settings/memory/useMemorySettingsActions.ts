import { type Dispatch, type SetStateAction, useCallback, useState } from 'react'

import type { MemoryRecord, MemoryUpsertInput } from '@shared/types'
import type { MemoryDraft, MemoryFeedback } from '@components/business/memory'
import {
  createDraft,
  DefaultMemoryFeedback,
  parseMetadata,
  parseTags,
} from '@components/business/memory'
import { useLatest } from '@hooks/generic'
import type { MessageKey } from '@/i18n'
import { rendererIpc } from '@/ipc'

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

interface UseMemorySettingsActionsOptions {
  selectedId: Nullable<string>
  loadData: (preferredSelectedId?: LooseOptional<string>) => Promise<void>
  setFeedback: Dispatch<SetStateAction<MemoryFeedback>>
  t: Translate
}

interface UseMemorySettingsActionsReturn {
  submitting: boolean
  editOpen: boolean
  deleteTarget: Nullable<MemoryRecord>
  draft: MemoryDraft
  setEditOpen: (open: boolean) => void
  setDeleteTarget: (memory: Nullable<MemoryRecord>) => void
  updateDraft: (patch: Partial<MemoryDraft>) => void
  openCreateDialog: () => void
  openEditDialog: (memory: MemoryRecord) => void
  saveDraft: () => Promise<void>
  setArchived: (memory: MemoryRecord, archived: boolean) => Promise<void>
  approveCodingCandidate: (memory: MemoryRecord) => Promise<void>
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
  const [deleteTarget, setDeleteTarget] = useState<Nullable<MemoryRecord>>(null)
  const [draft, setDraft] = useState<MemoryDraft>(() => createDraft())
  const selectedIdRef = useLatest(selectedId)
  const loadDataLatest = useLatest(loadData)

  const runSubmittingTask = useCallback(async (task: () => Promise<void>): Promise<void> => {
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
      const result = await rendererIpc.settings.upsertMemory(payload)

      if (!result.ok) {
        setFeedback({
          tone: 'error',
          message: result.error.message,
        })
        return
      }

      setEditOpen(false)
      setFeedback({
        tone: 'success',
        message: t(draft.id ? 'memory.saveEditSuccess' : 'memory.saveCreateSuccess'),
      })
      await loadDataLatest.current(result.data.id)
    })
  }, [draft, loadDataLatest, runSubmittingTask, setFeedback, t])

  const setArchived = useCallback(
    async (memory: MemoryRecord, archived: boolean): Promise<void> => {
      await runSubmittingTask(async () => {
        const result = await rendererIpc.settings.setMemoryArchived(memory.id, archived)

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
        await loadDataLatest.current(memory.id)
      })
    },
    [loadDataLatest, runSubmittingTask, setFeedback, t]
  )

  const approveCodingCandidate = useCallback(
    async (memory: MemoryRecord): Promise<void> => {
      await runSubmittingTask(async () => {
        const result = await rendererIpc.settings.approveMemoryCandidate(memory.id)

        if (!result.ok) {
          setFeedback({
            tone: 'error',
            message: result.error.message,
          })
          return
        }

        setFeedback({
          tone: 'success',
          message: t('memory.approveCandidateSuccess'),
        })
        await loadDataLatest.current(result.data.id)
      })
    },
    [loadDataLatest, runSubmittingTask, setFeedback, t]
  )

  const deleteMemory = useCallback(async (): Promise<void> => {
    if (!deleteTarget) {
      return
    }

    await runSubmittingTask(async () => {
      const targetId = deleteTarget.id

      const result = await rendererIpc.settings.deleteMemory(targetId)

      if (!result.ok) {
        setFeedback({
          tone: 'error',
          message: result.error.message,
        })
        return
      }

      const preferred = selectedIdRef.current === targetId ? null : selectedIdRef.current
      setDeleteTarget(null)
      setFeedback(DefaultMemoryFeedback)
      await loadDataLatest.current(preferred)
    })
  }, [deleteTarget, loadDataLatest, runSubmittingTask, setFeedback])

  const reindexSingleMemory = useCallback(
    async (memory: MemoryRecord): Promise<void> => {
      await runSubmittingTask(async () => {
        const result = await rendererIpc.settings.reindexMemories({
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
        await loadDataLatest.current(memory.id)
      })
    },
    [loadDataLatest, runSubmittingTask, setFeedback, t]
  )

  const reindexBatch = useCallback(async (): Promise<void> => {
    await runSubmittingTask(async () => {
      const result = await rendererIpc.settings.reindexMemories()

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
      await loadDataLatest.current(selectedIdRef.current)
    })
  }, [loadDataLatest, runSubmittingTask, setFeedback, t])

  const batchArchive = useCallback(
    async (ids: string[]): Promise<void> => {
      if (ids.isEmpty) {
        return
      }
      await runSubmittingTask(async () => {
        for (const id of ids) {
          const result = await rendererIpc.settings.setMemoryArchived(id, true)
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
        await loadDataLatest.current(selectedIdRef.current)
      })
    },
    [loadDataLatest, runSubmittingTask, setFeedback, t]
  )

  const batchRestore = useCallback(
    async (ids: string[]): Promise<void> => {
      if (ids.isEmpty) {
        return
      }
      await runSubmittingTask(async () => {
        for (const id of ids) {
          const result = await rendererIpc.settings.setMemoryArchived(id, false)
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
        await loadDataLatest.current(selectedIdRef.current)
      })
    },
    [loadDataLatest, runSubmittingTask, setFeedback, t]
  )

  const batchReindex = useCallback(
    async (ids: string[]): Promise<void> => {
      if (ids.isEmpty) {
        return
      }
      await runSubmittingTask(async () => {
        const result = await rendererIpc.settings.reindexMemories({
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
        await loadDataLatest.current(selectedIdRef.current)
      })
    },
    [loadDataLatest, runSubmittingTask, setFeedback, t]
  )

  const batchDeleteMemories = useCallback(
    async (ids: string[]): Promise<void> => {
      if (ids.isEmpty) {
        return
      }
      await runSubmittingTask(async () => {
        for (const id of ids) {
          const result = await rendererIpc.settings.deleteMemory(id)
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
        const sid = selectedIdRef.current
        const nextSelected = isPresent(sid) && ids.includes(sid) ? null : sid
        await loadDataLatest.current(nextSelected)
      })
    },
    [loadDataLatest, runSubmittingTask, setFeedback, t]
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
    approveCodingCandidate,
    deleteMemory,
    reindexSingleMemory,
    reindexBatch,
    batchArchive,
    batchRestore,
    batchReindex,
    batchDeleteMemories,
  }
}
