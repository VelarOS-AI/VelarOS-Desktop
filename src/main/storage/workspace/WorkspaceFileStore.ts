import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'fs/promises'
import { extname, join } from 'path'
import type {
  WorkspaceApplyEditsFileResult,
  WorkspaceApplyEditsOptions,
  WorkspaceApplyEditsResult,
  WorkspaceApplyPatchFileResult,
  WorkspaceApplyPatchOptions,
  WorkspaceApplyPatchResult,
  WorkspaceBatchEdit,
  WorkspaceDeleteFileResult,
  WorkspaceFindFilesOptions,
  WorkspaceFileEntry,
  WorkspaceMoveFileResult,
  WorkspaceReadFileResult,
  WorkspaceReplaceLinesOptions,
  WorkspaceReplaceLinesResult,
  WorkspaceReplaceTextOptions,
  WorkspaceReplaceTextResult,
  WorkspaceSearchMatch,
  WorkspaceSearchOptions,
  WorkspaceWriteFileOptions,
  WorkspaceWriteFileResult,
} from '@shared/types'
import { AppError } from '@shared/error'
import type { WorkspaceEditHelper, WorkspacePatchDocumentFile } from './utils/WorkspaceEditHelper'
import type { WorkspacePathHelper } from './utils/WorkspacePathHelper'
import type { WorkspaceSearchHelper } from './utils/WorkspaceSearchHelper'

const MAX_SEARCH_FILE_BYTES = 1024 * 1024

interface PathSearchCandidate {
  entry: WorkspaceFileEntry
  score: number
}

interface PendingBatchFileEdit {
  inputPath: string
  resolvedPath: string
  beforeContent: string
  nextContent: string
  edits: number
  replacements: number
}

class WorkspaceFileStore {
  constructor(
    private readonly workspacePathHelper: WorkspacePathHelper,
    private readonly workspaceSearchHelper: WorkspaceSearchHelper,
    private readonly workspaceEditHelper: WorkspaceEditHelper
  ) {}

  getRootPath(): string {
    return this.workspacePathHelper.getRootPath()
  }

  async listFiles(
    path: string,
    recursive: boolean,
    maxDepth: number,
    limit: number
  ): Promise<WorkspaceFileEntry[]> {
    const resolvedPath = this.workspacePathHelper.resolveWithinRoot(path)
    this.workspacePathHelper.assertPathIsModelVisible(resolvedPath)
    const rootStats = await stat(resolvedPath)

    if (rootStats.isFile()) {
      return [
        {
          path: this.workspacePathHelper.toAbsolutePath(resolvedPath),
          type: 'file',
        },
      ]
    }

    const entries: WorkspaceFileEntry[] = []
    await this.collectDirectoryEntries(resolvedPath, recursive, maxDepth, limit, 0, entries, true)
    return entries
  }

  async readFile(
    path: string,
    startLine?: number,
    endLine?: number,
    maxChars?: number
  ): Promise<WorkspaceReadFileResult> {
    const resolvedPath = this.workspacePathHelper.resolveWithinRoot(path)
    this.workspacePathHelper.assertPathIsModelVisible(resolvedPath)
    const contentBuffer = await readFile(resolvedPath)

    if (!this.workspaceSearchHelper.isLikelyTextFile(contentBuffer)) {
      throw new AppError('VALIDATION', `文件不是可读文本：${path}`)
    }

    const fullContent = contentBuffer.toString('utf-8')
    const lines = fullContent.split(/\r?\n/)
    const totalLines = lines.length
    const safeStartLine = startLine ? Math.max(1, startLine) : 1
    const safeEndLine = endLine ? Math.min(totalLines, endLine) : totalLines

    if (safeStartLine > safeEndLine) {
      throw new AppError('VALIDATION', '读取范围无效：startLine 不能大于 endLine')
    }

    const selectedContent = lines.slice(safeStartLine - 1, safeEndLine).join('\n')
    const totalChars = selectedContent.length
    const safeMaxChars = maxChars ? Math.max(1, maxChars) : totalChars
    const content =
      totalChars > safeMaxChars ? selectedContent.slice(0, safeMaxChars) : selectedContent

    return {
      path: this.workspacePathHelper.toAbsolutePath(resolvedPath),
      content,
      totalLines,
      startLine: safeStartLine,
      endLine: safeEndLine,
      totalChars,
      returnedChars: content.length,
      truncated: content.length < totalChars,
    }
  }

