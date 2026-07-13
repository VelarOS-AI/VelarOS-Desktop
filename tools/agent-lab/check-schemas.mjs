#!/usr/bin/env bun
// 用途:工具 schema 完整性检查(check 链一环)——两道防线:
//  ① 零参数退化:带 transform 的 zod schema 若未走 io:'input' 转换会抛错,
//     运行时曾静默退化成零参数兜底工具(真实事故);此处在构建期硬拦。
//  ② browser 模型面保形:40 工具 inputSchema 哈希对 baselines/ 基线,防止重构静默改模型面。
// 有意的 schema 变化:SCHEMA_BASELINE_UPDATE=1 bun tools/agent-lab/check-schemas.mjs 重生成基线,
// 并在提交信息里说明差异。
import '../../src/shared/extensions'

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { browserTools } from '../../packages/browser-tools/src/Collection'
import { createToolSchemaBundle } from '../../packages/core/src/tool-contract/schema-bundle'
import { systemProjectTools, systemTools } from '../../packages/system-tools/src/Collection'

const HERE = dirname(fileURLToPath(import.meta.url))
const BaselinePath = join(HERE, 'baselines', 'browser-input-schemas.json')

function stableStringify(value) {
  return JSON.stringify(value, (_key, val) => {
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      return Object.fromEntries(Object.entries(val).sort(([a], [b]) => a.localeCompare(b)))
    }
    return val
  })
}

function bundleOf(collection) {
  const sources = Object.entries(collection).map(([name, tool]) => ({
    name,
    description: '',
    schema: tool.schema,
  }))
  return createToolSchemaBundle(sources)
}

let failed = false

// ── 防线①:全部包级工具集 bundle 构建不抛 + 无零参数退化
for (const [label, collection] of [
  ['browser-tools', browserTools],
  ['system-tools', systemTools],
  ['system-project-tools', systemProjectTools],
]) {
  let bundle
  try {
    bundle = bundleOf(collection)
  } catch (error) {
    console.error(`❌ ${label}: schema bundle 构建抛错(疑 transform 未走 io:'input'):${error.message}`)
    failed = true
    continue
  }
  for (const tool of bundle.tools) {
    const props = tool.inputSchema?.properties ?? {}
    const zodShape = collection[tool.name]?.schema?.shape ?? {}
    if (Object.keys(zodShape).length > 0 && Object.keys(props).length === 0) {
      console.error(`❌ ${label}/${tool.name}: zod 有 ${Object.keys(zodShape).length} 个字段但 JSON schema 零参数——退化事故形态`)
      failed = true
    }
  }
  console.info(`✓ ${label}: ${bundle.tools.length} 工具 bundle 完整`)
}

// ── 防线②:browser 模型面哈希对基线
const bundle = bundleOf(browserTools)
const current = { __sharedDefs: createHash('sha256').update(stableStringify(bundle.$defs)).digest('hex') }
for (const tool of bundle.tools) {
  current[tool.name] = createHash('sha256').update(stableStringify(tool.inputSchema)).digest('hex')
}

if (process.env.SCHEMA_BASELINE_UPDATE === '1' || !existsSync(BaselinePath)) {
  writeFileSync(BaselinePath, JSON.stringify(current, null, 2))
  console.info(`✓ 基线已${existsSync(BaselinePath) ? '更新' : '生成'}:${BaselinePath}`)
} else {
  const baseline = JSON.parse(readFileSync(BaselinePath, 'utf8'))
  const changed = Object.keys({ ...baseline, ...current }).filter((k) => baseline[k] !== current[k])
  if (changed.length) {
    console.error(`❌ browser 模型面 schema 与基线不一致:${changed.join(', ')}`)
    console.error('   有意变化请 SCHEMA_BASELINE_UPDATE=1 重生成并在提交里说明。')
    failed = true
  } else {
    console.info(`✓ browser 模型面 ${bundle.tools.length} 工具与基线一致`)
  }
}

process.exit(failed ? 1 : 0)
