import { createHash } from 'node:crypto'
import type { Dirent } from 'node:fs'
import { opendir, readdir, realpath, stat } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'

import type {
  WorkspaceProjectDirectoryEntry,
  WorkspaceProjectListDirectoryRequest,
  WorkspaceProjectListDirectoryResult,
  WorkspaceProjectReadFileRequest,
  WorkspaceProjectReadFileResult,
  WorkspaceProjectSearchContentRequest,
  WorkspaceProjectSearchContentResult,
  WorkspaceProjectSearchEntriesRequest,
  WorkspaceProjectSearchEntriesResult,
  WorkspaceProjectWriteFileRequest,
} from '@velaros/ipc'

import type { LocalFileSearchApi } from '@velaros-ai/capabilities/project'
import { isPresent } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { createIgnorePolicy } from '@velaros-ai/velaros/core/path-rules'
import { textCodec, textFileIo } from '@velaros-ai/velaros/core/text-files'
import { TextFileErrorCodes } from '@velaros-ai/velaros/core/text-files/contracts'

import { userFacingError } from '@shared/UserFacingError'

import {
  clampProjectFileLimit,
  compareProjectEntries,
  isListedProjectEntry,
  isUnreadableProjectEntry,
  ProjectFileLimits,
  toProjectRelativePath,
} from '../../domain/rules/ProjectFilesRules'
import { isSameOrChild } from '../../domain/rules/WorkspacesRules'
import { ProjectFileWatch } from '../../infrastructure/storage/ProjectFileWatch'

import type { WorkspaceRootServiceApi } from './WorkspaceRootService'

/** 同一个路径的两种写法：`requested` 按项目根拼出来给界面看，`real` 解开符号链接后用来读。 */
interface ProjectPath {
  requested: string
  real: string
}

/** 一层目录里各条目共用的判定：被忽略的集合、上级是否整体被忽略、要不要探子目录。 */
interface DirectoryListingContext {
  root: string
  directory: ProjectPath
  includeHidden: boolean
  ignored: ReadonlySet<string>
  directoryIgnored: boolean
  probeChildren: boolean
}

/**
 * 项目侧栏的文件树、只读预览与搜索。
 *
 * 只认会话已登记的项目根，路径解开符号链接后也必须还在根内；不写任何东西。列目录时被
 * .gitignore 忽略的条目照列并标出，隐藏项按请求决定，版本库内部（.git）不列。搜索交给
 * Platform 的本机全局搜索。
 */
export interface ProjectFileBrowserApi {
  listDirectory(
    request: WorkspaceProjectListDirectoryRequest
  ): Promise<WorkspaceProjectListDirectoryResult>
  readFile(request: WorkspaceProjectReadFileRequest): Promise<WorkspaceProjectReadFileResult>
  writeFile(request: WorkspaceProjectWriteFileRequest): Promise<WorkspaceProjectReadFileResult>
  watchFiles(
    request: { sessionId: string; projectRoot: string },
    changed: (paths: string[]) => void
  ): Promise<() => void>
  searchEntries(
    request: WorkspaceProjectSearchEntriesRequest
  ): Promise<WorkspaceProjectSearchEntriesResult>
  searchContent(
    request: WorkspaceProjectSearchContentRequest
  ): Promise<WorkspaceProjectSearchContentResult>
}

export class ProjectFileBrowser implements ProjectFileBrowserApi {
  constructor(
    private readonly roots: Pick<WorkspaceRootServiceApi, 'hasKnownUserRoot'>,
    private readonly search: LocalFileSearchApi
  ) {}

  public async listDirectory(
    request: WorkspaceProjectListDirectoryRequest
  ): Promise<WorkspaceProjectListDirectoryResult> {
    const root = await this.resolveRoot(request)
    const directory = await this.resolveInside(root, request.path ?? '.')
    if (!(await stat(directory.real)).isDirectory())
      throw userFacingError('VALIDATION', `不是目录：${directory.requested}`, {
        key: 'errors.projectFiles.notDirectory',
      })

    const includeHidden = !!request.includeHidden
    // 先排序再截断，截出的是目录在前、按名排的前若干条，而不是读目录时碰巧的顺序。
    const listed = (await readdir(directory.real, { withFileTypes: true }))
      .filter((entry) => isListedProjectEntry(entry.name, includeHidden))
      .sort((left, right) =>
        compareProjectEntries(left.isDirectory(), left.name, right.isDirectory(), right.name)
      )
    const shown = listed.slice(
      0,
      clampProjectFileLimit(request.limit, ProjectFileLimits.directoryEntries)
    )
    const ignorePolicy = createIgnorePolicy(root, { rulesFrom: 'repository' })
    const context: DirectoryListingContext = {
      root,
      directory,
      includeHidden,
      ignored: await ignorePolicy.ignoredAmong(
        shown.map((entry) => ({
          absolutePath: join(directory.requested, entry.name),
          isDirectory: entry.isDirectory(),
        }))
      ),
      directoryIgnored: await ignorePolicy.shouldSkip(directory.requested, true),
      probeChildren: shown.length <= ProjectFileLimits.childProbeEntries,
    }
    // 符号链接解开后才知道指向目录还是文件，按解开后的类型再排一次。
    const entries = (await Promise.all(shown.map((entry) => this.toEntry(entry, context))))
      .filter(isPresent)
      .sort((left, right) =>
        compareProjectEntries(
          left.type === 'directory',
          left.name,
          right.type === 'directory',
          right.name
        )
      )

    return {
      projectRoot: root,
      path: toProjectRelativePath(root, directory.requested),
      entries,
      truncated: listed.length > shown.length,
    }
  }

