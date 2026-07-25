import { readdir, readFile, stat } from 'node:fs/promises'
import { homedir, platform } from 'node:os'
import { extname, join, relative, resolve } from 'node:path'

import { isEmpty, isPresent } from '@velaros-ai/core'
import {
  shouldSkipSystemSearchEntry,
  shouldSkipSystemSearchProtectedDirectory,
} from '@velaros-ai/core/constants/workspaceVisibility'
import { AppError } from '@velaros-ai/core/error'
import type {
  SystemGlobalSearchOptions,
  SystemGlobalSearchPathMatchMode,
  SystemGlobalSearchResult,
  WorkspaceFileEntry,
  WorkspaceSearchMatch,
} from '@velaros-ai/core/types'
import { platformCompatibility } from '@velaros-ai/core/utils/PlatformCompatibilityHelper'
import {
  createSystemSearchIgnorePolicy,
  type SystemSearchIgnorePolicy,
} from '@velaros-ai/core/utils/SystemSearchIgnorePolicy'

const MAX_SEARCH_FILE_BYTES = 1024 * 1024
const DEFAULT_LIMIT = 60
const DEFAULT_PATH_MAX_DEPTH = 6
const DEFAULT_CONTENT_MAX_DEPTH = 5
const DEFAULT_MAX_RESULTS_PER_FILE = 3
const DEFAULT_PATH_MATCH_MODE: SystemGlobalSearchPathMatchMode = 'fuzzy'
const DEFAULT_PATH_ENTRY_TYPES: Array<WorkspaceFileEntry['type']> = ['file', 'directory']

/** 路径搜索候选，保留评分用于最终排序。 */
interface PathSearchCandidate {
  entry: WorkspaceFileEntry
  score: number
}

interface SystemSearchOptions {
  homeDir?: string
  platform?: string
}

/**
 * 系统全局搜索存储。
 *
 * 与 WorkspaceFileSearchService 不同，这里可以在 session 允许的任意根目录搜索；
 * 支持路径搜索和正文搜索，并提供 includeHidden/unrestricted 控制隐藏目录和内部目录。
 */
class SystemSearch {
  private readonly homeDir: string
  private readonly platform: string

  constructor(options: SystemSearchOptions = {}) {
    this.homeDir = options.homeDir ?? homedir()
    this.platform = options.platform ?? platform()
  }

  /** 全局搜索入口，按 mode 分发到路径搜索或内容搜索。 */
  public async search(
    options: SystemGlobalSearchOptions & { rootPath: string },
    abortSignal?: AbortSignal
  ): Promise<SystemGlobalSearchResult> {
    abortSignal?.throwIfAborted()
    const normalizedQuery = options.query.trim()
    if (isEmpty(normalizedQuery)) {
      throw new AppError('VALIDATION', '全局搜索内容不能为空')
    }

    const mode = options.mode ?? 'paths'
    const rootPath = resolve(options.rootPath)
    const rootStats = await stat(rootPath).catch(() => null)

    if (!rootStats) {
      throw new AppError('VALIDATION', `搜索根目录不存在：${rootPath}`)
    }

    if (mode === 'content') return this.searchContent(rootPath, normalizedQuery, options, abortSignal)

    return this.searchPaths(rootPath, normalizedQuery, options, abortSignal)
  }

