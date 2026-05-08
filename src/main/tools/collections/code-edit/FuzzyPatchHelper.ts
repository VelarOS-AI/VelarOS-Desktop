/** 计算两行文本的相似度，返回 0~1。 */
function similarity(a: string, b: string): number {
  const la = a.trim()
  const lb = b.trim()
  if (la === lb) return 1
  if (!la && !lb) return 1
  if (!la || !lb) return 0
  const maxL = Math.max(la.length, lb.length)
  return 1 - levenshtein(la, lb) / maxL
}

/** Levenshtein 编辑距离；长字符串走快速近似，避免 O(n*m) 过重。 */
function levenshtein(a: string, b: string): number {
  const m = a.length
  const n = b.length
  if (m > 800 || n > 800) {
    // 长行只判断包含关系，足以给 fuzzy_patch 候选排序。
    return a.includes(b) || b.includes(a) ? Math.abs(m - n) : Math.max(m, n)
  }

  // 动态规划只保留上一行和当前行，降低内存占用。
  let prev = Array.from({ length: n + 1 }, (_, i) => i)
  for (let i = 1; i <= m; i++) {
    const curr = [i]
    for (let j = 1; j <= n; j++) {
      curr[j] =
        a[i - 1] === b[j - 1] ? prev[j - 1] : 1 + Math.min(prev[j], curr[j - 1], prev[j - 1])
    }
    prev = curr
  }
  return prev[n]
}

/** 在文件行中寻找与 searchLines 最相似的连续代码块。 */
function fuzzyFindBlock(
  lines: string[],
  searchLines: string[],
  minScore: number
): { startIdx: number; endIdx: number; score: number } | null {
  const w = searchLines.length
  if (w === 0 || w > lines.length) return null

  // bestScore 初始略低于 minScore，让恰好等于阈值的候选也能被接受。
  let bestScore = minScore - 0.0001
  let bestStart = -1

  for (let i = 0; i <= lines.length - w; i++) {
    let score = 0
    let viable = true
    for (let k = 0; k < w; k++) {
      score += similarity(lines[i + k], searchLines[k])
      // 如果剩余行全满分也追不上当前 best，就提前放弃这个窗口。
      const maxPossible = (score + (w - k - 1)) / w
      if (maxPossible <= bestScore) {
        viable = false
        break
      }
    }
    if (!viable) continue
    const avg = score / w
    // 只保留最高平均相似度的连续窗口。
    if (avg > bestScore) {
      bestScore = avg
      bestStart = i
    }
  }

  if (bestStart === -1) return null
  return { startIdx: bestStart, endIdx: bestStart + w - 1, score: bestScore }
}

export { fuzzyFindBlock, similarity }
