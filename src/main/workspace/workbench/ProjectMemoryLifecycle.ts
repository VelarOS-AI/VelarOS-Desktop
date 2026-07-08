import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'

import type {
  CodeIndexDiagnostics,
  CodeIndexStatus,
  WorkbenchGetCodeGraphRequest,
  WorkbenchGetCodeGraphResult,
  WorkbenchIndexedTextFile,
  WorkbenchIndexProjectResult,
  WorkbenchProjectAiCodeIndexDiagnostics,
  WorkbenchProjectAiIndexPhase,
  WorkbenchProjectAiIndexStatus,
} from '@velaros/core/types'
import { type TimerLease, TimerScope } from '@velaros/core/utils/TimerScope'

import { isCodeIntelligenceError } from '../../codeIntelligence/errors'
import type { CodeIntelligenceService } from '../../codeIntelligence/Service'

const log = Log.tag('ProjectMemoryLifecycle')
const DefaultCodeGraphSyncDebounceMs = 750

const CodeGraphCodeFileExtensions = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'mts',
  'cts',
  'vue',
  'svelte',
  'astro',
  'py',
  'go',
  'rs',
  'java',
  'kt',
  'kts',
  'rb',
  'php',
  'cs',
  'c',
  'h',
  'cpp',
  'hpp',
  'cc',
  'hh',
  'swift',
  'dart',
])

const CodeGraphProjectManifestPatterns = [
  /^package\.json$/i,
  /^tsconfig(?:\..*)?\.json$/i,
  /^(?:bun\.lockb?|pnpm-lock\.yaml|yarn\.lock|package-lock\.json)$/i,
  /^(?:vite|electron\.vite|next|nuxt|svelte|astro|webpack|rollup|tailwind|postcss|eslint|prettier)\.config\.[cm]?[jt]s$/i,
  /^deno\.jsonc?$/i,
  /^nx\.json$/i,
  /^turbo\.json$/i,
  /^Cargo\.toml$/i,
  /^go\.mod$/i,
  /^pyproject\.toml$/i,
  /^requirements(?:-[\w.-]+)?\.txt$/i,
  /^setup\.py$/i,
  /^Pipfile$/i,
  /^pom\.xml$/i,
  /^build\.gradle(?:\.kts)?$/i,
  /^gradlew$/i,
  /^composer\.json$/i,
  /^Gemfile$/i,
  /^CMakeLists\.txt$/i,
  /^Makefile$/i,
]

interface ProjectIdentity {
  projectId: string
  projectName: string
  workspaceRoot: string
  canonicalRoot: string
  identityRoot: string
  gitRoot?: string
}

interface ProjectScanProfile {
  fingerprint: string
  projectName: string
  packageName: Nullable<string>
  packageManager: Nullable<string>
  scripts: string[]
  likelyCommands: string[]
  languages: string[]
  sourceRoots: string[]
  keyFiles: string[]
}

interface ProjectMemoryIndexOptions {
  force?: boolean
  /** 强制构建 CodeGraph，绕过项目完整性检查的默认跳过。 */
  forceCodeGraph?: boolean
}

interface ProjectMemoryLifecycleOptions {
  codeGraphSyncDebounceMs?: number
}

type ProjectMemoryLifecycleStatusListener = (status: WorkbenchProjectAiIndexStatus) => void

interface ProjectMemoryIndexProgress {
  phase: WorkbenchProjectAiIndexPhase
  startedAt: number
  updatedAt: number
  scannedFiles: number
  indexedFiles: number
  skippedFiles: number
  error: Nullable<string>
}

interface ProjectCodeIndexSnapshot {
  indexedAt: number
  scanProfile: ProjectScanProfile
}

type CodeGraphWarmupOutcome = 'built' | 'unavailable' | 'failed'

/**
 * Workbench 项目代码索引生命周期。
 *
 * Workbench 的项目预热入口只负责 CodeGraph/代码智能索引。
 * 项目记忆写入由记忆审批、手动保存或回答生成链路负责，避免打开项目时隐式写入长期记忆。
 */
