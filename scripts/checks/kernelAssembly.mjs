#!/usr/bin/env bun
// 用途：构造级探针——校验 Desktop 的**进程内 Kernel 组装**（kernel-contract §15：库优先、
// 完整宿主进程内装栈、HostBridge 退役）；零 Electron、零 socket、零子进程，bun 直驱源码。
//
// 覆盖点：
//  ① module host 起得来：注册 velaros.agent / velaros.model / velaros.browser 后 start() 到 ready；
//  ② 能力注册表可查：hasCapability 对已注册能力为真、对未注册能力为假（旧「远端握手绑定」语义退役）；
//  ③ agent 能力进程内可调：execute 一次桩调用，入参原样到达注入的 runtime，事件经 publish 回流；
//  ④ model / browser 直接消费各领域包公开 module，严格 wire 校验与生命周期不在 Desktop 复制；
//  ⑤ dispose 幂等且把能力摘干净；
//  ⑥ kernel 后台任务的 turn-context 源经 Desktop FanIn 在三空间都投递（gate1 白名单与
//     gate2 `source.scopes` 同底；曾因空间化重构降级成 `scopes: []` 而恒 false）。
//  ⑦ 记忆后端的分层装配：`velaros.memory.store.<id>` token 族解析（权威单选 / 派生多选 / 枚举）、
//     `derived: []` 与纯权威层逐字等价、叠加不产生第三个后端身份、装配好的叠加体原样递给适配器；
//  ⑧ 文件权威层的作用域根对应关系（§九 9.5 双轨）：三空间的 scopeId 各有一条根、项目面落仓内
//     `.velaros/memory`、共享池标 system 而非 global、函数式重求值（换项目不重建后端）。
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { AgentCapability, createAgentKernelModule, KernelBackgroundJobManager } from '@velaros-ai/agent'
import { BrowserRuntimeCapability, createBrowserKernelModule } from '@velaros-ai/browser/runtime'
import {
  listRegisteredMemoryStoreBackends,
  mountMemoryAdapter,
  resolveMemoryDerivedIndexBackends,
  resolveMemoryStoreBackend,
} from '@velaros-ai/memory/adapter-kernel'
import { createLayeredMemoryStoreBackend } from '@velaros-ai/memory/backend'
import { scopeTypeForScopeId, SYSTEM_MEMORY_SCOPE } from '@velaros-ai/memory'
import { createModelKernelModule, ModelCapability } from '@velaros-ai/model'
import { Kernel } from '@velaros-ai/kernel/runtime'

import { ChatTurnContextFanIn } from '../../src/main/chat/turncontext/FanIn.ts'
import { resolveDesktopMemoryScope } from '../../src/mods/memory/main/DesktopMemoryScope.ts'
import { createDesktopMemoryFilesScopeRoots } from '../../src/mods/memory/main/FilesScopeRoots.ts'
import { createDesktopMemoryStoreRegistry } from '../../src/mods/memory/main/StoreRegistry.ts'
import { spaceRegistry } from '../../src/shared/capabilities/DesktopCapabilityScopeDescriptors.ts'
import { WorkspaceSpaceKind as Scope } from '../../src/shared/capabilities/DesktopCapabilityScopes.ts'
import { resolveTurnContextSourceScopes } from '../../src/shared/capabilities/DesktopTurnContextPolicy.ts'

let assertions = 0
function step(name, fn) {
  fn()
  assertions += 1
  console.log(`  ok - ${name}`)
}

console.log('kernelAssembly: Desktop 进程内 Kernel 组装探针')

const desktopMainRoot = fileURLToPath(
  new URL('../../src/main/', import.meta.url)
)
const legacyRuntimePath = join(desktopMainRoot, 'kernel', 'Runtime.ts')

function collectTypeScriptSources(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return collectTypeScriptSources(path)
    return entry.isFile() && path.endsWith('.ts') ? [path] : []
  })
}

step('⓪ Desktop 不得重建产品私有 Kernel runtime 或直接构造 module host', () => {
  assert.equal(existsSync(legacyRuntimePath), false)
  for (const path of collectTypeScriptSources(desktopMainRoot)) {
    const source = readFileSync(path, 'utf8')
    assert.doesNotMatch(source, /new\s+KernelModuleHost\s*\(/u)
    assert.doesNotMatch(source, /class\s+\w*KernelRuntime\b/u)
  }
})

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
  closeSession: (sessionId) => browserCalls.push(['close_session', sessionId]),
  closeAllSessions: () => browserCalls.push(['close_all_sessions']),
}

