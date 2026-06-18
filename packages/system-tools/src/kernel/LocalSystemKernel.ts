import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { lstat, readdir } from 'node:fs/promises'
import { cpus, freemem, homedir, loadavg, platform, release, totalmem } from 'node:os'
import { basename, extname, isAbsolute, join, relative, resolve } from 'node:path'

import { WorkspaceRootSource } from '@velaros/core/constants/workspaceSpaces'
import {
  shouldSkipSystemSearchEntry,
  shouldSkipSystemSearchProtectedDirectory,
} from '@velaros/core/constants/workspaceVisibility'
import { AppError } from '@velaros/core/error'
import type {
  SystemActiveProjectInference,
  SystemBackgroundTaskQueryOptions,
  SystemBackgroundTaskRecord,
  SystemBackgroundTaskStatus,
  SystemBackgroundTaskTerminateRequest,
  SystemBackgroundTaskTerminateResult,
  SystemCapabilityId,
  SystemCommandResult,
  SystemCommandRunQueryOptions,
  SystemCommandRunRecord,
  SystemDevEnvironmentSummary,
  SystemDevEnvironmentSummaryOptions,
  SystemDevRuntimeDiagnosis,
  SystemDevRuntimeDiagnosisOptions,
  SystemDiscoveredProject,
  SystemEnvironmentInspection,
  SystemGlobalSearchOptions,
  SystemGlobalSearchResult,
  SystemMetricsSnapshot,
  SystemOpenApplicationOptions,
  SystemOpenApplicationResult,
  SystemOpenPathResult,
  SystemOpenPortInfo,
  SystemOpenPortQueryOptions,
  SystemProcessInfo,
  SystemProcessProjectAssociation,
  SystemProcessProjectAssociationOptions,
  SystemProcessQueryOptions,
  SystemProjectContextOptions,
  SystemProjectContextSummary,
  SystemProjectDiscoveryOptions,
  SystemRecentLogEntry,
  SystemRecentLogQueryOptions,
  SystemRecentProjectEntry,
  SystemRevealPathResult,
  SystemRunCommandOptions,
  SystemShellEnvironmentRefreshResult,
  SystemToolInstallRequest,
  SystemToolInstallResult,
  SystemToolInstallSuggestion,
  SystemToolPromptHint,
  WorkspaceFileEntry,
  WorkspaceRootEntry,
  WorkspaceSearchMatch,
} from '@velaros/core/types'
import { platformCompatibility } from '@velaros/core/utils/PlatformCompatibilityHelper'
import { createSystemSearchIgnorePolicy } from '@velaros/core/utils/SystemSearchIgnorePolicy'
import { type TimerLease, TimerScope } from '@velaros/core/utils/TimerScope'

import { readSystemTextFile } from '../atomic/Filesystem.js'
import type { SystemToolSystemApi } from '../Types.js'

const DEFAULT_COMMAND_TIMEOUT_MS = 120_000
const DEFAULT_OUTPUT_CHARS = 50_000
const DEFAULT_SEARCH_LIMIT = 60
const DEFAULT_SEARCH_MAX_DEPTH = 6
const FORCE_KILL_DELAY_MS = 1_000
const MAX_SEARCH_FILE_BYTES = 1024 * 1024
const LOCAL_KERNEL_CAPABILITIES: SystemCapabilityId[] = [
  'workspace-roots',
  'run-command',
  'open-path',
  'reveal-path',
  'open-application',
  'shell-env-refresh',
]

const localBackgroundTasks = new Map<string, SystemBackgroundTaskRecord>()
const log = Log.tag('LocalSystemKernel')

interface LocalSystemKernelOptions {
  cwd: string
  homeDir?: string
  platform?: string
}

export function createLocalSystemKernel(options: LocalSystemKernelOptions): SystemToolSystemApi {
  return new LocalSystemKernel(options)
}

class LocalSystemKernel implements SystemToolSystemApi {
  private readonly workspaceRoots: WorkspaceRootEntry[]
  private readonly homeDir: string
  private readonly hostPlatform: string
  private activeWorkspaceRoot: Nullable<string>

  constructor(options: LocalSystemKernelOptions) {
    const root = resolve(options.cwd)
    this.homeDir = options.homeDir ?? homedir()
    this.hostPlatform = options.platform ?? platform()
    this.activeWorkspaceRoot = root
    this.workspaceRoots = [
      {
        path: root,
        active: true,
        exists: true,
        removable: false,
        source: WorkspaceRootSource.Project,
      },
    ]
  }

