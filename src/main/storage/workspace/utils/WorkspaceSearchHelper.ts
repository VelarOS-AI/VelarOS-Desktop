import { basename } from 'path'
import type { WorkspacePathMatchMode } from '@shared/types'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'

// 搜索摘录只保留一小段，避免单行压缩文件或日志撑大结果。
const MAX_EXCERPT_LENGTH = 240
const NUL_CHAR_CODE = 0

/**
 * 工作区搜索辅助器。
 *
 * 提供文本文件判断、摘录截断和路径匹配评分。真正的目录遍历在 WorkspaceFileSearchService。
 */
class WorkspaceSearchHelper {
  /** 通过前 1024 字节是否包含 NUL 粗略判断是否为文本文件。 */
  isLikelyTextFile(buffer: Buffer): boolean {
    const sampleLength = Math.min(buffer.length, 1024)
    for (let index = 0; index < sampleLength; index += 1) {
      if (buffer[index] === NUL_CHAR_CODE) {
        return false
      }
    }
    return true
  }

  /** 截断搜索摘录。 */
  buildExcerpt(line: string): string {
    return line.length <= MAX_EXCERPT_LENGTH ? line : `${line.slice(0, MAX_EXCERPT_LENGTH)}...`
  }

  /**
   * 给路径匹配打分。
   *
   * basename 权重大于相对路径；query 会拆成多个 token，每个 token 都必须命中。
   */
  scorePathMatch(
    relativePath: string,
    fullPath: string,
    pathQuery: string,
    matchMode: WorkspacePathMatchMode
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
        this.scorePathTarget(normalizedRelativePath, token, matchMode, 90) ??
          Number.NEGATIVE_INFINITY
      )

      if (!Number.isFinite(tokenScore)) {
        return null
      }

      score += tokenScore
    }

    // 完整相对路径从 query 开头开始时，额外加一点分。
    if (normalizedRelativePath.startsWith(normalizedQuery)) {
      score += 12
    }

    return score
  }

  /** 对 basename 或 relativePath 中的单个 token 计算匹配分。 */
  private scorePathTarget(
    target: string,
    token: string,
    matchMode: WorkspacePathMatchMode,
    weight: number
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

  // 偏好更紧凑的子序列匹配，让短路径提示也能排到合理位置。
  private scoreFuzzyToken(target: string, token: string): number | null {
    let tokenIndex = 0
    let firstMatchIndex = -1
    let lastMatchIndex = -1
    let gapPenalty = 0
    let currentStreak = 0
    let bestStreak = 0

    for (
      let targetIndex = 0;
      targetIndex < target.length && tokenIndex < token.length;
      targetIndex += 1
    ) {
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
      30 +
      token.length * 5 +
      bestStreak * 4 -
      gapPenalty -
      firstMatchIndex -
      Math.max(0, span - token.length)
    )
  }

  /** 按常见路径/单词分隔符拆 query，提升多词路径搜索效果。 */
  private tokenizePathQuery(query: string): string[] {
    const tokens = query
      .split(/[\s/._-]+/)
      .map((token) => token.trim())
      .filter(Boolean)

    return tokens.length > 0 ? tokens : [query]
  }

  /** 统一路径分隔符、大小写和空白，便于跨平台匹配。 */
  private normalizePathText(value: string): string {
    return platformCompatibility
      .toPortablePathText(value)
      .toLowerCase()
      .replaceAll(/\s+/g, ' ')
      .trim()
  }
}

export { WorkspaceSearchHelper }
