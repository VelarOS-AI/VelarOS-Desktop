#!/usr/bin/env node
// 用途：扫描并可选删除 renderer i18n 消息表中未使用的 key。
// 清理 renderer i18n 消息表里没有静态引用的 key。默认 dry-run，传 --write 才写入文件。
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, extname, relative, resolve, sep } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

const ScriptDir = dirname(fileURLToPath(import.meta.url))
const RepoRoot = resolve(ScriptDir, '../..')
const MessagesDir = resolve(RepoRoot, 'src/renderer/src/i18n/messages')
const SourceRoots = [
  resolve(RepoRoot, 'src'),
  resolve(RepoRoot, 'packages'),
  // 跨包 UI 的宿主翻译契约由测试固定；测试引用也是必须保留的真实消费面。
  resolve(RepoRoot, 'tests/src'),
]
const SourceExtensions = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'])
const IgnoredDirectoryNames = new Set([
  '.git',
  '.idea',
  '.velaros',
  'artifacts',
  'build',
  'coverage',
  'dist',
  'node_modules',
])

function printHelp() {
  console.log(`用法: node scripts/maintenance/cleanupUnusedI18nKeys.mjs [options]

清理 src/renderer/src/i18n/messages/*.ts 中未使用的叶子 key。
默认只做 dry-run；确认结果后再使用 --write 写入。

Options:
  --write, --fix              写入清理后的 locale 文件
  --dry-run                   只打印将删除的数量（默认）
  --list                      列出所有将删除的 key
  --check                     如果发现未使用 key，则以非 0 状态退出
  --locale=<locale[,locale]>  只处理指定 locale 文件，例如 zh-CN,en-US
  --keep=<keyOrPrefix>        保留指定 key 或整个前缀，可重复
  --keep-prefix=<prefix>      保留整个 key 前缀，可重复
  --help, -h                  显示帮助
`)
}

function parseArgs(argv) {
  const options = {
    write: false,
    list: false,
    check: false,
    locales: null,
    keep: new Set(),
    keepPrefixes: new Set(),
    help: false,
  }

  for (const arg of argv) {
    if (arg === '--write' || arg === '--fix') {
      options.write = true
      continue
    }

    if (arg === '--dry-run') {
      options.write = false
      continue
    }

    if (arg === '--list') {
      options.list = true
      continue
    }

    if (arg === '--check') {
      options.check = true
      continue
    }

    if (arg === '--help' || arg === '-h') {
      options.help = true
      continue
    }

    if (arg.startsWith('--locale=')) {
      const locales = arg
        .slice('--locale='.length)
        .split(',')
        .map((locale) => locale.trim())
        .filter(Boolean)
      options.locales = new Set(locales)
      continue
    }

    if (arg.startsWith('--keep=')) {
      const key = normalizeKeepValue(arg.slice('--keep='.length))
      if (key) options.keep.add(key)
      continue
    }

    if (arg.startsWith('--keep-prefix=')) {
      const prefix = normalizeKeepValue(arg.slice('--keep-prefix='.length))
      if (prefix) options.keepPrefixes.add(prefix)
      continue
    }

    throw new Error(`未知参数: ${arg}`)
  }

  return options
}

function normalizeKeepValue(value) {
  return value.trim().replace(/\.+$/, '')
}

function normalizePathSeparators(filePath) {
  return filePath.split(sep).join('/')
}

function toRelativePath(filePath) {
  return normalizePathSeparators(relative(RepoRoot, filePath))
}

function readSourceFile(filePath) {
  const content = readFileSync(filePath, 'utf8')
  const sourceFile = ts.createSourceFile(
    filePath,
    content,
    ts.ScriptTarget.Latest,
    true,
    getScriptKind(filePath)
  )

  return { content, sourceFile }
}

function getScriptKind(filePath) {
  const extension = extname(filePath)

  if (extension === '.tsx') return ts.ScriptKind.TSX
  if (extension === '.jsx') return ts.ScriptKind.JSX
  if (extension === '.js' || extension === '.mjs' || extension === '.cjs') {
    return ts.ScriptKind.JS
  }

  return ts.ScriptKind.TS
}

function unwrapExpression(expression) {
  let current = expression

  while (
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression?.(current) ||
    ts.isParenthesizedExpression(current)
  ) {
    current = current.expression
  }

  return current
}

/**
 * 本仓自己的文案对象：直接写的对象字面量，或 `mergeConversationMessages(ui 的文案, { … })` 这类合并调用里
 * 本仓传进去的那个（最后一个）对象参数。
 */
