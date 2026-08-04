#!/usr/bin/env bun
// 用途：构造级探针——守住 canonical 工具 identity、自定义 Agent 配置和 main bundle。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createToolTransportProjection } from '@velaros-ai/agent'
import { parseCustomAgentToolCategories } from '../../apps/desktop/src/main/agent/custom-agents/CustomAgentToolCategories.ts'

let assertions = 0
function step(name, run) {
  run()
  assertions += 1
  console.log(`  ok - ${name}`)
}

console.log('toolIdentityWiring: canonical 工具 identity 构造级探针')

step('① transport plan 从完整注册目录编译，可见工具只做稳定投影', () => {
  const registered = ['mcp.github:read', 'mcp..github:read', 'project:read']
  const projection = createToolTransportProjection(registered, ['mcp..github:read'])
  const providerName = projection.visibleCanonicalToProvider['mcp..github:read']
  assert.ok(providerName)
  assert.equal(projection.plan.providerToCanonical[providerName], 'mcp..github:read')
  assert.deepEqual(Object.keys(projection.visibleCanonicalToProvider), ['mcp..github:read'])
  assert.equal(
    createToolTransportProjection(registered, ['project:read', 'mcp..github:read'])
      .visibleCanonicalToProvider['mcp..github:read'],
    providerName
  )

  const registrySource = readFileSync(
    new URL('../../apps/desktop/src/main/tools/ToolRegistry.ts', import.meta.url),
    'utf8'
  )
  assert.ok(registrySource.includes('createToolTransportProjection('))
  assert.ok(registrySource.includes('[...this.registry.keys()]'))
})

step('② 自定义 Agent 的未知分类直接丢弃，不继承默认工具面', () => {
  assert.deepEqual(parseCustomAgentToolCategories('unknown-category'), [])
  assert.equal(parseCustomAgentToolCategories(undefined), null)
})

step('③ production 与 dev-fast main bundle 都内联 Development mod', () => {
  const bundledPackages = JSON.parse(
    readFileSync(
      new URL('../build/mainBundledPlatformPackages.json', import.meta.url),
      'utf8'
    )
  )
  assert.ok(bundledPackages.includes('@velaros-ai/development'))

  const productionSource = readFileSync(
    new URL('../../electron.vite.config.ts', import.meta.url),
    'utf8'
  )
  assert.match(productionSource, /import mainBundledPlatformPackages from/)
  assert.match(productionSource, /exclude:\s*\[\.\.\.mainBundledPlatformPackages,/)
  const devFastSource = readFileSync(
    new URL('../../scripts/dev/devFast.mjs', import.meta.url),
    'utf8'
  )
  assert.match(devFastSource, /require\(['"]\.\.\/build\/mainBundledPlatformPackages\.json['"]\)/)
  assert.match(devFastSource, /for \(const name of MainBundledPlatformPackages\)/)
})

console.log(`OK: toolIdentityWiring 探针全绿，共 ${assertions} 个断言点。`)
