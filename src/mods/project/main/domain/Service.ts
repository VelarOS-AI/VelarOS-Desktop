import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import type { WorkspaceRootService } from '@main/host/workspaces/WorkspaceBindingService'
import {
  isEmpty,
  isFalse,
  isNonBlankString,
  isPlainObject,
  isPositiveNumber,
  isPresent,
  Log,
  optionalWhen,
  toNullable,
  unique,
} from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type {
  ProjectCommandResult,
  ProjectFileEntry,
  ProjectFindFilesOptions,
  ProjectGitBranch,
  ProjectGitCommitResult,
  ProjectGitDiffOptions,
  ProjectGitDiffResult,
  ProjectGitFileAction,
  ProjectGitFileActionResult,
  ProjectGitFileStatusEntry,
  ProjectGitLineStats,
  ProjectGitLogEntry,
  ProjectGitLogOptions,
  ProjectGitRemoteActionResult,
  ProjectGitRestoreResult,
  ProjectGitStatusResult,
  ProjectInfo,
  ProjectListOptions,
  ProjectReadFileResult,
  ProjectRunCommandOptions,
  ProjectSearchMatch,
  ProjectSearchOptions,
  ProjectWriteFileOptions,
} from '@velaros-ai/project'
import type {
  EditIntent,
  FileListEntry,
  ProjectKernel,
  ReadResult,
  SearchHit,
} from '@velaros-ai/project'

import type { DesktopProjectFileChangePreviewResult } from '@velaros/ipc'
import type {
  DesktopProjectCheckpointCaptureResult,
  DesktopProjectCheckpointDiffResult,
  DesktopProjectCheckpointPathRestoreResult,
  DesktopProjectCheckpointRestoreResult,
  DesktopProjectRunChangesCaptureResult,
  ProjectCheckpointPathRestore,
  ProjectCheckpointSnapshot,
} from '@velaros/ipc'
import {
  type DesktopProjectFileRestoreResult,
  type DesktopProjectFileRollbackResult,
  type ProjectGitRemoteActionOptions,
} from '@velaros/ipc'

import type { WorkspaceCollaborationCoordinator } from '../collaboration'
import type { WorkspaceRunAttribution } from '../snapshot/WorkspaceRunAttribution'
import type { WorkspaceSnapshotService } from '../snapshot/WorkspaceSnapshotService'
import type { CommandRunner } from '../storage/commands/Runner'
import type { GitStore } from '../storage/git/Store'

import type { ProjectKernelRegistry } from './KernelRegistry'
import { createsMissingFile, type WorkspaceTransactionPreviewCache } from './PreviewCache'
import { createUnknownProjectInfo, readWorkspacePackageJson } from './ProjectMetadata'

const DEFAULT_LIST_LIMIT = 200
const DEFAULT_LIST_MAX_DEPTH = 3
const log = Log.tag('WorkspaceDomainService')

interface WorkspaceFilesChangedEventPayload {
  rootPath: string
  paths: string[]
  sessionIds: string[]
  source?: 'filesystem-watch' | 'file-change-transaction'
  changedAt: number
}

type NotifyWorkspaceFilesChanged = (event: WorkspaceFilesChangedEventPayload) => void

type PreviewEntryForFileChangeEvent = {
  rootPath: string
  sessionId: string
  preview: DesktopProjectFileChangePreviewResult
  previews?: DesktopProjectFileChangePreviewResult[]
}

// ---------------------------------------------------------------------------
// 适配器：工作区内核类型到桌面类型。
// ---------------------------------------------------------------------------

function kernelEntryToFileEntry(entry: FileListEntry): ProjectFileEntry {
  return { path: entry.path, type: entry.type }
}

function kernelReadToFileResult(result: ReadResult, requestedPath: string): ProjectReadFileResult {
  const fileContent = result.content ?? ''
  const startLine = result.range?.startLine ?? 1
  const totalLines = result.totalLines ?? fileContent.split('\n').length
  const endLine = result.range?.endLine ?? totalLines
  // 总字符数来自完整文件快照，返回字符数是本次返回片段。
  const totalChars = result.snapshot?.size ?? fileContent.length
  return {
    path: result.snapshot?.path ?? requestedPath,
    content: fileContent,
    startLine,
    endLine,
    totalLines,
    totalChars,
    returnedChars: fileContent.length,
    truncated: !!result.truncated,
    hasMore: !!result.hasMore,
    nextStartLine: result.nextStartLine,
    remainingLines: result.remainingLines,
  }
}

