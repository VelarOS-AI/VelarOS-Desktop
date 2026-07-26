import {
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { dirname, isAbsolute, resolve } from 'node:path'

import { getRelativePathInsideRoot } from '@velaros-ai/browser-core'
import { isNotNull, isNull, isObject } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type {
  WorkspaceFileEntry,
  WorkspaceListOptions,
  WorkspaceReadFileResult,
  WorkspaceWriteFileOptions,
  WorkspaceWriteFileResult,
} from '@velaros-ai/workspace'

const DefaultListLimit = 200
const DefaultListMaxDepth = 4
const MaxListLimit = 1000
const MaxListDepth = 16

interface BrowserWorkspaceResolvedPath {
  path: string
  root: string
}

function clampInteger(
  value: LooseOptional<number>,
  min: number,
  max: number,
  fallback: number
): number {
  if (!Number.isFinite(value)) return fallback

  return Math.min(Math.max(Math.trunc(value as number), min), max)
}

function isMissingFileError(error: unknown): boolean {
  return isObject(error) && (error as { code?: unknown }).code === 'ENOENT'
}

function normalizeRelativePath(path: LooseOptional<string>): string {
  const value = path?.trim() || '.'
  if (isAbsolute(value)) {
    throw new AppError('PERMISSION', '浏览器工作区文件路径必须是相对路径。')
  }

  return value
}

/**
 * 为浏览器制品提供直接文件访问。
 *
 * 浏览器快照、方案和提取结果属于运行时制品，不是模型写入的工作区编辑。
 * 这个适配器把它们限制在浏览器工作区根目录下，不经过工作区编辑事务和改动行策略。
 */
class BrowserWorkspaceFileAccess {
  private readonly workspaceRoot: string

  constructor(workspaceRoot: string) {
    this.workspaceRoot = resolve(workspaceRoot)
  }

  public async listFiles(options: WorkspaceListOptions = {}): Promise<WorkspaceFileEntry[]> {
    const target = await this.resolveExistingPath(options.path ?? '.')
    const targetStats = await stat(target.path).catch((error: any) => {
      if (isMissingFileError(error)) return null
      throw error
    })

    if (!targetStats) return []

    if (targetStats.isFile()) return [{ path: target.path, type: 'file' }]

    if (!targetStats.isDirectory()) return []

    const recursive = !!options.recursive
    const limit = clampInteger(options.limit, 1, MaxListLimit, DefaultListLimit)
    const maxDepth = clampInteger(
      options.maxDepth,
      0,
      MaxListDepth,
      recursive ? DefaultListMaxDepth : 1
    )
    const entries: WorkspaceFileEntry[] = []

    const visit = async (directory: string, depth: number): Promise<void> => {
      if (entries.length >= limit) return

      const dirents = await readdir(directory, { withFileTypes: true }).catch((error: any) => {
        if (isMissingFileError(error)) return []
        throw error
      })
      dirents.sort((a, b) => a.name.localeCompare(b.name))

      for (const dirent of dirents) {
        if (entries.length >= limit) return
        if (dirent.isSymbolicLink()) {
          continue
        }

        const entryPath = resolve(directory, dirent.name)
        if (!getRelativePathInsideRoot(target.root, entryPath)) {
          continue
        }

        if (dirent.isDirectory()) {
          entries.push({ path: entryPath, type: 'directory' })
          if (recursive && depth < maxDepth) {
            await visit(entryPath, depth + 1)
          }
        } else if (dirent.isFile()) {
          entries.push({ path: entryPath, type: 'file' })
        }
      }
    }

    await visit(target.path, 1)
    return entries
  }

  public async readFile(
    path: string,
    startLine?: number,
    endLine?: number,
    maxChars?: number
  ): Promise<WorkspaceReadFileResult> {
    const target = await this.resolveExistingPath(path)
    const fileStats = await stat(target.path).catch((error: any) => {
      throw new AppError('NOT_FOUND', '找不到浏览器工作区文件。', error, { path })
    })

    if (!fileStats.isFile()) {
      throw new AppError('VALIDATION', '浏览器工作区路径必须指向文件。', undefined, { path })
    }

    const content = await readFile(target.path, 'utf8')
    const lines = content.split('\n')
    const totalLines = lines.length
    const safeStartLine = clampInteger(startLine, 1, Math.max(1, totalLines), 1)
    const safeEndLine = clampInteger(
      endLine,
      safeStartLine,
      Math.max(safeStartLine, totalLines),
      totalLines
    )
    const rangedContent = lines.slice(safeStartLine - 1, safeEndLine).join('\n')
    const safeMaxChars =
      Number.isFinite(maxChars) && (maxChars as number) > 0 ? Math.trunc(maxChars as number) : null
    const returnedContent =
      safeMaxChars && rangedContent.length > safeMaxChars
        ? rangedContent.slice(0, safeMaxChars)
        : rangedContent
    const truncated = returnedContent.length < rangedContent.length || safeEndLine < totalLines

    return {
      path: target.path,
      content: returnedContent,
      totalLines,
      startLine: safeStartLine,
      endLine: safeEndLine,
      totalChars: content.length,
      returnedChars: returnedContent.length,
      truncated,
      hasMore: truncated,
      remainingLines: Math.max(0, totalLines - safeEndLine),
      nextStartLine: safeEndLine < totalLines ? safeEndLine + 1 : null,
    }
  }

  /** 同时接受相对路径和当前站点根内的绝对路径，供 Host 预览已有 browser artifact。 */
  public async readWorkspacePath(
    path: string,
    startLine?: number,
    endLine?: number,
    maxChars?: number
  ): Promise<WorkspaceReadFileResult> {
    if (!isAbsolute(path)) return this.readFile(path, startLine, endLine, maxChars)

    const root = await this.ensureRoot()
    if (!getRelativePathInsideRoot(this.workspaceRoot, resolve(path))) {
      throw new AppError('PERMISSION', '只能预览当前网站浏览器工作区内的文件。', undefined, {
        path,
      })
    }
    const existing = await realpath(path).catch((error: any) => {
      if (isMissingFileError(error)) {
        throw new AppError('NOT_FOUND', '找不到浏览器工作区文件。', error, { path })
      }
      throw error
    })
    const relativePath = getRelativePathInsideRoot(root, existing)
    if (!relativePath) {
      throw new AppError('PERMISSION', '只能读取当前网站浏览器工作区内的文件。', undefined, {
        path,
      })
    }
    return this.readFile(relativePath, startLine, endLine, maxChars)
  }

  public async writeBinaryFile(
    path: string,
    content: Buffer,
    options?: WorkspaceWriteFileOptions
  ): Promise<WorkspaceWriteFileResult> {
    const target = await this.resolveWritablePath(path)
    const existing = await lstat(target.path).catch((error: any) => {
      if (isMissingFileError(error)) return null
      throw error
    })

    if (isNotNull(existing) && !options?.overwrite) {
      throw new AppError('VALIDATION', '浏览器工作区文件已存在。', undefined, { path })
    }

    await writeFile(target.path, content)

    return {
      path: target.path,
      bytes: content.byteLength,
      created: isNull(existing),
      changed: true,
    }
  }

  public async writeFile(
    path: string,
    content: string,
    options?: WorkspaceWriteFileOptions
  ): Promise<WorkspaceWriteFileResult> {
    const target = await this.resolveWritablePath(path)
    const existing = await readFile(target.path, 'utf8').catch((error: any) => {
      if (isMissingFileError(error)) return null
      throw error
    })

    if (isNotNull(existing) && !options?.overwrite) {
      throw new AppError('VALIDATION', '浏览器工作区文件已存在。', undefined, { path })
    }

    await writeFile(target.path, content, 'utf8')

    return {
      path: target.path,
      bytes: Buffer.byteLength(content, 'utf8'),
      created: isNull(existing),
      changed: existing !== content,
    }
  }

  /** 删除工作区内的普通文件；拒绝目录、符号链接与越界路径。 */
  public async deleteFile(path: string): Promise<{ path: string; deleted: boolean }> {
    const target = await this.resolveExistingPath(path)
    const existing = await lstat(target.path).catch((error: any) => {
      if (isMissingFileError(error)) return null
      throw error
    })
    if (!existing) return { path: target.path, deleted: false }
    if (!existing.isFile() || existing.isSymbolicLink()) {
      throw new AppError('VALIDATION', '浏览器工作区只能删除普通文件。', undefined, { path })
    }

    await unlink(target.path)
    return { path: target.path, deleted: true }
  }

  private async resolveExistingPath(path: string): Promise<BrowserWorkspaceResolvedPath> {
    const root = await this.ensureRoot()
    const resolvedPath = this.resolveInsideRoot(root, path)
    const existingStats = await lstat(resolvedPath).catch((error: any) => {
      if (isMissingFileError(error)) return null
      throw error
    })
    if (existingStats?.isSymbolicLink()) {
      throw new AppError('PERMISSION', '浏览器工作区不能读取符号链接。', undefined, { path })
    }
    const realTarget = existingStats ? await realpath(resolvedPath) : resolvedPath

    if (!getRelativePathInsideRoot(root, realTarget)) {
      throw new AppError('PERMISSION', '浏览器工作区文件路径不能离开当前站点目录。', undefined, {
        path,
      })
    }

    return { path: realTarget, root }
  }

  private async resolveWritablePath(path: string): Promise<BrowserWorkspaceResolvedPath> {
    const root = await this.ensureRoot()
    const resolvedPath = this.resolveInsideRoot(root, path)
    await mkdir(dirname(resolvedPath), { recursive: true })

    const parentRealPath = await realpath(dirname(resolvedPath))
    if (!getRelativePathInsideRoot(root, parentRealPath)) {
      throw new AppError('PERMISSION', '浏览器工作区写入路径不能离开当前站点目录。', undefined, {
        path,
      })
    }

    const existingStats = await lstat(resolvedPath).catch((error: any) => {
      if (isMissingFileError(error)) return null
      throw error
    })
    if (existingStats?.isSymbolicLink()) {
      throw new AppError('PERMISSION', '浏览器工作区不能写入符号链接。', undefined, { path })
    }

    return { path: resolvedPath, root }
  }

  private async ensureRoot(): Promise<string> {
    await mkdir(this.workspaceRoot, { recursive: true })
    return realpath(this.workspaceRoot)
  }

  private resolveInsideRoot(root: string, path: string): string {
    const relativePath = normalizeRelativePath(path)
    const resolvedPath = resolve(root, relativePath)
    if (!getRelativePathInsideRoot(root, resolvedPath)) {
      throw new AppError('PERMISSION', '浏览器工作区文件路径不能离开当前站点目录。', undefined, {
        path,
      })
    }

    return resolvedPath
  }
}

function createBrowserWorkspaceFileAccess(workspaceRoot: string): BrowserWorkspaceFileAccess {
  return new BrowserWorkspaceFileAccess(workspaceRoot)
}

export { BrowserWorkspaceFileAccess, createBrowserWorkspaceFileAccess }
