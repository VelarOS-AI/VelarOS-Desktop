import type {
  WorkspaceAnalyzeImpactOptions,
  WorkspaceImpactAnalysis,
  WorkspaceImpactImporter,
} from '@shared/types'
import type { WorkspaceCodeStore } from './WorkspaceCodeStore'
import type { WorkspaceFileStore } from './WorkspaceFileStore'
import type { WorkspaceCodeHelper } from './utils/WorkspaceCodeHelper'
import type { WorkspaceImpactHelper } from './utils/WorkspaceImpactHelper'

class WorkspaceImpactStore {
  constructor(
    private readonly workspaceCodeStore: WorkspaceCodeStore,
    private readonly workspaceFileStore: WorkspaceFileStore,
    private readonly workspaceCodeHelper: WorkspaceCodeHelper,
    private readonly workspaceImpactHelper: WorkspaceImpactHelper,
  ) {}

  async analyzeImpact(
    options: WorkspaceAnalyzeImpactOptions = {},
  ): Promise<WorkspaceImpactAnalysis> {
    const changedPaths = this.workspaceImpactHelper.normalizeChangedPaths(options.changedPaths)
    const maxDepth = this.workspaceImpactHelper.normalizeMaxDepth(options.maxDepth)
    const affectedPaths = new Set(changedPaths)
    const importers: WorkspaceImpactImporter[] = []
    const queue = changedPaths.map((path) => ({ path, depth: 0 }))

    while (queue.length) {
      const current = queue.shift()!
      if (current.depth >= maxDepth) {
        continue
      }

      const matches = await this.workspaceCodeStore.findImporters({
        targetPath: current.path,
        limit: 200,
      })

      for (const match of matches) {
        const importerPath = match.path
        importers.push({
          targetPath: current.path,
          importerPath,
          depth: current.depth + 1,
        })

        if (affectedPaths.has(importerPath)) {
          continue
        }

        affectedPaths.add(importerPath)
        queue.push({ path: importerPath, depth: current.depth + 1 })
      }
    }

    const relatedTestPaths = await this.findRelatedTests(Array.from(affectedPaths))

    return {
      changedPaths,
      affectedPaths: Array.from(affectedPaths).sort(),
      importers,
      relatedTestPaths,
      maxDepth,
    }
  }

  private async findRelatedTests(paths: string[]): Promise<string[]> {
    const relatedTests = new Set<string>()
    const seenQueries = new Set<string>()

    for (const path of paths) {
      if (this.workspaceImpactHelper.isTestPath(path)) {
        relatedTests.add(path)
        continue
      }

      const stem = this.workspaceImpactHelper.getPathStem(path)
      if (!stem || seenQueries.has(stem)) {
        continue
      }

      seenQueries.add(stem)
      const candidates = await this.workspaceFileStore.findFiles({
        query: stem,
        extensions: this.workspaceCodeHelper.getCodeExtensions(),
        limit: 30,
        maxDepth: 12,
      })

      for (const candidate of candidates) {
        if (this.workspaceImpactHelper.isLikelyRelatedTest(path, candidate.path)) {
          relatedTests.add(candidate.path)
        }
      }
    }

    return Array.from(relatedTests).sort()
  }
}

export { WorkspaceImpactStore }
