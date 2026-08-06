#!/usr/bin/env bun
// 用途：构造级探针——守住网页会话工具面的宿主端口边界与每会话绑定语义。
//
// 这条链路以前探不动：`WebConversationToolService` 直接吃 12 个 Desktop 运行时，起它要先起半个
// Electron 主进程。收敛成 `WebConversationSessionPort` 之后，一个假端口就能把行为钉住——
// 探针能跑本身就是解耦到位的证据，别再把宿主运行时塞回构造函数。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { WebConversationToolService } from '../../apps/desktop/src/main/external-agent/WebConversationToolService.ts'

let assertions = 0
function step(name, run) {
  run()
  assertions += 1
  console.log(`  ok - ${name}`)
}

console.log('webConversationWiring: 网页会话工具面构造级探针')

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

console.log(`OK: webConversationWiring 探针全绿，共 ${assertions} 个断言点。`)