function kernelHitToSearchMatch(hit: SearchHit, _contextLines: number): ProjectSearchMatch {
  const line = hit.range?.startLine ?? 0
  const column = isPositiveNumber(hit.range?.startColumn) ? hit.range.startColumn : 0
  return {
    path: hit.path,
    line,
    column,
    excerpt: hit.snippet ?? '',
  }
}

/** 最小通配匹配：支持单星和双星通配符。 */
function simpleGlobMatch(path: string, glob: string): boolean {
  const pattern = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '__DSTAR__')
    .replace(/\*/g, '[^/]*')
    .replace(/__DSTAR__/g, '.*')
  return new RegExp(`^${pattern}$`).test(path)
}

/** Read package.json and return basic project info. */
async function detectProjectInfo(kernel: ProjectKernel, rootPath: string): Promise<ProjectInfo> {
  const pkg = await readWorkspacePackageJson(kernel, rootPath, log)
  if (!pkg) return createUnknownProjectInfo()

  const scripts = Object.keys(pkg.scripts ?? {})
  return {
    name: toNullable(pkg.name),
    version: toNullable(pkg.version),
    packageManager: detectPackageManager(rootPath),
    framework: detectFramework(pkg),
    language: detectJavaScriptLanguage(rootPath, pkg),
    scripts,
    hasTests: scripts.some((s: string) => s.includes('test')),
    hasBuild: scripts.some((s: string) => s.includes('build')),
    hasLint: scripts.some((s: string) => s.includes('lint')),
    hasTypeCheck: scripts.some((s: string) => s.includes('typecheck') || s.includes('tsc')),
  }
}

function detectJavaScriptLanguage(rootPath: string, pkg: Record<string, any>): string {
  const deps = {
    ...readObjectRecord(pkg.dependencies),
    ...readObjectRecord(pkg.devDependencies),
  }
  if (existsSync(join(rootPath, 'tsconfig.json')) || deps['typescript']) return 'typescript'
  return 'javascript'
}

/** 探测项目使用的包管理器；按 lock 文件存在性判定。 */
function detectPackageManager(rootPath: string): ProjectInfo['packageManager'] {
  if (existsSync(join(rootPath, 'bun.lock'))) return 'bun'
  if (existsSync(join(rootPath, 'pnpm-lock.yaml'))) return 'pnpm'
  if (existsSync(join(rootPath, 'yarn.lock'))) return 'yarn'
  if (existsSync(join(rootPath, 'package-lock.json'))) return 'npm'
  return null
}

function detectFramework(pkg: Record<string, any>): Nullable<string> {
  const deps = {
    ...readObjectRecord(pkg.dependencies),
    ...readObjectRecord(pkg.devDependencies),
  }
  if (deps['next']) return 'next'
  if (deps['nuxt']) return 'nuxt'
  if (deps['@angular/core']) return 'angular'
  if (deps['vue']) return 'vue'
  if (deps['svelte']) return 'svelte'
  if (deps['astro']) return 'astro'
  if (deps['remix'] || deps['@remix-run/react']) return 'remix'
  if (deps['electron']) return 'electron'
  if (deps['vite'] || deps['@vitejs/plugin-react']) return 'vite'
  if (deps['react']) return 'react'
  return null
}