  public getOverview() {
    return {
      activeWorkspaceRoot: this.activeWorkspaceRoot,
      browserSiteContext: null,
      providers: [
        {
          id: 'local-node-kernel',
          label: 'Local Node system kernel',
          description: 'Package-owned Node.js implementation for primitive system tools.',
          capabilities: LOCAL_KERNEL_CAPABILITIES,
        },
      ],
      workspaceRoots: this.listWorkspaceRoots(),
    }
  }

  public async inspectEnvironment(commands: string[] = []): Promise<SystemEnvironmentInspection> {
    const pathEntries = (process.env.PATH ?? '').split(':').filter(Boolean)
    const commandAvailability = await Promise.all(
      commands.map(async (name) => ({
        name,
        ...(await this.resolveCommandAvailability(name)),
      }))
    )

    return {
      os: {
        platform: platform(),
        arch: process.arch,
        release: release(),
        homeDir: homedir(),
      },
      shell: {
        path: this.getShellPath(),
        variableCount: Object.keys(process.env).length,
        pathEntries,
      },
      workspace: {
        systemWorkspaceRoot: this.activeWorkspaceRoot,
        activeRoot: this.activeWorkspaceRoot,
        configuredRoots: this.listWorkspaceRoots(),
        activeConfiguredRoot: this.activeWorkspaceRoot,
      },
      commands: commandAvailability,
    }
  }

  public async getSystemMetrics(): Promise<SystemMetricsSnapshot> {
    const totalMemory = totalmem()
    const usedMemory = totalMemory - freemem()
    const [oneMinute, fiveMinutes, fifteenMinutes] = loadavg()

    return {
      sampledAt: Date.now(),
      cpuUsagePercent: null,
      cpuCoreCount: cpus().length,
      memoryUsedBytes: usedMemory,
      memoryTotalBytes: totalMemory,
      memoryUsagePercent: totalMemory > 0 ? (usedMemory / totalMemory) * 100 : 0,
      swapUsedBytes: null,
      swapTotalBytes: null,
      swapUsagePercent: null,
      diskUsedBytes: null,
      diskTotalBytes: null,
      diskUsagePercent: null,
      loadAverage: { oneMinute, fiveMinutes, fifteenMinutes },
      levels: {
        cpu: 'unknown',
        memory: this.metricLevel(totalMemory > 0 ? (usedMemory / totalMemory) * 100 : 0),
        swap: 'unknown',
        disk: 'unknown',
        load: this.metricLevel((oneMinute / Math.max(1, cpus().length)) * 100),
      },
      topProcesses: await this.listProcesses({ limit: 5 }),
    }
  }

  public async globalSearch(
    options: SystemGlobalSearchOptions,
    abortSignal?: AbortSignal
  ): Promise<SystemGlobalSearchResult> {
    abortSignal?.throwIfAborted()
    const mode = options.mode ?? 'paths'
    const rootPath = this.resolvePath(options.rootPath ?? this.activeWorkspaceRoot ?? this.homeDir)
    const rootStats = await lstat(rootPath).catch(() => null)
    if (!rootStats) {
      throw new AppError('NOT_FOUND', `Search root not found: ${rootPath}`)
    }

    if (mode === 'content') return this.searchContent(rootPath, options, abortSignal)
    return this.searchPaths(rootPath, options, abortSignal)
  }

  public async listProcesses(options: SystemProcessQueryOptions = {}): Promise<SystemProcessInfo[]> {
    const output = await this.runShellCapture(
      'ps -axo pid=,ppid=,user=,pcpu=,rss=,stat=,comm=,command=',
      this.activeWorkspaceRoot ?? homedir()
    )
    const limit = options.limit ?? 50
    const pids = new Set(options.pids ?? [])

    return output.stdout
      .split(/\r?\n/)
      .map((line) => this.parseProcessLine(line))
      .filter((processInfo): processInfo is SystemProcessInfo => Boolean(processInfo))
      .filter((processInfo) => {
        if (options.pid && processInfo.pid !== options.pid) return false
        if (pids.size > 0 && !pids.has(processInfo.pid)) return false
        if (options.name && !processInfo.name.includes(options.name)) return false
        if (options.commandContains && !processInfo.command.includes(options.commandContains)) return false
        if (options.user && processInfo.user !== options.user) return false
        if (options.onlyCurrentUser && processInfo.user !== process.env.USER) return false
        if (options.minCpuPercent && processInfo.cpuPercent < options.minCpuPercent) return false
        if (options.minMemoryBytes && processInfo.memoryBytes < options.minMemoryBytes) return false
        return true
      })
      .slice(0, limit)
  }

