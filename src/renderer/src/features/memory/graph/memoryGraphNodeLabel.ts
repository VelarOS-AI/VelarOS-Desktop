import { nodeRadius } from './buildGraph'
import type { GraphNode } from './types'

export function nodeLabelFontSize(node: GraphNode, sizeFactor: number): number {
  const r = nodeRadius(node) * sizeFactor
  return Math.max(8, Math.min(14, 6.5 + r * 0.32))
}

export function nodeLabelMaxWidth(node: GraphNode, sizeFactor: number): number {
  const r = nodeRadius(node) * sizeFactor
  return Math.max(52, Math.min(240, r * 6.2))
}

export function nodeLabelMaxLines(node: GraphNode): number {
  const r = nodeRadius(node)
  if (r >= 26) return 6
  if (r >= 20) return 5
  if (r >= 14) return 4
  if (r >= 10) return 3
  return 2
}

function estimateCharWidth(char: string, fontSize: number): number {
  const code = char.charCodeAt(0)
  if (code > 127) return fontSize
  if (char === ' ') return fontSize * 0.34
  return fontSize * 0.56
}

/** 按像素宽度预算换行；仅在超出 maxLines 时对最后一行加省略号。 */
export function wrapNodeLabelLines(
  name: string,
  maxWidth: number,
  fontSize: number,
  maxLines: number
): string[] {
  const trimmed = name.trim()
  if (trimmed.isEmpty || maxLines <= 0) return ['']

  const lines: string[] = []
  let index = 0

  while (index < trimmed.length && lines.length < maxLines) {
    let line = ''
    let width = 0

    while (index < trimmed.length) {
      const char = trimmed[index]
      const charWidth = estimateCharWidth(char, fontSize)
      if (line && width + charWidth > maxWidth) break
      line += char
      width += charWidth
      index++
    }

    if (!line && index < trimmed.length) {
      line = trimmed[index]
      index++
    }

    lines.push(line)
  }

  if (index < trimmed.length && lines.length > 0) {
    const last = lines[lines.length - 1]
    lines[lines.length - 1] = `${last.replace(/\s+$/, '').slice(0, Math.max(1, last.length - 1))}…`
  }

  return lines
}

export function nodeLabelLineHeight(fontSize: number): number {
  return fontSize * 1.14
}
