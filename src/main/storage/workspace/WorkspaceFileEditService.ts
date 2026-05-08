import { readFile, stat } from 'fs/promises'
import type {
  WorkspaceApplyEditsFileResult,
  WorkspaceApplyEditsOptions,
  WorkspaceApplyEditsResult,
  WorkspaceApplyPatchFileResult,
  WorkspaceApplyPatchOptions,
  WorkspaceApplyPatchResult,
  WorkspaceBatchEdit,
  WorkspaceDeleteFileResult,
  WorkspaceReadFileResult,
  WorkspaceReplaceLinesOptions,
  WorkspaceReplaceLinesResult,
  WorkspaceReplaceTextOptions,
  WorkspaceReplaceTextResult,
  WorkspaceWriteFileOptions,
  WorkspaceWriteFileResult,
} from '@shared/types'
import { AppError } from '@shared/error'
import type { WorkspaceEditHelper, WorkspacePatchDocumentFile } from './utils/WorkspaceEditHelper'
import type { WorkspacePathHelper } from './utils/WorkspacePathHelper'
import type { WorkspaceSearchHelper } from './utils/WorkspaceSearchHelper'

/** 单个文件在批量编辑过程中的内存态。 */
interface PendingBatchFileEdit {
  inputPath: string
  resolvedPath: string
  // beforeContent/nextContent 都统一成 LF，最后写回前再恢复原换行风格。
  beforeContent: string
  nextContent: string
  bom: string
  lineEnding: '\n' | '\r\n'
  edits: number
  replacements: number
  exactTextEdits: Array<{ oldText: string; newText: string }>
}

/** WorkspaceFileStore 暴露给编辑服务的最小文件操作集合，方便服务只关注编辑语义。 */
interface WorkspaceFileEditOperations {
  readFile(path: string): Promise<WorkspaceReadFileResult>
  writeFile(
    path: string,
    content: string,
    options?: WorkspaceWriteFileOptions
  ): Promise<WorkspaceWriteFileResult>
  deleteFile(path: string): Promise<WorkspaceDeleteFileResult>
  pathExists(path: string): Promise<boolean>
}

/**
 * 工作区文件编辑服务。
 *
 * 这里实现 patch、文本替换、行替换和批量编辑。它不直接操作 fs，
 * 而是通过 operations 回调读写文件，因此所有路径安全策略仍由 WorkspaceFileStore 统一执行。
 */
class WorkspaceFileEditService {
  constructor(
    private readonly workspacePathHelper: WorkspacePathHelper,
    private readonly workspaceSearchHelper: WorkspaceSearchHelper,
    private readonly workspaceEditHelper: WorkspaceEditHelper,
    private readonly operations: WorkspaceFileEditOperations
  ) {}

  /**
   * 应用补丁文档。
   *
   * 补丁先被解析成文件级动作，再逐个处理；返回值会汇总总操作数、替换数和每个文件的结果。
   */
  async applyPatch(
    patch: string,
    options: WorkspaceApplyPatchOptions = {}
  ): Promise<WorkspaceApplyPatchResult> {
    const files = this.workspaceEditHelper.parsePatchDocument(patch)
    const fileResults: WorkspaceApplyPatchFileResult[] = []
    let primaryWrite: WorkspaceWriteFileResult | null = null
    let totalOperations = 0
    let totalReplacements = 0
    const dryRun = options.dryRun === true

    for (const filePatch of files) {
      const result = await this.applyPatchDocumentFile(filePatch, dryRun)
      fileResults.push(result.fileResult)
      totalOperations += result.fileResult.operations
      totalReplacements += result.fileResult.replacements
      primaryWrite = primaryWrite ?? result.writeResult
    }

    if (!primaryWrite) {
      throw new AppError('VALIDATION', '补丁没有产生任何文件修改')
    }

    return {
      ...primaryWrite,
      operations: totalOperations,
      replacements: totalReplacements,
      dryRun,
      changed: fileResults.some((fileResult) => fileResult.changed),
      files: fileResults,
    }
  }

  /**
   * 搜索并替换文本。
   *
   * dryRun 时只计算替换后的内容大小和 changed 状态，不写入磁盘。
   */
  async replaceText(options: WorkspaceReplaceTextOptions): Promise<WorkspaceReplaceTextResult> {
    const file = await this.operations.readFile(options.path)
    const replacement = this.workspaceEditHelper.applyTextReplacement(
      file.content,
      options.search,
      options.replace,
      options.replaceAll === true
    )
    const bytes = Buffer.byteLength(replacement.content, 'utf-8')
    const dryRun = options.dryRun === true
    const writeResult = dryRun
      ? {
          path: file.path,
          bytes,
          created: false,
          changed: replacement.changed,
        }
      : await this.operations.writeFile(options.path, replacement.content, { overwrite: true })

    return {
      ...writeResult,
      replacements: replacement.replacements,
      dryRun,
      changed: replacement.changed,
    }
  }

