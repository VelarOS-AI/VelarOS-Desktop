import { useCallback } from 'react'
import { Result } from '@velaros-ai/core/result'
import type {
  AppLocale } from '@velaros-ai/core/types'

import { type SystemWorkspaceGitActionRequest, type SystemWorkspaceGitActionResult, type SystemWorkspaceGitCommitResult, type SystemWorkspaceGitCreateBranchResult, type SystemWorkspaceGitInitializeRepositoryResult, type SystemWorkspaceGitSwitchBranchResult } from '@velaros/ipc'

import { rendererIpc } from '@/ipc'

export interface WorkspaceGitActions {
  commitChanges: (locale: AppLocale) => Promise<SystemWorkspaceGitCommitResult>
  createBranch: (branchName: string) => Promise<SystemWorkspaceGitCreateBranchResult>
  initializeRepository: () => Promise<SystemWorkspaceGitInitializeRepositoryResult>
  performRemoteAction: (
    action: SystemWorkspaceGitActionRequest['action'],
    options?: Pick<
      SystemWorkspaceGitActionRequest,
      'githubToken' | 'privateKeyPath' | 'sshKeyPath'
    >
  ) => Promise<SystemWorkspaceGitActionResult>
  switchBranch: (
    targetBranch: string,
    locale: AppLocale,
    options?: { create?: boolean; startPoint?: string }
  ) => Promise<SystemWorkspaceGitSwitchBranchResult>
  setActiveRoot: (rootPath: string) => Promise<void>
}

export function useWorkspaceGitActions(sessionId: string): WorkspaceGitActions {
  const commitChanges = useCallback(
    async (locale: AppLocale): Promise<SystemWorkspaceGitCommitResult> =>
      Result.unwrap(await rendererIpc.workspace.commitWorkspaceGitChanges(sessionId, locale)),
    [sessionId]
  )

  const createBranch = useCallback(
    async (branchName: string): Promise<SystemWorkspaceGitCreateBranchResult> =>
      Result.unwrap(await rendererIpc.workspace.createWorkspaceGitBranch(sessionId, branchName)),
    [sessionId]
  )

  const initializeRepository = useCallback(
    async (): Promise<SystemWorkspaceGitInitializeRepositoryResult> =>
      Result.unwrap(await rendererIpc.workspace.initializeWorkspaceGitRepository(sessionId)),
    [sessionId]
  )

  const performRemoteAction = useCallback(
    async (
      action: SystemWorkspaceGitActionRequest['action'],
      options?: Pick<
        SystemWorkspaceGitActionRequest,
        'githubToken' | 'privateKeyPath' | 'sshKeyPath'
      >
    ): Promise<SystemWorkspaceGitActionResult> =>
      Result.unwrap(
        await rendererIpc.workspace.performWorkspaceGitAction(sessionId, action, options)
      ),
    [sessionId]
  )

  const switchBranch = useCallback(
    async (
      targetBranch: string,
      locale: AppLocale,
      options: { create?: boolean; startPoint?: string } = {}
    ): Promise<SystemWorkspaceGitSwitchBranchResult> =>
      Result.unwrap(
        await rendererIpc.workspace.switchWorkspaceGitBranch(
          sessionId,
          targetBranch,
          locale,
          options
        )
      ),
    [sessionId]
  )

  const setActiveRoot = useCallback(
    async (rootPath: string): Promise<void> => {
      await rendererIpc.workspace.setActiveWorkspaceRoot(sessionId, rootPath)
    },
    [sessionId]
  )

  return {
    commitChanges,
    createBranch,
    initializeRepository,
    performRemoteAction,
    switchBranch,
    setActiveRoot,
  }
}
