import { useCallback } from 'react'
import type { AppLocale } from '@velaros-ai/agent/protocol'
import { Result } from '@velaros-ai/core/result'

import {
  type DesktopProjectGitCommitResult,
  type DesktopProjectGitCreateBranchResult,
  type DesktopProjectGitInitializeRepositoryResult,
  type DesktopProjectGitRemoteActionRequest,
  type DesktopProjectGitRemoteActionResult,
  type DesktopProjectGitSwitchBranchResult,
} from '@velaros/ipc'

import { rendererIpc } from '@/ipc'

interface ProjectGitActions {
  commitChanges: (locale: AppLocale) => Promise<DesktopProjectGitCommitResult>
  createBranch: (branchName: string) => Promise<DesktopProjectGitCreateBranchResult>
  initializeRepository: () => Promise<DesktopProjectGitInitializeRepositoryResult>
  performRemoteAction: (
    action: DesktopProjectGitRemoteActionRequest['action'],
    options?: Pick<
      DesktopProjectGitRemoteActionRequest,
      'githubToken' | 'privateKeyPath' | 'sshKeyPath'
    >
  ) => Promise<DesktopProjectGitRemoteActionResult>
  switchBranch: (
    targetBranch: string,
    locale: AppLocale,
    options?: { create?: boolean; startPoint?: string }
  ) => Promise<DesktopProjectGitSwitchBranchResult>
  setActiveRoot: (rootPath: string) => Promise<void>
}

export function useProjectGitActions(sessionId: string): ProjectGitActions {
  const commitChanges = useCallback(
    async (locale: AppLocale): Promise<DesktopProjectGitCommitResult> =>
      Result.unwrap(await rendererIpc.project.commitProjectGitChanges(sessionId, locale)),
    [sessionId]
  )

  const createBranch = useCallback(
    async (branchName: string): Promise<DesktopProjectGitCreateBranchResult> =>
      Result.unwrap(await rendererIpc.project.createProjectGitBranch(sessionId, branchName)),
    [sessionId]
  )

  const initializeRepository = useCallback(
    async (): Promise<DesktopProjectGitInitializeRepositoryResult> =>
      Result.unwrap(await rendererIpc.project.initializeProjectGitRepository(sessionId)),
    [sessionId]
  )

  const performRemoteAction = useCallback(
    async (
      action: DesktopProjectGitRemoteActionRequest['action'],
      options?: Pick<
        DesktopProjectGitRemoteActionRequest,
        'githubToken' | 'privateKeyPath' | 'sshKeyPath'
      >
    ): Promise<DesktopProjectGitRemoteActionResult> =>
      Result.unwrap(
        await rendererIpc.project.performProjectGitRemoteAction(sessionId, action, options)
      ),
    [sessionId]
  )

  const switchBranch = useCallback(
    async (
      targetBranch: string,
      locale: AppLocale,
      options: { create?: boolean; startPoint?: string } = {}
    ): Promise<DesktopProjectGitSwitchBranchResult> =>
      Result.unwrap(
        await rendererIpc.project.switchProjectGitBranch(sessionId, targetBranch, locale, options)
      ),
    [sessionId]
  )

  const setActiveRoot = useCallback(
    async (rootPath: string): Promise<void> => {
      await rendererIpc.project.setActiveProjectRoot(sessionId, rootPath)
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
