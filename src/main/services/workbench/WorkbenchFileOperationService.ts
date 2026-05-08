import {
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rmdir,
  stat,
  unlink,
  writeFile,
} from 'fs/promises'
import { basename, dirname } from 'path'
import { AppError } from '@shared/error'
import type {
  WorkbenchCreateEntryRequest,
  WorkbenchDeleteEntryRequest,
  WorkbenchDeleteEntryResult,
  WorkbenchEntryMutationResult,
  WorkbenchMoveEntryRequest,
  WorkbenchMoveEntryResult,
  WorkbenchReadFileRequest,
  WorkbenchReadFileResult,
  WorkbenchRenameEntryRequest,
  WorkbenchSaveFileRequest,
  WorkbenchSaveFileResult,
} from '@shared/types'
import type { WorkbenchDirectoryEntryHelper } from './WorkbenchDirectoryEntryHelper'
import type { ResolvedWorkbenchPath, WorkbenchPathResolver } from './WorkbenchPathResolver'
import { isLikelyWorkbenchTextFile } from './WorkbenchTextFileHelper'
import type { WorkspaceMutationCoordinator } from '../../domain/workspace'

const DEFAULT_READ_MAX_CHARS = 300_000
const MAX_READ_CHARS = 1_000_000
const MAX_WRITE_CHARS = 1_000_000
const FILE_CONFLICT_MTIME_TOLERANCE_MS = 1

class WorkbenchFileOperationService {
  constructor(
    private readonly pathResolver: WorkbenchPathResolver,
    private readonly entryHelper: WorkbenchDirectoryEntryHelper,
    private readonly mutationCoordinator?: WorkspaceMutationCoordinator
  ) {}

  async readFile(request: WorkbenchReadFileRequest): Promise<WorkbenchReadFileResult> {
    const projectRoot = await this.pathResolver.resolveProjectRoot(request.projectRoot)
    const filePath = await this.pathResolver.resolveInsideProject(projectRoot, request.path)
    const result = await this.readResolvedTextFile(projectRoot, filePath, request.maxChars)
    await this.mutationCoordinator?.recordReads(
      [filePath.realPath],
      this.getWorkbenchMutationSessionId(projectRoot)
    )
    return result
  }

  async saveFile(request: WorkbenchSaveFileRequest): Promise<WorkbenchSaveFileResult> {
    const projectRoot = await this.pathResolver.resolveProjectRoot(request.projectRoot)
    const filePath = await this.pathResolver.resolveInsideProject(projectRoot, request.path)
    return this.runWorkbenchMutation(projectRoot, [filePath.realPath], async () => {
      const fileStats = await stat(filePath.realPath)
      const linkStats = await lstat(filePath.requestedPath)

      if (linkStats.isSymbolicLink()) {
        throw new AppError('VALIDATION', '工作台暂不直接编辑符号链接。')
      }

      if (!fileStats.isFile()) {
        throw new AppError('VALIDATION', '工作台文件保存目标必须是文件。')
      }

      this.assertContentIsWritable(request.content)
      this.assertFileHasNotChanged(fileStats, request)
      const currentBuffer = await readFile(filePath.realPath)
      if (!isLikelyWorkbenchTextFile(currentBuffer)) {
        throw new AppError('VALIDATION', '当前文件不是可编辑的文本文件。')
      }

      await writeFile(filePath.realPath, request.content, 'utf8')
      return this.readResolvedTextFile(
        projectRoot,
        filePath,
        Math.max(DEFAULT_READ_MAX_CHARS, request.content.length)
      )
    })
  }

  async createEntry(request: WorkbenchCreateEntryRequest): Promise<WorkbenchEntryMutationResult> {
    const projectRoot = await this.pathResolver.resolveProjectRoot(request.projectRoot)
    const parentPath = await this.pathResolver.resolveInsideProject(
      projectRoot,
      request.parentPath ?? '.'
    )
    const parentStats = await stat(parentPath.realPath)
    const parentLinkStats = await lstat(parentPath.requestedPath)

    if (!parentStats.isDirectory()) {
      throw new AppError('VALIDATION', '工作台新建目标必须位于目录内。')
    }

    if (parentLinkStats.isSymbolicLink()) {
      throw new AppError('VALIDATION', '工作台暂不在符号链接目录中新建内容。')
    }

    if (request.type !== 'directory' && request.type !== 'file') {
      throw new AppError('VALIDATION', '新建类型无效。')
    }

    const name = this.pathResolver.normalizeEntryName(request.name)
    const targetPath = this.pathResolver.resolveChildPath(
      projectRoot,
      parentPath.requestedPath,
      name
    )

    return this.runWorkbenchMutation(projectRoot, [targetPath], async () => {
      const existing = await lstat(targetPath).catch(() => null)
      if (existing) {
        throw new AppError('VALIDATION', '目标已存在。')
      }

      if (request.type === 'directory') {
        await mkdir(targetPath)
      } else {
        await writeFile(targetPath, '', { flag: 'wx' })
      }

      const entry = await this.entryHelper.toDirectoryEntry(projectRoot, targetPath, false)
      return {
        projectRoot,
        parentPath: this.pathResolver.toProjectRelativePath(projectRoot, parentPath.requestedPath),
        entry,
      }
    })
  }

