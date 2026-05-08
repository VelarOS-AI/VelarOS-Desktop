import { readdir, readFile, stat } from 'fs/promises'
import { extname, join, relative, resolve } from 'path'
import { shouldSkipSystemSearchEntry } from '@shared/constants/workspaceVisibility'
import type {
  SystemGlobalSearchOptions,
  SystemGlobalSearchPathMatchMode,
  SystemGlobalSearchResult,
  WorkspaceFileEntry,
  WorkspaceSearchMatch,
} from '@shared/types'
import { AppError } from '@shared/error'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'
import type { WorkspaceSearchHelper } from '../workspace/utils/WorkspaceSearchHelper'

const MAX_SEARCH_FILE_BYTES = 1024 * 1024
const DEFAULT_LIMIT = 60
const DEFAULT_PATH_MAX_DEPTH = 6
const DEFAULT_CONTENT_MAX_DEPTH = 5
const DEFAULT_MAX_RESULTS_PER_FILE = 3
const DEFAULT_PATH_MATCH_MODE: SystemGlobalSearchPathMatchMode = 'fuzzy'
const DEFAULT_PATH_ENTRY_TYPES: WorkspaceFileEntry['type'][] = ['file', 'directory']

/** 路径搜索候选，保留评分用于最终排序。 */
interface PathSearchCandidate {
  entry: WorkspaceFileEntry
  score: number
}

/**
 * 系统全局搜索存储。
 *
 * 与 WorkspaceFileSearchService 不同，这里可以在 session 允许的任意根目录搜索；
 * 支持路径搜索和正文搜索，并提供 includeHidden/unrestricted 控制隐藏目录和内部目录。
 */
class SystemSearchStore {
  constructor(private readonly workspaceSearchHelper: WorkspaceSearchHelper) {}

  /** 全局搜索入口，按 mode 分发到路径搜索或内容搜索。 */
  async search(
    options: SystemGlobalSearchOptions & { rootPath: string }
  ): Promise<SystemGlobalSearchResult> {
    const normalizedQuery = options.query.trim()
    if (normalizedQuery.length === 0) {
      throw new AppError('VALIDATION', '全局搜索内容不能为空')
    }

    const mode = options.mode ?? 'paths'
    const rootPath = resolve(options.rootPath)
    const rootStats = await stat(rootPath).catch(() => null)

    if (!rootStats) {
      throw new AppError('VALIDATION', `搜索根目录不存在：${rootPath}`)
    }

    if (mode === 'content') {
      return this.searchContent(rootPath, normalizedQuery, options)
    }

    return this.searchPaths(rootPath, normalizedQuery, options)
  }

  /** 搜索路径名称，使用 WorkspaceSearchHelper 的路径评分逻辑。 */
  private async searchPaths(
    rootPath: string,
    query: string,
    options: SystemGlobalSearchOptions
  ): Promise<SystemGlobalSearchResult> {
    const limit = this.normalizeLimit(options.limit)
    const maxDepth = this.normalizeMaxDepth(options.maxDepth, DEFAULT_PATH_MAX_DEPTH)
    const includeHidden = options.includeHidden ?? false
    const unrestricted = options.unrestricted ?? false
    const extensions = this.createExtensionSet(options.extensions)
    const entryTypes = this.normalizeEntryTypes(options.entryTypes)
    const pathMatchMode = options.pathMatchMode ?? DEFAULT_PATH_MATCH_MODE
    const candidates: PathSearchCandidate[] = []
    let matchCount = 0

    await this.collectMatchingPaths({
      currentPath: rootPath,
      rootPath,
      query,
      pathMatchMode,
      entryTypes,
      extensions,
      includeHidden,
      unrestricted,
      maxDepth,
      depth: 0,
      candidates,
      limit,
      onMatch: () => {
        matchCount += 1
      },
    })

    const entries = candidates
      .sort(
        (left, right) =>
          right.score - left.score ||
          left.entry.path.length - right.entry.path.length ||
          left.entry.path.localeCompare(right.entry.path, 'en')
      )
      .slice(0, limit)
      .map((candidate) => candidate.entry)

    return {
      mode: 'paths',
      rootPath,
      count: entries.length,
      truncated: matchCount > entries.length,
      entries,
    }
  }

