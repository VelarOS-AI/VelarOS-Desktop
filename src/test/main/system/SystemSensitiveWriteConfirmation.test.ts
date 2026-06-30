/**
 * @test-meta
 * title: 系统敏感路径写入确认
 * summary: Main · System：验证 write/edit 原语对系统目录与主目录 dotfile/凭证区写入会走确认，临时目录豁免。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { executeAtomicWrite } from '../../../../packages/system-tools/src/atomic/Write'
import {
  confirmSensitiveSystemMutation,
  isSensitiveSystemMutationPath,
} from '../../../../packages/system-tools/src/atomic/WorkspaceBoundary'

function makeCtx(awaitConfirmation: (...args: unknown[]) => Promise<void>): any {
  return {
    abortSignal: new AbortController().signal,
    execution: { awaitConfirmation },
    system: { getOverview: () => ({ activeWorkspaceRoot: null }) },
  }
}

test('isSensitiveSystemMutationPath flags system roots, home dotfiles/dot-dirs and launch items', () => {
  const home = homedir()
  // 敏感
  assert.equal(isSensitiveSystemMutationPath('/etc/hosts'), true)
  assert.equal(isSensitiveSystemMutationPath('/usr/local/bin/x'), true)
  assert.equal(isSensitiveSystemMutationPath(join(home, '.zshrc')), true)
  assert.equal(isSensitiveSystemMutationPath(join(home, '.ssh', 'authorized_keys')), true)
  assert.equal(isSensitiveSystemMutationPath(join(home, '.aws', 'credentials')), true)
  assert.equal(isSensitiveSystemMutationPath(join(home, 'Library', 'LaunchAgents', 'x.plist')), true)
  // 豁免
  assert.equal(isSensitiveSystemMutationPath(join(tmpdir(), 'note.txt')), false)
  assert.equal(isSensitiveSystemMutationPath('/tmp/note.txt'), false)
  assert.equal(isSensitiveSystemMutationPath(join(home, 'Documents', 'note.txt')), false)
})

test('executeAtomicWrite requests confirmation before writing a home dotfile path', async () => {
  const calls: Array<{ approvalRisk?: string }> = []
  const sentinel = new Error('blocked-by-confirmation')
  // dot 目录命中敏感判定；确认回调抛错可在真正写盘前中止，避免触碰真实文件。
  const sensitivePath = join(homedir(), '.velaros-sensitive-write-test', 'probe.txt')
  const ctx = makeCtx(async (_message, _signal, options: any) => {
    calls.push({ approvalRisk: options?.approvalRisk })
    throw sentinel
  })

  await assert.rejects(
    executeAtomicWrite({ path: sensitivePath, content: 'x', overwrite: true }, ctx),
    sentinel
  )
  assert.equal(calls.length, 1)
  assert.equal(calls[0]?.approvalRisk, 'high')
})

test('executeAtomicWrite does not request confirmation for a temp-dir path', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-sens-write-'))
  try {
    let confirmed = false
    const ctx = makeCtx(async () => {
      confirmed = true
    })
    const target = join(root, 'note.txt')

    await executeAtomicWrite({ path: target, content: 'hello\n', overwrite: true }, ctx)

    assert.equal(confirmed, false)
    assert.equal(await readFile(target, 'utf8'), 'hello\n')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('confirmSensitiveSystemMutation proceeds without blocking when no confirmation channel exists', async () => {
  // 无确认通道（后台/子 Agent 等无人值守）：按"不卡住 agent"的权限模型直接放行，不抛错。
  const ctx: any = {
    abortSignal: new AbortController().signal,
    execution: null,
    system: { getOverview: () => ({ activeWorkspaceRoot: null }) },
  }

  await assert.doesNotReject(confirmSensitiveSystemMutation(ctx, '/etc/hosts', 'write'))
})
