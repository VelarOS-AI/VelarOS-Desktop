import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'

import { AgentMemoryHelper } from '@velaros/agent-runtime'
import { readStringScalar } from '@velaros/core/utils/unknownJsonRecord'
import type { KnowledgeDomain, MemoryDomain } from '@velaros/memory-knowledge'

import { MemoryKinds } from '@shared/constants/storage'
import type {
  JsonObject,
  MemoryRecord,
  MemoryUpsertInput,
  WorkbenchGetCodeGraphRequest,
  WorkbenchGetCodeGraphResult,
  WorkbenchIndexedTextFile,
  WorkbenchIndexProjectResult,
  WorkbenchProjectAiCodeIndexDiagnostics,
  WorkbenchProjectAiIndexPhase,
  WorkbenchProjectAiIndexStatus,
} from '@shared/types'

import type { CodeIntelligenceService } from '../../codeIntelligence/Service'
import type { ConfigService } from '../../config/Service'

const log = Log.tag('ProjectMemoryLifecycle')
const ProjectIndexSchemaVersion = 1
const MaxProjectContentChars = 10_000

/**
 * 统计扫描结果的「有效代码行数」——即所有已扫描文件去除空白行后的行数之和。
 *
 * 不做按语言剥离注释（跨语言成本高且收益有限），仅排除纯空白行；
 * 用于判定项目规模是否值得自动构建 CodeGraph。
 */
function countEffectiveCodeLines(files: readonly WorkbenchIndexedTextFile[]): number {
  let total = 0
  for (const file of files) {
    for (const line of file.content.split('\n')) {
      if (!line.isBlank) {
        total += 1
      }
    }
  }
  return total
}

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
  /** 强制构建 CodeGraph，绕过有效代码行数门槛的默认跳过。 */
  forceCodeGraph?: boolean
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

/**
 * Workbench 项目记忆生命周期。
 *
 * 第一阶段把“打开项目时的轻量索引”接入长期 AI 上下文：
 * - 解析稳定项目身份，写入 project memory metadata；
 * - 触发 Knowledge 工作区同步，让文档/配置进入向量与 FTS；
 * - 生成一次可审计的项目初始扫描记忆，后续编码沉淀会继续合并到同一条 project memory。
 */
class ProjectMemoryLifecycle {
  private readonly memoryHelper = new AgentMemoryHelper()
  private readonly inFlightWorkspaceRoots = new Map<string, ProjectMemoryIndexProgress>()
  private readonly lastFailuresByWorkspaceRoot = new Map<string, ProjectMemoryIndexProgress>()
  private readonly statusListeners = new Set<ProjectMemoryLifecycleStatusListener>()

  constructor(
    private readonly memoryDomainService: MemoryDomain,
    private readonly knowledgeDomainService: KnowledgeDomain,
    private readonly configService: ConfigService,
    private readonly codeIntelligenceService?: CodeIntelligenceService
  ) {}

  public addStatusListener(listener: ProjectMemoryLifecycleStatusListener): () => void {
    this.statusListeners.add(listener)
    return () => this.statusListeners.delete(listener)
  }

  public scheduleProjectIndex(
    result: WorkbenchIndexProjectResult,
    options: ProjectMemoryIndexOptions = {}
  ): void {
    const workspaceRoot = result.projectRoot
    if (this.inFlightWorkspaceRoots.has(workspaceRoot)) {
      return
    }

    this.setProgress(workspaceRoot, {
      phase: 'syncing-knowledge',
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
        log.warn('project memory lifecycle failed', {
          workspaceRoot,
          error: message,
        })
      })
      .finally(() => {
        this.inFlightWorkspaceRoots.delete(workspaceRoot)
        this.emitStatusChanged(workspaceRoot)
      })
  }