  async renameEntry(request: WorkbenchRenameEntryRequest): Promise<WorkbenchEntryMutationResult> {
    const projectRoot = await this.pathResolver.resolveProjectRoot(request.projectRoot)
    const sourcePath = await this.pathResolver.resolveInsideProject(projectRoot, request.path)
    const sourceLinkStats = await lstat(sourcePath.requestedPath)

    if (sourceLinkStats.isSymbolicLink()) {
      throw new AppError('VALIDATION', '工作台暂不直接重命名符号链接。')
    }

    if (this.pathResolver.toProjectRelativePath(projectRoot, sourcePath.requestedPath) === '.') {
      throw new AppError('VALIDATION', '不能重命名工程根目录。')
    }

    const name = this.pathResolver.normalizeEntryName(request.newName)
    const parentPath = dirname(sourcePath.requestedPath)
    const targetPath = this.pathResolver.resolveChildPath(projectRoot, parentPath, name)

    return this.runWorkbenchMutation(
      projectRoot,
      [sourcePath.requestedPath, targetPath],
      async () => {
        const existing = await lstat(targetPath).catch(() => null)
        if (existing) {
          throw new AppError('VALIDATION', '目标已存在。')
        }

        await rename(sourcePath.requestedPath, targetPath)
        const entry = await this.entryHelper.toDirectoryEntry(projectRoot, targetPath, false)
        return {
          projectRoot,
          parentPath: this.pathResolver.toProjectRelativePath(projectRoot, parentPath),
          entry,
        }
      }
    )
  }

  async moveEntry(request: WorkbenchMoveEntryRequest): Promise<WorkbenchMoveEntryResult> {
    const projectRoot = await this.pathResolver.resolveProjectRoot(request.projectRoot)
    const sourcePath = await this.pathResolver.resolveInsideProject(projectRoot, request.path)
    const parentPath = await this.pathResolver.resolveInsideProject(projectRoot, request.parentPath)
    const sourceLinkStats = await lstat(sourcePath.requestedPath)
    const parentLinkStats = await lstat(parentPath.requestedPath)

    if (sourceLinkStats.isSymbolicLink()) {
      throw new AppError('VALIDATION', '工作台暂不直接移动符号链接。')
    }

    if (parentLinkStats.isSymbolicLink()) {
      throw new AppError('VALIDATION', '工作台暂不移动内容到符号链接目录。')
    }

    const sourceRelativePath = this.pathResolver.toProjectRelativePath(
      projectRoot,
      sourcePath.requestedPath
    )
    if (sourceRelativePath === '.') {
      throw new AppError('VALIDATION', '不能移动工程根目录。')
    }

    const parentStats = await stat(parentPath.realPath)
    if (!parentStats.isDirectory()) {
      throw new AppError('VALIDATION', '工作台移动目标必须是目录。')
    }

    const sourceStats = await stat(sourcePath.realPath)
    const parentRelativePath = this.pathResolver.toProjectRelativePath(
      projectRoot,
      parentPath.requestedPath
    )
    if (
      sourceStats.isDirectory() &&
      (parentRelativePath === sourceRelativePath ||
        parentRelativePath.startsWith(`${sourceRelativePath}/`))
    ) {
      throw new AppError('VALIDATION', '不能把目录移动到自身或子目录内。')
    }

    const name = this.pathResolver.normalizeEntryName(
      request.name ?? basename(sourcePath.requestedPath)
    )
    const targetPath = this.pathResolver.resolveChildPath(
      projectRoot,
      parentPath.requestedPath,
      name
    )
    const previousParentPath = this.pathResolver.toProjectRelativePath(
      projectRoot,
      dirname(sourcePath.requestedPath)
    )
    const targetParentPath = this.pathResolver.toProjectRelativePath(
      projectRoot,
      parentPath.requestedPath
    )

    return this.runWorkbenchMutation(
      projectRoot,
      [sourcePath.requestedPath, targetPath],
      async () => {
        if (sourcePath.requestedPath !== targetPath) {
          const existing = await lstat(targetPath).catch(() => null)
          if (existing) {
            throw new AppError('VALIDATION', '目标已存在。')
          }

          await rename(sourcePath.requestedPath, targetPath)
        }

        const entry = await this.entryHelper.toDirectoryEntry(projectRoot, targetPath, false)
        return {
          projectRoot,
          parentPath: targetParentPath,
          previousPath: sourceRelativePath,
          previousParentPath,
          entry,
        }
      }
    )
  }

