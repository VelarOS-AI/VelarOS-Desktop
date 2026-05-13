import { IpcChannel } from '@shared/constants/ipc'
import type {
  SystemSessionRequest,
  SystemWorkspaceGitActionRequest,
  SystemWorkspaceGitActionResult,
  SystemWorkspaceGitCommitMessageRequest,
  SystemWorkspaceGitCommitMessageResult,
  SystemWorkspaceGitCommitRequest,
  SystemWorkspaceGitCommitResult,
  SystemWorkspaceGitCreateBranchRequest,
  SystemWorkspaceGitCreateBranchResult,
  SystemWorkspaceGitDiffRequest,
  SystemWorkspaceGitDiffResult,
  SystemWorkspaceGitFileActionRequest,
  SystemWorkspaceGitFileActionResult,
  SystemWorkspaceGitLogRequest,
  SystemWorkspaceGitLogResult,
  SystemWorkspaceGitSummary,
  SystemWorkspaceGitSummaryAtPathRequest,
  SystemWorkspaceGitSummariesResult,
  SystemWorkspaceGitSwitchBranchRequest,
  SystemWorkspaceGitSwitchBranchResult,
} from '@shared/types'
import type { SystemService } from '../service/SystemService'
import type { RegisterIpcResult } from '../../ipc/Registrar'
import {
  normalizeSystemSessionRequest,
  normalizeSystemWorkspaceGitActionRequest,
  normalizeSystemWorkspaceGitCommitMessageRequest,
  normalizeSystemWorkspaceGitCommitRequest,
  normalizeSystemWorkspaceGitCreateBranchRequest,
  normalizeSystemWorkspaceGitDiffRequest,
  normalizeSystemWorkspaceGitFileActionRequest,
  normalizeSystemWorkspaceGitLogRequest,
  normalizeSystemWorkspaceGitSummaryAtPathRequest,
  normalizeSystemWorkspaceGitSwitchBranchRequest,
} from './Normalizer'

function registerGitIpc(register: RegisterIpcResult, systemService: SystemService): void {
  register(
    IpcChannel.System_GetWorkspaceGitSummary,
    (event, request?: SystemSessionRequest): Promise<SystemWorkspaceGitSummary> =>
      systemService.getWorkspaceGitSummary(normalizeSystemSessionRequest(event, request).sessionId),
  )

  register(
    IpcChannel.System_GetWorkspaceGitSummaryAtPath,
    (event, request: SystemWorkspaceGitSummaryAtPathRequest): Promise<SystemWorkspaceGitSummary> =>
      systemService.getWorkspaceGitSummaryAtPath(
        normalizeSystemWorkspaceGitSummaryAtPathRequest(event, request),
      ),
  )

  register(
    IpcChannel.System_GetWorkspaceGitSummaries,
    (event, request?: SystemSessionRequest): Promise<SystemWorkspaceGitSummariesResult> =>
      systemService.getWorkspaceGitSummaries(
        normalizeSystemSessionRequest(event, request).sessionId,
      ),
  )

  register(
    IpcChannel.System_GetWorkspaceGitDiff,
    (event, request: SystemWorkspaceGitDiffRequest): Promise<SystemWorkspaceGitDiffResult> =>
      systemService.getWorkspaceGitDiff(normalizeSystemWorkspaceGitDiffRequest(event, request)),
  )

  register(
    IpcChannel.System_GetWorkspaceGitLog,
    (event, request: SystemWorkspaceGitLogRequest): Promise<SystemWorkspaceGitLogResult> =>
      systemService.getWorkspaceGitLog(normalizeSystemWorkspaceGitLogRequest(event, request)),
  )

  register(
    IpcChannel.System_GenerateWorkspaceGitCommitMessage,
    (
      event,
      request: SystemWorkspaceGitCommitMessageRequest,
    ): Promise<SystemWorkspaceGitCommitMessageResult> =>
      systemService.getWorkspaceGitCommitMessage(
        normalizeSystemWorkspaceGitCommitMessageRequest(event, request),
      ),
  )

  register(
    IpcChannel.System_CommitWorkspaceGitChanges,
    async (
      event,
      request?: SystemWorkspaceGitCommitRequest,
    ): Promise<SystemWorkspaceGitCommitResult> => {
      const normalized = normalizeSystemWorkspaceGitCommitRequest(event, request)
      return systemService.commitWorkspaceGitChanges(
        normalized.sessionId,
        normalized.locale,
        normalized.message,
        normalized.paths,
      )
    },
  )

  register(
    IpcChannel.System_PerformWorkspaceGitFileAction,
    (event, request: SystemWorkspaceGitFileActionRequest): Promise<SystemWorkspaceGitFileActionResult> =>
      systemService.performWorkspaceGitFileAction(
        normalizeSystemWorkspaceGitFileActionRequest(event, request),
      ),
  )

  register(
    IpcChannel.System_SwitchWorkspaceGitBranch,
    async (
      event,
      request: SystemWorkspaceGitSwitchBranchRequest,
    ): Promise<SystemWorkspaceGitSwitchBranchResult> => {
      const normalized = normalizeSystemWorkspaceGitSwitchBranchRequest(event, request)
      return systemService.switchWorkspaceGitBranch(
        normalized.sessionId,
        normalized.branch,
        normalized.create,
        normalized.locale,
      )
    },
  )

  register(
    IpcChannel.System_CreateWorkspaceGitBranch,
    async (
      event,
      request: SystemWorkspaceGitCreateBranchRequest,
    ): Promise<SystemWorkspaceGitCreateBranchResult> => {
      const normalized = normalizeSystemWorkspaceGitCreateBranchRequest(event, request)
      return systemService.createWorkspaceGitBranch(normalized.sessionId, normalized.branch)
    },
  )

  register(
    IpcChannel.System_PerformWorkspaceGitAction,
    async (
      event,
      request: SystemWorkspaceGitActionRequest,
    ): Promise<SystemWorkspaceGitActionResult> => {
      const normalized = normalizeSystemWorkspaceGitActionRequest(event, request)
      return systemService.performWorkspaceGitAction(normalized.sessionId, normalized.action)
    },
  )
}

export { registerGitIpc }
