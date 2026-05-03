import { basename, extname } from 'path'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'

const DEFAULT_IMPACT_DEPTH = 3

class WorkspaceImpactHelper {
  normalizeChangedPaths(paths?: string[]): string[] {
    if (!paths?.length) {
      return []
    }

    return Array.from(new Set(
      paths
        .map((path) => platformCompatibility.toPortablePathText(path).trim())
        .filter(Boolean),
    ))
  }

  normalizeMaxDepth(maxDepth?: number): number {
    if (!maxDepth) {
      return DEFAULT_IMPACT_DEPTH
    }

    return Math.min(Math.max(maxDepth, 1), 6)
  }

  getPathStem(path: string): string {
    return basename(path, extname(path))
  }

  isTestPath(path: string): boolean {
    const normalized = path.toLowerCase()
    return (
      normalized.includes('/__tests__/')
      || normalized.includes('/tests/')
      || /\.test\.(ts|tsx|js|jsx|mts|cts|mjs|cjs)$/.test(normalized)
      || /\.spec\.(ts|tsx|js|jsx|mts|cts|mjs|cjs)$/.test(normalized)
    )
  }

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
