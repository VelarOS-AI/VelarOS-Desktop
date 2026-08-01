#!/usr/bin/env bun
// 用途：死导出（只在本文件内用却 export 的类型 / 常量 / 函数）的清单式棘轮，只准缩小不准增长。
//
// 为什么做成棘轮而不是一次删干净：存量近 800 条，逐个删收益低且与并行实例频繁撞车；
// 但「新写的代码不许再多一个死导出」这条是零成本的，机械拦住就行。
//
// 判定：某个 export 名字在**除自身文件外的任何仓内源码**里都不出现（标识符级全文索引），
// 即视为死导出。方向是保守的——只要别处出现过同名标识符就算活的，宁可漏判不可误伤。
// 覆盖 renderer + main 两个扫描面；使用面索引覆盖全仓（含 packages / scripts 探针 / tools）。
//
// 坑（2026-08-01 踩过）：使用面索引是**不剥注释**的裸标识符全文匹配。在任何仓内源码的注释里
// 提一次某个死导出的名字，它就会被判成活的，检测集缩水、棘轮报「基线里有已经消失的死导出」。
// 这种红的修法是把注释里的裸标识符改掉，**不是** `--update` 收紧基线——那会把幻影焊进基线。
//
// 逃生门：确有理由对外暴露（预留给下一批接线、被非源码消费等）就在导出行或其上一行写
// `// check:dead-export-ok <原因>`，与 arch-guard:silent-catch-ok 同形。
//
// 覆盖点：
//  ① 导出名采集：function / class / const|let|var / type|interface / enum / `export { a as b }`；
//  ② 使用面索引：全仓 .ts/.tsx/.mjs/.js/.cjs 标识符表，自身文件不计；
//  ③ 棘轮：与 baselines/dead-exports.json 逐文件名单比对——新增即红，减少也红（要求刷基线），
//     `--update` 刷新基线。
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { extname, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = resolve(fileURLToPath(import.meta.url), '..')
const ROOT_DIR = resolve(SCRIPT_DIR, '../..')
const BASELINE_PATH = resolve(SCRIPT_DIR, 'baselines/dead-exports.json')

const ScanRoots = ['apps/desktop/src/renderer/src', 'apps/desktop/src/main']
const ScanExtensions = new Set(['.ts', '.tsx'])
const UsageExtensions = new Set(['.ts', '.tsx', '.mjs', '.js', '.cjs'])
const SkipDirectoryNames = new Set([
  'build',
  'dist',
  'dist-plugins',
  'dist-release',
  'dist-skills',
  'node_modules',
  'out',
  'release',
  'release-candidates',
  'runs',
  'tmp',
  'vendor',
])
const ExemptionMarker = 'check:dead-export-ok'

const shouldUpdate = process.argv.includes('--update')

function toPosix(filePath) {
  return relative(ROOT_DIR, filePath).split(sep).join('/')
}

function collectFiles(directory, extensions, results = []) {
  let entries
  try {
    entries = readdirSync(directory, { withFileTypes: true })
  } catch {
    // arch-guard:silent-catch-ok 可选目录（dist-* / release 等）不存在时按空目录处理。
    return results
  }

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const fullPath = resolve(directory, entry.name)

    if (entry.isDirectory()) {
      if (SkipDirectoryNames.has(entry.name)) continue
      collectFiles(fullPath, extensions, results)
      continue
    }

    if (extensions.has(extname(entry.name))) results.push(fullPath)
  }

  return results
}

const DeclarationExportPatterns = [
  /^export\s+(?:declare\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/gmu,
  /^export\s+(?:declare\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/gmu,
  /^export\s+(?:declare\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)/gmu,
  /^export\s+(?:declare\s+)?(?:type|interface)\s+([A-Za-z_$][\w$]*)/gmu,
  /^export\s+(?:declare\s+)?(?:const\s+)?enum\s+([A-Za-z_$][\w$]*)/gmu,
]
// `export { a, b as c }`（不带 from：带 from 的再导出说明有下游门面在消费，不算本文件私有）
const BracedExportPattern = /^export\s+(?:type\s+)?\{([^}]*)\}(?!\s*from)/gmu
const IdentifierPattern = /[A-Za-z_$][\w$]*/gu

/** 采集导出名 → 声明所在行号（用于就近豁免注释）。 */
function collectExportedNames(source) {
  const lines = source.split(/\r?\n/u)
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
    while ((match = pattern.exec(source))) remember(match[1], match.index)
  }

  BracedExportPattern.lastIndex = 0
  let bracedMatch
  while ((bracedMatch = BracedExportPattern.exec(source))) {
    for (const entry of bracedMatch[1].split(',')) {
      const alias = entry.trim().split(/\s+as\s+/u).at(-1)?.trim() ?? ''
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

const usageFiles = collectFiles(ROOT_DIR, UsageExtensions)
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
  for (const file of collectFiles(resolve(ROOT_DIR, scanRoot), ScanExtensions)) {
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

function loadBaseline() {
  try {
    return JSON.parse(readFileSync(BASELINE_PATH, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return {}
    throw new Error(`基线文件解析失败：${toPosix(BASELINE_PATH)}`, { cause: error })
  }
}

function saveBaseline(entries) {
  const ordered = Object.fromEntries(Object.entries(entries).sort(([a], [b]) => a.localeCompare(b)))
  writeFileSync(BASELINE_PATH, `${JSON.stringify(ordered, null, 2)}\n`, 'utf8')
}

const total = Object.values(found).reduce((sum, names) => sum + names.length, 0)

if (shouldUpdate) {
  saveBaseline(found)
  console.log(`已刷新基线：${toPosix(BASELINE_PATH)}（${Object.keys(found).length} 个文件 / ${total} 条）。`)
  process.exit(0)
}

const baseline = loadBaseline()
const added = []
const removed = []

for (const [file, names] of Object.entries(found).sort(([a], [b]) => a.localeCompare(b))) {
  const allowed = new Set(baseline[file] ?? [])
  for (const name of names) {
    if (!allowed.has(name)) added.push(`${file} :: ${name}`)
  }
}

for (const [file, names] of Object.entries(baseline).sort(([a], [b]) => a.localeCompare(b))) {
  const current = new Set(found[file] ?? [])
  for (const name of names) {
    if (!current.has(name)) removed.push(`${file} :: ${name}`)
  }
}

if (added.length > 0) {
  console.error(
    'deadExports 探针失败：新增了只在本文件内用却 export 的名字。' +
      `请去掉 export（或让它真的被别处消费）；确有理由对外暴露就写 \`// ${ExemptionMarker} <原因>\`。`
  )
  for (const item of added) console.error(`  - ${item}`)
}

if (removed.length > 0) {
  console.error(
    'deadExports 探针失败：基线里有已经消失的死导出（棘轮只准缩小，清完必须收紧基线）。' +
      '请跑 `bun scripts/checks/deadExports.mjs --update`。'
  )
  for (const item of removed) console.error(`  - ${item}`)
}

if (added.length > 0 || removed.length > 0) process.exit(1)

console.log(
  `OK: deadExports 棘轮绿——存量 ${total} 条 / ${Object.keys(found).length} 个文件，与基线一致。`
)
