#!/usr/bin/env node
// 用途：把「静默吞错逃生口」的存量冻成逐文件棘轮，只准降不准升。
//
// 背景：arch-guard 的 `code-style/forbid-swallowed-errors` 走 plugin 默认降级（error→warning），
// 判据是真实的——吞错有大量合法场景（探测性 existsSync、best-effort 清理、可选依赖加载、
// process.kill 遇 ESRCH），一刀切成 error 会淹在假阳性里然后被整条关掉。但降级之后就只剩
// 「CI 日志里多一行」，而没人读全绿构建的日志：**新增的吞错不会被拦**。
//
// 而所谓「存量入基线冻结」这半句在本仓其实不成立：arch-guard 的基线落在 `.arch-guard/baseline.json`，
// 这个目录被 `.gitignore:42` 整个忽略、仓库里根本没有这份文件——也就是说没有任何**可提交、可共享**
// 的冻结点，棘轮只存在于某台机器的本地磁盘上。
//
// 这条门补的就是那个缺口：把逃生口数量按「文件 × 类别」冻进本目录的
// `silentCatchRatchet.baseline.json`（跟着代码走，进 git，CI 上和本地看到同一份），
// 任何一格涨了即红。它不判断某处吞错对不对（那是 review 的事），只保证**这个池子不会再长大**。
//
// 三类逃生口：
//  ① `arch-guard:silent-catch-ok` 显式逃生注释；
//  ② `.catch(() => null / undefined / {} / [])` 就地回落空值；
//  ③ 空 `catch {}` / `catch (error) {}`。
//
// 清理完某个文件后跑 `bun run scripts:run check:silent-catch:update` 收紧基线（显式、可审）。
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

const SCRIPT_DIR = resolve(fileURLToPath(import.meta.url), '..')
const ROOT_DIR = resolve(SCRIPT_DIR, '../..')
const SCAN_ROOTS = ['src', 'packages']
const BASELINE_PATH = resolve(SCRIPT_DIR, 'silentCatchRatchet.baseline.json')
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx'])
const EXCLUDED_DIRECTORY_NAMES = new Set([
  'artifacts',
  'node_modules',
  'dist',
  'build',
  'coverage',
  '__tests__',
  'tests',
  'test',
])
const EscapeHatchPatterns = {
  // 显式逃生注释：写了理由的吞错。存量最多的一类，也是最该只降不升的一类。
  escapeComment: /^(?:\/\/|\/\*)\s*arch-guard:silent-catch-ok\b/u,
  // 就地回落空值：S15 那类「读权威状态失败 → 当成空表」的灾难就长这个形状。
  catchToEmptyValue: /^\s*\.catch\(\s*\(\s*\)\s*=>\s*(?:null|undefined|\{\s*\}|\[\s*\])\s*\)$/u,
  // 连理由都没有的空 catch 块。
  emptyCatchBlock: /^catch\s*(?:\([^)]*\)\s*)?\{\s*\}$/u,
}
const CategoryLabels = {
  escapeComment: 'arch-guard:silent-catch-ok 逃生注释',
  catchToEmptyValue: '.catch(() => 空值) 就地回落',
  emptyCatchBlock: '空 catch 块',
}
const shouldUpdateBaseline = process.argv.slice(2).includes('--update')

function toPosix(filePath) {
  return relative(ROOT_DIR, filePath).split(sep).join('/')
}

function collectSourceFiles(directory, results = []) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    const fullPath = resolve(directory, entry.name)

    if (entry.isDirectory()) {
      if (EXCLUDED_DIRECTORY_NAMES.has(entry.name)) continue
      collectSourceFiles(fullPath, results)
      continue
    }

    if (entry.name.endsWith('.d.ts')) continue
    if (/\.(?:test|spec)\.tsx?$/u.test(entry.name)) continue
    if (SOURCE_EXTENSIONS.has(entry.name.slice(entry.name.lastIndexOf('.')))) results.push(fullPath)
  }

  return results
}