function readObjectRecord(value: any): Record<string, any> {
  return isPlainObject(value) ? value : {}
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * WorkspaceDomainService
 *
 * The single façade for all workspace capabilities. After the @velaros-ai/project
 * integration, file mutations (write / delete / move / edit) are delegated to
 * the workspace kernel (prepareEdit → applyEdit). Every other capability —
 * Git, code symbols, impact analysis, project info, commands — continues to
 * be served by its dedicated store until those capabilities are migrated into
 * workspace plugins.
 */
class WorkspaceDomainService {
  constructor(
    private readonly commandRunner: CommandRunner,
    private readonly gitStore: GitStore,
    private readonly kernelRegistry: ProjectKernelRegistry,
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly txPreviewCache: WorkspaceTransactionPreviewCache,
    private readonly snapshotService: WorkspaceSnapshotService,
    private readonly notifyWorkspaceFilesChanged?: NotifyWorkspaceFilesChanged,
    private readonly workspaceCollaborationCoordinator?: WorkspaceCollaborationCoordinator,
    /** 每轮改动的归属账本：用户在界面上亲手做的改动（撤销 / 恢复、Git 操作）经它记成 AI 之外的。 */
    private readonly runAttribution?: WorkspaceRunAttribution
  ) {}

  // ── Kernel access ──────────────────────────────────────────────────────

  /** Returns the workspace kernel for the current execution root, creating it lazily. */
  public async getKernel(): Promise<ProjectKernel> {
    return this.kernelRegistry.getOrCreate(this.getRootPath())
  }

  public async getKernelForRoot(rootPath: string): Promise<ProjectKernel> {
    return this.kernelRegistry.getOrCreate(rootPath)
  }

  // ── Root ───────────────────────────────────────────────────────────────

  public getRootPath(): string {
    // Reads the current execution root from AsyncLocalStorage context.
    // All external callers (IPC, browser, agent) must wrap calls inside
    // workspaceRootService.runWithSessionContext() to populate this context.
    return this.workspaceRootService.getExecutionRootPath()
  }

  // ── File listing / searching — all via workspace kernel ─────────────────

  public async listFiles(options: ProjectListOptions = {}): Promise<ProjectFileEntry[]> {
    const kernel = await this.getKernel()
    const limit = options.limit ?? DEFAULT_LIST_LIMIT
    const entries = await kernel.listFiles({
      path: options.path ?? '.',
      include: options.include,
      exclude: options.exclude,
      excludeGitignored: options.excludeGitignored,
      recursive: !!options.recursive,
      maxDepth: options.maxDepth ?? DEFAULT_LIST_MAX_DEPTH,
      maxFiles: limit + 1,
    })
    return entries.slice(0, limit).map(kernelEntryToFileEntry)
  }

  public async findFiles(options: ProjectFindFilesOptions): Promise<ProjectFileEntry[]> {
    const kernel = await this.getKernel()
    const limit = options.limit ?? DEFAULT_LIST_LIMIT
    const derivedInclude = options.glob
      ? [options.glob]
      : options.extensions?.map((extension) => `**/*.${extension.replace(/^\./, '')}`)
    const all = await kernel.listFiles({
      path: options.path,
      include: options.include ?? derivedInclude,
      exclude: options.exclude,
      excludeGitignored: options.excludeGitignored,
      recursive: true,
      maxDepth: options.maxDepth ?? 12,
      maxFiles: limit * 8,
    })
    const results: ProjectFileEntry[] = []
    for (const entry of all) {
      if (results.length >= limit) break
      if (
        !!options.entryTypes &&
        !isEmpty(options.entryTypes) &&
        !options.entryTypes.includes(entry.type)
      )
        continue
      if (!!options.extensions && !isEmpty(options.extensions) && entry.type === 'file') {
        const ext = entry.path.split('.').pop() ?? ''
        if (!options.extensions.includes(ext)) continue
      }
      if (options.glob && !simpleGlobMatch(entry.path, options.glob)) continue
      if (options.query) {
        const q = options.query.toLowerCase()
        const name = entry.path.split('/').pop() ?? ''
        if (!entry.path.toLowerCase().includes(q) && !name.toLowerCase().includes(q)) continue
      }
      results.push(kernelEntryToFileEntry(entry))
    }
    return results
  }

  public async readFile(
    filePath: string,
    startLine?: number,
    endLine?: number,
    maxChars?: number,
    _sessionId?: LooseOptional<string>
  ): Promise<ProjectReadFileResult> {
    const kernel = await this.getKernel()
    const result = await kernel.read({
      path: filePath,
      range: optionalWhen(isPresent(startLine), { startLine, endLine }),
      maxBytes: maxChars,
    })
    return kernelReadToFileResult(result, filePath)
  }

  public async readFiles(
    paths: string[],
    startLine?: number,
    endLine?: number,
    maxChars?: number,
    _sessionId?: LooseOptional<string>
  ): Promise<ProjectReadFileResult[]> {
    return Promise.all(paths.map((p) => this.readFile(p, startLine, endLine, maxChars)))
  }

  public async searchInFiles(options: ProjectSearchOptions): Promise<ProjectSearchMatch[]> {
    const kernel = await this.getKernel()
    const result = await kernel.search({
      query: options.query,
      root: options.path,
      include: options.glob ? [options.glob] : options.extensions?.map((e) => `**/*.${e}`),
      exclude: options.exclude,
      excludeGitignored: options.excludeGitignored,
      maxResults: options.limit ?? 100,
      regex: !!options.regex,
      caseSensitive: !!options.caseSensitive,
    })
    return result.hits.map((hit) => kernelHitToSearchMatch(hit, options.contextLines ?? 0))
  }

  // ── 项目信息与校验 ────────────────────────────────────────────────────

  /** 读取当前工作区的项目类型、包管理器和常用脚本信息。 */
  public async getProjectInfo(): Promise<ProjectInfo> {
    return detectProjectInfo(await this.getKernel(), this.getRootPath())
  }

  public async getProjectInfoForRoot(rootPath: string): Promise<ProjectInfo> {
    return detectProjectInfo(await this.getKernelForRoot(rootPath), rootPath)
  }

  // ── Git 状态与分支操作 ────────────────────────────────────────────────

  /** 读取当前工作区的 Git 状态摘要。 */
  public async getGitStatus(): Promise<ProjectGitStatusResult> {
    return this.gitStore.getStatus()
  }

  /** 列出当前工作区中发生变更的 Git 文件。 */
  public async listChangedFiles(): Promise<ProjectGitFileStatusEntry[]> {
    return this.gitStore.listChangedFiles()
  }

  /** 列出当前仓库的本地和远端分支。 */
  public async listGitBranches(): Promise<ProjectGitBranch[]> {
    return this.gitStore.listBranches()
  }

  /** 按选项读取当前仓库的 Git 提交历史。 */
  public async listGitCommits(options?: ProjectGitLogOptions): Promise<ProjectGitLogEntry[]> {
    return this.gitStore.listCommits(options)
  }

  /** 统计当前工作区 Git 变更的增删行数。 */
  public async getGitLineStats(): Promise<ProjectGitLineStats> {
    return this.gitStore.getLineStats()
  }

  /** 读取当前分支名（轻量，不拉完整 status）。 */
  public async getGitCurrentBranch(): Promise<Nullable<string>> {
    return this.gitStore.getCurrentBranchName()
  }

  /** 初始化当前工作区为 Git 仓库。 */
  public async initializeGitRepository(): Promise<void> {
    return this.gitStore.initializeRepository()
  }

  /** 读取当前工作区指定范围的 Git diff。 */
  public async getGitDiff(options?: ProjectGitDiffOptions): Promise<ProjectGitDiffResult> {
    return this.gitStore.getDiff(options)
  }

  /** 读取某个提交下单个文件的完整内容。 */
  public async getGitFileAtCommit(commitSha: string, path: string): Promise<string> {
    return this.gitStore.showFileAtCommit(commitSha, path)
  }

  /** 对单个 Git 文件执行暂存、取消暂存或还原等操作。 */
  public async performGitFileAction(
    path: string,
    action: ProjectGitFileAction
  ): Promise<ProjectGitFileActionResult> {
    return this.gitStore.performFileAction(path, action)
  }

  /** 提交当前工作区的全部或指定路径变更。 */
  public async commitAllGitChanges(
    message?: string,
    paths?: readonly string[]
  ): Promise<ProjectGitCommitResult> {
    return this.gitStore.commitAllChanges(message, paths)
  }

  /** 切换到指定 Git 分支，必要时可创建分支。 */
  public async switchGitBranch(
    branch: string,
    options?: { create?: boolean; startPoint?: string }
  ): Promise<void> {
    return this.gitStore.switchBranch(branch, options)
  }

  /** 从当前提交创建新的 Git 分支。 */
  public async createGitBranch(branch: string): Promise<void> {
    return this.gitStore.createBranch(branch)
  }

  /** 获取远程跟踪引用，但不合并到当前分支。 */
  public async fetchGitRemotes(
    options: ProjectGitRemoteActionOptions = {}
  ): Promise<ProjectGitRemoteActionResult> {
    return this.gitStore.fetchRemotes(options)
  }

  /** 从远端更新当前 Git 分支。 */
  public async updateCurrentGitBranch(
    options: ProjectGitRemoteActionOptions = {}
  ): Promise<ProjectGitRemoteActionResult> {
    return this.gitStore.updateCurrentBranch(options)
  }

  /** 将当前 Git 分支推送到远端。 */
  public async uploadCurrentGitBranch(
    options: ProjectGitRemoteActionOptions = {}
  ): Promise<ProjectGitRemoteActionResult> {
    return this.gitStore.uploadCurrentBranch(options)
  }

  /** 把指定提交内容恢复到当前工作区。 */
  public async restoreGitCommitToWorkingTree(
    commitSha: string
  ): Promise<Nullable<ProjectGitRestoreResult>> {
    return this.gitStore.restoreCommitToWorkingTree(commitSha)
  }

  /**
   * 跑一次用户在 Desktop 界面上亲手做的工作区改动（Git 操作等）：这期间变的文件、给出的路径都记成
   * AI 之外的改动，正在跑的一轮不把它们算成 Agent 的，回溯也不会替用户撤掉。
   */
  public runUserWorkspaceMutation<T>(
    rootPath: string,
    paths: LooseOptional<readonly string[]>,
    action: () => Promise<T>
  ): Promise<T> {
    if (!this.runAttribution) return action()
    return this.runAttribution.runUserMutation(
      { workspaceRoot: rootPath, paths: paths ?? [] },
      action
    )
  }

  // ── Commands ───────────────────────────────────────────────────────────

  public async runCommand(
    command: string,
    options?: ProjectRunCommandOptions,
    allowDangerous?: boolean,
    abortSignal?: AbortSignal
  ): Promise<ProjectCommandResult> {
    return this.commandRunner.runCommand(command, options, allowDangerous, abortSignal)
  }

  // ── 文件写入（浏览器工作区和非智能体路径）───────────────────────────────

  /**
   * 通过工作区内核写入文件。
   * 供浏览器工作区工具和其他非智能体路径使用。
   * 智能体工具应该直接使用工作区准备编辑和应用编辑工具。
   */
  public async writeFile(
    filePath: string,
    content: string,
    options?: ProjectWriteFileOptions,
    _sessionId?: LooseOptional<string>
  ): Promise<{ path: string; bytes: number; created: boolean; changed: boolean }> {
    const kernel = await this.getKernel()
    const tx = await kernel.prepareEdit({
      operations: [
        {
          operation: {
            type: 'create_file',
            path: filePath,
            content,
            overwrite: !!options?.overwrite,
          },
        },
      ],
    })
    await kernel.applyEdit({ transactionId: tx.transactionId })
    // 不再在这里兜底调用 txPreviewCache.recordPrepared：
    //   - kernel 在 AfterPrepareEdit hook 里已经注册了同样的逻辑（见
    //     ProjectKernelRegistry.registerTransactionCacheHooks）；
    //   - 重复调用会让“key 已存在”的判断失效，从而把当前 tx 重新插回 Map 末尾，
    //     可能误淘汰其他真正较旧的事务条目。
    const patch = tx.patches[0]
    return {
      path: patch?.path ?? filePath,
      bytes: patch?.newContent ? new TextEncoder().encode(patch.newContent).length : 0,
      created: isPresent(patch) && createsMissingFile(patch),
      changed: true,
    }
  }

  // ── 文件变更预览和回退（通信接口）──────────────────────────────────────

  /**
   * 返回某次事务的前后变更预览。
   * changeId 对应工作区内核返回的 transactionId。
   */
  public async getFileChangePreview(
    changeId: string,
    path?: string
  ): Promise<DesktopProjectFileChangePreviewResult> {
    const entry = this.getOwnedPreviewEntry(changeId, '变更预览不存在或已失效。')
    return this.selectPreviewForPath(entry, path)
  }

  /** 回退已经应用的文件变更事务。 */
  public async rollbackFileChange(
    changeId: string,
    path?: string
  ): Promise<DesktopProjectFileRollbackResult> {
    const entry = this.getOwnedPreviewEntry(changeId, '找不到回退快照。')
    const selectedPreview = path ? this.selectPreviewForPath(entry, path) : null
    const mutationEntry = selectedPreview
      ? { ...entry, preview: selectedPreview, previews: [selectedPreview] }
      : entry
    this.assertPreviewRevertAvailable(mutationEntry, '该变更快照仅用于展示，无法回退。')

    await this.runFileChangeTransactionMutation(
      mutationEntry,
      'rollback file change transaction',
      async () => {
        const kernel = await this.kernelRegistry.getOrCreate(mutationEntry.rootPath)
        if (!selectedPreview && kernel.getTransaction(changeId)) {
          await kernel.rollback({ transactionId: changeId })
        } else {
          await this.replayFileChangePreview(kernel, mutationEntry, 'rollback')
          if (selectedPreview) {
            this.txPreviewCache.markPathRolledBack(changeId, selectedPreview.path)
          } else {
            this.txPreviewCache.markRolledBack(changeId)
          }
        }
        this.emitWorkspaceFilesChangedForPreviewEntry(mutationEntry)
      }
    )

    return {
      changeId,
      path: mutationEntry.preview.path,
      rolledBack: true,
      alreadyRolledBack: false,
    }
  }

  /** Re-apply a previously rolled-back transaction. */
  public async restoreFileChange(
    changeId: string,
    path?: string
  ): Promise<DesktopProjectFileRestoreResult> {
    const entry = this.getOwnedPreviewEntry(changeId, '找不到恢复快照。')
    const selectedPreview = path ? this.selectPreviewForPath(entry, path) : null
    const mutationEntry = selectedPreview
      ? { ...entry, preview: selectedPreview, previews: [selectedPreview] }
      : entry
    this.assertPreviewRevertAvailable(mutationEntry, '该变更快照仅用于展示，无法恢复。')

    await this.runFileChangeTransactionMutation(
      mutationEntry,
      'restore file change transaction',
      async () => {
        const kernel = await this.kernelRegistry.getOrCreate(mutationEntry.rootPath)
        if (!selectedPreview && kernel.getTransaction(changeId)) {
          await kernel.applyEdit({ transactionId: changeId })
        } else {
          await this.replayFileChangePreview(kernel, mutationEntry, 'restore')
          if (selectedPreview) {
            this.txPreviewCache.markPathApplied(changeId, selectedPreview.path)
          } else {
            this.txPreviewCache.markApplied(changeId)
          }
        }
        this.emitWorkspaceFilesChangedForPreviewEntry(mutationEntry)
      }
    )

    return {
      changeId,
      path: mutationEntry.preview.path,
      rolledBack: false,
      alreadyRestored: false,
    }
  }

  /**
   * 拿到属于当前会话的事务预览条目；不属于则抛 NOT_FOUND。
   *
   * 之前的实现碰到“条目命中但根目录与当前会话根不同”时，会直接用条目根目录
   * 重新初始化内核，等于让一个会话通过另一个会话拥有的变更标识操作其工作区。
   * 这里改成严格归属性校验：事务必须带 sessionId，且必须等于当前调用上下文。
   */
  private getOwnedPreviewEntry(changeId: string, notFoundMessage: string) {
    const entry = this.txPreviewCache.get(changeId)
    if (!entry) {
      throw new AppError('NOT_FOUND', `${notFoundMessage} changeId: ${changeId}`)
    }

    const currentSessionId = this.workspaceRootService.getCurrentSessionId()
    if (!currentSessionId || entry.sessionId !== currentSessionId) {
      throw new AppError('NOT_FOUND', `${notFoundMessage} changeId: ${changeId}`)
    }

    return entry
  }

  private assertPreviewRevertAvailable(
    entry: {
      preview: DesktopProjectFileChangePreviewResult
      previews?: DesktopProjectFileChangePreviewResult[]
    },
    message: string
  ): void {
    // 整事务重放会逐个文件写回：任何一个文件拿不到原文，都不能让这次重放把它截空。
    const previews = entry.previews?.length ? entry.previews : [entry.preview]
    if (previews.some((preview) => isFalse(preview.revertAvailable))) {
      throw new AppError('NOT_FOUND', message)
    }
  }

  private async replayFileChangePreview(
    kernel: ProjectKernel,
    entry: PreviewEntryForFileChangeEvent,
    mode: 'rollback' | 'restore'
  ): Promise<void> {
    const previews = entry.previews?.length ? entry.previews : [entry.preview]
    const orderedPreviews = mode === 'rollback' ? [...previews].reverse() : previews
    const operations: EditIntent[] = []
    for (const preview of orderedPreviews) {
      const intent = this.toReplayEditIntent(preview, mode)
      if (intent.operation.type === 'delete_file') {
        const current = await kernel.stat({ path: preview.path })
        if (!current.exists) continue
      }
      operations.push(intent)
    }
    if (isEmpty(operations)) return

    const tx = await kernel.prepareEdit({
      operations,
      metadata: {
        source: 'file-change-preview-replay',
        mode,
        originalTransactionId: entry.preview.changeId,
      },
    })
    await kernel.applyEdit({ transactionId: tx.transactionId })
  }

  private toReplayEditIntent(
    preview: DesktopProjectFileChangePreviewResult,
    mode: 'rollback' | 'restore'
  ): EditIntent {
    const deleted = !!preview.deleted
    if (mode === 'rollback') {
      if (preview.created) return { operation: { type: 'delete_file', path: preview.path } }
      return {
        operation: {
          type: 'create_file',
          path: preview.path,
          content: preview.beforeContent,
          overwrite: true,
        },
      }
    }

    if (deleted) return { operation: { type: 'delete_file', path: preview.path } }
    return {
      operation: {
        type: 'create_file',
        path: preview.path,
        content: preview.afterContent,
        overwrite: true,
      },
    }
  }

  private selectPreviewForPath(
    entry: {
      rootPath?: string
      preview: DesktopProjectFileChangePreviewResult
      previews?: DesktopProjectFileChangePreviewResult[]
    },
    path?: string
  ): DesktopProjectFileChangePreviewResult {
    const requestedPath = path?.trim()
    if (!requestedPath) return entry.preview

    const normalizedRequestedPath = this.normalizePreviewPath(requestedPath, entry.rootPath)
    const previews = isEmpty(entry.previews ?? [])
      ? [entry.preview]
      : (entry.previews ?? [entry.preview])
    const match = previews.find((preview) => {
      const normalizedPreviewPath = this.normalizePreviewPath(preview.path, entry.rootPath)
      return normalizedPreviewPath === normalizedRequestedPath
    })

    if (!match) {
      throw new AppError(
        'NOT_FOUND',
        `变更预览不存在或已失效。changeId: ${entry.preview.changeId}, path: ${requestedPath}`
      )
    }

    return match
  }

  private normalizePreviewPath(path: string, rootPath?: string): string {
    const normalizedPath = path.trim().replaceAll('\\', '/').replace(/\/+$/u, '')
    const normalizedRoot = rootPath?.trim().replaceAll('\\', '/').replace(/\/+$/u, '')
    if (normalizedRoot && normalizedPath.startsWith(`${normalizedRoot}/`))
      return normalizedPath.slice(normalizedRoot.length + 1)
    return normalizedPath.replace(/^\/+/, '')
  }

  private async runFileChangeTransactionMutation<T>(
    entry: PreviewEntryForFileChangeEvent,
    operation: string,
    action: () => Promise<T>
  ): Promise<T> {
    const coordinator = this.workspaceCollaborationCoordinator
    if (!coordinator)
      return this.runUserWorkspaceMutation(entry.rootPath, this.collectPreviewPaths(entry), action)

    const sessionId = this.resolvePreviewSessionId(entry)
    coordinator.assertNoActiveActors({
      rootPath: entry.rootPath,
      operation,
      sessionId,
      kinds: ['main-agent'],
    })

    const actor = coordinator.registerActor({
      actorId: `file-change-transaction:${sessionId}:${randomUUID()}`,
      kind: 'file-change-transaction',
      rootPath: entry.rootPath,
      sessionId,
      status: 'mutating',
      summary: operation,
    })

    try {
      // 撤销 / 恢复一处改动是用户亲手做的：内核这次写入不算 Agent 的，改到的文件记成 AI 之外的改动。
      return await this.runUserWorkspaceMutation(
        entry.rootPath,
        this.collectPreviewPaths(entry),
        () =>
          coordinator.withLease(
            {
              actorId: actor.actorId,
              rootPath: entry.rootPath,
              resourceKind: 'path-write',
              operation,
              paths: this.collectPreviewPaths(entry),
            },
            action
          )
      )
    } finally {
      actor.complete()
    }
  }

  private emitWorkspaceFilesChangedForPreviewEntry(entry: PreviewEntryForFileChangeEvent): void {
    if (!this.notifyWorkspaceFilesChanged) return

    const sessionId = this.resolvePreviewSessionId(entry)

    const paths = this.collectPreviewPaths(entry)
    if (isEmpty(paths)) return

    this.notifyWorkspaceFilesChanged({
      rootPath: entry.rootPath,
      paths,
      sessionIds: [sessionId],
      source: 'file-change-transaction',
      changedAt: Date.now(),
    })
  }

  private resolvePreviewSessionId(entry: PreviewEntryForFileChangeEvent): string {
    return entry.sessionId
  }

  private collectPreviewPaths(entry: PreviewEntryForFileChangeEvent): string[] {
    const paths = new Set<string>()
    const previews = entry.previews?.length ? entry.previews : [entry.preview]

    for (const preview of previews) {
      const path = preview.path.trim()
      if (path) paths.add(path)
    }

    return [...paths]
  }

  // ── 线性回退：工作区检查点（git 影子快照）───────────────────────────────

  /**
   * 捕获当前工作区为一个会话检查点。
   *
   * 非 git 根（或捕获失败）时返回 `unsupported`，检查点退化为仅对话回退（不报错）。
   * 底层只写私有 ref、用隔离 index，绝不触碰用户分支/HEAD/index/stash。
   */
  public async captureProjectCheckpoint(input: {
    sessionId: string
    checkpointId: string
    label?: LooseOptional<string>
    rootPath?: LooseOptional<string>
    openRun?: LooseOptional<boolean>
  }): Promise<DesktopProjectCheckpointCaptureResult> {
    const snapshot = await this.snapshotService.capture({
      roots: this.listSessionCheckpointRoots(input.sessionId, input.rootPath),
      sessionId: input.sessionId,
      checkpointId: input.checkpointId,
      label: input.label,
      openRun: input.openRun,
    })
    return {
      checkpointId: input.checkpointId,
      snapshot,
      supported: !isEmpty(snapshot.roots),
    }
  }

  /** 把工作区文件原地还原到某多根快照对应的状态。 */
  public async restoreProjectCheckpoint(
    snapshot: ProjectCheckpointSnapshot
  ): Promise<DesktopProjectCheckpointRestoreResult> {
    return this.snapshotService.restore({ snapshot })
  }

  public async diffProjectCheckpoint(input: {
    before: ProjectCheckpointSnapshot
    after: ProjectCheckpointSnapshot
  }): Promise<DesktopProjectCheckpointDiffResult> {
    return this.snapshotService.diff(input)
  }

  /**
   * 一轮收尾的「本轮改动」：只留这一轮 Agent 改过的文件（见 {@link WorkspaceSnapshotService.captureRunChanges}）。
   * 快照里不属于这个会话的根不采。
   */
  public async captureProjectRunChanges(input: {
    sessionId: string
    checkpointId: string
    before: ProjectCheckpointSnapshot
  }): Promise<DesktopProjectRunChangesCaptureResult> {
    const sessionRoots = new Set(this.listSessionCheckpointRoots(input.sessionId))
    return this.snapshotService.captureRunChanges({
      sessionId: input.sessionId,
      checkpointId: input.checkpointId,
      before: { roots: input.before.roots.filter((entry) => sessionRoots.has(entry.root)) },
    })
  }

  /** 回溯时按路径撤回 Agent 的改动；只接受这个会话登记过的根。 */
  public async restoreProjectCheckpointPaths(input: {
    sessionId: string
    paths: readonly ProjectCheckpointPathRestore[]
  }): Promise<DesktopProjectCheckpointPathRestoreResult> {
    const sessionRoots = new Set(this.listSessionCheckpointRoots(input.sessionId))
    const foreignRoot = input.paths.find((item) => !sessionRoots.has(item.root))
    if (foreignRoot)
      throw new AppError(
        'PERMISSION',
        'Checkpoint path restore targets a root outside the session.',
        undefined,
        {
          root: foreignRoot.root,
          sessionId: input.sessionId,
        }
      )
    return this.snapshotService.restorePaths({ paths: input.paths })
  }

  /** 删除某检查点对应的底层快照对象（会话删除或超出保留上限时调用，幂等）。 */
  public async deleteProjectCheckpoint(input: {
    sessionId: string
    checkpointId: string
    snapshot: ProjectCheckpointSnapshot
  }): Promise<void> {
    await this.snapshotService.deleteCheckpoint({
      sessionId: input.sessionId,
      checkpointId: input.checkpointId,
      snapshot: input.snapshot,
    })
  }

  /**
   * 枚举会话的检查点候选根：默认所有已登记工作区根（去重）。
   * workspace context 传入 rootPath 时只捕获对应根，避免一个 context 的时间线快照跨到另一边。
   *
   * 非 git 根会在 snapshotService.capture 内被探测跳过；这里只负责把 session 当前挂载的根全列出来，
   * 实现「一次检查点覆盖多仓库」。
   */
  private listSessionCheckpointRoots(
    sessionId: string,
    rootPath?: LooseOptional<string>
  ): string[] {
    const roots = unique(
      this.workspaceRootService
        .listRoots(sessionId)
        .map((entry) => entry.path)
        .filter((path): path is string => isNonBlankString(path))
    )
    const normalizedRootPath = rootPath?.trim()
    if (!normalizedRootPath) return roots

    return roots.filter((path) => path === normalizedRootPath)
  }
}

export { WorkspaceDomainService }
