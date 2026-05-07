import type {
  SystemFileChangePreviewResult,
  SystemRollbackFileChangeResult,
  SystemRestoreFileChangeResult,
  WorkspaceAnalyzeImpactOptions,
  WorkspaceApplyEditsOptions,
  WorkspaceApplyEditsResult,
  WorkspaceApplyPatchOptions,
  WorkspaceApplyPatchResult,
  WorkspaceCodeSymbol,
  WorkspaceCommandResult,
  WorkspaceDeleteFileResult,
  WorkspaceFindFilesOptions,
  WorkspaceFindImportersOptions,
  WorkspaceFindImportsOptions,
  WorkspaceFindReferencesOptions,
  WorkspaceFindSymbolsOptions,
  WorkspaceFileEntry,
  WorkspaceGitBranch,
  WorkspaceGitCommitResult,
  WorkspaceGitDiffOptions,
  WorkspaceGitDiffResult,
  WorkspaceGitFileAction,
  WorkspaceGitFileActionResult,
  WorkspaceGitFileStatusEntry,
  WorkspaceGitLineStats,
  WorkspaceGitLogEntry,
  WorkspaceGitLogOptions,
  WorkspaceGitRemoteActionResult,
  WorkspaceGitRestoreResult,
  WorkspaceGitStatusResult,
  WorkspaceImpactAnalysis,
  WorkspaceImportRecord,
  WorkspaceListOptions,
  WorkspaceMoveFileResult,
  WorkspaceProjectInfo,
  WorkspaceReadFileResult,
  WorkspaceReplaceLinesOptions,
  WorkspaceReplaceLinesResult,
  WorkspaceReplaceTextOptions,
  WorkspaceReplaceTextResult,
  WorkspaceRunCommandOptions,
  WorkspaceSearchMatch,
  WorkspaceSearchOptions,
  WorkspaceSuggestVerificationOptions,
  WorkspaceVerificationPlan,
  WorkspaceRunVerificationOptions,
  WorkspaceVerificationRunResult,
  WorkspaceWriteFileOptions,
  WorkspaceWriteFileResult,
} from '@shared/types'
import type { WorkspaceCommandRunner } from '../../storage/workspace/WorkspaceCommandRunner'
import type { WorkspaceCodeStore } from '../../storage/workspace/WorkspaceCodeStore'
import type { WorkspaceFileStore } from '../../storage/workspace/WorkspaceFileStore'
import type { WorkspaceGitStore } from '../../storage/workspace/WorkspaceGitStore'
import type { WorkspaceImpactStore } from '../../storage/workspace/WorkspaceImpactStore'
import type { WorkspaceProjectStore } from '../../storage/workspace/WorkspaceProjectStore'
import type { WorkspaceEditHelper } from '../../storage/workspace/utils/WorkspaceEditHelper'
import type { WorkspaceVerificationService } from './WorkspaceVerificationService'
import type { WorkspaceFileChangeStore } from './WorkspaceFileChangeStore'
import { WorkspaceFileMutationService } from './WorkspaceFileMutationService'

const DEFAULT_LIST_LIMIT = 200
const DEFAULT_LIST_MAX_DEPTH = 3

class WorkspaceDomainService {
  private readonly workspaceFileMutationService: WorkspaceFileMutationService

  constructor(
    private readonly workspaceFileStore: WorkspaceFileStore,
    private readonly workspaceCommandRunner: WorkspaceCommandRunner,
    private readonly workspaceCodeStore: WorkspaceCodeStore,
    private readonly workspaceGitStore: WorkspaceGitStore,
    private readonly workspaceImpactStore: WorkspaceImpactStore,
    private readonly workspaceProjectStore: WorkspaceProjectStore,
    private readonly workspaceVerificationService: WorkspaceVerificationService,
    workspaceFileChangeStore: WorkspaceFileChangeStore,
    workspaceEditHelper: WorkspaceEditHelper
  ) {
    this.workspaceFileMutationService = new WorkspaceFileMutationService(
      workspaceFileStore,
      workspaceFileChangeStore,
      workspaceEditHelper
    )
  }

  getRootPath(): string {
    return this.workspaceFileStore.getRootPath()
  }

  async listFiles(options: WorkspaceListOptions = {}): Promise<WorkspaceFileEntry[]> {
    return this.workspaceFileStore.listFiles(
      options.path ?? '.',
      options.recursive ?? false,
      options.maxDepth ?? DEFAULT_LIST_MAX_DEPTH,
      options.limit ?? DEFAULT_LIST_LIMIT
    )
  }

  async findFiles(options: WorkspaceFindFilesOptions): Promise<WorkspaceFileEntry[]> {
    return this.workspaceFileStore.findFiles(options)
  }

  async findSymbols(options?: WorkspaceFindSymbolsOptions): Promise<WorkspaceCodeSymbol[]> {
    return this.workspaceCodeStore.findSymbols(options)
  }

  async listExports(
    options?: Omit<WorkspaceFindSymbolsOptions, 'exportedOnly'>
  ): Promise<WorkspaceCodeSymbol[]> {
    return this.workspaceCodeStore.listExports(options)
  }

  async findReferences(options: WorkspaceFindReferencesOptions): Promise<WorkspaceSearchMatch[]> {
    return this.workspaceCodeStore.findReferences(options)
  }

  async findImports(options: WorkspaceFindImportsOptions): Promise<WorkspaceImportRecord[]> {
    return this.workspaceCodeStore.findImports(options)
  }

  async findImporters(options: WorkspaceFindImportersOptions): Promise<WorkspaceImportRecord[]> {
    return this.workspaceCodeStore.findImporters(options)
  }