/** 只统计实际语法与显式注释，规则自身的说明和诊断字符串不是逃生口。 */
export function countEscapeHatches(source, filePath = 'source.ts') {
  const sourceFile = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true)
  const counts = {}
  const comments = new Map()
  const add = (category) => {
    counts[category] = (counts[category] ?? 0) + 1
  }
  const visit = (node) => {
    for (const range of [
      ...(ts.getLeadingCommentRanges(source, node.pos) ?? []),
      ...(ts.getTrailingCommentRanges(source, node.end) ?? []),
    ])
      comments.set(range.pos, range)

    if (
      ts.isCatchClause(node) &&
      EscapeHatchPatterns.emptyCatchBlock.test(node.getText(sourceFile))
    )
      add('emptyCatchBlock')

    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'catch' &&
      EscapeHatchPatterns.catchToEmptyValue.test(
        source.slice(node.expression.expression.end, node.end)
      )
    )
      add('catchToEmptyValue')

    // 词法子节点包括空块的右括号，才能读到块内仅有的豁免注释。
    for (const child of node.getChildren(sourceFile)) visit(child)
  }
  visit(sourceFile)
  for (const range of comments.values()) {
    if (EscapeHatchPatterns.escapeComment.test(source.slice(range.pos, range.end)))
      add('escapeComment')
  }
  return counts
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const currentCounts = {}

  for (const root of SCAN_ROOTS) {
    for (const filePath of collectSourceFiles(resolve(ROOT_DIR, root))) {
      const counts = countEscapeHatches(readFileSync(filePath, 'utf8'), filePath)
      if (Object.keys(counts).length > 0) currentCounts[toPosix(filePath)] = counts
    }
  }

  const sortedCurrent = Object.fromEntries(
    Object.keys(currentCounts)
      .sort()
      .map((filePath) => [filePath, currentCounts[filePath]])
  )

  function sumByCategory(fileCounts) {
    const totals = {}
    for (const category of Object.keys(EscapeHatchPatterns)) totals[category] = 0
    for (const counts of Object.values(fileCounts))
      for (const [category, count] of Object.entries(counts)) totals[category] += count
    return totals
  }

  const currentTotals = sumByCategory(sortedCurrent)
  const currentGrandTotal = Object.values(currentTotals).reduce((sum, count) => sum + count, 0)

  if (shouldUpdateBaseline) {
    writeFileSync(
      BASELINE_PATH,
      `${JSON.stringify(
        {
          note: '静默吞错逃生口的逐文件棘轮基线。任何一格只准降不准升；清理后跑 `bun run scripts:run check:silent-catch:update` 收紧。',
          totals: currentTotals,
          files: sortedCurrent,
        },
        null,
        2
      )}\n`,
      'utf8'
    )
    console.log(
      `OK: 已冻结 ${Object.keys(sortedCurrent).length} 个文件、共 ${currentGrandTotal} 处逃生口到 ` +
        `${toPosix(BASELINE_PATH)}。`
    )
    process.exit(0)
  }

  let baselineFiles = null
  try {
    baselineFiles = JSON.parse(readFileSync(BASELINE_PATH, 'utf8')).files ?? null
  } catch {
    baselineFiles = null
  }

  if (!baselineFiles) {
    console.error(
      `silentCatchRatchet 探针失败：读不到基线 ${toPosix(BASELINE_PATH)}。` +
        '基线缺失时**不**静默放行——这条门的全部价值就是那份可提交的冻结点。' +
        '请恢复该文件，或在确认是首次引入时跑 `bun run scripts:run check:silent-catch:update`。'
    )
    process.exit(1)
  }

  const growths = []

  for (const [filePath, counts] of Object.entries(sortedCurrent)) {
    const baselineCounts = baselineFiles[filePath] ?? {}
    for (const [category, count] of Object.entries(counts)) {
      const allowed = baselineCounts[category] ?? 0
      if (count > allowed)
        growths.push(
          `${filePath}: ${CategoryLabels[category]} ${allowed} → ${count}（+${count - allowed}）`
        )
    }
  }

  const baselineTotals = sumByCategory(baselineFiles)
  const shrinks = []

  for (const [filePath, baselineCounts] of Object.entries(baselineFiles)) {
    const counts = sortedCurrent[filePath] ?? {}
    for (const [category, allowed] of Object.entries(baselineCounts)) {
      const count = counts[category] ?? 0
      if (count < allowed)
        shrinks.push(`${filePath}: ${CategoryLabels[category]} ${allowed} → ${count}`)
    }
  }

  if (growths.length > 0) {
    console.error(`silentCatchRatchet 探针失败：${growths.length} 格逃生口计数上涨（棘轮只准降）。`)
    for (const growth of growths) console.error(`  - ${growth}`)
    console.error(
      '新增静默吞错请改成：向上抛、或至少记一条 log。' +
        '文件被移动/改名时同样会命中这条门——确认无新增后跑' +
        ' `bun run scripts:run check:silent-catch:update` 显式收紧基线。'
    )
    process.exit(1)
  }

  if (shrinks.length > 0) {
    console.log(
      `silentCatchRatchet: ${shrinks.length} 格已收窄，请跑` +
        ' `bun run scripts:run check:silent-catch:update` 把基线钉到新水位。'
    )
    for (const shrink of shrinks) console.log(`  - ${shrink}`)
  }

  const totalsSummary = Object.keys(EscapeHatchPatterns)
    .map(
      (category) =>
        `${CategoryLabels[category]} ${currentTotals[category]}/${baselineTotals[category]}`
    )
    .join('、')

  console.log(`OK: silentCatchRatchet 无新增静默吞错（当前/基线：${totalsSummary}）。`)
}
