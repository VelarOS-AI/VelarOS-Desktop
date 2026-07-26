/** 按字符数截断网页文本，并标记被裁剪的内容。 */
function truncateText(input: string, maxChars: number): string {
  if (maxChars <= 0) return ''
  if (input.length <= maxChars) return input
  if (maxChars <= 1) return '…'
  return `${input.slice(0, maxChars - 1)}…`
}

/** 压缩网页内容里的多余空白。 */
function normalizeSnippet(input: string): string {
  return input.replaceAll(/\s+/g, ' ').trim()
}

export { normalizeSnippet, truncateText }
