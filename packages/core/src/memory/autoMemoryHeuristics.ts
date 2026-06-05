export const AutoMemoryExtractionWindowTurnCount = 4

export type AutoMemorySafetySkipReason = 'explicit-no-memory' | 'sensitive-secret'

export interface AutoMemorySafetyAnalysis {
  safeToAttempt: boolean
  skipReason?: AutoMemorySafetySkipReason
}

const ExplicitNoMemoryPatterns = [
  /(?:不要|别|不用|无需|不需要).{0,12}(?:记住|保存.*记忆|写入.*记忆|记录到记忆)/,
  /(?:don'?t|do not|no need to).{0,16}(?:remember|save.*memory|store.*memory)/i,
]

const SensitiveCredentialPatterns = [
  /(?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|passwd|secret|密钥|令牌|密码)\s*[:=：]\s*['"]?[a-z0-9_./+=-]{8,}/i,
  /\b(?:sk|ghp|github_pat)_[a-z0-9_]{16,}\b/i,
  /\bsk-[a-z0-9]{16,}\b/i,
]

export function analyzeAutoMemorySafety(question: string, answer: string): AutoMemorySafetyAnalysis {
  const normalizedQuestion = normalizeText(question)
  const normalizedAnswer = normalizeText(answer)
  const combinedText = `${normalizedQuestion}\n${normalizedAnswer}`.trim()

  if (matchesAny(ExplicitNoMemoryPatterns, normalizedQuestion)) return {
      safeToAttempt: false,
      skipReason: 'explicit-no-memory',
    }

  if (matchesAny(SensitiveCredentialPatterns, combinedText)) return {
      safeToAttempt: false,
      skipReason: 'sensitive-secret',
    }

  return { safeToAttempt: true }
}

export function shouldTriggerAutoMemoryExtractionWindow(completedTurnCount: number): boolean {
  if (!Number.isFinite(completedTurnCount)) return false

  const normalizedTurnCount = Math.max(0, Math.floor(completedTurnCount))
  if (normalizedTurnCount < AutoMemoryExtractionWindowTurnCount) return false

  return normalizedTurnCount % AutoMemoryExtractionWindowTurnCount === 0
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase()
}

function matchesAny(patterns: RegExp[], value: string): boolean {
  return patterns.some((pattern) => pattern.test(value))
}
