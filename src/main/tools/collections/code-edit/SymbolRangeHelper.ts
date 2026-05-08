/** 在源码行中定位指定符号的起止行。 */
function findSymbolRange(
  lines: string[],
  symbolName: string
): { startLine: number; endLine: number } | null {
  // symbolName 进入正则前必须转义，避免特殊字符破坏匹配。
  const e = symbolName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

  // 覆盖常见顶层声明、类/接口/type，以及类方法写法。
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
    // 找到第一个声明匹配点作为符号起始行。
    if (patterns.some((p) => p.test(lines[i]))) {
      startLine = i + 1
      break
    }
  }

  if (startLine === null) return null
  // 起始行确定后，用括号/字符串状态机寻找块结束行。
  const endLine = findBlockEnd(lines, startLine - 1)
  return { startLine, endLine }
}

/** 从起始行开始，根据括号平衡推断声明代码块结束行。 */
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

      // 单行注释后面的括号不参与计数。
      if (!inString && ch === '/' && next === '/') break

      // 跳过当前行内的块注释内容。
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
        // 字符串转义字符会吞掉下一个字符。
        if (ch === '\\') {
          j += 2
          continue
        }
        if (inString === '`') {
          // 模板字符串中的 ${...} 需要单独计数，避免遇到 } 就误判字符串结束。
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
        // 进入字符串后，括号计数暂停。
        inString = ch
        j++
        continue
      }

      if (!blockStarted) {
        // 声明头中的泛型 <T> 不算代码块。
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

        // 函数参数列表结束前的括号不代表块结束。
        if (ch === '(') {
          parenDepth++
          j++
          continue
        }
        if (ch === ')') {
          parenDepth = Math.max(0, parenDepth - 1)
          if (parenDepth === 0) {
            // 参数列表结束后，可能还有返回类型或箭头函数。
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
          // 跳过返回类型开始前的空白。
          if (/\s/.test(ch)) {
            j++
            continue
          }

          if (!hasReturnTypeAnnotation) {
            // : 表示开始返回类型；{ 表示没有返回类型直接进入函数体。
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

          // 返回类型中的泛型或对象类型花括号不应启动函数体。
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
            // 走到这里的 { 才是真正的代码块开始。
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
        // 块开始后统一用 depth 跟踪括号/方括号/花括号平衡。
        depth++
      } else if (ch === '}' || ch === ')' || ch === ']') {
        depth--
        // depth 回到 0 表示整个声明块结束。
        if (depth <= 0) return i + 1
      }
      j++
    }

    if (!blockStarted && i === startIdx) {
      const t = line.trim()
      // 单行变量/type/export 这类声明没有代码块，起始行就是结束行。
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
