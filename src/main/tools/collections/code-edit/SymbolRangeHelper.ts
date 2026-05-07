function findSymbolRange(
  lines: string[],
  symbolName: string
): { startLine: number; endLine: number } | null {
  const e = symbolName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

  const patterns = [
    new RegExp(`^\\s*(?:export\\s+)?(?:default\\s+)?(?:async\\s+)?function\\s+${e}\\s*[(<]`),
    new RegExp(`^\\s*(?:export\\s+)?(?:const|let|var)\\s+${e}\\s*[=:<]`),
    new RegExp(`^\\s*(?:export\\s+)?(?:default\\s+)?class\\s+${e}(?:\\s|<|{|$)`),
    new RegExp(`^\\s*(?:export\\s+)?interface\\s+${e}(?:\\s|<|{|$)`),
    new RegExp(`^\\s*(?:export\\s+)?type\\s+${e}\\s*[=<]`),
    new RegExp(`^\\s+(?:async\\s+)?${e}\\s*[(<]`),
    new RegExp(
      `^\\s+(?:(?:public|private|protected|static|override|abstract|readonly)\\s+)*(?:async\\s+)?${e}\\s*[(<]`
    ),
  ]

  let startLine: number | null = null
  for (let i = 0; i < lines.length; i++) {
    if (patterns.some((p) => p.test(lines[i]))) {
      startLine = i + 1
      break
    }
  }

  if (startLine === null) return null
  const endLine = findBlockEnd(lines, startLine - 1)
  return { startLine, endLine }
}

function findBlockEnd(lines: string[], startIdx: number): number {
  let depth = 0
  let parenDepth = 0
  let typeDepth = 0
  let inReturnType = false
  let hasReturnTypeAnnotation = false
  let returnTypeTokenStarted = false
  let returnTypeObjectDepth = 0
  let inString: string | null = null
  let inTemplateParts = 0
  let blockStarted = false

  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i]
    let j = 0
    while (j < line.length) {
      const ch = line[j]
      const next = line[j + 1] ?? ''

      if (!inString && ch === '/' && next === '/') break

      if (!inString && ch === '/' && next === '*') {
        j += 2
        while (j < line.length - 1) {
          if (line[j] === '*' && line[j + 1] === '/') {
            j += 2
            break
          }
          j++
        }
        continue
      }

      if (inString) {
        if (ch === '\\') {
          j += 2
          continue
        }
        if (inString === '`') {
          if (ch === '$' && next === '{') {
            inTemplateParts++
            j += 2
            continue
          }
          if (inTemplateParts > 0 && ch === '}') {
            inTemplateParts--
            j++
            continue
          }
        }
        if (ch === inString && inTemplateParts === 0) inString = null
        j++
        continue
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        inString = ch
        j++
        continue
      }

      if (!blockStarted) {
        if (ch === '<' && parenDepth === 0) {
          typeDepth++
          j++
          continue
        }
        if (ch === '>' && typeDepth > 0 && parenDepth === 0) {
          typeDepth--
          j++
          continue
        }
        if (typeDepth > 0 && parenDepth === 0) {
          j++
          continue
        }

        if (ch === '(') {
          parenDepth++
          j++
          continue
        }
        if (ch === ')') {
          parenDepth = Math.max(0, parenDepth - 1)
          if (parenDepth === 0) {
            inReturnType = true
            hasReturnTypeAnnotation = false
            returnTypeTokenStarted = false
            returnTypeObjectDepth = 0
          }
          j++
          continue
        }
        if (parenDepth > 0) {
          j++
          continue
        }

        if (inReturnType) {
          if (/\s/.test(ch)) {
            j++
            continue
          }

          if (!hasReturnTypeAnnotation) {
            if (ch === ':') {
              hasReturnTypeAnnotation = true
              j++
              continue
            }
            if (ch === '{') {
              depth++
              blockStarted = true
              j++
              continue
            }
            if (ch === '=' && next === '>') {
              inReturnType = false
              j += 2
              continue
            }
            inReturnType = false
            continue
          }

          if (ch === '<') {
            typeDepth++
            j++
            continue
          }
          if (ch === '>' && typeDepth > 0) {
            typeDepth--
            j++
            continue
          }

          if (ch === '{' && (typeDepth > 0 || !returnTypeTokenStarted)) {
            returnTypeObjectDepth++
            returnTypeTokenStarted = true
            j++
            continue
          }
          if (ch === '}' && returnTypeObjectDepth > 0) {
            returnTypeObjectDepth--
            j++
            continue
          }

          if (typeDepth > 0 || returnTypeObjectDepth > 0) {
            returnTypeTokenStarted = true
            j++
            continue
          }

          if (ch === '{') {
            depth++
            blockStarted = true
            j++
            continue
          }

          if (ch === '=' && next !== '>') {
            inReturnType = false
            j++
            continue
          }
          if (ch === '=' && next === '>') {
            inReturnType = false
            j += 2
            continue
          }

          returnTypeTokenStarted = true
          j++
          continue
        }

        if (ch === '{') {
          depth++
          blockStarted = true
          j++
          continue
        }

        j++
        continue
      }

      if (ch === '{' || ch === '(' || ch === '[') {
        depth++
      } else if (ch === '}' || ch === ')' || ch === ']') {
        depth--
        if (depth <= 0) return i + 1
      }
      j++
    }

    if (!blockStarted && i === startIdx) {
      const t = line.trim()
      if (
        t.endsWith(';') ||
        (!t.endsWith('{') &&
          !t.endsWith('(') &&
          !t.endsWith(',') &&
          !t.endsWith('<') &&
          t.includes('=') &&
          !t.endsWith('=') &&
          !t.includes('=>'))
      ) {
        return i + 1
      }
    }
  }

  return lines.length
}

export { findSymbolRange }
