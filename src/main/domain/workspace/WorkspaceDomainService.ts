import { basename, extname, join, relative, resolve } from 'node:path'
import { readdir, stat } from 'node:fs/promises'
import type {
  SystemFileChangePreviewResult,
  SystemRollbackFileChangeResult,
  SystemRestoreFileChangeResult,
  WorkspaceCommandResult,
  WorkspaceFindFilesOptions,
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
  WorkspaceListOptions,
  WorkspaceProjectInfo,
  WorkspaceReadFileResult,
  WorkspaceFileChangeDescriptor,
  WorkspaceRunCommandOptions,
  WorkspaceSearchMatch,
  WorkspaceSearchOptions,
  WorkspaceRunVerificationOptions,
  WorkspaceVerificationRunResult,
} from '@shared/types'
import { AppError } from '@shared/error'
import type { WorkspaceCommandRunner } from '../../storage/workspace/WorkspaceCommandRunner'
import type { WorkspaceGitStore } from '../../storage/workspace/WorkspaceGitStore'
import type { WorkspaceVerificationService } from './WorkspaceVerificationService'
import type { WorkspaceKernelRegistry } from './WorkspaceKernelRegistry'
import type { WorkspaceRootService } from './WorkspaceRootService'
import type { WorkspaceKernel, FileListEntry } from '@velaros/workspace'
import type { PreparedTransaction } from '@velaros/workspace'

const DEFAULT_LIST_LIMIT = 200
const DEFAULT_LIST_MAX_DEPTH = 3

// ---------------------------------------------------------------------------
// Adapters: workspace kernel types → desktop types
// ---------------------------------------------------------------------------

function kernelEntryToFileEntry(entry: FileListEntry): import('@shared/types').WorkspaceFileEntry {
  return { path: entry.path, type: entry.type as 'file' | 'directory' }
}

function kernelReadToFileResult(
  result: import('@velaros/workspace').ReadResult,
  requestedPath: string,
): import('@shared/types').WorkspaceReadFileResult {
  const fileContent = result.content ?? ''
  const startLine = result.range?.startLine ?? 1
  const totalLines = result.totalLines ?? fileContent.split('\n').length
  const endLine = result.range?.endLine ?? totalLines
  // totalChars reflects full file size (from snapshot); returnedChars is the chunk returned.
  const totalChars = result.snapshot?.size ?? fileContent.length
  return {
    path: result.snapshot?.path ?? requestedPath,
    content: fileContent,
    startLine,
    endLine,
    totalLines,
    totalChars,
    returnedChars: fileContent.length,
    truncated: result.truncated ?? false,
    hasMore: result.hasMore ?? false,
    nextStartLine: result.nextStartLine ?? undefined,
    remainingLines: result.remainingLines ?? undefined,
  }
}

function kernelHitToSearchMatch(
  hit: import('@velaros/workspace').SearchHit,
  _contextLines: number,
): import('@shared/types').WorkspaceSearchMatch {
  return {
    path: hit.path,
    line: hit.range?.startLine ?? 0,
    column: hit.range?.startOffset ?? 0,
    excerpt: hit.snippet ?? '',
  }
}

/** Minimal glob match: supports * and ** wildcards. */
function simpleGlobMatch(path: string, glob: string): boolean {
  const pattern = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '__DSTAR__')
    .replace(/\*/g, '[^/]*')
    .replace(/__DSTAR__/g, '.*')
  return new RegExp(`^${pattern}$`).test(path)
}

