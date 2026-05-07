import { spawn } from 'child_process'
import type { ChildProcessWithoutNullStreams } from 'child_process'
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  rmdir,
  stat,
  unlink,
  writeFile,
} from 'fs/promises'
import { basename, dirname, resolve } from 'path'
import {
  shouldSkipWorkspaceToolDirectory,
  isInternalWorkspaceDirectoryName,
  isInternalWorkspaceEntryName,
} from '@shared/constants/workspaceVisibility'
import { AppError } from '@shared/error'
import type {
  WorkbenchDirectoryEntry,
  WorkbenchListDirectoryRequest,
  WorkbenchListDirectoryResult,
  WorkbenchReadFileRequest,
  WorkbenchReadFileResult,
  WorkbenchIndexedTextFile,
  WorkbenchIndexProjectRequest,
  WorkbenchIndexProjectResult,
  WorkbenchSaveFileRequest,
  WorkbenchSaveFileResult,
  WorkbenchCreateEntryRequest,
  WorkbenchRenameEntryRequest,
  WorkbenchMoveEntryRequest,
  WorkbenchDeleteEntryRequest,
  WorkbenchEntryMutationResult,
  WorkbenchMoveEntryResult,
  WorkbenchDeleteEntryResult,
  WorkbenchSearchEntriesRequest,
  WorkbenchSearchEntriesResult,
  WorkbenchRunCommandOutputEvent,
  WorkbenchRunCommandRequest,
  WorkbenchRunCommandResult,
  WorkbenchTerminalInputRequest,
  WorkbenchTerminalOutputEvent,
  WorkbenchTerminalStartRequest,
  WorkbenchTerminalStartResult,
  WorkbenchTerminalStopRequest,
} from '@shared/types'
import {
  getRelativePathInsideRoot,
  toPortableRelativePath,
} from '@shared/utils/PathContainmentHelper'
import { WorkspaceCommandHelper } from '../../storage/workspace/utils/WorkspaceCommandHelper'

const DEFAULT_DIRECTORY_LIMIT = 1000
const MAX_DIRECTORY_LIMIT = 5000
const DEFAULT_READ_MAX_CHARS = 300_000
const MAX_READ_CHARS = 1_000_000
const MAX_WRITE_CHARS = 1_000_000
const DEFAULT_SEARCH_LIMIT = 50
const MAX_SEARCH_LIMIT = 200
const DEFAULT_SEARCH_MAX_DEPTH = 8
const MAX_SEARCH_MAX_DEPTH = 12
const FILE_CONFLICT_MTIME_TOLERANCE_MS = 1
const DEFAULT_COMMAND_OUTPUT_CHARS = 8_000
const DEFAULT_INDEX_MAX_DEPTH = 4
const MAX_INDEX_MAX_DEPTH = 8
const DEFAULT_INDEX_MAX_FILES = 120
const MAX_INDEX_MAX_FILES = 400
const DEFAULT_INDEX_MAX_FILE_BYTES = 160_000
const MAX_INDEX_MAX_FILE_BYTES = 500_000
const DEFAULT_INDEX_MAX_CHARS_PER_FILE = 24_000
const MAX_INDEX_MAX_CHARS_PER_FILE = 80_000

interface ResolvedWorkbenchPath {
  requestedPath: string
  realPath: string
}

interface WorkbenchSearchCandidate {
  entry: WorkbenchDirectoryEntry
  score: number
}

interface WorkbenchIndexCollectionState {
  files: WorkbenchIndexedTextFile[]
  scannedFiles: number
  skippedFiles: number
  truncated: boolean
  visitedRealPaths: Set<string>
}

interface WorkbenchTerminalSession {
  child: ChildProcessWithoutNullStreams
  onOutput: (event: WorkbenchTerminalOutputEvent) => void
}

class WorkbenchService {
  private readonly commandHelper = new WorkspaceCommandHelper()
  private readonly terminalSessions = new Map<string, WorkbenchTerminalSession>()