  public async getProjectAiIndexStatus(projectRoot: string): Promise<WorkbenchProjectAiIndexStatus> {
    const identity = await this.resolveProjectIdentity(projectRoot)
    const memoryId = this.memoryHelper.getProjectMemoryId(identity.workspaceRoot)
    const memory = await this.getMemoryByIdOrNull(memoryId)
    const initialIndex = this.readInitialIndexMetadata(memory)
    const progress = this.inFlightWorkspaceRoots.get(identity.workspaceRoot)
    const failure = this.lastFailuresByWorkspaceRoot.get(identity.workspaceRoot)
    const autoMemoryEnabled = this.configService.systemConfig.memory.autoMemoryEnabled
    const status = progress
      ? 'indexing'
      : initialIndex
        ? 'ready'
        : failure
          ? 'failed'
          : autoMemoryEnabled
            ? 'not-indexed'
            : 'disabled'
    const phase =
      progress?.phase ??
      (initialIndex ? 'ready' : failure?.phase ?? (autoMemoryEnabled ? 'not-indexed' : 'disabled'))

    return {
      projectRoot: identity.workspaceRoot,
      projectId: identity.projectId,
      projectName: identity.projectName,
      status,
      phase,
      autoMemoryEnabled,
      memoryId: memory ? memory.id : null,
      indexedAt: this.readNumber(initialIndex?.indexedAt),
      startedAt: toNullable(progress?.startedAt ?? failure?.startedAt),
      updatedAt: progress?.updatedAt ?? failure?.updatedAt ?? this.readNumber(initialIndex?.indexedAt),
      scannedFiles: progress?.scannedFiles ?? failure?.scannedFiles ?? 0,
      indexedFiles: progress?.indexedFiles ?? failure?.indexedFiles ?? 0,
      skippedFiles: progress?.skippedFiles ?? failure?.skippedFiles ?? 0,
      error: progress ? null : (toNullable(failure?.error)),
      packageName: this.readString(initialIndex?.packageName),
      packageManager: this.readString(initialIndex?.packageManager),
      keyFileCount: this.readStringArray(initialIndex?.keyFiles).length,
      likelyCommandCount: this.readStringArray(initialIndex?.likelyCommands).length,
      sourceRootCount: this.readStringArray(initialIndex?.sourceRoots).length,
      languages: this.readStringArray(initialIndex?.languages).slice(0, 8),
      codeIndex: this.codeIndexCache.get(identity.workspaceRoot) ?? null,
    }
  }

  /**
   * 文件依赖图（Workbench 可视化）。仅对已激活（完成 AI 索引）的项目返回数据；
   * 未激活时返回空图，绝不在聊天/未索引场景触发后端启动。
   */
  public async getCodeGraph(
    request: WorkbenchGetCodeGraphRequest
  ): Promise<WorkbenchGetCodeGraphResult> {
    const { projectRoot, mode } = request
    const empty: WorkbenchGetCodeGraphResult = {
      projectRoot,
      mode,
      nodes: [],
      edges: [],
      truncated: false,
    }

    const service = this.codeIntelligenceService
    if (!service?.isProjectEnabled(projectRoot)) {
      return empty
    }

    const subgraph = await service.getDependencyGraph({
      projectRoot,
      mode,
      centerPath: request.centerPath,
      depth: request.depth,
      maxNodes: request.maxNodes,
    })

    return {
      projectRoot,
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
      truncated: subgraph.truncated ?? false,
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
      phase: 'syncing-knowledge',
      scannedFiles: result.scannedFiles,
      indexedFiles: result.files.length,
      skippedFiles: result.skippedFiles,
    })
    const projectMemoryId = this.memoryHelper.getProjectMemoryId(identity.workspaceRoot)
    const existingProjectMemory = await this.getMemoryByIdOrNull(projectMemoryId)
    const scanProfile = this.buildScanProfile(identity, result)
    const previousFingerprint = this.readInitialIndexFingerprint(existingProjectMemory)
    const isFirstScan = !previousFingerprint

    const codeIntelligence = this.codeIntelligenceService
    if (codeIntelligence?.available) {
      const shouldIndex =
        !!options.forceCodeGraph ||
        codeIntelligence.shouldIndexProjectScale({
          effectiveLines: countEffectiveCodeLines(result.files),
          scanComplete: !result.truncated,
        })
      if (shouldIndex) {
        await this.warmupCodeGraphIndex(
          codeIntelligence,
          identity.workspaceRoot,
          isFirstScan || !!options.force
        )
      } else {
        this.recordSkippedCodeIndex(identity.workspaceRoot, result.scannedFiles)
      }
    }

    await this.knowledgeDomainService.ensureWorkspaceSynced(identity.workspaceRoot, {
      force: isFirstScan || options.force,
    })

    if (!this.configService.systemConfig.memory.autoMemoryEnabled) {
      return
    }

    if (!options.force && previousFingerprint === scanProfile.fingerprint) {
      return
    }

    this.setProgress(identity.workspaceRoot, {
      phase: 'writing-memory',
      scannedFiles: result.scannedFiles,
      indexedFiles: result.files.length,
      skippedFiles: result.skippedFiles,
    })
    await this.memoryDomainService.upsertMemory(
      this.buildProjectMemoryInput({
        identity,
        scanProfile,
        existingProjectMemory,
        projectMemoryId,
      })
    )

