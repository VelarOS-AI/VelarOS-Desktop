#!/usr/bin/env bun
// 用途：零容忍检查 renderer 的 react-hooks/exhaustive-deps，并守住 eslint warn 规则清单。
//
// 为什么不直接升到 error：这条规则对 ref、稳定函数、以及「刻意细粒度订阅某几个字段」的写法
// 会报需要人工裁决的提示。所以它在 eslint.config.mjs 里保持 warn，确属稳定语义的调用点须写带原因
// 的局部 disable；本探针把未说明的任何一条 warning 都提升为硬失败。
//
// 为什么必须开：它抓到过两个真 bug——1f50cec7b（ChatCommandConsoleSurface 的
// handleHumanCommandSubmit 漏 sessionId，切会话后闭包拿旧 id 跑当前会话的命令）与
// 81f959ce2（flushAllPendingText 绕过单写路径的同类闭包）。两个都是「跨会话串台 / 数据丢失」级。
//
// 覆盖点：
//  ① 零告警：以最小 flat config（只开这一条规则、免类型信息）扫描 renderer 源码；
//  ② --quiet 的护栏：静态核对共享 eslint.config.mjs 里 warn 级规则只有登记过的这一条，
//     否则新加的 warn 规则会被 lint 的 --quiet 静默吞掉。
import { relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import tsParser from '@typescript-eslint/parser'
import { ESLint } from 'eslint'
import reactHooks from 'eslint-plugin-react-hooks'

const SCRIPT_DIR = resolve(fileURLToPath(import.meta.url), '..')
const ROOT_DIR = resolve(SCRIPT_DIR, '../..')
const SCAN_ROOT = resolve(ROOT_DIR, 'src/renderer')
const RULE_ID = 'react-hooks/exhaustive-deps'
// 允许以 warn 级出现在共享 eslint 配置里的规则。lint 走 --quiet，凡是没登记的 warn 规则都会被吞。
const AllowedWarnRules = new Set([RULE_ID])
const unexpectedArguments = process.argv.slice(2)

if (unexpectedArguments.length > 0) {
  console.error(`reactHookDeps 不接受参数：${unexpectedArguments.join(' ')}`)
  process.exit(2)
}

function toPosix(filePath) {
  return relative(ROOT_DIR, filePath).split(sep).join('/')
}

/** 只开一条规则、不加载 tsconfig（这条规则不需要类型信息），比复用主配置快一个量级。 */
function buildLintConfig() {
  return [
    {
      files: ['**/*.{ts,tsx}'],
      languageOptions: {
        ecmaVersion: 'latest',
        parser: tsParser,
        parserOptions: { ecmaFeatures: { jsx: true }, project: false },
        sourceType: 'module',
      },
      plugins: { 'react-hooks': reactHooks },
      rules: { [RULE_ID]: 'warn' },
    },
  ]
}

async function collectViolations() {
  const eslint = new ESLint({
    cwd: ROOT_DIR,
    overrideConfigFile: true,
    overrideConfig: buildLintConfig(),
  })
  const results = await eslint.lintFiles([SCAN_ROOT])
  const violations = []

  for (const result of results) {
    const hits = result.messages.filter((message) => message.ruleId === RULE_ID)
    for (const hit of hits) {
      violations.push(`${toPosix(result.filePath)}:${hit.line}:${hit.column}: ${hit.message}`)
    }
  }

  return violations
}

/** 静态核对共享配置：flat config 数组里所有 warn 级规则都必须在登记表内。 */
async function collectUnregisteredWarnRules() {
  const configModule = await import(resolve(ROOT_DIR, 'eslint.config.mjs'))
  const flatConfig = configModule.default
  const offenders = new Set()

  for (const block of Array.isArray(flatConfig) ? flatConfig : []) {
    for (const [ruleId, severity] of Object.entries(block?.rules ?? {})) {
      const level = Array.isArray(severity) ? severity[0] : severity
      if (level !== 'warn' && level !== 1) continue
      if (!AllowedWarnRules.has(ruleId)) offenders.add(ruleId)
    }
  }

  return [...offenders].sort()
}

const violations = await collectViolations()
const unregisteredWarnRules = await collectUnregisteredWarnRules()

if (violations.length > 0) {
  console.error(`reactHookDeps 探针失败：${RULE_ID} 必须为零，发现 ${violations.length} 条。`)
  for (const violation of violations) console.error(`  - ${violation}`)
  console.error(
    `请补全依赖表；确属稳定 ref / 稳定函数 / 刻意细粒度订阅时，写` +
      ` \`// eslint-disable-next-line ${RULE_ID} -- <原因>\`。`
  )
}

if (unregisteredWarnRules.length > 0) {
  console.error(
    'reactHookDeps 探针失败：eslint.config.mjs 出现未登记的 warn 级规则。' +
      '`bun run lint` 走 --quiet 只收 error，warn 会被静默吞掉——' +
      '要么把规则提到 error，要么为该 warn 规则建立独立的零容忍检查。'
  )
  for (const ruleId of unregisteredWarnRules) console.error(`  - ${ruleId}`)
}

if (violations.length > 0 || unregisteredWarnRules.length > 0) process.exit(1)

console.log(`OK: reactHookDeps 零告警——${RULE_ID} 0 条，eslint warn 规则清单已核对。`)