  async listDirectory(
    request: WorkbenchListDirectoryRequest
  ): Promise<WorkbenchListDirectoryResult> {
    const projectRoot = await this.resolveProjectRoot(request.projectRoot)
    const directoryPath = await this.resolveInsideProject(projectRoot, request.path ?? '.')
    const directoryStats = await stat(directoryPath.realPath)

    if (!directoryStats.isDirectory()) {
      throw new AppError('VALIDATION', '工作台目录读取目标必须是目录。')
    }

    const limit = this.normalizeLimit(request.limit)
    const includeHidden = request.includeHidden === true
    const dirents = await readdir(directoryPath.realPath, { withFileTypes: true })
    const visibleDirents = dirents.filter((entry) =>
      this.shouldIncludeDirectoryListingEntry(entry.name, entry.isDirectory(), includeHidden)
    )
    const limitedDirents = visibleDirents.slice(0, limit)
    const directoryRelativePath = this.toProjectRelativePath(
      projectRoot,
      directoryPath.requestedPath
    )
    const directoryGitIgnoredPaths = await this.getGitIgnoredPaths(
      projectRoot,
      directoryRelativePath === '.' ? [] : [directoryRelativePath]
    )
    const isDirectoryGitIgnored = directoryGitIgnoredPaths.has(directoryRelativePath)
    const gitIgnoredPaths = await this.getGitIgnoredPaths(
      projectRoot,
      limitedDirents.map((entry) =>
        this.toProjectRelativePath(projectRoot, resolve(directoryPath.requestedPath, entry.name))
      )
    )
    const entryResults = await Promise.all(
      limitedDirents.map(async (entry): Promise<WorkbenchDirectoryEntry | null> => {
        const requestedEntryPath = resolve(directoryPath.requestedPath, entry.name)
        const realEntryPath = await realpath(requestedEntryPath).catch(() => null)
        if (!realEntryPath) {
          return null
        }

        if (
          !this.isAllowedProjectPath(projectRoot, requestedEntryPath) ||
          !this.isAllowedProjectPath(projectRoot, realEntryPath)
        ) {
          return null
        }

        const entryStats = await stat(realEntryPath).catch(() => null)
        if (!entryStats) {
          return null
        }

        const isDirectory = entryStats?.isDirectory() ?? entry.isDirectory()

        return {
          name: entry.name,
          path: this.toProjectRelativePath(projectRoot, requestedEntryPath),
          type: isDirectory ? 'directory' : 'file',
          size: entryStats?.isFile() ? entryStats.size : null,
          modifiedAt: entryStats ? entryStats.mtimeMs : null,
          gitIgnored:
            isDirectoryGitIgnored ||
            gitIgnoredPaths.has(this.toProjectRelativePath(projectRoot, requestedEntryPath)),
          hasChildren: isDirectory
            ? await this.hasVisibleDirectoryListingChildren(realEntryPath, includeHidden)
            : false,
        }
      })
    )
    const entries = entryResults.filter((entry): entry is WorkbenchDirectoryEntry => !!entry)

    entries.sort((a, b) => {
      if (a.type !== b.type) {
        return a.type === 'directory' ? -1 : 1
      }

      return a.name.localeCompare(b.name)
    })

    return {
      projectRoot,
      path: this.toProjectRelativePath(projectRoot, directoryPath.requestedPath),
      entries,
      truncated: visibleDirents.length > limit,
    }
  }

  async readFile(request: WorkbenchReadFileRequest): Promise<WorkbenchReadFileResult> {
    const projectRoot = await this.resolveProjectRoot(request.projectRoot)
    const filePath = await this.resolveInsideProject(projectRoot, request.path)
    return this.readResolvedTextFile(projectRoot, filePath, request.maxChars)
  }

  async indexProject(request: WorkbenchIndexProjectRequest): Promise<WorkbenchIndexProjectResult> {
    const projectRoot = await this.resolveProjectRoot(request.projectRoot)
    const indexRoot = await this.resolveInsideProject(projectRoot, request.path ?? '.')
    const indexRootStats = await stat(indexRoot.realPath)

    if (!indexRootStats.isDirectory()) {
      throw new AppError('VALIDATION', '工作台索引目标必须是目录。')
    }

    const state: WorkbenchIndexCollectionState = {
      files: [],
      scannedFiles: 0,
      skippedFiles: 0,
      truncated: false,
      visitedRealPaths: new Set<string>(),
    }

    await this.collectIndexFiles({
      projectRoot,
      requestedPath: indexRoot.requestedPath,
      realPath: indexRoot.realPath,
      includeHidden: request.includeHidden === true,
      maxDepth: this.normalizeIndexDepth(request.maxDepth),
      maxFiles: this.normalizeIndexFileLimit(request.maxFiles),
      maxFileBytes: this.normalizeIndexFileBytes(request.maxFileBytes),
      maxCharsPerFile: this.normalizeIndexCharsPerFile(request.maxCharsPerFile),
      depth: 0,
      state,
    })

    return {
      projectRoot,
      path: this.toProjectRelativePath(projectRoot, indexRoot.requestedPath),
      files: state.files.sort((left, right) => left.path.localeCompare(right.path, 'en')),
      scannedFiles: state.scannedFiles,
      skippedFiles: state.skippedFiles,
      truncated: state.truncated,
    }
  }

  async saveFile(request: WorkbenchSaveFileRequest): Promise<WorkbenchSaveFileResult> {
    const projectRoot = await this.resolveProjectRoot(request.projectRoot)
    const filePath = await this.resolveInsideProject(projectRoot, request.path)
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
    if (!this.isLikelyTextFile(currentBuffer)) {
      throw new AppError('VALIDATION', '当前文件不是可编辑的文本文件。')
    }

    await writeFile(filePath.realPath, request.content, 'utf8')
    return this.readResolvedTextFile(
      projectRoot,
      filePath,
      Math.max(DEFAULT_READ_MAX_CHARS, request.content.length)
    )
  }

