/**
 * SymbolRangeHelper — 按语言路由的符号范围定位器。
 *
 * 设计原则：
 *   1. 通用层 —— 只依赖括号平衡，任意语言都能用，结果可能不精确
 *   2. C-style 增强 —— JS / TS / Java / C / C++ / Rust / Go / Swift 等
 *      声明关键词 + 括号状态机，含模板字面量跳过
 *   3. Python 增强 —— def / class 关键词 + 缩进块检测
 *
 * findSymbolRange(lines, symbolName, filePath?) 根据文件扩展名选择策略。
 * filePath 省略时回退到通用层。
 */

// ---------------------------------------------------------------------------
// 语言路由
// ---------------------------------------------------------------------------

const CSTYLE_EXTS = new Set([
  'ts', 'tsx', 'js', 'jsx', 'mts', 'mjs', 'cjs', 'cts',
  'java', 'c', 'cpp', 'cc', 'cxx', 'cs', 'rs', 'go', 'swift', 'kt', 'kts',
  'scala', 'groovy', 'php', 'dart',
])

function getExtension(filePath?: string): string {
  if (!filePath) return ''
  const dot = filePath.lastIndexOf('.')
  return dot >= 0 ? filePath.slice(dot + 1).toLowerCase() : ''
}

// ---------------------------------------------------------------------------
// 公共入口
// ---------------------------------------------------------------------------

/**
 * 在源码行中定位指定符号的起止行。
 * @param lines      文件行数组（split('\n') 的结果）
 * @param symbolName 目标符号名
 * @param filePath   可选的文件路径；用于选择语言策略
 */
function findSymbolRange(
  lines: string[],
  symbolName: string,
  filePath?: string
): { startLine: number; endLine: number } | null {
  const ext = getExtension(filePath)
  if (ext === 'py') return findSymbolRangePython(lines, symbolName)
  if (CSTYLE_EXTS.has(ext)) return findSymbolRangeCStyle(lines, symbolName)
  // 通用 fallback：声明行用宽松匹配，块尾用纯括号平衡
  return findSymbolRangeGeneric(lines, symbolName)
}

// ---------------------------------------------------------------------------
// C-style 层：JS / TS / Java / C++ / Rust / Go 等
// ---------------------------------------------------------------------------

function findSymbolRangeCStyle(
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
    // Java / C# / Rust / Go 风格：访问修饰符 + 函数名
    new RegExp(
      `^\\s*(?:(?:public|private|protected|static|override|abstract|readonly|final|synchronized|async|unsafe|pub)\\s+)*(?:\\w+\\s+)?${e}\\s*[(<]`
    ),
    // 类成员方法（缩进）
    new RegExp(`^\\s+(?:async\\s+)?${e}\\s*[(<]`),
  ]

  let startLine: number | null = null
  for (let i = 0; i < lines.length; i++) {
    if (patterns.some((p) => p.test(lines[i]))) {
      startLine = i + 1
      break
    }
  }
  if (startLine === null) return null

  const endLine = findBlockEndCStyle(lines, startLine - 1)
  return { startLine, endLine }
}

