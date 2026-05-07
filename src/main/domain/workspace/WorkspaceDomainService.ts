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
import type {
  WorkspaceEditHelper,
  WorkspacePatchDocumentFile,
} from '../../storage/workspace/utils/WorkspaceEditHelper'
import type { WorkspaceVerificationService } from './WorkspaceVerificationService'
import type { WorkspaceFileChangeStore } from './WorkspaceFileChangeStore'

const DEFAULT_LIST_LIMIT = 200
const DEFAULT_LIST_MAX_DEPTH = 3

class WorkspaceDomainService {
  constructor(
    private readonly workspaceFileStore: WorkspaceFileStore,
    private readonly workspaceCommandRunner: WorkspaceCommandRunner,
    private readonly workspaceCodeStore: WorkspaceCodeStore,
    private readonly workspaceGitStore: WorkspaceGitStore,
    private readonly workspaceImpactStore: WorkspaceImpactStore,
    private readonly workspaceProjectStore: WorkspaceProjectStore,
    private readonly workspaceVerificationService: WorkspaceVerificationService,
    private readonly workspaceFileChangeStore: WorkspaceFileChangeStore,
    private readonly workspaceEditHelper: WorkspaceEditHelper
  ) {}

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
    const previousFile = await this.readFileIfExists(path)
    const previousContent = previousFile?.content ?? null

    if (typeof previousContent === 'string' && previousContent === content) {
      return {
        path: previousFile?.path ?? path,
        bytes: Buffer.byteLength(content, 'utf-8'),
        created: false,
        changed: false,
        message: '文件内容与写入内容完全一致，未产生实际变化。',
        change: this.buildFileChangeDescriptor({
          path: previousFile?.path ?? path,
          created: false,
          beforeContent: previousContent,
          afterContent: content,
        }),
      }
    }

    const result = await this.workspaceFileStore.writeFile(path, content, options)

    return {
      ...result,
      changed: true,
      change: this.buildFileChangeDescriptor({
        path: result.path,
        created: result.created,
        beforeContent: result.created ? (previousContent ?? '') : previousContent,
        afterContent: content,
      }),
    }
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
    const filePatches = this.workspaceEditHelper.parsePatchDocument(patch)
    const previewInputs = await Promise.all(
      filePatches.map((filePatch) => this.buildPatchPreviewInput(filePatch))
    )
    const result = await this.workspaceFileStore.applyPatch(patch, options)
    if (options?.dryRun) {
      return {
        ...result,
        change: null,
        files: result.files?.map((file) => ({ ...file, change: null })),
      }
    }

    const files = await Promise.all(
      (result.files ?? []).map(async (file, index) => {
        const previewInput = previewInputs[index]
        const afterContent = previewInput
          ? await this.readTextContentIfExists(file.toPath ?? file.path)
          : null

        return {
          ...file,
          change: previewInput
            ? this.buildFileChangeDescriptor({
                path: file.toPath ?? file.path,
                created: previewInput.created,
                beforeContent: previewInput.beforeContent,
                afterContent,
              })
            : null,
        }
      })
    )
    const primaryChange = files.find((file) => file.change)?.change ?? null