  /** 替换指定行区间，支持 dryRun；若替换后完全相同会直接报错提示无实际修改。 */
  async replaceLines(options: WorkspaceReplaceLinesOptions): Promise<WorkspaceReplaceLinesResult> {
    const file = await this.operations.readFile(options.path)
    const nextContent = this.replaceLineRange(
      file.content,
      options.startLine,
      options.endLine,
      options.content
    )
    if (nextContent === file.content) {
      throw new AppError('VALIDATION', '行替换后的内容与当前内容完全一致，未产生实际修改')
    }

    const bytes = Buffer.byteLength(nextContent, 'utf-8')
    const dryRun = options.dryRun === true
    const writeResult = dryRun
      ? {
          path: file.path,
          bytes,
          created: false,
          changed: true,
        }
      : await this.operations.writeFile(options.path, nextContent, { overwrite: true })

    return {
      ...writeResult,
      startLine: options.startLine,
      endLine: options.endLine,
      dryRun,
      changed: true,
    }
  }

  /**
   * 批量应用编辑。
   *
   * 同一个文件的多个编辑先合并在 PendingBatchFileEdit 中，全部校验完成后再写回；
   * 这样可以避免前几个编辑已经落盘、后一个编辑失败导致半完成状态。
   */
  async applyEdits(options: WorkspaceApplyEditsOptions): Promise<WorkspaceApplyEditsResult> {
    if (!options.edits.length) {
      throw new AppError('VALIDATION', '批量编辑列表不能为空')
    }

    const dryRun = options.dryRun === true
    const pendingFiles = new Map<string, PendingBatchFileEdit>()

    for (const edit of options.edits) {
      await this.applyPendingBatchEdit(pendingFiles, edit)
    }

    // exact_text 需要等同一文件的所有精确文本编辑收集完，再一次性校验并应用。
    for (const pendingFile of pendingFiles.values()) {
      this.finalizePendingExactTextEdits(pendingFile)
    }

    const files: WorkspaceApplyEditsFileResult[] = []
    for (const pendingFile of pendingFiles.values()) {
      const contentToWrite = this.restorePendingFileContent(pendingFile)
      const bytes = Buffer.byteLength(contentToWrite, 'utf-8')
      if (!dryRun) {
        await this.operations.writeFile(pendingFile.inputPath, contentToWrite, { overwrite: true })
      }

      files.push({
        path: this.workspacePathHelper.toAbsolutePath(pendingFile.resolvedPath),
        edits: pendingFile.edits,
        replacements: pendingFile.replacements,
        bytes,
        changed: pendingFile.nextContent !== pendingFile.beforeContent,
      })
    }

    return {
      dryRun,
      editCount: options.edits.length,
      changedFiles: files.filter((file) => file.changed).length,
      files,
    }
  }

