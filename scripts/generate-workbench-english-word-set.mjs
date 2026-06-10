/**
 * Regenerates workbenchEnglishWordSet.ts from google-10000-english-no-swears.
 * Source: https://github.com/first20hours/google-10000-english (MIT)
 */
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const outputPath = path.resolve(
  __dirname,
  '../src/renderer/src/features/workbench/models/editor/workbenchEnglishWordSet.ts'
)

const SOURCE_URL =
  'https://raw.githubusercontent.com/first20hours/google-10000-english/master/google-10000-english-no-swears.txt'

const TS_KEYWORDS = [
  'abstract', 'any', 'as', 'async', 'await', 'boolean', 'break', 'case', 'catch', 'class',
  'const', 'constructor', 'continue', 'debugger', 'declare', 'default', 'delete', 'do', 'else',
  'enum', 'export', 'extends', 'false', 'finally', 'for', 'from', 'function', 'get', 'if',
  'implements', 'import', 'in', 'infer', 'instanceof', 'interface', 'is', 'keyof', 'let',
  'module', 'namespace', 'never', 'new', 'null', 'number', 'object', 'of', 'package', 'private',
  'protected', 'public', 'readonly', 'return', 'satisfies', 'set', 'static', 'string', 'super',
  'switch', 'symbol', 'this', 'throw', 'true', 'try', 'type', 'typeof', 'undefined', 'unique',
  'unknown', 'using', 'var', 'void', 'while', 'with', 'yield',
]

const response = await fetch(SOURCE_URL)
if (!response.ok) {
  throw new Error(`Failed to fetch word list: ${response.status}`)
}

const words = (await response.text())
  .trim()
  .split('\n')
  .map((word) => word.trim().toLowerCase())
  .filter((word) => word.length >= 2)

const allWords = [...new Set([...words, ...TS_KEYWORDS])].sort()

const lines = allWords.map((word) => `  '${word.replace(/'/g, "\\'")}',`).join('\n')

const content = `/**
 * Compact English word set for workbench identifier spell-check.
 * Auto-generated from google-10000-english-no-swears (MIT, ~10k common words).
 * Regenerate: bun scripts/generate-workbench-english-word-set.mjs
 */
export const WORKBENCH_ENGLISH_WORD_SET = new Set<string>([
${lines}
])

export function isWorkbenchEnglishWord(word: string): boolean {
  return WORKBENCH_ENGLISH_WORD_SET.has(word.toLowerCase())
}

/** True when the segment is a dictionary word or splits into two dictionary words (e.g. workspace). */
export function isRecognizedEnglishSegment(segment: string): boolean {
  const lower = segment.toLowerCase()
  if (WORKBENCH_ENGLISH_WORD_SET.has(lower)) return true
  if (lower.length < 6) return false

  for (let splitAt = 3; splitAt <= lower.length - 3; splitAt++) {
    const left = lower.slice(0, splitAt)
    const right = lower.slice(splitAt)
    if (WORKBENCH_ENGLISH_WORD_SET.has(left) && WORKBENCH_ENGLISH_WORD_SET.has(right)) {
      return true
    }
  }

  return false
}
`

await writeFile(outputPath, content, 'utf8')
console.log(`Wrote ${allWords.length} words to ${outputPath}`)
