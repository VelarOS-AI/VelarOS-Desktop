import { useCallback, useRef, useState } from 'react'
import { AppError } from '@shared/error'
import type {
  SystemWorkspaceGitActionRequest,
  SystemWorkspaceGitSummary,
  WorkspaceGitBranch,
} from '@shared/types'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useWorkspaceGitActions } from '@/hooks/workspace/useWorkspaceGitActions'
import { useI18n } from '@/i18n'

export type GitPendingAction = 'commit' | 'switch' | 'create' | 'update' | 'upload' | null

const DefaultNewBranchPrefix = 'velar/'

export interface GitCommitPanelState {
  pendingAction: GitPendingAction
  pendingBranch: string | null
  branchMenuOpen: boolean
  gitActionMenuOpen: boolean
  branchSearch: string
  expandedBranchGroups: Set<string>
  createDialogOpen: boolean
  newBranchName: string
  branchSearchInputRef: React.RefObject<HTMLInputElement | null>
  openCreateDialogAfterMenuCloseRef: React.RefObject<boolean>

  // 派生状态
  isBusy: boolean
  isCommitting: boolean
  isSwitching: boolean
  isCreatingBranch: boolean
  isGitRemoteActionPending: boolean
}

export interface GitCommitPanelActions {
  setBranchMenuOpenState: (open: boolean) => void
  setGitActionMenuOpenState: (open: boolean) => void
  setBranchSearch: (v: string) => void
  toggleBranchGroup: (key: string) => void
  openCreateBranchDialog: (currentSearch: string) => void
  setCreateDialogOpen: (open: boolean) => void
  setNewBranchName: (name: string) => void
  handleSwitchRoot: (rootPath: string) => Promise<void>
  handleCommit: (summary: SystemWorkspaceGitSummary) => Promise<void>
  handleGitRemoteAction: (action: SystemWorkspaceGitActionRequest['action']) => Promise<void>
  handleSwitchBranch: (
    targetBranch: string,
    status: SystemWorkspaceGitSummary['status'],
    options?: { create?: boolean }
  ) => Promise<void>
  handleConfirmCreateBranch: (
    checkout: boolean,
    branches: WorkspaceGitBranch[],
    status: SystemWorkspaceGitSummary['status']
  ) => Promise<void>
  refresh: () => Promise<void>
  onRepositoryChanged?: () => Promise<void> | void
}

