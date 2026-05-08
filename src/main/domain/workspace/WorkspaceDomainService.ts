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
import { AppError } from '@shared/error'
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
import { WorkspaceMutationCoordinator } from './WorkspaceMutationCoordinator'
import type { WorkspaceMutationCoordinationInfo } from '@shared/types'

const DEFAULT_LIST_LIMIT = 200
const DEFAULT_LIST_MAX_DEPTH = 3

/**
 * 工作区领域服务。
 *
 * 这是工具和 System/Workbench 服务访问工作区能力的统一门面：
 * 文件读取/写入、搜索、代码符号、Git、命令运行、影响分析、验证计划都从这里进。
 * 写操作统一走 WorkspaceFileMutationService，以便记录 file change 快照并支持回滚。
 */
class WorkspaceDomainService {
  /** 文件写入/patch/replace 等带快照的修改服务。 */
  private readonly workspaceFileMutationService: WorkspaceFileMutationService

  constructor(
    /** 文件系统读、删、移动、搜索。 */
    private readonly workspaceFileStore: WorkspaceFileStore,
    /** 命令执行和输出截断。 */
    private readonly workspaceCommandRunner: WorkspaceCommandRunner,
    /** 代码符号、引用、import/export 查询。 */
    private readonly workspaceCodeStore: WorkspaceCodeStore,
    /** Git status/diff/branch/commit/remote 操作。 */
    private readonly workspaceGitStore: WorkspaceGitStore,
    /** 基于代码关系的影响面分析。 */
    private readonly workspaceImpactStore: WorkspaceImpactStore,
    /** 项目信息识别和验证计划建议。 */
    private readonly workspaceProjectStore: WorkspaceProjectStore,
    /** 执行验证计划。 */
    private readonly workspaceVerificationService: WorkspaceVerificationService,
    workspaceFileChangeStore: WorkspaceFileChangeStore,
    private readonly workspaceEditHelper: WorkspaceEditHelper,
    private readonly workspaceMutationCoordinator = new WorkspaceMutationCoordinator()
  ) {
    // 所有会改变文件内容的操作都集中到 mutation service，确保可预览/回滚。
    this.workspaceFileMutationService = new WorkspaceFileMutationService(
      workspaceFileStore,
      workspaceFileChangeStore,
      workspaceEditHelper
    )
  }

  /** 当前执行上下文的工作区根路径。 */
  getRootPath(): string {
    return this.workspaceFileStore.getRootPath()
  }

  /** 列文件树；默认限制深度和数量，防止一次性扫爆大仓库。 */
  async listFiles(options: WorkspaceListOptions = {}): Promise<WorkspaceFileEntry[]> {
    return this.workspaceFileStore.listFiles(
      options.path ?? '.',
      options.recursive ?? false,
      options.maxDepth ?? DEFAULT_LIST_MAX_DEPTH,
      options.limit ?? DEFAULT_LIST_LIMIT
    )
  }

  /** 按 glob/名称查找文件。 */
  async findFiles(options: WorkspaceFindFilesOptions): Promise<WorkspaceFileEntry[]> {
    return this.workspaceFileStore.findFiles(options)
  }

  /** 查找代码符号。 */
  async findSymbols(options?: WorkspaceFindSymbolsOptions): Promise<WorkspaceCodeSymbol[]> {
    return this.workspaceCodeStore.findSymbols(options)
  }

  /** 列出导出符号。 */
  async listExports(
    options?: Omit<WorkspaceFindSymbolsOptions, 'exportedOnly'>
  ): Promise<WorkspaceCodeSymbol[]> {
    return this.workspaceCodeStore.listExports(options)
  }

  /** 查找某个符号/文本引用。 */
  async findReferences(options: WorkspaceFindReferencesOptions): Promise<WorkspaceSearchMatch[]> {
    return this.workspaceCodeStore.findReferences(options)
  }

  /** 查找文件里的 import 记录。 */
  async findImports(options: WorkspaceFindImportsOptions): Promise<WorkspaceImportRecord[]> {
    return this.workspaceCodeStore.findImports(options)
  }

  /** 查找哪些文件 import 了目标模块。 */
  async findImporters(options: WorkspaceFindImportersOptions): Promise<WorkspaceImportRecord[]> {
    return this.workspaceCodeStore.findImporters(options)
  }

  /** 分析改动可能影响到的文件和符号。 */
  async analyzeImpact(options?: WorkspaceAnalyzeImpactOptions): Promise<WorkspaceImpactAnalysis> {
    return this.workspaceImpactStore.analyzeImpact(options)
  }

  /** 识别项目语言、包管理器、脚本等基本信息。 */
  async getProjectInfo(): Promise<WorkspaceProjectInfo> {
    return this.workspaceProjectStore.getProjectInfo()
  }

