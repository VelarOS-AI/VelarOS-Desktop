#!/usr/bin/env node
// 用途：把「主进程 AppError 里的中文硬编码文案」冻成逐文件棘轮，只准降不准升。
//
// 背景：`AppError.message` 同时被两个矛盾的需求占用——日志要稳定可搜索（不该翻译），
// UI 要本地化（必须翻译）。本仓输的是 UI：主进程的中文技术文案经 `Result` 直穿到渲染层
// （`result.error.message` / `AppError.getMessage(error)` 直接印进界面），英文界面用户看到中英混排。
// 而写得越好的诊断（「请备份并修复 <path> 后重启」这种可操作指引）损失越大——只有中文用户能用。
//
// 这条门不要求把存量一次改完（那是一百多处），只保证**池子不再长大**：
// 新增的用户可见主进程错误必须走 `userFacingError(...)`（`@shared/errors/UserFacingError`），
// 把 i18n key 挂进 `AppError.context`，由渲染层 `translateAppErrorMessage(locale, error)` 翻译；
// message 本身保持中文技术文本只进日志。`userFacingError(...)` **不计入本棘轮**，
// 所以「把一处 `new AppError` 改成 `userFacingError`」会让计数下降，方向是对的。
//
// 判据（刻意窄，宁可漏不可扰）：只数 `new AppError(` 构造式里出现中日韩统一表意文字的那些。
//  - `AppError.from(...)`、日志调用、注释里的中文一概不数；
//  - 也不判断某处中文该不该在（只进日志的技术文案本来就该留着，这条门不碰它）——
//    它只拦「往主进程里再塞一处**可能**直穿到界面的中文字面量」。
//
// 清理完某个文件后跑 `bun run scripts:run check:main-user-copy:update` 收紧基线（显式、可审）。
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = resolve(fileURLToPath(import.meta.url), '..')
const ROOT_DIR = resolve(SCRIPT_DIR, '../..')
const BASELINE_PATH = resolve(SCRIPT_DIR, 'mainUserFacingCopyRatchet.baseline.json')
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
/** 中日韩统一表意文字基本区。判定「这条 message 是给中文读者写的」够用，且零依赖。 */
const CjkPattern = /[一-鿿]/u
const AppErrorConstruction = 'new AppError('
/** 一处构造式往后最多看这么多字符：够覆盖多行 message + context，又不至于扫到隔壁函数。 */
const MaxConstructionLength = 2_000
const shouldUpdateBaseline = process.argv.slice(2).includes('--update')

function toPosix(filePath) {
  return relative(ROOT_DIR, filePath).split(sep).join('/')
}

/**
 * 主进程源码 = 宿主、Agent 引擎，以及 Mod/插件各自 `main` 目录段下的部分。
 *
 * 这些根目录共同组成 Desktop 主进程。能力迁移到插件或宿主引擎后仍必须接受同一棘轮检查，
 * 不能因为物理目录改变而从用户可见错误文案门禁中消失。
 */
function isMainProcessSource(posixPath) {
  if (posixPath.startsWith('src/main/')) return true
  if (posixPath.startsWith('src/agent-engines/main/')) return true
  if (posixPath.startsWith('src/mods/') || posixPath.startsWith('src/plugins/')) {
    return posixPath.split('/').includes('main')
  }
  return false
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
    if (!SOURCE_EXTENSIONS.has(entry.name.slice(entry.name.lastIndexOf('.')))) continue
    if (!isMainProcessSource(toPosix(fullPath))) continue
    results.push(fullPath)
  }

  return results
}

/**
 * 从 `new AppError(` 的左括号起找配对右括号。
 *
 * 只需跳过字符串/模板字面量里的括号即可——嵌套模板插值里再出现引号的情形，最坏结果是
 * 提前收尾少数几个字符，对「这段里有没有中文」的判定没有影响。
 */
function readConstruction(source, openParenIndex) {
  let depth = 0
  let quote = null

  for (let index = openParenIndex; index < source.length; index += 1) {
    if (index - openParenIndex > MaxConstructionLength) break
    const char = source[index]

    if (quote) {
      if (char === '\\') {
        index += 1
        continue
      }
      if (char === quote) quote = null
      continue
    }

    if (char === "'" || char === '"' || char === '`') {
      quote = char
      continue
    }
    if (char === '(') depth += 1
    else if (char === ')') {
      depth -= 1
      if (depth === 0) return source.slice(openParenIndex, index + 1)
    }
  }

  return source.slice(openParenIndex, openParenIndex + MaxConstructionLength)
}

