#!/usr/bin/env bun
// 用途：死导出（只在本文件内用却 export 的类型 / 常量 / 函数）零容忍硬门。
//
// 2026-08-21 已把历史存量清零并删除名单基线；从此任何新死导出直接报错。
//
// 判定：某个 export 名字在**除自身文件外的任何仓内源码**里都不出现（标识符级全文索引），
// 即视为死导出。方向是保守的——只要别处出现过同名标识符就算活的，宁可漏判不可误伤。
// 扫描面：renderer、main、shared、IPC 契约、arch-guard 工具包与 scripts；使用面索引覆盖 git 管着的全仓文件（含 packages / scripts / tests）。
//
// 使用面索引刻意不剥注释，方向保持保守：注释里提到同名标识符只会漏报，不会误删公开面。
//
// 逃生门：确有理由对外暴露（预留给下一批接线、被非源码消费等）就在导出行或其上一行写
// `// check:dead-export-ok <原因>`，与 arch-guard:silent-catch-ok 同形。
//
// 覆盖点：
//  ① 导出名采集：function / class / const|let|var / type|interface / enum / `export { a as b }`；
//  ② 使用面索引：git 管着的全部 .ts/.tsx/.mjs/.js/.cjs 的标识符表（被忽略的本地文件不算），自身文件不计；
//  ③ 零基线硬门：发现任意条目即红；`--fix` 可去掉探针已证明多余的命名 export。
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { extname, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = resolve(fileURLToPath(import.meta.url), '..')
const ROOT_DIR = resolve(SCRIPT_DIR, '../..')

const ScanRoots = [
  'src/renderer/src',
  'src/main',
  'src/shared',
  'packages/ipc/src',
  'packages/arch-guard-velaros/src',
  'scripts',
]
const ScanExtensions = new Set(['.ts', '.tsx', '.mjs'])
const UsageExtensions = new Set(['.ts', '.tsx', '.mjs', '.js', '.cjs'])
const SkipDirectoryNames = new Set([
  'artifacts',
  'build',
  'dist',
  'node_modules',
  'runs',
  'tmp',
  'vendor',
])
const ExemptionMarker = 'check:dead-export-ok'

const shouldFix = process.argv.includes('--fix')
const scopePrefixArgumentIndex = process.argv.indexOf('--scope-prefix')
const fixScopePrefix =
  scopePrefixArgumentIndex >= 0 ? process.argv[scopePrefixArgumentIndex + 1] : undefined

function toPosix(filePath) {
  return relative(ROOT_DIR, filePath).split(sep).join('/')
}

/**
 * 仓库里的文件：git 已跟踪的，加上还没提交、也没被忽略的新文件。本地被忽略的草稿、旧构建产物与
 * `.claude` 下的 worktree 都不算——否则同一份代码在干净 clone 里和本机上判出两种结果。
 */
function listRepositoryFiles(extensions, prefixes = ['']) {
  const output = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    {
      cwd: ROOT_DIR,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    }
  )
  return output
    .split('\0')
    .filter(
      (path) =>
        path &&
        extensions.has(extname(path)) &&
        prefixes.some((prefix) => path.startsWith(prefix)) &&
        !path
          .split('/')
          .some((segment) => segment.startsWith('.') || SkipDirectoryNames.has(segment))
    )
    .map((path) => resolve(ROOT_DIR, path))
    .filter((path) => existsSync(path))
}

const DeclarationExportPatterns = [
  /^export\s+(?:declare\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/gmu,
  /^export\s+(?:declare\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/gmu,
  /^export\s+(?:declare\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)/gmu,
  /^export\s+(?:declare\s+)?(?:type|interface)\s+([A-Za-z_$][\w$]*)/gmu,
  /^export\s+(?:declare\s+)?(?:const\s+)?enum\s+([A-Za-z_$][\w$]*)/gmu,
]
// `export { a, b as c }`（不带 from：带 from 的再导出说明有下游门面在消费，不算本文件私有）
const BracedExportPattern = /^export\s+(?:type\s+)?\{([^}]*)\}(?!\s*from)/gmu
const IdentifierPattern = /[A-Za-z_$][\w$]*/gu

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

/**
 * 机械修复当前探针已经证明只在本文件出现的命名导出。
 *
 * 默认导出刻意不进入检测与修复：调用方可以用任意本地名字导入，标识符全文索引无法证明它未被
 * 使用。命名导出则不同，即便调用方 `import { Foo as Bar }`，源文本仍会出现公开名 Foo。
 */
function fixDeadExports(entries, scopePrefix) {
  let fixedNames = 0
  let fixedFiles = 0
  const unresolved = []

  for (const [file, names] of Object.entries(entries)) {
    if (scopePrefix && !file.startsWith(scopePrefix)) continue

    const absolutePath = resolve(ROOT_DIR, file)
    let source = readFileSync(absolutePath, 'utf8')
    const pending = new Set(names)

    for (const name of names) {
      const escapedName = escapeRegExp(name)
      const declarationPattern = new RegExp(
        `^(?<indent>[\\t ]*)export\\s+(?<declaration>` +
          `(?:declare\\s+)?(?:` +
          `(?:async\\s+)?function\\s*\\*?\\s*${escapedName}\\b|` +
          `(?:abstract\\s+)?class\\s+${escapedName}\\b|` +
          `(?:const|let|var)\\s+${escapedName}\\b|` +
          `(?:type|interface)\\s+${escapedName}\\b|` +
          `(?:const\\s+)?enum\\s+${escapedName}\\b` +
          `))`,
        'mu'
      )
      if (!declarationPattern.test(source)) continue
      source = source.replace(declarationPattern, '$<indent>$<declaration>')
      pending.delete(name)
      fixedNames += 1
    }

    source = source.replace(
      /^export\s+(?<typeKeyword>type\s+)?\{(?<body>[^}]*)\}(?!\s*from)/gmu,
      (statement, _typeKeyword, _body, _offset, _source, groups) => {
        const isTypeOnly = !!groups?.typeKeyword
        const exportEntries = String(groups?.body ?? '')
          .split(',')
          .map((entry) => entry.trim())
          .filter(Boolean)
        const kept = []
        let removedAny = false

        for (const entry of exportEntries) {
          const publicName =
            entry
              .split(/\s+as\s+/u)
              .at(-1)
              ?.trim() ?? ''
          if (pending.has(publicName)) {
            pending.delete(publicName)
            fixedNames += 1
            removedAny = true
          } else {
            kept.push(entry)
          }
        }

        if (!removedAny) return statement
        if (kept.length === 0) return ''
        return `export ${isTypeOnly ? 'type ' : ''}{ ${kept.join(', ')} }`
      }
    )

    if (pending.size > 0) {
      for (const name of pending) unresolved.push(`${file} :: ${name}`)
      continue
    }
    writeFileSync(absolutePath, source, 'utf8')
    fixedFiles += 1
  }

  if (unresolved.length > 0) {
    throw new Error(`deadExports --fix 无法安全定位以下命名导出：\n${unresolved.join('\n')}`)
  }
  return { fixedFiles, fixedNames }
}