  /** 处理补丁中的单个文件动作：add、delete、update/move。 */
  private async applyPatchDocumentFile(
    filePatch: WorkspacePatchDocumentFile,
    dryRun: boolean
  ): Promise<{
    writeResult: WorkspaceWriteFileResult
    fileResult: WorkspaceApplyPatchFileResult
  }> {
    switch (filePatch.kind) {
      case 'add': {
        // 新增文件必须确认目标不存在，避免补丁意外覆盖已有内容。
        if (await this.operations.pathExists(filePatch.path)) {
          throw new AppError('VALIDATION', `新增文件已存在：${filePatch.path}`)
        }

        const content = filePatch.content ?? ''
        const writeResult = dryRun
          ? {
              path: this.workspacePathHelper.toAbsolutePath(
                this.workspacePathHelper.resolveWithinRoot(filePatch.path)
              ),
              bytes: Buffer.byteLength(content, 'utf-8'),
              created: true,
              changed: true,
            }
          : await this.operations.writeFile(filePatch.path, content, {
              overwrite: false,
            })
        return {
          writeResult,
          fileResult: {
            path: writeResult.path,
            action: 'added',
            operations: 1,
            replacements: 1,
            bytes: writeResult.bytes,
            changed: true,
          },
        }
      }
      case 'delete': {
        // dryRun 删除只做存在性和文件类型校验，不真正 rm。
        const deleted = dryRun
          ? await this.previewDeleteFile(filePatch.path)
          : await this.operations.deleteFile(filePatch.path)
        const writeResult: WorkspaceWriteFileResult = {
          path: deleted.path,
          bytes: 0,
          created: false,
          changed: true,
        }
        return {
          writeResult,
          fileResult: {
            path: deleted.path,
            action: 'deleted',
            operations: 1,
            replacements: 1,
            bytes: 0,
            changed: true,
          },
        }
      }
      case 'update': {
        // moveTo 存在时代表“先按 hunk 更新，再写到新路径，最后删除旧路径”。
        if (
          filePatch.moveTo &&
          filePatch.moveTo !== filePatch.path &&
          (await this.operations.pathExists(filePatch.moveTo))
        ) {
          throw new AppError('VALIDATION', `移动目标文件已存在：${filePatch.moveTo}`)
        }

        const file = await this.operations.readFile(filePatch.path)
        const patchResult = this.workspaceEditHelper.applyPatchDocumentHunks(
          file.content,
          filePatch.hunks
        )
        const targetPath = filePatch.moveTo ?? filePatch.path
        const writeResult = dryRun
          ? {
              path: this.workspacePathHelper.toAbsolutePath(
                this.workspacePathHelper.resolveWithinRoot(targetPath)
              ),
              bytes: Buffer.byteLength(patchResult.content, 'utf-8'),
              created: targetPath !== filePatch.path,
              changed: patchResult.changed,
            }
          : await this.operations.writeFile(targetPath, patchResult.content, {
              overwrite: targetPath === filePatch.path,
            })
        if (!dryRun && filePatch.moveTo && filePatch.moveTo !== filePatch.path) {
          await this.operations.deleteFile(filePatch.path)
        }

        return {
          writeResult,
          fileResult: {
            path: file.path,
            toPath: filePatch.moveTo ? writeResult.path : undefined,
            action: filePatch.moveTo ? 'moved' : 'updated',
            operations: patchResult.operations + (filePatch.moveTo ? 1 : 0),
            replacements: patchResult.replacements,
            bytes: writeResult.bytes,
            changed: patchResult.changed,
          },
        }
      }
    }
  }

  /** dryRun 删除预览：复用真实删除的校验规则，但不改磁盘。 */
  private async previewDeleteFile(path: string): Promise<WorkspaceDeleteFileResult> {
    const resolvedPath = this.workspacePathHelper.resolveWithinRoot(path)
    this.workspacePathHelper.assertPathIsModelVisible(resolvedPath)
    const fileStats = await stat(resolvedPath)

    if (!fileStats.isFile()) {
      throw new AppError('VALIDATION', `仅支持删除文件：${path}`)
    }

    return {
      path: this.workspacePathHelper.toAbsolutePath(resolvedPath),
      deleted: true,
    }
  }

  /**
   * 把单个批量编辑合并进对应文件的内存态。
   *
   * replace_text 和 replace_lines 是顺序编辑；exact_text 则必须独占同一文件，
   * 因为它会对原始内容进行多处精确替换，和顺序编辑混用会让语义变得不清晰。
   */
  private async applyPendingBatchEdit(
    pendingFiles: Map<string, PendingBatchFileEdit>,
    edit: WorkspaceBatchEdit
  ): Promise<void> {
    const pendingFile = await this.getPendingBatchFile(pendingFiles, edit.path)

    if (edit.kind === 'replace_text') {
      this.assertCanApplySequentialBatchEdit(pendingFile, edit.path)
      const replacement = this.workspaceEditHelper.applyTextReplacement(
        pendingFile.nextContent,
        edit.search,
        edit.replace,
        edit.replaceAll === true
      )
      pendingFile.nextContent = replacement.content
      pendingFile.edits += 1
      pendingFile.replacements += replacement.replacements
      return
    }

    if (edit.kind === 'exact_text') {
      if (pendingFile.edits > 0 && !pendingFile.exactTextEdits.length) {
        throw new AppError(
          'VALIDATION',
          `同一文件不能混用 exact_text 与其他批量编辑类型：${edit.path}`
        )
      }

      pendingFile.exactTextEdits.push({ oldText: edit.oldText, newText: edit.newText })
      pendingFile.edits += 1
      return
    }

    this.assertCanApplySequentialBatchEdit(pendingFile, edit.path)
    const nextContent = this.replaceLineRange(
      pendingFile.nextContent,
      edit.startLine,
      edit.endLine,
      edit.content
    )
    if (nextContent === pendingFile.nextContent) {
      throw new AppError('VALIDATION', `行替换后的内容与当前内容完全一致：${edit.path}`)
    }

    pendingFile.nextContent = nextContent
    pendingFile.edits += 1
    pendingFile.replacements += 1
  }

