import type { ChatSessionSearchMatchType } from '@velaros/core/types'

import {
  SessionSearchTextWeight,
  SessionSearchVectorWeight,
} from './Constants'

function cosineSimilarity(left: number[], right: number[]): number {
  if (left.isEmpty || right.isEmpty || left.length !== right.length) {
    return 0
  }

  let dot = 0
  let leftNorm = 0
  let rightNorm = 0

  for (let index = 0; index < left.length; index += 1) {
    dot += left[index] * right[index]
    leftNorm += left[index] * left[index]
    rightNorm += right[index] * right[index]
  }

  const denominator = Math.sqrt(leftNorm * rightNorm)
  return denominator === 0 ? 0 : dot / denominator
}

function mergeSearchScores(input: {
  keywordScore: number
  vectorScore: LooseOptional<number>
}): { score: number; matchType: ChatSessionSearchMatchType } {
  const keywordScore = Math.max(0, input.keywordScore)
  const vectorScore = input.vectorScore

  if (!isPresent(vectorScore) || vectorScore <= 0) {
    return {
      score: keywordScore,
      matchType: 'keyword',
    }
  }

  if (keywordScore <= 0) {
    return {
      score: vectorScore,
      matchType: 'vector',
    }
  }

  return {
    score: keywordScore * SessionSearchTextWeight + vectorScore * SessionSearchVectorWeight,
    matchType: 'hybrid',
  }
}

export { cosineSimilarity, mergeSearchScores }
