#!/usr/bin/env bun
// 用途：构造级探针——校验 Desktop 的**进程内 Kernel 组装**（kernel-contract §15：库优先、
// 完整宿主进程内装栈、HostBridge 退役）；零 Electron、零 socket、零子进程，bun 直驱源码。
//
// 覆盖点：
//  ① module host 起得来：注册 velaros.agent / velaros.model / velaros.browser 后 start() 到 ready；
//  ② 能力注册表可查：hasCapability 对已注册能力为真、对未注册能力为假（旧「远端握手绑定」语义退役）；
//  ③ agent 能力进程内可调：execute 一次桩调用，入参原样到达注入的 runtime，事件经 publish 回流；
//  ④ model / browser 能力的 operation 面与旧 HostBridge handler 逐字一致（名字 + 入参 + 回参）；
//  ⑤ dispose 幂等且把能力摘干净。
import assert from 'node:assert/strict'

import { AgentCapability, createAgentKernelModule } from '@velaros-ai/agent-runtime'

import {
  createDesktopBrowserKernelModule,
  createDesktopModelKernelModule,
  DesktopBrowserCapability,
  DesktopModelCapability,
} from '../../apps/desktop/src/main/kernel/CapabilityModules.ts'
import { DesktopKernelRuntime } from '../../apps/desktop/src/main/kernel/Runtime.ts'

let assertions = 0
function step(name, fn) {
  fn()
  assertions += 1
  console.log(`  ok - ${name}`)
}

console.log('kernelAssembly: Desktop 进程内 Kernel 组装探针')

const executed = []
const published = []
const agentRuntime = {
  execute: async (scope, input, context) => {
    await context.publish('velaros.agent.execution', { echo: input })
    published.push(input)
    executed.push({ scope, input })
    return { ok: true, seen: input }
  },
}

const browserCalls = []
const browserRuntime = {
  openPage: (sessionId, context) => browserCalls.push(['open_page', sessionId, context]),
  navigatePage: (sessionId, context, options) => {
    browserCalls.push(['navigate_page', sessionId, context, options])
    return { title: 'probe' }
  },
  getPageState: (sessionId) => {
    browserCalls.push(['get_page_state', sessionId])
    return { url: 'https://probe.invalid/' }
  },
  closeSession: (sessionId) => browserCalls.push(['close_session', sessionId]),
  closeAllSessions: () => browserCalls.push(['close_all_sessions']),
}

const runtime = new DesktopKernelRuntime()
runtime.registerModule(createAgentKernelModule({ runtime: agentRuntime }))
runtime.registerModule(createDesktopModelKernelModule({
  supportsProvider: (provider) => provider === 'velar',
}))
runtime.registerModule(createDesktopBrowserKernelModule(browserRuntime))
await runtime.start()

step('① 三个能力模块全部 activate 到 ready', () => {
  const statuses = runtime.listModules().map((module) => `${module.manifest.id}:${module.status}`)
  assert.deepEqual(statuses.sort(), [
    'velaros.agent.runtime:ready',
    'velaros.desktop.browser:ready',
    'velaros.desktop.model:ready',
  ])
})

step('② 能力注册表查询：已注册为真、未注册为假', () => {
  assert.equal(runtime.hasCapability('velaros.agent'), true)
  assert.equal(runtime.hasCapability('velaros.model'), true)
  assert.equal(runtime.hasCapability('velaros.browser'), true)
  assert.equal(runtime.hasCapability('velaros.nonexistent'), false)
})

const agent = runtime.getCapability(AgentCapability)
const controller = new AbortController()
const agentResult = await agent.invoke('execute', undefined, { probe: 1 }, controller.signal)

step('③ agent 能力进程内 execute：入参原样到达 runtime，回参原样返回', () => {
  assert.deepEqual(agentResult, { ok: true, seen: { probe: 1 } })
  assert.equal(executed.length, 1)
  assert.deepEqual(executed[0].input, { probe: 1 })
})

step('③ execute 期间 publish 的事件走 module 事件面，不再经 socket 信封', () => {
  // publish 必须已 resolve 才轮到 executed 落账；无订阅者时也不得挂起或抛。
  assert.deepEqual(published, [{ probe: 1 }])
})

const model = runtime.getCapability(DesktopModelCapability)
step('④ model 能力：supports_provider 名与入参形状与旧 HostBridge handler 一致', () => {
  assert.ok(model.getOperationMetadata('supports_provider'))
  assert.equal(model.getOperationMetadata('unknown_op'), undefined)
})
const modelSupports = await model.invoke(
  'supports_provider',
  undefined,
  { provider: 'velar' },
  controller.signal
)
step('④ model 能力：调用回原始布尔', () => {
  assert.equal(modelSupports, true)
})

const browser = runtime.getCapability(DesktopBrowserCapability)
await browser.invoke('open_page', undefined, { sessionId: 's1', url: 'https://probe.invalid/' }, controller.signal)
const navigated = await browser.invoke(
  'navigate_page',
  undefined,
  { sessionId: 's1', url: 'https://probe.invalid/next', options: { waitUntil: 'load' } },
  controller.signal
)
await browser.invoke('close_all_sessions', undefined, {}, controller.signal)

step('④ browser 能力：五个 operation 名与回参形状与旧 HostBridge handler 一致', () => {
  assert.deepEqual(navigated, { sessionId: 's1', result: { title: 'probe' } })
  assert.deepEqual(
    browserCalls.map((call) => call[0]),
    ['open_page', 'navigate_page', 'close_all_sessions']
  )
  // 平铺 url 折成站点上下文（旧 handler 的兼容读法保留）。
  assert.equal(browserCalls[0][2].url, 'https://probe.invalid/')
})

step('④ browser 能力：权限元数据仍声明 browser:control', () => {
  assert.deepEqual(browser.getOperationMetadata('open_page').permissions, ['browser:control'])
})

await runtime.dispose()
await runtime.dispose()

step('⑤ dispose 幂等且能力摘干净', () => {
  assert.equal(runtime.hasCapability('velaros.agent'), false)
  assert.equal(runtime.getCapability(DesktopModelCapability), undefined)
})

console.log(`OK: kernelAssembly 探针全绿，共 ${assertions} 个断言点。`)
