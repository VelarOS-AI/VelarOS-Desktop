import type { DesktopProjectRescanResult } from '@velaros/ipc'
import type {
  DesktopProjectFileChangePreviewResult,
  DesktopProjectFileChangeRequest,
  DesktopProjectFileRestoreResult,
  DesktopProjectFileRollbackResult,
  DesktopProjectGitCommitMessageRequest,
  DesktopProjectGitCommitMessageResult,
  DesktopProjectGitCommitRequest,
  DesktopProjectGitCommitResult,
  DesktopProjectGitCreateBranchRequest,
  DesktopProjectGitCreateBranchResult,
  DesktopProjectGitDiffRequest,
  DesktopProjectGitDiffResult,
  DesktopProjectGitFileActionRequest,
  DesktopProjectGitFileActionResult,
  DesktopProjectGitFileAtCommitRequest,
  DesktopProjectGitFileAtCommitResult,
  DesktopProjectGitInitializeRepositoryResult,
  DesktopProjectGitLineStatsSnapshot,
  DesktopProjectGitLogRequest,
  DesktopProjectGitLogResult,
  DesktopProjectGitRemoteActionRequest,
  DesktopProjectGitRemoteActionResult,
  DesktopProjectGitSummariesResult,
  DesktopProjectGitSummary,
  DesktopProjectGitSummaryAtPathRequest,
  DesktopProjectGitSwitchBranchRequest,
  DesktopProjectGitSwitchBranchResult,
  DesktopSessionRequest,
} from '@velaros/ipc'
import type {
  DesktopProjectCheckpointCaptureRequest,
  DesktopProjectCheckpointCaptureResult,
  DesktopProjectCheckpointDeleteRequest,
  DesktopProjectCheckpointDiffRequest,
  DesktopProjectCheckpointDiffResult,
  DesktopProjectCheckpointPathRestoreRequest,
  DesktopProjectCheckpointPathRestoreResult,
  DesktopProjectCheckpointRestoreRequest,
  DesktopProjectCheckpointRestoreResult,
  DesktopProjectRunChangesCaptureRequest,
  DesktopProjectRunChangesCaptureResult,
} from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'
import { IpcEndpoint } from '@main/platform/adapters/ipc'
import { withResolvedDesktopSession } from '@main/platform/adapters/windows/native'
import type { WorkspaceRootServiceApi } from '@main/platform/application/services/WorkspaceRootService'
import type { WorkspaceDomainService } from './domain'
import type { ProjectDiscoveryService } from './project/ProjectDiscovery'
import type { ProjectGitService } from './project/ProjectGitService'

