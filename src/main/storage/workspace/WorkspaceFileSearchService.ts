import { readdir, readFile, stat } from 'fs/promises'
import { basename, extname, join } from 'path'
import type {
  WorkspaceFileEntry,
  WorkspaceFindFilesOptions,
  WorkspaceSearchMatch,
  WorkspaceSearchOptions,
} from '@shared/types'
import { AppError } from '@shared/error'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'
import type { WorkspacePathHelper } from './utils/WorkspacePathHelper'
import type { WorkspaceSearchHelper } from './utils/WorkspaceSearchHelper'

// 单文件正文搜索的大小上限，避免把大型产物或日志文件读入内存。
const MAX_SEARCH_FILE_BYTES = 1024 * 1024

/** 路径搜索候选项会保留匹配分数，最终按分数和路径长度排序。 */
interface PathSearchCandidate {
  entry: WorkspaceFileEntry
  score: number
}

/**
 * 工作区文件搜索服务。
 *
 * 同时负责“找路径”和“搜正文”两种能力：路径搜索做模糊/精确/glob 评分，
 * 正文搜索做文本/正则匹配并返回带上下文的摘录。
 */
class WorkspaceFileSearchService {
  constructor(
    private readonly workspacePathHelper: WorkspacePathHelper,
    private readonly workspaceSearchHelper: WorkspaceSearchHelper
  ) {}