  public async readFile(
    request: WorkspaceProjectReadFileRequest
  ): Promise<WorkspaceProjectReadFileResult> {
    const root = await this.resolveRoot(request)
    const file = await this.resolveInside(root, request.path)
    const stats = await stat(file.real)
    if (!stats.isFile())
      throw userFacingError('VALIDATION', `不是文件：${file.requested}`, {
        key: 'errors.projectFiles.notFile',
      })

    const bytes = await textFileIo
      .readBounded(file.real, ProjectFileLimits.previewBytes)
      .catch((error: unknown) => {
        if (error instanceof AppError && error.code === TextFileErrorCodes.tooLarge)
          throw userFacingError(
            'VALIDATION',
            `文件太大，不预览：${file.requested}`,
            { key: 'errors.projectFiles.tooLarge' },
            { cause: error }
          )
        throw error
      })
    const decoded = bytes && textCodec.decode(bytes)
    if (!decoded)
      throw userFacingError('VALIDATION', `不是可预览的文本文件：${file.requested}`, {
        key: 'errors.projectFiles.notText',
      })

    const maxChars = clampProjectFileLimit(request.maxChars, ProjectFileLimits.previewChars)
    return {
      projectRoot: root,
      path: toProjectRelativePath(root, file.requested),
      content: decoded.content.slice(0, maxChars),
      size: stats.size,
      modifiedAt: stats.mtimeMs,
      totalLines: decoded.content.split(/\r?\n/u).length,
      truncated: decoded.content.length > maxChars,
      revision: createHash('sha256').update(bytes!).digest('hex'),
    }
  }

  public async writeFile(
    request: WorkspaceProjectWriteFileRequest
  ): Promise<WorkspaceProjectReadFileResult> {
    const root = await this.resolveRoot(request)
    const file = await this.resolveInside(root, request.path)
    const bytes = await textFileIo.readBounded(file.real, ProjectFileLimits.previewBytes)
    const decoded = bytes && textCodec.decode(bytes)
    if (!decoded)
      throw userFacingError('VALIDATION', 'Cannot edit a binary file.', {
        key: 'errors.projectFiles.notText',
      })
    if (createHash('sha256').update(bytes!).digest('hex') !== request.expectedRevision)
      throw userFacingError('CONFLICT', 'File changed since it was opened.', {
        key: 'errors.projectFiles.externalChange',
      })
    const encoded = textCodec.encodePreserving(
      bytes!,
      decoded.content,
      request.content,
      decoded.encoding
    )
    await textFileIo.writeBytes(file.real, encoded, { expected: { exists: true, bytes: bytes! } })
    return this.readFile({ ...request, maxChars: ProjectFileLimits.previewChars.max })
  }

  public async watchFiles(
    request: { sessionId: string; projectRoot: string },
    changed: (paths: string[]) => void
  ): Promise<() => void> {
    const root = await this.resolveRoot(request)
    const watcher = new ProjectFileWatch(root, changed)
    return () => watcher.close()
  }

  public async searchEntries(
    request: WorkspaceProjectSearchEntriesRequest
  ): Promise<WorkspaceProjectSearchEntriesResult> {
    const root = await this.resolveRoot(request)
    const base = await this.resolveInside(root, request.path ?? '.')
    const result = await this.search.search(base.real, {
      query: request.query,
      mode: 'paths',
      limit: clampProjectFileLimit(request.limit, ProjectFileLimits.searchResults),
      maxDepth: request.maxDepth,
      includeHidden: request.includeHidden,
    })
    return {
      projectRoot: root,
      query: request.query,
      entries: (result.entries ?? []).map((entry) => ({
        name: basename(entry.path),
        path: toProjectRelativePath(root, join(base.requested, entry.path)),
        type: entry.type,
        size: null,
        modifiedAt: null,
        hasChildren: entry.type === 'directory',
      })),
      truncated: result.truncated,
    }
  }

