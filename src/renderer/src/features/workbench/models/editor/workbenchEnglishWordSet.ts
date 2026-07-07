/**
 * workbench 标识符拼写检查的英文词表查询。
 * 词表资产由 google-10000-english-no-swears 生成（MIT，约一万常用词）。
 * 重新生成：bun scripts/maintenance/generate-workbench-english-word-set.mjs
 */
import workbenchEnglishWordsRaw from './workbenchEnglishWords.txt?raw'

export const WORKBENCH_ENGLISH_WORD_SET = new Set<string>(
  workbenchEnglishWordsRaw
    .split(/\r?\n/u)
    .map((word) => word.trim().toLowerCase())
    .filter((word) => !word.isEmpty)
)

export function isWorkbenchEnglishWord(word: string): boolean {
  return WORKBENCH_ENGLISH_WORD_SET.has(word.toLowerCase())
}

/** 字段片段是词表单词，或可拆成两个词表单词（例如 workspace）时返回 true。 */
export function isRecognizedEnglishSegment(segment: string): boolean {
  const lower = segment.toLowerCase()
  if (WORKBENCH_ENGLISH_WORD_SET.has(lower)) return true
  if (lower.length < 6) return false

  for (let splitAt = 3; splitAt <= lower.length - 3; splitAt++) {
    const left = lower.slice(0, splitAt)
    const right = lower.slice(splitAt)
    if (WORKBENCH_ENGLISH_WORD_SET.has(left) && WORKBENCH_ENGLISH_WORD_SET.has(right)) return true
  }

  return false
}
