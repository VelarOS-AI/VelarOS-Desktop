/**
 * Ring 0 权限 broker：默认 deny 的**正规放行面**（P2 判决）。
 *
 * 曾经的形态是：Composition 没注入 broker，宿主缺省 `DenyAllKernelPermissionBroker`，于是
 * `invoke-capability` 这条「唯一出口」对任何声明了权限位的能力操作 100% 走不通，而产品里
 * 不存在能把它变成 granted 的任何路径。本文件钉死补完之后的四条语义：
 *  ① 没授权 + 用户拒绝 = denied（默认 deny 不动）；
 *  ② 用户批准 → 落盘 → 之后不再询问；
 *  ③ 批准**不跨 mod 泛化**，也不跨权限位泛化；
 *  ④ 询问端口出错/超时一律落在 deny 侧，绝不 fail-open；
 *  ⑤ 已知高级能力可由用户批准；目录外未知权限直接 denied，连询问都不发生。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  DesktopModPermissionBroker,
  type ModPermissionGrantLedger,
  type ModPermissionPrompt,
  type ModPermissionPromptRequest,
} from '../../../../../src/main/kernel/ModPermissionBroker'

class MemoryGrantLedger implements ModPermissionGrantLedger {
  private readonly grants = new Map<string, Set<string>>()
  public createGrantLease(modId: string, permission: string) {
    return {
      isCurrent: () => true,
      grant: async () => {
        await this.grant(modId, permission)
        return true
      },
    }
  }

  public isGranted(modId: string, permission: string): boolean {
    return this.grants.get(modId)?.has(permission) ?? false
  }

  public async grant(modId: string, permission: string): Promise<void> {
    const existing = this.grants.get(modId) ?? new Set<string>()
    existing.add(permission)
    this.grants.set(modId, existing)
  }

  public snapshot(): Record<string, string[]> {
    return Object.fromEntries([...this.grants].map(([modId, set]) => [modId, [...set].sort()]))
  }
}

class ScriptedPrompt implements ModPermissionPrompt {
  public readonly asked: ModPermissionPromptRequest[] = []

  public constructor(
    private readonly answer: (request: ModPermissionPromptRequest) => boolean | Promise<boolean>
  ) {}

  public async requestGrant(request: ModPermissionPromptRequest): Promise<boolean> {
    this.asked.push(request)
    return this.answer(request)
  }
}

void test('a late prompt from a disabled caller cannot grant or coalesce into a new lifecycle request', async () => {
  const grants = new MemoryGrantLedger()
  let controller = new AbortController()
  let answer!: (approved: boolean) => void
  const oldApproval = new Promise<boolean>((resolve) => {
    answer = resolve
  })
  const prompt = new ScriptedPrompt(() => (prompt.asked.length === 1 ? oldApproval : true))
  const broker = new DesktopModPermissionBroker({
    grants,
    prompt,
    acquireCallerLease: () => {
      const signal = controller.signal
      return { signal, isCurrent: () => !signal.aborted }
    },
  })
  const old = broker.request(requestFor('mod-a', 'fs:read'))
  controller.abort()
  controller = new AbortController()
  const current = broker.request(requestFor('mod-a', 'fs:read'))
  assert.equal((await current).status, 'granted')
  answer(true)
  assert.equal((await old).status, 'denied')
  assert.equal(prompt.asked.length, 2)
})

function requestFor(moduleId: string, permission: string) {
  return {
    moduleId,
    callerModuleId: moduleId,
    generation: 1,
    permission,
    reason: 'probe',
    details: { operation: 'read' },
  }
}

void test('denies when the user declines, and keeps denying (no silent memoization of refusals into grants)', async () => {
  const grants = new MemoryGrantLedger()
  const prompt = new ScriptedPrompt(() => false)
  const broker = new DesktopModPermissionBroker({ grants, prompt })

  const first = await broker.request(requestFor('mod-a', 'fs:read'))
  assert.equal(first.status, 'denied')
  const second = await broker.request(requestFor('mod-a', 'fs:read'))
  assert.equal(second.status, 'denied')
  // 拒绝不落盘：用户下次仍然被问，而不是被永久记成"拒过就别再问了"。
  assert.deepEqual(grants.snapshot(), {})
  assert.equal(prompt.asked.length, 2)
})

void test('approval is persisted and short-circuits every later request for the same pair', async () => {
  const grants = new MemoryGrantLedger()
  const prompt = new ScriptedPrompt(() => true)
  const broker = new DesktopModPermissionBroker({ grants, prompt })

  assert.equal((await broker.request(requestFor('mod-a', 'fs:read'))).status, 'granted')
  assert.equal((await broker.request(requestFor('mod-a', 'fs:read'))).status, 'granted')
  assert.deepEqual(grants.snapshot(), { 'mod-a': ['fs:read'] })
  // 第二次直接命中落盘授权，没有再弹一次。
  assert.equal(prompt.asked.length, 1)
})

void test('an approval never generalizes across mods or across permission bits', async () => {
  const grants = new MemoryGrantLedger()
  const prompt = new ScriptedPrompt(
    (request) => request.modId === 'mod-a' && request.permission === 'fs:read'
  )
  const broker = new DesktopModPermissionBroker({ grants, prompt })

  assert.equal((await broker.request(requestFor('mod-a', 'fs:read'))).status, 'granted')
  // 同一位权限、换一个 mod：必须重新问，且这里的脚本会拒。
  assert.equal((await broker.request(requestFor('mod-b', 'fs:read'))).status, 'denied')
  // 同一个 mod、另一位权限：不因为 fs:read 通过就顺带放行（宿主不解释权限位的包含关系）。
  assert.equal((await broker.request(requestFor('mod-a', 'browser:control'))).status, 'denied')
  assert.deepEqual(grants.snapshot(), { 'mod-a': ['fs:read'] })
})

void test('a throwing prompt lands on deny instead of failing open', async () => {
  const grants = new MemoryGrantLedger()
  const prompt: ModPermissionPrompt = {
    requestGrant: async () => {
      throw new Error('no window available')
    },
  }
  const broker = new DesktopModPermissionBroker({ grants, prompt })

  const decision = await broker.request(requestFor('mod-a', 'fs:read'))
  assert.equal(decision.status, 'denied')
  assert.deepEqual(grants.snapshot(), {})
})

void test('a missing module id or permission is denied without asking anyone', async () => {
  const grants = new MemoryGrantLedger()
  const prompt = new ScriptedPrompt(() => true)
  const broker = new DesktopModPermissionBroker({ grants, prompt })

  assert.equal((await broker.request(requestFor('   ', 'fs:read'))).status, 'denied')
  assert.equal((await broker.request(requestFor('mod-a', '  '))).status, 'denied')
  assert.equal(prompt.asked.length, 0)
})

void test('concurrent requests for the same pair collapse into one prompt', async () => {
  const grants = new MemoryGrantLedger()
  let resolveAnswer: ((approved: boolean) => void) | null = null
  const prompt = new ScriptedPrompt(
    () =>
      new Promise<boolean>((resolve) => {
        resolveAnswer = resolve
      })
  )
  const broker = new DesktopModPermissionBroker({ grants, prompt })

  const pending = [
    broker.request(requestFor('mod-a', 'fs:read')),
    broker.request(requestFor('mod-a', 'fs:read')),
    broker.request(requestFor('mod-a', 'fs:read')),
  ]
  // 连点三下按钮只弹一张卡；三个调用方拿到同一个判定。
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(prompt.asked.length, 1)
  resolveAnswer!(true)
  const decisions = await Promise.all(pending)
  assert.deepEqual(
    decisions.map((decision) => decision.status),
    ['granted', 'granted', 'granted']
  )
  assert.deepEqual(grants.snapshot(), { 'mod-a': ['fs:read'] })
})

void test('audit records both the source of a grant and every denial', async () => {
  const grants = new MemoryGrantLedger()
  const entries: Array<{ modId: string; permission: string; decision: string; source: string }> = []
  const prompt = new ScriptedPrompt((request) => request.permission === 'fs:read')
  const broker = new DesktopModPermissionBroker({
    grants,
    prompt,
    audit: (entry) => entries.push({ ...entry }),
  })

  await broker.request(requestFor('mod-a', 'fs:read'))
  await broker.request(requestFor('mod-a', 'fs:read'))
  await broker.request(requestFor('mod-a', 'browser:control'))
  // 已知高级位仍走用户裁决；目录外未知位由宿主直接拒绝。
  await broker.request(requestFor('mod-a', 'process:exec'))
  await broker.request(requestFor('mod-a', 'future:unknown'))

  assert.deepEqual(
    entries.map((entry) => `${entry.decision}:${entry.source}`),
    [
      'granted:user-approved',
      'granted:stored-grant',
      'denied:user-denied',
      'denied:user-denied',
      'denied:unknown-permission',
    ]
  )
})

void test('known high-risk bits can be approved, while unknown bits never reach the prompt', async () => {
  const grants = new MemoryGrantLedger()
  const prompt = new ScriptedPrompt(() => true)
  const broker = new DesktopModPermissionBroker({ grants, prompt })

  for (const permission of [
    'process:exec',
    'fs:write',
    'agent:execute',
    'agent:hooks',
    'agent:tools',
    'process:exec:unsafe',
  ]) {
    const decision = await broker.request(requestFor('mod-a', permission))
    assert.equal(decision.status, 'granted', `${permission} 应可由用户明确批准`)
  }
  assert.equal(prompt.asked.length, 6)
  const unknown = await broker.request(requestFor('mod-a', 'future:unknown'))
  assert.equal(unknown.status, 'denied')
  assert.match(unknown.reason!, /未公开|未知权限/u)
  assert.equal(prompt.asked.length, 6)
})