const runtime = new Kernel({ lifecycleFailureMode: 'degrade' })
runtime.registerModule(createAgentKernelModule({ runtime: agentRuntime }))
runtime.registerModule(createModelKernelModule({
  registry: {
    supportsProvider: (provider) => provider === 'velar',
    createLanguageModelFactory: () => { throw new Error('probe only') },
    createEmbeddingRequest: () => { throw new Error('probe only') },
  },
}))
runtime.registerModule(createBrowserKernelModule({ runtime: browserRuntime }))
await runtime.start()

step('① 三个能力模块全部 activate 到 ready', () => {
  const statuses = runtime.listModules().map((module) => `${module.manifest.id}:${module.status}`)
  assert.deepEqual(statuses.sort(), [
    'velaros.agent.runtime:ready',
    'velaros.browser.electron:ready',
    'velaros.model.registry:ready',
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

const model = runtime.getCapability(ModelCapability)
step('④ model 能力：使用 Model owner 的 supports_provider 契约', () => {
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
await assert.rejects(
  async () => model.invoke(
    'supports_provider',
    undefined,
    { provider: 'velar', extra: true },
    controller.signal
  ),
  /expected exactly one "provider" key/
)

const browser = runtime.getCapability(BrowserRuntimeCapability)
await browser.invoke('close_session', undefined, { sessionId: 's1' }, controller.signal)
await browser.invoke('close_all_sessions', undefined, {}, controller.signal)

step('④ browser 能力：只暴露 Browser owner 已冻结的生命周期 operation', () => {
  assert.deepEqual(
    browserCalls.map((call) => call[0]),
    ['close_session', 'close_all_sessions']
  )
  assert.equal(browser.getOperationMetadata('open_page'), undefined)
})

step('④ browser 能力：权限元数据仍声明 browser:control', () => {
  assert.deepEqual(browser.getOperationMetadata('close_session').permissions, ['browser:control'])
})
await assert.rejects(
  async () => browser.invoke(
    'close_session',
    undefined,
    { sessionId: 's1', extra: true },
    controller.signal
  ),
  /Browser capability input is invalid/
)

await runtime.dispose()
await runtime.dispose()

step('⑤ dispose 幂等且能力摘干净', () => {
  assert.equal(runtime.hasCapability('velaros.agent'), false)
  assert.equal(runtime.getCapability(ModelCapability), undefined)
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
  /**
   * 最小权威后端：实现窄端口的**四个必备动词**（capture / recall / inspect / archive），
   * 够解析与叠加用。少一个就解析不出来——那正是「半个真相层等于没装」这条门。
   */
  const authorityBackend = (id = 'probe-authority') => ({
    descriptor: {
      id,
      role: 'authority',
      displayName: `Probe ${id}`,
      verbs: ['capture', 'recall', 'inspect', 'archive'],
    },
    capture: () => ({ evidence: { id: 'e1' } }),
    captureBatch: () => ({ evidence: [], insertedCount: 0, treeVersion: 0 }),
    recall: () => [],
    getItem: () => null,
    inspect: () => ({ backendId: id, itemCount: 7, pendingCount: 1, version: 3 }),
    archive: (memoryId) => ({ claimId: memoryId, affectedEvidenceIds: [], treeVersion: 0 }),
  })

  /** 缺归档的半成品权威层：声明四必备但少实现一个，解析器必须把它当「没装」。 */
  const halfAuthorityBackend = (id = 'probe-half') => {
    const backend = authorityBackend(id)
    delete backend.archive
    return backend
  }

  /** 最小派生索引：角色是解析期的安全判据，因此这一格必须是 `derived-index`。 */
  const derivedBackend = (id = 'probe-vector') => ({
    descriptor: {
      id,
      role: 'derived-index',
      displayName: `Probe ${id}`,
      verbs: ['recall', 'inspect'],
    },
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

  step('⑦ 必备动词门：缺归档的权威层解析不出来（半个真相层等于没装）', () => {
    const registry = createDesktopMemoryStoreRegistry()
    registry.register(halfAuthorityBackend())
    registry.register(authorityBackend())

    assert.equal(resolveMemoryStoreBackend({ registry, preference: ['probe-half'] }), undefined)
    // 跳过它继续往下找，而不是让整条优先序断在这里。
    assert.equal(
      resolveMemoryStoreBackend({ registry, preference: ['probe-half', 'probe-authority'] })
        ?.descriptor.id,
      'probe-authority'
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

  step('⑦ 装配好的叠加体经 backend 入口原样递给适配器（不会退化成裸权威层）', () => {
    const layered = createLayeredMemoryStoreBackend({
      authority: authorityBackend(),
      derived: [derivedBackend()],
    })
    const mounted = mountMemoryAdapter({
      backend: layered,
      config: {
        isEnabled: () => false,
        isBackgroundGrowthEnabled: () => false,
        allowBatteryGrowth: () => false,
        isAutomaticDeepRecallEnabled: () => false,
        isChatCaptureEnabled: () => false,
        isWorkspaceCaptureEnabled: () => false,
        isComputerUseCaptureEnabled: () => false,
        isExecutionCaptureEnabled: () => false,
      },
      hostContext: {
        resolveScope: () => {
          throw new Error('probe: scope resolution is not expected during assembly')
        },
        turnContextScopes: [],
      },
    })
    assert.equal(mounted.store, layered)
    assert.equal(mounted.storeDescriptor, layered.descriptor)
    assert.equal(mounted.service, null)
  })
}

// ─── ⑧：文件权威层的作用域根对应关系（§九 9.5 双轨） ───────────────────────────
//
// 守的是本批最阴的一条失效：文件后端按 `scopeId` 找根，**找不到就回落第一个可写根**。少给一条
// 根不报错，只会让那个空间的记忆静默写进共享池，然后在它自己的空间里再也召回不到。因此这一组
// 拿真实的 `resolveDesktopMemoryScope`（空间 → scopeId 的唯一映射）反查根表，逐空间对齐。
{
  const directories = {
    global: () => '/userData/storage/memory',
    site: (origin) => `/userData/storage/memory/sites/${origin.replace(/[^\w.-]+/gu, '-')}`,
  }
  const source = { activeRoot: null, siteUrl: null }
  const rootSource = {
    getActiveRootPath: () => source.activeRoot,
    getBrowserSiteContext: () => (source.siteUrl ? { url: source.siteUrl } : null),
  }
  const readRoots = createDesktopMemoryFilesScopeRoots(rootSource, directories)
  const findRoot = (roots, scopeId) => roots.find((root) => root.scopeId === scopeId)

  step('⑧ 三空间的 scopeId 各有一条根（少一条 = 该空间记忆静默流进共享池）', () => {
    source.activeRoot = '/repos/velaros'
    source.siteUrl = 'https://example.com/docs?q=1'
    const roots = readRoots()

    for (const [space, input] of [
      [Scope.System, {}],
      [Scope.Project, { activeProjectRoot: '/repos/velaros' }],
      [Scope.Browser, { browserModeActive: true, browserSiteUrl: 'https://example.com/docs?q=1' }],
    ]) {
      const scopeId = resolveDesktopMemoryScope({ scope: space, ...input })
      const root = findRoot(roots, scopeId)
      assert.ok(root, `空间 ${space} 的作用域 ${scopeId} 没有对应的记忆根`)
      assert.equal(root.scopeType, scopeTypeForScopeId(scopeId), `${scopeId} 的 scopeType 与包侧判据不一致`)
    }
  })

  step('⑧ 项目面落仓内 .velaros/memory（随 git 走），全局/站点面落 userData', () => {
    source.activeRoot = '/repos/velaros'
    source.siteUrl = 'https://example.com'
    const roots = readRoots()
    assert.equal(findRoot(roots, 'project:/repos/velaros').directory, join('/repos/velaros', '.velaros', 'memory'))
    assert.equal(findRoot(roots, 'system').directory, '/userData/storage/memory')
    assert.ok(findRoot(roots, 'site:https://example.com').directory.startsWith('/userData/storage/memory/sites/'))
  })

  step('⑧ 共享池标 system 而非 global（global 型根会并入每一次召回）', () => {
    source.activeRoot = null
    source.siteUrl = null
    const [globalRoot, ...rest] = readRoots()
    assert.equal(globalRoot.scopeId, SYSTEM_MEMORY_SCOPE)
    assert.equal(globalRoot.scopeType, 'system')
    // 共享池必须是第一条：文件后端的写入回落取「第一个可写根」。
    assert.deepEqual(rest, [])
  })

  step('⑧ 函数式重求值：换项目/换站点不必重建后端', () => {
    source.activeRoot = '/repos/a'
    source.siteUrl = null
    assert.ok(findRoot(readRoots(), 'project:/repos/a'))
    source.activeRoot = '/repos/b'
    assert.equal(findRoot(readRoots(), 'project:/repos/a'), undefined)
    assert.ok(findRoot(readRoots(), 'project:/repos/b'))
  })

  step('⑧ 站点 URL 解析不动时不造根（等价于「不在浏览器空间」，不写一个坏目录）', () => {
    source.activeRoot = null
    source.siteUrl = 'not-a-url'
    assert.deepEqual(
      readRoots().map((root) => root.scopeId),
      [SYSTEM_MEMORY_SCOPE]
    )
  })
}

console.log(`OK: kernelAssembly 探针全绿，共 ${assertions} 个断言点。`)
