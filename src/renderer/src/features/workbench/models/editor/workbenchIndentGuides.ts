import type { Text } from '@codemirror/state'

export interface WorkbenchIndentGuideDescriptor {
  /** 0-based, end-exclusive, matching IntelliJ's IndentGuideDescriptor model. */
  startLine: number
  endLine: number
  indentLevel: number
}

const MAX_WORKBENCH_INDENT_GUIDE_COLUMNS = 120

function countLeadingIndentColumns(lineText: string, tabSize: number): number {
  let columns = 0

  for (const char of lineText) {
    if (char === ' ') {
      columns += 1
      continue
    }

    if (char === '\t') {
      columns = (Math.floor(columns / tabSize) + 1) * tabSize
      continue
    }

    break
  }

  return Math.min(columns, MAX_WORKBENCH_INDENT_GUIDE_COLUMNS)
}

function firstNonWhitespaceIndex(lineText: string): number {
  for (let index = 0; index < lineText.length; index += 1) {
    const char = lineText[index]
    if (char !== ' ' && char !== '\t') {
      return index
    }
  }

  return lineText.length
}

function isCommentOnlyLine(textAfterIndent: string): boolean {
  return (
    textAfterIndent.startsWith('//') ||
    textAfterIndent.startsWith('/*') ||
    textAfterIndent.startsWith('*/') ||
    /^\*(?:\s|\/|$)/.test(textAfterIndent)
  )
}

function isClosingConstructLine(textAfterIndent: string): boolean {
  return /^[}\])]/.test(textAfterIndent)
}

function getDocLineText(doc: Text, lineIndex: number): string {
  return doc.line(lineIndex + 1).text
}

function calculateIdeaLineIndents(doc: Text, tabSize: number): number[] {
  const lineIndents: number[] = []

  for (let lineIndex = 0; lineIndex < doc.lines; lineIndex += 1) {
    const lineText = getDocLineText(doc, lineIndex)
    const firstNonWhitespace = firstNonWhitespaceIndex(lineText)
    const textAfterIndent = lineText.slice(firstNonWhitespace)

    lineIndents[lineIndex] =
      firstNonWhitespace === lineText.length || isCommentOnlyLine(textAfterIndent)
        ? -1
        : countLeadingIndentColumns(lineText, tabSize)
  }

  let topIndent = 0
  for (let lineIndex = 0; lineIndex < lineIndents.length; lineIndex += 1) {
    const lineIndent = lineIndents[lineIndex]!
    if (lineIndent >= 0) {
      topIndent = lineIndent
      continue
    }

    const startLine = lineIndex
    while (lineIndex < lineIndents.length && lineIndents[lineIndex]! < 0) {
      lineIndex += 1
    }

    const bottomIndent = lineIndex < lineIndents.length ? lineIndents[lineIndex]! : topIndent
    let deducedIndent = Math.min(topIndent, bottomIndent)

    if (bottomIndent < topIndent && lineIndex < lineIndents.length) {
      const lineText = getDocLineText(doc, lineIndex)
      const textAfterIndent = lineText.slice(firstNonWhitespaceIndex(lineText))
      if (isClosingConstructLine(textAfterIndent)) {
        deducedIndent = topIndent
      }
    }

    for (let blankLine = startLine; blankLine < lineIndex; blankLine += 1) {
      lineIndents[blankLine] = -Math.min(topIndent, deducedIndent)
    }

    lineIndex -= 1
  }

  return lineIndents
}

function hasGuideBodyLine(
  lineIndents: readonly number[],
  indentLevel: number,
  startLine: number,
  endLine: number
): boolean {
  for (let lineIndex = startLine; lineIndex < endLine; lineIndex += 1) {
    if (Math.abs(lineIndents[lineIndex]!) !== indentLevel) {
      return true
    }
  }

  return false
}

function createGuideDescriptor(
  lineIndents: readonly number[],
  indentLevel: number,
  startLine: number,
  endLine: number
): WorkbenchIndentGuideDescriptor {
  let normalizedStartLine = startLine
  while (normalizedStartLine > 0 && lineIndents[normalizedStartLine]! < 0) {
    normalizedStartLine -= 1
  }

  return {
    indentLevel,
    startLine: normalizedStartLine,
    endLine,
  }
}

export function buildWorkbenchIdeaIndentGuideDescriptors(
  doc: Text,
  tabSize: number
): WorkbenchIndentGuideDescriptor[] {
  if (doc.length === 0) {
    return []
  }

  const lineIndents = calculateIdeaLineIndents(doc, tabSize)
  const lines: number[] = [0]
  const indents: number[] = [0]
  const descriptors: WorkbenchIndentGuideDescriptor[] = []

  for (let lineIndex = 1; lineIndex < lineIndents.length; lineIndex += 1) {
    const currentIndent = Math.abs(lineIndents[lineIndex]!)

    while (indents.length > 0 && currentIndent <= indents[indents.length - 1]!) {
      const indentLevel = indents.pop()!
      const startLine = lines.pop()!
      if (indentLevel > 0 && hasGuideBodyLine(lineIndents, indentLevel, startLine, lineIndex)) {
        descriptors.push(createGuideDescriptor(lineIndents, indentLevel, startLine, lineIndex))
      }
    }

    const previousLine = lineIndex - 1
    const previousIndent = Math.abs(lineIndents[previousLine]!)
    if (currentIndent - previousIndent > 1) {
      lines.push(previousLine)
      indents.push(previousIndent)
    }
  }

  while (indents.length > 0) {
    const indentLevel = indents.pop()!
    const startLine = lines.pop()!
    if (indentLevel > 0) {
      descriptors.push(
        createGuideDescriptor(lineIndents, indentLevel, startLine, lineIndents.length)
      )
    }
  }

  return descriptors
}

export function buildWorkbenchIdeaIndentGuideColumns(
  doc: Text,
  tabSize: number
): Map<number, number[]> {
  const columnsByLine = new Map<number, number[]>()

  for (const descriptor of buildWorkbenchIdeaIndentGuideDescriptors(doc, tabSize)) {
    for (let lineIndex = descriptor.startLine + 1; lineIndex < descriptor.endLine; lineIndex += 1) {
      const lineNumber = lineIndex + 1
      const columns = columnsByLine.get(lineNumber) ?? []
      if (!columns.includes(descriptor.indentLevel)) {
        columns.push(descriptor.indentLevel)
      }
      columnsByLine.set(lineNumber, columns)
    }
  }

  for (const columns of columnsByLine.values()) {
    columns.sort((a, b) => a - b)
  }

  return columnsByLine
}