function findOwnMessagesLiteral(expression) {
  if (ts.isObjectLiteralExpression(expression)) return expression
  if (!ts.isCallExpression(expression)) return null
  return (
    expression.arguments
      .map((argument) => unwrapExpression(argument))
      .findLast((argument) => ts.isObjectLiteralExpression(argument)) ?? null
  )
}

function findMessagesObject(sourceFile) {
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue

    const isExported = statement.modifiers?.some(
      (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword
    )
    if (!isExported) continue

    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || !declaration.initializer) continue
      if (!declaration.name.text.endsWith('Messages')) continue

      const object = findOwnMessagesLiteral(unwrapExpression(declaration.initializer))
      if (object) return { exportName: declaration.name.text, object }
    }
  }

  return null
}

function getPropertyNameText(name) {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) {
    return name.text
  }

  return null
}

function isMessageLeafExpression(expression) {
  const unwrapped = unwrapExpression(expression)

  return ts.isStringLiteral(unwrapped) || ts.isNoSubstitutionTemplateLiteral(unwrapped)
}

function joinKey(prefix, key) {
  return prefix ? `${prefix}.${key}` : key
}

function collectMessageKeys(object, prefix = '', keys = new Set()) {
  for (const property of object.properties) {
    if (!ts.isPropertyAssignment(property)) continue

    const name = getPropertyNameText(property.name)
    if (!name) continue

    const key = joinKey(prefix, name)
    const initializer = unwrapExpression(property.initializer)

    if (isMessageLeafExpression(initializer)) {
      keys.add(key)
      continue
    }

    if (ts.isObjectLiteralExpression(initializer)) {
      collectMessageKeys(initializer, key, keys)
    }
  }

  return keys
}

function readLocaleFiles(options) {
  if (!existsSync(MessagesDir)) {
    throw new Error(`i18n messages 目录不存在: ${MessagesDir}`)
  }

  const files = readdirSync(MessagesDir)
    .filter((fileName) => fileName.endsWith('.ts') && fileName !== 'index.ts')
    .filter((fileName) => {
      if (!options.locales) return true

      return options.locales.has(fileName.replace(/\.ts$/, ''))
    })
    .map((fileName) => resolve(MessagesDir, fileName))
    .sort()

  if (!files.length) {
    throw new Error('没有找到可处理的 locale 文件。')
  }

  return files.map((filePath) => {
    const { content, sourceFile } = readSourceFile(filePath)
    const messagesObject = findMessagesObject(sourceFile)

    if (!messagesObject) {
      throw new Error(`无法在 ${toRelativePath(filePath)} 中找到 export const *Messages 的文案对象`)
    }

    return {
      filePath,
      content,
      locale: filePath.split(sep).at(-1).replace(/\.ts$/, ''),
      object: messagesObject.object,
      keys: collectMessageKeys(messagesObject.object),
    }
  })
}

function shouldSkipDirectory(dirPath) {
  return IgnoredDirectoryNames.has(dirPath.split(sep).at(-1))
}

function isInsideDirectory(filePath, directoryPath) {
  const normalizedFile = normalizePathSeparators(filePath)
  const normalizedDirectory = normalizePathSeparators(directoryPath)

  return (
    normalizedFile === normalizedDirectory || normalizedFile.startsWith(`${normalizedDirectory}/`)
  )
}

function collectSourceFiles(localeFiles) {
  const localeFileSet = new Set(localeFiles.map((file) => file.filePath))
  const files = []

  function walk(dir) {
    if (!existsSync(dir) || shouldSkipDirectory(dir)) return

    for (const entry of readdirSync(dir)) {
      const fullPath = resolve(dir, entry)
      const stats = statSync(fullPath)

      if (stats.isDirectory()) {
        walk(fullPath)
        continue
      }

      if (!stats.isFile()) continue
      if (!SourceExtensions.has(extname(fullPath))) continue
      if (localeFileSet.has(fullPath)) continue
      if (isInsideDirectory(fullPath, MessagesDir)) continue
      if (fullPath === resolve(ScriptDir, 'cleanupUnusedI18nKeys.mjs')) continue

      files.push(fullPath)
    }
  }

  SourceRoots.forEach(walk)

  return files.sort()
}

function looksLikeDynamicKeyPrefix(value) {
  return /^[A-Za-z][\w-]*(?:\.[A-Za-z][\w-]*)+\.$/.test(value)
}

