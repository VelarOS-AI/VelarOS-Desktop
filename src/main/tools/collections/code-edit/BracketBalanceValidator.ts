/**
 * 括号平衡校验器。
 *
 * 三层结构：
 *   1. countBrackets(content)           —— 通用纯计数，不假设任何语言语法
 *   2. countBracketsSkipStrings(...)    —— C-style 语言增强（JS/TS/Java/C/C++/Rust/Go 等），
 *                                          跳过 // /**  单双引号字符串和模板字面量
 *   3. countBracketsSkipPython(...)     —— Python 增强，跳过 # 行注释、三引号块和普通引号字符串
 *
 * validateBracketBalance(content, path) 根据文件扩展名自动选择策略。
 * 没有命中任何增强策略时回退到通用计数，永远不会报 "不支持" 错误。
 */

// ---------------------------------------------------------------------------
// 通用层：纯括号计数，不跳过任何语法结构
// ---------------------------------------------------------------------------

interface BracketCounts {
  curly: number
  paren: number
  square: number
}

/**
 * 最基础的括号计数——逐字符统计 {} () []。
 * 不区分是否在字符串/注释内，可能对含有字面量括号的代码产生误报，
 * 但对于截断/残缺代码仍能给出有意义的不平衡提示。
 */
function countBrackets(content: string): BracketCounts {
  let curly = 0
  let paren = 0
  let square = 0
  for (const ch of content) {
    if (ch === '{') curly++
    else if (ch === '}') curly--
    else if (ch === '(') paren++
    else if (ch === ')') paren--
    else if (ch === '[') square++
    else if (ch === ']') square--
  }
  return { curly, paren, square }
}

// ---------------------------------------------------------------------------
// C-style 增强层：适用于 JS / TS / Java / C / C++ / Rust / Go / Swift 等
// ---------------------------------------------------------------------------

/**
 * 跳过 C-style 语言的字符串和注释后再计数括号。
 *
 * 处理的语法结构：
 *   - // 行注释
 *   - /* … * / 块注释
 *   - '…' 单引号字符串（含 \\ 转义）
 *   - "…" 双引号字符串（含 \\ 转义）
 *   - `…` 模板字符串（JS/TS，含嵌套 ${…}）
 */
function countBracketsSkipCStyle(content: string): BracketCounts {
  let curly = 0
  let paren = 0
  let square = 0
  let i = 0
  const n = content.length

  let inSingleQuote = false
  let inDoubleQuote = false
  let inTemplate = 0
  let inLineComment = false
  let inBlockComment = false

  while (i < n) {
    const ch = content[i]
    const next = content[i + 1] ?? ''

    if (inLineComment) {
      if (ch === '\n') inLineComment = false
      i++; continue
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') { inBlockComment = false; i++ }
      i++; continue
    }
    if (!inSingleQuote && !inDoubleQuote && inTemplate === 0) {
      if (ch === '/' && next === '/') { inLineComment = true; i += 2; continue }
      if (ch === '/' && next === '*') { inBlockComment = true; i += 2; continue }
    }

    // 转义字符
    if (ch === '\\' && (inSingleQuote || inDoubleQuote || inTemplate > 0)) {
      i += 2; continue
    }

    if (!inDoubleQuote && inTemplate === 0 && ch === "'") {
      inSingleQuote = !inSingleQuote; i++; continue
    }
    if (!inSingleQuote && inTemplate === 0 && ch === '"') {
      inDoubleQuote = !inDoubleQuote; i++; continue
    }
    if (inSingleQuote || inDoubleQuote) { i++; continue }

    // 模板字符串（JS/TS）
    if (ch === '`') {
      if (inTemplate > 0) inTemplate--; else inTemplate++
      i++; continue
    }
    if (inTemplate > 0 && ch === '$' && next === '{') {
      curly++; i += 2; continue
    }
    if (inTemplate > 0) { i++; continue }

    if (ch === '{') curly++
    else if (ch === '}') curly--
    else if (ch === '(') paren++
    else if (ch === ')') paren--
    else if (ch === '[') square++
    else if (ch === ']') square--
    i++
  }

  return { curly, paren, square }
}

// ---------------------------------------------------------------------------
// Python 增强层
// ---------------------------------------------------------------------------

/**
 * 跳过 Python 特有语法结构后再计数括号。
 *
 * 处理的语法结构：
 *   - # 行注释
 *   - """…""" / '''…''' 三引号字符串块
 *   - "…" / '…' 单行字符串（含 \\ 转义）
 *
 * Python 不用 {}  区分代码块，括号不平衡同样能提示截断。
 */
function countBracketsSkipPython(content: string): BracketCounts {
  let curly = 0
  let paren = 0
  let square = 0
  let i = 0
  const n = content.length

  while (i < n) {
    const ch = content[i]

    // # 行注释
    if (ch === '#') {
      while (i < n && content[i] !== '\n') i++
      continue
    }

    // 三引号块 """ 或 '''
    const triple = content.slice(i, i + 3)
    if (triple === '"""' || triple === "'''") {
      const quote = triple
      i += 3
      while (i < n) {
        if (content.slice(i, i + 3) === quote) { i += 3; break }
        if (content[i] === '\\') i++
        i++
      }
      continue
    }

    // 单引号/双引号字符串
    if (ch === '"' || ch === "'") {
      const q = ch
      i++
      while (i < n && content[i] !== q) {
        if (content[i] === '\\') i++
        i++
      }
      i++; continue
    }

    if (ch === '{') curly++
    else if (ch === '}') curly--
    else if (ch === '(') paren++
    else if (ch === ')') paren--
    else if (ch === '[') square++
    else if (ch === ']') square--
    i++
  }

  return { curly, paren, square }
}

// ---------------------------------------------------------------------------
// 策略选择 + 统一校验入口
// ---------------------------------------------------------------------------

/** 根据文件扩展名选择合适的计数策略。 */
function selectStrategy(
  path: string
): (content: string) => BracketCounts {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''

  const cStyleExts = new Set([
    'js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'mts', 'cts',
    'java', 'kt', 'kts',           // JVM
    'c', 'cpp', 'cc', 'cxx', 'h', 'hpp', // C/C++
    'cs',                          // C#
    'rs',                          // Rust
    'go',                          // Go
    'swift',                       // Swift
    'scala',                       // Scala
    'dart',                        // Dart
    'php',                         // PHP
  ])

  const pythonExts = new Set(['py', 'pyw', 'pyi'])

  if (cStyleExts.has(ext)) return countBracketsSkipCStyle
  if (pythonExts.has(ext)) return countBracketsSkipPython
  // 其他语言或未知扩展名 → 通用纯计数（不会报错，只是误报率略高）
  return countBrackets
}

/**
 * 对 newContent 做括号平衡校验，按 path 的扩展名选择语言策略。
 *
 * @returns null 表示通过；非 null 为描述不平衡的错误字符串。
 */
function validateBracketBalance(content: string, path: string): string | null {
  const count = selectStrategy(path)(content)

  if (count.curly !== 0)
    return `括号不平衡：'{}' 差值为 ${count.curly > 0 ? '+' : ''}${count.curly}`
  if (count.paren !== 0)
    return `括号不平衡：'()' 差值为 ${count.paren > 0 ? '+' : ''}${count.paren}`
  if (count.square !== 0)
    return `括号不平衡：'[]' 差值为 ${count.square > 0 ? '+' : ''}${count.square}`

  return null
}

export { validateBracketBalance, countBrackets, countBracketsSkipCStyle, countBracketsSkipPython }