function countChineseAppErrors(source) {
  let count = 0
  let cursor = source.indexOf(AppErrorConstruction)

  while (cursor !== -1) {
    const openParenIndex = cursor + AppErrorConstruction.length - 1
    if (CjkPattern.test(readConstruction(source, openParenIndex))) count += 1
    cursor = source.indexOf(AppErrorConstruction, cursor + AppErrorConstruction.length)
  }

  return count
}

const currentCounts = {}

for (const filePath of collectSourceFiles(resolve(ROOT_DIR, 'src'))) {
  const count = countChineseAppErrors(readFileSync(filePath, 'utf8'))
  if (count > 0) currentCounts[toPosix(filePath)] = count
}

const sortedCurrent = Object.fromEntries(
  Object.keys(currentCounts)
    .sort()
    .map((filePath) => [filePath, currentCounts[filePath]])
)
const currentTotal = Object.values(sortedCurrent).reduce((sum, count) => sum + count, 0)

if (shouldUpdateBaseline) {
  writeFileSync(
    BASELINE_PATH,
    `${JSON.stringify(
      {
        note: '主进程 AppError 中文硬编码文案的逐文件棘轮基线。只准降不准升；新增用户可见错误请走 userFacingError(@shared/errors/UserFacingError)。清理后跑 `bun run scripts:run check:main-user-copy:update` 收紧。',
        total: currentTotal,
        files: sortedCurrent,
      },
      null,
      2
    )}\n`,
    'utf8'
  )
  console.log(
    `OK: 已冻结 ${Object.keys(sortedCurrent).length} 个主进程文件、共 ${currentTotal} 处中文 AppError 文案到 ` +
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
    `mainUserFacingCopyRatchet 探针失败：读不到基线 ${toPosix(BASELINE_PATH)}。` +
      '基线缺失时**不**静默放行——这条门的全部价值就是那份可提交的冻结点。' +
      '请恢复该文件，或在确认是首次引入时跑 `bun run scripts:run check:main-user-copy:update`。'
  )
  process.exit(1)
}

const growths = []

for (const [filePath, count] of Object.entries(sortedCurrent)) {
  const allowed = baselineFiles[filePath] ?? 0
  if (count > allowed) growths.push(`${filePath}: ${allowed} → ${count}（+${count - allowed}）`)
}

const shrinks = []

for (const [filePath, allowed] of Object.entries(baselineFiles)) {
  const count = sortedCurrent[filePath] ?? 0
  if (count < allowed) shrinks.push(`${filePath}: ${allowed} → ${count}`)
}

if (growths.length > 0) {
  console.error(
    `mainUserFacingCopyRatchet 探针失败：${growths.length} 个主进程文件的中文 AppError 文案上涨（棘轮只准降）。`
  )
  for (const growth of growths) console.error(`  - ${growth}`)
  console.error(
    '新增的主进程错误若会经 IPC 回到渲染层给用户看，请改成：\n' +
      "  import { userFacingError } from '@shared/errors/UserFacingError'\n" +
      "  throw userFacingError('CONFLICT', '中文技术文案（只进日志）', { key: 'errors.xxx', params: { … } })\n" +
      '并在 `src/renderer/src/i18n/messages/{zh-CN,en-US}.ts` 的 `errors` 段补上这条 key。\n' +
      '若确认只进日志、用户永远看不到，可跑 `bun run scripts:run check:main-user-copy:update` 显式抬基线（会留在 diff 里供 review）。'
  )
  process.exit(1)
}

if (shrinks.length > 0) {
  console.log(
    `mainUserFacingCopyRatchet: ${shrinks.length} 个文件已收窄，请跑` +
      ' `bun run scripts:run check:main-user-copy:update` 把基线钉到新水位。'
  )
  for (const shrink of shrinks) console.log(`  - ${shrink}`)
}

const baselineTotal = Object.values(baselineFiles).reduce((sum, count) => sum + count, 0)

console.log(
  `OK: mainUserFacingCopyRatchet 无新增主进程中文错误文案（当前/基线：${currentTotal}/${baselineTotal}）。`
)