  async createEntry(request: WorkbenchCreateEntryRequest): Promise<WorkbenchEntryMutationResult> {
    const projectRoot = await this.resolveProjectRoot(request.projectRoot)
    const parentPath = await this.resolveInsideProject(projectRoot, request.parentPath ?? '.')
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

    const name = this.normalizeEntryName(request.name)
    const targetPath = this.resolveChildPath(projectRoot, parentPath.requestedPath, name)
    const existing = await lstat(targetPath).catch(() => null)
    if (existing) {
      throw new AppError('VALIDATION', '目标已存在。')
    }

    if (request.type === 'directory') {
      await mkdir(targetPath)
    } else {
      await writeFile(targetPath, '', { flag: 'wx' })
    }

    const entry = await this.toDirectoryEntry(projectRoot, targetPath, false)
    return {
      projectRoot,
      parentPath: this.toProjectRelativePath(projectRoot, parentPath.requestedPath),
      entry,
    }
  }

  async renameEntry(request: WorkbenchRenameEntryRequest): Promise<WorkbenchEntryMutationResult> {
    const projectRoot = await this.resolveProjectRoot(request.projectRoot)
    const sourcePath = await this.resolveInsideProject(projectRoot, request.path)
    const sourceLinkStats = await lstat(sourcePath.requestedPath)

    if (sourceLinkStats.isSymbolicLink()) {
      throw new AppError('VALIDATION', '工作台暂不直接重命名符号链接。')
    }

    if (this.toProjectRelativePath(projectRoot, sourcePath.requestedPath) === '.') {
      throw new AppError('VALIDATION', '不能重命名工程根目录。')
    }

    const name = this.normalizeEntryName(request.newName)
    const parentPath = dirname(sourcePath.requestedPath)
    const targetPath = this.resolveChildPath(projectRoot, parentPath, name)
    const existing = await lstat(targetPath).catch(() => null)
    if (existing) {
      throw new AppError('VALIDATION', '目标已存在。')
    }

    await rename(sourcePath.requestedPath, targetPath)
    const entry = await this.toDirectoryEntry(projectRoot, targetPath, false)
    return {
      projectRoot,
      parentPath: this.toProjectRelativePath(projectRoot, parentPath),
      entry,
    }
  }

  async moveEntry(request: WorkbenchMoveEntryRequest): Promise<WorkbenchMoveEntryResult> {
    const projectRoot = await this.resolveProjectRoot(request.projectRoot)
    const sourcePath = await this.resolveInsideProject(projectRoot, request.path)
    const parentPath = await this.resolveInsideProject(projectRoot, request.parentPath)
    const sourceLinkStats = await lstat(sourcePath.requestedPath)
    const parentLinkStats = await lstat(parentPath.requestedPath)

    if (sourceLinkStats.isSymbolicLink()) {
      throw new AppError('VALIDATION', '工作台暂不直接移动符号链接。')
    }

    if (parentLinkStats.isSymbolicLink()) {
      throw new AppError('VALIDATION', '工作台暂不移动内容到符号链接目录。')
    }

    const sourceRelativePath = this.toProjectRelativePath(projectRoot, sourcePath.requestedPath)
    if (sourceRelativePath === '.') {
      throw new AppError('VALIDATION', '不能移动工程根目录。')
    }

    const parentStats = await stat(parentPath.realPath)
    if (!parentStats.isDirectory()) {
      throw new AppError('VALIDATION', '工作台移动目标必须是目录。')
    }

    const sourceStats = await stat(sourcePath.realPath)
    const parentRelativePath = this.toProjectRelativePath(projectRoot, parentPath.requestedPath)
    if (
      sourceStats.isDirectory() &&
      (parentRelativePath === sourceRelativePath ||
        parentRelativePath.startsWith(`${sourceRelativePath}/`))
    ) {
      throw new AppError('VALIDATION', '不能把目录移动到自身或子目录内。')
    }

    const name = this.normalizeEntryName(request.name ?? basename(sourcePath.requestedPath))
    const targetPath = this.resolveChildPath(projectRoot, parentPath.requestedPath, name)
    const previousParentPath = this.toProjectRelativePath(
      projectRoot,
      dirname(sourcePath.requestedPath)
    )
    const targetParentPath = this.toProjectRelativePath(projectRoot, parentPath.requestedPath)

    if (sourcePath.requestedPath !== targetPath) {
      const existing = await lstat(targetPath).catch(() => null)
      if (existing) {
        throw new AppError('VALIDATION', '目标已存在。')
      }

      await rename(sourcePath.requestedPath, targetPath)
    }

    const entry = await this.toDirectoryEntry(projectRoot, targetPath, false)
    return {
      projectRoot,
      parentPath: targetParentPath,
      previousPath: sourceRelativePath,
      previousParentPath,
      entry,
    }
  }

