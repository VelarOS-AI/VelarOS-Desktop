import type {
  WorkspaceAnalyzeImpactOptions,
  WorkspaceImpactAnalysis,
  WorkspaceImpactImporter,
} from '@shared/types'
import type { WorkspaceCodeStore } from './WorkspaceCodeStore'
import type { WorkspaceFileStore } from './WorkspaceFileStore'
import type { WorkspaceCodeHelper } from './utils/WorkspaceCodeHelper'
import type { WorkspaceImpactHelper } from './utils/WorkspaceImpactHelper'

/**
 * 工作区影响分析服务。
 *
 * 从一组已变更文件出发，沿着“谁 import 了它”这条边向上游扩散，
 * 找出可能受影响的源码文件，并顺手推断相关测试文件。
 */
class WorkspaceImpactStore {
  constructor(
    private readonly workspaceCodeStore: WorkspaceCodeStore,
    private readonly workspaceFileStore: WorkspaceFileStore,
    private readonly workspaceCodeHelper: WorkspaceCodeHelper,
    private readonly workspaceImpactHelper: WorkspaceImpactHelper
  ) {}

  /**
   * 分析变更影响范围。
   *
   * 队列里保存当前文件和深度；每发现一个 importer 就加入 affectedPaths，
   * 直到达到 maxDepth 或没有新的 importer。
   */
  async analyzeImpact(
    options: WorkspaceAnalyzeImpactOptions = {}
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

        // 已访问文件不重复入队，避免循环 import 造成无限扩散。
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

  /**
   * 根据受影响源码推断相关测试。
   *
   * 已经是测试路径的直接加入；普通源码则用文件名 stem 查找候选，
   * 再交给 helper 判断是否像同一模块的测试文件。
   */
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
