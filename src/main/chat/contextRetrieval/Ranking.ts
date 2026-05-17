import type { ChatContextRetrievalScoreStats } from '@shared/types'

import { truncate } from './Text'

const ErrorNeedleTerms = [
  'base_revision_mismatch',
  'denied',
  'error',
  'exception',
  'failed',
  'failure',
  'fatal',
  'mismatch',
  'panic',
  'stack',
  'timeout',
  'trace',
  '异常',
  '报错',
  '失败',
  '错误',
  '超时',
]
const PlanNeedleTerms = [
  'blocked',
  'next',
  'open issue',
  'pending',
  'plan',
  'remaining',
  'todo',
  'unresolved',
  '下一步',
  '待办',
  '未完成',
  '计划',
  '阻塞',
]
const CommonSymbolStopWords = new Set([
  'about',
  'after',
  'before',
  'context',
  'could',
  'error',
  'failed',
  'from',
  'handle',
  'history',
  'message',
  'need',
  'please',
  'result',
  'search',
  'session',
  'should',
  'that',
  'this',
  'tool',
  'with',
])

interface RankingSignals {
  score: number
  semanticScore: number
  matchReasons: string[]
  pathHints: string[]
  symbolHints: string[]
  recencyScore: number
  errorFingerprint: LooseOptional<string>
}

function normalizeSearchTerms(query: string): string[] {
  return query
    .toLowerCase()
    .split(/\s+/)
    .map((term) => term.trim())
    .filter((term) => term.length >= 2)
    .slice(0, 12)
}

function normalizeQuerySignature(query: string, terms: string[]): string {
  const normalized = query.toLowerCase().replace(/\s+/g, ' ').trim()
  const termSignature = [...terms].sort().join(' ')
  return termSignature || normalized
}