/** 采集导出名 → 声明所在行号（用于就近豁免注释）。 */
function collectExportedNames(source) {
  const normalizedSource = source.replace(/\r\n?/gu, '\n')
  const lines = normalizedSource.split('\n')
  const lineStarts = []
  let offset = 0
  for (const line of lines) {
    lineStarts.push(offset)
    offset += line.length + 1
  }
  const lineOf = (index) => {
    let low = 0
    let high = lineStarts.length - 1
    while (low < high) {
      const mid = Math.ceil((low + high) / 2)
      if (lineStarts[mid] <= index) low = mid
      else high = mid - 1
    }
    return low
  }

  const names = new Map()
  const remember = (name, index) => {
    if (!names.has(name)) names.set(name, lineOf(index))
  }

  for (const pattern of DeclarationExportPatterns) {
    pattern.lastIndex = 0
    let match
    while ((match = pattern.exec(normalizedSource))) remember(match[1], match.index)
  }

  BracedExportPattern.lastIndex = 0
  let bracedMatch
  while ((bracedMatch = BracedExportPattern.exec(normalizedSource))) {
    for (const entry of bracedMatch[1].split(',')) {
      const alias =
        entry
          .trim()
          .split(/\s+as\s+/u)
          .at(-1)
          ?.trim() ?? ''
      if (alias === 'default' || !/^[A-Za-z_$][\w$]*$/u.test(alias)) continue
      remember(alias, bracedMatch.index)
    }
  }

  return { names, lines }
}

function isExempt(lines, lineIndex) {
  return [lines[lineIndex], lines[lineIndex - 1]].some((line) => line?.includes(ExemptionMarker))
}

function collectIdentifiers(source) {
  const identifiers = new Set()
  IdentifierPattern.lastIndex = 0
  let match
  while ((match = IdentifierPattern.exec(source))) identifiers.add(match[0])
  return identifiers
}

const usageFiles = listRepositoryFiles(UsageExtensions)
const sourceByFile = new Map()
// 标识符 → 出现过它的文件（只留前两个：判「除自身外还有没有人用」不需要更多）。
const ownersByIdentifier = new Map()

for (const file of usageFiles) {
  const source = readFileSync(file, 'utf8')
  sourceByFile.set(file, source)

  for (const identifier of collectIdentifiers(source)) {
    let owners = ownersByIdentifier.get(identifier)
    if (!owners) {
      owners = new Set()
      ownersByIdentifier.set(identifier, owners)
    }
    if (owners.size < 2) owners.add(file)
  }
}

const found = {}

for (const scanRoot of ScanRoots) {
  for (const file of listRepositoryFiles(ScanExtensions, [`${scanRoot}/`])) {
    if (file.endsWith('.d.ts')) continue
    const source = sourceByFile.get(file) ?? readFileSync(file, 'utf8')
    const { names, lines } = collectExportedNames(source)
    const dead = []

    for (const [name, lineIndex] of names) {
      const owners = ownersByIdentifier.get(name)
      if (!owners || owners.size !== 1 || !owners.has(file)) continue
      if (isExempt(lines, lineIndex)) continue
      dead.push(name)
    }

    if (dead.length > 0) found[toPosix(file)] = dead.sort()
  }
}

const total = Object.values(found).reduce((sum, names) => sum + names.length, 0)

if (shouldFix) {
  const result = fixDeadExports(found, fixScopePrefix)
  console.log(
    `deadExports: 已去掉 ${result.fixedFiles} 个文件中的 ${result.fixedNames} 个多余命名 export。`
  )
  process.exit(0)
}

if (total > 0) {
  console.error(
    'deadExports 探针失败：存在只在本文件内使用却 export 的名字。' +
      `请运行 \`bun run scripts:run check:dead-exports:fix\` 或让它真的被别处消费；` +
      `确有理由对外暴露就写 \`// ${ExemptionMarker} <原因>\`。`
  )
  for (const [file, names] of Object.entries(found).sort(([a], [b]) => a.localeCompare(b))) {
    for (const name of names) console.error(`  - ${file} :: ${name}`)
  }
  process.exit(1)
}

console.log('OK: deadExports 零基线硬门通过——扫描面内死导出 0 条。')
