import { basename } from 'path'
import type { WorkspacePathMatchMode } from '@shared/types'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'

const MAX_EXCERPT_LENGTH = 240
const NUL_CHAR_CODE = 0

class WorkspaceSearchHelper {
  isLikelyTextFile(buffer: Buffer): boolean {
    const sampleLength = Math.min(buffer.length, 1024)
    for (let index = 0; index < sampleLength; index += 1) {
      if (buffer[index] === NUL_CHAR_CODE) {
        return false
      }
    }
    return true
  }

  buildExcerpt(line: string): string {
    return line.length <= MAX_EXCERPT_LENGTH
      ? line
      : `${line.slice(0, MAX_EXCERPT_LENGTH)}...`
  }

  scorePathMatch(
    relativePath: string,
    fullPath: string,
    pathQuery: string,
    matchMode: WorkspacePathMatchMode,
  ): number | null {
    const normalizedQuery = this.normalizePathText(pathQuery)
    if (!normalizedQuery) {
      return null
    }

    const queryTokens = this.tokenizePathQuery(normalizedQuery)
    const normalizedRelativePath = this.normalizePathText(relativePath)
    const normalizedBaseName = this.normalizePathText(basename(fullPath))
    let score = 0

    for (const token of queryTokens) {
      const tokenScore = Math.max(
        this.scorePathTarget(normalizedBaseName, token, matchMode, 140) ?? Number.NEGATIVE_INFINITY,
        this.scorePathTarget(normalizedRelativePath, token, matchMode, 90) ?? Number.NEGATIVE_INFINITY,
      )

      if (!Number.isFinite(tokenScore)) {
        return null
      }

      score += tokenScore
    }

    if (normalizedRelativePath.startsWith(normalizedQuery)) {
      score += 12
    }

    return score
  }

  private scorePathTarget(
    target: string,
    token: string,
    matchMode: WorkspacePathMatchMode,
    weight: number,
  ): number | null {
    if (target.length === 0 || token.length === 0) {
      return null
    }

    if (matchMode === 'exact') {
      return target === token ? weight + 120 : null
    }

    const containsIndex = target.indexOf(token)
    if (containsIndex >= 0) {
      return weight + 80 - Math.min(containsIndex, 40)
    }

    if (matchMode === 'contains') {
      return null
    }

    const fuzzyScore = this.scoreFuzzyToken(target, token)
    return fuzzyScore === null ? null : weight + fuzzyScore
  }

  // Prefer tighter subsequence matches so short, natural path hints still rank well.
  private scoreFuzzyToken(target: string, token: string): number | null {
    let tokenIndex = 0
    let firstMatchIndex = -1
    let lastMatchIndex = -1
    let gapPenalty = 0
    let currentStreak = 0
    let bestStreak = 0

    for (let targetIndex = 0; targetIndex < target.length && tokenIndex < token.length; targetIndex += 1) {
      if (target[targetIndex] !== token[tokenIndex]) {
        continue
      }

      if (firstMatchIndex < 0) {
        firstMatchIndex = targetIndex
      }

      if (lastMatchIndex >= 0) {
        gapPenalty += Math.max(0, targetIndex - lastMatchIndex - 1)
      }

      currentStreak = lastMatchIndex === targetIndex - 1 ? currentStreak + 1 : 1
      bestStreak = Math.max(bestStreak, currentStreak)
      lastMatchIndex = targetIndex
      tokenIndex += 1
    }

    if (tokenIndex !== token.length || firstMatchIndex < 0 || lastMatchIndex < 0) {
      return null
    }

    const span = lastMatchIndex - firstMatchIndex + 1
    return (
      30
      + token.length * 5
      + bestStreak * 4
      - gapPenalty
      - firstMatchIndex
      - Math.max(0, span - token.length)
    )
  }

  private tokenizePathQuery(query: string): string[] {
    const tokens = query
      .split(/[\s/._-]+/)
      .map((token) => token.trim())
      .filter(Boolean)

    return tokens.length > 0 ? tokens : [query]
  }

  private normalizePathText(value: string): string {
    return platformCompatibility.toPortablePathText(value)
      .toLowerCase()
      .replaceAll(/\s+/g, ' ')
      .trim()
  }
}

export { WorkspaceSearchHelper }