  async readFiles(
    paths: string[],
    startLine?: number,
    endLine?: number,
    maxChars?: number
  ): Promise<WorkspaceReadFileResult[]> {
    if (!paths.length) {
      throw new AppError('VALIDATION', '文件路径列表不能为空')
    }

    return Promise.all(paths.map((path) => this.readFile(path, startLine, endLine, maxChars)))
  }

  async findFiles(options: WorkspaceFindFilesOptions): Promise<WorkspaceFileEntry[]> {
    const limit = options.limit ?? 100
    const maxDepth = options.maxDepth ?? 6
    const query = options.query?.trim() ?? ''
    const extensions = new Set(
      (options.extensions ?? []).map((extension) =>
        extension.startsWith('.') ? extension.toLowerCase() : `.${extension.toLowerCase()}`
      )
    )
    const entryTypes = new Set<WorkspaceFileEntry['type']>(
      options.entryTypes?.length ? options.entryTypes : ['file', 'directory']
    )
    const pathMatchMode = options.pathMatchMode ?? 'fuzzy'

    if (!query && extensions.size === 0) {
      throw new AppError('VALIDATION', '至少提供 query 或 extensions 其中之一')
    }

    const rootPath = this.workspacePathHelper.resolveWithinRoot(options.path ?? '.')
    this.workspacePathHelper.assertPathIsModelVisible(rootPath)
    const candidates: PathSearchCandidate[] = []

    await this.collectMatchingPaths({
      currentPath: rootPath,
      rootPath,
      query,
      pathMatchMode,
      entryTypes,
      extensions,
      maxDepth,
      limit,
      depth: 0,
      candidates,
      isRoot: true,
    })

    return candidates
      .sort(
        (left, right) =>
          right.score - left.score ||
          left.entry.path.length - right.entry.path.length ||
          left.entry.path.localeCompare(right.entry.path, 'en')
      )
      .slice(0, limit)
      .map((candidate) => candidate.entry)
  }

  async searchInFiles(options: WorkspaceSearchOptions): Promise<WorkspaceSearchMatch[]> {
    if (options.query.isBlank) {
      throw new AppError('VALIDATION', '搜索内容不能为空')
    }

    const limit = options.limit ?? 20
    const maxResultsPerFile = options.maxResultsPerFile ?? 3
    const caseSensitive = options.caseSensitive ?? false
    const regex = options.regex ?? false
    const searchPath = this.workspacePathHelper.resolveWithinRoot(options.path ?? '.')
    this.workspacePathHelper.assertPathIsModelVisible(searchPath)
    const fileExtensions = new Set(
      (options.extensions ?? []).map((extension) =>
        extension.startsWith('.') ? extension.toLowerCase() : `.${extension.toLowerCase()}`
      )
    )
    const matches: WorkspaceSearchMatch[] = []
    const matcher = regex ? new RegExp(options.query, caseSensitive ? 'g' : 'gi') : null

    await this.searchPath(
      searchPath,
      options.query,
      caseSensitive,
      regex,
      matcher,
      fileExtensions,
      maxResultsPerFile,
      limit,
      matches,
      true
    )
    return matches
  }

