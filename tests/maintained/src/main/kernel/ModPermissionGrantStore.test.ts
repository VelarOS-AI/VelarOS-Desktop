/**
 * Ring 0 授权账本的落盘语义。
 *
 * 三条安全相关的不变量，每条都对应一个真会被踩的错法：
 *  ① `load()` 之前一律未授权——装配顺序出问题时应表现为"去问用户"，不是"查不到就放行"；
 *  ② 损坏 / 缺失的账本文件按空表继续（fail-closed），不抛、不 brick 启动；
 *  ③ 撤销与卸载清空都真的落盘——只改内存的话重启就"复活"了一份用户已经收回的授权。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import {
  DesktopModPermissionGrantStore,
  ModPermissionGrantFileName as FileName,
} from '../../../../../src/main/kernel/storage/ModPermissionGrantStore'
import { DesktopModPermissionBroker } from '@main/kernel/ModPermissionBroker'

async function withTempRoot(run: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'velaros-mod-permissions-'))
  try {
    await run(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

void test('reports nothing as granted before load(), and stays fail-closed on a corrupt ledger', async () => {
  await withTempRoot(async (root) => {
    await writeFile(join(root, FileName), '{ not json', 'utf8')
    const store = new DesktopModPermissionGrantStore(root, FileName)
    // 还没 load：即便盘上真有授权也必须报未授权。
    assert.equal(store.isGranted('mod-a', 'fs:read'), false)

    await store.load()
    // 文件损坏 → 空表，不抛。
    assert.equal(store.isGranted('mod-a', 'fs:read'), false)
    assert.deepEqual(store.listGrantsForMod('mod-a'), [])
  })
})

void test('grants round-trip through disk and survive a fresh store instance', async () => {
  await withTempRoot(async (root) => {
    const store = new DesktopModPermissionGrantStore(root, FileName)
    await store.load()
    await store.grant('mod-a', 'fs:read')
    await store.grant('mod-a', 'fs:write')
    await store.grant('mod-b', 'process:exec')

    assert.deepEqual(store.listGrantsForMod('mod-a'), ['fs:read', 'fs:write'])
    assert.deepEqual(store.listGrantsForMod('mod-b'), ['process:exec'])

    const reloaded = new DesktopModPermissionGrantStore(root, FileName)
    await reloaded.load()
    assert.equal(reloaded.isGranted('mod-a', 'fs:write'), true)
    assert.equal(reloaded.isGranted('mod-b', 'fs:write'), false)
  })
})

void test('revoke removes exactly one bit and lands on disk', async () => {
  await withTempRoot(async (root) => {
    const store = new DesktopModPermissionGrantStore(root, FileName)
    await store.load()
    await store.grant('mod-a', 'fs:read')
    await store.grant('mod-a', 'fs:write')

    assert.equal(await store.revoke('mod-a', 'fs:write'), true)
    // 幂等：撤一个本来就没有的位不报错，终态相同。
    assert.equal(await store.revoke('mod-a', 'fs:write'), false)
    assert.deepEqual(store.listGrantsForMod('mod-a'), ['fs:read'])

    const onDisk: unknown = JSON.parse(await readFile(join(root, FileName), 'utf8'))
    assert.deepEqual(onDisk, { 'mod-a': ['fs:read'] })
  })
})

void test('revokeAll clears a mod entirely (uninstall must not leave a standing grant behind)', async () => {
  await withTempRoot(async (root) => {
    const store = new DesktopModPermissionGrantStore(root, FileName)
    await store.load()
    await store.grant('mod-a', 'fs:read')
    await store.grant('mod-b', 'fs:read')

    assert.equal(await store.revokeAll('mod-a'), true)
    assert.equal(await store.revokeAll('mod-a'), false)
    assert.equal(store.isGranted('mod-a', 'fs:read'), false)
    assert.equal(store.isGranted('mod-b', 'fs:read'), true)

    const onDisk: unknown = JSON.parse(await readFile(join(root, FileName), 'utf8'))
    assert.deepEqual(onDisk, { 'mod-b': ['fs:read'] })
  })
})

void test('revoking a pending permission invalidates its late approval, and a new request can be approved', async () => {
  await withTempRoot(async (root) => {
    const store = new DesktopModPermissionGrantStore(root, FileName)
    await store.load()
    let answer!: (approved: boolean) => void
    const approval = new Promise<boolean>((resolve) => {
      answer = resolve
    })
    let asks = 0
    const broker = new DesktopModPermissionBroker({
      grants: store,
      prompt: { requestGrant: async () => (++asks === 1 ? approval : true) },
    })
    const request = { moduleId: 'mod-a', generation: 1, permission: 'fs:read' }
    const pending = broker.request(request)
    assert.equal(await store.revoke('mod-a', 'fs:read'), false)
    answer(true)
    assert.equal((await pending).status, 'denied')
    assert.equal(store.isGranted('mod-a', 'fs:read'), false)
    assert.equal((await broker.request(request)).status, 'granted')
    assert.equal(store.isGranted('mod-a', 'fs:read'), true)
  })
})

void test('concurrent grant and revoke persist the final revoked state in write order', async () => {
  await withTempRoot(async (root) => {
    const store = new DesktopModPermissionGrantStore(root, FileName)
    await store.load()
    const lease = store.createGrantLease('mod-a', 'fs:read')
    const grant = lease.grant()
    const revoke = store.revoke('mod-a', 'fs:read')
    assert.equal(await grant, false)
    assert.equal(await revoke, true)
    const reloaded = new DesktopModPermissionGrantStore(root, FileName)
    await reloaded.load()
    assert.equal(reloaded.isGranted('mod-a', 'fs:read'), false)
  })
})