function readStaticString(expression) {
  const unwrapped = unwrapExpression(expression)

  if (ts.isStringLiteral(unwrapped) || ts.isNoSubstitutionTemplateLiteral(unwrapped)) {
    return unwrapped.text
  }

  if (
    ts.isBinaryExpression(unwrapped) &&
    unwrapped.operatorToken.kind === ts.SyntaxKind.PlusToken
  ) {
    const left = readStaticString(unwrapped.left)
    const right = readStaticString(unwrapped.right)

    if (left !== null && right !== null) {
      return `${left}${right}`
    }
  }

  return null
}

function readLeadingStaticString(expression) {
  const unwrapped = unwrapExpression(expression)

  if (ts.isStringLiteral(unwrapped) || ts.isNoSubstitutionTemplateLiteral(unwrapped)) {
    return unwrapped.text
  }

  if (
    ts.isBinaryExpression(unwrapped) &&
    unwrapped.operatorToken.kind === ts.SyntaxKind.PlusToken
  ) {
    const left = readLeadingStaticString(unwrapped.left)
    if (left === null) return null

    const right = readStaticString(unwrapped.right)

    return right === null ? left : `${left}${right}`
  }

  return null
}

function collectUsedKeys(sourceFiles, allKeys) {
  const usedKeys = new Set()
  const dynamicPrefixes = new Set()

  for (const filePath of sourceFiles) {
    const { sourceFile } = readSourceFile(filePath)

    function visit(node) {
      if (
        (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
        allKeys.has(node.text)
      ) {
        usedKeys.add(node.text)
      }

      if (ts.isTemplateExpression(node)) {
        const prefix = node.head.text
        if (looksLikeDynamicKeyPrefix(prefix)) {
          dynamicPrefixes.add(prefix)
        }
      }

      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
        const prefix = readLeadingStaticString(node)
        if (prefix && looksLikeDynamicKeyPrefix(prefix)) {
          dynamicPrefixes.add(prefix)
        }
      }

      ts.forEachChild(node, visit)
    }

    visit(sourceFile)
  }

  for (const prefix of dynamicPrefixes) {
    for (const key of allKeys) {
      if (key.startsWith(prefix)) {
        usedKeys.add(key)
      }
    }
  }

  return { usedKeys, dynamicPrefixes }
}

function isExplicitlyKept(key, options) {
  if (options.keep.has(key)) return true

  for (const keep of options.keep) {
    if (key.startsWith(`${keep}.`)) return true
  }

  for (const prefix of options.keepPrefixes) {
    if (key === prefix || key.startsWith(`${prefix}.`)) return true
  }

  return false
}

function getOptionalTrailingCommaEnd(content, end) {
  let index = end

  while (/\s/.test(content[index] ?? '')) {
    index++
  }

  return content[index] === ',' ? index + 1 : end
}

function getPropertyRemovalSpan(property, parentObject, content) {
  const properties = Array.from(parentObject.properties)
  const index = properties.indexOf(property)
  const nextProperty = properties[index + 1]
  const start = property.getFullStart()
  const end = nextProperty
    ? nextProperty.getFullStart()
    : getOptionalTrailingCommaEnd(content, property.end)

  return { start, end }
}

function planObjectCleanup(object, prefix, content, removableKeys) {
  const spans = []
  let leafCount = 0
  let remainingCount = 0

  for (const property of object.properties) {
    if (!ts.isPropertyAssignment(property)) {
      remainingCount++
      continue
    }

    const name = getPropertyNameText(property.name)
    if (!name) {
      remainingCount++
      continue
    }

    const key = joinKey(prefix, name)
    const initializer = unwrapExpression(property.initializer)

    if (isMessageLeafExpression(initializer)) {
      leafCount++

      if (removableKeys.has(key)) {
        spans.push(getPropertyRemovalSpan(property, object, content))
      } else {
        remainingCount++
      }

      continue
    }

    if (ts.isObjectLiteralExpression(initializer)) {
      const childPlan = planObjectCleanup(initializer, key, content, removableKeys)
      leafCount += childPlan.leafCount

      if (childPlan.leafCount > 0 && childPlan.remainingCount === 0) {
        spans.push(getPropertyRemovalSpan(property, object, content))
      } else {
        spans.push(...childPlan.spans)
        remainingCount++
      }

      continue
    }

    remainingCount++
  }

  return { leafCount, remainingCount, spans }
}

