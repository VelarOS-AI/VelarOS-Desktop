import { resolveStreamingRevealStepCharacters } from './streamingRevealPacing.utils'

export const STREAMING_REVEAL_INTERVAL_MS = 12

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

export function alignStreamingRevealText(currentText: string, targetText: string): string {
  if (!currentText || targetText.startsWith(currentText)) return currentText

  return findCommonPrefixText(currentText, targetText)
}

export function takeNextStreamingRevealText(
  currentText: string,
  targetText: string,
  stepCharacters?: number
): string {
  const alignedText = alignStreamingRevealText(currentText, targetText)
  if (alignedText === targetText) return alignedText

  const remainingText = targetText.slice(alignedText.length)
  const remainingCharacters = Array.from(remainingText)
  const step = stepCharacters ?? resolveStreamingRevealStepCharacters(remainingCharacters.length)
  const nextText = takeLeadingCharacters(remainingText, step)

  return `${alignedText}${nextText}`
}