  async writeFile(
    path: string,
    content: string,
    options: WorkspaceWriteFileOptions = { overwrite: true }
  ): Promise<WorkspaceWriteFileResult> {
    const resolvedPath = this.workspacePathHelper.resolveWithinRoot(path)
    this.workspacePathHelper.assertPathIsModelVisible(resolvedPath)
    const created = !(await this.exists(resolvedPath))
    if (!created && options.overwrite !== true) {
      throw new AppError('VALIDATION', `文件已存在，覆盖写入需要显式设置 overwrite=true：${path}`)
    }

    await mkdir(this.workspacePathHelper.getParentDir(resolvedPath), { recursive: true })
    await writeFile(resolvedPath, content, 'utf-8')

    return {
      path: this.workspacePathHelper.toAbsolutePath(resolvedPath),
      bytes: Buffer.byteLength(content, 'utf-8'),
      created,
      changed: true,
    }
  }

  async deleteFile(path: string): Promise<WorkspaceDeleteFileResult> {
    const resolvedPath = this.workspacePathHelper.resolveWithinRoot(path)
    this.workspacePathHelper.assertPathIsModelVisible(resolvedPath)
    const fileStats = await stat(resolvedPath)

    if (!fileStats.isFile()) {
      throw new AppError('VALIDATION', `仅支持删除文件：${path}`)
    }

    await rm(resolvedPath)

    return {
      path: this.workspacePathHelper.toAbsolutePath(resolvedPath),
      deleted: true,
    }
  }

  async moveFile(
    fromPath: string,
    toPath: string,
    overwrite: boolean = false
  ): Promise<WorkspaceMoveFileResult> {
    const resolvedFromPath = this.workspacePathHelper.resolveWithinRoot(fromPath)
    const resolvedToPath = this.workspacePathHelper.resolveWithinRoot(toPath)
    this.workspacePathHelper.assertPathIsModelVisible(resolvedFromPath)
    this.workspacePathHelper.assertPathIsModelVisible(resolvedToPath)
    const sourceStats = await stat(resolvedFromPath)

    if (!sourceStats.isFile()) {
      throw new AppError('VALIDATION', `仅支持移动文件：${fromPath}`)
    }

    const destinationExists = await this.exists(resolvedToPath)
    if (destinationExists && !overwrite) {
      throw new AppError('VALIDATION', `目标文件已存在：${toPath}`)
    }

    await mkdir(this.workspacePathHelper.getParentDir(resolvedToPath), { recursive: true })
    if (destinationExists) {
      await rm(resolvedToPath)
    }
    await rename(resolvedFromPath, resolvedToPath)

    return {
      fromPath: this.workspacePathHelper.toAbsolutePath(resolvedFromPath),
      toPath: this.workspacePathHelper.toAbsolutePath(resolvedToPath),
      overwritten: destinationExists,
    }
  }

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

  async replaceText(options: WorkspaceReplaceTextOptions): Promise<WorkspaceReplaceTextResult> {
    const file = await this.readFile(options.path)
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
      : await this.writeFile(options.path, replacement.content, { overwrite: true })

    return {
      ...writeResult,
      replacements: replacement.replacements,
      dryRun,
      changed: replacement.changed,
    }
  }

  async replaceLines(options: WorkspaceReplaceLinesOptions): Promise<WorkspaceReplaceLinesResult> {
    const file = await this.readFile(options.path)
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
      : await this.writeFile(options.path, nextContent, { overwrite: true })

    return {
      ...writeResult,
      startLine: options.startLine,
      endLine: options.endLine,
      dryRun,
      changed: true,
    }
  }