  public async searchContent(
    request: WorkspaceProjectSearchContentRequest
  ): Promise<WorkspaceProjectSearchContentResult> {
    const root = await this.resolveRoot(request)
    const base = await this.resolveInside(root, request.path ?? '.')
    const result = await this.search.search(base.real, {
      query: request.query,
      mode: 'content',
      limit: clampProjectFileLimit(request.limit, ProjectFileLimits.searchResults),
      maxDepth: request.maxDepth,
      maxResultsPerFile: request.maxResultsPerFile,
      includeHidden: request.includeHidden,
    })
    return {
      projectRoot: root,
      query: request.query,
      matches: (result.matches ?? []).map((match) => ({
        ...match,
        path: toProjectRelativePath(root, join(base.requested, match.path)),
      })),
      truncated: result.truncated,
    }
  }

  /** 只认会话已登记的项目根；返回解开符号链接后的根，后面的路径都以它为准。 */
  private async resolveRoot(request: { sessionId: string; projectRoot: string }): Promise<string> {
    if (!this.roots.hasKnownUserRoot(request.sessionId, request.projectRoot))
      throw userFacingError('PERMISSION', `不是这个会话的项目根：${request.projectRoot}`, {
        key: 'errors.projectFiles.unknownRoot',
      })
    return realpath(request.projectRoot)
  }

  /** 路径按项目根解析，拼出来的与解开符号链接后的都必须在根内。 */
  private async resolveInside(root: string, path: string): Promise<ProjectPath> {
    const requested = resolve(root, path.trim() || '.')
    if (!isSameOrChild(root, requested))
      throw userFacingError('PERMISSION', `路径超出项目根：${path}`, {
        key: 'errors.projectFiles.outsideRoot',
      })
    const real = await realpath(requested).catch((error: unknown) => {
      throw userFacingError(
        'NOT_FOUND',
        `找不到：${requested}`,
        { key: 'errors.projectFiles.notFound' },
        { cause: error }
      )
    })
    if (!isSameOrChild(root, real))
      throw userFacingError('PERMISSION', `符号链接指到了项目根外：${path}`, {
        key: 'errors.projectFiles.outsideRoot',
      })
    return { requested, real }
  }

  /** 一个目录条目；指到根外或已失效的符号链接、以及既不是文件也不是目录的条目不列。 */
  private async toEntry(
    entry: Dirent,
    context: DirectoryListingContext
  ): Promise<Nullable<WorkspaceProjectDirectoryEntry>> {
    const requested = join(context.directory.requested, entry.name)
    const target = await this.resolveEntryTarget(context.root, requested, entry)
    if (!target) return null

    return {
      name: entry.name,
      path: toProjectRelativePath(context.root, requested),
      type: target.isDirectory ? 'directory' : 'file',
      size: target.size,
      modifiedAt: target.modifiedAt,
      gitIgnored: context.directoryIgnored || context.ignored.has(requested),
      hasChildren:
        target.isDirectory &&
        (!context.probeChildren || (await this.hasListedChildren(target.real, context))),
    }
  }

  /** 普通条目不逐个 stat（打开文件时才给精确信息）；符号链接解开后看它指向什么，断链不列。 */
  private async resolveEntryTarget(
    root: string,
    requested: string,
    entry: Dirent
  ): Promise<
    Nullable<{
      real: string
      isDirectory: boolean
      size: Nullable<number>
      modifiedAt: Nullable<number>
    }>
  > {
    if (entry.isDirectory() || entry.isFile())
      return { real: requested, isDirectory: entry.isDirectory(), size: null, modifiedAt: null }
    if (!entry.isSymbolicLink()) return null

    const real = await realpath(requested).catch((error: unknown) => {
      if (isUnreadableProjectEntry(error)) return null
      throw error
    })
    if (!real || !isSameOrChild(root, real)) return null
    const stats = await stat(real)
    if (!stats.isDirectory() && !stats.isFile()) return null
    return {
      real,
      isDirectory: stats.isDirectory(),
      size: stats.isFile() ? stats.size : null,
      modifiedAt: stats.mtimeMs,
    }
  }

  /**
   * 子目录里有没有会被列出的条目；读不了的目录当作没有。读不了的错误有的在打开时就报，有的
   * 要到第一次读才报（Bun 的 opendir 是惰性的），所以整段读取一起兜。
   */
  private async hasListedChildren(
    directory: string,
    context: DirectoryListingContext
  ): Promise<boolean> {
    try {
      for await (const child of await opendir(directory)) {
        if (isListedProjectEntry(child.name, context.includeHidden)) return true
      }
      return false
    } catch (error) {
      if (isUnreadableProjectEntry(error)) return false
      throw error
    }
  }
}