  /** 根据项目脚本和变更范围建议验证命令。 */
  async suggestVerification(
    options?: WorkspaceSuggestVerificationOptions
  ): Promise<WorkspaceVerificationPlan> {
    return this.workspaceProjectStore.suggestVerification(options)
  }

  /** 执行验证计划。 */
  async runVerificationPlan(
    options?: WorkspaceRunVerificationOptions
  ): Promise<WorkspaceVerificationRunResult> {
    return this.workspaceVerificationService.runVerificationPlan(options)
  }

  /** 读取单个文件，可选行号范围和最大字符数。 */
  async readFile(
    path: string,
    startLine?: number,
    endLine?: number,
    maxChars?: number,
    sessionId?: string | null
  ): Promise<WorkspaceReadFileResult> {
    const result = await this.workspaceFileStore.readFile(path, startLine, endLine, maxChars)
    await this.workspaceMutationCoordinator.recordReads([result.path], sessionId)
    return result
  }

  /** 批量读取文件，适合工具一次拿多个上下文片段。 */
  async readFiles(
    paths: string[],
    startLine?: number,
    endLine?: number,
    maxChars?: number,
    sessionId?: string | null
  ): Promise<WorkspaceReadFileResult[]> {
    const results = await this.workspaceFileStore.readFiles(paths, startLine, endLine, maxChars)
    await this.workspaceMutationCoordinator.recordReads(
      results.map((result) => result.path),
      sessionId
    )
    return results
  }

  /** 在文件内容里搜索。 */
  async searchInFiles(options: WorkspaceSearchOptions): Promise<WorkspaceSearchMatch[]> {
    return this.workspaceFileStore.searchInFiles(options)
  }

  /** Git 工作区状态。 */
  async getGitStatus(): Promise<WorkspaceGitStatusResult> {
    return this.workspaceGitStore.getStatus()
  }

  /** 只列变更文件，常用于 UI 摘要。 */
  async listChangedFiles(): Promise<WorkspaceGitFileStatusEntry[]> {
    return this.workspaceGitStore.listChangedFiles()
  }

  /** 列分支。 */
  async listGitBranches(): Promise<WorkspaceGitBranch[]> {
    return this.workspaceGitStore.listBranches()
  }

  /** 列提交历史。 */
  async listGitCommits(options?: WorkspaceGitLogOptions): Promise<WorkspaceGitLogEntry[]> {
    return this.workspaceGitStore.listCommits(options)
  }

  /** 获取变更行数统计。 */
  async getGitLineStats(): Promise<WorkspaceGitLineStats> {
    return this.workspaceGitStore.getLineStats()
  }

  /** 获取 diff，可按路径/范围限制。 */
  async getGitDiff(options?: WorkspaceGitDiffOptions): Promise<WorkspaceGitDiffResult> {
    return this.workspaceGitStore.getDiff(options)
  }

  /** 对单个文件执行 Git 操作，例如 stage/unstage/restore。 */
  async performGitFileAction(
    path: string,
    action: WorkspaceGitFileAction
  ): Promise<WorkspaceGitFileActionResult> {
    return this.workspaceGitStore.performFileAction(path, action)
  }

  /** 提交全部或指定路径的 Git 变更。 */
  async commitAllGitChanges(
    message?: string,
    paths?: readonly string[]
  ): Promise<WorkspaceGitCommitResult> {
    return this.workspaceGitStore.commitAllChanges(message, paths)
  }

  /** 切换分支，可选创建新分支。 */
  async switchGitBranch(branch: string, options?: { create?: boolean }): Promise<void> {
    return this.workspaceGitStore.switchBranch(branch, options)
  }

  /** 创建分支但不负责 remote 操作。 */
  async createGitBranch(branch: string): Promise<void> {
    return this.workspaceGitStore.createBranch(branch)
  }

  /** 从 remote 更新当前分支。 */
  async updateCurrentGitBranch(): Promise<WorkspaceGitRemoteActionResult> {
    return this.workspaceGitStore.updateCurrentBranch()
  }

  /** 上传当前分支到 remote。 */
  async uploadCurrentGitBranch(): Promise<WorkspaceGitRemoteActionResult> {
    return this.workspaceGitStore.uploadCurrentBranch()
  }

  /** 把某个提交的文件内容恢复到工作树。 */
  async restoreGitCommitToWorkingTree(
    commitSha: string
  ): Promise<WorkspaceGitRestoreResult | null> {
    return this.workspaceGitStore.restoreCommitToWorkingTree(commitSha)
  }

  /** 写文件并记录变更快照。 */
  async writeFile(
    path: string,
    content: string,
    options?: WorkspaceWriteFileOptions,
    sessionId?: string | null
  ): Promise<WorkspaceWriteFileResult> {
    return this.runCoordinatedMutation(
      [path],
      sessionId,
      () => this.workspaceFileMutationService.writeFile(path, content, options),
      false
    )
  }