export class ProjectWorkspaceIpc extends IpcEndpoint {
  constructor(
    private readonly domain: WorkspaceDomainService,
    private readonly roots: WorkspaceRootServiceApi,
    private readonly discovery: ProjectDiscoveryService,
    private readonly git: ProjectGitService
  ) {
    super()
  }
  protected registerHandlers(): void {
    this.handleResult(
      IpcChannel.Project_RescanDiscovery,
      (
        event,
        request?: LooseOptional<DesktopSessionRequest>
      ): Promise<DesktopProjectRescanResult> =>
        this.discovery.rescan(withResolvedDesktopSession(event, request || undefined).sessionId)
    )
    this.handleResult(
      IpcChannel.Project_GetFileChangePreview,
      (
        event,
        request: DesktopProjectFileChangeRequest
      ): Promise<DesktopProjectFileChangePreviewResult> => {
        const normalized = withResolvedDesktopSession(event, request)
        return this.roots.runWithSessionContext(normalized.sessionId, () =>
          this.domain.getFileChangePreview(normalized.changeId, normalized.path)
        )
      }
    )
    this.handleResult(
      IpcChannel.Project_RollbackFileChange,
      (
        event,
        request: DesktopProjectFileChangeRequest
      ): Promise<DesktopProjectFileRollbackResult> => {
        const normalized = withResolvedDesktopSession(event, request)
        return this.roots.runWithSessionContext(normalized.sessionId, () =>
          this.domain.rollbackFileChange(normalized.changeId, normalized.path)
        )
      }
    )
    this.handleResult(
      IpcChannel.Project_RestoreFileChange,
      (
        event,
        request: DesktopProjectFileChangeRequest
      ): Promise<DesktopProjectFileRestoreResult> => {
        const normalized = withResolvedDesktopSession(event, request)
        return this.roots.runWithSessionContext(normalized.sessionId, () =>
          this.domain.restoreFileChange(normalized.changeId, normalized.path)
        )
      }
    )
    this.handleResult(
      IpcChannel.Project_CaptureCheckpoint,
      (
        event,
        request: DesktopProjectCheckpointCaptureRequest
      ): Promise<DesktopProjectCheckpointCaptureResult> => {
        const normalized = withResolvedDesktopSession(event, request)
        return this.roots.runWithSessionContext(normalized.sessionId, () =>
          this.domain.captureProjectCheckpoint(normalized)
        )
      }
    )
    this.handleResult(
      IpcChannel.Project_RestoreCheckpoint,
      (
        event,
        request: DesktopProjectCheckpointRestoreRequest
      ): Promise<DesktopProjectCheckpointRestoreResult> => {
        const normalized = withResolvedDesktopSession(event, request)
        return this.roots.runWithSessionContext(normalized.sessionId, () =>
          this.domain.restoreProjectCheckpoint(normalized.snapshot)
        )
      }
    )
    this.handleResult(
      IpcChannel.Project_DiffCheckpoint,
      (
        event,
        request: DesktopProjectCheckpointDiffRequest
      ): Promise<DesktopProjectCheckpointDiffResult> => {
        const normalized = withResolvedDesktopSession(event, request)
        return this.roots.runWithSessionContext(normalized.sessionId, () =>
          this.domain.diffProjectCheckpoint({
            before: normalized.before,
            after: normalized.after,
          })
        )
      }
    )
    this.handleResult(
      IpcChannel.Project_DeleteCheckpoint,
      (event, request: DesktopProjectCheckpointDeleteRequest): Promise<void> => {
        const normalized = withResolvedDesktopSession(event, request)
        return this.roots.runWithSessionContext(normalized.sessionId, () =>
          this.domain.deleteProjectCheckpoint(normalized)
        )
      }
    )
    this.handleResult(
      IpcChannel.Project_CaptureRunChanges,
      (
        event,
        request: DesktopProjectRunChangesCaptureRequest
      ): Promise<DesktopProjectRunChangesCaptureResult> => {
        const normalized = withResolvedDesktopSession(event, request)
        return this.roots.runWithSessionContext(normalized.sessionId, () =>
          this.domain.captureProjectRunChanges(normalized)
        )
      }
    )
    this.handleResult(
      IpcChannel.Project_RestoreCheckpointPaths,
      (
        event,
        request: DesktopProjectCheckpointPathRestoreRequest
      ): Promise<DesktopProjectCheckpointPathRestoreResult> => {
        const normalized = withResolvedDesktopSession(event, request)
        return this.roots.runWithSessionContext(normalized.sessionId, () =>
          this.domain.restoreProjectCheckpointPaths(normalized)
        )
      }
    )
    this.handleResult(
      IpcChannel.Project_GetGitSummary,
      (event, request?: DesktopSessionRequest): Promise<DesktopProjectGitSummary> =>
        this.git.getProjectGitSummary(withResolvedDesktopSession(event, request).sessionId)
    )
    this.handleResult(
      IpcChannel.Project_GetGitSummaryAtPath,
      (
        event,
        request: DesktopProjectGitSummaryAtPathRequest
      ): Promise<DesktopProjectGitSummary> => {
        const { rootPath, ...normalized } = withResolvedDesktopSession(event, request)
        return this.git.getProjectGitSummaryAtPath(normalized.sessionId, rootPath || '')
      }
    )
    this.handleResult(
      IpcChannel.Project_GetGitSummaries,
      (event, request?: DesktopSessionRequest): Promise<DesktopProjectGitSummariesResult> =>
        this.git.getProjectGitSummaries(withResolvedDesktopSession(event, request).sessionId)
    )
    this.handleResult(
      IpcChannel.Project_GetGitLineStats,
      (event, request?: DesktopSessionRequest): Promise<DesktopProjectGitLineStatsSnapshot> =>
        this.git.getProjectGitLineStats(withResolvedDesktopSession(event, request).sessionId)
    )
    this.handleResult(
      IpcChannel.Project_GetGitDiff,
      (event, request: DesktopProjectGitDiffRequest): Promise<DesktopProjectGitDiffResult> =>
        this.git.getProjectGitDiff(withResolvedDesktopSession(event, request))
    )
    this.handleResult(
      IpcChannel.Project_GetGitFileAtCommit,
      (
        event,
        request: DesktopProjectGitFileAtCommitRequest
      ): Promise<DesktopProjectGitFileAtCommitResult> =>
        this.git.getProjectGitFileAtCommit(withResolvedDesktopSession(event, request))
    )
    this.handleResult(
      IpcChannel.Project_GetGitLog,
      (event, request: DesktopProjectGitLogRequest): Promise<DesktopProjectGitLogResult> =>
        this.git.getProjectGitLog(withResolvedDesktopSession(event, request))
    )
    this.handleResult(
      IpcChannel.Project_GenerateGitCommitMessage,
      (
        event,
        request: DesktopProjectGitCommitMessageRequest
      ): Promise<DesktopProjectGitCommitMessageResult> =>
        this.git.getProjectGitCommitMessage(withResolvedDesktopSession(event, request))
    )
    this.handleResult(
      IpcChannel.Project_CommitGitChanges,
      async (
        event,
        request?: DesktopProjectGitCommitRequest
      ): Promise<DesktopProjectGitCommitResult> => {
        const normalized = withResolvedDesktopSession<DesktopProjectGitCommitRequest>(
          event,
          request
        )
        return this.git.commitProjectGitChanges(
          normalized.sessionId,
          normalized.locale,
          normalized.message,
          normalized.paths
        )
      }
    )
    this.handleResult(
      IpcChannel.Project_PerformGitFileAction,
      (
        event,
        request: DesktopProjectGitFileActionRequest
      ): Promise<DesktopProjectGitFileActionResult> =>
        this.git.performProjectGitFileAction(withResolvedDesktopSession(event, request))
    )
    this.handleResult(
      IpcChannel.Project_InitializeGitRepository,
      (
        event,
        request?: DesktopSessionRequest
      ): Promise<DesktopProjectGitInitializeRepositoryResult> =>
        this.git.initializeProjectGitRepository(
          withResolvedDesktopSession(event, request).sessionId
        )
    )
    this.handleResult(
      IpcChannel.Project_SwitchGitBranch,
      async (
        event,
        request: DesktopProjectGitSwitchBranchRequest
      ): Promise<DesktopProjectGitSwitchBranchResult> => {
        const normalized = withResolvedDesktopSession(event, request)
        return this.git.switchProjectGitBranch(
          normalized.sessionId,
          normalized.branch,
          normalized.create,
          normalized.startPoint,
          normalized.locale
        )
      }
    )
    this.handleResult(
      IpcChannel.Project_CreateGitBranch,
      async (
        event,
        request: DesktopProjectGitCreateBranchRequest
      ): Promise<DesktopProjectGitCreateBranchResult> => {
        const normalized = withResolvedDesktopSession(event, request)
        return this.git.createProjectGitBranch(normalized.sessionId, normalized.branch)
      }
    )
    this.handleResult(
      IpcChannel.Project_PerformGitRemoteAction,
      async (
        event,
        request: DesktopProjectGitRemoteActionRequest
      ): Promise<DesktopProjectGitRemoteActionResult> => {
        const normalized = withResolvedDesktopSession(event, request)
        return this.git.performProjectGitRemoteAction(normalized.sessionId, normalized.action, {
          githubToken: normalized.githubToken,
          privateKeyPath: normalized.privateKeyPath,
        })
      }
    )
  }
}
