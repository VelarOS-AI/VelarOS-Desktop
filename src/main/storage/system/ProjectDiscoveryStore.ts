import { readdir, stat } from 'fs/promises'
import { basename, join, resolve } from 'path'
import { shouldSkipProjectDiscoveryDirectory, WorkspaceHiddenDirectoryAllowlist } from '@shared/constants/workspaceVisibility'
const DEFAULT_MAX_DEPTH = 5
const DEFAULT_LIMIT = 40
const MAX_LIMIT = 100
const CACHE_TTL_MS = 60_000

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

const PROJECT_MARKER_SUFFIXES = [...WorkspaceHiddenDirectoryAllowlist]

interface ProjectDiscoveryCandidate {
  path: string
  name: string
  hasGit: boolean
  repoRoot: string | null
  lastModifiedAt: number | null
}

interface ProjectDiscoveryCacheEntry {
  expiresAt: number
  candidates: ProjectDiscoveryCandidate[]
}

interface ProjectDiscoveryOptions {
  rootPaths?: string[]
  maxDepth?: number
  limit?: number
  excludeNames?: string[]
  refresh?: boolean
}

class ProjectDiscoveryStore {
  private readonly cache = new Map<string, ProjectDiscoveryCacheEntry>()

  async discoverProjects(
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

  private async walkDirectory(args: {
    currentPath: string
    depth: number
    maxDepth: number
    inheritedRepoRoot: string | null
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
    const isProject = markerEntries.length > 0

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

  private async readLastModifiedAt(
    directoryPath: string,
    markerNames: string[]
  ): Promise<number | null> {
    const stats = await Promise.all(
      [directoryPath, ...markerNames.map((name) => join(directoryPath, name))].map((path) =>
        stat(path).catch(() => null)
      )
    )
    const values = stats
      .map((entry) => entry?.mtimeMs ?? null)
      .filter((value): value is number => value !== null && Number.isFinite(value))

    return values.length ? Math.max(...values) : null
  }

  private shouldSkipDirectory(name: string, excludeNames: Set<string>): boolean {
    return shouldSkipProjectDiscoveryDirectory(name, excludeNames)
  }

  private async resolveRoots(rootPaths?: string[]): Promise<string[]> {
    const roots = rootPaths?.length ? rootPaths : []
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
  private normalizeLimit(limit?: number): number {
    return Math.max(1, Math.min(limit ?? DEFAULT_LIMIT, MAX_LIMIT))
  }

  private normalizeMaxDepth(maxDepth?: number): number {
    return Math.max(0, Math.min(maxDepth ?? DEFAULT_MAX_DEPTH, 12))
  }

  private normalizeExcludeNames(excludeNames?: string[]): string[] {
    return [...new Set((excludeNames ?? []).map((name) => name.trim()).filter(Boolean))].sort(
      (left, right) => left.localeCompare(right, 'en')
    )
  }
}

export type { ProjectDiscoveryCandidate, ProjectDiscoveryOptions }
export { ProjectDiscoveryStore }