function mergeSpans(spans) {
  const sorted = [...spans].sort((left, right) => left.start - right.start)
  const merged = []

  for (const span of sorted) {
    const last = merged.at(-1)

    if (last && span.start <= last.end) {
      last.end = Math.max(last.end, span.end)
      continue
    }

    merged.push({ ...span })
  }

  return merged
}

function applySpans(content, spans) {
  const merged = mergeSpans(spans)
  let nextContent = content

  for (const span of [...merged].reverse()) {
    nextContent = `${nextContent.slice(0, span.start)}${nextContent.slice(span.end)}`
  }

  return nextContent
}

function validateTypeScriptContent(filePath, content) {
  const sourceFile = ts.createSourceFile(
    filePath,
    content,
    ts.ScriptTarget.Latest,
    true,
    getScriptKind(filePath)
  )
  const diagnostics = sourceFile.parseDiagnostics ?? []

  if (!diagnostics.length) return

  const first = diagnostics[0]
  const message = ts.flattenDiagnosticMessageText(first.messageText, '\n')
  const position =
    first.start === undefined ? null : sourceFile.getLineAndCharacterOfPosition(first.start)
  const location = position ? `${position.line + 1}:${position.character + 1}` : 'unknown'

  throw new Error(`清理后 ${toRelativePath(filePath)} 无法解析 (${location}): ${message}`)
}

function formatKeyPreview(keys, limit = 30) {
  const preview = keys.slice(0, limit).map((key) => `  - ${key}`)

  if (keys.length > limit) {
    preview.push(`  ... 还有 ${keys.length - limit} 个，使用 --list 查看全部`)
  }

  return preview.join('\n')
}

let options

try {
  options = parseArgs(process.argv.slice(2))
} catch (error) {
  const message = error instanceof Error ? error.message : String(error)
  console.error(message)
  console.error('运行 `node scripts/maintenance/cleanupUnusedI18nKeys.mjs --help` 查看用法。')
  process.exit(1)
}

if (options.help) {
  printHelp()
  process.exit(0)
}

const localeFiles = readLocaleFiles(options)
const allKeys = new Set(localeFiles.flatMap((localeFile) => [...localeFile.keys]))
const sourceFiles = collectSourceFiles(localeFiles)
const { usedKeys, dynamicPrefixes } = collectUsedKeys(sourceFiles, allKeys)
const unusedKeys = [...allKeys]
  .filter((key) => !usedKeys.has(key) && !isExplicitlyKept(key, options))
  .sort()
const unusedKeySet = new Set(unusedKeys)

console.log(options.write ? '准备清理未使用 i18n key:' : '未使用 i18n key dry-run:')
console.log(`- locale 文件: ${localeFiles.map((file) => file.locale).join(', ')}`)
console.log(`- 扫描源码文件: ${sourceFiles.length}`)
console.log(`- 总 key 数: ${allKeys.size}`)
console.log(`- 已使用 key 数: ${usedKeys.size}`)
console.log(`- 未使用 key 数: ${unusedKeys.length}`)

if (dynamicPrefixes.size) {
  console.log(`- 动态前缀保留: ${[...dynamicPrefixes].sort().join(', ')}`)
}

if (options.keep.size || options.keepPrefixes.size) {
  console.log(`- 显式保留: ${[...options.keep, ...options.keepPrefixes].sort().join(', ')}`)
}

if (!unusedKeys.length) {
  console.log('没有发现可清理的 i18n key。')
  process.exit(0)
}

console.log('')
console.log(
  options.list ? unusedKeys.map((key) => `  - ${key}`).join('\n') : formatKeyPreview(unusedKeys)
)
console.log('')

for (const localeFile of localeFiles) {
  const localUnusedKeys = [...localeFile.keys].filter((key) => unusedKeySet.has(key)).sort()
  const plan = planObjectCleanup(localeFile.object, '', localeFile.content, unusedKeySet)
  const spans = mergeSpans(plan.spans)
  const nextContent = applySpans(localeFile.content, spans)

  validateTypeScriptContent(localeFile.filePath, nextContent)

  console.log(
    `${toRelativePath(localeFile.filePath)}: ${localUnusedKeys.length} leaf keys, ${spans.length} edits`
  )

  if (options.write && nextContent !== localeFile.content) {
    writeFileSync(localeFile.filePath, nextContent)
  }
}

if (options.write) {
  console.log('已写入清理结果。')
} else {
  console.log('dry-run 完成；确认后使用 --write 写入。')
}

if (options.check && unusedKeys.length) {
  process.exit(1)
}
