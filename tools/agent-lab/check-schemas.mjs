#!/usr/bin/env bun
// 用途:工具 schema 契约完整性检查(check 链一环)——消费各包 **dist 产物**,不 import 源码深路径。
// 拆仓铁律(ecosystem-repo-topology §七.3 / package-extraction-map 批 0④):契约以 dist 产物交换,
// 不以源码可达性交换——浏览器仓 build 随包分发 dist/schema-bundle.json,消费方在此只读产物。
//
// 防线分工(2026-07-24 K2 拆仓后):
//  本仓只剩 browser 面两道防线;①system-tools 零参数退化、②agent-workflow IR 行为门、
//  ④kernel-protocol 协议快照保形已随 kernel 簇落户 sibling 仓 velaros-kernel(scripts/check-schemas.mjs),
//  勿在本仓复刻,避免双跑漂移。
//  ① 零参数退化(browser):带 transform 的 zod schema 若未走 io:'input' 会退化成零参数兜底工具
//     (真实事故);dist bundle 产出期(createToolSchemaBundle,io:'input')已硬拦抛错,此处再用
//     declaredParameterCount 对齐 inputSchema.properties 复核,双保险。
//  ③ browser 模型面保形:40 工具 inputSchema 哈希对 baselines/browser-input-schemas.json 基线。
// 有意的 schema 变化:SCHEMA_BASELINE_UPDATE=1 bun tools/agent-lab/check-schemas.mjs 重生成基线,
// 并在提交信息里说明差异。
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const RepoRoot = resolve(HERE, '..', '..')
const BaselinePath = join(HERE, 'baselines', 'browser-input-schemas.json')

// 被锁工具包的 dist 产物(消费方只读产物,不 import 各包 src 深路径)。
const LockedToolBundles = [
  {
    package: '@velaros/browser-tools',
    bundlePath: join(RepoRoot, 'packages', 'browser-tools', 'dist', 'schema-bundle.json'),
    buildHint: 'bun run --cwd packages/browser-tools generate:schema-bundle',
  },
]

function stableStringify(value) {
  return JSON.stringify(value, (_key, val) => {
    if (val && typeof val === 'object' && !Array.isArray(val)) return Object.fromEntries(Object.entries(val).sort(([a], [b]) => a.localeCompare(b)))
    return val
  })
}

// 消费一个 dist bundle 产物,缺失即失败(不静默跳过),返回 label→collection 映射供后续防线复用。
function loadLockedToolBundle({ package: packageName, bundlePath, buildHint }) {
  if (!existsSync(bundlePath)) {
    console.error(`❌ ${packageName}: 找不到 dist schema bundle(${bundlePath})——请先 build 该包:${buildHint}`)
    return null
  }
  const artifact = JSON.parse(readFileSync(bundlePath, 'utf8'))
  const collections = new Map(artifact.collections.map((collection) => [collection.label, collection]))
  return { packageName, collections }
}

// 对一个产物集合做零参数退化复核:声明了字段却 inputSchema 零 properties = 退化事故形态。
function assertNoZeroParamDegradation(label, tools) {
  let ok = true
  for (const tool of tools) {
    const propCount = Object.keys(tool.inputSchema?.properties ?? {}).length
    if ((tool.declaredParameterCount ?? 0) > 0 && propCount === 0) {
      console.error(`❌ ${label}/${tool.name}: 声明 ${tool.declaredParameterCount} 个字段但 JSON schema 零参数——退化事故形态`)
      ok = false
    }
  }
  return ok
}

let failed = false

// ── 防线①:被锁工具包 dist 产物存在 + 无零参数退化
const loadedBundles = new Map()
for (const spec of LockedToolBundles) {
  const loaded = loadLockedToolBundle(spec)
  if (!loaded) {
    failed = true
    continue
  }
  loadedBundles.set(spec.package, loaded)
  for (const [label, collection] of loaded.collections) {
    if (!assertNoZeroParamDegradation(label, collection.tools)) failed = true
    console.info(`✓ ${label}: ${collection.tools.length} 工具 dist 产物完整`)
  }
}

// ── 防线③:browser 模型面哈希对基线(消费 browser-tools dist 产物)
const browserBundle = loadedBundles.get('@velaros/browser-tools')
if (browserBundle) {
  const browserCollection = browserBundle.collections.get('browser-tools')
  const current = { __sharedDefs: createHash('sha256').update(stableStringify(browserCollection.$defs)).digest('hex') }
  for (const tool of browserCollection.tools) {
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
      console.info(`✓ browser 模型面 ${browserCollection.tools.length} 工具与基线一致`)
    }
  }
}

process.exit(failed ? 1 : 0)
