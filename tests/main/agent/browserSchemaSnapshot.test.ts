import '../../setup/bunExtensions'

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, test } from 'bun:test'

import { browserTools } from '../../../packages/browser-tools/src/Collection'
import { createToolSchemaBundle } from '../../../packages/core/src/tool-contract/schema-bundle'

// 战役四 C4-5 快照锁:browser schema 片段化重构必须对模型面 JSON schema 保形。
// 基线文件在重构前生成提交;重构后本测试断言每个工具的 inputSchema 逐字节不变。
// 若有"有意"的 schema 变化,重新生成基线并在提交信息里说明差异。
// 重新生成:BROWSER_SCHEMA_SNAPSHOT_UPDATE=1 bun test tests/main/agent/browserSchemaSnapshot.test.ts

const SnapshotPath = join(import.meta.dir, '__snapshots__', 'browser-input-schemas.json')

function stableStringify(value: unknown): string {
  return JSON.stringify(value, (_key, val) => {
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      return Object.fromEntries(Object.entries(val as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
    }
    return val
  })
}

function buildCurrentSnapshot(): Record<string, string> {
  const sources = Object.entries(browserTools).map(([name, tool]) => ({
    name,
    description: '',
    schema: (tool as { schema: never }).schema,
  }))
  const bundle = createToolSchemaBundle(sources)
  const snapshot: Record<string, string> = {}
  // $defs 参与哈希:共享定义漂移也要暴露(逐工具 inputSchema 可能引用 $defs)。
  const defsHash = createHash('sha256').update(stableStringify(bundle.$defs)).digest('hex')
  snapshot.__sharedDefs = defsHash
  for (const tool of bundle.tools) {
    snapshot[tool.name] = createHash('sha256').update(stableStringify(tool.inputSchema)).digest('hex')
  }
  return snapshot
}

describe('browser 工具 JSON schema 快照锁', () => {
  test('全部 browser 工具 input schema 与基线逐工具一致(schema 转换零退化)', () => {
    const current = buildCurrentSnapshot()
    // 任何工具退化成零参数兜底 schema 都会改变哈希——历史事故形态(io:input)由此拦截。
    expect(Object.keys(current).length).toBeGreaterThan(10)

    if (process.env.BROWSER_SCHEMA_SNAPSHOT_UPDATE === '1' || !existsSync(SnapshotPath)) {
      writeFileSync(SnapshotPath, JSON.stringify(current, null, 2))
      return
    }

    const baseline = JSON.parse(readFileSync(SnapshotPath, 'utf8')) as Record<string, string>
    const changed = Object.keys({ ...baseline, ...current }).filter(
      (name) => baseline[name] !== current[name]
    )
    expect(changed).toEqual([])
  })
})
