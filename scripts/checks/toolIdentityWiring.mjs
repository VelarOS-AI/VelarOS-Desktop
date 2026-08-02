#!/usr/bin/env bun
// 用途：构造级探针——守住工具 identity clean break 的四条真实边界：
//  ① 老会话里的非 canonical 历史工具名只能成为不可执行占位，不得炸注册表；
//  ② 旧权限项未经用户复核时必须 fail-closed；
//  ③ 自定义 Agent 的旧工具分类不能回落成「继承全部默认工具」；
//  ④ Development mod 必须卷入 main 的生产与 dev-fast bundle，避免启动期裸 require。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { parseCustomAgentToolCategories } from '../../apps/desktop/src/main/agent/custom-agents/CustomAgentToolCategories.ts'
import { resolveEffectiveDisabledToolNames } from '../../apps/desktop/src/main/tools/DesktopToolPermissionPolicy.ts'
import { createTurnToolTransportNamePlan } from '../../apps/desktop/src/main/tools/ToolTransportHistory.ts'

let assertions = 0
function step(name, run) {
  run()
  assertions += 1
  console.log(`  ok - ${name}`)
}

console.log('toolIdentityWiring: 工具 identity clean-break 构造级探针')

step('① 非 canonical 历史名只生成历史占位，不进入 canonical transport plan', () => {
  const plan = createTurnToolTransportNamePlan(['project:read'], ['ws_read', 'system:run'])
  assert.equal(plan.canonicalToProvider['ws_read'], undefined)
  assert.ok(plan.canonicalToProvider['project:read'])
  assert.ok(plan.canonicalToProvider['system:run'])
  const registrySource = readFileSync(
    new URL('../../apps/desktop/src/main/tools/ToolRegistry.ts', import.meta.url),
    'utf8'
  )
  assert.match(registrySource, /createTurnToolTransportNamePlan\(\s*visibleEntries\.map/)
})

step('② 权限复核未完成时，所有当前已知工具都进入有效禁用集', () => {
  assert.deepEqual(
    resolveEffectiveDisabledToolNames(
      { disabledToolNames: ['ws_read'], toolPermissionReviewRequired: true },
      ['project:read', 'system:run']
    ).sort(),
    ['project:read', 'system:run', 'ws_read']
  )
})

step('③ 自定义 Agent 只声明旧分类时保留显式空集，不继承默认工具面', () => {
  assert.deepEqual(parseCustomAgentToolCategories('workspace'), [])
  assert.equal(parseCustomAgentToolCategories(undefined), null)
})

step('④ production 与 dev-fast main bundle 都内联 Development mod', () => {
  const productionSource = readFileSync(
    new URL('../../electron.vite.config.ts', import.meta.url),
    'utf8'
  )
  assert.match(
    productionSource,
    /externalizeDeps:\s*\{[\s\S]*?exclude:\s*\[[\s\S]*?['"]@velaros-ai\/development['"][\s\S]*?\]/
  )
  const devFastSource = readFileSync(
    new URL('../../scripts/dev/devFast.mjs', import.meta.url),
    'utf8'
  )
  assert.match(
    devFastSource,
    /const MainBundledPlatformPackages = \[[\s\S]*?['"]@velaros-ai\/development['"][\s\S]*?\]/
  )
})

console.log(`OK: toolIdentityWiring 探针全绿，共 ${assertions} 个断言点。`)
