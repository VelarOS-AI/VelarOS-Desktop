import { useCallback, useState } from 'react'

import { AppError } from '@velaros/core/error'

import {
  deleteSessionWorktree,
  getWorktreeStatus,
} from '@hooks/chat/runtime/ipc/chatSessionIpcEffects'
import type { ChatSessionKind } from '@hooks/chat/runtime/models/chatTypes'
import { useLatest } from '@hooks/generic'
import { loadPersistedSessionWorkspace } from '@hooks/workspace/sessionWorkspacePersistence'

const log = Log.tag('sidebar-session-row-worktree')

export type SidebarSessionRowWorktreeStep = 'idle' | 'ask-worktree' | 'ask-force'

export interface SidebarSessionRowDeleteActions {
  onDeleteSession: (sessionId: string) => Promise<void>
}

export interface SidebarSessionRowWorktreeSession {
  id: string
  kind: ChatSessionKind
}

export interface UseSidebarSessionRowWorktreeParams {
  session: SidebarSessionRowWorktreeSession
  actions: SidebarSessionRowDeleteActions
  showDeleteError: (error: AppError) => void
}

export interface UseSidebarSessionRowWorktreeResult {
  deleteDialogOpen: boolean
  worktreeStep: SidebarSessionRowWorktreeStep
  setDeleteDialogOpen: (open: boolean) => void
  resetWorktreeDialog: () => void
  deleteSessionDirectly: () => Promise<void>
  beginDeleteFlow: () => void
  confirmDelete: () => Promise<void>
  deleteKeepingWorktree: () => Promise<void>
  deleteWithWorktree: (force?: boolean) => Promise<void>
  cancelUnmergedDelete: () => void
}

export function useSidebarSessionRowWorktree({
  session,
  actions,
  showDeleteError,
}: UseSidebarSessionRowWorktreeParams): UseSidebarSessionRowWorktreeResult {
  const actionsLatest = useLatest(actions)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [worktreeStep, setWorktreeStep] = useState<SidebarSessionRowWorktreeStep>('idle')
  const [worktreeRoot, setWorktreeRoot] = useState<Nullable<string>>(null)

  const resetWorktreeDialog = useCallback((): void => {
    setWorktreeStep('idle')
    setWorktreeRoot(null)
  }, [])

  const doDelete = useCallback(
    async (deleteWorktree: boolean, force?: boolean): Promise<void> => {
      try {
        if (deleteWorktree && worktreeRoot) {
          await deleteSessionWorktree(worktreeRoot, session.id, !!force)
        }
        await actionsLatest.current.onDeleteSession(session.id)
        setDeleteDialogOpen(false)
        resetWorktreeDialog()
      } catch (error) {
        showDeleteError(AppError.from(error))
      }
    },
    [actionsLatest, resetWorktreeDialog, session.id, showDeleteError, worktreeRoot]
  )

  const deleteSessionDirectly = useCallback(async (): Promise<void> => {
    await doDelete(false)
  }, [doDelete])

  const beginDeleteFlow = useCallback((): void => {
    setDeleteDialogOpen(true)
  }, [])

  const confirmDelete = useCallback(async (): Promise<void> => {
    if (session.kind !== 'dev') {
      await doDelete(false)
      return
    }

    const activeRoot = loadPersistedSessionWorkspace(session.id).activeRoot
    setWorktreeRoot(activeRoot)

    if (!activeRoot) {
      await doDelete(false)
      return
    }

    let status: { exists: boolean; merged: boolean }
    try {
      status = await getWorktreeStatus(activeRoot, session.id)
    } catch (error) {
      log.debug('查询 dev session worktree 状态失败，按普通删除流程降级', {
        sessionId: session.id,
        rootPath: activeRoot,
        error: String(error),
      })
      await doDelete(false)
      return
    }

    if (!status.exists) {
      await doDelete(false)
      return
    }

    if (status.merged) {
      setWorktreeStep('ask-worktree')
    } else {
      setWorktreeStep('ask-force')
    }
  }, [doDelete, session.id, session.kind])

  const deleteKeepingWorktree = useCallback(async (): Promise<void> => {
    await doDelete(false)
  }, [doDelete])

  const deleteWithWorktree = useCallback(
    async (force?: boolean): Promise<void> => {
      await doDelete(true, force)
    },
    [doDelete]
  )

  const cancelUnmergedDelete = useCallback((): void => {
    setDeleteDialogOpen(false)
    resetWorktreeDialog()
  }, [resetWorktreeDialog])

  return {
    deleteDialogOpen,
    worktreeStep,
    setDeleteDialogOpen,
    resetWorktreeDialog,
    deleteSessionDirectly,
    beginDeleteFlow,
    confirmDelete,
    deleteKeepingWorktree,
    deleteWithWorktree,
    cancelUnmergedDelete,
  }
}