    log.info('project memory indexed', {
      workspaceRoot: identity.workspaceRoot,
      projectId: identity.projectId,
      scannedFiles: result.scannedFiles,
      indexedFiles: result.files.length,
      firstScan: isFirstScan,
    })
  }

  private async warmupCodeGraphIndex(
    codeIntelligence: CodeIntelligenceService,
    workspaceRoot: string,
    force: boolean
  ): Promise<void> {
    try {
      const warmup = await codeIntelligence.warmupProject({ projectRoot: workspaceRoot, force })
      const diag = warmup.diagnostics
      this.codeIndexCache.set(workspaceRoot, {
        providerId: diag.providerId,
        providerLabel: diag.providerLabel,
        version: diag.version ?? null,
        initialized: diag.initialized,
        indexing: diag.indexing,
        watching: diag.watching,
        fileCount: diag.stats?.fileCount ?? 0,
        nodeCount: diag.stats?.nodeCount ?? 0,
        edgeCount: diag.stats?.edgeCount ?? 0,
        frameworks: diag.stats?.frameworks ?? [],
        backend: diag.backend ?? null,
        journalMode: diag.journalMode ?? null,
        pendingFileCount: diag.pendingFiles.length,
        lastError: diag.lastError ?? null,
      })
      this.emitStatusChanged(workspaceRoot)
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
      log.warn('code intelligence warmup failed', { workspaceRoot, error: message })
    }
  }

  /** 有效代码行数未达门槛的小项目：记录 skipped 诊断，图谱入口保持禁用且状态可解释。 */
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
    log.info('skip code graph index for small project', { workspaceRoot, scannedFiles })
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
    if (this.statusListeners.size === 0) {
      return
    }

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
      if (existsSync(join(current, '.git'))) {
        return current
      }

      const parent = dirname(current)
      if (parent === current) {
        return null
      }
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

  private buildProjectMemoryInput(input: {
    identity: ProjectIdentity
    scanProfile: ProjectScanProfile
    existingProjectMemory: Nullable<MemoryRecord>
    projectMemoryId: string
  }): MemoryUpsertInput {
    const { identity, scanProfile, existingProjectMemory, projectMemoryId } = input
    const now = Date.now()
    const existingMetadata = this.readExistingMetadata(existingProjectMemory)
    const initialIndexContent = this.buildInitialIndexContent(identity, scanProfile)
    const content = this.mergeInitialIndexContent(existingProjectMemory?.content, initialIndexContent)
    const projectIdentity = {
      schemaVersion: ProjectIndexSchemaVersion,
      projectId: identity.projectId,
      projectName: identity.projectName,
      workspaceRoot: identity.workspaceRoot,
      canonicalRoot: identity.canonicalRoot,
      identityRoot: identity.identityRoot,
      gitRoot: toOptional(identity.gitRoot),
    }

    return {
      id: projectMemoryId,
      kind: MemoryKinds.PROJECT,
      title: existingProjectMemory?.title || `项目：${scanProfile.projectName}`.truncate(96),
      summary:
        existingProjectMemory?.summary ||
        `项目初始扫描：${scanProfile.keyFiles.slice(0, 4).join(', ') || identity.workspaceRoot}`.truncate(220),
      content,
      source: 'agent:project-memory',
      tags: [
        'coding',
        'project-memory',
        'project-index',
        scanProfile.projectName,
        ...(existingProjectMemory?.tags ?? []),
      ].filter((tag, index, tags) => tag.trim() && tags.indexOf(tag) === index),
      metadata: {
        ...existingMetadata,
        workspaceRoot: identity.workspaceRoot,
        projectName: scanProfile.projectName,
        projectId: identity.projectId,
        projectIdentity,
        projectInitialIndex: {
          schemaVersion: ProjectIndexSchemaVersion,
          fingerprint: scanProfile.fingerprint,
          indexedAt: now,
          packageName: scanProfile.packageName,
          packageManager: scanProfile.packageManager,
          scripts: scanProfile.scripts,
          likelyCommands: scanProfile.likelyCommands,
          sourceRoots: scanProfile.sourceRoots,
          keyFiles: scanProfile.keyFiles,
          languages: scanProfile.languages,
        },
        focusPaths: this.mergeStringArrays(
          this.readStringArrayMetadata(existingProjectMemory, 'focusPaths'),
          scanProfile.sourceRoots,
          12
        ),
        verificationCommands: this.mergeStringArrays(
          this.readStringArrayMetadata(existingProjectMemory, 'verificationCommands'),
          scanProfile.likelyCommands,
          8
        ),
      },
    }
  }

  private buildInitialIndexContent(
    identity: ProjectIdentity,
    scanProfile: ProjectScanProfile
  ): string {
    return [
      '项目初始索引',
      `项目名称\n${scanProfile.projectName}`,
      `项目身份\n${identity.projectId}`,
      `工作区\n${identity.workspaceRoot}`,
      scanProfile.packageName ? `包名\n${scanProfile.packageName}` : null,
      scanProfile.packageManager ? `包管理器\n${scanProfile.packageManager}` : null,
      !scanProfile.languages.isEmpty
        ? `主要文件类型\n${scanProfile.languages.join(', ')}`
        : null,
      !scanProfile.sourceRoots.isEmpty
        ? `关键目录\n${scanProfile.sourceRoots.map((path) => `- ${path}`).join('\n')}`
        : null,
      !scanProfile.keyFiles.isEmpty
        ? `关键文件\n${scanProfile.keyFiles.map((path) => `- ${path}`).join('\n')}`
        : null,
      !scanProfile.likelyCommands.isEmpty
        ? `常用命令\n${scanProfile.likelyCommands.map((command) => `- ${command}`).join('\n')}`
        : null,
    ].filter((part): part is string => !!part).join('\n\n')
  }

  private mergeInitialIndexContent(existingContent: string | undefined, nextContent: string): string {
    if (!existingContent?.trim()) {
      return nextContent.truncate(MaxProjectContentChars)
    }

    const marker = '项目初始索引'
    const markerIndex = existingContent.indexOf(marker)
    const preservedContent =
      markerIndex >= 0 ? existingContent.slice(0, markerIndex).trim() : existingContent.trim()

    return [preservedContent, nextContent]
      .filter((part) => part.trim())
      .join('\n\n')
      .truncate(MaxProjectContentChars)
  }

  private parsePackageJson(file: Nullable<WorkbenchIndexedTextFile>): Nullable<Record<string, any>> {
    if (!file) {
      return null
    }

    try {
      const parsed = JSON.parse(file.content)
      return isObject(parsed)
        ? parsed
        : null
    } catch (error) {
      log.debug('解析项目 package.json 以建立记忆索引失败', { error })
      return null
    }
  }

  private readPackageScripts(packageJson: Nullable<Record<string, any>>): string[] {
    const scripts = packageJson?.scripts
    if (!scripts || !isObject(scripts)) {
      return []
    }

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
    if (!packageManager || scripts.isEmpty) {
      return []
    }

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

  private readInitialIndexFingerprint(memory: Nullable<MemoryRecord>): Nullable<string> {
    const projectInitialIndex = this.readInitialIndexMetadata(memory)
    if (!projectInitialIndex) {
      return null
    }

    return readStringScalar(projectInitialIndex.fingerprint)
  }

  private readInitialIndexMetadata(memory: Nullable<MemoryRecord>): Nullable<Record<string, any>> {
    const projectInitialIndex = memory?.metadata?.projectInitialIndex
    return projectInitialIndex && isObject(projectInitialIndex)
      ? projectInitialIndex as Record<string, any>
      : null
  }

  private readStringArrayMetadata(memory: Nullable<MemoryRecord>, key: string): string[] {
    const value = memory?.metadata?.[key]
    if (!isArray(value)) {
      return []
    }

    return value.filter((item): item is string => isNonBlankString(item))
  }

  private readExistingMetadata(memory: Nullable<MemoryRecord>): JsonObject {
    return memory?.metadata && isObject(memory.metadata)
      ? { ...memory.metadata }
      : {}
  }

  private mergeStringArrays(existing: string[], incoming: string[], limit: number): string[] {
    return [...existing, ...incoming]
      .map((value) => value.trim())
      .filter((value, index, values) => value && values.indexOf(value) === index)
      .slice(0, limit)
  }

  private normalizeRank(rank: number): number {
    return rank < 0 ? Number.MAX_SAFE_INTEGER : rank
  }

  private readString(value: any): Nullable<string> {
    return readStringScalar(value)
  }

  private readNumber(value: any): Nullable<number> {
    return isFiniteNumber(value) ? value : null
  }

  private readStringArray(value: any): string[] {
    return isArray(value)
      ? value.filter((item): item is string => isNonBlankString(item))
      : []
  }

  private async getMemoryByIdOrNull(id: string): Promise<Nullable<MemoryRecord>> {
    try {
      return await this.memoryDomainService.getMemory(id)
    } catch (error) {
      log.debug('读取已有项目记忆失败', { id, error })
      return null
    }
  }

  private hashKey(value: string): string {
    return createHash('sha1').update(value).digest('hex')
  }
}

export { ProjectMemoryLifecycle }
