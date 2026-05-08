import { AppError } from '@shared/error'
import type {
  SystemFileChangePreviewResult,
  SystemRollbackFileChangeResult,
  SystemRestoreFileChangeResult,
  WorkspaceApplyEditsOptions,
  WorkspaceApplyEditsResult,
  WorkspaceApplyPatchOptions,
  WorkspaceApplyPatchResult,
  WorkspaceReadFileResult,
  WorkspaceReplaceLinesOptions,
  WorkspaceReplaceLinesResult,
  WorkspaceReplaceTextOptions,
  WorkspaceReplaceTextResult,
  WorkspaceWriteFileOptions,
  WorkspaceWriteFileResult,
} from '@shared/types'
import type { WorkspaceFileStore } from '../../storage/workspace/WorkspaceFileStore'
import type {
  WorkspaceEditHelper,
  WorkspacePatchDocumentFile,
} from '../../storage/workspace/utils/WorkspaceEditHelper'
import type { WorkspaceFileChangeStore } from './WorkspaceFileChangeStore'

/**
 * 工作区文件变更服务。
 *
 * 相比底层 WorkspaceFileStore，这里会在写入前后捕获内容快照，
 * 生成可预览、可回退、可恢复的 changeId，给 UI 的“撤销这次工具修改”能力使用。
 */
class WorkspaceFileMutationService {
  constructor(
    private readonly workspaceFileStore: WorkspaceFileStore,
    private readonly workspaceFileChangeStore: WorkspaceFileChangeStore,
    private readonly workspaceEditHelper: WorkspaceEditHelper
  ) {}

  /**
   * 写入文件并记录变更快照。
   *
   * 如果内容完全没变，会直接返回 changed=false，但仍构造描述信息让调用方知道这是一次空操作。
   */
  async writeFile(
    path: string,
    content: string,
    options?: WorkspaceWriteFileOptions
  ): Promise<WorkspaceWriteFileResult> {
    const previousFile = await this.readFileIfExists(path)
    const previousContent = previousFile?.content ?? null

    // 相同内容不落盘，避免制造无意义的 Git diff 和回退快照。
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

  /**
   * 应用 patch 并为每个受影响文件补上变更快照。
   *
   * patch 真正执行前先解析一次文件列表，用于记录 beforeContent；
   * 执行后再读 afterContent，最后拼出可撤销的 change 描述。
   */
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
      // dryRun 不产生磁盘变更，也就不能生成可回退快照。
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

  /** 替换文本并记录替换前后的整文件快照。 */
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

  /** 替换行区间并记录替换前后的整文件快照。 */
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

  /**
   * 批量编辑多个文件。
   *
   * beforeContents 以绝对路径去重保存，避免同一文件多次编辑时只记录中间态；
   * 真正写完后再逐文件读取 afterContent 并挂回 change 描述。
   */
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

  /**
   * 获取某次文件变更预览。
   *
   * 同时会检测当前磁盘内容：如果已经等于 beforeContent，就标记为已回退；
   * 如果等于 afterContent，则标记为已恢复，保证 UI 状态和真实文件一致。
   */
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

  /**
   * 回退一次文件变更。
   *
   * 只有当前内容仍等于这次变更的 afterContent 时才允许回退，
   * 否则说明用户或后续工具又改过文件，直接拒绝以避免覆盖新改动。
   */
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

    // 新建文件的回退是删除文件；修改文件的回退是写回 beforeContent。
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

  /**
   * 恢复一次已经回退的文件变更。
   *
   * 恢复同样要求当前内容仍处在可预期状态：新建文件应不存在，修改文件应等于 beforeContent。
   */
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

  /** 只有 before/after 都是文本时才捕获快照，二进制或读取失败场景返回 null。 */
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

  /**
   * 为 patch 的单个文件动作准备 beforeContent。
   *
   * 目前只对新增和普通更新生成快照；移动/复杂情况如果无法安全定位前态，就返回 null。
   */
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

  /** 读取文本内容，文件不存在或不是可读文本时返回 null。 */
  private async readTextContentIfExists(path: string): Promise<string | null> {
    const file = await this.readFileIfExists(path)
    return file?.content ?? null
  }

  /** 安全读取文件；VALIDATION/ENOENT 在快照语义里都视为“没有可用文本”。 */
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

export { WorkspaceFileMutationService }