export function useGitCommitPanel(
  sessionId: string,
  refresh: () => Promise<void>,
  onRepositoryChanged?: () => Promise<void> | void
): GitCommitPanelState & GitCommitPanelActions {
  const { t, locale } = useI18n()
  const message = useGlobalMessage()
  const gitActions = useWorkspaceGitActions(sessionId)

  const [pendingAction, setPendingAction] = useState<GitPendingAction>(null)
  const [pendingBranch, setPendingBranch] = useState<string | null>(null)
  const [branchMenuOpen, setBranchMenuOpen] = useState(false)
  const [gitActionMenuOpen, setGitActionMenuOpen] = useState(false)
  const [branchSearch, setBranchSearch] = useState('')
  const [expandedBranchGroups, setExpandedBranchGroups] = useState<Set<string>>(() => new Set())
  const [createDialogOpen, setCreateDialogOpen] = useState(false)
  const [newBranchName, setNewBranchName] = useState(DefaultNewBranchPrefix)
  const branchSearchInputRef = useRef<HTMLInputElement | null>(null)
  const openCreateDialogAfterMenuCloseRef = useRef(false)

  const isBusy = pendingAction !== null
  const isCommitting = pendingAction === 'commit'
  const isSwitching = pendingAction === 'switch'
  const isCreatingBranch = pendingAction === 'create'
  const isGitRemoteActionPending = pendingAction === 'update' || pendingAction === 'upload'

  const setBranchMenuOpenState = useCallback(
    (nextOpen: boolean) => {
      if (isBusy) return
      setBranchMenuOpen(nextOpen)
      if (!nextOpen) setBranchSearch('')
    },
    [isBusy]
  )

  const setGitActionMenuOpenState = useCallback(
    (nextOpen: boolean) => {
      if (isBusy) return
      setGitActionMenuOpen(nextOpen)
    },
    [isBusy]
  )

  const toggleBranchGroup = useCallback((groupKey: string) => {
    setExpandedBranchGroups((prev) => {
      const next = new Set(prev)
      if (next.has(groupKey)) next.delete(groupKey)
      else next.add(groupKey)
      return next
    })
  }, [])

  const openCreateBranchDialog = useCallback((currentSearch: string) => {
    setNewBranchName(currentSearch.trim() || DefaultNewBranchPrefix)
    openCreateDialogAfterMenuCloseRef.current = true
    setBranchMenuOpen(false)
    setBranchSearch('')
    window.requestAnimationFrame(() => {
      setCreateDialogOpen(true)
    })
  }, [])

  const handleSwitchRoot = useCallback(
    async (rootPath: string): Promise<void> => {
      await window.api.setActiveWorkspaceRoot(sessionId, rootPath)
      await refresh()
    },
    [sessionId, refresh]
  )

  const handleCommit = useCallback(
    async (summary: SystemWorkspaceGitSummary): Promise<void> => {
      if (!summary.status || summary.status.isClean || isBusy) return
      setGitActionMenuOpen(false)
      setPendingAction('commit')
      try {
        const result = await gitActions.commitChanges(locale)
        await refresh()
        await onRepositoryChanged?.()
        message.success({
          title: t('topBar.gitCommitSuccessTitle'),
          description: t('topBar.gitCommitSuccessDescription', {
            sha: result.commit.commitSha.slice(0, 7),
            files: result.commit.changedFiles,
          }),
          duration: 3500,
        })
      } catch (error) {
        const appError = AppError.from(error)
        message.open({
          title: t('topBar.gitCommitErrorTitle'),
          description: appError.message.trim() || t('topBar.gitCommitErrorFallback'),
          tone: appError.code === 'VALIDATION' ? 'warning' : 'error',
          showClose: true,
        })
        await refresh()
      } finally {
        setPendingAction(null)
      }
    },
    [isBusy, gitActions, locale, refresh, onRepositoryChanged, message, t]
  )

  const handleGitRemoteAction = useCallback(
    async (action: SystemWorkspaceGitActionRequest['action']): Promise<void> => {
      if (isBusy) return
      setGitActionMenuOpen(false)
      setPendingAction(action)
      try {
        const result = await gitActions.performRemoteAction(action)
        await refresh()
        await onRepositoryChanged?.()
        message.success({
          title:
            action === 'update'
              ? t('topBar.gitUpdateSuccessTitle')
              : t('topBar.gitUploadSuccessTitle'),
          description: t('topBar.gitRemoteActionSuccessDescription', {
            branch: result.action.branch,
          }),
          duration: 3500,
        })
      } catch (error) {
        const appError = AppError.from(error)
        message.open({
          title:
            action === 'update' ? t('topBar.gitUpdateErrorTitle') : t('topBar.gitUploadErrorTitle'),
          description: appError.message.trim() || t('topBar.gitRemoteActionErrorFallback'),
          tone: appError.code === 'VALIDATION' ? 'warning' : 'error',
          showClose: true,
        })
        await refresh()
      } finally {
        setPendingAction(null)
      }
    },
    [isBusy, gitActions, refresh, onRepositoryChanged, message, t]
  )

  const handleSwitchBranch = useCallback(
    async (
      targetBranch: string,
      status: SystemWorkspaceGitSummary['status'],
      options: { create?: boolean } = {}
    ): Promise<void> => {
      if (isBusy || (!options.create && targetBranch === status?.branch)) return
      setBranchMenuOpenState(false)
      setPendingAction('switch')
      setPendingBranch(targetBranch)
      try {
        const result = await gitActions.switchBranch(targetBranch, locale, options)
        await refresh()
        await onRepositoryChanged?.()
        const parts = [
          t('topBar.gitSwitchSuccessDescription', {
            from: result.previousBranch ?? t('common.unknown'),
            to: result.branch,
          }),
        ]
        if (result.autoCommit) {
          parts.push(
            t('topBar.gitSwitchAutoCommitDescription', { files: result.autoCommit.changedFiles })
          )
        }
        if (result.restoredAutoCommit) {
          parts.push(
            t('topBar.gitSwitchRestoreDescription', {
              files: result.restoredAutoCommit.changedFiles,
            })
          )
        }
        message.success({
          title: t('topBar.gitSwitchSuccessTitle'),
          description: parts.join(' · '),
          duration: 4200,
        })
      } catch (error) {
        const appError = AppError.from(error)
        message.open({
          title: t('topBar.gitSwitchErrorTitle'),
          description: appError.message.trim() || t('topBar.gitSwitchErrorFallback'),
          tone: appError.code === 'VALIDATION' ? 'warning' : 'error',
          showClose: true,
        })
        await refresh()
      } finally {
        setPendingAction(null)
        setPendingBranch(null)
      }
    },
    [isBusy, gitActions, locale, setBranchMenuOpenState, refresh, onRepositoryChanged, message, t]
  )

  const handleConfirmCreateBranch = useCallback(
    async (
      checkout: boolean,
      branches: WorkspaceGitBranch[],
      status: SystemWorkspaceGitSummary['status']
    ): Promise<void> => {
      const trimmedName = newBranchName.trim()
      if (!trimmedName || trimmedName.endsWith('/') || trimmedName.startsWith('-')) return
      if (branches.some((b) => b.name === trimmedName)) return

      setCreateDialogOpen(false)

      if (checkout) {
        await handleSwitchBranch(trimmedName, status, { create: true })
        return
      }

      setPendingAction('create')
      try {
        const result = await gitActions.createBranch(trimmedName)
        await refresh()
        message.success({
          title: t('topBar.gitCreateSuccessTitle'),
          description: t('topBar.gitCreateSuccessDescription', { branch: result.branch }),
          duration: 3500,
        })
      } catch (error) {
        const appError = AppError.from(error)
        message.open({
          title: t('topBar.gitCreateErrorTitle'),
          description: appError.message.trim() || t('topBar.gitCreateErrorFallback'),
          tone: appError.code === 'VALIDATION' ? 'warning' : 'error',
          showClose: true,
        })
        await refresh()
      } finally {
        setPendingAction(null)
      }
    },
    [newBranchName, gitActions, handleSwitchBranch, refresh, message, t]
  )

  return {
    pendingAction,
    pendingBranch,
    branchMenuOpen,
    gitActionMenuOpen,
    branchSearch,
    expandedBranchGroups,
    createDialogOpen,
    newBranchName,
    branchSearchInputRef,
    openCreateDialogAfterMenuCloseRef,
    isBusy,
    isCommitting,
    isSwitching,
    isCreatingBranch,
    isGitRemoteActionPending,
    setBranchMenuOpenState,
    setGitActionMenuOpenState,
    setBranchSearch,
    toggleBranchGroup,
    openCreateBranchDialog,
    setCreateDialogOpen,
    setNewBranchName,
    handleSwitchRoot,
    handleCommit,
    handleGitRemoteAction,
    handleSwitchBranch,
    handleConfirmCreateBranch,
    refresh,
    onRepositoryChanged,
  }
}