class ProjectMemoryLifecycle {
  private readonly inFlightWorkspaceRoots = new Map<string, ProjectMemoryIndexProgress>()
  private readonly lastFailuresByWorkspaceRoot = new Map<string, ProjectMemoryIndexProgress>()
  private readonly statusListeners = new Set<ProjectMemoryLifecycleStatusListener>()
  private readonly codeIndexSnapshots = new Map<string, ProjectCodeIndexSnapshot>()
  private readonly timers = new TimerScope({ name: 'ProjectMemoryLifecycle' })
  private readonly codeGraphSyncTimers = new Map<string, TimerLease>()
  private readonly inFlightCodeGraphSyncRoots = new Set<string>()
  private readonly pendingCodeGraphSyncRoots = new Set<string>()
  private readonly restoredProjectOpenSyncRoots = new Set<string>()
  private readonly codeGraphSyncDebounceMs: number

  constructor(
    private readonly codeIntelligenceService?: CodeIntelligenceService,
    options: ProjectMemoryLifecycleOptions = {}
  ) {
    this.codeGraphSyncDebounceMs = Math.max(
      0,
      Math.round(options.codeGraphSyncDebounceMs ?? DefaultCodeGraphSyncDebounceMs)
    )
  }

  public addStatusListener(listener: ProjectMemoryLifecycleStatusListener): () => void {
    this.statusListeners.add(listener)
    return () => this.statusListeners.delete(listener)
  }

  public scheduleProjectIndex(
    result: WorkbenchIndexProjectResult,
    options: ProjectMemoryIndexOptions = {}
  ): void {
    const workspaceRoot = result.projectRoot
    const current = this.inFlightWorkspaceRoots.get(workspaceRoot)
    if (current && current.phase !== 'scanning-project') return

    this.setProgress(workspaceRoot, {
      phase: 'building-codegraph',
      scannedFiles: result.scannedFiles,
      indexedFiles: result.files.length,
      skippedFiles: result.skippedFiles,
    })
    void this.ensureProjectIndexed(result, options)
      .catch((error) => {
        const message = AppError.getMessage(error)
        const current = this.inFlightWorkspaceRoots.get(workspaceRoot)
        this.lastFailuresByWorkspaceRoot.set(workspaceRoot, {
          phase: 'failed',
          startedAt: current?.startedAt ?? Date.now(),
          updatedAt: Date.now(),
          scannedFiles: result.scannedFiles,
          indexedFiles: result.files.length,
          skippedFiles: result.skippedFiles,
          error: message,
        })
        log.warn('project code index lifecycle failed', {
          workspaceRoot,
          error: message,
        })
      })
      .finally(() => {
        this.inFlightWorkspaceRoots.delete(workspaceRoot)
        this.emitStatusChanged(workspaceRoot)
        if (this.pendingCodeGraphSyncRoots.delete(workspaceRoot)) {
          this.scheduleProjectCodeGraphSync(workspaceRoot)
        }
      })
  }

  public scheduleProjectCodeGraphSync(projectRoot: string): void {
    void this.resolveProjectIdentity(projectRoot)
      .then((identity) => {
        const workspaceRoot = identity.workspaceRoot
        if (!this.shouldSyncCodeGraph(workspaceRoot)) return

        this.codeGraphSyncTimers.get(workspaceRoot)?.cancel()

        const timer = this.timers.after(this.codeGraphSyncDebounceMs, () => {
          this.codeGraphSyncTimers.delete(workspaceRoot)
          void this.syncProjectCodeGraph(workspaceRoot)
        })
        this.codeGraphSyncTimers.set(workspaceRoot, timer)
      })
      .catch((error) => {
        log.debug('schedule code graph sync failed', {
          workspaceRoot: projectRoot,
          error: String(error),
        })
      })
  }

  public async beginProjectIndex(projectRoot: string): Promise<WorkbenchProjectAiIndexStatus> {
    const identity = await this.resolveProjectIdentity(projectRoot)
    this.lastFailuresByWorkspaceRoot.delete(identity.workspaceRoot)
    this.setProgress(identity.workspaceRoot, {
      phase: 'scanning-project',
      scannedFiles: 0,
      indexedFiles: 0,
      skippedFiles: 0,
    })
    return this.getProjectAiIndexStatus(identity.workspaceRoot)
  }

