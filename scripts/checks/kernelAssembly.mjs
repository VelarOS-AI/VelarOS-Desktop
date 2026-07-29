#!/usr/bin/env bun
// 用途：构造级探针——校验 Desktop 的**进程内 Kernel 组装**（kernel-contract §15：库优先、
// 完整宿主进程内装栈、HostBridge 退役）；零 Electron、零 socket、零子进程，bun 直驱源码。
//
// 覆盖点：
//  ① module host 起得来：注册 velaros.agent / velaros.model / velaros.browser 后 start() 到 ready；
//  ② 能力注册表可查：hasCapability 对已注册能力为真、对未注册能力为假（旧「远端握手绑定」语义退役）；
//  ③ agent 能力进程内可调：execute 一次桩调用，入参原样到达注入的 runtime，事件经 publish 回流；
//  ④ model / browser 能力的 operation 面与旧 HostBridge handler 逐字一致（名字 + 入参 + 回参）；
//  ⑤ dispose 幂等且把能力摘干净；
//  ⑥ kernel 后台任务的 turn-context 源经 Desktop FanIn 在三空间都投递（gate1 白名单与
//     gate2 `source.scopes` 同底；曾因空间化重构降级成 `scopes: []` 而恒 false）。
//  ⑦ 记忆后端的分层装配：`velaros.memory.store.<id>` token 族解析（权威单选 / 派生多选 / 枚举）、
//     `derived: []` 与纯权威层逐字等价、叠加不产生第三个后端身份、装配好的叠加体原样递给适配器。
import assert from 'node:assert/strict'

import { AgentCapability, createAgentKernelModule, KernelBackgroundJobManager } from '@velaros-ai/agent'
import {
  listRegisteredMemoryStoreBackends,
  resolveMemoryDerivedIndexBackends,
  resolveMemoryStoreBackend,
} from '@velaros-ai/memory/adapter-kernel'
import { createLayeredMemoryStoreBackend } from '@velaros-ai/memory/backend'

import { ChatTurnContextFanIn } from '../../apps/desktop/src/main/chat/turncontext/FanIn.ts'
import {
  createDesktopBrowserKernelModule,
  createDesktopModelKernelModule,
  DesktopBrowserCapability,
  DesktopModelCapability,
} from '../../apps/desktop/src/main/kernel/CapabilityModules.ts'
import { DesktopKernelRuntime } from '../../apps/desktop/src/main/kernel/Runtime.ts'
import {
  createDesktopMemoryStoreRegistry,
  createResolvedMemoryStorePort,
} from '../../apps/desktop/src/main/memory/StoreRegistry.ts'
import { spaceRegistry } from '../../apps/desktop/src/shared/capabilities/DesktopCapabilityScopeDescriptors.ts'
import { resolveTurnContextSourceScopes } from '../../apps/desktop/src/shared/capabilities/DesktopTurnContextPolicy.ts'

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

// ⑥ kernel 后台任务 → Desktop turn-context FanIn 的投递接缝。
const jobManager = new KernelBackgroundJobManager()
const taskSource = jobManager.createTurnContextSource(
  resolveTurnContextSourceScopes('task.lifecycle')
)
const turnContextFanIn = new ChatTurnContextFanIn()
turnContextFanIn.register(taskSource)

const turnContextSessionId = 'kernel-assembly-probe'
const finishedJob = jobManager.start({
  sessionId: turnContextSessionId,
  kind: 'probe',
  label: '探针任务',
})
jobManager.complete(finishedJob.id, { result: 'ok' })
jobManager.start({ sessionId: turnContextSessionId, kind: 'probe', label: '仍在跑' })

// 声明了 task.lifecycle 的空间 = gate1 白名单反查结果；断言不写死枚举，新空间自动纳入。
const taskLifecycleSpaces = spaceRegistry
  .list()
  .map((descriptor) => descriptor.id)
  .filter((space) => resolveTurnContextSourceScopes('task.lifecycle').includes(space))

step('⑥ task.lifecycle 的 scopes 非空且与 gate1 白名单同底', () => {
  assert.ok(taskLifecycleSpaces.length > 0, 'gate1 白名单里没有任何空间声明 task.lifecycle')
  assert.deepEqual([...taskSource.scopes].sort(), [...taskLifecycleSpaces].sort())
})

step('⑥ 声明了 task.lifecycle 的每个空间都真的收到 delta 与 anchor（gate2 不再恒 false）', () => {
  for (const space of taskLifecycleSpaces) {
    const snapshot = turnContextFanIn.peek(turnContextSessionId, space, { includeModelOnly: true })
    assert.deepEqual(
      snapshot.deltas.map((delta) => delta.sourceId),
      ['task.lifecycle'],
      `空间 ${space} 没拿到 task.lifecycle delta`
    )
    assert.deepEqual(
      snapshot.anchors.map((anchor) => anchor.key),
      ['running-jobs'],
      `空间 ${space} 没拿到运行中任务 anchor`
    )
  }
})

step('⑥ 空 scopes 直接拒载，不留「注册成功但恒不投递」的静默态', () => {
  assert.throws(() => jobManager.createTurnContextSource([]))
})

