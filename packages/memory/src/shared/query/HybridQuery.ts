import { MemoryConfig, MemoryMatchTypes } from '@velaros/core/constants/storage'

interface HybridCandidate {
  id: string
  score: number
  snippet: string
  matchType: string
}

function mergeHybridCandidates(
  textScores: Map<string, HybridCandidate>,
  vectorScores: Map<string, HybridCandidate>
): Map<string, HybridCandidate> {
  const merged = new Map(textScores)

  for (const [id, vectorCandidate] of vectorScores) {
    const textCandidate = merged.get(id)
    if (!textCandidate) {
      merged.set(id, vectorCandidate)
      continue
    }

    merged.set(id, {
      id,
      score:
        vectorCandidate.score * MemoryConfig.VECTOR_WEIGHT +
        textCandidate.score * MemoryConfig.TEXT_WEIGHT,
      snippet: textCandidate.snippet,
      matchType: MemoryMatchTypes.HYBRID,
    })
  }

  return merged
}

export { mergeHybridCandidates }
export type { HybridCandidate }