  async deleteEntry(request: WorkbenchDeleteEntryRequest): Promise<WorkbenchDeleteEntryResult> {
    const projectRoot = await this.resolveProjectRoot(request.projectRoot)
    const targetPath = await this.resolveInsideProject(projectRoot, request.path)
    const relativePath = this.toProjectRelativePath(projectRoot, targetPath.requestedPath)

    if (relativePath === '.') {
      throw new AppError('VALIDATION', '不能删除工程根目录。')
    }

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
      parentPath: this.toProjectRelativePath(projectRoot, dirname(targetPath.requestedPath)),
      deletedPath: relativePath,
    }
  }

  async searchEntries(
    request: WorkbenchSearchEntriesRequest
  ): Promise<WorkbenchSearchEntriesResult> {
    const projectRoot = await this.resolveProjectRoot(request.projectRoot)
    const searchRoot = await this.resolveInsideProject(projectRoot, request.path ?? '.')
    const searchRootStats = await stat(searchRoot.realPath)

    if (!searchRootStats.isDirectory()) {
      throw new AppError('VALIDATION', '工作台搜索目标必须是目录。')
    }

    const query = this.normalizeSearchQuery(request.query)
    if (!query) {
      return {
        projectRoot,
        query: '',
        entries: [],
        truncated: false,
      }
    }

    const candidates: WorkbenchSearchCandidate[] = []
    const state = {
      truncated: false,
      visitedRealPaths: new Set<string>(),
    }
    await this.collectSearchEntries({
      projectRoot,
      requestedPath: searchRoot.requestedPath,
      realPath: searchRoot.realPath,
      includeHidden: request.includeHidden === true,
      query,
      queryTokens: query.toLowerCase().split(/\s+/).filter(Boolean),
      limit: this.normalizeSearchLimit(request.limit),
      maxDepth: this.normalizeSearchDepth(request.maxDepth),
      depth: 0,
      candidates,
      state,
    })

    const limit = this.normalizeSearchLimit(request.limit)
    const entries = candidates
      .sort(
        (left, right) =>
          left.score - right.score ||
          left.entry.path.length - right.entry.path.length ||
          left.entry.path.localeCompare(right.entry.path, 'en')
      )
      .slice(0, limit)
      .map((candidate) => candidate.entry)

    return {
      projectRoot,
      query,
      entries,
      truncated: state.truncated || candidates.length > limit,
    }
  }

  async runCommand(
    request: WorkbenchRunCommandRequest,
    onOutput?: (event: WorkbenchRunCommandOutputEvent) => void
  ): Promise<WorkbenchRunCommandResult> {
    const projectRoot = await this.resolveProjectRoot(request.projectRoot)
    const cwdPath = await this.resolveInsideProject(projectRoot, request.cwd ?? '.')
    const cwdStats = await stat(cwdPath.realPath)
    if (!cwdStats.isDirectory()) {
      throw new AppError('VALIDATION', '工作台命令运行目录必须是目录。')
    }

    const command = this.commandHelper.validateCommand(request.command, false)
    const timeoutMs = this.commandHelper.normalizeTimeoutMs(request.timeoutMs)
    const shellEnv = { ...process.env }
    const shellSpec = this.commandHelper.getShellSpec(command)
    const stdoutBuffer = this.commandHelper.createOutputBuffer(
      request.maxOutputChars ?? DEFAULT_COMMAND_OUTPUT_CHARS
    )
    const stderrBuffer = this.commandHelper.createOutputBuffer(
      request.maxOutputChars ?? DEFAULT_COMMAND_OUTPUT_CHARS
    )
    const startedAt = Date.now()
    const detached = this.commandHelper.shouldDetachForegroundProcess()
    const runId = request.runId ?? `run-${startedAt}-${Math.random().toString(36).slice(2, 8)}`
    const emit = (event: Omit<WorkbenchRunCommandOutputEvent, 'runId'>): void => {
      onOutput?.({
        runId,
        ...event,
      })
    }

    return new Promise<WorkbenchRunCommandResult>((resolve, reject) => {
      let timedOut = false
      let settled = false

      const child = spawn(shellSpec.file, shellSpec.args, {
        cwd: cwdPath.realPath,
        detached,
        env: shellEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      })

      const timeoutHandle = setTimeout(() => {
        timedOut = true
        this.commandHelper.terminateForegroundProcess(child.pid, 'SIGTERM')

        setTimeout(() => {
          if (!settled) {
            this.commandHelper.terminateForegroundProcess(child.pid, 'SIGKILL')
          }
        }, this.commandHelper.getForceKillDelayMs())
      }, timeoutMs)

      child.stdout.on('data', (chunk: Buffer | string) => {
        const text = chunk.toString()
        this.commandHelper.appendOutput(stdoutBuffer, text)
        emit({ stream: 'stdout', chunk: text })
      })

      child.stderr.on('data', (chunk: Buffer | string) => {
        const text = chunk.toString()
        this.commandHelper.appendOutput(stderrBuffer, text)
        emit({ stream: 'stderr', chunk: text })
      })

      child.on('error', (error) => {
        if (settled) return
        settled = true
        clearTimeout(timeoutHandle)
        reject(new AppError('PLATFORM', `工作台命令启动失败：${error.message}`, error))
      })

      child.on('close', (exitCode, signal) => {
        if (settled) return
        settled = true
        clearTimeout(timeoutHandle)

        const finishedAt = Date.now()
        const truncated = stdoutBuffer.truncated || stderrBuffer.truncated
        emit({ stream: 'system', chunk: '', closed: true, exitCode, signal })
        resolve({
          projectRoot,
          command,
          cwd: cwdPath.realPath,
          exitCode,
          signal,
          stdout: stdoutBuffer.text,
          stderr: stderrBuffer.text,
          durationMs: finishedAt - startedAt,
          timedOut,
          truncated,
          success: !timedOut && exitCode === 0,
          startedAt,
          finishedAt,
        })
      })
    })
  }

  async startTerminalSession(
    request: WorkbenchTerminalStartRequest,
    onOutput: (event: WorkbenchTerminalOutputEvent) => void
  ): Promise<WorkbenchTerminalStartResult> {
    const projectRoot = await this.resolveProjectRoot(request.projectRoot)
    const cwdPath = await this.resolveInsideProject(projectRoot, request.cwd ?? '.')
    const cwdStats = await stat(cwdPath.realPath)
    if (!cwdStats.isDirectory()) {
      throw new AppError('VALIDATION', '工作台终端启动目录必须是目录。')
    }

    const shell = process.env.SHELL || (process.platform === 'win32' ? 'cmd.exe' : '/bin/zsh')
    const shellArgs = process.platform === 'win32' ? [] : ['-l']
    const sessionId = `terminal-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const child = spawn(shell, shellArgs, {
      cwd: cwdPath.realPath,
      detached: this.commandHelper.shouldDetachForegroundProcess(),
      env: {
        ...process.env,
        TERM: process.env.TERM || 'xterm-256color',
        VELAROS_WORKBENCH_TERMINAL: '1',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    })

    const emit = (event: Omit<WorkbenchTerminalOutputEvent, 'sessionId'>): void => {
      onOutput({
        sessionId,
        ...event,
      })
    }

    child.stdout.on('data', (chunk: Buffer | string) => {
      emit({ stream: 'stdout', chunk: chunk.toString() })
    })
    child.stderr.on('data', (chunk: Buffer | string) => {
      emit({ stream: 'stderr', chunk: chunk.toString() })
    })
    child.on('error', (error) => {
      emit({
        stream: 'system',
        chunk: `终端启动失败：${error.message}\n`,
        closed: true,
      })
      this.terminalSessions.delete(sessionId)
    })
    child.on('close', (exitCode, signal) => {
      emit({
        stream: 'system',
        chunk: `\n进程已结束（exit=${exitCode ?? '-'} signal=${signal ?? '-'}）\n`,
        closed: true,
        exitCode,
        signal,
      })
      this.terminalSessions.delete(sessionId)
    })

    this.terminalSessions.set(sessionId, {
      child,
      onOutput,
    })

    return {
      sessionId,
      projectRoot,
      cwd: cwdPath.realPath,
      shell,
      startedAt: Date.now(),
    }
  }

  writeTerminalInput(request: WorkbenchTerminalInputRequest): void {
    const session = this.terminalSessions.get(request.sessionId)
    if (!session || session.child.killed || !session.child.stdin.writable) {
      throw new AppError('VALIDATION', '终端会话已结束。')
    }

    session.child.stdin.write(request.input)
  }

  stopTerminalSession(request: WorkbenchTerminalStopRequest): void {
    const session = this.terminalSessions.get(request.sessionId)
    if (!session) {
      return
    }

    this.commandHelper.terminateForegroundProcess(session.child.pid, 'SIGTERM')
    setTimeout(() => {
      if (this.terminalSessions.has(request.sessionId)) {
        this.commandHelper.terminateForegroundProcess(session.child.pid, 'SIGKILL')
      }
    }, this.commandHelper.getForceKillDelayMs())
  }

  private async resolveProjectRoot(input: string): Promise<string> {
    if (!input.trim()) {
      throw new AppError('VALIDATION', '需要选择一个工程目录。')
    }

    const projectRoot = resolve(input)
    const projectStats = await stat(projectRoot)
    if (!projectStats.isDirectory()) {
      throw new AppError('VALIDATION', '需要选择一个工程目录。')
    }

    return realpath(projectRoot)
  }

  private async resolveInsideProject(
    projectRoot: string,
    inputPath: string
  ): Promise<ResolvedWorkbenchPath> {
    const requestedPath = inputPath.trim() || '.'
    const resolvedPath = resolve(projectRoot, requestedPath)
    this.assertAllowedProjectPath(projectRoot, resolvedPath, inputPath)

    const realPath = await realpath(resolvedPath)
    this.assertAllowedProjectPath(projectRoot, realPath, inputPath)

    return {
      requestedPath: resolvedPath,
      realPath,
    }
  }

  private assertAllowedProjectPath(
    projectRoot: string,
    absolutePath: string,
    inputPath: string
  ): void {
    const relativePath = getRelativePathInsideRoot(projectRoot, absolutePath)
    if (!relativePath) {
      throw new AppError('PERMISSION', `路径超出工程范围：${inputPath}`)
    }

    const segments = toPortableRelativePath(relativePath)
      .split('/')
      .filter((segment) => segment && segment !== '.')
    const blocked = segments.find(
      (segment) =>
        isInternalWorkspaceDirectoryName(segment) || isInternalWorkspaceEntryName(segment)
    )
    if (blocked) {
      throw new AppError('PERMISSION', `工作台不直接读取内部目录：${blocked}`)
    }
  }

  private isAllowedProjectPath(projectRoot: string, absolutePath: string): boolean {
    try {
      this.assertAllowedProjectPath(projectRoot, absolutePath, absolutePath)
      return true
    } catch {
      return false
    }
  }

  private toProjectRelativePath(projectRoot: string, absolutePath: string): string {
    const relativePath = getRelativePathInsideRoot(projectRoot, absolutePath)
    if (!relativePath || relativePath === '.') {
      return '.'
    }

    return toPortableRelativePath(relativePath)
  }

  private normalizeEntryName(name: string): string {
    const trimmedName = name.trim()
    if (!trimmedName) {
      throw new AppError('VALIDATION', '名称不能为空。')
    }

    if (trimmedName === '.' || trimmedName === '..') {
      throw new AppError('VALIDATION', '名称不能是 . 或 ..。')
    }

    if (
      trimmedName.includes('/') ||
      trimmedName.includes('\\') ||
      basename(trimmedName) !== trimmedName
    ) {
      throw new AppError('VALIDATION', '名称不能包含路径分隔符。')
    }

    if (trimmedName.startsWith('.')) {
      throw new AppError('VALIDATION', '当前工作台暂不直接管理隐藏项。')
    }

    if (
      shouldSkipWorkspaceToolDirectory(trimmedName) ||
      isInternalWorkspaceEntryName(trimmedName)
    ) {
      throw new AppError('VALIDATION', '当前名称属于内部或重型目录，不能在工作台中直接管理。')
    }

    return trimmedName
  }

  private resolveChildPath(projectRoot: string, parentPath: string, name: string): string {
    const targetPath = resolve(parentPath, name)
    this.assertAllowedProjectPath(projectRoot, targetPath, name)
    return targetPath
  }

  private async toDirectoryEntry(
    projectRoot: string,
    requestedPath: string,
    includeHidden: boolean
  ): Promise<WorkbenchDirectoryEntry> {
    const realPath = await realpath(requestedPath)
    this.assertAllowedProjectPath(projectRoot, requestedPath, requestedPath)
    this.assertAllowedProjectPath(projectRoot, realPath, requestedPath)

    const entryStats = await stat(realPath)
    const isDirectory = entryStats.isDirectory()

    return {
      name: basename(requestedPath),
      path: this.toProjectRelativePath(projectRoot, requestedPath),
      type: isDirectory ? 'directory' : 'file',
      size: entryStats.isFile() ? entryStats.size : null,
      modifiedAt: entryStats.mtimeMs,
      hasChildren: isDirectory ? await this.hasVisibleChildren(realPath, includeHidden) : false,
    }
  }

  private normalizeSearchQuery(query: string): string {
    return query.trim().replace(/\s+/g, ' ')
  }

  private normalizeSearchLimit(value: number | undefined): number {
    if (!value || !Number.isFinite(value)) {
      return DEFAULT_SEARCH_LIMIT
    }

    return Math.min(MAX_SEARCH_LIMIT, Math.max(1, Math.round(value)))
  }

  private normalizeSearchDepth(value: number | undefined): number {
    if (!value || !Number.isFinite(value)) {
      return DEFAULT_SEARCH_MAX_DEPTH
    }

    return Math.min(MAX_SEARCH_MAX_DEPTH, Math.max(0, Math.round(value)))
  }

  private async collectSearchEntries(options: {
    projectRoot: string
    requestedPath: string
    realPath: string
    includeHidden: boolean
    query: string
    queryTokens: string[]
    limit: number
    maxDepth: number
    depth: number
    candidates: WorkbenchSearchCandidate[]
    state: { truncated: boolean; visitedRealPaths: Set<string> }
  }): Promise<void> {
    if (options.candidates.length > options.limit * 4) {
      options.state.truncated = true
      return
    }

    if (options.state.visitedRealPaths.has(options.realPath)) {
      return
    }
    options.state.visitedRealPaths.add(options.realPath)

    const entries = await readdir(options.realPath, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (!this.shouldIncludeEntry(entry.name, entry.isDirectory(), options.includeHidden)) {
        continue
      }

      const requestedEntryPath = resolve(options.requestedPath, entry.name)
      const realEntryPath = await realpath(requestedEntryPath).catch(() => null)
      if (!realEntryPath) {
        continue
      }

      if (
        !this.isAllowedProjectPath(options.projectRoot, requestedEntryPath) ||
        !this.isAllowedProjectPath(options.projectRoot, realEntryPath)
      ) {
        continue
      }

      const entryStats = await stat(realEntryPath).catch(() => null)
      if (!entryStats) {
        continue
      }

      const isDirectory = entryStats.isDirectory()
      const directoryEntry = await this.toDirectoryEntry(
        options.projectRoot,
        requestedEntryPath,
        options.includeHidden
      )
      const score = this.scoreSearchEntry(directoryEntry, options.query, options.queryTokens)
      if (score !== null) {
        options.candidates.push({
          entry: directoryEntry,
          score,
        })

        if (options.candidates.length > options.limit * 4) {
          options.state.truncated = true
          return
        }
      }

      if (isDirectory && options.depth < options.maxDepth) {
        await this.collectSearchEntries({
          ...options,
          requestedPath: requestedEntryPath,
          realPath: realEntryPath,
          depth: options.depth + 1,
        })

        if (options.state.truncated) {
          return
        }
      }
    }
  }

  private normalizeIndexDepth(value: number | undefined): number {
    if (!value || !Number.isFinite(value)) {
      return DEFAULT_INDEX_MAX_DEPTH
    }

    return Math.min(MAX_INDEX_MAX_DEPTH, Math.max(0, Math.round(value)))
  }

  private normalizeIndexFileLimit(value: number | undefined): number {
    if (!value || !Number.isFinite(value)) {
      return DEFAULT_INDEX_MAX_FILES
    }

    return Math.min(MAX_INDEX_MAX_FILES, Math.max(1, Math.round(value)))
  }

  private normalizeIndexFileBytes(value: number | undefined): number {
    if (!value || !Number.isFinite(value)) {
      return DEFAULT_INDEX_MAX_FILE_BYTES
    }

    return Math.min(MAX_INDEX_MAX_FILE_BYTES, Math.max(1, Math.round(value)))
  }

  private normalizeIndexCharsPerFile(value: number | undefined): number {
    if (!value || !Number.isFinite(value)) {
      return DEFAULT_INDEX_MAX_CHARS_PER_FILE
    }

    return Math.min(MAX_INDEX_MAX_CHARS_PER_FILE, Math.max(1, Math.round(value)))
  }

  private async collectIndexFiles(options: {
    projectRoot: string
    requestedPath: string
    realPath: string
    includeHidden: boolean
    maxDepth: number
    maxFiles: number
    maxFileBytes: number
    maxCharsPerFile: number
    depth: number
    state: WorkbenchIndexCollectionState
  }): Promise<void> {
    if (options.state.files.length >= options.maxFiles) {
      options.state.truncated = true
      return
    }

    if (options.state.visitedRealPaths.has(options.realPath)) {
      return
    }
    options.state.visitedRealPaths.add(options.realPath)

    const entries = await readdir(options.realPath, { withFileTypes: true }).catch(() => [])
    const visibleEntries = entries
      .filter((entry) =>
        this.shouldIncludeEntry(entry.name, entry.isDirectory(), options.includeHidden)
      )
      .sort((left, right) => {
        if (left.isDirectory() !== right.isDirectory()) {
          return left.isDirectory() ? -1 : 1
        }

        return left.name.localeCompare(right.name, 'en')
      })

    for (const entry of visibleEntries) {
      if (options.state.files.length >= options.maxFiles) {
        options.state.truncated = true
        return
      }

      const requestedEntryPath = resolve(options.requestedPath, entry.name)
      const realEntryPath = await realpath(requestedEntryPath).catch(() => null)
      if (!realEntryPath) {
        continue
      }

      if (
        !this.isAllowedProjectPath(options.projectRoot, requestedEntryPath) ||
        !this.isAllowedProjectPath(options.projectRoot, realEntryPath)
      ) {
        continue
      }

      const entryStats = await stat(realEntryPath).catch(() => null)
      if (!entryStats) {
        continue
      }

      if (entryStats.isDirectory()) {
        if (options.depth < options.maxDepth) {
          await this.collectIndexFiles({
            ...options,
            requestedPath: requestedEntryPath,
            realPath: realEntryPath,
            depth: options.depth + 1,
          })
        } else {
          options.state.truncated = true
        }

        if (options.state.truncated && options.state.files.length >= options.maxFiles) {
          return
        }
        continue
      }

      if (!entryStats.isFile()) {
        continue
      }

      options.state.scannedFiles += 1
      if (entryStats.size > options.maxFileBytes) {
        options.state.skippedFiles += 1
        continue
      }

      const indexedFile = await this.readIndexedTextFile({
        projectRoot: options.projectRoot,
        requestedPath: requestedEntryPath,
        realPath: realEntryPath,
        size: entryStats.size,
        modifiedAt: entryStats.mtimeMs,
        maxCharsPerFile: options.maxCharsPerFile,
      })

      if (!indexedFile) {
        options.state.skippedFiles += 1
        continue
      }

      options.state.files.push(indexedFile)
    }
  }

  private async readIndexedTextFile(options: {
    projectRoot: string
    requestedPath: string
    realPath: string
    size: number
    modifiedAt: number
    maxCharsPerFile: number
  }): Promise<WorkbenchIndexedTextFile | null> {
    const buffer = await readFile(options.realPath).catch(() => null)
    if (!buffer || !this.isLikelyTextFile(buffer)) {
      return null
    }

    const fullContent = buffer.toString('utf8')
    const truncated = fullContent.length > options.maxCharsPerFile
    const content = truncated ? fullContent.slice(0, options.maxCharsPerFile) : fullContent

    return {
      path: this.toProjectRelativePath(options.projectRoot, options.requestedPath),
      content,
      size: options.size,
      modifiedAt: options.modifiedAt,
      totalLines: fullContent.split(/\r?\n/).length,
      truncated,
    }
  }

  private scoreSearchEntry(
    entry: WorkbenchDirectoryEntry,
    query: string,
    queryTokens: string[]
  ): number | null {
    const lowerQuery = query.toLowerCase()
    const lowerName = entry.name.toLowerCase()
    const lowerPath = entry.path.toLowerCase()
    const extensionIndex = lowerName.lastIndexOf('.')
    const lowerNameStem = extensionIndex > 0 ? lowerName.slice(0, extensionIndex) : lowerName

    if (!queryTokens.every((token) => lowerPath.includes(token) || lowerName.includes(token))) {
      return null
    }

    let score = entry.type === 'file' ? 0 : 1
    if (lowerName === lowerQuery || lowerNameStem === lowerQuery) {
      score += 0
    } else if (lowerName.startsWith(lowerQuery)) {
      score += 4
    } else if (lowerName.includes(lowerQuery)) {
      score += 8
    } else if (lowerPath.includes(lowerQuery)) {
      score += 14
    } else {
      score += 24
    }

    return score + entry.path.length / 1000
  }

  private shouldIncludeEntry(name: string, isDirectory: boolean, includeHidden: boolean): boolean {
    if (isInternalWorkspaceEntryName(name)) {
      return false
    }

    if (isDirectory && shouldSkipWorkspaceToolDirectory(name)) {
      return false
    }

    if (!includeHidden && name.startsWith('.')) {
      return false
    }

    return true
  }

  private shouldIncludeDirectoryListingEntry(
    name: string,
    isDirectory: boolean,
    includeHidden: boolean
  ): boolean {
    if (isInternalWorkspaceEntryName(name) || isInternalWorkspaceDirectoryName(name)) {
      return false
    }

    if (isDirectory && name === '.git') {
      return false
    }

    if (!includeHidden && name.startsWith('.')) {
      return false
    }

    return true
  }

  private async hasVisibleDirectoryListingChildren(
    path: string,
    includeHidden: boolean
  ): Promise<boolean> {
    const entries = await readdir(path, { withFileTypes: true }).catch(() => [])
    return entries.some((entry) =>
      this.shouldIncludeDirectoryListingEntry(entry.name, entry.isDirectory(), includeHidden)
    )
  }

  private async hasVisibleChildren(path: string, includeHidden: boolean): Promise<boolean> {
    const entries = await readdir(path, { withFileTypes: true }).catch(() => [])
    return entries.some((entry) =>
      this.shouldIncludeEntry(entry.name, entry.isDirectory(), includeHidden)
    )
  }

  private async getGitIgnoredPaths(projectRoot: string, paths: string[]): Promise<Set<string>> {
    const normalizedPaths = paths.filter((path) => path && path !== '.')
    if (!normalizedPaths.length) {
      return new Set()
    }

    return new Promise((resolve) => {
      const child = spawn('git', ['-C', projectRoot, 'check-ignore', '-z', '--stdin'], {
        stdio: ['pipe', 'pipe', 'ignore'],
      })
      const outputChunks: Buffer[] = []

      child.stdout.on('data', (chunk: Buffer) => outputChunks.push(chunk))
      child.on('error', () => resolve(new Set()))
      child.on('close', (code) => {
        if (code !== 0) {
          resolve(new Set())
          return
        }

        const ignoredPaths = Buffer.concat(outputChunks)
          .toString('utf8')
          .split('\0')
          .filter(Boolean)
          .map((path) => toPortableRelativePath(path))
        resolve(new Set(ignoredPaths))
      })

      child.stdin.end(`${normalizedPaths.join('\0')}\0`)
    })
  }

  private normalizeLimit(value: number | undefined): number {
    if (!value || !Number.isFinite(value)) {
      return DEFAULT_DIRECTORY_LIMIT
    }

    return Math.min(MAX_DIRECTORY_LIMIT, Math.max(1, Math.round(value)))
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
    if (!this.isLikelyTextFile(buffer)) {
      throw new AppError('VALIDATION', '当前文件不是可预览的文本文件。')
    }

    const maxChars = this.normalizeReadMaxChars(maxCharsInput)
    const fullContent = buffer.toString('utf8')
    const truncated = fullContent.length > maxChars
    const content = truncated ? fullContent.slice(0, maxChars) : fullContent

    return {
      projectRoot,
      path: this.toProjectRelativePath(projectRoot, filePath.requestedPath),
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

  private isLikelyTextFile(buffer: Buffer): boolean {
    if (buffer.length === 0) {
      return true
    }

    const sample = buffer.subarray(0, Math.min(buffer.length, 4096))
    if (sample.includes(0)) {
      return false
    }

    let suspicious = 0
    for (const byte of sample) {
      const isAllowedControl = byte === 9 || byte === 10 || byte === 13
      if (byte < 32 && !isAllowedControl) {
        suspicious += 1
      }
    }

    return suspicious / sample.length < 0.08
  }
}

export { WorkbenchService }