  public async failProjectIndex(projectRoot: string, error: unknown): Promise<void> {
    const identity = await this.resolveProjectIdentity(projectRoot)
    const workspaceRoot = identity.workspaceRoot
    const current = this.inFlightWorkspaceRoots.get(workspaceRoot)
    const message = AppError.getMessage(error)
    this.lastFailuresByWorkspaceRoot.set(workspaceRoot, {
      phase: 'failed',
      startedAt: current?.startedAt ?? Date.now(),
      updatedAt: Date.now(),
      scannedFiles: current?.scannedFiles ?? 0,
      indexedFiles: current?.indexedFiles ?? 0,
      skippedFiles: current?.skippedFiles ?? 0,
      error: message,
    })
    this.inFlightWorkspaceRoots.delete(workspaceRoot)
    log.warn('project code index scan failed', {
      workspaceRoot,
      error: message,
    })
    this.emitStatusChanged(workspaceRoot)
  }

  public async syncProjectCodeGraph(projectRoot: string): Promise<void> {
    const identity = await this.resolveProjectIdentity(projectRoot)
    const workspaceRoot = identity.workspaceRoot
    if (!this.shouldSyncCodeGraph(workspaceRoot)) return

    if (this.inFlightWorkspaceRoots.has(workspaceRoot)) {
      this.pendingCodeGraphSyncRoots.add(workspaceRoot)
      return
    }
    if (this.inFlightCodeGraphSyncRoots.has(workspaceRoot)) {
      this.pendingCodeGraphSyncRoots.add(workspaceRoot)
      return
    }

    const codeIntelligence = this.codeIntelligenceService
    if (!codeIntelligence) return

    this.inFlightCodeGraphSyncRoots.add(workspaceRoot)
    try {
      const sync = await codeIntelligence.syncProject({ projectRoot: workspaceRoot })
      this.recordCodeIndexDiagnostics(workspaceRoot, sync.diagnostics)
      this.touchCodeIndexSnapshot(workspaceRoot)
      this.emitStatusChanged(workspaceRoot)
    } catch (error) {
      const message = AppError.getMessage(error)
      this.recordCodeIndexSyncFailure(workspaceRoot, message)
      log.warn('code intelligence sync failed', { workspaceRoot, error: message })
    } finally {
      this.inFlightCodeGraphSyncRoots.delete(workspaceRoot)
      if (this.pendingCodeGraphSyncRoots.delete(workspaceRoot)) {
        this.scheduleProjectCodeGraphSync(workspaceRoot)
      }
    }
  }

  public async getProjectAiIndexStatus(projectRoot: string): Promise<WorkbenchProjectAiIndexStatus> {
    const identity = await this.resolveProjectIdentity(projectRoot)
    const progress = this.inFlightWorkspaceRoots.get(identity.workspaceRoot)
    const failure = this.lastFailuresByWorkspaceRoot.get(identity.workspaceRoot)
    if (!progress && !failure && !this.codeIndexSnapshots.has(identity.workspaceRoot)) {
      await this.restoreExistingCodeGraphIndex(identity)
    }

    const codeIndexSnapshot = this.codeIndexSnapshots.get(identity.workspaceRoot)
    const scanProfile = codeIndexSnapshot?.scanProfile
    const status = progress
      ? 'indexing'
      : codeIndexSnapshot
        ? 'ready'
        : failure
          ? 'failed'
          : 'not-indexed'
    const phase =
      progress?.phase ??
      (codeIndexSnapshot ? 'ready' : failure?.phase ?? 'not-indexed')

    return {
      projectRoot: identity.workspaceRoot,
      projectId: identity.projectId,
      projectName: identity.projectName,
      status,
      phase,
      memoryId: null,
      indexedAt: toNullable(codeIndexSnapshot?.indexedAt),
      startedAt: toNullable(progress?.startedAt ?? failure?.startedAt),
      updatedAt: toNullable(
        progress?.updatedAt ??
        failure?.updatedAt ??
        codeIndexSnapshot?.indexedAt
      ),
      scannedFiles: progress?.scannedFiles ?? failure?.scannedFiles ?? 0,
      indexedFiles: progress?.indexedFiles ?? failure?.indexedFiles ?? 0,
      skippedFiles: progress?.skippedFiles ?? failure?.skippedFiles ?? 0,
      error: progress ? null : (toNullable(failure?.error)),
      packageName: toNullable(scanProfile?.packageName),
      packageManager: toNullable(scanProfile?.packageManager),
      keyFileCount: scanProfile?.keyFiles.length ?? 0,
      likelyCommandCount: scanProfile?.likelyCommands.length ?? 0,
      sourceRootCount: scanProfile?.sourceRoots.length ?? 0,
      languages: scanProfile?.languages.slice(0, 8) ?? [],
      codeIndex: toNullable(this.codeIndexCache.get(identity.workspaceRoot)),
    }
  }

