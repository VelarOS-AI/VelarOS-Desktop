#!/usr/bin/env bun
// 用途：构造级探针——守住外部 agent 桥的宿主端口边界、每会话绑定语义与开机不绑端口。
//
// 这条链路以前探不动：`WebConversationToolService` 直接吃 12 个 Desktop 运行时，起它要先起半个
// Electron 主进程。收敛成 `WebConversationSessionPort` 之后，一个假端口就能把行为钉住——
// 探针能跑本身就是解耦到位的证据，别再把宿主运行时塞回构造函数。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { ExternalAgentBridgeService } from '../../apps/desktop/src/main/external-agent/ExternalAgentBridgeService.ts'
import { normalizeWebWireToolCallEnvelope } from '../../apps/desktop/src/main/external-agent/WebConversationProtocol.ts'
import {
  observeInboundToolCall,
  resetWireParityObservations,
} from '../../apps/desktop/src/main/external-agent/WireContractObserver.ts'
import { WebConversationToolService } from '../../apps/desktop/src/main/external-agent/WebConversationToolService.ts'

let assertions = 0
function step(name, run) {
  run()
  assertions += 1
  console.log(`  ok - ${name}`)
}

console.log('externalAgentWiring: 外部 agent 桥构造级探针')

/** 记录调用的假端口：只回最小可用形状，不碰任何 Desktop 运行时。 */
function createFakePort(overrides = {}) {
  const calls = { fingerprint: [], build: [] }
  const port = {
    hostHiddenToolNames: overrides.hostHiddenToolNames ?? ['web:search'],
    fingerprint: (workspaceSpace) => {
      calls.fingerprint.push(workspaceSpace)
      return overrides.fingerprint?.(workspaceSpace) ?? `fp:${workspaceSpace}`
    },
    build: (input) => {
      calls.build.push(input)
      return {
        toolContext: { sessionId: input.sessionId },
        allowedToolNames: overrides.allowedToolNames ?? ['project:read'],
        abortController: new AbortController(),
        runInSessionScope: (run) => run(),
      }
    },
  }
  return { port, calls }
}

const fakeRegistry = {
  get: () => undefined,
  listAvailable: () => [],
  getDescriptor: () => undefined,
  names: [],
}

step('① 目录解析只经端口拿绑定，不碰任何宿主运行时', () => {
  const { port, calls } = createFakePort()
  const service = new WebConversationToolService({ sessionPort: port, toolRegistry: fakeRegistry })
  service.resolveCatalog('session-a', 'project')
  assert.equal(calls.build.length, 1, '应当只建一次绑定')
  assert.equal(calls.build[0].sessionId, 'session-a')
  assert.equal(calls.build[0].workspaceSpace, 'project')
})

step('② 隐藏工具名由包内投影决定并交给端口（宿主不自行猜）', () => {
  const { port, calls } = createFakePort()
  const service = new WebConversationToolService({ sessionPort: port, toolRegistry: fakeRegistry })
  service.resolveCatalog('session-b', 'project')
  const hidden = calls.build[0].hiddenToolNames
  assert.ok(Array.isArray(hidden) && hidden.length > 0, 'hiddenToolNames 必须非空')
  // 网页会话不复用本地 loop / 后台 job：这几格是安全语义，退化了就等于把它们开给官网。
  for (const name of ['agent:run_workflow', 'job:read_output', 'job:wait', 'job:cancel'])
    assert.ok(hidden.includes(name), `${name} 必须对网页会话隐藏`)
  // 宿主追加项也要真的合进去，否则本机 web 工具会漏给官网。
  assert.ok(hidden.includes('web:search'), '宿主追加的隐藏项必须并入')
})

step('③ 指纹不变复用同一绑定，变了才重建（不是每次调用都重建上下文）', () => {
  let stamp = 'v1'
  const { port, calls } = createFakePort({ fingerprint: () => stamp })
  const service = new WebConversationToolService({ sessionPort: port, toolRegistry: fakeRegistry })
  service.resolveCatalog('session-c', 'project')
  service.resolveCatalog('session-c', 'project')
  assert.equal(calls.build.length, 1, '指纹不变时不应重建')
  stamp = 'v2'
  service.resolveCatalog('session-c', 'project')
  assert.equal(calls.build.length, 2, '指纹变化必须重建')
})

