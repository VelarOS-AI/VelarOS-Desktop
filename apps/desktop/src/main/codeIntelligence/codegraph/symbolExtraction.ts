import { isNotNull } from '@velaros-ai/core'
const DECLARED_SYMBOL_PATTERNS = [
  /^\s*export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/m,
  /^\s*export\s+const\s+([A-Za-z_$][\w$]*)\s*=/m,
  /^\s*export\s+class\s+([A-Za-z_$][\w$]*)/m,
  /^\s*export\s+interface\s+([A-Za-z_$][\w$]*)/m,
  /^\s*export\s+type\s+([A-Za-z_$][\w$]*)/m,
  /^\s*export\s+enum\s+([A-Za-z_$][\w$]*)/m,
  /^\s*(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/m,
  /^\s*class\s+([A-Za-z_$][\w$]*)/m,
  /^\s*interface\s+([A-Za-z_$][\w$]*)/m,
  /^\s*type\s+([A-Za-z_$][\w$]*)\s*=/m,
  /^\s*enum\s+([A-Za-z_$][\w$]*)/m,
]

/** 从源码中提取可搜索的顶层符号名（用于 CodeGraph query）。 */
export function extractDeclaredSymbolNames(content: string): string[] {
  const names = new Set<string>()
  for (const line of content.split('\n')) {
    for (const pattern of DECLARED_SYMBOL_PATTERNS) {
      const match = line.match(pattern)
      if (match?.[1]) {
        names.add(match[1])
      }
    }
  }
  return [...names]
}

/** 按 1-based 行列取光标处的标识符。 */
export function extractIdentifierAtPosition(
  content: string,
  line: number,
  column: number
): string {
  const lines = content.split('\n')
  const row = lines[Math.min(Math.max(1, line), lines.length) - 1] ?? ''
  const col = Math.max(0, column - 1)

  const pattern = /[A-Za-z_$][\w$]*/g
  let match: Nullable<RegExpExecArray>
  let lastBefore = ''

  while (isNotNull((match = pattern.exec(row)))) {
    const start = match.index
    const end = start + match[0].length
    if (col >= start && col <= end) return match[0]
    if (col >= start) {
      lastBefore = match[0]
    }
  }

  return lastBefore
}