    return {
      ...result,
      files,
      change: primaryChange,
    }
  }

  async replaceText(options: WorkspaceReplaceTextOptions): Promise<WorkspaceReplaceTextResult> {
    const beforeContent = options.dryRun ? null : await this.readTextContentIfExists(options.path)
    const result = await this.workspaceFileStore.replaceText(options)
    if (options.dryRun) {
      return {
        ...result,
        change: null,
      }
    }

    const afterContent = await this.readTextContentIfExists(result.path)
    return {
      ...result,
      change: this.buildFileChangeDescriptor({
        path: result.path,
        created: false,
        beforeContent,
        afterContent,
      }),
    }
  }

  async replaceLines(options: WorkspaceReplaceLinesOptions): Promise<WorkspaceReplaceLinesResult> {
    const beforeContent = options.dryRun ? null : await this.readTextContentIfExists(options.path)
    const result = await this.workspaceFileStore.replaceLines(options)
    if (options.dryRun) {
      return {
        ...result,
        change: null,
      }
    }

    const afterContent = await this.readTextContentIfExists(result.path)
    return {
      ...result,
      change: this.buildFileChangeDescriptor({
        path: result.path,
        created: false,
        beforeContent,
        afterContent,
      }),
    }
  }

  async applyEdits(options: WorkspaceApplyEditsOptions): Promise<WorkspaceApplyEditsResult> {
    const beforeContents = new Map<string, string | null>()
    if (!options.dryRun) {
      for (const edit of options.edits) {
        const beforeFile = await this.workspaceFileStore.readFile(edit.path)
        if (beforeContents.has(beforeFile.path)) {
          continue
        }
        beforeContents.set(beforeFile.path, beforeFile.content)
      }
    }

    const result = await this.workspaceFileStore.applyEdits(options)
    if (options.dryRun) {
      return {
        ...result,
        files: result.files.map((file) => ({ ...file, change: null })),
      }
    }

    return {
      ...result,
      files: await Promise.all(
        result.files.map(async (file) => {
          const beforeContent = beforeContents.get(file.path) ?? null
          const afterContent = await this.readTextContentIfExists(file.path)
          return {
            ...file,
            change: this.buildFileChangeDescriptor({
              path: file.path,
              created: false,
              beforeContent,
              afterContent,
            }),
          }
        })
      ),
    }
  }

  async runCommand(
    command: string,
    options?: WorkspaceRunCommandOptions,
    allowDangerous?: boolean
  ): Promise<WorkspaceCommandResult> {
    return this.workspaceCommandRunner.runCommand(command, options, allowDangerous)
  }

  async getFileChangePreview(changeId: string): Promise<SystemFileChangePreviewResult> {
    const preview = this.workspaceFileChangeStore.getPreview(changeId)
    if (!preview) {
      throw new AppError('NOT_FOUND', '变更预览不存在，可能已经失效。')
    }

    const currentContent = await this.readTextContentIfExists(preview.path)
    const currentMatchesBefore =
      (!preview.created && currentContent === preview.beforeContent) ||
      (preview.created && currentContent === null)

    if (currentMatchesBefore) {
      this.workspaceFileChangeStore.markRolledBack(changeId)
      return {
        ...preview,
        rolledBack: true,
      }
    }

    if (currentContent === preview.afterContent) {
      this.workspaceFileChangeStore.markRestored(changeId)
      return {
        ...preview,
        rolledBack: false,
      }
    }

    return preview
  }

  async rollbackFileChange(changeId: string): Promise<SystemRollbackFileChangeResult> {
    const snapshot = this.workspaceFileChangeStore.getSnapshot(changeId)
    if (!snapshot) {
      throw new AppError('NOT_FOUND', '找不到这次修改的回退快照。')
    }

    const currentContent = await this.readTextContentIfExists(snapshot.path)

    if (
      (!snapshot.created && currentContent === snapshot.beforeContent) ||
      (snapshot.created && currentContent === null)
    ) {
      this.workspaceFileChangeStore.markRolledBack(changeId)
      return {
        changeId: snapshot.changeId,
        path: snapshot.path,
        rolledBack: true,
        alreadyRolledBack: true,
      }
    }

    if (currentContent !== snapshot.afterContent) {
      throw new AppError(
        'VALIDATION',
        '文件在这次修改之后又发生了变化，无法安全回退。请先检查当前内容。'
      )
    }

    if (snapshot.created) {
      await this.workspaceFileStore.deleteFile(snapshot.path)
    } else {
      await this.workspaceFileStore.writeFile(snapshot.path, snapshot.beforeContent)
    }

    this.workspaceFileChangeStore.markRolledBack(changeId)
    return {
      changeId: snapshot.changeId,
      path: snapshot.path,
      rolledBack: true,
      alreadyRolledBack: false,
    }
  }

  async restoreFileChange(changeId: string): Promise<SystemRestoreFileChangeResult> {
    const snapshot = this.workspaceFileChangeStore.getSnapshot(changeId)
    if (!snapshot) {
      throw new AppError('NOT_FOUND', '找不到这次修改的恢复快照。')
    }

    const currentContent = await this.readTextContentIfExists(snapshot.path)

    if (currentContent === snapshot.afterContent) {
      this.workspaceFileChangeStore.markRestored(changeId)
      return {
        changeId: snapshot.changeId,
        path: snapshot.path,
        rolledBack: false,
        alreadyRestored: true,
      }
    }

    if (snapshot.created) {
      if (currentContent !== null) {
        throw new AppError(
          'VALIDATION',
          '文件在撤销之后又发生了变化，无法安全恢复。请先检查当前内容。'
        )
      }

      await this.workspaceFileStore.writeFile(snapshot.path, snapshot.afterContent)
    } else {
      if (currentContent !== snapshot.beforeContent) {
        throw new AppError(
          'VALIDATION',
          '文件在撤销之后又发生了变化，无法安全恢复。请先检查当前内容。'
        )
      }

      await this.workspaceFileStore.writeFile(snapshot.path, snapshot.afterContent)
    }

    this.workspaceFileChangeStore.markRestored(changeId)
    return {
      changeId: snapshot.changeId,
      path: snapshot.path,
      rolledBack: false,
      alreadyRestored: false,
    }
  }

  private buildFileChangeDescriptor(input: {
    path: string
    created: boolean
    beforeContent: string | null
    afterContent: string | null
  }) {
    if (typeof input.beforeContent !== 'string' || typeof input.afterContent !== 'string') {
      return null
    }

    return this.workspaceFileChangeStore.capture({
      path: input.path,
      created: input.created,
      beforeContent: input.beforeContent,
      afterContent: input.afterContent,
    })
  }

  private async buildPatchPreviewInput(filePatch: WorkspacePatchDocumentFile | null): Promise<{
    path: string
    created: boolean
    beforeContent: string
  } | null> {
    if (!filePatch) {
      return null
    }

    if (filePatch.kind === 'add') {
      return {
        path: filePatch.path,
        created: true,
        beforeContent: '',
      }
    }

    if (filePatch.kind === 'update' && !filePatch.moveTo) {
      const beforeContent = await this.readTextContentIfExists(filePatch.path)
      if (typeof beforeContent !== 'string') {
        return null
      }

      return {
        path: filePatch.path,
        created: false,
        beforeContent,
      }
    }

    return null
  }

  private async readTextContentIfExists(path: string): Promise<string | null> {
    const file = await this.readFileIfExists(path)
    return file?.content ?? null
  }

  private async readFileIfExists(path: string): Promise<WorkspaceReadFileResult | null> {
    try {
      const file = await this.workspaceFileStore.readFile(path)
      return file
    } catch (error) {
      const appError = AppError.from(error)

      if (
        appError.code === 'VALIDATION' ||
        (typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          (error as { code?: string }).code === 'ENOENT')
      ) {
        return null
      }

      throw error
    }
  }
}

export { WorkspaceDomainService }