/** Read package.json and return basic project info. */
async function detectProjectInfo(
  kernel: import('@velaros/workspace').WorkspaceKernel,
  rootPath: string,
): Promise<import('@shared/types').WorkspaceProjectInfo> {
  try {
    const result = await kernel.read({ path: 'package.json' })
    const pkg = JSON.parse(result.content ?? '{}')
    const scripts = Object.keys(pkg.scripts ?? {})
    const pm = detectPackageManager(rootPath)
    return {
      name: pkg.name ?? null,
      version: pkg.version ?? null,
      packageManager: pm as any ?? null,
      framework: detectFramework(pkg),
      language: 'typescript',
      scripts,
      hasTests: scripts.some((s: string) => s.includes('test')),
      hasBuild: scripts.some((s: string) => s.includes('build')),
      hasLint: scripts.some((s: string) => s.includes('lint')),
      hasTypeCheck: scripts.some((s: string) => s.includes('typecheck') || s.includes('tsc')),
    } as import('@shared/types').WorkspaceProjectInfo
  } catch {
    return {
      name: null,
      version: null,
      packageManager: null as any,
      framework: null,
      language: 'unknown',
      scripts: [],
      hasTests: false,
      hasBuild: false,
      hasLint: false,
      hasTypeCheck: false,
    } as import('@shared/types').WorkspaceProjectInfo
  }
}

function detectPackageManager(rootPath: string): string | null {
  // Heuristic: look for lock files in common locations
  // We can't do async FS here, but we'll check synchronously
  const { existsSync } = require('fs')
  if (existsSync(require('path').join(rootPath, 'bun.lock'))) return 'bun'
  if (existsSync(require('path').join(rootPath, 'pnpm-lock.yaml'))) return 'pnpm'
  if (existsSync(require('path').join(rootPath, 'yarn.lock'))) return 'yarn'
  if (existsSync(require('path').join(rootPath, 'package-lock.json'))) return 'npm'
  return null
}

function detectFramework(pkg: Record<string, unknown>): string | null {
  const deps = { ...pkg.dependencies as Record<string, unknown>, ...pkg.devDependencies as Record<string, unknown> }
  if (deps['next']) return 'next'
  if (deps['nuxt']) return 'nuxt'
  if (deps['@angular/core']) return 'angular'
  if (deps['vue']) return 'vue'
  if (deps['react']) return 'react'
  if (deps['svelte']) return 'svelte'
  if (deps['electron']) return 'electron'
  return null
}

// ---------------------------------------------------------------------------
// Internal cache entry for file-change preview / rollback
// ---------------------------------------------------------------------------

interface TransactionPreviewEntry {
  rootPath: string
  preview: SystemFileChangePreviewResult
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * WorkspaceDomainService
 *
 * The single façade for all workspace capabilities. After the @velaros/workspace
 * integration, file mutations (write / delete / move / edit) are delegated to
 * the workspace kernel (prepareEdit → applyEdit). Every other capability —
 * Git, code symbols, impact analysis, project info, commands — continues to
 * be served by its dedicated store until those capabilities are migrated into
 * workspace plugins.
 */
class WorkspaceDomainService {
  /**
   * Cache of recent transactions so that rollback / preview requests coming
   * from the renderer via IPC can be satisfied without re-reading the kernel.
   * Limited to 200 entries (LRU by insertion order via Map iteration).
   */
  private readonly txPreviewCache = new Map<string, TransactionPreviewEntry>()
  private static readonly TX_CACHE_LIMIT = 200

  constructor(
    private readonly workspaceCommandRunner: WorkspaceCommandRunner,
    private readonly workspaceGitStore: WorkspaceGitStore,
    private readonly workspaceVerificationService: WorkspaceVerificationService,
    private readonly kernelRegistry: WorkspaceKernelRegistry,
    private readonly workspaceRootService: WorkspaceRootService,
  ) {}

  // ── Kernel access ──────────────────────────────────────────────────────

  /** Returns the workspace kernel for the current execution root, creating it lazily. */
  async getKernel(): Promise<WorkspaceKernel> {
    return this.kernelRegistry.getOrCreate(this.getRootPath())
  }

  // ── Root ───────────────────────────────────────────────────────────────

  getRootPath(): string {
    // Reads the current execution root from AsyncLocalStorage context.
    // All external callers (IPC, browser, agent) must wrap calls inside
    // workspaceRootService.runWithSessionContext() to populate this context.
    return this.workspaceRootService.getExecutionRootPath()
  }