  public async listOpenPorts(options: SystemOpenPortQueryOptions = {}): Promise<SystemOpenPortInfo[]> {
    const output = await this.runShellCapture('lsof -nP -iTCP -sTCP:LISTEN', homedir(), {
      tolerateFailure: true,
    })
    const limit = options.limit ?? 50
    const ports = new Set(options.ports ?? [])

    return output.stdout
      .split(/\r?\n/)
      .slice(1)
      .map((line) => this.parseOpenPortLine(line))
      .filter((entry): entry is SystemOpenPortInfo => Boolean(entry))
      .filter((entry) => {
        if (options.pid && entry.pid !== options.pid) return false
        if (options.processName && !entry.processName?.includes(options.processName)) return false
        if (options.port && entry.port !== options.port) return false
        if (ports.size > 0 && !ports.has(entry.port)) return false
        if (options.rangeStart && entry.port < options.rangeStart) return false
        if (options.rangeEnd && entry.port > options.rangeEnd) return false
        return true
      })
      .slice(0, limit)
  }

  public listCommandRuns(options: SystemCommandRunQueryOptions = {}): SystemCommandRunRecord[] {
    void options
    return []
  }

  public async listBackgroundTasks(
    options: SystemBackgroundTaskQueryOptions = {}
  ): Promise<SystemBackgroundTaskRecord[]> {
    const tasks = [...localBackgroundTasks.values()].map((task) => ({
      ...task,
      status: this.resolveBackgroundTaskStatus(task),
      updatedAt: Date.now(),
    }))
    const sessionIds = new Set(options.sessionIds ?? [])

    return tasks
      .filter((task) => {
        if (options.sessionId && task.sessionId !== options.sessionId) return false
        if (sessionIds.size > 0 && (!task.sessionId || !sessionIds.has(task.sessionId))) return false
        if (options.onlyRunning && task.status !== 'running') return false
        return true
      })
      .slice(0, options.limit ?? 50)
  }

  public terminateBackgroundTask(
    request: SystemBackgroundTaskTerminateRequest
  ): SystemBackgroundTaskTerminateResult {
    const taskId = request.taskId.trim()
    if (!taskId) {
      throw new AppError('VALIDATION', '后台任务 id 不能为空。')
    }

    const task = localBackgroundTasks.get(taskId)
    if (!task) {
      throw new AppError('NOT_FOUND', `未找到后台任务：${taskId}`)
    }

    if (request.sessionId && task.sessionId !== request.sessionId) {
      throw new AppError('PERMISSION', '后台任务不属于当前会话。', undefined, {
        taskId,
        sessionId: request.sessionId,
        ownerSessionId: task.sessionId,
      })
    }

    const signal = request.force ? 'SIGKILL' : 'SIGTERM'
    const statusBefore = this.resolveBackgroundTaskStatus(task)
    let terminated = false
    let message = statusBefore === 'running' ? '后台进程已发送终止信号。' : '后台进程已经不在运行。'

    if (statusBefore === 'running') {
      try {
        this.killProcessTree(task.pid, signal)
        terminated = true
      } catch (error) {
        if (this.isProcessMissingError(error)) {
          message = '后台进程已经退出。'
        } else {
          throw new AppError('PLATFORM', '终止后台进程失败。', error, {
            taskId,
            pid: task.pid,
            signal,
          })
        }
      }
    }

    const updatedTask = {
      ...task,
      updatedAt: Date.now(),
      status: this.resolveBackgroundTaskStatus(task),
    }
    localBackgroundTasks.set(taskId, updatedTask)

    return {
      taskId,
      sessionId: task.sessionId,
      pid: task.pid,
      signal,
      statusBefore,
      statusAfter: updatedTask.status,
      terminated,
      message,
    }
  }

  public listWorkspaceRoots(): WorkspaceRootEntry[] {
    return this.workspaceRoots.map((root) => ({
      ...root,
      active: root.path === this.activeWorkspaceRoot,
    }))
  }

  public addWorkspaceRoot(path: string): WorkspaceRootEntry[] {
    const rootPath = this.resolvePath(path)
    if (!this.workspaceRoots.some((root) => root.path === rootPath)) {
      this.workspaceRoots.push({
        path: rootPath,
        active: false,
        exists: true,
        removable: true,
        source: WorkspaceRootSource.Project,
      })
    }
    return this.setActiveWorkspaceRoot(rootPath)
  }

  public removeWorkspaceRoot(path: string): WorkspaceRootEntry[] {
    const rootPath = this.resolvePath(path)
    const index = this.workspaceRoots.findIndex((root) => root.path === rootPath && root.removable)
    if (index >= 0) {
      this.workspaceRoots.splice(index, 1)
    }
    if (this.activeWorkspaceRoot === rootPath) {
      this.activeWorkspaceRoot = toNullable(this.workspaceRoots[0]?.path)
    }
    return this.listWorkspaceRoots()
  }

