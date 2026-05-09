/**
 * 模糊文本匹配引擎。
 *
 * 核心算法源自 @earendil-works/pi-coding-agent edit-diff，已内化为项目自有代码。
 * 不再依赖外部包，可独立演进和测试。
 *
 * 核心思路：
 * 1. normalizeForFuzzyMatch —— 把常见的 Unicode 排版差异（智能引号、特殊空格、
 *    破折号、行尾空白）统一成 ASCII，让 search 和 content 在同一归一化空间比较。
 * 2. fuzzyFindText —— 先精确匹配，找不到才在归一化空间二次尝试，返回精确的
 *    [index, matchLength, usedFuzzyMatch] 供调用方按位置替换。
 * 3. countOccurrencesFuzzy —— 在归一化空间统计出现次数，用于唯一性校验。
 */

/** fuzzyFindText 的返回结构。 */
export interface FuzzyFindResult {
  /** 是否找到匹配。 */
  found: boolean
  /** 匹配在 contentForReplacement 中的起始偏移；found=false 时为 -1。 */
  index: number
  /** 匹配片段的字节长度（在 contentForReplacement 中）。 */
  matchLength: number
  /** 是否使用了模糊匹配（true 时替换发生在归一化空间）。 */
  usedFuzzyMatch: boolean
  /**
   * 执行替换时应操作的内容字符串。
   * - 精确匹配时等于原始 content。
   * - 模糊匹配时等于 normalizeForFuzzyMatch(content)，因为 index/matchLength 在归一化空间计算。
   */
  contentForReplacement: string
}

/**
 * 归一化文本以做模糊匹配。
 *
 * 变换步骤（与 pi-coding-agent edit-diff.js normalizeForFuzzyMatch 完全对齐）：
 * 1. NFKC Unicode 归一化（全角字母 → 半角，连字 → 分解等）
 * 2. 每行 trimEnd（去行尾空白）
 * 3. 智能单引号 → ASCII 单引号 '
 * 4. 智能双引号 → ASCII 双引号 "
 * 5. Unicode 破折号/连字符 → ASCII 连字符 -
 * 6. 特殊 Unicode 空格 → 普通空格
 */
export function normalizeForFuzzyMatch(text: string): string {
  return text
    .normalize('NFKC')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2010\u2011\u2012\u2013\u2014\u2015\u2212]/g, '-')
    .replace(/[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/g, ' ')
}

/**
 * 在 content 中查找 oldText。
 *
 * 流程：
 * 1. 精确 indexOf —— 最快路径，找到就返回。
 * 2. 归一化 indexOf —— 对 content 和 oldText 都做 normalizeForFuzzyMatch，
 *    再精确匹配。找到时 contentForReplacement 是归一化后的字符串，
 *    后续替换操作在归一化空间进行。
 * 3. 都找不到 —— found:false。
 */
export function fuzzyFindText(content: string, oldText: string): FuzzyFindResult {
  // 1. 精确匹配
  const exactIndex = content.indexOf(oldText)
  if (exactIndex !== -1) {
    return {
      found: true,
      index: exactIndex,
      matchLength: oldText.length,
      usedFuzzyMatch: false,
      contentForReplacement: content,
    }
  }

  // 2. 归一化空间匹配
  const fuzzyContent = normalizeForFuzzyMatch(content)
  const fuzzyOldText = normalizeForFuzzyMatch(oldText)
  const fuzzyIndex = fuzzyContent.indexOf(fuzzyOldText)

  if (fuzzyIndex === -1) {
    return {
      found: false,
      index: -1,
      matchLength: 0,
      usedFuzzyMatch: false,
      contentForReplacement: content,
    }
  }

  return {
    found: true,
    index: fuzzyIndex,
    matchLength: fuzzyOldText.length,
    usedFuzzyMatch: true,
    contentForReplacement: fuzzyContent,
  }
}

/**
 * 统计 oldText 在 content 中出现的次数（在归一化空间计算）。
 *
 * 唯一性校验时使用：如果归一化后出现多次，说明 oldText 不够精确，
 * 需要提供更多上下文。
 */
export function countOccurrencesFuzzy(content: string, oldText: string): number {
  const fuzzyContent = normalizeForFuzzyMatch(content)
  const fuzzyOldText = normalizeForFuzzyMatch(oldText)
  return fuzzyContent.split(fuzzyOldText).length - 1
}

/**
 * 拆出 UTF-8 BOM；写回时可以保留原文件风格。
 */
export function stripBom(content: string): { bom: string; text: string } {
  return content.startsWith('\uFEFF')
    ? { bom: '\uFEFF', text: content.slice(1) }
    : { bom: '', text: content }
}

/**
 * 判断文件主要换行风格，默认使用 LF。
 */
export function detectLineEnding(content: string): '\n' | '\r\n' {
  const crlfIndex = content.indexOf('\r\n')
  const lfIndex = content.indexOf('\n')
  if (lfIndex === -1 || crlfIndex === -1) return '\n'
  return crlfIndex <= lfIndex ? '\r\n' : '\n'
}

/**
 * 把 CRLF/CR 都归一化成 LF。
 */
export function normalizeToLf(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

/**
 * 把 LF 换行写回目标格式（CRLF 或 LF）。
 */
export function restoreLineEndings(text: string, ending: '\n' | '\r\n'): string {
  return ending === '\r\n' ? text.replace(/\n/g, '\r\n') : text
}