  /** 删除文件。 */
  async deleteFile(path: string, sessionId?: string | null): Promise<WorkspaceDeleteFileResult> {
    return this.runCoordinatedMutation(
      [path],
      sessionId,
      () => this.workspaceFileStore.deleteFile(path),
      false
    )
  }

  /** 移动或重命名文件。 */
  async moveFile(
    fromPath: string,
    toPath: string,
    overwrite?: boolean,
    sessionId?: string | null
  ): Promise<WorkspaceMoveFileResult> {
    return this.runCoordinatedMutation(
      [fromPath, toPath],
      sessionId,
      () => this.workspaceFileStore.moveFile(fromPath, toPath, overwrite),
      false
    )
  }

  /** 应用 unified diff patch，并记录可回滚快照。 */
  async applyPatch(
    patch: string,
    options?: WorkspaceApplyPatchOptions,
    sessionId?: string | null
  ): Promise<WorkspaceApplyPatchResult> {
    const targetPaths = this.extractPatchTargetPaths(patch)
    return this.runCoordinatedMutation(
      targetPaths,
      sessionId,
      () => this.workspaceFileMutationService.applyPatch(patch, options),
      options?.dryRun === true
    )
  }

  /** 精确替换文本片段。 */
  async replaceText(
    options: WorkspaceReplaceTextOptions,
    sessionId?: string | null
  ): Promise<WorkspaceReplaceTextResult> {
    return this.runCoordinatedMutation(
      [options.path],
      sessionId,
      () => this.workspaceFileMutationService.replaceText(options),
      options.dryRun === true
    )
  }

  /** 按行号替换内容。 */
  async replaceLines(
    options: WorkspaceReplaceLinesOptions,
    sessionId?: string | null
  ): Promise<WorkspaceReplaceLinesResult> {
    return this.runCoordinatedMutation(
      [options.path],
      sessionId,
      () => this.workspaceFileMutationService.replaceLines(options),
      options.dryRun === true
    )
  }

  /** 批量应用多个编辑。 */
  async applyEdits(
    options: WorkspaceApplyEditsOptions,
    sessionId?: string | null
  ): Promise<WorkspaceApplyEditsResult> {
    return this.runCoordinatedMutation(
      options.edits.map((edit) => edit.path),
      sessionId,
      () => this.workspaceFileMutationService.applyEdits(options),
      options.dryRun === true
    )
  }

  /** 运行工作区命令；危险命令是否允许由调用方显式传入。 */
  async runCommand(
    command: string,
    options?: WorkspaceRunCommandOptions,
    allowDangerous?: boolean
  ): Promise<WorkspaceCommandResult> {
    return this.workspaceCommandRunner.runCommand(command, options, allowDangerous)
  }

  /** 读取某次文件变更的预览。 */
  async getFileChangePreview(changeId: string): Promise<SystemFileChangePreviewResult> {
    return this.workspaceFileMutationService.getFileChangePreview(changeId)
  }

  /** 回滚某次文件变更。 */
  async rollbackFileChange(changeId: string): Promise<SystemRollbackFileChangeResult> {
    return this.workspaceFileMutationService.rollbackFileChange(changeId)
  }

  /** 恢复被回滚的文件变更。 */
  async restoreFileChange(changeId: string): Promise<SystemRestoreFileChangeResult> {
    return this.workspaceFileMutationService.restoreFileChange(changeId)
  }

  private async runCoordinatedMutation<T extends object>(
    paths: readonly string[],
    sessionId: string | null | undefined,
    action: () => Promise<T>,
    dryRun: boolean
  ): Promise<T> {
    const absolutePaths = this.resolveMutationPaths(paths)
    if (dryRun) {
      const result = await action()
      await this.workspaceMutationCoordinator.recordReads(absolutePaths, sessionId)
      return result
    }

    const run = await this.workspaceMutationCoordinator.runWithMutation({
      paths: absolutePaths,
      sessionId,
      action,
    })
    return this.attachCoordination(run.result, run.coordination)
  }

  private resolveMutationPaths(paths: readonly string[]): string[] {
    return [...new Set(paths.map((path) => this.workspaceFileStore.resolveModelVisiblePath(path)))]
  }

  private extractPatchTargetPaths(patch: string): string[] {
    return this.workspaceEditHelper.parsePatchDocument(patch).flatMap((filePatch) => {
      if (filePatch.kind === 'update' && filePatch.moveTo && filePatch.moveTo !== filePatch.path) {
        return [filePatch.path, filePatch.moveTo]
      }

      return [filePatch.path]
    })
  }

  private attachCoordination<T extends object>(
    result: T,
    coordination: WorkspaceMutationCoordinationInfo
  ): T {
    if (!coordination.queued) {
      return result
    }

    if (result === null || typeof result !== 'object' || Array.isArray(result)) {
      throw new AppError('VALIDATION', '工作区写操作返回了无法附加并发信息的结果。')
    }

    return {
      ...result,
      coordination,
    }
  }
}

export { WorkspaceDomainService }
