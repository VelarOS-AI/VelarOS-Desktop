/** Returns true when the sample contains no null bytes and is likely readable text. */
function isLikelyTextFile(buffer: Buffer): boolean {
  const sample = buffer.subarray(0, Math.min(512, buffer.length))
  for (let index = 0; index < sample.length; index += 1) {
    if (sample[index] === 0) {
      return false
    }
  }
  return true
}

function scorePathMatch(filePath: string, hints: string[]): number {
  if (hints.isEmpty) return 0
  const lower = filePath.toLowerCase()
  let score = 0

  for (const hint of hints) {
    const normalizedHint = hint.toLowerCase()
    if (lower === normalizedHint) {
      score += 10
      continue
    }
    if (lower.endsWith(normalizedHint) || lower.includes(normalizedHint)) {
      score += 3
      continue
    }
    if (lower.includes(normalizedHint.split('/').pop() ?? normalizedHint)) {
      score += 1
    }
  }

  return score
}

export { isLikelyTextFile, scorePathMatch }