step('④ 会话隔离：不同 sessionId 各自持绑定', () => {
  const { port, calls } = createFakePort()
  const service = new WebConversationToolService({ sessionPort: port, toolRegistry: fakeRegistry })
  service.resolveCatalog('session-d', 'project')
  service.resolveCatalog('session-e', 'project')
  assert.equal(calls.build.length, 2)
  assert.deepEqual(
    calls.build.map((call) => call.sessionId),
    ['session-d', 'session-e']
  )
})

step('⑤ disposeSession 只收自己那条，别的会话不受牵连', () => {
  const { port, calls } = createFakePort()
  const service = new WebConversationToolService({ sessionPort: port, toolRegistry: fakeRegistry })
  service.resolveCatalog('session-f', 'project')
  service.resolveCatalog('session-g', 'project')
  service.disposeSession('session-f')
  service.resolveCatalog('session-g', 'project')
  assert.equal(calls.build.length, 2, 'session-g 的绑定应仍然有效')
  service.resolveCatalog('session-f', 'project')
  assert.equal(calls.build.length, 3, 'session-f 被收掉后应重建')
})

step('⑥ 构造面保持两格：宿主运行时不许回流进服务', () => {
  const source = readFileSync(
    'apps/desktop/src/main/external-agent/WebConversationToolService.ts',
    'utf8'
  )
  const options = source.slice(
    source.indexOf('interface WebConversationToolServiceOptions {'),
    source.indexOf('interface ExecuteWebConversationToolOptions')
  )
  for (const banned of [
    'contextHelper',
    'memoryDomainService',
    'knowledgeDomainService',
    'systemDomainService',
    'workspaceRootService',
    'browserRuntime',
    'configService',
  ])
    assert.ok(
      !options.includes(banned),
      `${banned} 不得出现在服务构造面——它属于 WebConversationSessionPort 的实现方`
    )
})

/** 只回最小可用形状的桥端口；不触任何 Desktop 运行时。 */
function createBridge(isAvailable) {
  return new ExternalAgentBridgeService({
    isAvailable,
    appVersion: '0.0.0',
    appEdition: 'stable',
    credentialStore: { load: async () => null, save: async () => {}, clear: async () => {} },
    resolveWebConversationToolCatalog: async () => ({ tools: [], revision: 'r' }),
    executeWebConversationTool: async () => ({}),
    resolveProviderWorkspaceTargets: () => [],
    pickProviderProjectWorkspace: async () => null,
    bindProviderWorkspaceTarget: () => {},
    disposeWebConversationToolSession: () => {},
    disposeWebConversationTools: () => {},
  })
}

await (async () => {
  // 不可用时开机不绑端口：没装插件 / 账号没开通的用户不该凭空多一个本机监听。
  const idle = createBridge(() => false)
  await idle.initialize()
  const idleStatus = await idle.getStatus('probe')
  assert.equal(idleStatus.endpoint, null, '不可用时不得绑定端点')
  assert.equal(idleStatus.phase, 'disabled')
  await idle.dispose()
  assertions += 1
  console.log('  ok - ⑦ 不可用时开机不绑端口（装了才有，不是装了才用）')

  // 可用性会翻转（装上插件 / 账号开通）：空初始化不许被缓存成永久关闭。
  let available = false
  const flipping = createBridge(() => available)
  await flipping.initialize()
  assert.equal((await flipping.getStatus('probe')).endpoint, null)
  available = true
  await flipping.initialize()
  assert.ok(
    (await flipping.getStatus('probe')).endpoint,
    '可用性翻转后必须真的把服务器拉起来（空初始化不能被缓存）'
  )
  await flipping.dispose()
  assertions += 1
  console.log('  ok - ⑧ 可用性翻转后能拉起（空初始化不被缓存）')

  // 桥缺席时 IPC 面必须给出**干净的应答**，而不是靠不注册通道。不注册会让 renderer 的
  // invoke 在 Electron 层直接 reject（那不是 result.ok===false，是未处理 rejection）。
  const off = createBridge(() => false)
  const status = await off.getStatus('probe')
  assert.equal(status.phase, 'disabled', 'status 必须可答且报 disabled')
  assert.deepEqual(status.remoteSessions, [], '不可用时不得漏出会话')
  assert.equal(status.binding, null)
  await assert.rejects(
    () => off.startPairing({ sessionId: 'probe' }),
    '不可用时配对必须被拒（拒绝是应答，不是通道消失）'
  )
  const afterDisconnect = await off.disconnect({ sessionId: 'probe' })
  assert.equal(afterDisconnect.phase, 'disabled', 'disconnect 在不可用时也要能正常收束')
  await off.dispose()
  assertions += 1
  console.log('  ok - ⑩ 停用态下 IPC 面仍可应答（拒绝是应答，不是通道消失）')
})()

