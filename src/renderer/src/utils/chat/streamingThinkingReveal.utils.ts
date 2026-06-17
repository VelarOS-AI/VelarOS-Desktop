export const STREAMING_THINKING_REVEAL_INTERVAL_MS = 12
export const STREAMING_THINKING_REVEAL_STEP_CHARACTERS = 1

export function resolveStreamingThinkingRevealStepCharacters(backlogCharacters: number): number {
  if (backlogCharacters <= 96) return STREAMING_THINKING_REVEAL_STEP_CHARACTERS
  if (backlogCharacters <= 512) return Math.min(4, backlogCharacters)
  if (backlogCharacters <= 2048) return Math.min(12, backlogCharacters)
  if (backlogCharacters <= 8192) return Math.min(32, backlogCharacters)
  return Math.min(64, backlogCharacters)
}

function takeLeadingCharacters(text: string, count: number): string {
  return Array.from(text).slice(0, Math.max(0, count)).join('')
}

function findCommonPrefixText(left: string, right: string): string {
  const leftCharacters = Array.from(left)
  const rightCharacters = Array.from(right)
  const prefixCharacters: string[] = []

  for (let index = 0; index < leftCharacters.length; index += 1) {
    if (leftCharacters[index] !== rightCharacters[index]) break
    prefixCharacters.push(leftCharacters[index] ?? '')
  }

  return prefixCharacters.join('')
}

export function alignStreamingThinkingRevealText(currentText: string, targetText: string): string {
  if (!currentText || targetText.startsWith(currentText)) return currentText

  return findCommonPrefixText(currentText, targetText)
}

export function takeNextStreamingThinkingRevealText(
  currentText: string,
  targetText: string,
  stepCharacters?: number
): string {
  const alignedText = alignStreamingThinkingRevealText(currentText, targetText)
  if (alignedText === targetText) return alignedText

  const remainingText = targetText.slice(alignedText.length)
  const remainingCharacters = Array.from(remainingText)
  const step = stepCharacters ?? resolveStreamingThinkingRevealStepCharacters(remainingCharacters.length)
  const nextText = takeLeadingCharacters(remainingText, step)

  return `${alignedText}${nextText}`
}