  /**
   * 查找文件或目录路径。
   *
   * query、glob、extensions 至少需要一个；递归过程中只保留当前最优 limit 个候选，
   * 最终再按分数从高到低返回。
   */
  async findFiles(options: WorkspaceFindFilesOptions): Promise<WorkspaceFileEntry[]> {
    const limit = options.limit ?? 100
    const maxDepth = options.maxDepth ?? 6
    const query = options.query?.trim() ?? ''
    const globPattern = options.glob?.trim() || null
    const extensions = new Set(
      (options.extensions ?? []).map((extension) =>
        extension.startsWith('.') ? extension.toLowerCase() : `.${extension.toLowerCase()}`
      )
    )
    const entryTypes = new Set<WorkspaceFileEntry['type']>(
      options.entryTypes?.length ? options.entryTypes : ['file', 'directory']
    )
    const pathMatchMode = options.pathMatchMode ?? 'fuzzy'

    if (!query && !globPattern && extensions.size === 0) {
      throw new AppError('VALIDATION', '至少提供 query、glob 或 extensions 其中之一')
    }

    const rootPath = this.workspacePathHelper.resolveWithinRoot(options.path ?? '.')
    this.workspacePathHelper.assertPathIsModelVisible(rootPath)
    const candidates: PathSearchCandidate[] = []

    await this.collectMatchingPaths({
      currentPath: rootPath,
      rootPath,
      query,
      globPattern,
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

  /**
   * 在工作区文本文件中搜索内容。
   *
   * 支持普通字符串和正则；contextLines 控制返回摘录的上下文范围，
   * 并被限制在 0-5 行，避免单个匹配返回过大的片段。
   */
  async searchInFiles(options: WorkspaceSearchOptions): Promise<WorkspaceSearchMatch[]> {
    if (options.query.isBlank) {
      throw new AppError('VALIDATION', '搜索内容不能为空')
    }

    const limit = options.limit ?? 20
    const maxResultsPerFile = options.maxResultsPerFile ?? 3
    const caseSensitive = options.caseSensitive ?? false
    const regex = options.regex ?? false
    const globPattern = options.glob?.trim() || null
    const contextLines = Math.max(0, Math.min(options.contextLines ?? 0, 5))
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
      globPattern,
      contextLines,
      maxResultsPerFile,
      limit,
      matches,
      true
    )
    return matches
  }

  /**
   * 递归收集路径候选。
   *
   * 目录会先判断自身是否命中，再继续向下；文件则直接进入候选评分。
   */
  private async collectMatchingPaths(args: {
    currentPath: string
    rootPath: string
    query: string
    globPattern: string | null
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

  /**
   * 递归搜索正文。
   *
   * 这一步只负责遍历和过滤路径；真正读文件、判断文本、逐行匹配在 searchFile 中完成。
   */
  private async searchPath(
    currentPath: string,
    query: string,
    caseSensitive: boolean,
    regex: boolean,
    matcher: RegExp | null,
    fileExtensions: ReadonlySet<string>,
    globPattern: string | null,
    contextLines: number,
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
      if (globPattern && !this.matchesGlob(currentPath, globPattern)) {
        return
      }
      await this.searchFile(
        currentPath,
        query,
        caseSensitive,
        regex,
        matcher,
        contextLines,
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
          globPattern,
          contextLines,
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
      if (globPattern && !this.matchesGlob(entryPath, globPattern)) {
        continue
      }

      await this.searchFile(
        entryPath,
        query,
        caseSensitive,
        regex,
        matcher,
        contextLines,
        maxResultsPerFile,
        limit,
        results
      )
    }
  }

  /**
   * 搜索单个文本文件。
   *
   * 会跳过过大文件和二进制文件；每个文件最多返回 maxResultsPerFile 条，
   * 全局最多返回 limit 条。
   */
  private async searchFile(
    filePath: string,
    query: string,
    caseSensitive: boolean,
    regex: boolean,
    matcher: RegExp | null,
    contextLines: number,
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
        excerpt: this.buildSearchExcerpt(lines, lineIndex, contextLines),
      })
      fileResultCount += 1
    }
  }

  /** 构造搜索摘录；带上下文时用 “行号: 命中行 / 行号- 上下文行” 区分。 */
  private buildSearchExcerpt(lines: string[], lineIndex: number, contextLines: number): string {
    if (contextLines <= 0) {
      return this.workspaceSearchHelper.buildExcerpt((lines[lineIndex] ?? '').trim())
    }

    const startIndex = Math.max(0, lineIndex - contextLines)
    const endIndex = Math.min(lines.length - 1, lineIndex + contextLines)
    const block = lines
      .slice(startIndex, endIndex + 1)
      .map((line, offset) => {
        const currentLine = startIndex + offset
        const separator = currentLine === lineIndex ? ':' : '-'
        return `${currentLine + 1}${separator} ${line.trim()}`
      })
      .join('\n')

    return this.workspaceSearchHelper.buildExcerpt(block)
  }

  /** 使用简化 glob 匹配相对路径；不含斜杠的 pattern 也会匹配 basename。 */
  private matchesGlob(filePath: string, globPattern: string): boolean {
    const normalizedPath = platformCompatibility.toPortablePathText(
      this.workspacePathHelper.toRelativePath(filePath)
    )
    const normalizedPattern = platformCompatibility.toPortablePathText(globPattern)
    const matcher = this.compileSimpleGlob(normalizedPattern)
    if (matcher.test(normalizedPath)) {
      return true
    }

    return !normalizedPattern.includes('/') && matcher.test(basename(normalizedPath))
  }

  /**
   * 把简单 glob 编译成正则。
   *
   * 支持星号、问号、双星号和“双星号加斜杠”，足够覆盖工具层常见搜索场景。
   */
  private compileSimpleGlob(globPattern: string): RegExp {
    let pattern = '^'

    for (let index = 0; index < globPattern.length; index += 1) {
      const char = globPattern[index]
      const nextChar = globPattern[index + 1]

      if (char === '*') {
        if (nextChar === '*') {
          const afterDoubleStar = globPattern[index + 2]
          if (afterDoubleStar === '/') {
            pattern += '(?:.*/)?'
            index += 2
          } else {
            pattern += '.*'
            index += 1
          }
          continue
        }

        pattern += '[^/]*'
        continue
      }

      if (char === '?') {
        pattern += '[^/]'
        continue
      }

      pattern += this.escapeRegex(char)
    }

    return new RegExp(`${pattern}$`)
  }

  /** 把普通字符转义成正则字面量。 */
  private escapeRegex(value: string): string {
    return value.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')
  }

  /** 判断路径是否满足类型、扩展名、glob 和 query 条件，命中后插入候选堆。 */
  private pushPathCandidateIfMatch(
    entryPath: string,
    entryType: WorkspaceFileEntry['type'],
    args: {
      rootPath: string
      query: string
      globPattern: string | null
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
    if (args.globPattern && !this.matchesGlob(entryPath, args.globPattern)) {
      return
    }

    const score = args.query
      ? this.workspaceSearchHelper.scorePathMatch(
          relativePath,
          entryPath,
          args.query,
          args.pathMatchMode ?? 'fuzzy'
        )
      : args.globPattern || entryType === 'file'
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

  /** 维护一个最多 limit 项的候选列表，列表头部是当前最弱候选，超限时直接移除。 */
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

  /** 普通字符串匹配，大小写不敏感时先把行文本转成小写。 */
  private findLiteralMatchIndex(line: string, queryText: string, caseSensitive: boolean): number {
    const sourceLine = caseSensitive ? line : line.toLowerCase()
    return sourceLine.indexOf(queryText)
  }

  /** 正则匹配前重置 lastIndex，避免全局正则在多行之间残留状态。 */
  private findRegexMatchIndex(line: string, matcher: RegExp | null): number {
    if (!matcher) {
      return -1
    }

    matcher.lastIndex = 0
    const match = matcher.exec(line)
    return match?.index ?? -1
  }
}

export { WorkspaceFileSearchService }