  public setActiveWorkspaceRoot(path: string): WorkspaceRootEntry[] {
    const rootPath = this.resolvePath(path)
    if (!this.workspaceRoots.some((root) => root.path === rootPath)) {
      this.addWorkspaceRoot(rootPath)
      return this.listWorkspaceRoots()
    }
    this.activeWorkspaceRoot = rootPath
    return this.listWorkspaceRoots()
  }

  public async refreshShellEnvironment(): Promise<SystemShellEnvironmentRefreshResult> {
    return {
      shell: this.getShellPath(),
      variableCount: Object.keys(process.env).length,
      refreshedAt: Date.now(),
    }
  }

  public async openPath(path: string): Promise<SystemOpenPathResult> {
    const targetPath = this.resolvePath(path)
    await this.runOpenCommand(this.platformOpenCommand(targetPath))
    return { path: targetPath, opened: true }
  }

  public async revealPath(path: string): Promise<SystemRevealPathResult> {
    const targetPath = this.resolvePath(path)
    if (platform() === 'darwin') {
      await this.runOpenCommand({ command: 'open', args: ['-R', targetPath] })
    } else {
      await this.runOpenCommand(this.platformOpenCommand(targetPath))
    }
    return { path: targetPath, revealed: true }
  }

  public async openApplication(
    application: string,
    options: SystemOpenApplicationOptions = {}
  ): Promise<SystemOpenApplicationResult> {
    const args = options.args ?? []
    if (platform() === 'darwin') {
      const openArgs = ['-a', application]
      if (options.targetPath) openArgs.push(this.resolvePath(options.targetPath))
      if (args.length > 0) openArgs.push('--args', ...args)
      await this.runOpenCommand({ command: 'open', args: openArgs })
    } else {
      await this.runOpenCommand({ command: application, args: options.targetPath ? [options.targetPath, ...args] : args })
    }

    return {
      application,
      args,
      targetPath: options.targetPath,
      opened: true,
    }
  }

  public async runCommand(
    command: string,
    options: SystemRunCommandOptions = {},
    _allowDangerous = false,
    abortSignal?: AbortSignal
  ): Promise<SystemCommandResult> {
    const cwd = this.resolvePath(options.cwd ?? this.activeWorkspaceRoot ?? this.homeDir)
    const startedAt = Date.now()
    if (options.background) {
      const child = spawn(command, {
        cwd,
        shell: this.getShellPath(),
        detached: true,
        stdio: 'ignore',
        env: process.env,
      })
      child.unref()
      const taskId = randomUUID()
      const backgroundProcess = {
        taskId,
        sessionId: toNullable(options.sessionId),
        pid: child.pid ?? 0,
        logPath: null,
        ports: [],
        reason: null,
        terminateCommand: child.pid ? this.buildTerminateCommand(child.pid) : null,
        forceTerminateCommand: child.pid ? this.buildTerminateCommand(child.pid, true) : null,
        fallbackTerminateCommand: null,
        requested: true,
        autoStarted: false,
      }
      localBackgroundTasks.set(taskId, {
        id: taskId,
        runId: taskId,
        sessionId: toNullable(options.sessionId),
        scope: 'system',
        command,
        cwd,
        pid: child.pid ?? 0,
        logPath: null,
        ports: [],
        reason: null,
        terminateCommand: backgroundProcess.terminateCommand,
        forceTerminateCommand: backgroundProcess.forceTerminateCommand,
        fallbackTerminateCommand: null,
        requested: true,
        autoStarted: false,
        startedAt,
        updatedAt: startedAt,
        status: 'running',
        recentOutput: null,
      })

      return this.buildCommandResult(command, cwd, startedAt, {
        exitCode: null,
        signal: null,
        stdout: '',
        stderr: '',
        timedOut: false,
        aborted: false,
        backgroundProcess,
      })
    }

    const result = await this.runShellCapture(command, cwd, {
      timeoutMs: options.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS,
      maxOutputChars: options.maxOutputChars ?? DEFAULT_OUTPUT_CHARS,
      abortSignal,
    })

    return this.buildCommandResult(command, cwd, startedAt, result)
  }

  public canRefreshShellEnvironment(): boolean {
    return true
  }

  public canStartBackgroundCommands(): boolean {
    return true
  }

  public async discoverProjects(
    _options?: SystemProjectDiscoveryOptions
  ): Promise<SystemDiscoveredProject[]> {
    return this.unsupported('discoverProjects')
  }

  public async listRecentProjects(
    _options?: SystemProjectDiscoveryOptions
  ): Promise<SystemRecentProjectEntry[]> {
    return []
  }

  public async inferActiveProject(
    _options?: SystemProjectDiscoveryOptions
  ): Promise<SystemActiveProjectInference> {
    return this.unsupported('inferActiveProject')
  }