step('⑫ wire 观察器只观察不拒绝，且不回传任何载荷值', () => {
  resetWireParityObservations()
  // 明显不合法的载荷：观察器必须照常返回报告，绝不抛。
  const bad = observeInboundToolCall({ toolName: 42, input: 'not-an-object' })
  assert.equal(bad.ok, false, '不合法载荷应被识别出来')
  assert.ok(bad.issues.length > 0)

  // 报告里只许有 path 与 code。任何来自载荷的值泄进日志都是事故——工具入参是用户真实内容。
  const payloadValues = ['42', 'not-an-object', 'secret-token']
  const serialized = JSON.stringify(bad)
  for (const issue of bad.issues) {
    assert.deepEqual(
      Object.keys(issue).sort(),
      ['code', 'path'],
      '问题项只许有 path 与 code'
    )
  }
  for (const value of payloadValues)
    assert.ok(!serialized.includes(value), `报告不得包含载荷值：${value}`)

  // 放行判决**不受观察器影响**：合法载荷照常通过，不合法载荷仍由手写校验拒绝。
  const accepted = normalizeWebWireToolCallEnvelope({
    contractId: 'c',
    catalogRevision: 'r',
    toolCallId: 'call',
    toolName: 'project:read',
    input: { path: 'a.ts' },
  })
  assert.equal(accepted.toolName, 'project:read', '合法载荷必须照常放行')
  assert.throws(
    () => normalizeWebWireToolCallEnvelope({ contractId: 'c' }),
    '不合法载荷仍由手写校验拒绝，与观察器无关'
  )
})

step('⑪ 领域层不再 import Desktop 的 tools/ 与主进程模块', () => {
  // 抽包前的最后一道自查：`external-agent/` 里除工作区空间语义（`@shared/capabilities`）之外，
  // 不该再有指向 Desktop 主进程的 import。工具描述压缩、执行门面、上下文类型现在全部来自
  // Platform，`WebConversationToolService` 也已按 TContext 泛化。
  const domainFiles = [
    'ExternalAgentBridgeService.ts',
    'WireContractObserver.ts',
    'WebConversationToolService.ts',
    'WebConversationSessionPort.ts',
    'WebConversationProtocol.ts',
    'ExternalAgentHostPorts.ts',
  ]
  for (const file of domainFiles) {
    const source = readFileSync(`apps/desktop/src/main/external-agent/${file}`, 'utf8')
    for (const line of source.split('\n')) {
      if (!line.startsWith('import')) continue
      assert.ok(
        !line.includes("from '../tools/") && !line.includes("from '../../"),
        `${file} 不得 import Desktop 主进程模块：${line.trim()}`
      )
    }
  }
})

step('⑨ 桥的装配面不点名任何 Desktop 运行时', () => {
  const source = readFileSync(
    'apps/desktop/src/main/bootstrap/composition/externalAgent.ts',
    'utf8'
  )
  const signature = source.slice(
    source.indexOf('export function assembleExternalAgent(deps: {'),
    source.indexOf('const { sessionPort')
  )
  // 这九个是收敛前的入参。任何一个回到装配面，都意味着桥又被焊回 Desktop。
  for (const banned of [
    'ExecutionRuntime',
    'ResolvedMemoryRuntime',
    'KnowledgeRuntime',
    'SystemRuntime',
    'WorkspaceRuntime',
    'ConfigService',
    'CloudAccountService',
  ])
    assert.ok(
      !signature.includes(banned),
      `${banned} 不得回到桥的装配面——它属于某个端口的实现方`
    )
})

console.log(`OK: externalAgentWiring 探针全绿，共 ${assertions} 个断言点。`)