/** C-style 括号状态机：跳过注释、字符串、模板字面量后用 {} 平衡找块尾。 */
function findBlockEndCStyle(lines: string[], startIdx: number): number {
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
          if (line[j] === '*' && line[j + 1] === '/') { j += 2; break }
          j++
        }
        continue
      }

      if (inString) {
        if (ch === '\\') { j += 2; continue }
        if (ch === inString) {
          if (inString === '`') { inTemplateParts--; inString = null }
          else inString = null
        } else if (inString === '`' && ch === '$' && next === '{') {
          depth++; j += 2; continue
        }
        j++; continue
      }

      if (ch === '"' || ch === "'") { inString = ch; j++; continue }
      if (ch === '`') { inString = '`'; inTemplateParts++; j++; continue }

      // 返回类型注解检测（TS 专用，其他 C-style 语言不影响逻辑）
      if (!blockStarted && parenDepth === 0 && typeDepth === 0) {
        if (ch === ':' && !inReturnType) {
          inReturnType = true
          hasReturnTypeAnnotation = true
          returnTypeTokenStarted = false
          returnTypeObjectDepth = 0
          j++; continue
        }
        if (inReturnType) {
          if (ch === '{') { returnTypeObjectDepth++; j++; continue }
          if (ch === '}' && returnTypeObjectDepth > 0) {
            returnTypeObjectDepth--
            if (returnTypeObjectDepth === 0) inReturnType = false
            j++; continue
          }
          if (ch === '<') { typeDepth++; j++; continue }
          if (ch === '>') { typeDepth > 0 && typeDepth--; j++; continue }
          if (returnTypeObjectDepth === 0 && typeDepth === 0) {
            if (!returnTypeTokenStarted && /\w/.test(ch)) returnTypeTokenStarted = true
            if (returnTypeTokenStarted && (ch === '{' || ch === '(')) {
              inReturnType = false
            } else if (ch === '{') {
              inReturnType = false
            }
          }
          if (inReturnType) { j++; continue }
        }
      }

      if (ch === '<' && !blockStarted && parenDepth === 0) { typeDepth++; j++; continue }
      if (ch === '>' && typeDepth > 0 && !blockStarted) { typeDepth--; j++; continue }
      if (ch === '(') { parenDepth++; j++; continue }
      if (ch === ')') { parenDepth > 0 && parenDepth--; j++; continue }

      if (ch === '{' && parenDepth === 0 && typeDepth === 0) {
        if (hasReturnTypeAnnotation && !blockStarted && returnTypeObjectDepth > 0) {
          returnTypeObjectDepth--
          if (returnTypeObjectDepth === 0) inReturnType = false
          j++; continue
        }
        depth++
        blockStarted = true
        j++; continue
      }
      if (ch === '}' && parenDepth === 0) {
        depth--
        if (blockStarted && depth === 0) return i + 1
      }
      j++
    }

    // 单行 type alias / interface 无块体
    if (!blockStarted && i === startIdx) {
      const trimmed = line.trim()
      if (trimmed.endsWith(';') || (trimmed.includes('=') && !trimmed.endsWith('=') && !trimmed.includes('=>'))) {
        return i + 1
      }
    }
  }

  return lines.length
}

// ---------------------------------------------------------------------------
// Python 层：def / class + 缩进块检测
// ---------------------------------------------------------------------------

function findSymbolRangePython(
  lines: string[],
  symbolName: string
): { startLine: number; endLine: number } | null {
  const e = symbolName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const patterns = [
    new RegExp(`^(\\s*)(?:async\\s+)?def\\s+${e}\\s*\\(`),
    new RegExp(`^(\\s*)class\\s+${e}(?:\\s|\\(|:|$)`),
  ]

  let startLine: number | null = null
  let baseIndent = 0

  for (let i = 0; i < lines.length; i++) {
    for (const p of patterns) {
      const m = p.exec(lines[i])
      if (m) {
        startLine = i + 1
        baseIndent = m[1].length
        break
      }
    }
    if (startLine !== null) break
  }
  if (startLine === null) return null

  // 找 def/class 行之后，缩进比 baseIndent 大的连续块
  let endLine = startLine
  for (let i = startLine; i < lines.length; i++) {
    const raw = lines[i]
    const trimmed = raw.trimStart()
    if (trimmed === '' || trimmed.startsWith('#')) {
      // 空行和注释行不中断块，但也不更新 endLine
      continue
    }
    const indent = raw.length - trimmed.length
    if (indent > baseIndent) {
      endLine = i + 1
    } else {
      // 缩进回退到 baseIndent 或更浅，块结束
      break
    }
  }

  return { startLine, endLine }
}

// ---------------------------------------------------------------------------
// 通用 fallback 层：宽松关键词匹配 + 纯括号平衡
// ---------------------------------------------------------------------------

function findSymbolRangeGeneric(
  lines: string[],
  symbolName: string
): { startLine: number; endLine: number } | null {
  const e = symbolName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // 宽松匹配：行内出现符号名后跟空白/括号/等号即视为声明
  const pattern = new RegExp(`(?:^|\\s)${e}\\s*[({=:<]`)

  let startLine: number | null = null
  for (let i = 0; i < lines.length; i++) {
    if (pattern.test(lines[i])) {
      startLine = i + 1
      break
    }
  }
  if (startLine === null) return null

  const endLine = findBlockEndGeneric(lines, startLine - 1)
  return { startLine, endLine }
}

/** 通用块尾检测：纯 {} 括号平衡，不跳过任何语法结构。 */
function findBlockEndGeneric(lines: string[], startIdx: number): number {
  let depth = 0
  let blockStarted = false

  for (let i = startIdx; i < lines.length; i++) {
    for (const ch of lines[i]) {
      if (ch === '{') { depth++; blockStarted = true }
      else if (ch === '}') {
        depth--
        if (blockStarted && depth === 0) return i + 1
      }
    }
  }

  return lines.length
}

export { findSymbolRange }
