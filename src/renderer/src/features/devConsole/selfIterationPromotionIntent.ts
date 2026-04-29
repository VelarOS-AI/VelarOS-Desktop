const SELF_ITERATION_PROMOTION_MARKER = 'SELF_ITERATION_PROMOTION_INTENT:'

export interface SelfIterationPromotionIntent {
  ready: boolean
  reason: string
}

export const SELF_ITERATION_PROMOTION_INTENT_INSTRUCTION = [
  'Promotion intent:',
  `- Only when the isolated target branch is verified and ready to merge into the control app, end the final response with one line exactly like: ${SELF_ITERATION_PROMOTION_MARKER} {"ready":true,"reason":"brief reason"}`,
  `- If more iteration is needed, do not include ${SELF_ITERATION_PROMOTION_MARKER}; continue explaining the next target-branch work instead.`,
].join('\n')

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export function extractSelfIterationPromotionIntent(
  text: string
): SelfIterationPromotionIntent | null {
  const line = text
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .find((entry) => entry.startsWith(SELF_ITERATION_PROMOTION_MARKER))

  if (!line) {
    return null
  }

  const rawJson = line.slice(SELF_ITERATION_PROMOTION_MARKER.length).trim()
  if (!rawJson) {
    return null
  }

  try {
    const parsed: unknown = JSON.parse(rawJson)
    if (!isRecord(parsed) || parsed.ready !== true) {
      return null
    }

    const reason = typeof parsed.reason === 'string' ? parsed.reason.trim() : ''
    return {
      ready: true,
      reason: reason || 'Model requested promotion after target verification.',
    }
  } catch {
    return null
  }
}

export { SELF_ITERATION_PROMOTION_MARKER }
