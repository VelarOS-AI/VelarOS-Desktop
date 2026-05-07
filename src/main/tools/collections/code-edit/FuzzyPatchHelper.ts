function similarity(a: string, b: string): number {
  const la = a.trim()
  const lb = b.trim()
  if (la === lb) return 1
  if (!la && !lb) return 1
  if (!la || !lb) return 0
  const maxL = Math.max(la.length, lb.length)
  return 1 - levenshtein(la, lb) / maxL
}

function levenshtein(a: string, b: string): number {
  const m = a.length
  const n = b.length
  if (m > 800 || n > 800) {
    return a.includes(b) || b.includes(a) ? Math.abs(m - n) : Math.max(m, n)
  }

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

function fuzzyFindBlock(
  lines: string[],
  searchLines: string[],
  minScore: number
): { startIdx: number; endIdx: number; score: number } | null {
  const w = searchLines.length
  if (w === 0 || w > lines.length) return null

  let bestScore = minScore - 0.0001
  let bestStart = -1

  for (let i = 0; i <= lines.length - w; i++) {
    let score = 0
    let viable = true
    for (let k = 0; k < w; k++) {
      score += similarity(lines[i + k], searchLines[k])
      const maxPossible = (score + (w - k - 1)) / w
      if (maxPossible <= bestScore) {
        viable = false
        break
      }
    }
    if (!viable) continue
    const avg = score / w
    if (avg > bestScore) {
      bestScore = avg
      bestStart = i
    }
  }

  if (bestStart === -1) return null
  return { startIdx: bestStart, endIdx: bestStart + w - 1, score: bestScore }
}

export { fuzzyFindBlock, similarity }