  async analyzeImpact(options?: WorkspaceAnalyzeImpactOptions): Promise<WorkspaceImpactAnalysis> {
    return this.workspaceImpactStore.analyzeImpact(options)
  }

  async getProjectInfo(): Promise<WorkspaceProjectInfo> {
    return this.workspaceProjectStore.getProjectInfo()
  }

  async suggestVerification(
    options?: WorkspaceSuggestVerificationOptions
  ): Promise<WorkspaceVerificationPlan> {
    return this.workspaceProjectStore.suggestVerification(options)
  }

  async runVerificationPlan(
    options?: WorkspaceRunVerificationOptions
  ): Promise<WorkspaceVerificationRunResult> {
    return this.workspaceVerificationService.runVerificationPlan(options)
  }

  async readFile(
    path: string,
    startLine?: number,
    endLine?: number,
    maxChars?: number
  ): Promise<WorkspaceReadFileResult> {
    return this.workspaceFileStore.readFile(path, startLine, endLine, maxChars)
  }

  async readFiles(
    paths: string[],
    startLine?: number,
    endLine?: number,
    maxChars?: number
  ): Promise<WorkspaceReadFileResult[]> {
    return this.workspaceFileStore.readFiles(paths, startLine, endLine, maxChars)
  }

  async searchInFiles(options: WorkspaceSearchOptions): Promise<WorkspaceSearchMatch[]> {
    return this.workspaceFileStore.searchInFiles(options)
  }

  async getGitStatus(): Promise<WorkspaceGitStatusResult> {
    return this.workspaceGitStore.getStatus()
  }

  async listChangedFiles(): Promise<WorkspaceGitFileStatusEntry[]> {
    return this.workspaceGitStore.listChangedFiles()
  }

  async listGitBranches(): Promise<WorkspaceGitBranch[]> {
    return this.workspaceGitStore.listBranches()
  }

  async listGitCommits(options?: WorkspaceGitLogOptions): Promise<WorkspaceGitLogEntry[]> {
    return this.workspaceGitStore.listCommits(options)
  }

  async getGitLineStats(): Promise<WorkspaceGitLineStats> {
    return this.workspaceGitStore.getLineStats()
  }

  async getGitDiff(options?: WorkspaceGitDiffOptions): Promise<WorkspaceGitDiffResult> {
    return this.workspaceGitStore.getDiff(options)
  }

  async performGitFileAction(
    path: string,
    action: WorkspaceGitFileAction
  ): Promise<WorkspaceGitFileActionResult> {
    return this.workspaceGitStore.performFileAction(path, action)
  }

  async commitAllGitChanges(
    message?: string,
    paths?: readonly string[]
  ): Promise<WorkspaceGitCommitResult> {
    return this.workspaceGitStore.commitAllChanges(message, paths)
  }

  async switchGitBranch(branch: string, options?: { create?: boolean }): Promise<void> {
    return this.workspaceGitStore.switchBranch(branch, options)
  }

  async createGitBranch(branch: string): Promise<void> {
    return this.workspaceGitStore.createBranch(branch)
  }

  async updateCurrentGitBranch(): Promise<WorkspaceGitRemoteActionResult> {
    return this.workspaceGitStore.updateCurrentBranch()
  }

  async uploadCurrentGitBranch(): Promise<WorkspaceGitRemoteActionResult> {
    return this.workspaceGitStore.uploadCurrentBranch()
  }

  async restoreGitCommitToWorkingTree(
    commitSha: string
  ): Promise<WorkspaceGitRestoreResult | null> {
    return this.workspaceGitStore.restoreCommitToWorkingTree(commitSha)
  }

  async writeFile(
    path: string,
    content: string,
    options?: WorkspaceWriteFileOptions
  ): Promise<WorkspaceWriteFileResult> {
    return this.workspaceFileMutationService.writeFile(path, content, options)
  }

  async deleteFile(path: string): Promise<WorkspaceDeleteFileResult> {
    return this.workspaceFileStore.deleteFile(path)
  }

  async moveFile(
    fromPath: string,
    toPath: string,
    overwrite?: boolean
  ): Promise<WorkspaceMoveFileResult> {
    return this.workspaceFileStore.moveFile(fromPath, toPath, overwrite)
  }

  async applyPatch(
    patch: string,
    options?: WorkspaceApplyPatchOptions
  ): Promise<WorkspaceApplyPatchResult> {
    return this.workspaceFileMutationService.applyPatch(patch, options)
  }

  async replaceText(options: WorkspaceReplaceTextOptions): Promise<WorkspaceReplaceTextResult> {
    return this.workspaceFileMutationService.replaceText(options)
  }

  async replaceLines(options: WorkspaceReplaceLinesOptions): Promise<WorkspaceReplaceLinesResult> {
    return this.workspaceFileMutationService.replaceLines(options)
  }

  async applyEdits(options: WorkspaceApplyEditsOptions): Promise<WorkspaceApplyEditsResult> {
    return this.workspaceFileMutationService.applyEdits(options)
  }

  async runCommand(
    command: string,
    options?: WorkspaceRunCommandOptions,
    allowDangerous?: boolean
  ): Promise<WorkspaceCommandResult> {
    return this.workspaceCommandRunner.runCommand(command, options, allowDangerous)
  }

  async getFileChangePreview(changeId: string): Promise<SystemFileChangePreviewResult> {
    return this.workspaceFileMutationService.getFileChangePreview(changeId)
  }

  async rollbackFileChange(changeId: string): Promise<SystemRollbackFileChangeResult> {
    return this.workspaceFileMutationService.rollbackFileChange(changeId)
  }

  async restoreFileChange(changeId: string): Promise<SystemRestoreFileChangeResult> {
    return this.workspaceFileMutationService.restoreFileChange(changeId)
  }
}

export { WorkspaceDomainService }
