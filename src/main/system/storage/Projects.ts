import { readdir, stat } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'

import {
  shouldSkipProjectDiscoveryDirectory,
  WorkspaceHiddenDirectoryAllowlist,
} from '@shared/constants/workspaceVisibility'

// 默认扫描深度和数量要保守，避免从 home 目录开始时遍历过多内容。
const DEFAULT_MAX_DEPTH = 5
const DEFAULT_LIMIT = 40
const MAX_LIMIT = 100
const CACHE_TTL_MS = 60_000

// 常见项目标记文件/目录，命中任意一个就把该目录视为项目候选。
const PROJECT_MARKER_NAMES = new Set([
  '.git',
  'package.json',
  'pyproject.toml',
  'requirements.txt',
  'Cargo.toml',
  'go.mod',
  'pom.xml',
  'dev.gradle',
  'dev.gradle.kts',
  'Gemfile',
  'composer.json',
  'CMakeLists.txt',
  'Dockerfile',
  'Makefile',
  'makefile',
  'justfile',
])

// 一些隐藏目录白名单也可以作为项目标记后缀。
const PROJECT_MARKER_SUFFIXES = [...WorkspaceHiddenDirectoryAllowlist]

/** 项目发现阶段的轻量候选，还未读取 package/scripts 等详细信息。 */
interface ProjectDiscoveryCandidate {
  path: string
  name: string
  hasGit: boolean
  repoRoot: Nullable<string>
  lastModifiedAt: Nullable<number>
}

/** 同一组扫描参数的短期缓存。 */
interface ProjectDiscoveryCacheEntry {
  expiresAt: number
  candidates: ProjectDiscoveryCandidate[]
}

/** 项目发现选项。 */
interface ProjectDiscoveryOptions {
  rootPaths?: string[]
  maxDepth?: number
  limit?: number
  excludeNames?: string[]
  refresh?: boolean
}

/**
 * 项目发现存储。
 *
 * 负责从一组根目录递归查找项目 marker，输出轻量候选；
 * 更完整的项目画像由 ProjectAnalyzer 进入对应 root 后再补齐。
 */
class ProjectDiscovery {
  private readonly cache = new Map<string, ProjectDiscoveryCacheEntry>()

  /** 执行项目发现。 */
  public async discoverProjects(
    options: ProjectDiscoveryOptions = {}
  ): Promise<ProjectDiscoveryCandidate[]> {
    const roots = await this.resolveRoots(options.rootPaths)
    const maxDepth = this.normalizeMaxDepth(options.maxDepth)
    const limit = this.normalizeLimit(options.limit)
    const excludeNames = this.normalizeExcludeNames(options.excludeNames)
    const cacheKey = JSON.stringify({ roots, maxDepth, excludeNames })
    const cached = this.cache.get(cacheKey)

    if (!options.refresh && cached && cached.expiresAt > Date.now()) {
      return cached.candidates.slice(0, limit)
    }

    const results: ProjectDiscoveryCandidate[] = []
    const seenPaths = new Set<string>()

    for (const rootPath of roots) {
      await this.walkDirectory({
        currentPath: rootPath,
        depth: 0,
        maxDepth,
        inheritedRepoRoot: null,
        results,
        seenPaths,
        limit,
        excludeNames: new Set(excludeNames),
      })

      if (results.length >= limit) {
        break
      }
    }

    const sorted = results
      .sort(
        (left, right) =>
          (right.lastModifiedAt ?? 0) - (left.lastModifiedAt ?? 0) ||
          left.path.localeCompare(right.path, 'en')
      )
      .slice(0, limit)

    this.cache.set(cacheKey, {
      expiresAt: Date.now() + CACHE_TTL_MS,
      candidates: sorted,
    })

    return sorted
  }

