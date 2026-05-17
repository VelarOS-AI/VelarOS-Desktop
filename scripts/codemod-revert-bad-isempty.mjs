#!/usr/bin/env node
/**
 * 修复上一轮 codemod 的 bug：它把 `x?.y.length` 错误重写为 `x.y.isEmpty`
 * （丢掉了 `?.`，把 absent-as-false 语义改成了 NPE）。
 *
 * 严格匹配：把当前行通过反向规则改回 HEAD 形态后，应当与 HEAD 同位置某一行完全一致。
 *
 * 反向规则（候选）：
 *   1) `Foo.isEmpty`            → `Foo?.length === 0`
 *   2) `!Foo.isEmpty`           → `Foo?.length`
 *   3) `!Foo.isEmpty`           → `!!Foo?.length`
 *   4) `!Foo.isEmpty`           → `Foo?.length > 0`
 *   5) `Foo.isBlank`            → `Foo?.trim().length === 0`
 *   6) `!Foo.isBlank`           → `!!Foo?.trim().length`
 *
 * 实际上我们不枚举模式，而是反向：把 HEAD 行中所有 `xxx?.yyy.length` 替换为 `xxx.yyy.isEmpty`、
 * `!xxx?.yyy.length` 替换为 `xxx.yyy.isEmpty`、`xxx?.yyy.length` (truthy) 替换为
 * `!xxx.yyy.isEmpty`…… 用 SAME ENGINE 模拟"破坏性 codemod 在 HEAD 上的输出"。
 * 然后看是否能在当前文件中找到完全等价的一行——如果能，把它换回 HEAD 原行。
 */
import { execSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const DRY_RUN = process.argv.includes('--dry-run')

function sh(cmd) {
  return execSync(cmd, { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 }).toString()
}

const modifiedFiles = sh('git diff --name-only HEAD -- "*.ts" "*.tsx"')
  .split('\n')
  .map((s) => s.trim())
  .filter(Boolean)
  .filter((p) => existsSync(resolve(ROOT, p)))

/**
 * 模拟"破坏性 codemod"把 `x?.y.length` 误转成 `x.y.isEmpty` 的产物。
 * 返回 null 表示该行没有可能受影响的模式。
 */
function simulateBrokenCodemodLine(headLine) {
  // 关键 bug：bad codemod 把 `<expr>?.length` 的 `?.` 丢掉了。
  // <expr> 可以含点号（property access），但不能含 `?.`（含的话原 codemod 会跳过）。
  //
  // 形态枚举：
  //   1) `<expr>?.length === 0`      → `<expr>.isEmpty`
  //   2) `<expr>?.length !== 0`      → `!<expr>.isEmpty`
  //   3) `<expr>?.length > 0`        → `!<expr>.isEmpty`
  //   4) `<expr>?.length`  (truthy)  → `!<expr>.isEmpty`
  //   5) `!<expr>?.length`           → `<expr>.isEmpty`
  //   6) `!!<expr>?.length`          → `!<expr>.isEmpty`
  //
  // `.trim()?.length` 类似地映射到 isBlank。
  const candidates = []

  // 普通 ?.length（不含 trim）
  const pattern = /(\!{1,2})?([\w$](?:[\w$]|\.[\w$]+|\[[^\]]+\])*)\?\.length(\s*(?:===|!==|==|!=)\s*0|\s*>=?\s*0|\s*>\s*0|\s*<=?\s*0|\s*<\s*1|\s*>=\s*1)?/g
  for (const match of headLine.matchAll(pattern)) {
    const [whole, prefix, expr, comparison] = match
    // 排除 expr 本身含 `?.` 的（那种 codemod 也会改，但路径不一样）
    if (expr.includes('?.')) continue
    let replacement
    const trimmedComparison = (comparison ?? '').trim()
    if (trimmedComparison === '=== 0' || trimmedComparison === '== 0' || trimmedComparison === '<= 0' || trimmedComparison === '< 1') {
      replacement = `${expr}.isEmpty`
    } else if (
      trimmedComparison === '!== 0' || trimmedComparison === '!= 0' ||
      trimmedComparison === '> 0' || trimmedComparison === '>= 1'
    ) {
      replacement = `!${expr}.isEmpty`
    } else if (prefix === '!') {
      replacement = `${expr}.isEmpty`
    } else if (prefix === '!!') {
      replacement = `!${expr}.isEmpty`
    } else {
      replacement = `!${expr}.isEmpty`
    }
    candidates.push({ whole, replacement })
  }

  if (candidates.length === 0) return null

  let simulated = headLine
  for (const { whole, replacement } of candidates) {
    simulated = simulated.replace(whole, replacement)
  }
  return simulated === headLine ? null : simulated
}

let totalReverted = 0
let totalFiles = 0

for (const relativePath of modifiedFiles) {
  const absolutePath = resolve(ROOT, relativePath)
  let head = ''
  try {
    head = sh(`git show HEAD:"${relativePath}"`)
  } catch {
    continue
  }
  const current = readFileSync(absolutePath, 'utf-8')
  if (!current.includes('.isEmpty') && !current.includes('.isBlank')) continue
  const headLines = head.split('\n')
  const currentLines = current.split('\n')

  // 为加速，先按"模拟后字符串"建索引：simulatedHeadLine → headLine
  const simulatedToHead = new Map()
  for (const headLine of headLines) {
    const simulated = simulateBrokenCodemodLine(headLine)
    if (simulated && simulated !== headLine) {
      simulatedToHead.set(simulated, headLine)
    }
  }

  let mutated = false
  const out = currentLines.map((currentLine) => {
    const headLine = simulatedToHead.get(currentLine)
    if (!headLine) return currentLine
    totalReverted += 1
    mutated = true
    if (DRY_RUN) {
      console.log(`[dry] ${relativePath}`)
      console.log(`  -  ${currentLine}`)
      console.log(`  +  ${headLine}`)
    }
    return headLine
  })

  if (mutated) {
    totalFiles += 1
    if (!DRY_RUN) writeFileSync(absolutePath, out.join('\n'), 'utf-8')
  }
}

console.log(`\n${DRY_RUN ? '[dry] ' : ''}reverted ${totalReverted} lines across ${totalFiles} files.`)