  /** 搜索文件内容，支持普通字符串和正则。 */
  private async searchContent(
    rootPath: string,
    query: string,
    options: SystemGlobalSearchOptions
  ): Promise<SystemGlobalSearchResult> {
    const limit = this.normalizeLimit(options.limit)
    const maxDepth = this.normalizeMaxDepth(options.maxDepth, DEFAULT_CONTENT_MAX_DEPTH)
    const includeHidden = options.includeHidden ?? false
    const unrestricted = options.unrestricted ?? false
    const extensions = this.createExtensionSet(options.extensions)
    const maxResultsPerFile = Math.max(
      1,
      Math.min(options.maxResultsPerFile ?? DEFAULT_MAX_RESULTS_PER_FILE, 20)
    )
    const caseSensitive = options.caseSensitive ?? false
    const regex = options.regex ?? false
    const matcher = regex ? new RegExp(query, caseSensitive ? 'g' : 'gi') : null
    const matches: WorkspaceSearchMatch[] = []

    const truncated = await this.collectContentMatches({
      currentPath: rootPath,
      rootPath,
      queryText: caseSensitive ? query : query.toLowerCase(),
      caseSensitive,
      regex,
      matcher,
      extensions,
      includeHidden,
      unrestricted,
      maxDepth,
      limit,
      maxResultsPerFile,
      depth: 0,
      results: matches,
    })

    return {
      mode: 'content',
      rootPath,
      count: matches.length,
      truncated,
      matches,
    }
  }

  /**
   * 递归收集路径匹配。
   *
   * 跳过隐藏/内部目录和符号链接，避免全局搜索钻进无关或循环路径。
   */
  private async collectMatchingPaths(args: {
    currentPath: string
    rootPath: string
    query: string
    pathMatchMode: SystemGlobalSearchPathMatchMode
    entryTypes: ReadonlySet<WorkspaceFileEntry['type']>
    extensions: ReadonlySet<string>
    includeHidden: boolean
    unrestricted: boolean
    maxDepth: number
    depth: number
    candidates: PathSearchCandidate[]
    limit: number
    onMatch: () => void
  }): Promise<void> {
    if (args.depth > args.maxDepth) {
      return
    }

    const currentStats = await stat(args.currentPath).catch(() => null)
    if (!currentStats) {
      return
    }

    if (currentStats.isFile()) {
      this.pushPathCandidateIfMatch(args.currentPath, 'file', args)
      return
    }

    if (args.currentPath !== args.rootPath) {
      this.pushPathCandidateIfMatch(args.currentPath, 'directory', args)
    }

    const directoryEntries = await readdir(args.currentPath, { withFileTypes: true }).catch(
      () => null
    )
    if (!directoryEntries) {
      return
    }

    const sortedEntries = [...directoryEntries].sort((left, right) =>
      left.name.localeCompare(right.name, 'en')
    )

    for (const entry of sortedEntries) {
      if (
        this.shouldSkipEntry(entry.name, entry.isDirectory(), args.includeHidden, args.unrestricted)
      ) {
        continue
      }

      if (entry.isSymbolicLink()) {
        continue
      }

      const entryPath = join(args.currentPath, entry.name)
      if (entry.isDirectory()) {
        await this.collectMatchingPaths({
          ...args,
          currentPath: entryPath,
          depth: args.depth + 1,
        })
        continue
      }

      if (!entry.isFile()) {
        continue
      }

      this.pushPathCandidateIfMatch(entryPath, 'file', args)
    }
  }