  /**
   * 递归扫描目录。
   *
   * 当前目录命中 marker 时记录为候选；继续向下时会继承最近的 repoRoot，
   * 让子项目也知道自己属于哪个 Git 仓库。
   */
  private async walkDirectory(args: {
    currentPath: string
    depth: number
    maxDepth: number
    inheritedRepoRoot: Nullable<string>
    results: ProjectDiscoveryCandidate[]
    seenPaths: Set<string>
    limit: number
    excludeNames: Set<string>
  }): Promise<void> {
    if (args.depth > args.maxDepth || args.results.length >= args.limit) {
      return
    }

    const directoryEntries = await readdir(args.currentPath, { withFileTypes: true }).catch(
      () => null
    )
    if (!directoryEntries) {
      return
    }

    const hasGit = directoryEntries.some((entry) => entry.name === '.git')
    const repoRoot = hasGit ? args.currentPath : args.inheritedRepoRoot
    const markerEntries = directoryEntries.filter(
      (entry) =>
        PROJECT_MARKER_NAMES.has(entry.name) ||
        PROJECT_MARKER_SUFFIXES.some((suffix) => entry.name.endsWith(suffix))
    )
    const isProject = !markerEntries.isEmpty

    if (isProject && !args.seenPaths.has(args.currentPath)) {
      args.seenPaths.add(args.currentPath)
      args.results.push({
        path: args.currentPath,
        name: basename(args.currentPath),
        hasGit,
        repoRoot,
        lastModifiedAt: await this.readLastModifiedAt(
          args.currentPath,
          markerEntries.map((entry) => entry.name)
        ),
      })
    }

    if (args.depth === args.maxDepth || args.results.length >= args.limit) {
      return
    }

    for (const entry of directoryEntries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) {
        continue
      }

      if (this.shouldSkipDirectory(entry.name, args.excludeNames)) {
        continue
      }

      await this.walkDirectory({
        ...args,
        currentPath: join(args.currentPath, entry.name),
        depth: args.depth + 1,
        inheritedRepoRoot: repoRoot,
      })

      if (args.results.length >= args.limit) {
        return
      }
    }
  }

  /** 取目录和 marker 的最新 mtime 作为候选项目最近修改时间。 */
  private async readLastModifiedAt(
    directoryPath: string,
    markerNames: string[]
  ): Promise<Nullable<number>> {
    const stats = await Promise.all(
      [directoryPath, ...markerNames.map((name) => join(directoryPath, name))].map((path) =>
        stat(path).catch(() => null)
      )
    )
    const values = stats
      .map((entry) => (isPresent(entry?.mtimeMs) ? entry?.mtimeMs : null))
      .filter((value): value is number => value != null && Number.isFinite(value))

    return !values.isEmpty ? Math.max(...values) : null
  }

  /** 判断目录是否应跳过，例如 node_modules、构建产物或用户排除项。 */
  private shouldSkipDirectory(name: string, excludeNames: Set<string>): boolean {
    return shouldSkipProjectDiscoveryDirectory(name, excludeNames)
  }

  /** 解析扫描根目录，只保留存在的目录并去重。 */
  private async resolveRoots(rootPaths?: string[]): Promise<string[]> {
    const roots = !!rootPaths && !rootPaths.isEmpty ? rootPaths : []
    const resolvedRoots = await Promise.all(
      roots.map(async (rootPath) => {
        const absolutePath = resolve(rootPath)
        const stats = await stat(absolutePath).catch(() => null)
        return stats?.isDirectory() ? absolutePath : null
      })
    )

    return resolvedRoots.filter((rootPath, index, values): rootPath is string => {
      if (!rootPath) {
        return false
      }

      return values.indexOf(rootPath) === index
    })
  }
  /** 限制候选项目数量。 */
  private normalizeLimit(limit?: number): number {
    return Math.max(1, Math.min(limit ?? DEFAULT_LIMIT, MAX_LIMIT))
  }

  /** 限制扫描深度。 */
  private normalizeMaxDepth(maxDepth?: number): number {
    return Math.max(0, Math.min(maxDepth ?? DEFAULT_MAX_DEPTH, 12))
  }

  /** 去重并排序排除目录名，保证缓存 key 稳定。 */
  private normalizeExcludeNames(excludeNames?: string[]): string[] {
    return [...new Set((excludeNames ?? []).map((name) => name.trim()).filter(Boolean))].sort(
      (left, right) => left.localeCompare(right, 'en')
    )
  }
}

export type { ProjectDiscoveryCandidate, ProjectDiscoveryOptions }
export { ProjectDiscovery, ProjectDiscovery as ProjectDiscoveryStore }