  public async getProjectContext(
    _options?: SystemProjectContextOptions
  ): Promise<Nullable<SystemProjectContextSummary>> {
    return null
  }

  public async readRecentLogs(_options?: SystemRecentLogQueryOptions): Promise<SystemRecentLogEntry[]> {
    return []
  }

  public async associateProcessesWithProjects(
    _options?: SystemProcessProjectAssociationOptions
  ): Promise<SystemProcessProjectAssociation[]> {
    return this.unsupported('associateProcessesWithProjects')
  }

  public async summarizeCurrentDevEnvironment(
    _options?: SystemDevEnvironmentSummaryOptions
  ): Promise<SystemDevEnvironmentSummary> {
    return this.unsupported('summarizeCurrentDevEnvironment')
  }

  public async diagnoseDevRuntime(
    _options?: SystemDevRuntimeDiagnosisOptions
  ): Promise<SystemDevRuntimeDiagnosis> {
    return this.unsupported('diagnoseDevRuntime')
  }

  public async getSystemToolPromptHints(): Promise<SystemToolPromptHint[]> {
    return []
  }

  public createSystemToolInstallSuggestion(_input: {
    command: string
    reason: string
    scope: 'workspace' | 'system'
  }): Nullable<SystemToolInstallSuggestion> {
    return null
  }

  public async installSystemTool(_request: SystemToolInstallRequest): Promise<SystemToolInstallResult> {
    return this.unsupported('installSystemTool')
  }

  private async searchPaths(
    rootPath: string,
    options: SystemGlobalSearchOptions,
    abortSignal?: AbortSignal
  ): Promise<SystemGlobalSearchResult> {
    abortSignal?.throwIfAborted()
    const query = options.query.trim()
    const limit = options.limit ?? DEFAULT_SEARCH_LIMIT
    const maxDepth = options.maxDepth ?? DEFAULT_SEARCH_MAX_DEPTH
    const entries: WorkspaceFileEntry[] = []
    const extensions = this.normalizeExtensions(options.extensions)
    const entryTypes = new Set(options.entryTypes ?? ['file', 'directory'])
    let matched = 0

    await this.walkSearchRoot(
      rootPath,
      maxDepth,
      options,
      abortSignal,
      async (absolutePath, type) => {
        if (!entryTypes.has(type)) return false
        if (
          type === 'file' &&
          extensions.size > 0 &&
          !extensions.has(extname(absolutePath).toLowerCase())
        ) return false

        const relativePath = relative(rootPath, absolutePath) || '.'
        if (!this.matchesPath(relativePath, query, options.pathMatchMode ?? 'contains')) {
          return false
        }
        matched += 1
        if (entries.length < limit) {
          entries.push({ path: relativePath, type })
        }
        return entries.length >= limit
      }
    )

    entries.sort((left, right) => left.path.localeCompare(right.path, 'en'))
    return {
      mode: 'paths',
      rootPath,
      count: entries.length,
      truncated: matched > entries.length,
      entries,
    }
  }

  private async searchContent(
    rootPath: string,
    options: SystemGlobalSearchOptions,
    abortSignal?: AbortSignal
  ): Promise<SystemGlobalSearchResult> {
    abortSignal?.throwIfAborted()
    const query = options.query.trim()
    const limit = options.limit ?? DEFAULT_SEARCH_LIMIT
    const maxDepth = options.maxDepth ?? DEFAULT_SEARCH_MAX_DEPTH
    const maxResultsPerFile = options.maxResultsPerFile ?? 5
    const extensions = this.normalizeExtensions(options.extensions)
    const matches: WorkspaceSearchMatch[] = []
    const matcher = this.createContentMatcher(query, !!options.regex, !!options.caseSensitive)

    const truncated = await this.walkSearchRoot(
      rootPath,
      maxDepth,
      options,
      abortSignal,
      async (absolutePath, type) => {
        if (type !== 'file') return false
        if (extensions.size > 0 && !extensions.has(extname(absolutePath).toLowerCase())) {
          return false
        }
        const stats = await lstat(absolutePath).catch(() => null)
        if (!stats || stats.size > MAX_SEARCH_FILE_BYTES) return false

        abortSignal?.throwIfAborted()
        const textFile = await readSystemTextFile(absolutePath).catch(() => null)
        if (!textFile) return false
        const content = textFile.content

        let perFileMatches = 0
        const lines = content.split(/\r?\n/)
        for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
          abortSignal?.throwIfAborted()
          const line = lines[lineIndex] ?? ''
          for (const column of matcher(line)) {
            matches.push({
              path: relative(rootPath, absolutePath) || basename(absolutePath),
              line: lineIndex + 1,
              column,
              excerpt: line.trim(),
            })
            perFileMatches += 1
            if (matches.length >= limit || perFileMatches >= maxResultsPerFile) break
          }
          if (matches.length >= limit || perFileMatches >= maxResultsPerFile) break
        }

        return matches.length >= limit
      }
    )