  // ── File listing / searching — all via workspace kernel ─────────────────

  async listFiles(options: WorkspaceListOptions = {}): Promise<WorkspaceFileEntry[]> {
    const kernel = await this.getKernel()
    const limit = options.limit ?? DEFAULT_LIST_LIMIT
    const entries = await kernel.listFiles({
      path: options.path ?? '.',
      recursive: options.recursive ?? false,
      maxDepth: options.maxDepth ?? DEFAULT_LIST_MAX_DEPTH,
      maxFiles: limit + 1,
    })
    return entries.slice(0, limit).map(kernelEntryToFileEntry)
  }

  async findFiles(options: WorkspaceFindFilesOptions): Promise<WorkspaceFileEntry[]> {
    const kernel = await this.getKernel()
    const limit = options.limit ?? DEFAULT_LIST_LIMIT
    const all = await kernel.listFiles({
      path: options.path,
      recursive: true,
      maxDepth: options.maxDepth ?? 12,
      maxFiles: limit * 8,
    })
    const results: WorkspaceFileEntry[] = []
    for (const entry of all) {
      if (results.length >= limit) break
      if (options.entryTypes?.length && !options.entryTypes.includes(entry.type as 'file' | 'directory')) continue
      if (options.extensions?.length && entry.type === 'file') {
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

  async readFile(
    filePath: string,
    startLine?: number,
    endLine?: number,
    maxChars?: number,
    _sessionId?: string | null,
  ): Promise<WorkspaceReadFileResult> {
    const kernel = await this.getKernel()
    const result = await kernel.read({
      path: filePath,
      range: startLine !== undefined ? { startLine, endLine } : undefined,
      maxBytes: maxChars,
    })
    return kernelReadToFileResult(result, filePath)
  }

  async readFiles(
    paths: string[],
    startLine?: number,
    endLine?: number,
    maxChars?: number,
    _sessionId?: string | null,
  ): Promise<WorkspaceReadFileResult[]> {
    return Promise.all(
      paths.map((p) => this.readFile(p, startLine, endLine, maxChars)),
    )
  }

  async searchInFiles(options: WorkspaceSearchOptions): Promise<WorkspaceSearchMatch[]> {
    const kernel = await this.getKernel()
    const result = await kernel.search({
      query: options.query,
      include: options.glob ? [options.glob] : options.extensions?.map((e) => `**/*.${e}`),
      maxResults: options.limit ?? 100,
      regex: options.regex ?? false,
      caseSensitive: options.caseSensitive ?? false,
    })
    return result.hits.map((hit) => kernelHitToSearchMatch(hit, options.contextLines ?? 0))
  }

  // ── Project info / verification ────────────────────────────────────────

  async getProjectInfo(): Promise<WorkspaceProjectInfo> {
    return detectProjectInfo(await this.getKernel(), this.getRootPath())
  }

  async suggestVerification(
    options?: import('@shared/types').WorkspaceSuggestVerificationOptions,
  ): Promise<import('@shared/types').WorkspaceVerificationPlan> {
    return this.workspaceVerificationService.suggestPlan(options)
  }

  async runVerificationPlan(
    options?: WorkspaceRunVerificationOptions,
  ): Promise<WorkspaceVerificationRunResult> {
    return this.workspaceVerificationService.runVerificationPlan(options)
  }

  // ── Git ────────────────────────────────────────────────────────────────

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
    action: WorkspaceGitFileAction,
  ): Promise<WorkspaceGitFileActionResult> {
    return this.workspaceGitStore.performFileAction(path, action)
  }

  async commitAllGitChanges(
    message?: string,
    paths?: readonly string[],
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
    commitSha: string,
  ): Promise<WorkspaceGitRestoreResult | null> {
    return this.workspaceGitStore.restoreCommitToWorkingTree(commitSha)
  }

  // ── Commands ───────────────────────────────────────────────────────────

  async runCommand(
    command: string,
    options?: WorkspaceRunCommandOptions,
    allowDangerous?: boolean,
  ): Promise<WorkspaceCommandResult> {
    return this.workspaceCommandRunner.runCommand(command, options, allowDangerous)
  }


    // ── File write (for browser workspace and non-agent paths) ──────────────

  /**
   * Write a file via the workspace kernel.
   * Used by browser workspace tools and other non-agent paths.
   * Agent tools should use velaros_workspace_prepare_edit + apply_edit directly.
   */
  async writeFile(
    filePath: string,
    content: string,
    options?: import('@shared/types').WorkspaceWriteFileOptions,
    _sessionId?: string | null,
  ): Promise<{ path: string; bytes: number; created: boolean; changed: boolean }> {
    const kernel = await this.getKernel()
    const tx = await kernel.prepareEdit({
      operations: [{ operation: { type: 'create_file', path: filePath, content, overwrite: options?.overwrite ?? false } }],
    })
    const result = await kernel.applyEdit({ transactionId: tx.transactionId })
    this.cacheTransaction(tx.transactionId, tx)
    const patch = tx.patches[0]
    return {
      path: patch?.path ?? filePath,
      bytes: patch?.newContent ? new TextEncoder().encode(patch.newContent).length : 0,
      created: !patch?.oldContent,
      changed: true,
    }
  }

  // ── File-change preview / rollback (IPC-facing) ────────────────────────

  /**
   * Returns the before/after preview for a transaction.
   * changeId == transactionId from the workspace kernel.
   */
  async getFileChangePreview(changeId: string): Promise<SystemFileChangePreviewResult> {
    const entry = this.txPreviewCache.get(changeId)
    if (!entry) {
      throw new AppError(
        'NOT_FOUND',
        `变更预览不存在或已失效。changeId: ${changeId}`,
      )
    }
    return entry.preview
  }

  /** Roll back an applied transaction. */
  async rollbackFileChange(changeId: string): Promise<SystemRollbackFileChangeResult> {
    const entry = this.txPreviewCache.get(changeId)
    if (!entry) {
      throw new AppError('NOT_FOUND', `找不到回退快照。changeId: ${changeId}`)
    }

    const kernel = await this.kernelRegistry.getOrCreate(entry.rootPath)
    const result = await kernel.rollback({ transactionId: changeId })

    return {
      changeId,
      path: entry.preview.path,
      rolledBack: true,
      alreadyRolledBack: false,
    }
  }

  /** Re-apply a previously rolled-back transaction. */
  async restoreFileChange(changeId: string): Promise<SystemRestoreFileChangeResult> {
    const entry = this.txPreviewCache.get(changeId)
    if (!entry) {
      throw new AppError('NOT_FOUND', `找不到恢复快照。changeId: ${changeId}`)
    }

    const kernel = await this.kernelRegistry.getOrCreate(entry.rootPath)
    await kernel.applyEdit({ transactionId: changeId })

    return {
      changeId,
      path: entry.preview.path,
      rolledBack: false,
      alreadyRestored: false,
    }
  }

  // ── Private helpers ────────────────────────────────────────────────────

  private cacheTransaction(transactionId: string, tx: PreparedTransaction): void {
    // Evict oldest entry when cache is full
    if (this.txPreviewCache.size >= WorkspaceDomainService.TX_CACHE_LIMIT) {
      const firstKey = this.txPreviewCache.keys().next().value
      if (firstKey !== undefined) this.txPreviewCache.delete(firstKey)
    }

    const rootPath = this.getRootPath()
    const firstPatch = tx.patches[0]

    if (!firstPatch) return

    this.txPreviewCache.set(transactionId, {
      rootPath,
      preview: {
        changeId: transactionId,
        path: firstPatch.path,
        created: !firstPatch.oldContent,
        rolledBack: false,
        beforeContent: firstPatch.oldContent ?? '',
        afterContent: firstPatch.newContent ?? '',
      },
    })
  }
}

export { WorkspaceDomainService }
