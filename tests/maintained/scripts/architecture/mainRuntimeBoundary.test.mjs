import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findMainRuntimeBoundaryViolations as check } from '../../../../scripts/checks/mainRuntimeBoundary.mjs'

const file = (name) => `src/main/platform/${name}`

test('主进程只接受抽象层、utils 和必要的技术子目录', () => {
  assert.deepEqual(check(new Map([[file('application/runtime/ConversationRuntime.ts'), '']])), [])
  assert.deepEqual(check(new Map([[file('application/state/ChatStateStore.ts'), '']])), [])
  assert.deepEqual(check(new Map([[file('domain/rules/HistoryTimeline.ts'), '']])), [])
  assert.deepEqual(check(new Map([[file('domain/types/HistoryTypes.ts'), '']])), [])
  assert.deepEqual(check(new Map([[file('adapters/ipc/ChatIpc.ts'), '']])), [])
  assert.deepEqual(check(new Map([[file('infrastructure/storage/DatabaseManager.ts'), '']])), [])
  assert.deepEqual(check(new Map([[file('utils/network.ts'), 'export function request() {}']])), [])
  assert.match(check(new Map([[file('account/Service.ts'), '']]))[0], /抽象层/u)
  assert.match(check(new Map([[file('application/impl/Service.ts'), '']]))[0], /实现文件/u)
  assert.match(
    check(new Map([[file('application/Service.ts'), '']]))[0],
    /runtime、state 或 services/u
  )
  assert.match(check(new Map([[file('domain/Rules.ts'), '']]))[0], /types 或 rules/u)
  assert.match(
    check(new Map([[file('utils/Service.ts'), 'export class Service {}']]))[0],
    /纯函数/u
  )
})

test('domain 和 infrastructure 不加载上层实现', () => {
  const sources = new Map([
    [file('domain/rules/Rules.ts'), "import { service } from '../../application/services/Service'"],
    [file('application/services/Service.ts'), 'export const service = 1'],
    [
      file('infrastructure/storage/Store.ts'),
      "import { service } from '../../application/services/Service'",
    ],
  ])
  assert.equal(check(sources).filter((error) => error.includes('不能依赖上层')).length, 2)
})

test('domain 可以声明下层设施类型端口，但不能加载设施实现', () => {
  const allowed = new Map([
    [
      file('domain/types/Ports.ts'),
      "import type { Api } from '../../infrastructure/network/Client'",
    ],
    [file('infrastructure/network/Client.ts'), 'export interface Api {}'],
  ])
  assert.deepEqual(check(allowed), [])
  allowed.set(
    file('domain/types/Ports.ts'),
    "import { client } from '../../infrastructure/network/Client'"
  )
  assert.match(check(allowed)[0], /不能加载设施实现/u)
})

test('IPC 只在单一组装入口注册', () => {
  const sources = new Map([[file('bootstrap/ipc.ts'), 'export const adapters = []']])
  assert.match(check(sources)[0], /统一注册/u)
  sources.set(file('bootstrap/ipc.ts'), 'createIpcRegistry({ adapters: [] })')
  assert.deepEqual(check(sources), [])
})