  async deleteEntry(request: WorkbenchDeleteEntryRequest): Promise<WorkbenchDeleteEntryResult> {
    const projectRoot = await this.pathResolver.resolveProjectRoot(request.projectRoot)
    const targetPath = await this.pathResolver.resolveInsideProject(projectRoot, request.path)
    const relativePath = this.pathResolver.toProjectRelativePath(
      projectRoot,
      targetPath.requestedPath
    )

    if (relativePath === '.') {
      throw new AppError('VALIDATION', '不能删除工程根目录。')
    }

    return this.runWorkbenchMutation(projectRoot, [targetPath.requestedPath], async () => {
      const targetLinkStats = await lstat(targetPath.requestedPath)
      if (targetLinkStats.isSymbolicLink()) {
        throw new AppError('VALIDATION', '工作台暂不直接删除符号链接。')
      }

      const targetStats = await stat(targetPath.realPath)
      if (targetStats.isDirectory()) {
        const entries = await readdir(targetPath.realPath)
        if (entries.length > 0) {
          throw new AppError('VALIDATION', '目录不为空，暂不支持递归删除。')
        }
        await rmdir(targetPath.requestedPath)
      } else {
        await unlink(targetPath.requestedPath)
      }

      return {
        projectRoot,
        parentPath: this.pathResolver.toProjectRelativePath(
          projectRoot,
          dirname(targetPath.requestedPath)
        ),
        deletedPath: relativePath,
      }
    })
  }

  private normalizeReadMaxChars(value: number | undefined): number {
    if (!value || !Number.isFinite(value)) {
      return DEFAULT_READ_MAX_CHARS
    }

    return Math.min(MAX_READ_CHARS, Math.max(1, Math.round(value)))
  }

  private async readResolvedTextFile(
    projectRoot: string,
    filePath: ResolvedWorkbenchPath,
    maxCharsInput?: number
  ): Promise<WorkbenchReadFileResult> {
    const fileStats = await stat(filePath.realPath)

    if (!fileStats.isFile()) {
      throw new AppError('VALIDATION', '工作台文件读取目标必须是文件。')
    }

    const buffer = await readFile(filePath.realPath)
    if (!isLikelyWorkbenchTextFile(buffer)) {
      throw new AppError('VALIDATION', '当前文件不是可预览的文本文件。')
    }

    const maxChars = this.normalizeReadMaxChars(maxCharsInput)
    const fullContent = buffer.toString('utf8')
    const truncated = fullContent.length > maxChars
    const content = truncated ? fullContent.slice(0, maxChars) : fullContent

    return {
      projectRoot,
      path: this.pathResolver.toProjectRelativePath(projectRoot, filePath.requestedPath),
      content,
      size: fileStats.size,
      modifiedAt: fileStats.mtimeMs,
      totalLines: fullContent.split(/\r?\n/).length,
      truncated,
    }
  }

  private assertContentIsWritable(content: string): void {
    if (content.length > MAX_WRITE_CHARS) {
      throw new AppError('VALIDATION', '当前文件内容超过工作台轻量编辑器的保存上限。')
    }
  }

  private assertFileHasNotChanged(
    fileStats: { mtimeMs: number; size: number },
    request: WorkbenchSaveFileRequest
  ): void {
    const expectedModifiedAt = request.expectedModifiedAt
    const expectedSize = request.expectedSize

    if (expectedModifiedAt === undefined && expectedSize === undefined) {
      return
    }

    const modifiedAtChanged =
      expectedModifiedAt !== undefined &&
      Math.abs(fileStats.mtimeMs - expectedModifiedAt) > FILE_CONFLICT_MTIME_TOLERANCE_MS
    const sizeChanged = expectedSize !== undefined && fileStats.size !== expectedSize

    if (modifiedAtChanged || sizeChanged) {
      throw new AppError('CONFLICT', '文件已在外部修改，请重新加载后再保存。')
    }
  }

  private async runWorkbenchMutation<T>(
    projectRoot: string,
    paths: string[],
    action: () => Promise<T>
  ): Promise<T> {
    if (!this.mutationCoordinator) {
      return action()
    }

    const run = await this.mutationCoordinator.runWithMutation({
      paths,
      sessionId: this.getWorkbenchMutationSessionId(projectRoot),
      action,
    })
    return run.result
  }

  private getWorkbenchMutationSessionId(projectRoot: string): string {
    return `workbench:${projectRoot}`
  }
}

export { WorkbenchFileOperationService }
