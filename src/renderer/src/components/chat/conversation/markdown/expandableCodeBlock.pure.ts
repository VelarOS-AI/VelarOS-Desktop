export const EXPANDABLE_CODE_BLOCK_INITIAL_VISIBLE_LINES = 12
export const EXPANDABLE_CODE_BLOCK_LINE_INCREMENT = 18

export function countCodeBlockLines(code: string): number {
  const normalized = code.replace(/\r\n|\r/gu, '\n').replace(/\n+$/u, '')

  if (!normalized) {
    return 1
  }

  return normalized.split('\n').length
}

export function shouldCollapseCodeBlock({
  totalLines,
  visibleLines,
}: {
  totalLines: number
  visibleLines: number
}): boolean {
  return totalLines > visibleLines
}

export function shouldShowCodeBlockCollapseButton({
  totalLines,
  visibleLines,
}: {
  totalLines: number
  visibleLines: number
}): boolean {
  return totalLines > EXPANDABLE_CODE_BLOCK_INITIAL_VISIBLE_LINES && visibleLines >= totalLines
}

export function getNextVisibleCodeBlockLines({
  totalLines,
  visibleLines,
  increment = EXPANDABLE_CODE_BLOCK_LINE_INCREMENT,
}: {
  totalLines: number
  visibleLines: number
  increment?: number
}): number {
  return Math.min(totalLines, Math.max(visibleLines, 0) + Math.max(increment, 1))
}
