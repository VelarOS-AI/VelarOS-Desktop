import { basename, extname } from 'path'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'

// 默认只向上追三层 importer，避免影响分析在大仓库里扩散过远。
const DEFAULT_IMPACT_DEPTH = 3

/**
 * 影响分析辅助器。
 *
 * 负责路径归一化、深度限制、测试文件识别，以及“某个测试是否像目标文件的相关测试”的启发式判断。
 */
class WorkspaceImpactHelper {
  /** 标准化并去重用户传入的变更路径。 */
  normalizeChangedPaths(paths?: string[]): string[] {
    if (!paths?.length) {
      return []
    }

    return Array.from(
      new Set(
        paths.map((path) => platformCompatibility.toPortablePathText(path).trim()).filter(Boolean)
      )
    )
  }

  /** 把影响传播深度限制在 1 到 6 层之间。 */
  normalizeMaxDepth(maxDepth?: number): number {
    if (!maxDepth) {
      return DEFAULT_IMPACT_DEPTH
    }

    return Math.min(Math.max(maxDepth, 1), 6)
  }

  /** 取文件名去扩展名，用于根据源码文件名查找测试候选。 */
  getPathStem(path: string): string {
    return basename(path, extname(path))
  }

  /** 判断路径是否是常见测试文件或测试目录。 */
  isTestPath(path: string): boolean {
    const normalized = path.toLowerCase()
    return (
      normalized.includes('/__tests__/') ||
      normalized.includes('/tests/') ||
      /\.test\.(ts|tsx|js|jsx|mts|cts|mjs|cjs)$/.test(normalized) ||
      /\.spec\.(ts|tsx|js|jsx|mts|cts|mjs|cjs)$/.test(normalized)
    )
  }

  /** 判断候选测试是否可能覆盖目标文件。 */
  isLikelyRelatedTest(targetPath: string, candidatePath: string): boolean {
    if (!this.isTestPath(candidatePath)) {
      return false
    }

    const targetStem = this.getPathStem(targetPath).toLowerCase()
    const candidateNormalized = candidatePath.toLowerCase()
    return candidateNormalized.includes(targetStem)
  }
}

export { WorkspaceImpactHelper }