function extractPathHints(text: string): string[] {
  const hints = new Set<string>()
  for (const match of text.matchAll(/[~./\w-]*[\w.-]+\/[\w./-]+|[\w.-]+\.(?:[cm]?[jt]sx?|json|md|css|scss|py|rs|go|java|kt|swift|ya?ml|toml|html|xml|sh|sql|log|txt)/gi)) {
    const value = match[0]?.replace(/[),.;:'"`\]]+$/g, '').toLowerCase()
    if (value && value.length >= 4) {
      hints.add(value)
    }
    if (hints.size >= 16) {
      break
    }
  }
  return [...hints]
}

function extractSymbolHints(text: string): string[] {
  const hints = new Set<string>()
  for (const match of text.matchAll(/\b[A-Za-z_$][\w$]{2,}\b/g)) {
    const value = match[0]
    const normalized = value.toLowerCase()
    if (CommonSymbolStopWords.has(normalized)) {
      continue
    }

    if (value.includes('_') || value.includes('$') || /[A-Z]/.test(value.slice(1)) || value.length >= 6) {
      hints.add(value)
    }

    if (hints.size >= 16) {
      break
    }
  }
  return [...hints]
}

function countHintMatches(haystack: string, hints: string[]): number {
  return hints.reduce((count, hint) => {
    const basenameHint = hint.split('/').pop() ?? hint
    return haystack.includes(hint.toLowerCase()) || haystack.includes(basenameHint.toLowerCase())
      ? count + 1
      : count
  }, 0)
}

function findNeedleTerms(text: string, needles: string[]): string[] {
  return needles.filter((term) => text.includes(term))
}

function scoreTextMatch(text: string, terms: string[]): number {
  if (terms.isEmpty) {
    return 0
  }

  const lower = text.toLowerCase()
  return terms.reduce((score, term) => score + (lower.includes(term) ? 1 : 0), 0) / terms.length
}

function rankContextText(input: {
  query: string
  terms: string[]
  text: string
  index?: number
  total?: number
}): RankingSignals {
  const lowerText = input.text.toLowerCase()
  const lowerQuery = input.query.toLowerCase()
  const queryPathHints = extractPathHints(input.query)
  const textPathHints = extractPathHints(input.text)
  const querySymbolHints = extractSymbolHints(input.query)
  const textSymbolHints = extractSymbolHints(input.text)
  const matchedPaths = queryPathHints.filter((hint) => countHintMatches(lowerText, [hint]) > 0)
  const matchedSymbols = querySymbolHints.filter((hint) =>
    lowerText.includes(hint.toLowerCase())
  )
  const termScore = scoreTextMatch(input.text, input.terms)
  const exactPhraseScore =
    lowerQuery.length >= 4 && lowerText.includes(lowerQuery)
      ? 1
      : 0
  const pathScore = !queryPathHints.isEmpty
    ? matchedPaths.length / queryPathHints.length
    : 0
  const symbolScore = !querySymbolHints.isEmpty
    ? matchedSymbols.length / querySymbolHints.length
    : 0
  const queryErrorTerms = findNeedleTerms(lowerQuery, ErrorNeedleTerms)
  const textErrorTerms = findNeedleTerms(lowerText, ErrorNeedleTerms)
  const errorScore = !queryErrorTerms.isEmpty && !textErrorTerms.isEmpty ? 1 : 0
  const queryPlanTerms = findNeedleTerms(lowerQuery, PlanNeedleTerms)
  const textPlanTerms = findNeedleTerms(lowerText, PlanNeedleTerms)
  const planScore = !queryPlanTerms.isEmpty && !textPlanTerms.isEmpty ? 1 : 0
  const total = Math.max(1, input.total ?? 1)
  const index = Math.max(0, input.index ?? total - 1)
  const recencyScore = total <= 1 ? 1 : index / (total - 1)
  const semanticScore =
    termScore * 0.48 +
    exactPhraseScore * 0.18 +
    pathScore * 0.22 +
    symbolScore * 0.18 +
    errorScore * 0.16 +
    planScore * 0.1
  const matchReasons = [
    termScore > 0 ? 'term-match' : null,
    exactPhraseScore > 0 ? 'exact-phrase' : null,
    pathScore > 0 ? 'path-overlap' : null,
    symbolScore > 0 ? 'symbol-overlap' : null,
    errorScore > 0 ? 'error-fingerprint' : null,
    planScore > 0 ? 'plan-link' : null,
    semanticScore > 0 && recencyScore >= 0.75 ? 'recent-turn' : null,
  ].filter((item): item is string => Boolean(item))
  const score = semanticScore + (semanticScore > 0 ? recencyScore * 0.12 : 0)
  const errorFingerprint = !textErrorTerms.isEmpty
    ? [...new Set(textErrorTerms)].slice(0, 4).join(',')
    : null

  return {
    score,
    semanticScore,
    matchReasons,
    pathHints: !matchedPaths.isEmpty ? matchedPaths : textPathHints.slice(0, 4),
    symbolHints: !matchedSymbols.isEmpty ? matchedSymbols : textSymbolHints.slice(0, 4),
    recencyScore,
    errorFingerprint,
  }
}

function buildSearchSnippet(text: string, terms: string[], maxChars: number): LooseOptional<string> {
  const trimmed = text.trim()
  if (!trimmed) {
    return null
  }

  const lower = trimmed.toLowerCase()
  const firstMatch = terms
    .map((term) => lower.indexOf(term))
    .filter((index) => index >= 0)
    .sort((left, right) => left - right)[0]
  const start = firstMatch === undefined ? 0 : Math.max(0, firstMatch - Math.floor(maxChars / 3))
  return truncate(trimmed.slice(start, start + maxChars), maxChars)
}

function buildRetrievalScoreStats(scores: number[]): ChatContextRetrievalScoreStats {
  const buckets = [
    { label: '0.75-1.00', minScore: 0.75, maxScore: 1, count: 0 },
    { label: '0.50-0.75', minScore: 0.5, maxScore: 0.75, count: 0 },
    { label: '0.25-0.50', minScore: 0.25, maxScore: 0.5, count: 0 },
    { label: '0.00-0.25', minScore: 0, maxScore: 0.25, count: 0 },
  ]
  const normalizedScores = scores.filter((score) => Number.isFinite(score))
  for (const score of normalizedScores) {
    const bucket = buckets.find((item) =>
      item.maxScore === 1
        ? score >= item.minScore && score <= item.maxScore
        : score >= item.minScore && score < item.maxScore
    )
    if (bucket) {
      bucket.count += 1
    }
  }

  if (normalizedScores.isEmpty) {
    return {
      min: null,
      max: null,
      average: null,
      buckets,
    }
  }

  const min = Math.min(...normalizedScores)
  const max = Math.max(...normalizedScores)
  const average =
    normalizedScores.reduce((total, score) => total + score, 0) / normalizedScores.length

  return {
    min,
    max,
    average,
    buckets,
  }
}

export {
  buildRetrievalScoreStats,
  buildSearchSnippet,
  normalizeQuerySignature,
  normalizeSearchTerms,
  rankContextText,
  type RankingSignals,
}