  /**
   * 文件依赖图（Workbench 可视化）。仅对已激活（完成 CodeGraph 构建）的项目返回数据；
   * 未激活时返回空图，绝不在聊天/未索引场景触发后端启动。
   */
  public async getCodeGraph(
    request: WorkbenchGetCodeGraphRequest
  ): Promise<WorkbenchGetCodeGraphResult> {
    const { mode } = request
    const identity = await this.resolveProjectIdentity(request.projectRoot)
    const empty: WorkbenchGetCodeGraphResult = {
      projectRoot: identity.workspaceRoot,
      mode,
      nodes: [],
      edges: [],
      truncated: false,
    }

    const service = this.codeIntelligenceService
    const canUseCodeGraph =
      !!service?.isProjectEnabled(identity.workspaceRoot) ||
      await this.restoreExistingCodeGraphIndex(identity)
    if (!service || !canUseCodeGraph) return empty

    const subgraph = await service.getDependencyGraph({
      projectRoot: identity.workspaceRoot,
      mode,
      centerPath: request.centerPath,
      depth: request.depth,
      maxNodes: request.maxNodes,
    })

    return {
      projectRoot: identity.workspaceRoot,
      mode,
      nodes: subgraph.nodes.map((node) => ({
        id: node.id,
        label: node.name,
        path: node.filePath,
        language: node.language,
        kind: node.kind,
      })),
      edges: subgraph.edges.map((edge) => ({
        from: edge.fromNodeId,
        to: edge.toNodeId,
        kind: edge.kind,
      })),
      truncated: !!subgraph.truncated,
    }
  }

  private readonly codeIndexCache = new Map<string, WorkbenchProjectAiCodeIndexDiagnostics>()

  private async ensureProjectIndexed(
    result: WorkbenchIndexProjectResult,
    options: ProjectMemoryIndexOptions
  ): Promise<void> {
    const identity = await this.resolveProjectIdentity(result.projectRoot)
    this.lastFailuresByWorkspaceRoot.delete(identity.workspaceRoot)
    this.setProgress(identity.workspaceRoot, {
      phase: 'building-codegraph',
      scannedFiles: result.scannedFiles,
      indexedFiles: result.files.length,
      skippedFiles: result.skippedFiles,
    })
    const scanProfile = this.buildScanProfile(identity, result)
    const previousFingerprint =
      this.codeIndexSnapshots.get(identity.workspaceRoot)?.scanProfile.fingerprint
    const isFirstScan = !previousFingerprint

    const codeIntelligence = this.codeIntelligenceService
    if (!codeIntelligence?.available) {
      this.recordUnavailableCodeIndex(identity.workspaceRoot, '代码智能不可用。')
      throw new AppError('PLATFORM', '代码智能不可用。')
    }

    if (!options.force && previousFingerprint === scanProfile.fingerprint) return

    let codeGraphBuilt = false
    {
      const shouldIndex =
        !!options.forceCodeGraph ||
        this.isCompleteProjectForCodeGraph(scanProfile, result)
      if (shouldIndex) {
        const warmupOutcome = await this.warmupCodeGraphIndex(
          codeIntelligence,
          identity.workspaceRoot,
          isFirstScan || !!options.force
        )
        if (warmupOutcome === 'failed') {
          const lastError = this.codeIndexCache.get(identity.workspaceRoot)?.lastError
          throw new AppError('PLATFORM', lastError ?? 'CodeGraph 建图失败。')
        }
        codeGraphBuilt = warmupOutcome === 'built'
      } else {
        this.recordSkippedCodeIndex(identity.workspaceRoot, result.scannedFiles)
      }
    }

    this.codeIndexSnapshots.set(identity.workspaceRoot, {
      indexedAt: Date.now(),
      scanProfile,
    })

    log.info('project code index lifecycle completed', {
      workspaceRoot: identity.workspaceRoot,
      projectId: identity.projectId,
      scannedFiles: result.scannedFiles,
      indexedFiles: result.files.length,
      firstScan: isFirstScan,
      codeGraphBuilt,
    })
  }