    return {
      mode: 'content',
      rootPath,
      count: matches.length,
      truncated: truncated || matches.length >= limit,
      matches,
    }
  }

  private async walkSearchRoot(
    rootPath: string,
    maxDepth: number,
    options: Pick<SystemGlobalSearchOptions, 'includeHidden' | 'unrestricted'>,
    abortSignal: AbortSignal | undefined,
    onEntry: (absolutePath: string, type: WorkspaceFileEntry['type']) => Promise<boolean>
  ): Promise<boolean> {
    abortSignal?.throwIfAborted()
    const ignorePolicy = await createSystemSearchIgnorePolicy(rootPath, {
      unrestricted: options.unrestricted,
    })
    const visit = async (currentPath: string, depth: number): Promise<boolean> => {
      abortSignal?.throwIfAborted()
      if (depth > maxDepth) return false
      const stats = await lstat(currentPath).catch(() => null)
      if (!stats || stats.isSymbolicLink()) return false

      const type = stats.isDirectory() ? 'directory' : 'file'
      if (currentPath !== rootPath) {
        if (this.shouldSkipSearchEntry(basename(currentPath), type === 'directory', options)) {
          return false
        }
        if (await ignorePolicy.shouldSkip(currentPath, type === 'directory')) {
          return false
        }
        if (type === 'directory' && this.shouldSkipProtectedDirectory(currentPath, rootPath)) {
          return false
        }
        if (await onEntry(currentPath, type)) return true
      }
      if (type !== 'directory') return false

      const names = await readdir(currentPath).catch(() => [])
      names.sort((left, right) => left.localeCompare(right, 'en'))
      for (const name of names) {
        abortSignal?.throwIfAborted()
        if (await visit(join(currentPath, name), depth + 1)) return true
      }
      return false
    }

    return visit(rootPath, 0)
  }

  private buildCommandResult(
    command: string,
    cwd: string,
    startedAt: number,
    result: {
      exitCode: Nullable<number>
      signal: Nullable<string>
      stdout: string
      stderr: string
      timedOut: boolean
      aborted: boolean
      backgroundProcess?: SystemCommandResult['backgroundProcess']
    }
  ): SystemCommandResult {
    const success = result.exitCode === 0 && !result.timedOut && !result.aborted
    return {
      command,
      cwd,
      exitCode: result.exitCode,
      signal: result.signal,
      stdout: result.stdout,
      stderr: result.stderr,
      durationMs: Date.now() - startedAt,
      timedOut: result.timedOut,
      aborted: result.aborted,
      truncated: false,
      success,
      backgroundProcess: result.backgroundProcess,
      verification: {
        kind: 'unknown',
        status: result.aborted
          ? 'aborted'
          : result.timedOut
            ? 'timed-out'
            : success
              ? 'passed'
              : 'failed',
        issues: success || !result.stderr.trim() ? [] : [result.stderr.trim().slice(0, 1000)],
      },
      systemToolSuggestion: null,
    }
  }

  private runShellCapture(
    command: string,
    cwd: string,
    options: {
      timeoutMs?: number
      maxOutputChars?: number
      abortSignal?: AbortSignal
      tolerateFailure?: boolean
    } = {}
  ): Promise<{
    exitCode: Nullable<number>
    signal: Nullable<string>
    stdout: string
    stderr: string
    timedOut: boolean
    aborted: boolean
  }> {
    return new Promise((resolvePromise, rejectPromise) => {
      const child = spawn(command, {
        cwd,
        shell: this.getShellPath(),
        detached: platformCompatibility.shouldUseDetachedProcessGroup(),
        env: process.env,
      })
      const maxOutputChars = options.maxOutputChars ?? DEFAULT_OUTPUT_CHARS
      let stdout = ''
      let stderr = ''
      let timedOut = false
      let aborted = false
      let settled = false
      const timers = new TimerScope({ name: 'LocalSystemKernel.runShellCapture' })
      let timeout: Nullable<TimerLease> = null
      let terminating = false

      const finish = (result: {
        exitCode: Nullable<number>
        signal: Nullable<string>
        stdout: string
        stderr: string
      }) => {
        if (settled) return
        settled = true
        timeout?.cancel()
        timers.cancelAll()
        options.abortSignal?.removeEventListener('abort', abort)
        if (!options.tolerateFailure && result.exitCode !== 0 && command.startsWith('lsof ')) {
          resolvePromise({ ...result, timedOut, aborted })
          return
        }
        resolvePromise({ ...result, timedOut, aborted })
      }

      const abort = () => {
        if (settled) return
        aborted = true
        terminateWithEscalation('SIGTERM')
      }
      const terminateWithEscalation = (signal: NodeJS.Signals) => {
        if (terminating) return
        terminating = true
        this.tryKillProcessTree(child.pid, signal)
        timers.after(
          FORCE_KILL_DELAY_MS,
          () => {
            if (!settled) this.tryKillProcessTree(child.pid, 'SIGKILL')
          },
          { label: 'LocalSystemKernel.runShellCapture.force-kill', unref: true }
        )
      }
      timeout = options.timeoutMs
        ? timers.after(options.timeoutMs, () => {
            if (settled) return
            timedOut = true
            terminateWithEscalation('SIGTERM')
          })
        : null

      if (options.abortSignal?.aborted) {
        abort()
      } else {
        options.abortSignal?.addEventListener('abort', abort, { once: true })
      }
      child.stdout?.on('data', (chunk) => {
        stdout = this.appendOutput(stdout, String(chunk), maxOutputChars)
      })
      child.stderr?.on('data', (chunk) => {
        stderr = this.appendOutput(stderr, String(chunk), maxOutputChars)
      })
      child.on('error', (error) => {
        if (settled) return
        settled = true
        timeout?.cancel()
        timers.cancelAll()
        options.abortSignal?.removeEventListener('abort', abort)
        rejectPromise(error)
      })
      child.on('close', (exitCode, signal) => {
        finish({ exitCode, signal, stdout, stderr })
      })
    })
  }

  private async runOpenCommand(input: { command: string; args: string[] }): Promise<void> {
    await new Promise<void>((resolvePromise, rejectPromise) => {
      const child = spawn(input.command, input.args, {
        detached: true,
        stdio: 'ignore',
      })
      child.on('error', rejectPromise)
      child.on('spawn', () => {
        child.unref()
        resolvePromise()
      })
    })
  }

  private buildTerminateCommand(pid: number, force = false): Nullable<string> {
    if (this.hostPlatform === 'win32') {
      return `taskkill /PID ${pid} /T${force ? ' /F' : ''}`
    }

    const signal = force ? '-KILL' : '-TERM'
    return `kill ${signal} ${platformCompatibility.getProcessKillPid(pid)}`
  }

  private killProcessTree(pid: number, signal: NodeJS.Signals): void {
    if (!pid) return

    const killPid = platformCompatibility.getProcessKillPid(pid)
    try {
      process.kill(killPid, signal)
      return
    } catch (groupError) {
      if (killPid === pid) throw groupError
    }

    process.kill(pid, signal)
  }

  private tryKillProcessTree(pid: number | undefined, signal: NodeJS.Signals): void {
    if (!pid) return

    try {
      this.killProcessTree(pid, signal)
    } catch (error) {
      log.warn('failed to terminate command process tree', {
        pid,
        signal,
        error,
      })
    }
  }

  private platformOpenCommand(targetPath: string): { command: string; args: string[] } {
    switch (platform()) {
      case 'darwin':
        return { command: 'open', args: [targetPath] }
      case 'win32':
        return { command: 'cmd', args: ['/c', 'start', '', targetPath] }
      default:
        return { command: 'xdg-open', args: [targetPath] }
    }
  }

  private async resolveCommandAvailability(
    name: string
  ): Promise<{ available: boolean; path: Nullable<string> }> {
    const escapedName = name.replace(/'/g, "'\\''")
    const result = await this.runShellCapture(`command -v '${escapedName}'`, homedir(), {
      tolerateFailure: true,
    })
    const commandPath = result.exitCode === 0 ? result.stdout.trim().split(/\r?\n/)[0] : null
    return {
      available: Boolean(commandPath),
      path: commandPath || null,
    }
  }

  private parseProcessLine(line: string): Nullable<SystemProcessInfo> {
    const match = line.match(
      /^\s*(\d+)\s+(\d+)\s+(\S+)\s+([\d.]+)\s+(\d+)\s+(\S+)\s+(\S+)\s*(.*)$/
    )
    if (!match) return null
    const [, pid, ppid, user, cpuPercent, rssKb, status, commandName, command] = match
    return {
      pid: Number(pid),
      ppid: Number(ppid),
      user,
      name: basename(commandName),
      command: command || commandName,
      cwd: null,
      startTime: null,
      cpuPercent: Number(cpuPercent),
      memoryBytes: Number(rssKb) * 1024,
      status,
    }
  }

  private parseOpenPortLine(line: string): Nullable<SystemOpenPortInfo> {
    const fields = line.trim().split(/\s+/)
    if (fields.length < 9) return null
    const processName = toNullable(fields[0])
    const pid = fields[1] ? Number(fields[1]) : null
    const name = fields.slice(8).join(' ')
    const portMatch = name.match(/:(\d+)\s+\(LISTEN\)$/)
    if (!portMatch) return null

    return {
      port: Number(portMatch[1]),
      protocol: 'tcp',
      pid: Number.isFinite(pid) ? pid : null,
      processName,
      command: processName,
      address: name.replace(/\s+\(LISTEN\)$/, ''),
      state: 'LISTEN',
      cwd: null,
    }
  }

  private createContentMatcher(
    query: string,
    regex: boolean,
    caseSensitive: boolean
  ): (line: string) => Iterable<number> {
    if (regex) {
      let expression: RegExp
      try {
        expression = new RegExp(query, caseSensitive ? 'g' : 'gi')
      } catch (error) {
        const message = AppError.getMessage(error)
        throw new AppError('VALIDATION', `Invalid regex pattern: ${message}`)
      }
      return function* matchRegex(line: string) {
        expression.lastIndex = 0
        let match = expression.exec(line)
        while (match) {
          yield match.index + 1
          if (match[0].isEmpty) expression.lastIndex += 1
          match = expression.exec(line)
        }
      }
    }

    const needle = caseSensitive ? query : query.toLowerCase()
    return function* matchLiteral(line: string) {
      const haystack = caseSensitive ? line : line.toLowerCase()
      let index = 0
      while (true) {
        const found = haystack.indexOf(needle, index)
        if (found === -1) return
        yield found + 1
        index = found + Math.max(needle.length, 1)
      }
    }
  }

  private matchesPath(path: string, query: string, mode: SystemGlobalSearchOptions['pathMatchMode']): boolean {
    if (mode === 'exact') return path === query
    if (mode === 'fuzzy') {
      let index = 0
      const lowerPath = path.toLowerCase()
      for (const char of query.toLowerCase()) {
        index = lowerPath.indexOf(char, index)
        if (index === -1) return false
        index += 1
      }
      return true
    }
    return path.toLowerCase().includes(query.toLowerCase())
  }

  private shouldSkipSearchEntry(
    name: string,
    isDirectory: boolean,
    options: Pick<SystemGlobalSearchOptions, 'includeHidden' | 'unrestricted'>
  ): boolean {
    return shouldSkipSystemSearchEntry(name, isDirectory, !!options.includeHidden, !!options.unrestricted)
  }

  private shouldSkipProtectedDirectory(candidatePath: string, rootPath: string): boolean {
    return shouldSkipSystemSearchProtectedDirectory({
      platform: this.hostPlatform,
      homeDir: this.homeDir,
      rootPath,
      candidatePath,
    })
  }

  private normalizeExtensions(extensions: string[] | undefined): Set<string> {
    return new Set(
      (extensions ?? []).map((extension) =>
        extension.startsWith('.') ? extension.toLowerCase() : `.${extension.toLowerCase()}`
      )
    )
  }

  private resolvePath(path: string): string {
    const normalizedPath = path.startsWith('~') ? join(this.homeDir, path.slice(1)) : path
    return isAbsolute(normalizedPath)
      ? resolve(normalizedPath)
      : resolve(this.activeWorkspaceRoot ?? this.homeDir, normalizedPath)
  }

  private appendOutput(previous: string, next: string, maxChars: number): string {
    const combined = previous + next
    return combined.length <= maxChars ? combined : combined.slice(0, maxChars)
  }

  private getShellPath(): string {
    return process.env.SHELL || (platform() === 'win32' ? 'cmd.exe' : '/bin/sh')
  }

  private metricLevel(value: number): 'normal' | 'warn' | 'high' {
    if (value >= 90) return 'high'
    if (value >= 75) return 'warn'
    return 'normal'
  }

  private isProcessAlive(pid: number): boolean {
    try {
      process.kill(pid, 0)
      return true
    } catch (error) {
      if (this.isProcessMissingError(error)) return false
      if (this.isProcessPermissionError(error)) return true
      log.debug('检查进程状态失败，按已退出处理', {
        pid,
        error: AppError.getMessage(error),
      })
      return false
    }
  }

  private resolveBackgroundTaskStatus(task: SystemBackgroundTaskRecord): SystemBackgroundTaskStatus {
    return this.isProcessAlive(task.pid) ? 'running' : 'exited'
  }

  private isProcessMissingError(error: unknown): boolean {
    return isObject(error) && 'code' in error && error.code === 'ESRCH'
  }

  private isProcessPermissionError(error: unknown): boolean {
    return isObject(error) && 'code' in error && error.code === 'EPERM'
  }

  private async unsupported<T>(capability: string): Promise<T> {
    throw new AppError(
      'UNSUPPORTED',
      `The local system kernel does not implement ${capability}. Use the Electron host adapter or an extension toolset.`
    )
  }
}
