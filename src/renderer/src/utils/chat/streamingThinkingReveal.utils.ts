export const STREAMING_THINKING_REVEAL_INTERVAL_MS = 12
export const STREAMING_THINKING_REVEAL_STEP_CHARACTERS = 1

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
  stepCharacters = STREAMING_THINKING_REVEAL_STEP_CHARACTERS
): string {
  const alignedText = alignStreamingThinkingRevealText(currentText, targetText)
  if (alignedText === targetText) return alignedText

  const remainingText = targetText.slice(alignedText.length)
  const nextText = takeLeadingCharacters(remainingText, stepCharacters)

  return `${alignedText}${nextText}`
}