  private async warmupCodeGraphIndex(
    codeIntelligence: CodeIntelligenceService,
    workspaceRoot: string,
    force: boolean
  ): Promise<CodeGraphWarmupOutcome> {
    try {
      const warmup = await codeIntelligence.warmupProject({ projectRoot: workspaceRoot, force })
      const diag = warmup.diagnostics
      this.recordCodeIndexDiagnostics(workspaceRoot, diag)
      this.emitStatusChanged(workspaceRoot)
      return diag.initialized ? 'built' : 'failed'
    } catch (error) {
      const message = AppError.getMessage(error)
      this.codeIndexCache.set(workspaceRoot, {
        providerId: 'codegraph',
        providerLabel: 'CodeGraph',
        version: null,
        initialized: false,
        indexing: false,
        watching: false,
        fileCount: 0,
        nodeCount: 0,
        edgeCount: 0,
        frameworks: [],
        backend: null,
        journalMode: null,
        pendingFileCount: 0,
        lastError: message,
      })
      this.emitStatusChanged(workspaceRoot)
      if (this.isCodeIntelligenceProviderUnavailable(error)) return 'unavailable'
      log.warn('code intelligence warmup failed', { workspaceRoot, error: message })
      return 'failed'
    }
  }

  private recordUnavailableCodeIndex(workspaceRoot: string, message: string): void {
    this.codeIndexCache.set(workspaceRoot, {
      providerId: 'codegraph',
      providerLabel: 'CodeGraph',
      version: null,
      initialized: false,
      indexing: false,
      watching: false,
      fileCount: 0,
      nodeCount: 0,
      edgeCount: 0,
      frameworks: [],
      backend: null,
      journalMode: null,
      pendingFileCount: 0,
      lastError: message,
    })
    this.emitStatusChanged(workspaceRoot)
  }

  private recordCodeIndexDiagnostics(
    workspaceRoot: string,
    diag: CodeIndexDiagnostics,
    patch: Partial<WorkbenchProjectAiCodeIndexDiagnostics> = {}
  ): void {
    this.codeIndexCache.set(workspaceRoot, {
      providerId: diag.providerId,
      providerLabel: diag.providerLabel,
      version: toNullable(diag.version),
      initialized: diag.initialized,
      indexing: diag.indexing,
      watching: diag.watching,
      fileCount: diag.stats?.fileCount ?? 0,
      nodeCount: diag.stats?.nodeCount ?? 0,
      edgeCount: diag.stats?.edgeCount ?? 0,
      frameworks: diag.stats?.frameworks ?? [],
      backend: toNullable(diag.backend),
      journalMode: toNullable(diag.journalMode),
      pendingFileCount: diag.pendingFiles.length,
      lastError: toNullable(diag.lastError),
      ...patch,
    })
  }

  private recordCodeIndexSyncFailure(workspaceRoot: string, message: string): void {
    const previous = this.codeIndexCache.get(workspaceRoot)
    this.codeIndexCache.set(workspaceRoot, {
      providerId: previous?.providerId ?? 'codegraph',
      providerLabel: previous?.providerLabel ?? 'CodeGraph',
      version: toNullable(previous?.version),
      initialized: !!previous?.initialized,
      indexing: false,
      watching: !!previous?.watching,
      fileCount: previous?.fileCount ?? 0,
      nodeCount: previous?.nodeCount ?? 0,
      edgeCount: previous?.edgeCount ?? 0,
      frameworks: previous?.frameworks ?? [],
      backend: toNullable(previous?.backend),
      journalMode: toNullable(previous?.journalMode),
      pendingFileCount: previous?.pendingFileCount ?? 0,
      lastError: message,
      skipped: previous?.skipped,
    })
    this.emitStatusChanged(workspaceRoot)
  }