  /** 搜索路径名称，使用 WorkspaceSearchHelper 的路径评分逻辑。 */
  private async searchPaths(
    rootPath: string,
    query: string,
    options: SystemGlobalSearchOptions,
    abortSignal?: AbortSignal
  ): Promise<SystemGlobalSearchResult> {
    abortSignal?.throwIfAborted()
    const limit = this.normalizeLimit(options.limit)
    const maxDepth = this.normalizeMaxDepth(options.maxDepth, DEFAULT_PATH_MAX_DEPTH)
    const includeHidden =!!options.includeHidden
    const unrestricted =!!options.unrestricted
    const extensions = this.createExtensionSet(options.extensions)
    const entryTypes = this.normalizeEntryTypes(options.entryTypes)
    const pathMatchMode = options.pathMatchMode ?? DEFAULT_PATH_MATCH_MODE
    const ignorePolicy = await createSystemSearchIgnorePolicy(rootPath, {
      unrestricted: options.unrestricted,
    })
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
      ignorePolicy,
      abortSignal,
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
    options: SystemGlobalSearchOptions,
    abortSignal?: AbortSignal
  ): Promise<SystemGlobalSearchResult> {
    abortSignal?.throwIfAborted()
    const limit = this.normalizeLimit(options.limit)
    const maxDepth = this.normalizeMaxDepth(options.maxDepth, DEFAULT_CONTENT_MAX_DEPTH)
    const includeHidden =!!options.includeHidden
    const unrestricted =!!options.unrestricted
    const extensions = this.createExtensionSet(options.extensions)
    const maxResultsPerFile = Math.max(
      1,
      Math.min(options.maxResultsPerFile ?? DEFAULT_MAX_RESULTS_PER_FILE, 20)
    )
    const caseSensitive =!!options.caseSensitive
    const regex =!!options.regex
    const matcher = regex ? new RegExp(query, caseSensitive ? 'g' : 'gi') : null
    const ignorePolicy = await createSystemSearchIgnorePolicy(rootPath, {
      unrestricted: options.unrestricted,
    })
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
      ignorePolicy,
      abortSignal,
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
    ignorePolicy: SystemSearchIgnorePolicy
    abortSignal?: AbortSignal
    maxDepth: number
    depth: number
    candidates: PathSearchCandidate[]
    limit: number
    onMatch: () => void
  }): Promise<void> {
    args.abortSignal?.throwIfAborted()
    if (args.depth > args.maxDepth) return

    const currentStats = await stat(args.currentPath).catch(() => null)
    if (!currentStats) return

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
    if (!directoryEntries) return

    const sortedEntries = [...directoryEntries].sort((left, right) =>
      left.name.localeCompare(right.name, 'en')
    )

    for (const entry of sortedEntries) {
      args.abortSignal?.throwIfAborted()
      if (
        this.shouldSkipEntry(entry.name, entry.isDirectory(), args.includeHidden, args.unrestricted)
      ) {
        continue
      }

      if (entry.isSymbolicLink()) {
        continue
      }

      const entryPath = join(args.currentPath, entry.name)
      if (await args.ignorePolicy.shouldSkip(entryPath, entry.isDirectory())) {
        continue
      }

      if (entry.isDirectory()) {
        if (this.shouldSkipProtectedDirectory(entryPath, args.rootPath)) continue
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
    if (!args.entryTypes.has(entryType)) return

    if (
      entryType === 'file' &&
      args.extensions.size > 0 &&
      !args.extensions.has(extname(entryPath).toLowerCase())
    ) return

    const relativePath = platformCompatibility.toPortablePathText(
      relative(args.rootPath, entryPath)
    )
    const rawScore = this.scorePathMatch(relativePath, [args.query])
    const score = rawScore > 0 ? rawScore : null
    if (!isPresent(score)) return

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
    matcher: Nullable<RegExp>
    extensions: ReadonlySet<string>
    includeHidden: boolean
    unrestricted: boolean
    ignorePolicy: SystemSearchIgnorePolicy
    abortSignal?: AbortSignal
    maxDepth: number
    limit: number
    maxResultsPerFile: number
    depth: number
    results: WorkspaceSearchMatch[]
  }): Promise<boolean> {
    args.abortSignal?.throwIfAborted()
    if (args.results.length >= args.limit) return true

    if (args.depth > args.maxDepth) return false

    const currentStats = await stat(args.currentPath).catch(() => null)
    if (!currentStats) return false

    if (currentStats.isFile()) {
      if (
        args.extensions.size > 0 &&
        !args.extensions.has(extname(args.currentPath).toLowerCase())
      ) return false
      await this.searchFile(args)
      return args.results.length >= args.limit
    }

    const directoryEntries = await readdir(args.currentPath, { withFileTypes: true }).catch(
      () => null
    )
    if (!directoryEntries) return false

    const sortedEntries = [...directoryEntries].sort((left, right) =>
      left.name.localeCompare(right.name, 'en')
    )
    for (const entry of sortedEntries) {
      args.abortSignal?.throwIfAborted()
      if (args.results.length >= args.limit) return true

      if (
        this.shouldSkipEntry(entry.name, entry.isDirectory(), args.includeHidden, args.unrestricted)
      ) {
        continue
      }

      if (entry.isSymbolicLink()) {
        continue
      }

      const entryPath = join(args.currentPath, entry.name)
      if (await args.ignorePolicy.shouldSkip(entryPath, entry.isDirectory())) {
        continue
      }

      if (entry.isDirectory()) {
        if (this.shouldSkipProtectedDirectory(entryPath, args.rootPath)) continue
        const truncated = await this.collectContentMatches({
          ...args,
          currentPath: entryPath,
          depth: args.depth + 1,
        })
        if (truncated) return true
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
    matcher: Nullable<RegExp>
    maxResultsPerFile: number
    limit: number
    results: WorkspaceSearchMatch[]
    abortSignal?: AbortSignal
  }): Promise<void> {
    args.abortSignal?.throwIfAborted()
    const fileStats = await stat(args.currentPath).catch(() => null)
    if (!fileStats || fileStats.size > MAX_SEARCH_FILE_BYTES) return

    const contentBuffer = await readFile(args.currentPath).catch(() => null)
    if (!contentBuffer || !this.isLikelyTextFile(contentBuffer)) return

    const lines = contentBuffer.toString('utf-8').split(/\r?\n/)
    let fileResultCount = 0

    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      args.abortSignal?.throwIfAborted()
      if (args.results.length >= args.limit || fileResultCount >= args.maxResultsPerFile) return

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
        excerpt: line.trim().slice(0, 200),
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
    entryTypes?: Array<WorkspaceFileEntry['type']>
  ): ReadonlySet<WorkspaceFileEntry['type']> {
    const values = !!entryTypes && !isEmpty(entryTypes) ? entryTypes : DEFAULT_PATH_ENTRY_TYPES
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

  /** 避免递归搜索触发 macOS TCC 保护目录的隐私授权弹窗。 */
  private shouldSkipProtectedDirectory(candidatePath: string, rootPath: string): boolean {
    return shouldSkipSystemSearchProtectedDirectory({
      platform: this.platform,
      homeDir: this.homeDir,
      rootPath,
      candidatePath,
    })
  }

  /** 普通字符串匹配。 */
  private findLiteralMatchIndex(line: string, queryText: string, caseSensitive: boolean): number {
    const sourceLine = caseSensitive ? line : line.toLowerCase()
    return sourceLine.indexOf(queryText)
  }

  /** 正则匹配前重置 lastIndex，避免全局正则跨行残留状态。 */
  private findRegexMatchIndex(line: string, matcher: Nullable<RegExp>): number {
    if (!matcher) return -1

    matcher.lastIndex = 0
    const match = matcher.exec(line)
    return match?.index ?? -1
  }

  /** 样本不含空字节且看起来像可读文本时返回真。 */
  private isLikelyTextFile(buffer: Buffer): boolean {
    const sample = buffer.subarray(0, Math.min(512, buffer.length))
    for (let index = 0; index < sample.length; index += 1) {
      if (sample[index] === 0) return false
    }
    return true
  }

  private scorePathMatch(filePath: string, hints: string[]): number {
    if (isEmpty(hints)) return 0
    const lower = filePath.toLowerCase()
    let score = 0

    for (const hint of hints) {
      const normalizedHint = hint.toLowerCase()
      if (lower === normalizedHint) {
        score += 10
        continue
      }
      if (lower.endsWith(normalizedHint) || lower.includes(normalizedHint)) {
        score += 3
        continue
      }
      if (lower.includes(normalizedHint.split('/').pop() ?? normalizedHint)) {
        score += 1
      }
    }

    return score
  }
}

export { SystemSearch }
export { SystemSearch as SystemSearchStore }