  /** 判断一个路径是否匹配，并插入最多 limit 个候选。 */
  private pushPathCandidateIfMatch(
    entryPath: string,
    entryType: WorkspaceFileEntry['type'],
    args: {
      rootPath: string
      query: string
      pathMatchMode: SystemGlobalSearchPathMatchMode
      entryTypes: ReadonlySet<WorkspaceFileEntry['type']>
      extensions: ReadonlySet<string>
      candidates: PathSearchCandidate[]
      limit: number
      onMatch: () => void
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

    const relativePath = platformCompatibility.toPortablePathText(
      relative(args.rootPath, entryPath)
    )
    const score = this.workspaceSearchHelper.scorePathMatch(
      relativePath,
      entryPath,
      args.query,
      args.pathMatchMode
    )
    if (score === null) {
      return
    }

    args.onMatch()
    this.insertCandidate(
      args.candidates,
      {
        entry: {
          path: resolve(entryPath),
          type: entryType,
        },
        score,
      },
      args.limit
    )
  }

  /**
   * 递归搜索正文。
   *
   * 返回 true 表示已经达到全局 limit，可以停止上层遍历。
   */
  private async collectContentMatches(args: {
    currentPath: string
    rootPath: string
    queryText: string
    caseSensitive: boolean
    regex: boolean
    matcher: RegExp | null
    extensions: ReadonlySet<string>
    includeHidden: boolean
    unrestricted: boolean
    maxDepth: number
    limit: number
    maxResultsPerFile: number
    depth: number
    results: WorkspaceSearchMatch[]
  }): Promise<boolean> {
    if (args.results.length >= args.limit) {
      return true
    }

    if (args.depth > args.maxDepth) {
      return false
    }

    const currentStats = await stat(args.currentPath).catch(() => null)
    if (!currentStats) {
      return false
    }

    if (currentStats.isFile()) {
      if (
        args.extensions.size > 0 &&
        !args.extensions.has(extname(args.currentPath).toLowerCase())
      ) {
        return false
      }
      await this.searchFile(args)
      return args.results.length >= args.limit
    }

    const directoryEntries = await readdir(args.currentPath, { withFileTypes: true }).catch(
      () => null
    )
    if (!directoryEntries) {
      return false
    }

    const sortedEntries = [...directoryEntries].sort((left, right) =>
      left.name.localeCompare(right.name, 'en')
    )
    for (const entry of sortedEntries) {
      if (args.results.length >= args.limit) {
        return true
      }

      if (
        this.shouldSkipEntry(entry.name, entry.isDirectory(), args.includeHidden, args.unrestricted)
      ) {
        continue
      }

      if (entry.isSymbolicLink()) {
        continue
      }

      const entryPath = join(args.currentPath, entry.name)
      if (entry.isDirectory()) {
        const truncated = await this.collectContentMatches({
          ...args,
          currentPath: entryPath,
          depth: args.depth + 1,
        })
        if (truncated) {
          return true
        }
        continue
      }

      if (!entry.isFile()) {
        continue
      }

      if (args.extensions.size > 0 && !args.extensions.has(extname(entryPath).toLowerCase())) {
        continue
      }

      await this.searchFile({
        ...args,
        currentPath: entryPath,
      })
    }

    return args.results.length >= args.limit
  }

  /**
   * 搜索单个文件。
   *
   * 会跳过过大文件和疑似二进制文件；每个文件最多返回 maxResultsPerFile 条。
   */
  private async searchFile(args: {
    currentPath: string
    queryText: string
    caseSensitive: boolean
    regex: boolean
    matcher: RegExp | null
    maxResultsPerFile: number
    limit: number
    results: WorkspaceSearchMatch[]
  }): Promise<void> {
    const fileStats = await stat(args.currentPath).catch(() => null)
    if (!fileStats || fileStats.size > MAX_SEARCH_FILE_BYTES) {
      return
    }

    const contentBuffer = await readFile(args.currentPath).catch(() => null)
    if (!contentBuffer || !this.workspaceSearchHelper.isLikelyTextFile(contentBuffer)) {
      return
    }

    const lines = contentBuffer.toString('utf-8').split(/\r?\n/)
    let fileResultCount = 0

    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      if (args.results.length >= args.limit || fileResultCount >= args.maxResultsPerFile) {
        return
      }

      const line = lines[lineIndex]
      const matchIndex = args.regex
        ? this.findRegexMatchIndex(line, args.matcher)
        : this.findLiteralMatchIndex(line, args.queryText, args.caseSensitive)
      if (matchIndex < 0) {
        continue
      }

      args.results.push({
        path: resolve(args.currentPath),
        line: lineIndex + 1,
        column: matchIndex + 1,
        excerpt: this.workspaceSearchHelper.buildExcerpt(line.trim()),
      })
      fileResultCount += 1
    }
  }

  /** 维护一个最多 limit 项的候选列表，超限时移除当前最低分候选。 */
  private insertCandidate(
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

  /** 归一化路径搜索的条目类型。 */
  private normalizeEntryTypes(
    entryTypes?: WorkspaceFileEntry['type'][]
  ): ReadonlySet<WorkspaceFileEntry['type']> {
    const values = entryTypes?.length ? entryTypes : DEFAULT_PATH_ENTRY_TYPES
    return new Set(values)
  }

  /** 限制搜索结果数量。 */
  private normalizeLimit(limit?: number): number {
    return Math.max(1, Math.min(limit ?? DEFAULT_LIMIT, 200))
  }

  /** 限制搜索深度。 */
  private normalizeMaxDepth(maxDepth: number | undefined, fallback: number): number {
    return Math.max(0, Math.min(maxDepth ?? fallback, 16))
  }

  /** 归一化扩展名集合。 */
  private createExtensionSet(extensions?: string[]): ReadonlySet<string> {
    return new Set(
      (extensions ?? []).map((extension) =>
        extension.startsWith('.') ? extension.toLowerCase() : `.${extension.toLowerCase()}`
      )
    )
  }

  /** 判断某个目录项是否应跳过。 */
  private shouldSkipEntry(
    name: string,
    isDirectory: boolean,
    includeHidden: boolean,
    unrestricted: boolean
  ): boolean {
    return shouldSkipSystemSearchEntry(name, isDirectory, includeHidden, unrestricted)
  }

  /** 普通字符串匹配。 */
  private findLiteralMatchIndex(line: string, queryText: string, caseSensitive: boolean): number {
    const sourceLine = caseSensitive ? line : line.toLowerCase()
    return sourceLine.indexOf(queryText)
  }

  /** 正则匹配前重置 lastIndex，避免全局正则跨行残留状态。 */
  private findRegexMatchIndex(line: string, matcher: RegExp | null): number {
    if (!matcher) {
      return -1
    }

    matcher.lastIndex = 0
    const match = matcher.exec(line)
    return match?.index ?? -1
  }
}

export { SystemSearchStore }