  private touchCodeIndexSnapshot(workspaceRoot: string): void {
    const previous = this.codeIndexSnapshots.get(workspaceRoot)
    if (!previous) return

    this.codeIndexSnapshots.set(workspaceRoot, {
      ...previous,
      indexedAt: Date.now(),
    })
  }

  private shouldSyncCodeGraph(workspaceRoot: string): boolean {
    const codeIntelligence = this.codeIntelligenceService
    if (!codeIntelligence?.available) return false
    if (!codeIntelligence.isProjectEnabled(workspaceRoot)) return false
    if (this.codeIndexCache.get(workspaceRoot)?.skipped) return false
    return true
  }

  private async restoreExistingCodeGraphIndex(identity: ProjectIdentity): Promise<boolean> {
    const workspaceRoot = identity.workspaceRoot
    const codeIntelligence = this.codeIntelligenceService
    if (!codeIntelligence?.available) return false

    try {
      const status = await codeIntelligence.restoreProjectFromExistingIndex({
        projectRoot: workspaceRoot,
      })
      this.recordCodeIndexDiagnostics(workspaceRoot, status)
      if (!status.healthy) return false

      this.lastFailuresByWorkspaceRoot.delete(workspaceRoot)
      this.codeIndexSnapshots.set(workspaceRoot, {
        indexedAt: Date.now(),
        scanProfile: this.buildRestoredScanProfile(identity, status),
      })
      this.scheduleRestoredProjectOpenSync(workspaceRoot)
      return true
    } catch (error) {
      log.debug('restore existing code graph index failed', {
        workspaceRoot,
        error: String(error),
      })
      return false
    }
  }

  private scheduleRestoredProjectOpenSync(workspaceRoot: string): void {
    if (this.restoredProjectOpenSyncRoots.has(workspaceRoot)) return

    this.restoredProjectOpenSyncRoots.add(workspaceRoot)
    this.scheduleProjectCodeGraphSync(workspaceRoot)
  }

  private buildRestoredScanProfile(
    identity: ProjectIdentity,
    status: CodeIndexStatus
  ): ProjectScanProfile {
    const stats = status.stats
    return {
      fingerprint: this.hashKey(
        JSON.stringify({
          identityRoot: identity.identityRoot,
          version: toNullable(status.version),
          fileCount: stats?.fileCount ?? 0,
          nodeCount: stats?.nodeCount ?? 0,
          edgeCount: stats?.edgeCount ?? 0,
        })
      ),
      projectName: identity.projectName,
      packageName: null,
      packageManager: null,
      scripts: [],
      likelyCommands: [],
      languages: stats?.languages.slice(0, 8) ?? [],
      sourceRoots: [],
      keyFiles: [],
    }
  }

  private isCodeIntelligenceProviderUnavailable(error: unknown): boolean {
    return isCodeIntelligenceError(error)
      && error.context?.codeIntelligence === 'provider-unavailable'
  }

  /** 项目结构不完整：记录 skipped 诊断，图谱入口保持禁用且状态可解释。 */
  private recordSkippedCodeIndex(workspaceRoot: string, scannedFiles: number): void {
    this.codeIndexCache.set(workspaceRoot, {
      providerId: 'codegraph',
      providerLabel: 'CodeGraph',
      version: null,
      initialized: false,
      indexing: false,
      watching: false,
      fileCount: scannedFiles,
      nodeCount: 0,
      edgeCount: 0,
      frameworks: [],
      backend: null,
      journalMode: null,
      pendingFileCount: 0,
      lastError: null,
      skipped: true,
    })
    this.emitStatusChanged(workspaceRoot)
    log.info('skip code graph index for incomplete project', { workspaceRoot, scannedFiles })
  }