  async applyEdits(options: WorkspaceApplyEditsOptions): Promise<WorkspaceApplyEditsResult> {
    if (!options.edits.length) {
      throw new AppError('VALIDATION', '批量编辑列表不能为空')
    }

    const dryRun = options.dryRun === true
    const pendingFiles = new Map<string, PendingBatchFileEdit>()

    for (const edit of options.edits) {
      await this.applyPendingBatchEdit(pendingFiles, edit)
    }

    const files: WorkspaceApplyEditsFileResult[] = []
    for (const pendingFile of pendingFiles.values()) {
      const bytes = Buffer.byteLength(pendingFile.nextContent, 'utf-8')
      if (!dryRun) {
        await this.writeFile(pendingFile.inputPath, pendingFile.nextContent, { overwrite: true })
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

  private async applyPatchDocumentFile(
    filePatch: WorkspacePatchDocumentFile,
    dryRun: boolean
  ): Promise<{
    writeResult: WorkspaceWriteFileResult
    fileResult: WorkspaceApplyPatchFileResult
  }> {
    switch (filePatch.kind) {
      case 'add': {
        if (await this.pathExists(filePatch.path)) {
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
          : await this.writeFile(filePatch.path, content, {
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
        const deleted = dryRun
          ? await this.previewDeleteFile(filePatch.path)
          : await this.deleteFile(filePatch.path)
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
        if (
          filePatch.moveTo &&
          filePatch.moveTo !== filePatch.path &&
          (await this.pathExists(filePatch.moveTo))
        ) {
          throw new AppError('VALIDATION', `移动目标文件已存在：${filePatch.moveTo}`)
        }

        const file = await this.readFile(filePatch.path)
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
          : await this.writeFile(targetPath, patchResult.content, {
              overwrite: targetPath === filePatch.path,
            })
        if (!dryRun && filePatch.moveTo && filePatch.moveTo !== filePatch.path) {
          await this.deleteFile(filePatch.path)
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

  private async applyPendingBatchEdit(
    pendingFiles: Map<string, PendingBatchFileEdit>,
    edit: WorkspaceBatchEdit
  ): Promise<void> {
    const pendingFile = await this.getPendingBatchFile(pendingFiles, edit.path)

    if (edit.kind === 'replace_text') {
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

    const file = await this.readFile(path)
    const pendingFile: PendingBatchFileEdit = {
      inputPath: path,
      resolvedPath,
      beforeContent: file.content,
      nextContent: file.content,
      edits: 0,
      replacements: 0,
    }
    pendingFiles.set(resolvedPath, pendingFile)
    return pendingFile
  }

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
    const replacementLines = normalizedReplacement.length === 0
      ? []
      : normalizedReplacement.endsWith('\n')
        ? normalizedReplacement.slice(0, -1).split('\n')
        : normalizedReplacement.split('\n')

    return [
      ...lines.slice(0, startLine - 1),
      ...replacementLines,
      ...lines.slice(endLine),
    ].join('\n')
  }

  private async pathExists(path: string): Promise<boolean> {
    const resolvedPath = this.workspacePathHelper.resolveWithinRoot(path)
    this.workspacePathHelper.assertPathIsModelVisible(resolvedPath)

    try {
      await stat(resolvedPath)
      return true
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        (error as { code?: string }).code === 'ENOENT'
      ) {
        return false
      }

      throw error
    }
  }

  private async collectDirectoryEntries(
    directoryPath: string,
    recursive: boolean,
    maxDepth: number,
    limit: number,
    depth: number,
    results: WorkspaceFileEntry[],
    isRoot: boolean
  ): Promise<void> {
    if (results.length >= limit) return
    if (!isRoot && depth > maxDepth) return

    const directoryEntries = await readdir(directoryPath, { withFileTypes: true })
    const sortedEntries = [...directoryEntries].sort((left, right) =>
      left.name.localeCompare(right.name, 'en')
    )

    for (const entry of sortedEntries) {
      if (results.length >= limit) return
      if (entry.isDirectory() && this.workspacePathHelper.shouldSkipDirectory(entry.name)) continue
      if (entry.isFile() && this.workspacePathHelper.shouldSkipFile(entry.name)) continue

      const entryPath = this.workspacePathHelper.resolveWithinRoot(join(directoryPath, entry.name))
      results.push({
        path: this.workspacePathHelper.toAbsolutePath(entryPath),
        type: entry.isDirectory() ? 'directory' : 'file',
      })

      if (entry.isDirectory() && recursive) {
        await this.collectDirectoryEntries(
          entryPath,
          recursive,
          maxDepth,
          limit,
          depth + 1,
          results,
          false
        )
      }
    }
  }

  private async collectMatchingPaths(args: {
    currentPath: string
    rootPath: string
    query: string
    pathMatchMode: WorkspaceFindFilesOptions['pathMatchMode']
    entryTypes: ReadonlySet<WorkspaceFileEntry['type']>
    extensions: ReadonlySet<string>
    maxDepth: number
    limit: number
    depth: number
    candidates: PathSearchCandidate[]
    isRoot: boolean
  }): Promise<void> {
    if (!args.isRoot && args.depth > args.maxDepth) return

    const currentStats = await stat(args.currentPath)
    if (currentStats.isFile()) {
      this.pushPathCandidateIfMatch(args.currentPath, 'file', args)
      return
    }

    if (!args.isRoot) {
      this.pushPathCandidateIfMatch(args.currentPath, 'directory', args)
    }

    const directoryEntries = await readdir(args.currentPath, { withFileTypes: true })
    const sortedEntries = [...directoryEntries].sort((left, right) =>
      left.name.localeCompare(right.name, 'en')
    )

    for (const entry of sortedEntries) {
      if (entry.isDirectory() && this.workspacePathHelper.shouldSkipDirectory(entry.name)) continue
      if (entry.isFile() && this.workspacePathHelper.shouldSkipFile(entry.name)) continue

      const entryPath = this.workspacePathHelper.resolveWithinRoot(
        join(args.currentPath, entry.name)
      )
      if (entry.isDirectory()) {
        await this.collectMatchingPaths({
          ...args,
          currentPath: entryPath,
          depth: args.depth + 1,
          isRoot: false,
        })
        continue
      }

      if (!entry.isFile()) {
        continue
      }

      this.pushPathCandidateIfMatch(entryPath, 'file', args)
    }
  }

  private async searchPath(
    currentPath: string,
    query: string,
    caseSensitive: boolean,
    regex: boolean,
    matcher: RegExp | null,
    fileExtensions: ReadonlySet<string>,
    maxResultsPerFile: number,
    limit: number,
    results: WorkspaceSearchMatch[],
    isRoot: boolean
  ): Promise<void> {
    if (results.length >= limit) return

    const currentStats = await stat(currentPath)
    if (currentStats.isFile()) {
      if (fileExtensions.size > 0 && !fileExtensions.has(extname(currentPath).toLowerCase())) {
        return
      }
      await this.searchFile(
        currentPath,
        query,
        caseSensitive,
        regex,
        matcher,
        maxResultsPerFile,
        limit,
        results
      )
      return
    }

    const directoryEntries = await readdir(currentPath, { withFileTypes: true })
    const sortedEntries = [...directoryEntries].sort((left, right) =>
      left.name.localeCompare(right.name, 'en')
    )

    for (const entry of sortedEntries) {
      if (results.length >= limit) return
      if (
        !isRoot &&
        entry.isDirectory() &&
        this.workspacePathHelper.shouldSkipDirectory(entry.name)
      )
        continue
      if (isRoot && entry.isDirectory() && this.workspacePathHelper.shouldSkipDirectory(entry.name))
        continue
      if (entry.isFile() && this.workspacePathHelper.shouldSkipFile(entry.name)) continue

      const entryPath = this.workspacePathHelper.resolveWithinRoot(join(currentPath, entry.name))
      if (entry.isDirectory()) {
        await this.searchPath(
          entryPath,
          query,
          caseSensitive,
          regex,
          matcher,
          fileExtensions,
          maxResultsPerFile,
          limit,
          results,
          false
        )
        continue
      }

      if (fileExtensions.size > 0 && !fileExtensions.has(extname(entryPath).toLowerCase())) {
        continue
      }

      await this.searchFile(
        entryPath,
        query,
        caseSensitive,
        regex,
        matcher,
        maxResultsPerFile,
        limit,
        results
      )
    }
  }

  private async searchFile(
    filePath: string,
    query: string,
    caseSensitive: boolean,
    regex: boolean,
    matcher: RegExp | null,
    maxResultsPerFile: number,
    limit: number,
    results: WorkspaceSearchMatch[]
  ): Promise<void> {
    const fileStats = await stat(filePath)
    if (fileStats.size > MAX_SEARCH_FILE_BYTES) return

    const contentBuffer = await readFile(filePath)
    if (!this.workspaceSearchHelper.isLikelyTextFile(contentBuffer)) return

    const queryText = caseSensitive ? query : query.toLowerCase()
    const lines = contentBuffer.toString('utf-8').split(/\r?\n/)
    let fileResultCount = 0

    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      if (results.length >= limit || fileResultCount >= maxResultsPerFile) return

      const line = lines[lineIndex]
      const matchIndex = regex
        ? this.findRegexMatchIndex(line, matcher)
        : this.findLiteralMatchIndex(line, queryText, caseSensitive)
      if (matchIndex < 0) continue

      results.push({
        path: this.workspacePathHelper.toAbsolutePath(filePath),
        line: lineIndex + 1,
        column: matchIndex + 1,
        excerpt: this.workspaceSearchHelper.buildExcerpt(line.trim()),
      })
      fileResultCount += 1
    }
  }

  private async exists(path: string): Promise<boolean> {
    try {
      await stat(path)
      return true
    } catch {
      return false
    }
  }

  private pushPathCandidateIfMatch(
    entryPath: string,
    entryType: WorkspaceFileEntry['type'],
    args: {
      rootPath: string
      query: string
      pathMatchMode: WorkspaceFindFilesOptions['pathMatchMode']
      entryTypes: ReadonlySet<WorkspaceFileEntry['type']>
      extensions: ReadonlySet<string>
      candidates: PathSearchCandidate[]
      limit: number
    }
  ): void {
    if (!args.entryTypes.has(entryType)) {
      return
    }

    if (
      entryType === 'file' &&
      args.extensions.size > 0 &&
      !args.extensions.has(extname(entryPath).toLowerCase())
    ) {
      return
    }

    const relativePath = this.workspacePathHelper.toRelativePath(entryPath)
    const score = args.query
      ? this.workspaceSearchHelper.scorePathMatch(
          relativePath,
          entryPath,
          args.query,
          args.pathMatchMode ?? 'fuzzy'
        )
      : entryType === 'file'
        ? 1
        : null

    if (score === null) {
      return
    }

    this.insertPathCandidate(
      args.candidates,
      {
        entry: {
          path: this.workspacePathHelper.toAbsolutePath(entryPath),
          type: entryType,
        },
        score,
      },
      args.limit
    )
  }

  private insertPathCandidate(
    candidates: PathSearchCandidate[],
    candidate: PathSearchCandidate,
    limit: number
  ): void {
    candidates.push(candidate)
    candidates.sort(
      (left, right) =>
        left.score - right.score ||
        right.entry.path.length - left.entry.path.length ||
        right.entry.path.localeCompare(left.entry.path, 'en')
    )

    if (candidates.length > limit) {
      candidates.shift()
    }
  }

  private findLiteralMatchIndex(line: string, queryText: string, caseSensitive: boolean): number {
    const sourceLine = caseSensitive ? line : line.toLowerCase()
    return sourceLine.indexOf(queryText)
  }

  private findRegexMatchIndex(line: string, matcher: RegExp | null): number {
    if (!matcher) {
      return -1
    }

    matcher.lastIndex = 0
    const match = matcher.exec(line)
    return match?.index ?? -1
  }
}
export { WorkspaceFileStore }