  /** 获取或创建某个文件的批量编辑内存态。 */
  private async getPendingBatchFile(
    pendingFiles: Map<string, PendingBatchFileEdit>,
    path: string
  ): Promise<PendingBatchFileEdit> {
    const resolvedPath = this.workspacePathHelper.resolveWithinRoot(path)
    this.workspacePathHelper.assertPathIsModelVisible(resolvedPath)
    const existing = pendingFiles.get(resolvedPath)
    if (existing) {
      return existing
    }

    const file = await this.readEditableTextFile(path)
    const pendingFile: PendingBatchFileEdit = {
      inputPath: path,
      resolvedPath: file.resolvedPath,
      beforeContent: file.content,
      nextContent: file.content,
      bom: file.bom,
      lineEnding: file.lineEnding,
      edits: 0,
      replacements: 0,
      exactTextEdits: [],
    }
    pendingFiles.set(resolvedPath, pendingFile)
    return pendingFile
  }

  /** 对 exact_text 编辑做一次性精确替换，并更新替换计数。 */
  private finalizePendingExactTextEdits(pendingFile: PendingBatchFileEdit): void {
    if (!pendingFile.exactTextEdits.length) {
      return
    }

    const result = this.workspaceEditHelper.applyExactTextEdits(
      pendingFile.beforeContent,
      pendingFile.exactTextEdits,
      pendingFile.inputPath
    )
    pendingFile.nextContent = result.content
    pendingFile.replacements = result.replacements
  }

  /** 如果该文件已经收集了 exact_text，后续就不能再追加顺序编辑。 */
  private assertCanApplySequentialBatchEdit(pendingFile: PendingBatchFileEdit, path: string): void {
    if (!pendingFile.exactTextEdits.length) {
      return
    }

    throw new AppError('VALIDATION', `同一文件不能混用 exact_text 与其他批量编辑类型：${path}`)
  }

  /** 写回前恢复原 BOM 和换行符风格。 */
  private restorePendingFileContent(pendingFile: PendingBatchFileEdit): string {
    return (
      pendingFile.bom +
      this.workspaceEditHelper.restoreLineEndings(pendingFile.nextContent, pendingFile.lineEnding)
    )
  }

  /**
   * 读取可编辑文本文件。
   *
   * 会拒绝二进制文件，并把内容归一化成 LF；BOM 和原始换行类型会保存在 pendingFile 中。
   */
  private async readEditableTextFile(path: string): Promise<{
    resolvedPath: string
    content: string
    bom: string
    lineEnding: '\n' | '\r\n'
  }> {
    const resolvedPath = this.workspacePathHelper.resolveWithinRoot(path)
    this.workspacePathHelper.assertPathIsModelVisible(resolvedPath)
    const contentBuffer = await readFile(resolvedPath)

    if (!this.workspaceSearchHelper.isLikelyTextFile(contentBuffer)) {
      throw new AppError('VALIDATION', `文件不是可读文本：${path}`)
    }

    const rawContent = contentBuffer.toString('utf-8')
    const { bom, text } = this.workspaceEditHelper.stripBom(rawContent)

    return {
      resolvedPath,
      content: this.workspaceEditHelper.normalizeToLf(text),
      bom,
      lineEnding: this.workspaceEditHelper.detectLineEnding(text),
    }
  }

  /**
   * 替换闭区间 [startLine, endLine]。
   *
   * replacementContent 末尾如果带换行符，不会额外生成一个空行，
   * 这样更符合“用这几行替换那几行”的编辑直觉。
   */
  private replaceLineRange(
    content: string,
    startLine: number,
    endLine: number,
    replacementContent: string
  ): string {
    if (!Number.isInteger(startLine) || !Number.isInteger(endLine)) {
      throw new AppError('VALIDATION', '行号必须是整数')
    }

    if (startLine < 1 || endLine < startLine) {
      throw new AppError('VALIDATION', '行替换范围无效：startLine 必须不小于 1 且不能大于 endLine')
    }

    const lines = content.split('\n')
    if (endLine > lines.length) {
      throw new AppError('VALIDATION', `行替换范围超出文件总行数：${endLine} > ${lines.length}`)
    }

    const normalizedReplacement = replacementContent.replaceAll('\r\n', '\n')
    const replacementLines =
      normalizedReplacement.length === 0
        ? []
        : normalizedReplacement.endsWith('\n')
          ? normalizedReplacement.slice(0, -1).split('\n')
          : normalizedReplacement.split('\n')

    return [...lines.slice(0, startLine - 1), ...replacementLines, ...lines.slice(endLine)].join(
      '\n'
    )
  }
}

export type { WorkspaceFileEditOperations }
export { WorkspaceFileEditService }