  private setProgress(
    workspaceRoot: string,
    patch: Pick<
      ProjectMemoryIndexProgress,
      'phase' | 'scannedFiles' | 'indexedFiles' | 'skippedFiles'
    >
  ): void {
    const previous = this.inFlightWorkspaceRoots.get(workspaceRoot)
    const now = Date.now()
    this.inFlightWorkspaceRoots.set(workspaceRoot, {
      phase: patch.phase,
      startedAt: previous?.startedAt ?? now,
      updatedAt: now,
      scannedFiles: patch.scannedFiles,
      indexedFiles: patch.indexedFiles,
      skippedFiles: patch.skippedFiles,
      error: null,
    })
    this.emitStatusChanged(workspaceRoot)
  }

  private emitStatusChanged(workspaceRoot: string): void {
    if (this.statusListeners.size === 0) return

    void this.getProjectAiIndexStatus(workspaceRoot)
      .then((status) => {
        for (const listener of this.statusListeners) {
          try {
            listener(status)
          } catch (error) {
            log.debug('project ai index status listener failed', { error })
          }
        }
      })
      .catch((error) => {
        log.debug('emit project ai index status failed', {
          workspaceRoot,
          error: String(error),
        })
      })
  }

  private async resolveProjectIdentity(workspaceRoot: string): Promise<ProjectIdentity> {
    const canonicalRoot = await realpath(workspaceRoot).catch(() => resolve(workspaceRoot))
    const gitRoot = await this.findGitRoot(canonicalRoot)
    const identityRoot = gitRoot ?? canonicalRoot
    const projectName = basename(identityRoot) || basename(canonicalRoot) || identityRoot
    const projectId = `workspace-project:${this.hashKey(identityRoot).slice(0, 20)}`

    return {
      projectId,
      projectName,
      workspaceRoot,
      canonicalRoot,
      identityRoot,
      gitRoot: toOptional(gitRoot),
    }
  }

  private async findGitRoot(startPath: string): Promise<Nullable<string>> {
    let current = startPath
    const startStats = await stat(current).catch(() => null)
    if (startStats?.isFile()) {
      current = dirname(current)
    }

    while (true) {
      if (existsSync(join(current, '.git'))) return current

      const parent = dirname(current)
      if (parent === current) return null
      current = parent
    }
  }

  private buildScanProfile(
    identity: ProjectIdentity,
    result: WorkbenchIndexProjectResult
  ): ProjectScanProfile {
    const packageFile = toNullable(result.files.find((file) => file.path === 'package.json'))
    const packageJson = this.parsePackageJson(packageFile)
    const scripts = this.readPackageScripts(packageJson)
    const packageManager = this.detectPackageManager(result.files)
    const sourceRoots = this.detectSourceRoots(result.files)
    const keyFiles = this.selectKeyFiles(result.files)
    const languages = this.detectLanguages(result.files)
    const fingerprint = this.hashKey(
      JSON.stringify({
        identityRoot: identity.identityRoot,
        scannedFiles: result.scannedFiles,
        indexedFiles: result.files.map((file) => [
          file.path,
          file.size,
          file.modifiedAt,
          file.truncated,
        ]),
      })
    )

    return {
      fingerprint,
      projectName: identity.projectName,
      packageName:
        packageJson && isNonBlankString(packageJson.name)
          ? packageJson.name.trim()
          : null,
      packageManager,
      scripts,
      likelyCommands: this.buildLikelyCommands(packageManager, scripts),
      languages,
      sourceRoots,
      keyFiles,
    }
  }

  private parsePackageJson(file: Nullable<WorkbenchIndexedTextFile>): Nullable<Record<string, any>> {
    if (!file) return null

    try {
      const parsed = JSON.parse(file.content)
      return isObject(parsed)
        ? parsed
        : null
    } catch {
      // arch-guard:silent-catch-ok package metadata is optional for CodeGraph warmup.
      return null
    }
  }

  private readPackageScripts(packageJson: Nullable<Record<string, any>>): string[] {
    const scripts = packageJson?.scripts
    if (!scripts || !isObject(scripts)) return []

    return Object.keys(scripts)
      .filter((script) => isString((scripts as Record<string, unknown>)[script]))
      .sort((left, right) => left.localeCompare(right, 'en'))
      .slice(0, 16)
  }

