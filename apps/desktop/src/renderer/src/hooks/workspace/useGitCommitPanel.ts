import { useCallback, useRef, useState } from 'react'
import { isPresent } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { WorkspaceGitBranch } from '@velaros-ai/workspace/contracts'

import type { SystemWorkspaceGitActionRequest } from '@velaros/ipc'
import { type SystemWorkspaceGitSummary } from '@velaros/ipc'

import { useLatest, useTimerScope } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { useWorkspaceGitActions } from '@hooks/workspace/useWorkspaceGitActions'

export type GitPendingAction = Nullable<
  'commit' | 'switch' | 'create' | 'fetch' | 'update' | 'upload'
>

const DefaultNewBranchPrefix = 'velar/'

export interface GitCommitPanelState {
  pendingAction: GitPendingAction
  pendingBranch: Nullable<string>
  branchMenuOpen: boolean
  gitActionMenuOpen: boolean
  branchSearch: string
  collapsedBranchGroups: Set<string>
  createDialogOpen: boolean
  newBranchName: string
  branchSearchInputRef: React.RefObject<Nullable<HTMLInputElement>>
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
    options?: { create?: boolean; startPoint?: string }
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
  onRepositoryChanged?: () => Promise<void> | void,
  options: Pick<
    SystemWorkspaceGitActionRequest,
    'githubToken' | 'privateKeyPath' | 'sshKeyPath'
  > = {}
): GitCommitPanelState & GitCommitPanelActions {
  const { locale, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const gitActions = useWorkspaceGitActions(sessionId)
  const onRepositoryChangedLatest = useLatest(onRepositoryChanged)
  const timers = useTimerScope('useGitCommitPanel')

  const [pendingAction, setPendingAction] = useState<GitPendingAction>(null)
  const [pendingBranch, setPendingBranch] = useState<Nullable<string>>(null)
  const [branchMenuOpen, setBranchMenuOpen] = useState(false)
  const [gitActionMenuOpen, setGitActionMenuOpen] = useState(false)
  const [branchSearch, setBranchSearch] = useState('')
  const [collapsedBranchGroups, setCollapsedBranchGroups] = useState<Set<string>>(() => new Set())
  const [createDialogOpen, setCreateDialogOpen] = useState(false)
  const [newBranchName, setNewBranchName] = useState(DefaultNewBranchPrefix)
  const branchSearchInputRef = useRef<HTMLInputElement>(null)
  const openCreateDialogAfterMenuCloseRef = useRef(false)

  const isBusy = isPresent(pendingAction)
  const isCommitting = pendingAction === 'commit'
  const isSwitching = pendingAction === 'switch'
  const isCreatingBranch = pendingAction === 'create'
  const isGitRemoteActionPending =
    pendingAction === 'fetch' || pendingAction === 'update' || pendingAction === 'upload'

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
    setCollapsedBranchGroups((prev) => {
      const next = new Set(prev)
      if (next.has(groupKey)) next.delete(groupKey)
      else next.add(groupKey)
      return next
    })
  }, [])

  const openCreateBranchDialog = useCallback(
    (currentSearch: string) => {
      setNewBranchName(currentSearch.trim() || DefaultNewBranchPrefix)
      openCreateDialogAfterMenuCloseRef.current = true
      setBranchMenuOpen(false)
      setBranchSearch('')
      timers.nextFrame(
        () => {
          setCreateDialogOpen(true)
        },
        { label: 'git.openCreateBranchDialog' }
      )
    },
    [timers]
  )

  const handleSwitchRoot = useCallback(
    async (rootPath: string): Promise<void> => {
      await gitActions.setActiveRoot(rootPath)
      await refresh()
    },
    [gitActions, refresh]
  )

  const handleCommit = useCallback(
    async (summary: SystemWorkspaceGitSummary): Promise<void> => {
      if (!summary.status || summary.status.isClean || isBusy) return
      setGitActionMenuOpen(false)
      setPendingAction('commit')
      try {
        const result = await gitActions.commitChanges(locale)
        await refresh()
        await onRepositoryChangedLatest.current?.()
        messageLatest.current.success({
          title: tLatest.current('topBar.gitCommitSuccessTitle'),
          description: tLatest.current('topBar.gitCommitSuccessDescription', {
            sha: result.commit.commitSha.slice(0, 7),
            files: result.commit.changedFiles,
          }),
          duration: 3500,
        })
      } catch (error) {
        const appError = AppError.from(error)
        messageLatest.current.open({
          title: tLatest.current('topBar.gitCommitErrorTitle'),
          description: appError.message.trim() || tLatest.current('topBar.gitCommitErrorFallback'),
          tone: appError.code === 'VALIDATION' ? 'warning' : 'error',
          showClose: true,
        })
        await refresh()
      } finally {
        setPendingAction(null)
      }
    },
    [isBusy, gitActions, locale, refresh]
  )

  const handleGitRemoteAction = useCallback(
    async (action: SystemWorkspaceGitActionRequest['action']): Promise<void> => {
      if (isBusy) return
      setGitActionMenuOpen(false)
      setPendingAction(action)
      try {
        const result = await gitActions.performRemoteAction(action, options)
        await refresh()
        await onRepositoryChangedLatest.current?.()
        messageLatest.current.success({
          title:
            action === 'fetch'
              ? tLatest.current('topBar.gitFetchSuccessTitle')
              : action === 'update'
                ? tLatest.current('topBar.gitUpdateSuccessTitle')
                : tLatest.current('topBar.gitUploadSuccessTitle'),
          description: tLatest.current('topBar.gitRemoteActionSuccessDescription', {
            branch: result.action.branch,
          }),
          duration: 3500,
        })
      } catch (error) {
        const appError = AppError.from(error)
        messageLatest.current.open({
          title:
            action === 'fetch'
              ? tLatest.current('topBar.gitFetchErrorTitle')
              : action === 'update'
                ? tLatest.current('topBar.gitUpdateErrorTitle')
                : tLatest.current('topBar.gitUploadErrorTitle'),
          description:
            appError.message.trim() || tLatest.current('topBar.gitRemoteActionErrorFallback'),
          tone: appError.code === 'VALIDATION' ? 'warning' : 'error',
          showClose: true,
        })
        await refresh()
      } finally {
        setPendingAction(null)
      }
    },
    [isBusy, gitActions, options, refresh]
  )

  const handleSwitchBranch = useCallback(
    async (
      targetBranch: string,
      status: SystemWorkspaceGitSummary['status'],
      options: { create?: boolean; startPoint?: string } = {}
    ): Promise<void> => {
      if (isBusy || (!options.create && targetBranch === status?.branch)) return
      setBranchMenuOpenState(false)
      setPendingAction('switch')
      setPendingBranch(targetBranch)
      try {
        const result = await gitActions.switchBranch(targetBranch, locale, options)
        await refresh()
        await onRepositoryChangedLatest.current?.()
        const parts = [
          tLatest.current('topBar.gitSwitchSuccessDescription', {
            from: result.previousBranch ?? tLatest.current('common.unknown'),
            to: result.branch,
          }),
        ]
        if (result.autoCommit) {
          parts.push(
            tLatest.current('topBar.gitSwitchAutoCommitDescription', {
              files: result.autoCommit.changedFiles,
            })
          )
        }
        if (result.restoredAutoCommit) {
          parts.push(
            tLatest.current('topBar.gitSwitchRestoreDescription', {
              files: result.restoredAutoCommit.changedFiles,
            })
          )
        }
        messageLatest.current.success({
          title: tLatest.current('topBar.gitSwitchSuccessTitle'),
          description: parts.join(' · '),
          duration: 4200,
        })
      } catch (error) {
        const appError = AppError.from(error)
        messageLatest.current.open({
          title: tLatest.current('topBar.gitSwitchErrorTitle'),
          description: appError.message.trim() || tLatest.current('topBar.gitSwitchErrorFallback'),
          tone: appError.code === 'VALIDATION' ? 'warning' : 'error',
          showClose: true,
        })
        await refresh()
      } finally {
        setPendingAction(null)
        setPendingBranch(null)
      }
    },
    [isBusy, gitActions, locale, setBranchMenuOpenState, refresh]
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
        messageLatest.current.success({
          title: tLatest.current('topBar.gitCreateSuccessTitle'),
          description: tLatest.current('topBar.gitCreateSuccessDescription', {
            branch: result.branch,
          }),
          duration: 3500,
        })
      } catch (error) {
        const appError = AppError.from(error)
        messageLatest.current.open({
          title: tLatest.current('topBar.gitCreateErrorTitle'),
          description: appError.message.trim() || tLatest.current('topBar.gitCreateErrorFallback'),
          tone: appError.code === 'VALIDATION' ? 'warning' : 'error',
          showClose: true,
        })
        await refresh()
      } finally {
        setPendingAction(null)
      }
    },
    [newBranchName, gitActions, handleSwitchBranch, refresh]
  )

  return {
    pendingAction,
    pendingBranch,
    branchMenuOpen,
    gitActionMenuOpen,
    branchSearch,
    collapsedBranchGroups,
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
