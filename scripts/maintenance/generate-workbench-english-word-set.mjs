// 用途：重新生成 workbench 编辑器英文词表文本资产。
/**
 * 从 google-10000-english-no-swears 重新生成 workbench 英文词表资产。
 * 来源：https://github.com/first20hours/google-10000-english（MIT）
 */
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const assetOutputPath = path.resolve(
  __dirname,
  '../../src/renderer/src/features/workbench/models/editor/workbenchEnglishWords.txt'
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

await writeFile(assetOutputPath, `${allWords.join('\n')}\n`, 'utf8')
console.log(`Wrote ${allWords.length} words to ${assetOutputPath}`)