  private detectPackageManager(files: WorkbenchIndexedTextFile[]): Nullable<string> {
    const paths = new Set(files.map((file) => file.path))
    if (paths.has('bun.lock') || paths.has('bun.lockb')) return 'bun'
    if (paths.has('pnpm-lock.yaml')) return 'pnpm'
    if (paths.has('yarn.lock')) return 'yarn'
    if (paths.has('package-lock.json')) return 'npm'
    return paths.has('package.json') ? 'npm' : null
  }

  private buildLikelyCommands(packageManager: Nullable<string>, scripts: string[]): string[] {
    if (!packageManager || scripts.isEmpty) return []

    const priority = ['dev', 'build', 'test', 'lint', 'typecheck', 'check', 'format']
    const selected = [
      ...priority.filter((script) => scripts.includes(script)),
      ...scripts.filter((script) => !priority.includes(script)).slice(0, 4),
    ].slice(0, 8)

    return selected.map((script) => `${packageManager} run ${script}`)
  }

  private detectSourceRoots(files: WorkbenchIndexedTextFile[]): string[] {
    const roots = new Set<string>()
    const preferred = ['src', 'packages', 'apps', 'app', 'lib', 'test', 'tests', 'docs']

    for (const file of files) {
      const firstSegment = file.path.split('/').find(Boolean)
      if (firstSegment && preferred.includes(firstSegment)) {
        roots.add(firstSegment)
      }
    }

    return [...roots].slice(0, 12)
  }

  private selectKeyFiles(files: WorkbenchIndexedTextFile[]): string[] {
    const priority = [
      /^README\.md$/i,
      /^package\.json$/i,
      /^AGENTS\.md$/i,
      /^CLAUDE\.md$/i,
      /^src\/main\//i,
      /^src\/renderer\//i,
      /^packages\//i,
      /^docs\//i,
    ]

    return files
      .map((file) => file.path)
      .sort((left, right) => {
        const leftRank = priority.findIndex((pattern) => pattern.test(left))
        const rightRank = priority.findIndex((pattern) => pattern.test(right))
        return this.normalizeRank(leftRank) - this.normalizeRank(rightRank)
          || left.length - right.length
          || left.localeCompare(right, 'en')
      })
      .slice(0, 16)
  }

  private detectLanguages(files: WorkbenchIndexedTextFile[]): string[] {
    const counts = new Map<string, number>()
    for (const file of files) {
      const extension = file.path.split('.').pop()?.toLowerCase()
      if (!extension || extension === file.path.toLowerCase()) {
        continue
      }
      counts.set(extension, (counts.get(extension) ?? 0) + 1)
    }

    return [...counts.entries()]
      .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0], 'en'))
      .slice(0, 8)
      .map(([extension, count]) => `${extension}:${count}`)
  }

  private isCompleteProjectForCodeGraph(
    scanProfile: ProjectScanProfile,
    result: WorkbenchIndexProjectResult
  ): boolean {
    if (!this.hasCodeFile(result.files)) return false
    return this.hasProjectStructureSignal(scanProfile, result.files)
  }

  private hasCodeFile(files: readonly WorkbenchIndexedTextFile[]): boolean {
    return files.some((file) => {
      const extension = file.path.split('.').pop()?.toLowerCase()
      return !!extension && CodeGraphCodeFileExtensions.has(extension)
    })
  }

  private hasProjectStructureSignal(
    scanProfile: ProjectScanProfile,
    files: readonly WorkbenchIndexedTextFile[]
  ): boolean {
    const hasPackageSignal =
      !!scanProfile.packageManager ||
      !!scanProfile.packageName ||
      !scanProfile.likelyCommands.isEmpty
    if (hasPackageSignal) return true

    if (scanProfile.sourceRoots.some((root) => root !== 'docs')) return true

    return files.some((file) =>
      CodeGraphProjectManifestPatterns.some((pattern) => pattern.test(file.path))
    )
  }

  private normalizeRank(rank: number): number {
    return rank < 0 ? Number.MAX_SAFE_INTEGER : rank
  }

  private hashKey(value: string): string {
    return createHash('sha1').update(value).digest('hex')
  }
}

export { ProjectMemoryLifecycle }