// ─── ⑦：记忆后端的分层装配（§九 9.2 权威层恒在、派生层可摘） ─────────────────
{
  /** 最小权威后端：只实现窄端口的三个必备动词，够解析与叠加用。 */
  const authorityBackend = (id = 'probe-authority') => ({
    descriptor: { id, role: 'authority', displayName: `Probe ${id}`, verbs: ['capture', 'recall', 'inspect'] },
    capture: () => ({ evidence: { id: 'e1' } }),
    captureBatch: () => ({ evidence: [], insertedCount: 0, treeVersion: 0 }),
    recall: () => [],
    getItem: () => null,
    inspect: () => ({ backendId: id, itemCount: 7, pendingCount: 1, version: 3 }),
  })

  /** 最小派生索引：角色是解析期的安全判据，因此这一格必须是 `derived-index`。 */
  const derivedBackend = (id = 'probe-vector') => ({
    descriptor: { id, role: 'derived-index', displayName: `Probe ${id}`, verbs: ['recall', 'inspect'] },
    indexVersion: { schema: 1, embedding: 'probe:model:8' },
    isStale: () => true,
    capture: () => {
      throw new Error('派生索引不吃原始证据')
    },
    captureBatch: () => {
      throw new Error('派生索引不吃原始证据')
    },
    recall: () => [],
    getItem: () => null,
    inspect: () => ({ backendId: id, itemCount: 2, pendingCount: 0, version: 1 }),
    indexEvidence: async () => 0,
    rebuild: async () => ({ indexedCount: 0, removedOrphanCount: 0, version: 'probe' }),
    removePointers: async () => 0,
    dropIndex: async () => {},
  })

  step('⑦ token 族解析：权威层单选跳过派生索引，派生层只收派生索引', () => {
    const registry = createDesktopMemoryStoreRegistry()
    registry.register(derivedBackend())
    registry.register(authorityBackend())

    // 优先序里点名了派生索引也不给：它不持内容，被当权威层用 = 静默丢数据。
    assert.equal(resolveMemoryStoreBackend({ registry, preference: ['probe-vector'] }), undefined)
    assert.equal(
      resolveMemoryStoreBackend({ registry, preference: ['probe-vector', 'probe-authority'] })
        ?.descriptor.id,
      'probe-authority'
    )
    assert.deepEqual(
      resolveMemoryDerivedIndexBackends(registry, ['probe-authority', 'probe-vector']).map(
        (backend) => backend.descriptor.id
      ),
      ['probe-vector']
    )
    // 诊断面读的是同一张表，不另开一条枚举路。
    assert.deepEqual(
      listRegisteredMemoryStoreBackends(registry, registry.backendIds).map(
        (descriptor) => descriptor.id
      ),
      ['probe-vector', 'probe-authority']
    )
  })

  const bareAuthority = authorityBackend()
  const bareLayered = createLayeredMemoryStoreBackend({ authority: bareAuthority, derived: [] })
  const bareStats = await bareLayered.inspect()
  const bareRebuild = await bareLayered.rebuildDerivedIndexes()

  step('⑦ derived 为空 = 与纯权威层逐字等价（开箱不装索引的用户行为零变化）', () => {
    assert.equal(bareLayered.descriptor.id, bareAuthority.descriptor.id)
    assert.equal(bareLayered.descriptor.displayName, bareAuthority.descriptor.displayName)
    assert.deepEqual([...bareLayered.derivedDescriptors], [])
    assert.equal(bareLayered.hasStaleDerivedIndex(), false)
    assert.deepEqual(bareStats, bareAuthority.inspect())
    assert.deepEqual(bareRebuild, [])
  })

  const stackedAuthority = authorityBackend()
  const stackedLayered = createLayeredMemoryStoreBackend({
    authority: stackedAuthority,
    derived: [derivedBackend()],
  })
  const stackedStats = await stackedLayered.inspect()

  step('⑦ 叠加体不产生第三个身份，且叠加态经 inspect().details 可读', () => {
    assert.equal(stackedLayered.descriptor.id, stackedAuthority.descriptor.id, '叠加不许铸一个新后端 id')
    assert.deepEqual(
      stackedLayered.derivedDescriptors.map((descriptor) => descriptor.id),
      ['probe-vector']
    )
    assert.equal(stackedLayered.hasStaleDerivedIndex(), true)
    assert.equal(stackedStats.details['derived:probe-vector'], 2)
    assert.equal(stackedStats.details['derived:probe-vector:stale'], 'yes')
  })

  step('⑦ 装配好的叠加体经解析端口原样递给适配器（不会退化成裸权威层）', () => {
    const layered = createLayeredMemoryStoreBackend({
      authority: authorityBackend(),
      derived: [derivedBackend()],
    })
    const port = createResolvedMemoryStorePort(layered)
    assert.deepEqual([...port.preference], [layered.descriptor.id])
    assert.equal(resolveMemoryStoreBackend(port), layered)
    // 只有一格：问别的 id 一律落空，端口不会替适配器猜第二个后端。
    assert.equal(
      resolveMemoryStoreBackend({ registry: port.registry, preference: ['probe-vector'] }),
      undefined
    )
  })
}

console.log(`OK: kernelAssembly 探针全绿，共 ${assertions} 个断言点。`)
